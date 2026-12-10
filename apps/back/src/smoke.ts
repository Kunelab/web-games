/**
 * End-to-end check of the API and the game engine.
 *
 * Uses `app.inject()` so it never binds a port. It writes real rows, so it is
 * launched through `smoke-run.ts`, which hands it a throwaway database and
 * removes it afterwards. Run it with `pnpm test` or `pnpm smoke`; running this
 * file directly would write to whatever DATABASE_FILE points at.
 */
import assert from 'node:assert/strict';
import { brotliDecompressSync } from 'node:zlib';

import { eq, sql } from 'drizzle-orm';

import {
  answerFieldSchema,
  blindtest,
  defaultSessionConfig,
  quiz,
  resolveTiming,
  sessionConfigSchema
} from 'game-core';

import { buildApp } from './app.js';
import { mentions, selfClaim } from './mafia/asks.js';
import { measureBudget } from './mafia/budget.js';
import { quizCareerService } from './services/quiz-career-service.js';
import {
  EVERYTHING_PLAYLIST_NAME,
  listLibrary,
  purgeLibraryRound,
  libraryVideoCodes,
  rememberPlayedRound,
  replayFromLibrary,
  trackKeyOf
} from './services/blindtest-library.js';
import { emptyHistory } from './services/blindtest-draw.js';
import {
  findLibraryDuplicates,
  indexCatalogueEntry,
  syncDuplicateIndex,
  toDuplicateItem
} from './services/blindtest-duplicates.js';
import { closeDb, db } from './db/index.js';
import { gameResults, media, passwordResets, playlists, sessions, users } from './db/schema.js';
import { eraseAccount } from './services/account-erasure.js';
import { mediaService } from './services/media-service.js';
import { playlistService } from './services/playlist-service.js';
import { passwordResetService } from './services/password-reset-service.js';
import { userService } from './services/user-service.js';
import { clearAssets, resolveAsset } from './game/assets.js';
import {
  advance,
  closeAnswers,
  createSession,
  joinSession,
  openAnswers,
  submitAnswer,
  toRevealView,
  toRoundView,
  toSessionView
} from './game/session.js';
import type { MediaView } from './services/media-service.js';
import { resultsService } from './services/results-service.js';

/** The checks below follow a playlist round by round, so they play it in its order. */
const inOrder = { ...defaultSessionConfig, shuffle: false };

const app = await buildApp();
await app.ready();

let failures = 0;

function check(name: string, condition: boolean, detail?: unknown) {
  if (condition) {
    console.log(`  ok    ${name}`);
  } else {
    failures += 1;
    console.log(`  FAIL  ${name}`, detail === undefined ? '' : JSON.stringify(detail));
  }
}

function section(name: string) {
  console.log(`\n--- ${name} ---`);
}

/**
 * The session cookie a response actually leaves you holding.
 *
 * A response that regenerates the session sets `kune.sid` twice: once empty and
 * expired in 1970 to clear the old id, then again carrying the new one. Reaching
 * for the first match is the obvious move and it hands back an empty string,
 * which looks enough like a cookie to be sent and authenticates nothing.
 */
function sessionCookie(response: { cookies: { name: string; value: string }[] }): string {
  const issued = response.cookies.filter((entry) => entry.name === 'kune.sid' && entry.value !== '');
  return issued.at(-1)?.value ?? '';
}

const login = `smoke_${Date.now()}`;

/**
 * The code on every session built by hand below, through the engine rather than
 * the app. The O is outside the join-code alphabet, so no live room can ever
 * have it, not even beside the one such session handed to the running app.
 */
const HAND_BUILT_CODE = 'SMOKE';

/* ----------------------------- auth and access ---------------------------- */
section('auth');

const anon = await app.inject({ method: 'GET', url: '/api/user' });
check('anonymous /api/user is 200 null', anon.statusCode === 200 && anon.body === 'null', anon.body);

const guarded = await app.inject({ method: 'GET', url: '/api/media' });
check('media requires a session', guarded.statusCode === 401, guarded.statusCode);

const registered = await app.inject({
  method: 'POST',
  url: '/api/user/register',
  payload: { username: login, password: 'hunter2hunter2', email: `${login}@example.com` }
});
check('register is 201', registered.statusCode === 201, registered.body);

const cookie = sessionCookie(registered);
assert(cookie, 'register must set a session cookie');
const headers = { cookie: `kune.sid=${cookie}` };

const shortPassword = await app.inject({
  method: 'POST',
  url: '/api/user/register',
  payload: { username: `${login}_short`, password: 'court', email: `short${login}@example.com` }
});
check('a password under eight characters is rejected', shortPassword.statusCode === 400, shortPassword.statusCode);

const takenAgain = await app.inject({
  method: 'POST',
  url: '/api/user/register',
  payload: { username: login, password: 'hunter2hunter2', email: `dup${login}@example.com` }
});
check('a name already taken is refused', takenAgain.statusCode === 409, takenAgain.statusCode);

/**
 * Guessing, and the two different limits that answer it.
 *
 * The route's rate limit counts requests from one address. The per-account
 * throttle counts failures against one login wherever they come from, which is
 * what a thousand addresses sharing the work would otherwise walk straight past.
 * Both refuse before argon2 runs: 19 MiB of hashing per guess is a denial of
 * service an attacker should not be handed for free.
 */
const attempts: number[] = [];
for (let attempt = 0; attempt < 9; attempt++) {
  const response = await app.inject({
    method: 'POST',
    url: '/api/user/login',
    payload: { username: login, password: 'not-the-password' }
  });
  attempts.push(response.statusCode);
}
check(
  'wrong passwords are refused',
  attempts.slice(0, 5).every((status) => status === 400),
  attempts
);
check('and the account is throttled before the guesses run out', attempts.slice(5).includes(429), attempts);

/**
 * The right password, from an account nobody has been guessing at.
 *
 * Its session cookie must differ from the one registration handed out: writing
 * the user onto whatever session id the browser already carried is session
 * fixation, and it was this file's one real hole.
 */
const fresh = `${login}_fixation`;
const freshRegistered = await app.inject({
  method: 'POST',
  url: '/api/user/register',
  payload: { username: fresh, password: 'hunter2hunter2', email: `${fresh}@example.com` }
});
const freshCookie = sessionCookie(freshRegistered);
assert(freshCookie, 'register must set a session cookie');

const signedIn = await app.inject({
  method: 'POST',
  url: '/api/user/login',
  headers: { cookie: `kune.sid=${freshCookie}` },
  payload: { username: fresh, password: 'hunter2hunter2' }
});
check('the right password signs in', signedIn.statusCode === 200, signedIn.statusCode);

const afterLogin = sessionCookie(signedIn);
check('and logging in issues a session id nobody has seen', afterLogin !== '' && afterLogin !== freshCookie, {
  before: freshCookie.slice(0, 12),
  after: afterLogin.slice(0, 12)
});

/**
 * The sign-in response carries the role, and has to.
 *
 * The frontend builds its account object out of exactly this body, so a missing
 * role here does not fail, it *downgrades*: the server treats the caller as an
 * admin while their browser draws the screens of a member, until some later full
 * page load runs the session probe and quietly corrects it. That is how an admin
 * came to be shown "someone else's quiz, duplicate to edit" on a playlist the
 * API would have let them save, and why a refresh appeared to fix it.
 *
 * Asserted on the key being present rather than on its value, because the point
 * is that the field travels at all.
 */
const loginBody = JSON.parse(signedIn.body) as { role?: string };
check('the sign-in response carries the role', loginBody.role === 'member', signedIn.body);

const registerBody = JSON.parse(freshRegistered.body) as { role?: string };
check('and so does the registration response', registerBody.role === 'member', freshRegistered.body);

/* -------------------------------- kinds ----------------------------------- */
section('media kinds');

const kinds = await app.inject({ method: 'GET', url: '/api/media/kinds', headers });
const kindList = JSON.parse(kinds.body) as { id: string; formFields: unknown[] }[];
check(
  'kind registry is served',
  kindList.length >= 4,
  kindList.map((kind) => kind.id)
);
check(
  'kinds carry form metadata',
  kindList.every((kind) => Array.isArray(kind.formFields))
);

/* -------------------------------- media ----------------------------------- */
section('media CRUD');

const draft = await app.inject({
  method: 'POST',
  url: '/api/media',
  headers,
  payload: { kind: 'blindtest', title: 'Brouillon', answers: [], payload: blindtest.defaultPayload }
});
check('a draft with no video saves', draft.statusCode === 201, draft.body);
const draftItem = JSON.parse(draft.body) as MediaView;
check('the draft is reported not ready', draftItem.readiness.ready === false, draftItem.readiness);
check('and says what is missing', draftItem.readiness.missing.length > 0, draftItem.readiness.missing);

const complete = await app.inject({
  method: 'POST',
  url: '/api/media',
  headers,
  payload: {
    kind: 'blindtest',
    title: 'Dicke Titten',
    category: 'metal',
    date: '2022-04-29',
    answers: [
      { key: 'title', label: 'Titre', value: 'Dicke Titten', points: 3 },
      { key: 'artist', label: 'Artiste', value: 'Rammstein', points: 2 },
      { key: 'year', label: 'Année', value: '2022', points: 1 }
    ],
    payload: { code: 'thJgU9jkdU4', startGuess: 13, endGuess: 23, startReveal: 102, endReveal: 112 }
  }
});
check('a complete blindtest saves', complete.statusCode === 201, complete.body);
const blindItem = JSON.parse(complete.body) as MediaView;
check('and is ready', blindItem.readiness.ready === true, blindItem.readiness);
check('answer defaults are filled in', blindItem.answers[0]?.tolerance === 0.17, blindItem.answers[0]);
/**
 * The clip's own length is the round's length.
 *
 * This item's guess window runs 13s to 23s, so the round is ten seconds and not
 * the kind's default thirty. It used to be thirty whatever the window said,
 * which left every default blind test running ten seconds past the end of its
 * own excerpt: a countdown ticking down over silence.
 */
check('the round is as long as the excerpt', blindItem.effectiveTiming.answerMs === 10_000, blindItem.effectiveTiming);
check(
  'and the reveal is the five seconds a room hears of it',
  blindItem.effectiveTiming.revealMs === 5_000,
  blindItem.effectiveTiming
);

/**
 * An explicit timing still outranks it.
 *
 * The layering is the point: the kind's default, then what the kind reads out of
 * the payload, then whatever the item itself was told. A host who wants thinking
 * time after the music stops can still have it, they just have to say so.
 *
 * Checked through the resolver rather than by saving a second item, because the
 * counts a few checks below are assertions about how much is in the library.
 */
check(
  'an explicit answer time wins',
  resolveTiming({
    kind: 'blindtest',
    timing: { answerMs: 45_000, revealMs: 12_000 },
    payload: blindItem.payload
  }).answerMs === 45_000
);

const badPayload = await app.inject({
  method: 'POST',
  url: '/api/media',
  headers,
  payload: { kind: 'blindtest', title: 'x', answers: [], payload: { ...blindtest.defaultPayload, code: 'short' } }
});
check('a malformed video id is rejected', badPayload.statusCode === 400, badPayload.statusCode);

const badKind = await app.inject({
  method: 'POST',
  url: '/api/media',
  headers,
  payload: { kind: 'not-a-kind', title: 'x', answers: [], payload: {} }
});
check('an unknown kind is rejected', badKind.statusCode === 400, badKind.statusCode);

