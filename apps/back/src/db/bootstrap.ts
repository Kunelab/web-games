import type { Database } from 'better-sqlite3';

import { cleanWorkName } from '../services/blindtest-work-names.js';

/**
 * Idempotent DDL that reproduces exactly what Sequelize `sync({ force: false })`
 * used to create, so a fresh checkout gets a working database and an existing
 * production database is left completely untouched.
 *
 * For schema changes from here on, use the drizzle-kit workflow instead:
 *   npm run db:generate   # writes a migration to ./drizzle
 *   npm run db:migrate    # applies pending migrations
 */
const statements = [
  `CREATE TABLE IF NOT EXISTS "Users" (
    "id" INTEGER PRIMARY KEY AUTOINCREMENT,
    "role" TEXT,
    "login" TEXT,
    "email" TEXT,
    "password" TEXT,
    "created_at" TEXT DEFAULT CURRENT_TIMESTAMP,
    "last_modified" TEXT DEFAULT CURRENT_TIMESTAMP,
    "last_login" TEXT,
    "groups_access" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TEXT NOT NULL,
    "updatedAt" TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS "Videos" (
    "id" INTEGER PRIMARY KEY AUTOINCREMENT,
    "user_id" INTEGER REFERENCES "Users" ("id"),
    "title" TEXT,
    "artist" TEXT,
    "code" TEXT,
    "startGuess" INTEGER,
    "endGuess" INTEGER,
    "startReveal" INTEGER,
    "endReveal" INTEGER,
    "created_at" TEXT DEFAULT CURRENT_TIMESTAMP,
    "last_modified" TEXT DEFAULT CURRENT_TIMESTAMP,
    "type" TEXT,
    "date" TEXT,
    "createdAt" TEXT NOT NULL,
    "updatedAt" TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS "Images" (
    "id" INTEGER PRIMARY KEY AUTOINCREMENT,
    "user_id" INTEGER REFERENCES "Users" ("id"),
    "name" TEXT,
    "description" TEXT,
    "type" TEXT,
    "date" TEXT,
    "createdAt" TEXT NOT NULL,
    "updatedAt" TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS "Playlists" (
    "id" INTEGER PRIMARY KEY AUTOINCREMENT,
    "user_id" INTEGER REFERENCES "Users" ("id"),
    "name" TEXT,
    "created_at" TEXT DEFAULT CURRENT_TIMESTAMP,
    "last_modified" TEXT DEFAULT CURRENT_TIMESTAMP,
    "type" TEXT,
    "public" INTEGER,
    "createdAt" TEXT NOT NULL,
    "updatedAt" TEXT NOT NULL
  )`,

  `CREATE TABLE IF NOT EXISTS "ContentPlaylists" (
    "content_type" TEXT NOT NULL,
    "content_id" INTEGER NOT NULL,
    "playlist_id" INTEGER NOT NULL,
    "user_id" INTEGER REFERENCES "Users" ("id"),
    "order_num" INTEGER,
    PRIMARY KEY ("content_type", "content_id", "playlist_id")
  )`,

  `CREATE TABLE IF NOT EXISTS "MetaData" (
    "content_id" INTEGER NOT NULL,
    "key" TEXT NOT NULL,
    "value" TEXT,
    "type" TEXT,
    "createdAt" TEXT NOT NULL,
    "updatedAt" TEXT NOT NULL,
    PRIMARY KEY ("content_id", "key")
  )`,

  `CREATE TABLE IF NOT EXISTS "GameSets" (
    "id" INTEGER PRIMARY KEY AUTOINCREMENT,
    "name" TEXT,
    "options" TEXT,
    "password" TEXT,
    "createdAt" TEXT NOT NULL,
    "updatedAt" TEXT NOT NULL
  )`,

  // New in the Fastify stack: persistent sessions.
  `CREATE TABLE IF NOT EXISTS "Sessions" (
    "sid" TEXT PRIMARY KEY,
    "expires_at" INTEGER NOT NULL,
    "data" TEXT NOT NULL
  )`,

  // The media model. One table for every kind of presentable thing.
  `CREATE TABLE IF NOT EXISTS "Media" (
    "id" INTEGER PRIMARY KEY AUTOINCREMENT,
    "user_id" INTEGER REFERENCES "Users" ("id"),
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "category" TEXT,
    "date" TEXT,
    "answers" TEXT NOT NULL DEFAULT '[]',
    "payload" TEXT NOT NULL DEFAULT '{}',
    "timing" TEXT,
    "created_at" TEXT DEFAULT CURRENT_TIMESTAMP,
    "last_modified" TEXT DEFAULT CURRENT_TIMESTAMP
  )`,

  `CREATE TABLE IF NOT EXISTS "PlaylistItems" (
    "playlist_id" INTEGER NOT NULL REFERENCES "Playlists" ("id") ON DELETE CASCADE,
    "media_id" INTEGER NOT NULL REFERENCES "Media" ("id") ON DELETE CASCADE,
    "order_num" INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY ("playlist_id", "media_id")
  )`,

  `CREATE TABLE IF NOT EXISTS "GameSessions" (
    "code" TEXT PRIMARY KEY,
    "playlist_id" INTEGER REFERENCES "Playlists" ("id") ON DELETE SET NULL,
    "host_user_id" INTEGER REFERENCES "Users" ("id"),
    "host_token" TEXT NOT NULL,
    "phase" TEXT NOT NULL,
    "config" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "created_at" TEXT DEFAULT CURRENT_TIMESTAMP,
    "last_activity_at" INTEGER NOT NULL
  )`,

  // Finished games, kept for history and stats. Live sessions are deleted when
  // they end; this row is what remains.
  `CREATE TABLE IF NOT EXISTS "GameResults" (
    "id" INTEGER PRIMARY KEY AUTOINCREMENT,
    "code" TEXT NOT NULL,
    "playlist_id" INTEGER REFERENCES "Playlists" ("id") ON DELETE SET NULL,
    "playlist_name" TEXT NOT NULL,
    "host_user_id" INTEGER REFERENCES "Users" ("id"),
    "finished_at" INTEGER NOT NULL,
    "rounds_total" INTEGER NOT NULL,
    "players" TEXT NOT NULL,
    "awards" TEXT NOT NULL DEFAULT '[]',
    "created_at" TEXT DEFAULT CURRENT_TIMESTAMP
  )`,

  `CREATE INDEX IF NOT EXISTS "GameResults_finished_at_idx" ON "GameResults" ("finished_at")`,

  // CoronaZ raids in progress, restored on boot like quiz sessions.
  `CREATE TABLE IF NOT EXISTS "ZombieSessions" (
    "code" TEXT PRIMARY KEY,
    "host_user_id" INTEGER REFERENCES "Users" ("id"),
    "phase" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "created_at" TEXT DEFAULT CURRENT_TIMESTAMP,
    "last_activity_at" INTEGER NOT NULL
  )`,

  `CREATE INDEX IF NOT EXISTS "ZombieSessions_last_activity_idx" ON "ZombieSessions" ("last_activity_at")`,

  // CoronaZ lifetime tallies per nickname: the roguelite's memory.
  `CREATE TABLE IF NOT EXISTS "CzCareers" (
    "name" TEXT PRIMARY KEY,
    "stats" TEXT NOT NULL,
    "updated_at" TEXT DEFAULT CURRENT_TIMESTAMP
  )`,

  // Mafia tables in progress, restored on boot like the raids.
  `CREATE TABLE IF NOT EXISTS "MafiaSessions" (
    "code" TEXT PRIMARY KEY,
    "host_user_id" INTEGER REFERENCES "Users" ("id"),
    "phase" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "created_at" TEXT DEFAULT CURRENT_TIMESTAMP,
    "last_activity_at" INTEGER NOT NULL
  )`,

  `CREATE INDEX IF NOT EXISTS "MafiaSessions_last_activity_idx" ON "MafiaSessions" ("last_activity_at")`,

  // Mafia lifetime points per nickname: the store's wallet.
  `CREATE TABLE IF NOT EXISTS "MafiaCareers" (
    "name" TEXT PRIMARY KEY,
    "stats" TEXT NOT NULL,
    "updated_at" TEXT DEFAULT CURRENT_TIMESTAMP
  )`,

  // Quiz tokens per nickname: the shop's wallet. See schema.ts.
  `CREATE TABLE IF NOT EXISTS "QuizCareers" (
    "name" TEXT PRIMARY KEY,
    "stats" TEXT NOT NULL,
    "updated_at" TEXT DEFAULT CURRENT_TIMESTAMP
  )`,

  // What an account owns and wears, one row per account per game.
  `CREATE TABLE IF NOT EXISTS "Cosmetics" (
    "user_id" INTEGER NOT NULL REFERENCES "Users" ("id") ON DELETE CASCADE,
    "game" TEXT NOT NULL,
    "owned" TEXT NOT NULL DEFAULT '[]',
    "worn" TEXT NOT NULL DEFAULT '{}',
    "updated_at" TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("user_id", "game")
  )`,

  // Player-saved Mafia setups: ten named slot lists per account, max.
  `CREATE TABLE IF NOT EXISTS "MafiaTemplates" (
    "user_id" INTEGER NOT NULL REFERENCES "Users" ("id") ON DELETE CASCADE,
    "name" TEXT NOT NULL,
    "slots" TEXT NOT NULL,
    "updated_at" TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("user_id", "name")
  )`,

  // Bug reports sent from inside the app, read by the operator. No mail is sent.
  `CREATE TABLE IF NOT EXISTS "BugReports" (
    "id" INTEGER PRIMARY KEY AUTOINCREMENT,
    "user_id" INTEGER REFERENCES "Users" ("id") ON DELETE SET NULL,
    "login" TEXT,
    "area" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "page" TEXT,
    "user_agent" TEXT,
    "game_code" TEXT,
    "status" TEXT NOT NULL DEFAULT 'new',
    "created_at" TEXT DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS "BugReports_status_idx" ON "BugReports" ("status")`,

  // Outstanding password-reset links. The token is only ever stored hashed.
  `CREATE TABLE IF NOT EXISTS "PasswordResets" (
    "token_hash" TEXT PRIMARY KEY,
    "user_id" INTEGER NOT NULL REFERENCES "Users" ("id") ON DELETE CASCADE,
    "expires_at" INTEGER NOT NULL,
    "created_at" TEXT DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS "PasswordResets_user_id_idx" ON "PasswordResets" ("user_id")`,

  // Dismissed duplicate flags in the generated-rounds catalogue. Pairwise by
  // design (see schema.ts): both sides cascade from Media.
  `CREATE TABLE IF NOT EXISTS "BlindtestDuplicateDismissals" (
    "media_a" INTEGER NOT NULL REFERENCES "Media" ("id") ON DELETE CASCADE,
    "media_b" INTEGER NOT NULL REFERENCES "Media" ("id") ON DELETE CASCADE,
    "created_at" TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("media_a", "media_b")
  )`,

  // Duplicates found one entry at a time: what each entry looked like when it
  // was compared, and the pairs it formed. See schema.ts.
  `CREATE TABLE IF NOT EXISTS "BlindtestDuplicateIndex" (
    "media_id" INTEGER PRIMARY KEY REFERENCES "Media" ("id") ON DELETE CASCADE,
    "code" TEXT NOT NULL DEFAULT '',
    "artist" TEXT NOT NULL DEFAULT '',
    "title" TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS "BlindtestDuplicatePairs" (
    "media_a" INTEGER NOT NULL REFERENCES "Media" ("id") ON DELETE CASCADE,
    "media_b" INTEGER NOT NULL REFERENCES "Media" ("id") ON DELETE CASCADE,
    "reason" TEXT NOT NULL,
    PRIMARY KEY ("media_a", "media_b")
  )`,
  `CREATE INDEX IF NOT EXISTS "BlindtestDuplicatePairs_b_idx" ON "BlindtestDuplicatePairs" ("media_b")`,

  // "This genre is right" for one catalogue entry, while it keeps that genre.
  `CREATE TABLE IF NOT EXISTS "BlindtestGenreDismissals" (
    "media_id" INTEGER PRIMARY KEY REFERENCES "Media" ("id") ON DELETE CASCADE,
    "category" TEXT NOT NULL,
    "created_at" TEXT DEFAULT CURRENT_TIMESTAMP
  )`,

  // An admin's ask for more of an artist or a work, which the next fill searches first.
  `CREATE TABLE IF NOT EXISTS "BlindtestRequests" (
    "id" INTEGER PRIMARY KEY AUTOINCREMENT,
    "genre_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "found_as" TEXT,
    "user_id" INTEGER,
    "created_at" TEXT DEFAULT CURRENT_TIMESTAMP
  )`,

  // The genre all of one artist's songs were filed under, for the ones kept later.
  `CREATE TABLE IF NOT EXISTS "BlindtestArtistGenres" (
    "artist" TEXT PRIMARY KEY,
    "genre_id" TEXT NOT NULL,
    "created_at" TEXT DEFAULT CURRENT_TIMESTAMP
  )`,

  // What the endless blind test searches YouTube for, harvested from real
  // catalogues (Deezer, AniList, Wikidata). See schema.ts.
  `CREATE TABLE IF NOT EXISTS "BlindtestSeeds" (
    "id" INTEGER PRIMARY KEY AUTOINCREMENT,
    "genre_id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "source_key" TEXT NOT NULL,
    "artist" TEXT NOT NULL DEFAULT '',
    "title" TEXT NOT NULL,
    "search" TEXT NOT NULL DEFAULT '',
    "aliases" TEXT NOT NULL DEFAULT '[]',
    "year" INTEGER,
    "fame" REAL NOT NULL DEFAULT 0,
    "searched_at" TEXT,
    "found" INTEGER NOT NULL DEFAULT 0,
    "tried_at" TEXT,
    "tries" INTEGER NOT NULL DEFAULT 0,
    "videos" TEXT,
    "videos_from" TEXT,
    "queue_position" INTEGER,
    "created_at" TEXT DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "BlindtestSeeds_source_unique" ON "BlindtestSeeds" ("genre_id", "source", "source_key")`,
  `CREATE INDEX IF NOT EXISTS "BlindtestSeeds_genre_idx" ON "BlindtestSeeds" ("genre_id", "searched_at")`,
  `CREATE TABLE IF NOT EXISTS "BlindtestSeedHarvests" (
    "genre_id" TEXT PRIMARY KEY,
    "harvested_at" TEXT NOT NULL,
    "seeds" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT
  )`,
  // YouTube searches per Pacific day, so a restart cannot spend the quota twice.
  `CREATE TABLE IF NOT EXISTS "BlindtestSearchLedger" (
    "day" TEXT PRIMARY KEY,
    "searches" INTEGER NOT NULL DEFAULT 0,
    "units" INTEGER NOT NULL DEFAULT 0
  )`,
  // What the outside catalogues said about a track or a work, kept for months.
  // See schema.ts.
  `CREATE TABLE IF NOT EXISTS "BlindtestFame" (
    "key" TEXT PRIMARY KEY,
    "facts" TEXT NOT NULL,
    "expires_at" TEXT NOT NULL
  )`,
  // A song's year, chart runs and certifications, gathered in the background from
  // the slow sources, one queue per source. See blindtest-song-facts.ts.
  `CREATE TABLE IF NOT EXISTS "BlindtestSongFacts" (
    "key" TEXT PRIMARY KEY,
    "artist" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "artist_qid" TEXT,
    "facts" TEXT NOT NULL DEFAULT '{}',
    "musicbrainz_done" TEXT,
    "musicbrainz_retry" TEXT,
    "wikipedia_done" TEXT,
    "wikipedia_retry" TEXT,
    "billboard_done" TEXT,
    "priority" REAL NOT NULL DEFAULT 0,
    "updated_at" TEXT NOT NULL
  )`,
  // How each genre's fame figures spread, which a difficulty is measured against.
  `CREATE TABLE IF NOT EXISTS "BlindtestCalibration" (
    "genre_id" TEXT NOT NULL,
    "signal" TEXT NOT NULL,
    "mean" REAL NOT NULL,
    "sd" REAL NOT NULL,
    "top" REAL,
    "samples" INTEGER NOT NULL DEFAULT 0,
    "fitted_at" TEXT NOT NULL,
    PRIMARY KEY ("genre_id", "signal")
  )`,
  // How often each song or question has been heard, for a shuffle that favours the unheard.
  `CREATE TABLE IF NOT EXISTS "MediaPlays" (
    "key" TEXT PRIMARY KEY,
    "plays" INTEGER NOT NULL DEFAULT 0,
    "recent" REAL NOT NULL DEFAULT 0,
    "last_played_at" TEXT
  )`,

  // Friends, their groups, and what the groups plan. See schema.ts.
  `CREATE TABLE IF NOT EXISTS "Friendships" (
    "user_id" INTEGER NOT NULL REFERENCES "Users" ("id") ON DELETE CASCADE,
    "friend_id" INTEGER NOT NULL REFERENCES "Users" ("id") ON DELETE CASCADE,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "created_at" TEXT DEFAULT CURRENT_TIMESTAMP,
    "accepted_at" TEXT,
    PRIMARY KEY ("user_id", "friend_id")
  )`,
  `CREATE INDEX IF NOT EXISTS "Friendships_friend_id_idx" ON "Friendships" ("friend_id")`,
  `CREATE TABLE IF NOT EXISTS "Groups" (
    "id" INTEGER PRIMARY KEY AUTOINCREMENT,
    "owner_id" INTEGER NOT NULL REFERENCES "Users" ("id") ON DELETE CASCADE,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "created_at" TEXT DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS "GroupMembers" (
    "group_id" INTEGER NOT NULL REFERENCES "Groups" ("id") ON DELETE CASCADE,
    "user_id" INTEGER NOT NULL REFERENCES "Users" ("id") ON DELETE CASCADE,
    "added_at" TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("group_id", "user_id")
  )`,
  `CREATE INDEX IF NOT EXISTS "GroupMembers_user_id_idx" ON "GroupMembers" ("user_id")`,
  `CREATE TABLE IF NOT EXISTS "Activities" (
    "id" INTEGER PRIMARY KEY AUTOINCREMENT,
    "group_id" INTEGER NOT NULL REFERENCES "Groups" ("id") ON DELETE CASCADE,
    "user_id" INTEGER NOT NULL REFERENCES "Users" ("id") ON DELETE CASCADE,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "place" TEXT NOT NULL DEFAULT '',
    "media_url" TEXT NOT NULL DEFAULT '',
    "starts_at" TEXT NOT NULL,
    "ends_at" TEXT NOT NULL,
    "max_places" INTEGER,
    "created_at" TEXT DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TEXT DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS "Activities_group_id_idx" ON "Activities" ("group_id", "starts_at")`,
  `CREATE TABLE IF NOT EXISTS "ActivityAnswers" (
    "activity_id" INTEGER NOT NULL REFERENCES "Activities" ("id") ON DELETE CASCADE,
    "user_id" INTEGER NOT NULL REFERENCES "Users" ("id") ON DELETE CASCADE,
    "answer" TEXT NOT NULL,
    "answered_at" TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("activity_id", "user_id")
  )`,
  `CREATE INDEX IF NOT EXISTS "ActivityAnswers_user_id_idx" ON "ActivityAnswers" ("user_id")`,
  `CREATE INDEX IF NOT EXISTS "Media_user_id_idx" ON "Media" ("user_id")`,
  `CREATE INDEX IF NOT EXISTS "Media_kind_idx" ON "Media" ("kind")`,
  `CREATE INDEX IF NOT EXISTS "Media_category_idx" ON "Media" ("category")`,
  `CREATE INDEX IF NOT EXISTS "PlaylistItems_playlist_id_idx" ON "PlaylistItems" ("playlist_id")`,
  `CREATE INDEX IF NOT EXISTS "GameSessions_last_activity_idx" ON "GameSessions" ("last_activity_at")`,

  `CREATE INDEX IF NOT EXISTS "Videos_user_id_idx" ON "Videos" ("user_id")`,
  `CREATE INDEX IF NOT EXISTS "Images_user_id_idx" ON "Images" ("user_id")`,
  `CREATE INDEX IF NOT EXISTS "Playlists_user_id_idx" ON "Playlists" ("user_id")`,
  `CREATE INDEX IF NOT EXISTS "ContentPlaylists_playlist_id_idx" ON "ContentPlaylists" ("playlist_id")`,
  `CREATE INDEX IF NOT EXISTS "Sessions_expires_at_idx" ON "Sessions" ("expires_at")`
];

