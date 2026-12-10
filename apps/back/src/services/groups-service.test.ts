import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { eq } from 'drizzle-orm';

import { handClock } from '../clock.js';
import { openDb } from '../db/open.js';
import { users } from '../db/schema.js';
import { createGroupsService, GroupsError, illustrationOf, type ActivityInput, type Caller } from './groups-service.js';

const DAY = 24 * 60 * 60 * 1000;
/** Wednesday 10 December 2026, noon UTC. */
const NOW = Date.parse('2026-12-10T12:00:00.000Z');

function setup() {
  const { db } = openDb(':memory:');
  const clock = handClock(NOW);
  const service = createGroupsService(db, clock);
  const person = (login: string, extra: { role?: string; groups_access?: number } = {}): Caller => {
    const row = db
      .insert(users)
      .values({ login, role: extra.role ?? 'member', groups_access: extra.groups_access ?? 0 })
      .returning()
      .get();
    return { id: row.id, role: row.role ?? 'member' };
  };
  return { db, clock, service, person };
}

function refused(code: string) {
  return (error: unknown) => error instanceof GroupsError && error.code === code;
}

/** Sunday 13 December, 19:00 to 22:00 UTC. */
function pictionary(extra: Partial<ActivityInput> = {}): ActivityInput {
  return {
    title: 'Pictionary',
    description: 'Bring pens',
    place: 'Chez Max',
    startsAt: '2026-12-13T19:00:00.000Z',
    endsAt: '2026-12-13T22:00:00.000Z',
    mediaUrl: '',
    maxPlaces: null,
    ...extra
  };
}

/** A granted owner with two friends in one group. */
function circle() {
  const world = setup();
  const { service, person } = world;
  const owner = person('max', { groups_access: 1 });
  const ana = person('ana');
  const ben = person('ben');
  service.askFriend(owner, 'ana');
  service.acceptFriend(ana, owner.id);
  service.askFriend(owner, 'ben');
  service.acceptFriend(ben, owner.id);
  const { id: groupId } = service.createGroup(owner, { name: 'Soirées', description: '' });
  service.addMember(owner, groupId, ana.id);
  service.addMember(owner, groupId, ben.id);
  return { ...world, owner, ana, ben, groupId };
}

describe('groups access', () => {
  it('lets a granted member or a super-admin start things, and nobody else', () => {
    const { service, person } = setup();
    const granted = person('max', { groups_access: 1 });
    const boss = person('boss', { role: 'super-admin' });
    const plain = person('ana');

    assert.equal(service.canStart(granted), true);
    assert.equal(service.canStart(boss), true);
    assert.equal(service.canStart(plain), false);
    assert.throws(() => service.createGroup(plain, { name: 'x', description: '' }), refused('no-access'));
    assert.throws(() => service.askFriend(plain, 'max'), refused('no-access'));
  });

  it('is granted and taken back by login, and listed', () => {
    const { service, person } = setup();
    const ana = person('Ana');
    service.setAccess('ana', true);
    assert.equal(service.canStart(ana), true);
    assert.deepEqual(service.grantees(), [{ id: ana.id, login: 'Ana' }]);
    service.setAccess('ANA', false);
    assert.equal(service.canStart(ana), false);
    assert.throws(() => service.setAccess('nobody', true), refused('unknown-login'));
  });
});