const spoof = await app.inject({
  method: 'POST',
  url: '/api/media',
  headers,
  payload: {
    kind: 'quiz',
    title: 'spoof',
    answers: [],
    payload: quiz.defaultPayload,
    user_id: 99_999,
    id: 4242
  }
});
const spoofed = JSON.parse(spoof.body) as MediaView;
check('body cannot set user_id', spoofed.user_id === blindItem.user_id, spoofed.user_id);
check('body cannot set id', spoofed.id !== 4242, spoofed.id);

const quizItem = JSON.parse(
  (
    await app.inject({
      method: 'POST',
      url: '/api/media',
      headers,
      payload: {
        kind: 'quiz',
        title: 'Capitale de la Mongolie',
        answers: [
          {
            key: 'answer',
            label: 'Réponse',
            value: 'Oulan-Bator',
            points: 3,
            directBonus: 3,
            choices: ['Oulan-Bator', 'Astana', 'Bichkek', 'Douchanbé']
          }
        ],
        payload: { question: 'Quelle est la capitale de la Mongolie ?', imageUrl: '', explanation: 'Ulaanbaatar.' }
      }
    })
  ).body
) as MediaView;
check('a quiz with choices saves and is ready', quizItem.readiness.ready === true, quizItem.readiness);

const listed = await app.inject({ method: 'GET', url: '/api/media', headers });
check('media lists', (JSON.parse(listed.body) as unknown[]).length === 4, listed.body.length);

const filtered = await app.inject({ method: 'GET', url: '/api/media?kind=quiz', headers });
check('media filters by kind', (JSON.parse(filtered.body) as unknown[]).length === 2, filtered.body);

const searched = await app.inject({ method: 'GET', url: '/api/media?search=Dicke', headers });
check('media searches by title', (JSON.parse(searched.body) as unknown[]).length === 1, searched.body);

const categories = await app.inject({ method: 'GET', url: '/api/media/categories', headers });
check('categories are collected', (JSON.parse(categories.body) as string[]).includes('metal'), categories.body);

const patched = await app.inject({
  method: 'PATCH',
  url: `/api/media/${blindItem.id}`,
  headers,
  payload: {
    kind: 'blindtest',
    title: 'Dicke Titten (corrigé)',
    answers: blindItem.answers,
    payload: blindItem.payload
  }
});
check('media updates', (JSON.parse(patched.body) as MediaView).title === 'Dicke Titten (corrigé)', patched.body);

/* ------------------------------- duplicating ------------------------------ */
section('duplicating media');

const copied = await app.inject({ method: 'POST', url: `/api/media/${quizItem.id}/duplicate`, headers });
check('media duplicates', copied.statusCode === 201, copied.body);
const copy = JSON.parse(copied.body) as MediaView;
check('the copy is a new item', copy.id !== quizItem.id, { original: quizItem.id, copy: copy.id });
check('the copy is named as one', copy.title === `${quizItem.title} (copie)`, copy.title);
check('the content comes across', JSON.stringify(copy.payload) === JSON.stringify(quizItem.payload));
check('and so do the answers', copy.answers.length === quizItem.answers.length, copy.answers.length);
check('the copy is ready if the original was', copy.readiness.ready === quizItem.readiness.ready);

const copiedTwice = await app.inject({ method: 'POST', url: `/api/media/${quizItem.id}/duplicate`, headers });
const secondCopy = JSON.parse(copiedTwice.body) as MediaView;
check('a second copy is numbered', secondCopy.title === `${quizItem.title} (copie 2)`, secondCopy.title);

// Copying the copy must not stack suffixes.
const copiedCopy = await app.inject({ method: 'POST', url: `/api/media/${copy.id}/duplicate`, headers });
const thirdCopy = JSON.parse(copiedCopy.body) as MediaView;
check('copies of copies do not stack', thirdCopy.title === `${quizItem.title} (copie 3)`, thirdCopy.title);

for (const doomed of [copy.id, secondCopy.id, thirdCopy.id]) {
  await app.inject({ method: 'DELETE', url: `/api/media/${doomed}`, headers });
}

const missingCopy = await app.inject({ method: 'POST', url: '/api/media/999999/duplicate', headers });
check('duplicating something that does not exist is 404', missingCopy.statusCode === 404, missingCopy.statusCode);

/* ------------------------------- playlists -------------------------------- */
section('playlists');

const playlist = await app.inject({
  method: 'POST',
  url: '/api/playlists',
  headers,
  payload: { name: 'Soirée test', public: true, mediaIds: [blindItem.id, quizItem.id, draftItem.id] }
});
check('playlist creates with contents', playlist.statusCode === 201, playlist.body);
const playlistView = JSON.parse(playlist.body) as {
  id: number;
  items: MediaView[];
  kindCounts: Record<string, number>;
  notReadyCount: number;
  owner: { login: string } | null;
};
check(
  'order is preserved',
  playlistView.items[0]?.id === blindItem.id,
  playlistView.items.map((i) => i.id)
);
check('owner is nested', playlistView.owner?.login === login, playlistView.owner);
check('kinds are counted', playlistView.kindCounts.blindtest === 2, playlistView.kindCounts);
check('the draft counts as not ready', playlistView.notReadyCount === 1, playlistView.notReadyCount);

const reordered = await app.inject({
  method: 'PATCH',
  url: `/api/playlists/${playlistView.id}`,
  headers,
  payload: { mediaIds: [quizItem.id, blindItem.id] }
});
const reorderedView = JSON.parse(reordered.body) as { items: MediaView[] };
check(
  'reordering works',
  reorderedView.items[0]?.id === quizItem.id,
  reorderedView.items.map((i) => i.id)
);
check('and dropping an item works', reorderedView.items.length === 2, reorderedView.items.length);

/**
 * A list bigger than Fastify's default body limit still gets through.
 *
 * The item cap is half a million, and a request carrying that many ids is
 * megabytes: without the route's own limit it was refused as too large before
 * the cap was ever reached. The repeats are dropped by the save, so the
 * playlist comes out exactly as it went in.
 */
const longList = [quizItem.id, blindItem.id, ...Array.from({ length: 300_000 }, () => quizItem.id)];
const longSave = await app.inject({
  method: 'PATCH',
  url: `/api/playlists/${playlistView.id}`,
  headers,
  payload: { mediaIds: longList }
});
check('a playlist request over a megabyte is accepted', longSave.statusCode === 200, {
  status: longSave.statusCode,
  bytes: JSON.stringify({ mediaIds: longList }).length
});
check(
  'and saves what it names, once each',
  (JSON.parse(longSave.body) as { items?: MediaView[] }).items?.map((item) => item.id).join() ===
    [quizItem.id, blindItem.id].join()
);

const renamed = await app.inject({
  method: 'PATCH',
  url: `/api/playlists/${playlistView.id}`,
  headers,
  payload: { name: 'Renommée' }
});
const renamedView = JSON.parse(renamed.body) as { name: string; items: unknown[] };
check('a metadata-only patch keeps contents', renamedView.items.length === 2, renamedView.items.length);

const clonedPlaylist = await app.inject({
  method: 'POST',
  url: `/api/playlists/${playlistView.id}/duplicate`,
  headers
});
check('playlist duplicates', clonedPlaylist.statusCode === 201, clonedPlaylist.body);
const clonedView = JSON.parse(clonedPlaylist.body) as {
  id: number;
  name: string;
  public: boolean | null;
  items: MediaView[];
  dropped: number;
};
check('the copy is a new playlist', clonedView.id !== playlistView.id, clonedView.id);
check('named as a copy', clonedView.name === 'Renommée (copie)', clonedView.name);
check(
  'contents and order come across',
  clonedView.items.map((item) => item.id).join() === [quizItem.id, blindItem.id].join(),
  clonedView.items.map((item) => item.id)
);
check('nothing was dropped', clonedView.dropped === 0, clonedView.dropped);
// Publishing is a decision, and copying something public is not making it.
check('the copy is private whatever the original was', clonedView.public === false, clonedView.public);

// The media itself is shared with the copy, not forked: a playlist is an
// arrangement, and duplicating one must not double the library.
const libraryAfterClone = await app.inject({ method: 'GET', url: '/api/media', headers });
check(
  'duplicating a playlist copies no media',
  (JSON.parse(libraryAfterClone.body) as unknown[]).length === 4,
  (JSON.parse(libraryAfterClone.body) as unknown[]).length
);

await app.inject({ method: 'DELETE', url: `/api/playlists/${clonedView.id}`, headers });

/* ---------------------------- database explorer --------------------------- */
section('database explorer');

{
  const memberLook = await app.inject({ method: 'GET', url: '/api/admin/db/tables', headers });
  check('a member cannot open the explorer', memberLook.statusCode === 403, memberLook.statusCode);

  /**
   * Promoted for this block only, on the session itself.
   *
   * The role is read from the session, which is why the CLI signs people out:
   * a fresh sign-in is what copies a new role in. Signing in again here would
   * run into the login limit the throttling checks above have just used up,
   * so the session row gets the role a fresh sign-in would have given it, and
   * gets it back afterwards, before anything below relies on a member.
   */
  const setRole = (role: string) =>
    db
      .update(sessions)
      .set({ data: sql`json_set(${sessions.data}, '$.user.role', ${role})` })
      .where(sql`json_extract(${sessions.data}, '$.user.login') = ${login}`)
      .run();
  setRole('super-admin');
  const superHeaders = headers;

  const tables = await app.inject({ method: 'GET', url: '/api/admin/db/tables', headers: superHeaders });
  const listed = (JSON.parse(tables.body) as { tables?: { name: string }[] }).tables ?? [];
  check(
    'a super-admin lists the tables',
    tables.statusCode === 200 && listed.some((t) => t.name === 'Users'),
    tables.body
  );

  const people = await app.inject({ method: 'GET', url: '/api/admin/db/tables/Users', headers: superHeaders });
  const page = JSON.parse(people.body) as { columns: { name: string }[]; rows: { cells: unknown[] }[] };
  const at = (column: string) => page.columns.findIndex((candidate) => candidate.name === column);
  const mine = page.rows.find((row) => row.cells[at('login')] === login);
  check('and reads usernames', mine !== undefined, people.body.slice(0, 300));
  check('but never an e-mail address', !people.body.includes('@example.com'), mine?.cells[at('email')]);

  const sorted = await app.inject({
    method: 'GET',
    url: '/api/admin/db/tables/Users?sort=email',
    headers: superHeaders
  });
  check('nor sorts by one', sorted.statusCode === 400, sorted.statusCode);

  setRole('member');
  const demoted = await app.inject({ method: 'GET', url: '/api/admin/db/tables', headers });
  check('and the role goes with the session', demoted.statusCode === 403, demoted.statusCode);
}

/* --------------------------- cross-user isolation ------------------------- */
section('isolation');

const other = await app.inject({
  method: 'POST',
  url: '/api/user/register',
  payload: { username: `${login}_b`, password: 'hunter2hunter2', email: `b${login}@example.com` }
});
const otherCookie = other.cookies.find((entry) => entry.name === 'kune.sid');
assert(otherCookie);
const otherHeaders = { cookie: `${otherCookie.name}=${otherCookie.value}` };

const otherMedia = await app.inject({ method: 'GET', url: '/api/media', headers: otherHeaders });
check(
  'a second user sees no media of the first',
  (JSON.parse(otherMedia.body) as unknown[]).length === 0,
  otherMedia.body
);

const crossDelete = await app.inject({
  method: 'DELETE',
  url: `/api/media/${blindItem.id}`,
  headers: otherHeaders
});
check('a second user cannot delete media', crossDelete.statusCode === 404, crossDelete.statusCode);

const crossEdit = await app.inject({
  method: 'PATCH',
  url: `/api/playlists/${playlistView.id}`,
  headers: otherHeaders,
  payload: { name: 'détournée' }
});
check('public does not mean editable', crossEdit.statusCode === 404, crossEdit.statusCode);