/**
 * One account per name, enforced by the database rather than by a check.
 *
 * The registration route looks the login up before inserting, which makes a fine
 * error message and no guarantee at all: two people claiming the same name at
 * once both pass that check, both insert, and every lookup afterwards is a
 * `LIMIT 1` that returns one of them — leaving the other account permanently
 * unreachable. SQLite treats NULLs as distinct, so the legacy nullable column
 * needs no further care.
 *
 * Kept apart from the list above because it is the one statement here that can
 * fail on an existing database: duplicates already in the table refuse the
 * index. That is worth shouting about and not worth refusing to boot over — the
 * server runs on without the guarantee, naming the accounts to fix.
 */
function enforceUniqueLogins(sqlite: Database, warn: (message: string) => void): void {
  try {
    sqlite.exec('CREATE UNIQUE INDEX IF NOT EXISTS "Users_login_unique" ON "Users" ("login")');
  } catch {
    const clashes = sqlite
      .prepare('SELECT login FROM "Users" WHERE login IS NOT NULL GROUP BY login HAVING COUNT(*) > 1')
      .all() as { login: string }[];

    warn(
      `Users.login is not unique: ${clashes.map((row) => row.login).join(', ') || 'unknown duplicates'}. ` +
        'Rename or delete the duplicate accounts, then restart to install the index.'
    );
  }
}