describe('friends', () => {
  it('asks, accepts and lists from both sides', () => {
    const { service, person } = setup();
    const max = person('max', { groups_access: 1 });
    const ana = person('ana');

    assert.equal(service.askFriend(max, 'ANA').link, 'outgoing');
    assert.deepEqual(service.friends(ana).incoming, [{ id: max.id, login: 'max' }]);
    assert.deepEqual(service.friends(max).outgoing, [{ id: ana.id, login: 'ana' }]);
    assert.equal(service.summary(ana).incoming, 1);

    service.acceptFriend(ana, max.id);
    assert.deepEqual(service.friends(max).friends, [{ id: ana.id, login: 'ana' }]);
    assert.deepEqual(service.friends(ana).friends, [{ id: max.id, login: 'max' }]);
    assert.equal(service.summary(ana).incoming, 0);
  });

  it('turns a crossed ask into a friendship', () => {
    const { service, person } = setup();
    const max = person('max', { groups_access: 1 });
    const zoe = person('zoe', { groups_access: 1 });
    service.askFriend(max, 'zoe');
    assert.equal(service.askFriend(zoe, 'max').link, 'friend');
    assert.equal(service.friends(max).friends.length, 1);
  });

  it('refuses yourself and strangers, and a second accept', () => {
    const { service, person } = setup();
    const max = person('max', { groups_access: 1 });
    const ana = person('ana');
    assert.throws(() => service.askFriend(max, 'max'), refused('self'));
    assert.throws(() => service.askFriend(max, 'ghost'), refused('unknown-login'));
    assert.throws(() => service.acceptFriend(ana, max.id), refused('not-found'));
  });

  it('declines, takes back and ends with one call', () => {
    const { service, person } = setup();
    const max = person('max', { groups_access: 1 });
    const ana = person('ana');
    service.askFriend(max, 'ana');
    service.dropFriend(ana, max.id);
    assert.deepEqual(service.friends(max).outgoing, []);
    service.askFriend(max, 'ana');
    service.acceptFriend(ana, max.id);
    service.dropFriend(max, ana.id);
    assert.deepEqual(service.friends(ana).friends, []);
    assert.throws(() => service.dropFriend(max, ana.id), refused('not-found'));
  });

  it('finds people by the start of their name, never the caller, with how they are linked', () => {
    const { service, person } = setup();
    const max = person('max', { groups_access: 1 });
    person('marie');
    person('mar_tin');
    person('ana');
    service.askFriend(max, 'marie');

    const found = service.searchPeople(max, 'ma');
    assert.deepEqual(
      found.map((p) => [p.login, p.link]),
      [
        ['mar_tin', 'none'],
        ['marie', 'outgoing']
      ]
    );
    assert.deepEqual(
      service.searchPeople(max, 'mar_').map((p) => p.login),
      ['mar_tin']
    );
    assert.deepEqual(service.searchPeople(max, 'm'), []);
  });
});

describe('groups', () => {
  it('holds its owner and the friends they add, and only they see it', () => {
    const { service, person, owner, ana, groupId } = circle();
    const stranger = person('eve');

    const group = service.getGroup(ana, groupId);
    assert.deepEqual(
      group.members.map((m) => m.login),
      ['ana', 'ben', 'max']
    );
    assert.equal(group.isOwner, false);
    assert.equal(service.getGroup(owner, groupId).isOwner, true);
    assert.equal(service.listGroups(ana)[0]?.members, 3);
    assert.throws(() => service.getGroup(stranger, groupId), refused('not-found'));
    assert.throws(() => service.getGroup(ana, 999), refused('not-found'));
  });

  it('takes in only the owner’s friends, and only from the owner', () => {
    const { service, person, owner, ana, groupId } = circle();
    const eve = person('eve');
    assert.throws(() => service.addMember(owner, groupId, eve.id), refused('not-friend'));
    assert.throws(() => service.addMember(ana, groupId, eve.id), refused('not-owner'));
    assert.throws(() => service.updateGroup(ana, groupId, { name: 'Mine' }), refused('not-owner'));
  });

  it('lets a member leave and the owner remove, but never the owner', () => {
    const { service, owner, ana, ben, groupId } = circle();
    service.removeMember(ana, groupId, ana.id);
    assert.throws(() => service.getGroup(ana, groupId), refused('not-found'));
    assert.throws(() => service.removeMember(ben, groupId, owner.id), refused('not-owner'));
    assert.throws(() => service.removeMember(owner, groupId, owner.id), refused('owner-stays'));
    service.removeMember(owner, groupId, ben.id);
    assert.deepEqual(
      service.getGroup(owner, groupId).members.map((m) => m.login),
      ['max']
    );
  });

  it('frees a leaver’s place', () => {
    const { service, owner, ana, ben, groupId } = circle();
    const sushi = service.createActivity(owner, groupId, pictionary({ maxPlaces: 2 }));
    service.answer(ana, sushi.id, 'yes');
    assert.throws(() => service.answer(ben, sushi.id, 'yes'), refused('full'));
    service.removeMember(owner, groupId, ana.id);
    assert.equal(service.answer(ben, sushi.id, 'yes').counts.yes, 2);
  });

  it('goes with everything on its calendar when deleted', () => {
    const { service, owner, ana, groupId } = circle();
    const night = service.createActivity(ana, groupId, pictionary());
    assert.throws(() => service.deleteGroup(ana, groupId), refused('not-owner'));
    service.deleteGroup(owner, groupId);
    assert.deepEqual(service.listGroups(ana), []);
    assert.throws(() => service.getActivity(owner, night.id), refused('not-found'));
  });
});