/**
 * A public playlist can be taken as a starting point, but the media in it belongs
 * to its author, so the arrangement arrives empty and says so. Without `dropped`
 * this would look like a copy that silently lost everything.
 */
const crossClone = await app.inject({
  method: 'POST',
  url: `/api/playlists/${playlistView.id}/duplicate`,
  headers: otherHeaders
});
check('a public playlist can be copied', crossClone.statusCode === 201, crossClone.statusCode);
const crossCloneView = JSON.parse(crossClone.body) as { id: number; items: unknown[]; dropped: number };
check("but not another user's media with it", crossCloneView.items.length === 0, crossCloneView.items.length);
check('and the copy reports what it could not take', crossCloneView.dropped === 2, crossCloneView.dropped);

await app.inject({ method: 'DELETE', url: `/api/playlists/${crossCloneView.id}`, headers: otherHeaders });

// A crafted request must not be able to pull another user's media into a playlist.
const otherPlaylist = await app.inject({
  method: 'POST',
  url: '/api/playlists',
  headers: otherHeaders,
  payload: { name: 'vol', mediaIds: [blindItem.id] }
});
const stolen = JSON.parse(otherPlaylist.body) as { items: unknown[] };
check("another user's media cannot be linked", stolen.items.length === 0, stolen.items);

/* ------------------------- friends, groups, activities -------------------- */
section('groups');

{
  const anonymous = await app.inject({ method: 'GET', url: '/api/groups' });
  check('groups need a session', anonymous.statusCode === 401, anonymous.statusCode);

  const ungranted = await app.inject({ method: 'GET', url: '/api/social', headers });
  check(
    'a member starts with no way to start groups',
    (JSON.parse(ungranted.body) as { canStart?: boolean }).canStart === false,
    ungranted.body
  );
  const refused = await app.inject({
    method: 'POST',
    url: '/api/groups',
    headers,
    payload: { name: 'Soirées' }
  });
  check('nor to make one', refused.statusCode === 403 && refused.body.includes('no-access'), refused.body);
  const grantRefused = await app.inject({
    method: 'PUT',
    url: '/api/groups-access',
    headers,
    payload: { login, granted: true }
  });
  check('nor to grant it to themselves', grantRefused.statusCode === 403, grantRefused.statusCode);

  db.update(users).set({ groups_access: 1 }).where(eq(users.login, login)).run();

  const asked = await app.inject({ method: 'POST', url: '/api/friends', headers, payload: { login: `${login}_b` } });
  check('a granted member asks a friend', asked.statusCode === 200 && asked.body.includes('outgoing'), asked.body);
  const friendId = (JSON.parse(asked.body) as { friend: { id: number } }).friend.id;
  const me = (JSON.parse((await app.inject({ method: 'GET', url: '/api/user', headers })).body) as { id: number }).id;
  const accepted = await app.inject({ method: 'POST', url: `/api/friends/${me}/accept`, headers: otherHeaders });
  check('who accepts without any grant', accepted.statusCode === 204, accepted.body);

  const created = await app.inject({ method: 'POST', url: '/api/groups', headers, payload: { name: 'Soirées' } });
  check('a group is made', created.statusCode === 201, created.body);
  const groupId = (JSON.parse(created.body) as { id: number }).id;
  const hidden = await app.inject({ method: 'GET', url: `/api/groups/${groupId}`, headers: otherHeaders });
  check('and hidden from who is not in it', hidden.statusCode === 404, hidden.statusCode);

  const added = await app.inject({
    method: 'POST',
    url: `/api/groups/${groupId}/members`,
    headers,
    payload: { userId: friendId }
  });
  check('a friend is added', added.statusCode === 200, added.body);

  const planned = await app.inject({
    method: 'POST',
    url: `/api/groups/${groupId}/activities`,
    headers: otherHeaders,
    payload: {
      title: 'Sushi',
      startsAt: new Date(Date.now() + 86_400_000).toISOString(),
      endsAt: new Date(Date.now() + 86_400_000 + 5 * 3_600_000).toISOString(),
      mediaUrl: 'https://youtu.be/dQw4w9WgXcQ',
      maxPlaces: 1
    }
  });
  check('who may plan in it', planned.statusCode === 201, planned.body);
  const activity = JSON.parse(planned.body) as { id: number; illustration: { kind: string } | null };
  check('and their link is read as a video', activity.illustration?.kind === 'youtube', activity.illustration);

  const full = await app.inject({
    method: 'PUT',
    url: `/api/activities/${activity.id}/answer`,
    headers,
    payload: { answer: 'yes' }
  });
  check('the last place is not taken twice', full.statusCode === 409 && full.body.includes('full'), full.body);
  const maybe = await app.inject({
    method: 'PUT',
    url: `/api/activities/${activity.id}/answer`,
    headers,
    payload: { answer: 'maybe' }
  });
  check('but maybe is always an answer', maybe.statusCode === 200, maybe.body);

  const agenda = await app.inject({ method: 'GET', url: '/api/activities', headers });
  check('and it is on the agenda', (JSON.parse(agenda.body) as unknown[]).length === 1, agenda.body);

  const badTimes = await app.inject({
    method: 'POST',
    url: `/api/groups/${groupId}/activities`,
    headers,
    payload: { title: 'Backwards', startsAt: '2026-12-13T22:00:00Z', endsAt: '2026-12-13T19:00:00Z' }
  });
  check('an end before its start is refused', badTimes.statusCode === 400 && badTimes.body.includes('bad-times'), badTimes.body);

  const gone = await app.inject({ method: 'DELETE', url: `/api/groups/${groupId}`, headers });
  check('the owner deletes the group', gone.statusCode === 204, gone.statusCode);
  await app.inject({ method: 'DELETE', url: `/api/friends/${friendId}`, headers });
  db.update(users).set({ groups_access: 0 }).where(eq(users.login, login)).run();
}

/* ------------------------------ game session ------------------------------ */
section('game session');

const started = await app.inject({
  method: 'POST',
  url: '/api/play/sessions',
  headers,
  payload: { playlistId: playlistView.id }
});
check('a session starts', started.statusCode === 201, started.body);
const session = JSON.parse(started.body) as {
  code: string;
  hostToken: string;
  total: number;
  skipped: unknown[];
};
check('the join code is five characters', session.code.length === 5, session.code);
check('a host token is issued', typeof session.hostToken === 'string' && session.hostToken.length > 10);
check('only ready media is queued', session.total === 2, session.total);

const lookup = await app.inject({ method: 'GET', url: `/api/play/sessions/${session.code}` });
check('the code can be looked up without a login', lookup.statusCode === 200, lookup.statusCode);
check('the lookup leaks no media', !lookup.body.includes('Rammstein'), lookup.body);

const lowercase = await app.inject({ method: 'GET', url: `/api/play/sessions/${session.code.toLowerCase()}` });
check('codes are case-insensitive', lowercase.statusCode === 200, lowercase.statusCode);

const missing = await app.inject({ method: 'GET', url: '/api/play/sessions/ZZZZZ' });
check('an unknown code is 404', missing.statusCode === 404, missing.statusCode);

/**
 * The launch screen's genres and length, on a playlist of its own: an easy clip
 * filed under "metal" and a quiz with no category, which a room may keep either
 * of. The quiz has no difficulty, so no window ever drops it.
 */
const easyMetal = JSON.parse(
  (
    await app.inject({
      method: 'POST',
      url: '/api/media',
      headers,
      payload: {
        kind: 'blindtest',
        title: 'Du hast',
        category: 'metal',
        answers: [{ key: 'title', label: 'Titre', value: 'Du hast', points: 3 }],
        payload: { code: 'W3q8Od5qJio', startGuess: 10, endGuess: 20, startReveal: 30, endReveal: 40, difficulty: 20 }
      }
    })
  ).body
) as MediaView;
const genrePlaylist = JSON.parse(
  (
    await app.inject({
      method: 'POST',
      url: '/api/playlists',
      headers,
      payload: { name: 'genres', mediaIds: [easyMetal.id, quizItem.id] }
    })
  ).body
) as { id: number };
const startWith = (body: Record<string, unknown>) =>
  app.inject({ method: 'POST', url: '/api/play/sessions', headers, payload: { playlistId: genrePlaylist.id, ...body } });
const totalOf = (response: { body: string }) => (JSON.parse(response.body) as { total?: number }).total;

const metalOnly = await startWith({ genres: [{ category: 'metal', difficultyMin: 0, difficultyMax: 100 }] });
check('a room can keep one genre', totalOf(metalOnly) === 1, metalOnly.body);
const uncategorised = await startWith({ genres: [{ category: '', difficultyMin: 50, difficultyMax: 100 }] });
check('the media with no genre are a genre of their own', totalOf(uncategorised) === 1, uncategorised.body);
const tooHard = await startWith({ genres: [{ category: 'metal', difficultyMin: 50, difficultyMax: 100 }] });
check('a clip outside its window is not dealt', tooHard.statusCode === 400, tooHard.body);
const noGenre = await startWith({ genres: [{ category: 'jazz' }] });
check('a set of genres the playlist does not have cannot start', noGenre.statusCode === 400, noGenre.statusCode);
const oneRound = await startWith({ maxRounds: 1 });
check('a room can be cut to a length', totalOf(oneRound) === 1, oneRound.body);
for (const extra of [metalOnly, uncategorised, oneRound]) {
  await app.inject({
    method: 'DELETE',
    url: `/api/play/sessions/${(JSON.parse(extra.body) as { code: string }).code}`,
    headers
  });
}
await app.inject({ method: 'DELETE', url: `/api/playlists/${genrePlaylist.id}`, headers });
await app.inject({ method: 'DELETE', url: `/api/media/${easyMetal.id}`, headers });

const emptyPlaylist = await app.inject({
  method: 'POST',
  url: '/api/playlists',
  headers,
  payload: { name: 'vide', mediaIds: [] }
});
const emptyStart = await app.inject({
  method: 'POST',
  url: '/api/play/sessions',
  headers,
  payload: { playlistId: (JSON.parse(emptyPlaylist.body) as { id: number }).id }
});
check('an empty playlist cannot start', emptyStart.statusCode === 400, emptyStart.statusCode);

const draftOnly = await app.inject({
  method: 'POST',
  url: '/api/playlists',
  headers,
  payload: { name: 'brouillons', mediaIds: [draftItem.id] }
});
const draftStart = await app.inject({
  method: 'POST',
  url: '/api/play/sessions',
  headers,
  payload: { playlistId: (JSON.parse(draftOnly.body) as { id: number }).id }
});
check('a playlist of drafts cannot start', draftStart.statusCode === 400, draftStart.statusCode);

/* ------------------------ engine: scoring and redaction ------------------- */
section('engine');

clearAssets();

const items = await app.inject({ method: 'GET', url: `/api/playlists/${playlistView.id}`, headers });
const playable = (JSON.parse(items.body) as { items: MediaView[] }).items;

/**
 * JSON is compressed by the app. The proxy in front only compresses the types
 * on its own list, and `application/json` was not on it.
 */
const squeezed = await app.inject({
  method: 'GET',
  url: `/api/playlists/${playlistView.id}`,
  headers: { ...headers, 'accept-encoding': 'br, gzip' }
});
check('the API answers in brotli when asked', squeezed.headers['content-encoding'] === 'br', squeezed.headers);
check(
  'and it unpacks to the same response',
  brotliDecompressSync(squeezed.rawPayload).toString() === items.body,
  squeezed.rawPayload.length
);