/**
 * Columns added to a table after it first shipped.
 *
 * `CREATE TABLE IF NOT EXISTS` leaves an existing table exactly as it was, so a
 * column added to one of the statements above reaches a fresh database and no
 * deployed one. Each entry here is added when the table lacks it, which makes
 * it safe to run on every boot.
 */
const addedColumns: { table: string; column: string; definition: string; fill?: string }[] = [
  // Who may start groups of friends. See `groups-service`.
  { table: 'Users', column: 'groups_access', definition: 'INTEGER NOT NULL DEFAULT 0' },
  // The recording's length, which is how a clip is kept clear of a music video's skit.
  { table: 'BlindtestSeeds', column: 'duration', definition: 'INTEGER' },
  // Where each genre's top tenth starts, for the easy end of the scale.
  { table: 'BlindtestCalibration', column: 'top', definition: 'REAL' },
  // A hit's last search and how often it failed, which spend it only once its song is filed.
  { table: 'BlindtestSeeds', column: 'tried_at', definition: 'TEXT' },
  { table: 'BlindtestSeeds', column: 'tries', definition: 'INTEGER NOT NULL DEFAULT 0' },
  // A hit's videos found without a search, and the units the cheap calls that found them took.
  { table: 'BlindtestSeeds', column: 'videos', definition: 'TEXT' },
  // Where they came from, which decides whether the model has to read them.
  { table: 'BlindtestSeeds', column: 'videos_from', definition: 'TEXT' },
  { table: 'BlindtestSearchLedger', column: 'units', definition: 'INTEGER NOT NULL DEFAULT 0' },
  // A listed song's place in the queue of requests, the same in every genre. See `queueOrder`.
  { table: 'BlindtestSeeds', column: 'queue_position', definition: 'INTEGER' },
  // Which songs the slow queues read first. See blindtest-song-queue.ts.
  { table: 'BlindtestSongFacts', column: 'priority', definition: 'REAL NOT NULL DEFAULT 0' },
  // The plays lately, starting from every play so far as of the last one.
  {
    table: 'MediaPlays',
    column: 'recent',
    definition: 'REAL NOT NULL DEFAULT 0',
    fill: 'UPDATE "MediaPlays" SET "recent" = "plays"'
  }
];

