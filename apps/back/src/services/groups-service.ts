import { and, asc, desc, eq, gt, inArray, lte, or, sql } from 'drizzle-orm';

import { systemClock, type Clock } from '../clock.js';
import type { Db } from '../db/open.js';
import { activities, activityAnswers, friendships, groupMembers, groups, users } from '../db/schema.js';

/**
 * Friends, groups of them, and what each group plans.
 *
 * A few accounts may start things: a super-admin, and whoever a super-admin has
 * granted `Users.groups_access`. They ask other members to be their friends and
 * gather friends into groups. Once in a group anybody may put an activity on
 * its calendar and answer the others' with coming, maybe or can't, so the
 * people they invite need no grant of their own: being asked is the grant.
 *
 * Everything is checked here, against the database, not against the session:
 * a grant or a removal from a group applies on the next request rather than at
 * the next sign-in.
 */

export const ANSWERS = ['yes', 'maybe', 'no'] as const;
export type Answer = (typeof ANSWERS)[number];

/** Who is asking, as the session knows them. */
export interface Caller {
  id: number;
  role: string;
}

export type GroupsErrorCode =
  | 'no-access'
  | 'not-found'
  | 'not-owner'
  | 'not-friend'
  | 'self'
  | 'unknown-login'
  | 'owner-stays'
  | 'full'
  | 'over'
  | 'bad-times'
  | 'bad-link'
  | 'too-many';

const STATUS: Record<GroupsErrorCode, number> = {
  'no-access': 403,
  'not-found': 404,
  'not-owner': 403,
  'not-friend': 400,
  self: 400,
  'unknown-login': 404,
  'owner-stays': 400,
  full: 409,
  over: 409,
  'bad-times': 400,
  'bad-link': 400,
  'too-many': 409
};

/**
 * A refusal, with a code the page turns into a sentence in its reader's
 * language. Not found and not a member are one answer, so a group's existence
 * is not something a stranger can learn by asking for its number.
 */
export class GroupsError extends Error {
  readonly code: GroupsErrorCode;
  readonly statusCode: number;

  constructor(code: GroupsErrorCode) {
    super(code);
    this.name = 'GroupsError';
    this.code = code;
    this.statusCode = STATUS[code];
  }
}

/** Caps that keep one account from filling the tables, far above a real use. */
export const LIMITS = {
  pendingAsks: 50,
  ownedGroups: 30,
  members: 100,
  /** Seven days: a weekend away fits, a typo in the year does not. */
  longestMs: 7 * 24 * 60 * 60 * 1000
};

export interface Person {
  id: number;
  login: string;
}

export interface ActivityInput {
  title: string;
  description: string;
  place: string;
  /** Any instant `Date` reads; stored as ISO-8601 UTC. */
  startsAt: string;
  endsAt: string;
  mediaUrl: string;
  maxPlaces: number | null;
}

/** What a link shows: a YouTube video played from YouTube, or an image from where it lives. */
export type Illustration = { kind: 'youtube'; id: string } | { kind: 'image'; url: string };

export interface ActivityView {
  id: number;
  group: { id: number; name: string };
  author: Person;
  title: string;
  description: string;
  place: string;
  startsAt: string;
  endsAt: string;
  mediaUrl: string;
  illustration: Illustration | null;
  maxPlaces: number | null;
  counts: Record<Answer, number>;
  mine: Answer | null;
  /** The author's and the group owner's. */
  canEdit: boolean;
  /** Who answered what, on the activity's own page only. */
  answers?: Record<Answer, Person[]>;
}

const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtube-nocookie.com',
  'youtube-nocookie.com'
]);
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

/**
 * What an activity's link shows, or null for none.
 *
 * Any http(s) address that is not YouTube is taken for an image: whether it is
 * one is the browser's to find out, and a broken one is simply not drawn.
 */
export function illustrationOf(link: string): Illustration | null {
  if (!link) return null;
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (YOUTUBE_HOSTS.has(url.hostname)) {
    const fromQuery = url.searchParams.get('v');
    if (fromQuery && YOUTUBE_ID.test(fromQuery)) return { kind: 'youtube', id: fromQuery };
    const last = url.pathname.split('/').filter(Boolean).pop();
    if (last && YOUTUBE_ID.test(last)) return { kind: 'youtube', id: last };
    return null;
  }
  return { kind: 'image', url: url.href };
}