const state = createSession({
  playlistName: 'test',
  playlistId: null,
  hostUserId: 1,
  items: playable,
  config: inOrder,
  code: HAND_BUILT_CODE
});

const alice = joinSession(state, 'Alice', undefined).player;
const bob = joinSession(state, 'Bob', undefined).player;
const clash = joinSession(state, 'Alice', undefined).player;
check('duplicate names are disambiguated', clash.name !== alice.name, [alice.name, clash.name]);

const rejoin = joinSession(state, 'Alice', alice.token);
check('a token reclaims the same seat', rejoin.player.id === alice.id && rejoin.reconnected, rejoin.player.id);

// Simulate two very different connections.
alice.rttMs = 40;
bob.rttMs = 600;

advance(state, (id) => playable.find((item) => item.id === id));
check('the first round opens', state.round !== null && state.phase === 'playing', state.phase);

const round = state.round;
assert(round);

const context = { imageUrl: (source: string) => `/api/play/asset/token-for-${source}` };
const aliceView = toRoundView(state, alice.id, context);
assert(aliceView);

check('players never receive answer values', !JSON.stringify(aliceView).includes('Oulan-Bator'), aliceView.fields);
check('field prompts are sent', aliceView.fields.length > 0, aliceView.fields);
check(
  'choices are withheld until revealed',
  aliceView.fields.every((field) => field.choices === undefined),
  aliceView.fields
);
check(
  'but the player is told choices exist',
  aliceView.fields.some((field) => field.hasChoices),
  aliceView.fields
);

const firstFieldKey = round.answers[0]?.key ?? '';
const correctValue = round.answers[0]?.value ?? '';

// Bob pressed first in real time but his packet arrives later.
const bobResult = submitAnswer({
  state,
  playerId: bob.id,
  roundId: round.id,
  fieldKey: firstFieldKey,
  value: correctValue,
  claimedAt: round.phaseStartAt + 1_000,
  receivedAt: round.phaseStartAt + 1_400
});
const aliceResult = submitAnswer({
  state,
  playerId: alice.id,
  roundId: round.id,
  fieldKey: firstFieldKey,
  value: correctValue,
  claimedAt: round.phaseStartAt + 1_200,
  receivedAt: round.phaseStartAt + 1_230
});
check('both answers accepted', bobResult.ok && aliceResult.ok, [bobResult, aliceResult]);
check('both judged correct', bobResult.correct === true && aliceResult.correct === true);

const wrong = submitAnswer({
  state,
  playerId: alice.id,
  roundId: round.id,
  fieldKey: firstFieldKey,
  value: 'totalement faux',
  claimedAt: round.phaseStartAt + 2_000,
  receivedAt: round.phaseStartAt + 2_000
});
check('a field already solved is refused', wrong.ok === false, wrong);

const typo = submitAnswer({
  state,
  playerId: clash.id,
  roundId: round.id,
  fieldKey: firstFieldKey,
  value: correctValue.slice(0, -1) + correctValue.slice(-1).toUpperCase(),
  claimedAt: round.phaseStartAt + 3_000,
  receivedAt: round.phaseStartAt + 3_000
});
check('case differences still match', typo.correct === true, typo);

closeAnswers(state);
check('the round moves to reveal', state.round?.phase === 'reveal', state.round?.phase);

const bobScore = state.players[bob.id]?.totalScore ?? 0;
const aliceScore = state.players[alice.id]?.totalScore ?? 0;
check('lag compensation puts Bob first despite arriving later', bobScore > aliceScore, { bobScore, aliceScore });

const revealed = toSessionView(state, alice.id, false, context);
check('the reveal carries the answers', revealed.reveal !== null && revealed.reveal.answers.length > 0);
check('reveal scores are attributed', (revealed.reveal?.roundScores.length ?? 0) >= 2, revealed.reveal?.roundScores);

const lateAnswer = submitAnswer({
  state,
  playerId: alice.id,
  roundId: round.id,
  fieldKey: firstFieldKey,
  value: correctValue,
  claimedAt: Date.now(),
  receivedAt: Date.now()
});
check('answers are refused once closed', lateAnswer.ok === false, lateAnswer);

advance(state, (id) => playable.find((item) => item.id === id));
check('the session advances to the next round', state.round?.index === 1, state.round?.index);

advance(state, (id) => playable.find((item) => item.id === id));
check('the session finishes after the last round', state.phase === 'finished', state.phase);

/* ------------------------- answers are not aimed -------------------------- */
section('pooled answers');

{
  // Three written answers on one item. A player types what they know, into whatever
  // box is in front of them, and each answer counts once.
  const film = [
    answerFieldSchema.parse({ key: 'subject', label: 'Film', value: 'Terminator 2', points: 3 }),
    answerFieldSchema.parse({ key: 'year', label: 'Année', value: '1991', points: 1 })
  ];
  const item: MediaView = {
    ...quizItem,
    id: 9_001,
    answers: film,
    payload: { question: 'Ce film ?', imageUrl: '', explanation: '' }
  };

  const pool = createSession({
    playlistName: 'pool',
    playlistId: playlistView.id,
    hostUserId: 1,
    items: [item],
    config: sessionConfigSchema.parse({ shuffle: false, attemptsPerField: 2 }),
    code: HAND_BUILT_CODE
  });
  const solo = joinSession(pool, 'Solo', undefined).player;
  // Somebody still thinking, so the round stays open once Solo has found everything.
  joinSession(pool, 'Idle', undefined);
  advance(pool, () => item);

  const into = (value: string, fieldKey: string) =>
    submitAnswer({
      state: pool,
      playerId: solo.id,
      roundId: pool.round?.id ?? '',
      fieldKey,
      value,
      claimedAt: Date.now(),
      receivedAt: Date.now()
    });

  const year = into('1991', 'subject');
  check('the year counts when typed into the film box', year.correct === true, year);
  check(
    'and it is credited to the year',
    pool.round?.submissions.some((s) => s.fieldKey === 'year' && s.correct) === true
  );

  check('the film still counts afterwards', into('Terminator 2', 'subject').correct === true);
  check('but nobody scores the same answer twice', into('1991', 'subject').error === 'Déjà trouvé');

  // The wrong-guess allowance covers the round rather than one prompt: two tries on
  // each of two written answers is four, unpartitioned.
  const spam = createSession({
    playlistName: 'pool',
    playlistId: playlistView.id,
    hostUserId: 1,
    items: [item],
    config: sessionConfigSchema.parse({ shuffle: false, attemptsPerField: 2 }),
    code: HAND_BUILT_CODE
  });
  const waster = joinSession(spam, 'Waster', undefined).player;
  joinSession(spam, 'Idle', undefined);
  advance(spam, () => item);
  const guesses = [1, 2, 3, 4, 5].map((n) =>
    submitAnswer({
      state: spam,
      playerId: waster.id,
      roundId: spam.round?.id ?? '',
      fieldKey: 'subject',
      value: `bogus ${n}`,
      claimedAt: Date.now(),
      receivedAt: Date.now()
    })
  );
  check(
    'four wrong guesses are accepted',
    guesses.slice(0, 4).every((r) => r.ok)
  );
  check('the fifth is refused for the round', guesses[4]?.error === "Plus d'essais pour ce tour", guesses[4]);
  check(
    'and every written answer is then locked',
    (toRoundView(spam, waster.id, { imageUrl: () => '' })?.lockedFieldKeys.length ?? 0) === 2
  );
}

/* ------------------------------- estimation ------------------------------- */
section('estimation');

{
  // One number each, closest wins. Every submission is a commitment, not an attempt.
  const item: MediaView = {
    ...quizItem,
    id: 9_002,
    kind: 'estimation',
    answers: [answerFieldSchema.parse({ key: 'estimate', value: '100', points: 3 })],
    payload: { question: 'Combien de km ?', imageUrl: '', unit: 'km' }
  };

  const est = createSession({
    playlistName: 'estimation',
    playlistId: playlistView.id,
    hostUserId: 1,
    items: [item],
    config: inOrder,
    code: HAND_BUILT_CODE
  });
  const near = joinSession(est, 'Near', undefined).player;
  const far = joinSession(est, 'Far', undefined).player;
  const exact = joinSession(est, 'Exact', undefined).player;
  advance(est, () => item);
  const roundId = est.round?.id ?? '';

  const send = (playerId: string, value: string) =>
    submitAnswer({
      state: est,
      playerId,
      roundId,
      fieldKey: 'estimate',
      value,
      claimedAt: Date.now(),
      receivedAt: Date.now()
    });

  check('a non-number is refused', send(near.id, 'beaucoup').error === 'Entre un nombre');
  check('a number is accepted', send(near.id, '150').ok === true);
  send(near.id, '110');
  check(
    'a revision replaces the previous number',
    est.round?.submissions.filter((s) => s.playerId === near.id).length === 1,
    est.round?.submissions
  );
  send(far.id, '1 000');
  send(exact.id, '100');

  closeAnswers(est);
  const scored = est.round?.scored ?? {};
  check(
    'closer numbers score higher',
    (scored[exact.id] ?? 0) > (scored[near.id] ?? 0) && (scored[near.id] ?? 0) > (scored[far.id] ?? 0),
    scored
  );
  check('the exact value earns its bonus', scored[exact.id] === 4.5, scored);

  const reveal = toRevealView(est);
  check(
    'the reveal lists every guess, closest first',
    reveal?.guesses?.map((guess) => guess.name).join(',') === 'Exact,Near,Far',
    reveal?.guesses
  );
  check('deltas are signed', reveal?.guesses?.some((guess) => guess.delta === 10) === true, reveal?.guesses);

  // Finish the game: the ceremony appears, and the history row is written.
  advance(est, () => item);
  check('the estimation session finishes', est.phase === 'finished', est.phase);

  const finalView = toSessionView(est, null, true, { imageUrl: () => '' });
  check('the ceremony hands out awards', (finalView.final?.awards.length ?? 0) > 0, finalView.final);

  await resultsService.record(est);

  const history = await app.inject({ method: 'GET', url: '/api/play/results', headers });
  check(
    'history lists the recorded game',
    history.statusCode === 200 && (JSON.parse(history.body) as unknown[]).length === 1,
    history.body
  );

  const careers = await app.inject({ method: 'GET', url: '/api/play/careers', headers });
  const careerRows = JSON.parse(careers.body) as { name: string; wins: number }[];
  check('careers aggregate by nickname', careerRows.find((row) => row.name === 'Exact')?.wins === 1, careerRows);

  const anonymousHistory = await app.inject({ method: 'GET', url: '/api/play/results' });
  check('history requires a login', anonymousHistory.statusCode === 401, anonymousHistory.statusCode);
}