function addMissingColumns(sqlite: Database): void {
  for (const { table, column, definition, fill } of addedColumns) {
    const columns = sqlite.prepare(`PRAGMA table_info("${table}")`).all() as { name: string }[];
    if (!columns.some((existing) => existing.name === column)) {
      sqlite.exec(`ALTER TABLE "${table}" ADD COLUMN "${column}" ${definition}`);
      // Only on the boot that adds it, so it never overwrites what came after.
      if (fill) sqlite.exec(fill);
    }
  }
}

/** The tag a drawn round's title used to end with: " [rap-us/verse]". */
const ROUND_TAG = / \[[a-z0-9-]+\/(intro|verse|chorus)\]$/;

/**
 * Takes the old " [genre/angle]" tag off blind test titles, once.
 *
 * The genre was already the `category`, and the tag kept naming the genre a
 * round was first found in after an admin moved it. The angle moves to
 * `payload.angle`. `last_modified` is left alone: a rescoring reads it to tell
 * a person's edit from the draw's, and this is neither. A title without the
 * tag does not match, so every boot after the first finds nothing to do.
 */
export function untagRoundTitles(sqlite: Database): number {
  const rows = sqlite
    .prepare(`SELECT "id", "title", "payload" FROM "Media" WHERE "kind" = 'blindtest' AND "title" LIKE '%/%]'`)
    .all() as { id: number; title: string; payload: string }[];
  const update = sqlite.prepare(`UPDATE "Media" SET "title" = ?, "payload" = ? WHERE "id" = ?`);
  let untagged = 0;
  sqlite.transaction(() => {
    for (const row of rows) {
      const tag = ROUND_TAG.exec(row.title);
      if (!tag) continue;
      let payload: Record<string, unknown> = {};
      try {
        const parsed: unknown = JSON.parse(row.payload);
        if (parsed && typeof parsed === 'object') payload = parsed as Record<string, unknown>;
      } catch {
        // An unreadable payload keeps its text; only the title is fixed.
        update.run(row.title.slice(0, tag.index), row.payload, row.id);
        untagged += 1;
        continue;
      }
      payload.angle ??= tag[1];
      update.run(row.title.slice(0, tag.index), JSON.stringify(payload), row.id);
      untagged += 1;
    }
  })();
  return untagged;
}