describe('activities', () => {
  it('are put on the calendar by any member, who is coming to their own', () => {
    const { service, ana, ben, groupId } = circle();
    const created = service.createActivity(ana, groupId, pictionary());
    assert.equal(created.mine, 'yes');
    assert.deepEqual(created.counts, { yes: 1, maybe: 0, no: 0 });
    assert.equal(created.canEdit, true);
    assert.equal(service.getActivity(ben, created.id).canEdit, false);
    assert.equal(service.summary(ben).unanswered, 1);
    assert.equal(service.summary(ana).unanswered, 0);
  });

  it('may be changed or deleted by their author or the group’s owner only', () => {
    const { service, owner, ana, ben, groupId } = circle();
    const night = service.createActivity(ana, groupId, pictionary());
    assert.throws(() => service.updateActivity(ben, night.id, pictionary({ title: 'Mine' })), refused('not-owner'));
    assert.equal(
      service.updateActivity(owner, night.id, pictionary({ title: 'Big Pictionary' })).title,
      'Big Pictionary'
    );
    assert.throws(() => service.deleteActivity(ben, night.id), refused('not-owner'));
    service.deleteActivity(ana, night.id);
    assert.deepEqual(service.agenda(owner), []);
  });

  it('take coming, maybe and can’t, and list who said what', () => {
    const { service, owner, ana, ben, groupId } = circle();
    const night = service.createActivity(owner, groupId, pictionary());
    service.answer(ana, night.id, 'maybe');
    service.answer(ben, night.id, 'no');
    const seen = service.getActivity(owner, night.id);
    assert.deepEqual(seen.counts, { yes: 1, maybe: 1, no: 1 });
    assert.deepEqual(seen.answers?.maybe, [{ id: ana.id, login: 'ana' }]);
    assert.deepEqual(seen.answers?.no, [{ id: ben.id, login: 'ben' }]);

    assert.equal(service.answer(ana, night.id, 'yes').mine, 'yes');
    assert.equal(service.answer(ana, night.id, null).mine, null);
    assert.deepEqual(service.getActivity(owner, night.id).counts, { yes: 1, maybe: 0, no: 1 });
  });

  it('refuse coming once every place is taken, but not maybe', () => {
    const { service, owner, ana, ben, groupId } = circle();
    const sushi = service.createActivity(owner, groupId, pictionary({ title: 'Sushi', maxPlaces: 2 }));
    service.answer(ana, sushi.id, 'yes');
    assert.throws(() => service.answer(ben, sushi.id, 'yes'), refused('full'));
    assert.equal(service.answer(ben, sushi.id, 'maybe').mine, 'maybe');
    // Saying yes again is not taking a second place.
    assert.equal(service.answer(ana, sushi.id, 'yes').counts.yes, 2);
  });

  it('close their answers once over, and leave the agenda', () => {
    const { service, clock, owner, ana, groupId } = circle();
    const night = service.createActivity(owner, groupId, pictionary());
    assert.equal(service.agenda(ana).length, 1);
    clock.advance(4 * DAY);
    assert.throws(() => service.answer(ana, night.id, 'yes'), refused('over'));
    assert.deepEqual(service.agenda(ana), []);
    assert.equal(service.getGroup(ana, groupId).past.length, 1);
    assert.equal(service.summary(ana).unanswered, 0);
  });

  it('list the agenda soonest first, across groups, with each group named', () => {
    const { service, owner, ana, groupId } = circle();
    const { id: other } = service.createGroup(owner, { name: 'Cuisine', description: '' });
    service.addMember(owner, other, ana.id);
    service.createActivity(owner, groupId, pictionary());
    service.createActivity(
      owner,
      other,
      pictionary({ title: 'Sushi', startsAt: '2026-12-11T18:00:00.000Z', endsAt: '2026-12-11T23:00:00.000Z' })
    );
    assert.deepEqual(
      service.agenda(ana).map((a) => `${a.title} @ ${a.group.name}`),
      ['Sushi @ Cuisine', 'Pictionary @ Soirées']
    );
  });

  it('refuse an end before the start, an endless one, and a link that is no link', () => {
    const { service, owner, groupId } = circle();
    assert.throws(
      () => service.createActivity(owner, groupId, pictionary({ endsAt: '2026-12-13T18:00:00.000Z' })),
      refused('bad-times')
    );
    assert.throws(
      () => service.createActivity(owner, groupId, pictionary({ endsAt: '2027-01-13T18:00:00.000Z' })),
      refused('bad-times')
    );
    assert.throws(() => service.createActivity(owner, groupId, pictionary({ startsAt: 'soon' })), refused('bad-times'));
    assert.throws(
      () => service.createActivity(owner, groupId, pictionary({ mediaUrl: 'javascript:alert(1)' })),
      refused('bad-link')
    );
  });

  it('store times as UTC instants, whatever zone they were sent in', () => {
    const { service, owner, groupId } = circle();
    const night = service.createActivity(
      owner,
      groupId,
      pictionary({ startsAt: '2026-12-13T19:00:00+01:00', endsAt: '2026-12-13T22:00:00+01:00' })
    );
    assert.equal(night.startsAt, '2026-12-13T18:00:00.000Z');
    assert.equal(night.endsAt, '2026-12-13T21:00:00.000Z');
  });
});