/* ------------------- the stage reaches the people playing ----------------- */
section('who gets the media');
{
  /**
   * A television is opt-in now, and this is the check that says so.
   *
   * It used to be assumed: a launched game always behaved as though somebody
   * were sitting at a big screen, the clip played there and nowhere else, and
   * every phone in the room got a question with no picture and no sound. There
   * was no setting to say otherwise — the no-television case existed only
   * inside quick match, unnamed, as a side effect of having no host.
   */
  const item: MediaView = {
    ...quizItem,
    id: 9_100,
    kind: 'blindtest',
    answers: [answerFieldSchema.parse({ key: 'title', value: 'Africa', points: 3 })],
    payload: { code: 'dQw4w9WgXcQ', startGuess: 0, endGuess: 20, startReveal: 40, endReveal: 60 }
  };

  const noTv = createSession({
    playlistName: 'no telly',
    playlistId: playlistView.id,
    hostUserId: 1,
    items: [item],
    config: inOrder,
    code: HAND_BUILT_CODE
  });
  const alone = joinSession(noTv, 'Phone', undefined).player;
  advance(noTv, () => item);
  const phone = toSessionView(noTv, alone.id, false, { imageUrl: () => '' });
  check('with no television, every phone is a stage', phone.stageRound?.kind === 'blindtest', phone.stageRound);

  const withTv = createSession({
    playlistName: 'telly',
    playlistId: playlistView.id,
    hostUserId: 1,
    items: [item],
    config: { ...inOrder, tv: true },
    code: HAND_BUILT_CODE
  });
  const seated = joinSession(withTv, 'Phone', undefined).player;
  advance(withTv, () => item);
  const withScreen = toSessionView(withTv, seated.id, false, { imageUrl: () => '' });
  check('with one, the clip belongs to it alone', withScreen.stageRound === undefined, withScreen.stageRound);
  check('and the phones are told there is one', withScreen.tvOnly && withScreen.tvPlayerId === null, {
    tvOnly: withScreen.tvOnly,
    tvPlayerId: withScreen.tvPlayerId
  });

  /**
   * The television can be one of the phones, and then it is the only one.
   *
   * This is the case the old "there is a television" switch could not express:
   * the big screen in the room is somebody's handset on an HDMI cable, so the
   * clip has to reach *that* device and no other. The host appoints it in the
   * lobby, which is the earliest moment the device exists to be pointed at.
   */
  withTv.tvPlayerId = seated.id;
  const appointed = toSessionView(withTv, seated.id, false, { imageUrl: () => '' });
  check('an appointed phone becomes the stage', appointed.stageRound?.kind === 'blindtest', appointed.stageRound);

  const other = joinSession(withTv, 'Someone else', undefined).player;
  const bystander = toSessionView(withTv, other.id, false, { imageUrl: () => '' });
  check('and nobody else does', bystander.stageRound === undefined, bystander.stageRound);

  /**
   * A television that left the room is not one.
   *
   * Kicked, or gone for good: rather than playing the media nowhere, the
   * appointment falls back to the host screen, which is always present.
   */
  delete withTv.players[seated.id];
  const orphaned = toSessionView(withTv, other.id, false, { imageUrl: () => '' });
  check('a departed television falls back to the host screen', orphaned.tvPlayerId === null, orphaned.tvPlayerId);

  /**
   * Only a kind the host screen presents alone travels this way.
   *
   * Everything else already reaches a player through its redacted presentation,
   * whose image URLs are opaque per-round tokens. Handing those kinds the raw
   * payload as well would put the answer in a filename — `/guess_img/Arnold.jpg`
   * names the man in the picture.
   */
  const picture: MediaView = {
    ...quizItem,
    id: 9_101,
    kind: 'image-reveal',
    answers: [answerFieldSchema.parse({ key: 'subject', value: 'Arnold', points: 3 })],
    payload: { src: '/guess_img/Arnold.jpg', mode: 'blur', intensity: 40, startZoom: 1 }
  };
  const noTvPicture = createSession({
    playlistName: 'no telly, a picture',
    playlistId: playlistView.id,
    hostUserId: 1,
    items: [picture],
    config: inOrder,
    code: HAND_BUILT_CODE
  });
  const looker = joinSession(noTvPicture, 'Phone', undefined).player;
  advance(noTvPicture, () => picture);
  const pictureView = toSessionView(noTvPicture, looker.id, false, { imageUrl: () => '/asset/opaque' });
  check('a picture round never ships its own filename', !pictureView.stageRound, pictureView.stageRound);
  check(
    'with no television it still reaches the phone, through its presentation',
    (pictureView.round?.presentation as { imageUrl?: string }).imageUrl === '/asset/opaque',
    pictureView.round?.presentation
  );

  /**
   * "On the television only" means the picture too, not only the clip.
   *
   * This is the half a per-kind flag could never express. A picture round and a
   * memory panel are `presentedByHost: false` because normally every screen may
   * show them — but a room that asked for one screen asked for one screen, and a
   * grid of forty faces mirrored onto every phone is a different, easier game.
   * The question keeps travelling either way: one you cannot read is not one you
   * can answer.
   */
  const question: MediaView = {
    ...quizItem,
    id: 9_102,
    kind: 'quiz',
    payload: { question: 'Quelle est la capitale de la Mongolie ?', imageUrl: '', explanation: '' }
  };
  const byId = new Map([picture, question].map((entry) => [entry.id, entry]));

  const pictureOnTv = createSession({
    playlistName: 'telly, a picture',
    playlistId: playlistView.id,
    hostUserId: 1,
    items: [picture, question],
    config: { ...inOrder, tv: true },
    code: HAND_BUILT_CODE
  });
  const watcher = joinSession(pictureOnTv, 'Phone', undefined).player;
  advance(pictureOnTv, (id) => byId.get(id));
  const watched = toSessionView(pictureOnTv, watcher.id, false, { imageUrl: () => '/asset/opaque' });
  check(
    'with a television, a phone gets no picture',
    (watched.round?.presentation as { imageUrl?: string }).imageUrl === undefined,
    watched.round?.presentation
  );

  const tvSide = toSessionView(pictureOnTv, null, true, { imageUrl: () => '/asset/opaque' });
  check('and the host screen still has the round', tvSide.hostRound?.kind === 'image-reveal', tvSide.hostRound?.kind);

  advance(pictureOnTv, (id) => byId.get(id));
  const questionOnPhone = toSessionView(pictureOnTv, watcher.id, false, { imageUrl: () => '/asset/opaque' });
  check(
    'but a question is never withheld',
    (questionOnPhone.round?.presentation as { question?: string }).question ===
      'Quelle est la capitale de la Mongolie ?',
    questionOnPhone.round?.presentation
  );
}

/* ------------- a game is recorded once, at the end, with its real scores --- */
section('when a game is banked');
{
  /**
   * The regression that ate every token this app has ever paid out.
   *
   * `bank` guards on "was this game ever played", which is true from the first
   * round onwards, and `afterTransition` called it unconditionally. So the
   * history row was written on the transition *into* round one, with every
   * player still on nought, and `resultsRecorded` then refused the real
   * standings at the end. Nobody was ever credited anything.
   *
   * It also manufactured winners. `buildLeaderboard` shares a rank between equal
   * totals, so a table of noughts is a table where everybody came first: every
   * player of every game earned a career win, and wore "Vainqueur" as a title in
   * every lobby afterwards.
   *
   * This goes through the manager rather than the pure engine on purpose. The
   * checks below it use `adopt` plus `destroy`, which is the other banking path,
   * and it is the one that always worked.
   */
  const live = await app.games.create({
    playlistId: playlistView.id,
    playlistName: 'Banked at the end',
    hostUserId: 1,
    items: [quizItem, quizItem]
  });

  const early = joinSession(live, 'Bankable', undefined).player;
  joinSession(live, 'Alsoran', undefined);

  await app.games.advanceSession(live.code);
  check('starting a round records nothing', live.resultsRecorded !== true, live.resultsRecorded);

  const started = (await resultsService.list(50)).filter((row) => row.code === live.code);
  check('and writes no history row', started.length === 0, started.length);

  // A real answer, so the standings at the end are not a table of noughts.
  const scorer = live.players[early.id];
  if (scorer) scorer.totalScore = 7;

  await app.games.closeAnswersFor(live.code);
  await app.games.advanceSession(live.code);
  await app.games.closeAnswersFor(live.code);
  await app.games.advanceSession(live.code);
  check('the playlist runs out and the game finishes', live.phase === 'finished', live.phase);

  const banked = (await resultsService.list(50)).filter((row) => row.code === live.code);
  check('exactly one row is written', banked.length === 1, banked.length);
  check(
    'and it carries the score that was on the screen',
    banked[0]?.players.find((player) => player.name === 'Bankable')?.score === 7,
    banked[0]?.players
  );
  check(
    'the player who scored nothing did not also come first',
    banked[0]?.players.find((player) => player.name === 'Alsoran')?.rank === 2,
    banked[0]?.players
  );

  const wallet = await quizCareerService.forName('Bankable');
  check('the wallet is credited', wallet.tokens >= 7, wallet);

  const careers = await resultsService.careers();
  check(
    'and only the winner is credited with a win',
    careers.find((career) => career.name === 'Alsoran')?.wins === 0,
    careers.find((career) => career.name === 'Alsoran')
  );

  /**
   * A win needs an opponent.
   *
   * Every solo game ranks its only player first, so trying a playlist out alone
   * on the host screen used to mint a career win and the badge worn as a title
   * with it. The game, its points and its right answers all still count.
   */
  const alone = await app.games.create({
    playlistId: playlistView.id,
    playlistName: 'Alone',
    hostUserId: 1,
    items: [quizItem]
  });
  const hermit = joinSession(alone, 'Hermit', undefined).player;
  await app.games.advanceSession(alone.code);
  const soloScorer = alone.players[hermit.id];
  if (soloScorer) soloScorer.totalScore = 12;
  await app.games.tables.destroy(alone.code);

  const solo = (await resultsService.careers()).find((career) => career.name === 'Hermit');
  check('a solo game is recorded', solo?.games === 1, solo?.games);
  check('its points are kept', solo?.totalPoints === 12, solo?.totalPoints);
  check('but coming first among one is not a win', solo?.wins === 0, solo?.wins);
  check('so the title says only that they played', solo?.title === 'first-game', solo?.title);

  /**
   * A rehearsal is played, not counted.
   *
   * Trying one media out from the library runs the whole engine — that is the
   * point of it, a preview with its own rules would not tell its author whether
   * the timecode lands. So it walks the same path a solo game just did, right
   * down to a seat and a score, and the only thing that must differ is what it
   * leaves behind. Checked against the same career the block above builds, with
   * a name of its own: if `bank` ever stops honouring the flag, this is a game
   * appearing out of nowhere rather than a number quietly drifting.
   */
  const dryRun = await app.games.create({
    playlistId: null,
    playlistName: quizItem.title,
    hostUserId: 1,
    items: [quizItem],
    rehearsal: true
  });
  const author = joinSession(dryRun, 'Rehearser', undefined).player;
  await app.games.advanceSession(dryRun.code);
  const rehearsalScorer = dryRun.players[author.id];
  if (rehearsalScorer) rehearsalScorer.totalScore = 30;
  await app.games.tables.destroy(dryRun.code);

  const rehearsed = (await resultsService.careers()).find((career) => career.name === 'Rehearser');
  check('a rehearsal is played but never recorded', rehearsed === undefined, rehearsed);

  await app.games.tables.destroy(live.code);
}

/* -------------------- ending a game early still pays ---------------------- */
section('a game ended early still banks its tokens');
{
  /**
   * The other ending, and the one that used to throw everything away.
   *
   * A host who presses "Terminer" — the normal thing to do when everybody has
   * had enough — goes through `destroy`, which deleted the session row without
   * recording anything. The standings vanished and so did every token every
   * player had just won. Only a game advanced past its final round ever paid.
   */
  const early = createSession({
    playlistName: 'Ended early',
    playlistId: playlistView.id,
    hostUserId: 1,
    items: [quizItem],
    config: inOrder,
    code: HAND_BUILT_CODE
  });
  const quitter = joinSession(early, 'Earlybird', undefined).player;
  advance(early, () => quizItem);
  early.players[quitter.id].totalScore = 42;

  const before = (await quizCareerService.forName('Earlybird')).tokens;

  // Exactly what the "Terminer" button does.
  app.games.tables.adopt(early);
  await app.games.tables.destroy(early.code);

  const after = (await quizCareerService.forName('Earlybird')).tokens;
  check('the wallet is credited when a game is ended early', after === before + 42, { before, after });

  const banked = await app.inject({ method: 'GET', url: '/api/play/results', headers });
  const rows = JSON.parse(banked.body) as { playlistName: string }[];
  check(
    'and the game reaches the history',
    rows.some((row) => row.playlistName === 'Ended early'),
    rows.map((row) => row.playlistName)
  );
}