/**
 * Takes the Wikipedia-style bracket off every catalogue work's name, once.
 *
 * What the draw does to a new round (see `cleanWorkName`), done to the rounds
 * filed before it did. Like the title fix, not an edit: `last_modified` stays.
 * A name without a trailing bracket is left as it is, so later boots find
 * nothing to change.
 */
export function cleanWorkAnswers(sqlite: Database): number {
  const rows = sqlite
    .prepare(`SELECT "id", "title", "answers" FROM "Media" WHERE "kind" = 'blindtest' AND "answers" LIKE '%"work"%)%'`)
    .all() as { id: number; title: string; answers: string }[];
  const update = sqlite.prepare(`UPDATE "Media" SET "title" = ?, "answers" = ? WHERE "id" = ?`);
  let cleaned = 0;
  sqlite.transaction(() => {
    for (const row of rows) {
      let answers: { key?: unknown; value?: unknown; aliases?: unknown }[];
      try {
        answers = JSON.parse(row.answers) as typeof answers;
      } catch {
        continue;
      }
      if (!Array.isArray(answers)) continue;
      const work = answers.find((answer) => answer.key === 'work');
      if (!work || typeof work.value !== 'string') continue;
      const aliases = Array.isArray(work.aliases) ? work.aliases.filter((alias) => typeof alias === 'string') : [];
      const next = cleanWorkName(work.value, aliases);
      if (next.value === work.value) continue;
      const old = work.value;
      work.value = next.value;
      work.aliases = next.aliases;
      update.run(row.title === old ? next.value : row.title, JSON.stringify(answers), row.id);
      cleaned += 1;
    }
  })();
  return cleaned;
}

export function bootstrapSchema(sqlite: Database, warn: (message: string) => void = console.warn): void {
  for (const statement of statements) {
    sqlite.exec(statement);
  }
  addMissingColumns(sqlite);
  enforceUniqueLogins(sqlite, warn);
  const untagged = untagRoundTitles(sqlite);
  if (untagged > 0) warn(`blind test titles: ${untagged} round tags moved off the title`);
  const cleaned = cleanWorkAnswers(sqlite);
  if (cleaned > 0) warn(`blind test works: ${cleaned} names lost their trailing bracket`);
}