describe('an activity’s link', () => {
  it('plays a YouTube video from any of its addresses', () => {
    for (const link of [
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://youtu.be/dQw4w9WgXcQ',
      'https://youtube.com/shorts/dQw4w9WgXcQ',
      'https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=10'
    ]) {
      assert.deepEqual(illustrationOf(link), { kind: 'youtube', id: 'dQw4w9WgXcQ' }, link);
    }
  });

  it('shows anything else as an image, and nothing for what is not http', () => {
    assert.deepEqual(illustrationOf('https://example.org/sushi.jpg'), {
      kind: 'image',
      url: 'https://example.org/sushi.jpg'
    });
    assert.equal(illustrationOf(''), null);
    assert.equal(illustrationOf('ftp://example.org/a.png'), null);
    assert.equal(illustrationOf('https://www.youtube.com/channel'), null);
  });
});

describe('erasing an account', () => {
  it('takes its friendships, its groups and its answers with it', () => {
    const { db, service, owner, ana, groupId } = circle();
    const night = service.createActivity(owner, groupId, pictionary());
    service.answer(ana, night.id, 'yes');
    db.delete(users).where(eq(users.id, ana.id)).run();
    assert.deepEqual(service.getActivity(owner, night.id).counts, { yes: 1, maybe: 0, no: 0 });
    assert.deepEqual(
      service.friends(owner).friends.map((f) => f.login),
      ['ben']
    );
    db.delete(users).where(eq(users.id, owner.id)).run();
    assert.equal(db.select().from(users).all().length, 1);
  });
});