/* ------------------------------- oral mode -------------------------------- */
section('oral mode');

{
  const oral = createSession({
    playlistName: 'oral',
    playlistId: playlistView.id,
    hostUserId: 1,
    items: playable,
    // Two separate things: `oral` takes the clock off the answers, `autoAdvance`
    // decides whether the game moves on by itself. The launch form turns the
    // second one off when you pick the first, but the engine keeps them apart so a
    // hands-off run through a playlist stays possible.
    config: sessionConfigSchema.parse({ shuffle: false, oral: true, autoAdvance: false }),
    code: HAND_BUILT_CODE
  });

  // The whole point of the mode: nobody is here, and it starts anyway.
  check('starts with nobody in the room', Object.keys(oral.players).length === 0);

  advance(oral, (id) => playable.find((item) => item.id === id));
  check('a round opens with no players', oral.round !== null && oral.phase === 'playing', oral.phase);

  const phase = oral.round?.phase;
  if (phase === 'study') {
    // A study timer survives: "twenty seconds to look at the panel" is the game.
    check('a study phase keeps its deadline', oral.round?.phaseEndsAt !== null);
    openAnswers(oral);
  }
  check('answering has no deadline', oral.round?.phaseEndsAt === null, oral.round?.phaseEndsAt);

  const view = toSessionView(oral, null, true, { imageUrl: () => '' });
  check('the view says it is oral', view.oral === true);
  check('the host still sees the answers', (view.hostRound?.answers.length ?? 0) > 0);

  closeAnswers(oral);
  check('closing scores nobody', Object.keys(oral.round?.scored ?? {}).length === 0);
  check('the reveal waits for the host', oral.round?.phaseEndsAt === null);
  check('the reveal still carries the answers', (toRevealView(oral)?.answers.length ?? 0) > 0);

  // The other half of that split: an oral game left on auto still advances itself.
  // Both of its clocks have to run for that, the answers' as well as the reveal's:
  // nothing but a deadline closes the answers in a room nobody is driving, and
  // with none the game sat on its first round for good.
  const auto = createSession({
    playlistName: 'oral auto',
    playlistId: playlistView.id,
    hostUserId: 1,
    items: playable,
    config: sessionConfigSchema.parse({ shuffle: false, oral: true, autoAdvance: true }),
    code: HAND_BUILT_CODE
  });
  advance(auto, (id) => playable.find((item) => item.id === id));
  if (auto.round?.phase === 'study') openAnswers(auto);
  check('auto-advance puts the answers on a clock', auto.round?.phaseEndsAt != null, auto.round?.phaseEndsAt);
  closeAnswers(auto);
  check('and the reveal on one too', auto.round?.phaseEndsAt != null);
}

/* --------------------------------- CoronaZ -------------------------------- */
section('coronaz');

{
  const started = await app.inject({
    method: 'POST',
    url: '/api/zombie/sessions',
    headers,
    payload: { config: { mode: 'gm', scenario: 'purge', width: 6, height: 4 } }
  });
  check('a raid session starts', started.statusCode === 201, started.body);
  const raid = JSON.parse(started.body) as { code: string; hostToken: string; gmToken?: string };
  check('a host token is issued', typeof raid.hostToken === 'string' && raid.hostToken.length > 10);
  check('a gm token is issued in gm mode', typeof raid.gmToken === 'string');

  const lookup = await app.inject({ method: 'GET', url: `/api/zombie/sessions/${raid.code}` });
  check('the raid code can be looked up without a login', lookup.statusCode === 200);
  check('the lookup leaks no tokens', !lookup.body.includes(raid.hostToken), lookup.body);

  const anonymous = await app.inject({ method: 'POST', url: '/api/zombie/sessions', payload: {} });
  check('creating a raid needs a login', anonymous.statusCode === 401, anonymous.statusCode);

  const mine = await app.inject({ method: 'GET', url: '/api/zombie/mine', headers });
  check(
    'the host finds their live raid',
    (JSON.parse(mine.body) as { code: string }[]).some((entry) => entry.code === raid.code)
  );

  const deleted = await app.inject({ method: 'DELETE', url: `/api/zombie/sessions/${raid.code}`, headers });
  check('the host can end the raid', deleted.statusCode === 204, deleted.statusCode);
}

/* --------------------------- asset token opacity -------------------------- */
section('assets');

clearAssets();
const { assetUrlFor } = await import('./game/assets.js');
const secretPath = '/guess_img/Arnold.jpg';
const assetUrl = assetUrlFor('round-1', secretPath);
const token = assetUrl.split('/').pop() ?? '';

check('the asset URL hides the filename', !assetUrl.includes('Arnold'), assetUrl);
check('the token is fixed length', token.length === 32, token.length);
check('the token resolves back on the server', resolveAsset(token) === secretPath);
check('the same source yields a stable URL', assetUrlFor('round-1', secretPath) === assetUrl);
check('a different round yields a different token', assetUrlFor('round-2', secretPath) !== assetUrl);
check('an unknown token resolves to nothing', resolveAsset('0'.repeat(32)) === null);

const badToken = await app.inject({ method: 'GET', url: '/api/play/asset/tooshort' });
check('a malformed asset token is rejected', badToken.statusCode === 400, badToken.statusCode);

const unknownToken = await app.inject({ method: 'GET', url: `/api/play/asset/${'a'.repeat(32)}` });
check('an unknown asset token is 404', unknownToken.statusCode === 404, unknownToken.statusCode);

/* ------------------------------- cleanup ---------------------------------- */
/* ------------------------------ the public board -------------------------- */
section('lobby board');

const boardAnon = await app.inject({ method: 'GET', url: '/api/lobbies' });
check('the board is readable without a login', boardAnon.statusCode === 200, boardAnon.statusCode);

/**
 * The private/public distinction, end to end. `session` above was started with no
 * config at all, so it is private by default — and staying off this list is the
 * whole meaning of that default.
 */
const privateBoard = JSON.parse(boardAnon.body) as { code: string; game: string }[];
check('a private game is not listed', !privateBoard.some((card) => card.code === session.code), privateBoard);

const publicStart = await app.inject({
  method: 'POST',
  url: '/api/play/sessions',
  headers,
  payload: { playlistId: playlistView.id, config: { public: true, shuffle: false } }
});
const publicSession = JSON.parse(publicStart.body) as { code: string };

const boardWithPublic = JSON.parse((await app.inject({ method: 'GET', url: '/api/lobbies' })).body) as {
  code: string;
  game: string;
  host: string | null;
}[];
const publicCard = boardWithPublic.find((card) => card.code === publicSession.code);
check('a public game is listed', Boolean(publicCard), boardWithPublic);
check('the card names its game', publicCard?.game === 'quiz', publicCard);
check('the card names its host', publicCard?.host === login, publicCard);

const mafiaOnly = JSON.parse((await app.inject({ method: 'GET', url: '/api/lobbies?game=mafia' })).body) as {
  code: string;
}[];
check('filtering by game excludes the others', !mafiaOnly.some((card) => card.code === publicSession.code), mafiaOnly);

const badFilter = await app.inject({ method: 'GET', url: '/api/lobbies?game=echecs' });
check('an unknown game is rejected', badFilter.statusCode === 400, badFilter.statusCode);

await app.inject({ method: 'DELETE', url: `/api/play/sessions/${publicSession.code}`, headers });

/* --------------------------------- the shop ------------------------------- */
section('shop and locker');

const catalogue = await app.inject({ method: 'GET', url: '/api/shop/coronaz' });
check('the catalogue is public', catalogue.statusCode === 200, catalogue.statusCode);
const shop = JSON.parse(catalogue.body) as {
  items: { id: string; price: number; game: string }[];
  currency: { name: string };
};
check(
  'it only lists that game',
  shop.items.every((item) => item.game === 'coronaz'),
  shop.items
);
// The currency name travels as a catalogue key now, not as a word: the shop is
// read by an English browser as often as a French one.
check('it names the currency', shop.currency.name === 'shop.currency.coronaz', shop.currency);

const lockerAnon = await app.inject({ method: 'GET', url: '/api/locker/coronaz' });
check('a locker needs a login', lockerAnon.statusCode === 401, lockerAnon.statusCode);

const myLocker = await app.inject({ method: 'GET', url: '/api/locker/coronaz', headers });
const lockerView = JSON.parse(myLocker.body) as { owned: string[]; balance: number };
check('a fresh locker is empty', myLocker.statusCode === 200 && lockerView.owned.length === 0, myLocker.body);
check('a fresh wallet is empty', lockerView.balance === 0, lockerView.balance);

/**
 * The one thing a shop must never do. A brand-new account has no rations, so
 * every purchase has to be refused — and refused by the server's own price
 * rather than by whatever the client believed the price was.
 */
const brokePurchase = await app.inject({
  method: 'POST',
  url: '/api/locker/coronaz/buy',
  headers,
  payload: { itemId: shop.items[0]?.id ?? 'cz-pompier' }
});
check('an empty wallet cannot buy', brokePurchase.statusCode === 400, brokePurchase.body);

const wrongGame = await app.inject({
  method: 'POST',
  url: '/api/locker/coronaz/buy',
  headers,
  payload: { itemId: 'mafia-fedora' }
});
check("another game's item cannot be bought here", wrongGame.statusCode === 400, wrongGame.body);

const unowned = await app.inject({
  method: 'POST',
  url: '/api/locker/coronaz/wear',
  headers,
  payload: { slot: 'avatar', itemId: 'cz-hazmat' }
});
check('an unowned item cannot be worn', unowned.statusCode === 400, unowned.body);

/* ------------------------------- quick match ------------------------------ */
section('quick match');

/**
 * The room itself is a socket conversation and is exercised by lobby-core's unit
 * tests; what is worth checking from here is that the manager is wired into the
 * app at all, and that an empty house yields an empty board rather than an error.
 */
const quickCards = app.quick.cards();
check('the quick manager is mounted', Array.isArray(quickCards), typeof quickCards);
check('no rooms exist before anyone asks', quickCards.length === 0, quickCards);

/* --------------------- the generated-rounds library ----------------------- */
section('the generated-rounds library');

/** A round as the endless mode mints one: negative id, nobody's library item. */
function generated(code: string, title: string, artist = 'Un groupe', genre = 'smoke'): MediaView {
  const payload = { code, startGuess: 0, endGuess: 20, startReveal: 0, endReveal: 30, volume: 100 };
  const answers = [
    answerFieldSchema.parse({ key: 'title', label: 'field.title', value: title }),
    answerFieldSchema.parse({ key: 'artist', label: 'field.artist', value: artist })
  ];
  return {
    id: -999,
    user_id: null,
    kind: 'blindtest',
    title,
    category: genre,
    date: null,
    answers,
    payload,
    timing: null,
    effectiveTiming: resolveTiming({ kind: 'blindtest', timing: null, payload }),
    readiness: { ready: true, missing: [] },
    created_at: null,
    last_modified: null
  };
}

const kept = await rememberPlayedRound(generated('smokecode11', 'Une chanson'));
check('a played round is kept', kept !== null && kept.id > 0, kept?.id);
check('and it belongs to nobody', kept?.user_id === null, kept?.user_id);

/**
 * The same recording drawn again in another session is the same library entry.
 * Every session mints its own negative id for it, so anything keyed on that
 * would file one song once per evening.
 */