function checkedLink(link: string): string {
  const trimmed = link.trim();
  if (trimmed && !illustrationOf(trimmed)) throw new GroupsError('bad-link');
  return trimmed;
}

function checkedTimes(startsAt: string, endsAt: string): { starts: string; ends: string } {
  const starts = Date.parse(startsAt);
  const ends = Date.parse(endsAt);
  if (!Number.isFinite(starts) || !Number.isFinite(ends) || ends <= starts || ends - starts > LIMITS.longestMs) {
    throw new GroupsError('bad-times');
  }
  return { starts: new Date(starts).toISOString(), ends: new Date(ends).toISOString() };
}

const emptyCounts = (): Record<Answer, number> => ({ yes: 0, maybe: 0, no: 0 });

/** `%` and `_` typed into a search are letters, not wildcards. */
const likePrefix = (text: string) => `${text.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;

export function createGroupsService(db: Db, clock: Clock = systemClock) {
  const stamp = () => new Date(clock.now()).toISOString();

  function loginOf(id: number): string {
    return db.select({ login: users.login }).from(users).where(eq(users.id, id)).get()?.login ?? '';
  }

  function people(ids: readonly number[]): Map<number, Person> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Map();
    const rows = db.select({ id: users.id, login: users.login }).from(users).where(inArray(users.id, unique)).all();
    return new Map(rows.map((row) => [row.id, { id: row.id, login: row.login ?? '' }]));
  }

  /* ---------------------------------------------------------------- access */

  function canStart(caller: Caller): boolean {
    if (caller.role === 'super-admin') return true;
    return db.select({ granted: users.groups_access }).from(users).where(eq(users.id, caller.id)).get()?.granted === 1;
  }

  function mustStart(caller: Caller): void {
    if (!canStart(caller)) throw new GroupsError('no-access');
  }

  function grantees(): Person[] {
    return db
      .select({ id: users.id, login: users.login })
      .from(users)
      .where(eq(users.groups_access, 1))
      .orderBy(asc(users.login))
      .all()
      .map((row) => ({ id: row.id, login: row.login ?? '' }));
  }

  function setAccess(login: string, granted: boolean): Person {
    const user = findLogin(login);
    if (!user) throw new GroupsError('unknown-login');
    db.update(users)
      .set({ groups_access: granted ? 1 : 0 })
      .where(eq(users.id, user.id))
      .run();
    return user;
  }

  function findLogin(login: string): Person | undefined {
    const row = db
      .select({ id: users.id, login: users.login })
      .from(users)
      .where(sql`lower(${users.login}) = lower(${login.trim()})`)
      .get();
    return row ? { id: row.id, login: row.login ?? '' } : undefined;
  }

  /* --------------------------------------------------------------- friends */

  type Link = 'none' | 'friend' | 'incoming' | 'outgoing';

  function linkBetween(me: number, other: number): Link {
    const row = db
      .select()
      .from(friendships)
      .where(
        or(
          and(eq(friendships.user_id, me), eq(friendships.friend_id, other)),
          and(eq(friendships.user_id, other), eq(friendships.friend_id, me))
        )
      )
      .get();
    if (!row) return 'none';
    if (row.status === 'accepted') return 'friend';
    return row.user_id === me ? 'outgoing' : 'incoming';
  }

  function friends(caller: Caller) {
    const rows = db
      .select()
      .from(friendships)
      .where(or(eq(friendships.user_id, caller.id), eq(friendships.friend_id, caller.id)))
      .all();
    const named = people(rows.map((row) => (row.user_id === caller.id ? row.friend_id : row.user_id)));
    const person = (id: number) => named.get(id) ?? { id, login: '' };
    const byLogin = (a: Person, b: Person) => a.login.localeCompare(b.login);

    return {
      friends: rows
        .filter((row) => row.status === 'accepted')
        .map((row) => person(row.user_id === caller.id ? row.friend_id : row.user_id))
        .sort(byLogin),
      incoming: rows
        .filter((row) => row.status === 'pending' && row.friend_id === caller.id)
        .map((row) => person(row.user_id))
        .sort(byLogin),
      outgoing: rows
        .filter((row) => row.status === 'pending' && row.user_id === caller.id)
        .map((row) => person(row.friend_id))
        .sort(byLogin)
    };
  }

  /** Members whose name starts with `query`, for the friend picker. */
  function searchPeople(caller: Caller, query: string): (Person & { link: Link })[] {
    mustStart(caller);
    const text = query.trim();
    if (text.length < 2) return [];
    return db
      .select({ id: users.id, login: users.login })
      .from(users)
      .where(and(sql`${users.login} LIKE ${likePrefix(text)} ESCAPE '\\'`, sql`${users.id} <> ${caller.id}`))
      .orderBy(asc(users.login))
      .limit(8)
      .all()
      .map((row) => ({ id: row.id, login: row.login ?? '', link: linkBetween(caller.id, row.id) }));
  }

  /**
   * Asks `login` to be a friend. Asking somebody who already asked you is
   * accepting, so two people who think of it at once end up friends.
   */
  function askFriend(caller: Caller, login: string): { friend: Person; link: 'friend' | 'outgoing' } {
    mustStart(caller);
    const friend = findLogin(login);
    if (!friend) throw new GroupsError('unknown-login');
    if (friend.id === caller.id) throw new GroupsError('self');

    const link = linkBetween(caller.id, friend.id);
    if (link === 'friend' || link === 'outgoing') return { friend, link };
    if (link === 'incoming') {
      acceptFriend(caller, friend.id);
      return { friend, link: 'friend' };
    }

    const pending = db
      .select({ count: sql<number>`count(*)` })
      .from(friendships)
      .where(and(eq(friendships.user_id, caller.id), eq(friendships.status, 'pending')))
      .get();
    if ((pending?.count ?? 0) >= LIMITS.pendingAsks) throw new GroupsError('too-many');

    db.insert(friendships).values({ user_id: caller.id, friend_id: friend.id, created_at: stamp() }).run();
    return { friend, link: 'outgoing' };
  }

  function acceptFriend(caller: Caller, otherId: number): void {
    const changed = db
      .update(friendships)
      .set({ status: 'accepted', accepted_at: stamp() })
      .where(
        and(eq(friendships.user_id, otherId), eq(friendships.friend_id, caller.id), eq(friendships.status, 'pending'))
      )
      .run().changes;
    if (changed === 0) throw new GroupsError('not-found');
  }

  /**
   * Declines an ask, takes one back, or ends a friendship: whichever there is.
   * Groups are left as they are: who is in a group is its owner's choice, and
   * they can take somebody out of it as easily.
   */
  function dropFriend(caller: Caller, otherId: number): void {
    const changed = db
      .delete(friendships)
      .where(
        or(
          and(eq(friendships.user_id, caller.id), eq(friendships.friend_id, otherId)),
          and(eq(friendships.user_id, otherId), eq(friendships.friend_id, caller.id))
        )
      )
      .run().changes;
    if (changed === 0) throw new GroupsError('not-found');
  }

  /* ---------------------------------------------------------------- groups */

  function groupFor(caller: Caller, groupId: number) {
    const group = db.select().from(groups).where(eq(groups.id, groupId)).get();
    if (!group || !isMember(groupId, caller.id)) throw new GroupsError('not-found');
    return group;
  }

  function isMember(groupId: number, userId: number): boolean {
    return (
      db
        .select({ user_id: groupMembers.user_id })
        .from(groupMembers)
        .where(and(eq(groupMembers.group_id, groupId), eq(groupMembers.user_id, userId)))
        .get() !== undefined
    );
  }

  function ownedGroup(caller: Caller, groupId: number) {
    const group = groupFor(caller, groupId);
    if (group.owner_id !== caller.id) throw new GroupsError('not-owner');
    return group;
  }

  function myGroupIds(me: number): number[] {
    return db
      .select({ id: groupMembers.group_id })
      .from(groupMembers)
      .where(eq(groupMembers.user_id, me))
      .all()
      .map((row) => row.id);
  }

  function listGroups(caller: Caller) {
    const ids = myGroupIds(caller.id);
    if (ids.length === 0) return [];
    const rows = db.select().from(groups).where(inArray(groups.id, ids)).orderBy(asc(groups.name)).all();
    const sizes = new Map(
      db
        .select({ id: groupMembers.group_id, count: sql<number>`count(*)` })
        .from(groupMembers)
        .where(inArray(groupMembers.group_id, ids))
        .groupBy(groupMembers.group_id)
        .all()
        .map((row) => [row.id, row.count])
    );
    const now = stamp();
    const coming = db
      .select({
        id: activities.id,
        group_id: activities.group_id,
        title: activities.title,
        starts_at: activities.starts_at
      })
      .from(activities)
      .where(and(inArray(activities.group_id, ids), gt(activities.ends_at, now)))
      .orderBy(asc(activities.starts_at))
      .all();
    const owners = people(rows.map((row) => row.owner_id));

    return rows.map((row) => {
      const next = coming.find((activity) => activity.group_id === row.id);
      return {
        id: row.id,
        name: row.name,
        description: row.description,
        owner: owners.get(row.owner_id) ?? { id: row.owner_id, login: '' },
        isOwner: row.owner_id === caller.id,
        members: sizes.get(row.id) ?? 0,
        upcoming: coming.filter((activity) => activity.group_id === row.id).length,
        next: next ? { id: next.id, title: next.title, startsAt: next.starts_at } : null
      };
    });
  }

  function createGroup(caller: Caller, input: { name: string; description: string }) {
    mustStart(caller);
    const owned = db
      .select({ count: sql<number>`count(*)` })
      .from(groups)
      .where(eq(groups.owner_id, caller.id))
      .get();
    if ((owned?.count ?? 0) >= LIMITS.ownedGroups) throw new GroupsError('too-many');

    return db.transaction((tx) => {
      const at = stamp();
      const group = tx
        .insert(groups)
        .values({ owner_id: caller.id, name: input.name.trim(), description: input.description.trim(), created_at: at })
        .returning()
        .get();
      tx.insert(groupMembers).values({ group_id: group.id, user_id: caller.id, added_at: at }).run();
      return { id: group.id };
    });
  }

  function getGroup(caller: Caller, groupId: number) {
    const group = groupFor(caller, groupId);
    const memberRows = db
      .select({ id: groupMembers.user_id })
      .from(groupMembers)
      .where(eq(groupMembers.group_id, groupId))
      .all();
    const named = people([...memberRows.map((row) => row.id), group.owner_id]);
    const now = stamp();
    const upcoming = db
      .select()
      .from(activities)
      .where(and(eq(activities.group_id, groupId), gt(activities.ends_at, now)))
      .orderBy(asc(activities.starts_at))
      .all();
    const past = db
      .select()
      .from(activities)
      .where(and(eq(activities.group_id, groupId), lte(activities.ends_at, now)))
      .orderBy(desc(activities.starts_at))
      .limit(10)
      .all();

    return {
      id: group.id,
      name: group.name,
      description: group.description,
      owner: named.get(group.owner_id) ?? { id: group.owner_id, login: '' },
      isOwner: group.owner_id === caller.id,
      members: memberRows
        .map((row) => named.get(row.id) ?? { id: row.id, login: '' })
        .sort((a, b) => a.login.localeCompare(b.login)),
      upcoming: views(caller, upcoming),
      past: views(caller, past)
    };
  }

  function updateGroup(caller: Caller, groupId: number, input: { name?: string; description?: string }): void {
    ownedGroup(caller, groupId);
    const set: { name?: string; description?: string } = {};
    if (input.name !== undefined) set.name = input.name.trim();
    if (input.description !== undefined) set.description = input.description.trim();
    if (Object.keys(set).length > 0) db.update(groups).set(set).where(eq(groups.id, groupId)).run();
  }

  function deleteGroup(caller: Caller, groupId: number): void {
    ownedGroup(caller, groupId);
    db.delete(groups).where(eq(groups.id, groupId)).run();
  }

  /** Only the owner adds, and only their friends: nobody is put in a group by a stranger. */
  function addMember(caller: Caller, groupId: number, userId: number): Person {
    ownedGroup(caller, groupId);
    if (userId === caller.id) throw new GroupsError('self');
    if (linkBetween(caller.id, userId) !== 'friend') throw new GroupsError('not-friend');
    if (!isMember(groupId, userId)) {
      const size = db
        .select({ count: sql<number>`count(*)` })
        .from(groupMembers)
        .where(eq(groupMembers.group_id, groupId))
        .get();
      if ((size?.count ?? 0) >= LIMITS.members) throw new GroupsError('too-many');
      db.insert(groupMembers).values({ group_id: groupId, user_id: userId, added_at: stamp() }).run();
    }
    return { id: userId, login: loginOf(userId) };
  }

  /**
   * The owner takes somebody out, or a member leaves. Their answers in the
   * group go with them, so a place they held is free again; what they put on
   * the calendar stays, for the owner to keep or delete.
   */
  function removeMember(caller: Caller, groupId: number, userId: number): void {
    const group = groupFor(caller, groupId);
    if (userId !== caller.id && group.owner_id !== caller.id) throw new GroupsError('not-owner');
    if (userId === group.owner_id) throw new GroupsError('owner-stays');
    db.transaction((tx) => {
      const removed = tx
        .delete(groupMembers)
        .where(and(eq(groupMembers.group_id, groupId), eq(groupMembers.user_id, userId)))
        .run().changes;
      if (removed === 0) throw new GroupsError('not-found');
      tx.delete(activityAnswers)
        .where(
          and(
            eq(activityAnswers.user_id, userId),
            inArray(
              activityAnswers.activity_id,
              tx.select({ id: activities.id }).from(activities).where(eq(activities.group_id, groupId))
            )
          )
        )
        .run();
    });
  }

  /* ------------------------------------------------------------ activities */

  type ActivityRow = typeof activities.$inferSelect;

  function views(caller: Caller, rows: readonly ActivityRow[], withAnswers = false): ActivityView[] {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const answerRows = db
      .select({
        activity_id: activityAnswers.activity_id,
        user_id: activityAnswers.user_id,
        answer: activityAnswers.answer
      })
      .from(activityAnswers)
      .where(inArray(activityAnswers.activity_id, ids))
      .orderBy(asc(activityAnswers.answered_at))
      .all();
    const groupRows = db
      .select({ id: groups.id, name: groups.name, owner_id: groups.owner_id })
      .from(groups)
      .where(inArray(groups.id, [...new Set(rows.map((row) => row.group_id))]))
      .all();
    const groupOf = new Map(groupRows.map((row) => [row.id, row]));
    const named = people([
      ...rows.map((row) => row.user_id),
      ...(withAnswers ? answerRows.map((row) => row.user_id) : [])
    ]);

    return rows.map((row) => {
      const counts = emptyCounts();
      const lists: Record<Answer, Person[]> = { yes: [], maybe: [], no: [] };
      let mine: Answer | null = null;
      for (const answer of answerRows) {
        if (answer.activity_id !== row.id) continue;
        const kind = answer.answer as Answer;
        if (!(kind in counts)) continue;
        counts[kind] += 1;
        if (answer.user_id === caller.id) mine = kind;
        if (withAnswers) lists[kind].push(named.get(answer.user_id) ?? { id: answer.user_id, login: '' });
      }
      const group = groupOf.get(row.group_id);
      return {
        id: row.id,
        group: { id: row.group_id, name: group?.name ?? '' },
        author: named.get(row.user_id) ?? { id: row.user_id, login: '' },
        title: row.title,
        description: row.description,
        place: row.place,
        startsAt: row.starts_at,
        endsAt: row.ends_at,
        mediaUrl: row.media_url,
        illustration: illustrationOf(row.media_url),
        maxPlaces: row.max_places,
        counts,
        mine,
        canEdit: row.user_id === caller.id || group?.owner_id === caller.id,
        ...(withAnswers ? { answers: lists } : {})
      };
    });
  }

  function activityFor(caller: Caller, activityId: number): ActivityRow {
    const row = db.select().from(activities).where(eq(activities.id, activityId)).get();
    if (!row || !isMember(row.group_id, caller.id)) throw new GroupsError('not-found');
    return row;
  }

  function editableActivity(caller: Caller, activityId: number): ActivityRow {
    const row = activityFor(caller, activityId);
    const group = db.select({ owner_id: groups.owner_id }).from(groups).where(eq(groups.id, row.group_id)).get();
    if (row.user_id !== caller.id && group?.owner_id !== caller.id) throw new GroupsError('not-owner');
    return row;
  }

  function columns(input: ActivityInput) {
    const { starts, ends } = checkedTimes(input.startsAt, input.endsAt);
    return {
      title: input.title.trim(),
      description: input.description.trim(),
      place: input.place.trim(),
      media_url: checkedLink(input.mediaUrl),
      starts_at: starts,
      ends_at: ends,
      max_places: input.maxPlaces
    };
  }

  /** Puts an activity on a group's calendar, its author coming to it. */
  function createActivity(caller: Caller, groupId: number, input: ActivityInput): ActivityView {
    groupFor(caller, groupId);
    const values = columns(input);
    const at = stamp();
    const row = db.transaction((tx) => {
      const created = tx
        .insert(activities)
        .values({ ...values, group_id: groupId, user_id: caller.id, created_at: at, updated_at: at })
        .returning()
        .get();
      tx.insert(activityAnswers)
        .values({ activity_id: created.id, user_id: caller.id, answer: 'yes', answered_at: at })
        .run();
      return created;
    });
    return views(caller, [row], true)[0];
  }

  function updateActivity(caller: Caller, activityId: number, input: ActivityInput): ActivityView {
    editableActivity(caller, activityId);
    const row = db
      .update(activities)
      .set({ ...columns(input), updated_at: stamp() })
      .where(eq(activities.id, activityId))
      .returning()
      .get();
    return views(caller, [row], true)[0];
  }

  function deleteActivity(caller: Caller, activityId: number): void {
    editableActivity(caller, activityId);
    db.delete(activities).where(eq(activities.id, activityId)).run();
  }

  function getActivity(caller: Caller, activityId: number): ActivityView {
    return views(caller, [activityFor(caller, activityId)], true)[0];
  }

  /** What is coming up in every group the caller is in, soonest first. */
  function agenda(caller: Caller): ActivityView[] {
    const ids = myGroupIds(caller.id);
    if (ids.length === 0) return [];
    const rows = db
      .select()
      .from(activities)
      .where(and(inArray(activities.group_id, ids), gt(activities.ends_at, stamp())))
      .orderBy(asc(activities.starts_at))
      .limit(100)
      .all();
    return views(caller, rows);
  }

  /**
   * Coming, maybe, can't, or null to take an answer back. Closed once the
   * activity is over; coming is refused when every place is taken, and the
   * check and the write are one transaction, so two people cannot both take
   * the last one.
   */
  function answer(caller: Caller, activityId: number, choice: Answer | null): ActivityView {
    const row = activityFor(caller, activityId);
    if (row.ends_at <= stamp()) throw new GroupsError('over');

    db.transaction((tx) => {
      if (choice === null) {
        tx.delete(activityAnswers)
          .where(and(eq(activityAnswers.activity_id, activityId), eq(activityAnswers.user_id, caller.id)))
          .run();
        return;
      }
      if (choice === 'yes' && row.max_places !== null) {
        const taken = tx
          .select({ count: sql<number>`count(*)` })
          .from(activityAnswers)
          .where(
            and(
              eq(activityAnswers.activity_id, activityId),
              eq(activityAnswers.answer, 'yes'),
              sql`${activityAnswers.user_id} <> ${caller.id}`
            )
          )
          .get();
        if ((taken?.count ?? 0) >= row.max_places) throw new GroupsError('full');
      }
      tx.insert(activityAnswers)
        .values({ activity_id: activityId, user_id: caller.id, answer: choice, answered_at: stamp() })
        .onConflictDoUpdate({
          target: [activityAnswers.activity_id, activityAnswers.user_id],
          set: { answer: choice, answered_at: stamp() }
        })
        .run();
    });
    return views(caller, [row], true)[0];
  }

  /* ---------------------------------------------------------------- summary */

  /**
   * What the bar needs: whether to show the way in at all, and how many things
   * wait for an answer behind it.
   */
  function summary(caller: Caller) {
    const ids = myGroupIds(caller.id);
    const incoming = db
      .select({ count: sql<number>`count(*)` })
      .from(friendships)
      .where(and(eq(friendships.friend_id, caller.id), eq(friendships.status, 'pending')))
      .get();
    const unanswered =
      ids.length === 0
        ? 0
        : (db
            .select({ count: sql<number>`count(*)` })
            .from(activities)
            .where(
              and(
                inArray(activities.group_id, ids),
                gt(activities.ends_at, stamp()),
                sql`NOT EXISTS (SELECT 1 FROM ${activityAnswers} WHERE ${activityAnswers.activity_id} = ${activities.id} AND ${activityAnswers.user_id} = ${caller.id})`
              )
            )
            .get()?.count ?? 0);
    return {
      canStart: canStart(caller),
      groups: ids.length,
      incoming: incoming?.count ?? 0,
      unanswered
    };
  }

  return {
    canStart,
    grantees,
    setAccess,
    friends,
    searchPeople,
    askFriend,
    acceptFriend,
    dropFriend,
    listGroups,
    createGroup,
    getGroup,
    updateGroup,
    deleteGroup,
    addMember,
    removeMember,
    agenda,
    createActivity,
    updateActivity,
    deleteActivity,
    getActivity,
    answer,
    summary
  };
}

export type GroupsService = ReturnType<typeof createGroupsService>;