const again = await rememberPlayedRound(generated('smokecode11', 'Une chanson (autre upload)'));
check('the same recording is kept once', again?.id === kept?.id, { first: kept?.id, second: again?.id });

const libraryRows = await listLibrary();
check(
  'it lands in the shared playlist',
  libraryRows.filter((item) => (item.payload as { code?: string }).code === 'smokecode11').length === 1,
  libraryRows.length
);

/** Public, so anybody can play it; ownerless, so no member can edit it. */
const shelf = await app.inject({ method: 'GET', url: '/api/playlists', headers });
const shelved = (JSON.parse(shelf.body) as { name: string | null; public: boolean | null; user_id: number | null }[]) //
  .find((row) => row.name === EVERYTHING_PLAYLIST_NAME);
check('the catalogue is visible to a member', shelved !== undefined, shelf.statusCode);
check('it is public', shelved?.public === true, shelved?.public);
check('and owned by nobody', shelved?.user_id === null, shelved?.user_id);

/**
 * The ownership model in one check. A member's own filter is `user_id = me`,
 * which no number ever matches against null, so the rows are invisible in their
 * library and unreachable by their editor.
 */
const mineOnly = await app.inject({ method: 'GET', url: '/api/media', headers });
const mineRows = JSON.parse(mineOnly.body) as { id: number }[];
check(
  'a member does not see library rows among their own media',
  !mineRows.some((row) => row.id === kept?.id),
  mineRows.length
);

const memberEdit = await app.inject({
  method: 'PATCH',
  url: `/api/media/${kept?.id ?? 0}`,
  headers,
  payload: { kind: 'blindtest', title: 'détourné', answers: [], payload: blindtest.defaultPayload, timing: null }
});
check('and cannot edit one', memberEdit.statusCode === 404, memberEdit.statusCode);

/** An admin's library lists them, and can set them aside or keep only them. */
const smokeAdmin = { id: 0, login: 'smoke-admin', role: 'admin' };
const onlyGenerated = await mediaService.list(smokeAdmin, { generated: 'only' });
check(
  'an admin can list only the generated rows',
  onlyGenerated.some((row) => row.id === kept?.id) && onlyGenerated.every((row) => row.user_id === null),
  onlyGenerated.length
);
const withoutGenerated = await mediaService.list(smokeAdmin, { generated: 'exclude' });
check(
  'or everything but them',
  !withoutGenerated.some((row) => row.id === kept?.id) && withoutGenerated.some((row) => row.id === blindItem.id),
  withoutGenerated.length
);

/**
 * The same song under a different upload is the same song.
 *
 * A Topic upload and a music video are two YouTube ids for one recording, and
 * matching on the id alone let both into the catalogue with identical answers.
 */
const otherUpload = await rememberPlayedRound(generated('otherupload', 'Une chanson', 'Un groupe'));
check('a second upload of one song is not kept twice', otherUpload?.id === kept?.id, {
  first: kept?.id,
  second: otherUpload?.id
});
check(
  'so the playlist still holds it once',
  (await listLibrary()).filter((item) => trackKeyOf(item) === trackKeyOf(kept!)).length === 1
);

/**
 * The catalogue is found by its name, and it fills while an admin edits it.
 *
 * A save replaces a playlist's contents with what the editor sends, so a round
 * a room played in the meantime used to fall out of the catalogue on the next
 * save. The editor now says what it loaded, and anything it never saw stays.
 */
const catalogueRow = (await db.select().from(playlists).where(eq(playlists.name, EVERYTHING_PLAYLIST_NAME))).find(
  (row) => row.user_id === null
);
const catalogueId = catalogueRow?.id ?? 0;
check('the catalogue is known for what it is', await playlistService.isCatalogue(catalogueId), catalogueId);
check('and an ordinary playlist is not it', !(await playlistService.isCatalogue(playlistView.id)));

const loadedIds = (await listLibrary()).map((item) => item.id);
const arrived = await rememberPlayedRound(
  generated('arrivedlater', 'Une autre chanson', 'Un autre groupe', 'smoke-late')
);
const catalogueOrder = [...loadedIds].reverse();
await playlistService.update(
  catalogueId,
  { mediaIds: catalogueOrder, baseMediaIds: loadedIds },
  { id: 0, login: 'smoke-admin', role: 'admin' }
);
const afterSave = (await listLibrary()).map((item) => item.id);
check('a save keeps a round filed while the editor was open', arrived !== null && afterSave.includes(arrived.id), {
  afterSave,
  arrived: arrived?.id
});
check(
  'after the ones it sent, in the order it sent them',
  JSON.stringify(afterSave.slice(0, catalogueOrder.length)) === JSON.stringify(catalogueOrder),
  afterSave
);
if (arrived) await db.delete(media).where(eq(media.id, arrived.id));

/**
 * And the catalogue's list is its own rows, whatever else is in the playlist.
 *
 * An admin can add anybody's media to it, and the checks and the bulk label
 * fix read this list: a member's item there was rewritten by "fix the old
 * labels" while every single-entry write refused to touch it.
 */
await playlistService.update(
  catalogueId,
  { mediaIds: [...catalogueOrder, blindItem.id], baseMediaIds: catalogueOrder },
  { id: 0, login: 'smoke-admin', role: 'admin' }
);
check(
  "a member's item in the catalogue playlist is not one of the catalogue's rows",
  !(await listLibrary()).some((item) => item.id === blindItem.id)
);
await playlistService.update(
  catalogueId,
  { mediaIds: catalogueOrder, baseMediaIds: [...catalogueOrder, blindItem.id] },
  { id: 0, login: 'smoke-admin', role: 'admin' }
);

/**
 * Duplicates are found one entry at a time, and again only when one changes.
 *
 * Comparing every pair on every look at the flags was quadratic in the size of
 * the catalogue. An entry is compared against the rest when it is kept, the
 * pairs are stored, and a read after that compares nothing new.
 */
const nearTwin = await rememberPlayedRound(generated('typocode', 'Une chansonn', 'Un groupe', 'smoke-dup'));
if (nearTwin) indexCatalogueEntry(nearTwin);
const involves = (pair: { a: number; b: number }, id: number | undefined) => pair.a === id || pair.b === id;
const flagged = await findLibraryDuplicates();
check(
  'a new entry a typo away from a kept one is flagged',
  flagged.pairs.some((pair) => involves(pair, nearTwin?.id) && involves(pair, kept?.id)),
  flagged.pairs
);
check(
  'and reading the flags again compares nothing',
  syncDuplicateIndex((await listLibrary()).map(toDuplicateItem)) === 0
);
if (nearTwin) {
  await db
    .update(media)
    .set({
      answers: JSON.stringify([
        answerFieldSchema.parse({ key: 'title', label: 'field.title', value: 'Tout autre chose' }),
        answerFieldSchema.parse({ key: 'artist', label: 'field.artist', value: 'Personne' })
      ])
    })
    .where(eq(media.id, nearTwin.id));
}
check(
  'an edited entry is compared again, and only that one',
  syncDuplicateIndex((await listLibrary()).map(toDuplicateItem)) === 1
);
const afterEdit = await findLibraryDuplicates();
check(
  'and its flag goes once it no longer looks like anything',
  !afterEdit.pairs.some((pair) => involves(pair, nearTwin?.id)),
  afterEdit.pairs
);
if (nearTwin) await db.delete(media).where(eq(media.id, nearTwin.id));

/* --------------------- replaying what the room already heard -------------- */

/**
 * Half the endless mode's rounds come from here rather than from a search, so
 * what it hands back has to be an ordinary, playable library item.
 */
const replayHistory = emptyHistory();
const replayed = await replayFromLibrary(['smoke'], replayHistory, 1);
check('the catalogue can supply a round', replayed.length === 1, replayed.length);
check('with a real library id, so nothing re-saves it', (replayed[0]?.id ?? -1) > 0, replayed[0]?.id);
const replayedRound = replayed[0];
check(
  'and it is recorded as played',
  replayedRound !== undefined && replayHistory.playedTracks.has(trackKeyOf(replayedRound))
);
check('so the same song is not handed out twice', (await replayFromLibrary(['smoke'], replayHistory, 1)).length === 0);
check(
  'and a genre the catalogue has nothing for yields nothing',
  (await replayFromLibrary(['none'], emptyHistory(), 1)).length === 0
);

/**
 * The id guard, which is the hard half of "never the same song twice tonight".
 *
 * The track key spans both sources and does most of the work, but it is derived
 * from answers an admin may edit between two rounds. An id cannot drift.
 */
const dealt = new Set<number>([kept?.id ?? 0]);
check(
  'a round already dealt this evening is not replayed',
  (await replayFromLibrary(['smoke'], emptyHistory(), 1, dealt)).length === 0
);

/**
 * And a *search* never returns what the catalogue already holds.
 *
 * A fresh draw is the expensive half of the endless mode and its whole job is
 * to find something nobody has heard. A pool knows what this session played and
 * nothing about the catalogue, so without this it would spend a search on a
 * track sitting there for free.
 */
const catalogued = await libraryVideoCodes();
check('the catalogue can list its video ids', catalogued.has('smokecode11'), [...catalogued].slice(0, 5));
check('and does not list one it never kept', !catalogued.has('never-seen'));

check('a round nobody kept purges to nothing', (await purgeLibraryRound('never-seen')) === false);
check('and a kept one is thrown away', (await purgeLibraryRound('smokecode11')) === true);
check(
  'which takes it out of the playlist too',
  (await listLibrary()).every((item) => (item.payload as { code?: string }).code !== 'smokecode11')
);

section('cleanup');

const removed = await app.inject({ method: 'DELETE', url: `/api/media/${quizItem.id}`, headers });
check('media deletes', removed.statusCode === 204, removed.statusCode);

const afterDelete = await app.inject({ method: 'GET', url: `/api/playlists/${playlistView.id}`, headers });
const afterView = JSON.parse(afterDelete.body) as { items: unknown[] };
// The foreign key cascades, unlike the old polymorphic join table.
check('deleting media removes it from playlists', afterView.items.length === 1, afterView.items.length);

const deletedPlaylist = await app.inject({
  method: 'DELETE',
  url: `/api/playlists/${playlistView.id}`,
  headers
});
check('playlist deletes', deletedPlaylist.statusCode === 204, deletedPlaylist.statusCode);

/* ---------------------------- password change ----------------------------- */
section('password change');

// The account from the fixation check above, whose session is the one it issued.
const mine = { cookie: `kune.sid=${afterLogin}` };

const wrongCurrent = await app.inject({
  method: 'POST',
  url: '/api/user/password',
  headers: mine,
  payload: { current: 'not-my-password', next: 'a-whole-new-secret' }
});
check('a wrong current password is refused', wrongCurrent.statusCode === 400, wrongCurrent.statusCode);

const anonymousChange = await app.inject({
  method: 'POST',
  url: '/api/user/password',
  payload: { current: 'hunter2hunter2', next: 'a-whole-new-secret' }
});
check('and changing one needs a session at all', anonymousChange.statusCode === 401, anonymousChange.statusCode);

const changed = await app.inject({
  method: 'POST',
  url: '/api/user/password',
  headers: mine,
  payload: { current: 'hunter2hunter2', next: 'a-whole-new-secret' }
});
check('the password changes', changed.statusCode === 200, changed.body);

/**
 * Every other session for the account is gone, including the one that asked —
 * which is why the reply carries a new cookie. A password changed in a hurry
 * that leaves the other phone logged in has not done its job.
 */
const staleCookie = await app.inject({ method: 'GET', url: '/api/media', headers: mine });
check('the old session is revoked', staleCookie.statusCode === 401, staleCookie.statusCode);

const reissued = sessionCookie(changed);
check('and the caller is handed a fresh one', reissued !== '' && reissued !== afterLogin, reissued.slice(0, 12));

const withNew = await app.inject({
  method: 'GET',
  url: '/api/media',
  headers: { cookie: `kune.sid=${reissued}` }
});
check('which still works', withNew.statusCode === 200, withNew.statusCode);

/* ----------------------------- password reset ----------------------------- */
section('password reset');
{
  /**
   * The link itself is never asserted over HTTP, because the route only returns
   * it under `PASSWORD_RESET_ECHO` and that flag is off here, as it is in
   * production. Tokens come from the service instead, which is also the half
   * worth pinning: single use, one at a time, and dead on expiry.
   */
  const resetEmail = `${fresh}@example.com`;

  /**
   * An address nobody has and an address somebody has must be indistinguishable,
   * or this endpoint is a way to test a list of addresses against the box.
   */
  const unknown = await app.inject({
    method: 'POST',
    url: '/api/user/forgot-password',
    payload: { email: `nobody-${fresh}@example.com` }
  });
  const known = await app.inject({
    method: 'POST',
    url: '/api/user/forgot-password',
    payload: { email: resetEmail }
  });
  check('an unknown address is accepted', unknown.statusCode === 200, unknown.statusCode);
  check('and answers exactly as a known one does', unknown.body === known.body, {
    unknown: unknown.body,
    known: known.body
  });
  check('neither hands back the link', !unknown.body.includes('token') && !known.body.includes('token'), known.body);

  /**
   * Asking twice leaves one working link, not two. Somebody who asks again is
   * somebody whose first mail did not arrive, and the old one should stop being
   * a way into the account the moment a new one exists.
   */
  const first = await passwordResetService.issueForEmail(resetEmail);
  const second = await passwordResetService.issueForEmail(resetEmail);
  assert(first && second, 'the fixation account must be resettable by e-mail');

  check(
    'asking again retires the previous link',
    (await passwordResetService.userIdFor(first.token)) === undefined
  );
  check('and the newest one works', (await passwordResetService.userIdFor(second.token)) !== undefined);

  const badCheck = await app.inject({
    method: 'POST',
    url: '/api/user/reset-password/check',
    payload: { token: 'not-a-real-token-at-all' }
  });
  check(
    'a made-up token checks as invalid',
    (JSON.parse(badCheck.body) as { valid: boolean }).valid === false,
    badCheck.body
  );

  const goodCheck = await app.inject({
    method: 'POST',
    url: '/api/user/reset-password/check',
    payload: { token: second.token }
  });
  check(
    'a live token checks as valid',
    (JSON.parse(goodCheck.body) as { valid: boolean }).valid === true,
    goodCheck.body
  );

  const reset = await app.inject({
    method: 'POST',
    url: '/api/user/reset-password',
    payload: { token: second.token, password: 'reset-by-the-link' }
  });
  check('the reset is accepted', reset.statusCode === 200, reset.body);

  /*
   * Checked through the service rather than over the login route, which by this
   * point in the run has spent its ten-a-minute budget on the brute-force
   * section above. The question here is whether the password was written, not
   * whether logging in works; that has its own checks further up.
   */
  check('and the new password is the one stored', (await userService.authenticate(fresh, 'reset-by-the-link')) !== null);

  /**
   * The session that existed before the reset is gone. Somebody resetting a
   * password they did not lose is somebody who believes another person is in
   * their account, and leaving that person signed in defeats the whole exercise.
   */
  const sessionFromBefore = await app.inject({
    method: 'GET',
    url: '/api/media',
    headers: { cookie: `kune.sid=${reissued}` }
  });
  check('every session from before it is revoked', sessionFromBefore.statusCode === 401, sessionFromBefore.statusCode);

  /** A link is spent by using it. Replaying one must not work. */
  const replayed = await app.inject({
    method: 'POST',
    url: '/api/user/reset-password',
    payload: { token: second.token, password: 'a-third-password' }
  });
  check('the same link cannot be used twice', replayed.statusCode === 400, replayed.statusCode);

  check(
    'so the password it set is still the one',
    (await userService.authenticate(fresh, 'reset-by-the-link')) !== null
  );
  check('and the replay set nothing', (await userService.authenticate(fresh, 'a-third-password')) === null);

  /**
   * Expiry, forced rather than waited for: the row is aged past its TTL by hand
   * because the alternative is a test that sleeps for an hour.
   */
  const expiring = await passwordResetService.issueForEmail(resetEmail);
  assert(expiring, 'issuing a link for expiry must succeed');
  db.update(passwordResets)
    .set({ expires_at: Date.now() - 1000 })
    .where(eq(passwordResets.user_id, expiring.user.id))
    .run();

  check('an expired link opens nothing', (await passwordResetService.userIdFor(expiring.token)) === undefined);

  const expiredReset = await app.inject({
    method: 'POST',
    url: '/api/user/reset-password',
    payload: { token: expiring.token, password: 'too-late-for-this' }
  });
  check('and is refused by the route', expiredReset.statusCode === 400, expiredReset.statusCode);
}

/* ------------------------- erasing an account (RGPD) ---------------------- */
section('erasing an account');
{
  /**
   * The article 17 path, which the privacy page promises in writing.
   *
   * Worth a check precisely because it is the code nobody runs: it is reached by
   * an e-mail arriving and somebody typing `admin delete`, perhaps twice a year,
   * and a foreign key added later would break it silently until the one moment
   * it is needed. The two halves are asserted separately because they are meant
   * to differ: what the account made must go, and the games it hosted must stay
   * with the name taken off.
   */
  /*
   * Built through the services rather than over HTTP, because registration is
   * capped at five an hour and this run has spent them. The subject here is
   * `eraseAccount`, not the routes that happen to create its fixtures.
   */
  const doomedLogin = `${login}_erasable`;
  const created = await userService.create(doomedLogin, 'hunter2hunter2', `${doomedLogin}@example.com`);
  assert(created.ok, 'the erasable account must be created');
  const doomed = created.user;

  // A signed-in browser, in the shape the session store writes.
  const doomedSid = `smoke-erase-${doomed.id}`;
  await db.insert(sessions).values({
    sid: doomedSid,
    expiresAt: Date.now() + 60_000,
    data: JSON.stringify({ user: { id: doomed.id, login: doomedLogin, role: 'member' } })
  });

  const theirMedia = await mediaService.create(
    { kind: 'quiz', title: 'Theirs', answers: [{ ...answerFieldSchema.parse({ key: 'a', value: 'x' }) }], payload: quiz.defaultPayload },
    { id: doomed.id, login: doomedLogin, role: 'member' }
  );

  // A game they hosted, which four other people also played.
  await db.insert(gameResults).values({
    code: 'ERASE1',
    playlist_id: null,
    playlist_name: 'Their evening',
    host_user_id: doomed.id,
    finished_at: Date.now(),
    rounds_total: 3,
    players: JSON.stringify([{ name: 'Someone else', score: 5, rank: 1 }]),
    awards: '[]'
  });

  const report = eraseAccount(doomed.id);

  check('the account is gone', (await userService.getByLogin(doomedLogin)) === undefined);
  check('their library goes with it', report.media >= 1, report);
  check(
    'and so does their signed-in session',
    (await db.select().from(sessions).where(eq(sessions.sid, doomedSid))).length === 0
  );
  check(
    'the media row really is deleted, not just unlinked',
    (await db.select().from(media).where(eq(media.id, theirMedia.id))).length === 0
  );

  /** The other half: somebody else's evening survives, unattributed. */
  const survivor = (await db.select().from(gameResults).where(eq(gameResults.code, 'ERASE1')))[0];
  check('the game they hosted is kept', survivor !== undefined);
  check('but no longer names them', survivor?.host_user_id === null, survivor?.host_user_id);
}

/**
 * The Mafia bots are rate-limited by tokens per minute, so the size of a
 * briefing is a budgeted resource and not an implementation detail. Checked
 * here because a prompt grows the way a prompt grows: one reasonable sentence
 * at a time, with nobody watching the total.
 */
/**
 * The reader under every private room, which is a regex and therefore testable
 * to the character. It decides what a family knifes and what a jailor believes,
 * so the cases that matter are the ones where a sentence says two things or
 * nearly says one.
 */
section('the private room reader');
{
  const seats = [
    { slot: 3, name: 'Baloo' },
    { slot: 10, name: 'Aloy' },
    { slot: 13, name: 'Geralt' }
  ];
  const asked = (text: string): string => {
    const wanted = [...mentions(text, seats)].reverse().find((entry) => entry.kind === 'target');
    return wanted ? String(wanted.slot) : 'none';
  };

  check('a house asked for by number', asked('kill 10 tonight') === '10', asked('kill 10 tonight'));
  check('a house asked for by name', asked('please take Geralt') === '13', asked('please take Geralt'));
  check('a refusal is not a request', asked("don't kill 10") === 'none', asked("don't kill 10"));
  check('and neither is one in French', asked('surtout pas Aloy') === 'none', asked('surtout pas Aloy'));
  check('two instructions in one breath', asked('not 13, take 10') === '10', asked('not 13, take 10'));
  check('the newest of them wins', asked('10 then, no wait, 13') === '13', asked('10 then, no wait, 13'));
  const kinds = (text: string): string =>
    mentions(text, seats)
      .map((entry) => `${entry.kind}:${entry.slot}`)
      .join(' ');
  check('a refusal carries across a connector', kinds('not 13 or 10') === 'spare:13 spare:10', kinds('not 13 or 10'));
  check('and a verb in between ends it', kinds('not 13, take 10') === 'spare:13 target:10', kinds('not 13, take 10'));
  /*
   * A refusal that has a verb phrase in it is still a refusal.
   *
   * "Don’t try to kill 1" was read as a request FOR house 1, because the
   * reader measured the distance from the refusal to the house in characters
   * and thirteen was one too many. Every hesitant phrasing fell off that
   * window, and the family knifed houses it had just agreed to leave alone -
   * while answering "copy that", because the mouth had understood the sentence
   * and the policy had not.
   */
  check(
    'a refusal survives a verb phrase',
    kinds('don’t try to kill 13 or 10 yet please') === 'spare:13 spare:10',
    kinds('don’t try to kill 13 or 10 yet please')
  );
  check(
    'and a hedged one',
    kinds('please don’t bother killing 13') === 'spare:13',
    kinds('please don’t bother killing 13')
  );
  /* And the other direction: a refusal of something else is not a reprieve. */
  check(
    'but a refusal of something else is not one',
    kinds('don’t rush, take 10') === 'target:10',
    kinds('don’t rush, take 10')
  );
  check('a longer number is not a house', asked('131 is not a seat') === 'none', asked('131 is not a seat'));
  check('a name inside a word is not a name', asked('that is baloonish') === 'none', asked('that is baloonish'));
  check('a role claimed in the first person', selfClaim('look, I am the Doctor, I healed 4') === 'doctor');
  check('a role put on somebody else is not a claim', selfClaim('13 is the doctor') === null);
  check('and no role at all is no claim', selfClaim('I have nothing to say') === null);
}

section('the bot prompt budget');
for (const row of measureBudget()) {
  check(`${row.scenario} fits its budget`, row.prompt <= row.ceiling, `${row.prompt} tok > ${row.ceiling}`);
}

await app.close();
// Same order as the real shutdown in server.ts. Closing the database matters
// here too: on Windows the file stays locked while the handle is open, so the
// runner cannot delete the throwaway copy it made.
closeDb();

console.log(failures ? `\n${failures} CHECK(S) FAILED` : '\nall smoke checks passed');
process.exit(failures ? 1 : 0);
