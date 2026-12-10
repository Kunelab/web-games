import { sql } from 'drizzle-orm';
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

/**
 * These tables were originally created by Sequelize `sync()`, which pluralises
 * model names and adds its own `createdAt` / `updatedAt` columns alongside the
 * hand-declared `created_at` / `last_modified` ones. Every identifier below is
 * spelled out explicitly so an existing production database keeps working
 * without a rename migration. Do not "tidy" these names.
 *
 * Datetime columns are TEXT because that is how Sequelize stored dates on
 * SQLite. New rows are written as ISO-8601 strings.
 */

const now = sql`CURRENT_TIMESTAMP`;

/** Columns Sequelize adds to every model that does not opt out of timestamps. */
const sequelizeTimestamps = {
  createdAt: text('createdAt')
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
  updatedAt: text('updatedAt')
    .notNull()
    .$defaultFn(() => new Date().toISOString())
};

export const users = sqliteTable(
  'Users',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    role: text('role'),
    login: text('login'),
    email: text('email'),
    password: text('password'),
    created_at: text('created_at').default(now),
    last_modified: text('last_modified').default(now),
    last_login: text('last_login'),
    /**
     * 1 when this account may start groups and ask people to be its friends.
     * Granted by a super-admin, who always may; see `groups-service`. Not a
     * role, because a role is one of three and this sits beside any of them.
     */
    groups_access: integer('groups_access').notNull().default(0),
    ...sequelizeTimestamps
  },
  (table) => [
    // Declared so this file stays the truth about the table; the index itself is
    // installed by `bootstrapSchema`, which can report duplicates instead of
    // failing. Nullable on purpose — the column is legacy, and SQLite counts
    // NULLs as distinct.
    uniqueIndex('Users_login_unique').on(table.login)
  ]
);

export const videos = sqliteTable(
  'Videos',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    user_id: integer('user_id').references(() => users.id),
    title: text('title'),
    artist: text('artist'),
    code: text('code'),
    startGuess: integer('startGuess'),
    endGuess: integer('endGuess'),
    startReveal: integer('startReveal'),
    endReveal: integer('endReveal'),
    created_at: text('created_at').default(now),
    last_modified: text('last_modified').default(now),
    type: text('type'),
    /** Stored as `YYYY-MM-DD`, not a full timestamp. */
    date: text('date'),
    ...sequelizeTimestamps
  },
  (table) => [index('Videos_user_id_idx').on(table.user_id)]
);

export const images = sqliteTable(
  'Images',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    user_id: integer('user_id').references(() => users.id),
    name: text('name'),
    description: text('description'),
    type: text('type'),
    /** Stored as `YYYY-MM-DD`, not a full timestamp. */
    date: text('date'),
    ...sequelizeTimestamps
  },
  (table) => [index('Images_user_id_idx').on(table.user_id)]
);

export const playlists = sqliteTable(
  'Playlists',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    user_id: integer('user_id').references(() => users.id),
    name: text('name'),
    created_at: text('created_at').default(now),
    last_modified: text('last_modified').default(now),
    type: text('type'),
    public: integer('public', { mode: 'boolean' }),
    ...sequelizeTimestamps
  },
  (table) => [index('Playlists_user_id_idx').on(table.user_id)]
);

/**
 * Polymorphic join table: `content_id` points at `Videos.id` when
 * `content_type = 'video'` and at `Images.id` when `content_type = 'image'`,
 * so it cannot carry a real foreign key. Declared with `timestamps: false`
 * in the Sequelize model, hence no createdAt/updatedAt here.
 */
export const contentPlaylists = sqliteTable(
  'ContentPlaylists',
  {
    content_type: text('content_type').notNull(),
    content_id: integer('content_id').notNull(),
    playlist_id: integer('playlist_id').notNull(),
    user_id: integer('user_id').references(() => users.id),
    order_num: integer('order_num')
  },
  (table) => [
    primaryKey({ columns: [table.content_type, table.content_id, table.playlist_id] }),
    index('ContentPlaylists_playlist_id_idx').on(table.playlist_id)
  ]
);

export const metaData = sqliteTable(
  'MetaData',
  {
    content_id: integer('content_id').notNull(),
    key: text('key').notNull(),
    value: text('value'),
    type: text('type'),
    ...sequelizeTimestamps
  },
  (table) => [primaryKey({ columns: [table.content_id, table.key] })]
);

export const gameSets = sqliteTable('GameSets', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name'),
  options: text('options'),
  password: text('password'),
  ...sequelizeTimestamps
});

/**
 * New table. The old stack declared `express-session-sqlite` but never wired a
 * store, so sessions actually lived in memory and every restart logged
 * everyone out. This backs the Fastify session store instead.
 */
export const sessions = sqliteTable('Sessions', {
  sid: text('sid').primaryKey(),
  /** Unix epoch milliseconds. */
  expiresAt: integer('expires_at').notNull(),
  data: text('data').notNull()
});

/* ------------------------------------------------------------------------- *
 * The media model
 *
 * One table for every kind of thing a game can present. `kind` names the
 * variant and `payload` holds whatever that variant needs, as JSON validated
 * against the kind's Zod schema in game-core.
 *
 * The alternative was a table per kind, which is what the old Videos/Images
 * split was. Every new kind then costs a migration, a form and a branch in each
 * read query, and the join table has to stay polymorphic to point at any of
 * them. Here a new kind costs one file in game-core.
 * ------------------------------------------------------------------------- */

export const media = sqliteTable(
  'Media',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    user_id: integer('user_id').references(() => users.id),
    /** Registered id from game-core's kind registry, e.g. 'blindtest'. */
    kind: text('kind').notNull(),
    /** Librarian-facing name. Never shown to players: it usually gives it away. */
    title: text('title').notNull(),
    /** Free-form grouping the host chooses, e.g. "années 80". */
    category: text('category'),
    /** `YYYY-MM-DD`, for chronological ordering. */
    date: text('date'),
    /** JSON array of AnswerField: the scorable answers. */
    answers: text('answers').notNull(),
    /** JSON object, shape decided by `kind`. */
    payload: text('payload').notNull(),
    /** JSON KindTiming overriding the kind's defaults, or null to use them. */
    timing: text('timing'),
    created_at: text('created_at').default(now),
    last_modified: text('last_modified').default(now)
  },
  (table) => [
    index('Media_user_id_idx').on(table.user_id),
    index('Media_kind_idx').on(table.kind),
    index('Media_category_idx').on(table.category)
  ]
);

/**
 * Playlist contents.
 *
 * Replaces `ContentPlaylists`, whose `content_id` pointed at either Videos or
 * Images depending on a sibling column, so it could carry no foreign key and
 * every read needed two joins and a merge. One media table means one real
 * foreign key, and `ON DELETE CASCADE` means deleting an item cannot leave a
 * playlist pointing at nothing.
 */
export const playlistItems = sqliteTable(
  'PlaylistItems',
  {
    playlist_id: integer('playlist_id')
      .notNull()
      .references(() => playlists.id, { onDelete: 'cascade' }),
    media_id: integer('media_id')
      .notNull()
      .references(() => media.id, { onDelete: 'cascade' }),
    order_num: integer('order_num').notNull().default(0)
  },
  (table) => [
    primaryKey({ columns: [table.playlist_id, table.media_id] }),
    index('PlaylistItems_playlist_id_idx').on(table.playlist_id)
  ]
);

/**
 * A game in progress, persisted so a server restart mid-party is survivable.
 *
 * The old implementation held sessions in a plain object in `server.js`, so a
 * deploy or a crash ended the game and lost every score. `state` is the engine's
 * snapshot, rewritten on each phase change.
 */
export const gameSessions = sqliteTable(
  'GameSessions',
  {
    /** Five characters, typed in by players. Also the primary key. */
    code: text('code').primaryKey(),
    playlist_id: integer('playlist_id').references(() => playlists.id, { onDelete: 'set null' }),
    host_user_id: integer('host_user_id').references(() => users.id),
    /** Secret proving whoever holds it is the host. */
    host_token: text('host_token').notNull(),
    phase: text('phase').notNull(),
    /** JSON SessionConfig. */
    config: text('config').notNull(),
    /** JSON engine state: rounds, players, submissions, scores. */
    state: text('state').notNull(),
    created_at: text('created_at').default(now),
    last_activity_at: integer('last_activity_at').notNull()
  },
  (table) => [index('GameSessions_last_activity_idx').on(table.last_activity_at)]
);

/**
 * A finished game, kept.
 *
 * `GameSessions` rows are working state and are deleted when a game ends or goes
 * idle, which meant no game left any trace: no history, no stats, no "who won last
 * week". One row is written here at the moment a session reaches `finished`, with
 * the standings and tallies denormalised as JSON — the session state they come from
 * is about to be deleted, so there is nothing to join against later.
 */
export const gameResults = sqliteTable(
  'GameResults',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** The join code the game ran under. Codes recycle, so not unique here. */
    code: text('code').notNull(),
    playlist_id: integer('playlist_id').references(() => playlists.id, { onDelete: 'set null' }),
    playlist_name: text('playlist_name').notNull(),
    host_user_id: integer('host_user_id').references(() => users.id),
    /** Unix epoch milliseconds. */
    finished_at: integer('finished_at').notNull(),
    rounds_total: integer('rounds_total').notNull(),
    /** JSON: final standings plus per-player tallies. */
    players: text('players').notNull(),
    /** JSON: the FinalAward list handed out at the ceremony. */
    awards: text('awards').notNull().default('[]'),
    created_at: text('created_at').default(now)
  },
  (table) => [index('GameResults_finished_at_idx').on(table.finished_at)]
);

/**
 * A CoronaZ raid in progress. Same contract as `GameSessions`: the engine state
 * is one JSON snapshot rewritten on each phase change, so a restart resumes the
 * raid. Kept as its own table because the two engines share nothing but the idea.
 */
export const zombieSessions = sqliteTable(
  'ZombieSessions',
  {
    code: text('code').primaryKey(),
    host_user_id: integer('host_user_id').references(() => users.id),
    phase: text('phase').notNull(),
    /** JSON CzState. */
    state: text('state').notNull(),
    created_at: text('created_at').default(now),
    last_activity_at: integer('last_activity_at').notNull()
  },
  (table) => [index('ZombieSessions_last_activity_idx').on(table.last_activity_at)]
);

/**
 * The roguelite substrate: one row per nickname (game masters under their
 * login), lifetime CoronaZ tallies as JSON. Trophies and perks are *derived*
 * from these numbers on read, never stored — a rebalanced threshold applies
 * retroactively for free.
 */
export const czCareers = sqliteTable('CzCareers', {
  name: text('name').primaryKey(),
  /** JSON CzCareerStats. */
  stats: text('stats').notNull(),
  updated_at: text('updated_at').default(now)
});

/**
 * A Mafia table in progress. Same contract as `ZombieSessions`: one JSON
 * snapshot rewritten on each transition, so a restart resumes the game.
 */
export const mafiaSessions = sqliteTable(
  'MafiaSessions',
  {
    code: text('code').primaryKey(),
    host_user_id: integer('host_user_id').references(() => users.id),
    phase: text('phase').notNull(),
    /** JSON MafiaState. */
    state: text('state').notNull(),
    created_at: text('created_at').default(now),
    last_activity_at: integer('last_activity_at').notNull()
  },
  (table) => [index('MafiaSessions_last_activity_idx').on(table.last_activity_at)]
);

/**
 * Mafia lifetime tallies per nickname (accounts under `@login`), the currency
 * behind the cosmetic store. Same design as `CzCareers`.
 */
export const mafiaCareers = sqliteTable('MafiaCareers', {
  name: text('name').primaryKey(),
  /** JSON MafiaCareerStats. */
  stats: text('stats').notNull(),
  updated_at: text('updated_at').default(now)
});

/**
 * The quiz wallet, per nickname (accounts under `@login`).
 *
 * The two other games banked a currency from their first day and the quizzes
 * never did — their history table holds scores, which are a record rather than a
 * balance: spending one would falsify the leaderboard. So the tokens live here,
 * credited alongside the result row and debited by the shop, and the scoreboard
 * stays a scoreboard. Same JSON-per-nickname design as `CzCareers`.
 */
export const quizCareers = sqliteTable('QuizCareers', {
  name: text('name').primaryKey(),
  /** JSON QuizCareerStats. */
  stats: text('stats').notNull(),
  updated_at: text('updated_at').default(now)
});

/**
 * What an account owns and wears, per game.
 *
 * Deliberately not folded into the three career tables. Those are keyed by
 * nickname, because that is who *plays*; a wardrobe is keyed by account, because
 * that is who *buys*. Two JSON columns rather than a row per item: a locker is
 * always read whole, never queried across users, and the shop's catalogue lives
 * in code — there is nothing here to join against.
 */
export const cosmetics = sqliteTable(
  'Cosmetics',
  {
    user_id: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** 'quiz' | 'coronaz' | 'mafia'. */
    game: text('game').notNull(),
    /** JSON string[]: the shop ids owned. */
    owned: text('owned').notNull().default('[]'),
    /** JSON Record<slot, itemId>: what is worn where. */
    worn: text('worn').notNull().default('{}'),
    updated_at: text('updated_at').default(now)
  },
  (table) => [primaryKey({ columns: [table.user_id, table.game] })]
);

/** Player-saved Mafia setups: up to ten named slot lists per account. */
export const mafiaTemplates = sqliteTable(
  'MafiaTemplates',
  {
    user_id: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** JSON SlotToken[]. */
    slots: text('slots').notNull(),
    updated_at: text('updated_at').default(now)
  },
  (table) => [primaryKey({ columns: [table.user_id, table.name] })]
);

/**
 * Outstanding "I forgot my password" links.
 *
 * The token is stored as a SHA-256 digest and never in the clear, for the reason
 * passwords are: this table is one stolen backup away from being a list of
 * working account takeovers otherwise, and the server never needs the original
 * again — it only ever has to recognise one presented to it.
 *
 * SHA-256 rather than argon2 because the two are protecting different things. A
 * password is short and guessable, so the hash has to be slow; a token is 32
 * bytes of `randomBytes` and guessing it is not a strategy at any speed. Making
 * this one slow would only buy an attacker a cheap way to load the server, since
 * the digest is computed on every lookup of a value they choose.
 *
 * Rows are deleted rather than flagged once used, and expired ones are swept on
 * the way past; see `password-reset-service`.
 */
export const passwordResets = sqliteTable(
  'PasswordResets',
  {
    /** The SHA-256 of the token, hex. Primary key: a digest is already unique. */
    token_hash: text('token_hash').primaryKey(),
    user_id: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Unix epoch milliseconds, like the session store's. */
    expires_at: integer('expires_at').notNull(),
    created_at: text('created_at').default(now)
  },
  (table) => [index('PasswordResets_user_id_idx').on(table.user_id)]
);

/**
 * Bug reports sent from inside the app.
 *
 * Kept in the database rather than mailed anywhere, because there is no SMTP
 * path out of this deployment. That is a feature here rather than a compromise:
 * a report is free-text written by a player, which means it can contain anything
 * they chose to type, and the one place that is least bad is a table the
 * operator reads and can delete a row from.
 *
 * `user_id` is nullable and set to null rather than cascading on delete: a report
 * is about the software and stays useful after its author closes their account,
 * while the link back to them does not.
 */
export const bugReports = sqliteTable(
  'BugReports',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** Null for a report sent by somebody not signed in. */
    user_id: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    /** The login as it stood when the report was written, so a rename is survivable. */
    login: text('login'),
    /** Which screen or game it is about, from a fixed list the form offers. */
    area: text('area').notNull(),
    message: text('message').notNull(),
    /**
     * Where they were and what they were using: the page path, the browser's
     * user agent, and the game code when there was one. Volunteered by the form
     * rather than harvested, and listed on the privacy page for that reason.
     */
    page: text('page'),
    user_agent: text('user_agent'),
    game_code: text('game_code'),
    /** 'new' | 'seen' | 'closed'. Moved by the operator, not by the reporter. */
    status: text('status').notNull().default('new'),
    created_at: text('created_at').default(now)
  },
  (table) => [index('BugReports_status_idx').on(table.status)]
);

export type BugReportRow = typeof bugReports.$inferSelect;

/**
 * Dismissed "possible duplicate" flags in the generated-rounds catalogue.
 *
 * Duplicate detection is pairwise (two entries looking like the same
 * recording), so a dismissal is a pair too: an admin who reviewed two rows
 * and found them different suppresses exactly that pair. A third entry that
 * collides with either of them still flags, and a new entry colliding with a
 * dismissed one flags as well — a dismissal never grants a row immunity, only
 * settles one comparison.
 *
 * Both columns cascade from `Media`, so deleting a duplicate entry cleans up
 * its dismissals with it. `media_a < media_b` is enforced by the writer, and
 * the composite primary key makes the pair unique.
 */
export const blindtestDuplicateDismissals = sqliteTable(
  'BlindtestDuplicateDismissals',
  {
    media_a: integer('media_a')
      .notNull()
      .references(() => media.id, { onDelete: 'cascade' }),
    media_b: integer('media_b')
      .notNull()
      .references(() => media.id, { onDelete: 'cascade' }),
    created_at: text('created_at').default(now)
  },
  (table) => [primaryKey({ columns: [table.media_a, table.media_b] })]
);

export type BlindtestDuplicateDismissal = typeof blindtestDuplicateDismissals.$inferSelect;

/**
 * What each catalogue entry looked like the last time it was compared.
 *
 * Duplicate detection is pairwise, and comparing every pair on every look at
 * the flags is quadratic: fine at a few hundred rows, hopeless at the sizes the
 * catalogue is headed for. But a pair's verdict only changes when one of its
 * two entries does. So each entry is compared once, when it arrives or is
 * edited, against everything already there, and the pairs it forms are kept.
 *
 * The fields are the normalised values the comparison reads, which makes them
 * their own change detector: an edit from any door (the live correction, the
 * media editor, a script) shows up as a row that no longer matches, and that
 * entry alone is compared again.
 */
export const blindtestDuplicateIndex = sqliteTable('BlindtestDuplicateIndex', {
  media_id: integer('media_id')
    .primaryKey()
    .references(() => media.id, { onDelete: 'cascade' }),
  code: text('code').notNull().default(''),
  artist: text('artist').notNull().default(''),
  title: text('title').notNull().default('')
});

/** The duplicate pairs those comparisons found. `media_a < media_b`. */
export const blindtestDuplicatePairs = sqliteTable(
  'BlindtestDuplicatePairs',
  {
    media_a: integer('media_a')
      .notNull()
      .references(() => media.id, { onDelete: 'cascade' }),
    media_b: integer('media_b')
      .notNull()
      .references(() => media.id, { onDelete: 'cascade' }),
    /** `same-video`, `same-track` or `similar`. */
    reason: text('reason').notNull()
  },
  (table) => [primaryKey({ columns: [table.media_a, table.media_b] })]
);

/**
 * "This genre is right": a dismissed genre flag on one catalogue entry.
 *
 * Tied to the category the admin looked at, not to the row alone. Moving the
 * entry to another genre afterwards is a new claim, and the check gets to
 * judge it again; the stored category simply stops matching.
 */
export const blindtestGenreDismissals = sqliteTable('BlindtestGenreDismissals', {
  media_id: integer('media_id')
    .primaryKey()
    .references(() => media.id, { onDelete: 'cascade' }),
  category: text('category').notNull(),
  created_at: text('created_at').default(now)
});

/**
 * The genre an admin filed all of one artist's songs under.
 *
 * YouTube search has no idea what a genre is, so a search for rap US keeps
 * finding French rappers, and moving their songs once did nothing about the
 * next one kept. A round by a remembered artist is filed under this genre when
 * it is kept. Keyed by the whole artist answer, normalised; see `artistKeyOf`.
 */
export const blindtestArtistGenres = sqliteTable('BlindtestArtistGenres', {
  artist: text('artist').primaryKey(),
  genre_id: text('genre_id').notNull(),
  created_at: text('created_at').default(now)
});

/**
 * An admin's ask for more songs by an artist, or for a film, series, game or anime.
 *
 * Its seeds (source `request`, keyed by this id) are planned before any other of
 * their genre's, so the next fill, a room's or the night's, searches them first.
 * `found_as` is the name the source answered with: "francky vincent" asked,
 * "Francky Vincent" found. See `blindtest-seeds`.
 */
export const blindtestRequests = sqliteTable('BlindtestRequests', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  genre_id: text('genre_id').notNull(),
  name: text('name').notNull(),
  found_as: text('found_as'),
  user_id: integer('user_id'),
  created_at: text('created_at').default(now)
});

/**
 * Things worth searching YouTube for, per genre.
 *
 * The endless blind test used to find its songs with three fixed queries per
 * genre. YouTube answers a fixed query with the same fifty videos every day,
 * so once the catalogue held those the searches kept paying for rounds the
 * room had already heard, and the mode ran dry at a few hundred videos. A seed
 * is one entry from a real catalogue (a track from Deezer's editors, an anime
 * from AniList, a film, series or game from Wikidata) and the search is aimed
 * at it, so each one is spent once and the list is thousands long.
 *
 * `searched_at` null means never searched. `fame` is 0 to 1 within the
 * genre's harvest, 1 being the most famous, from whatever popularity figure
 * the source publishes.
 */
export const blindtestSeeds = sqliteTable(
  'BlindtestSeeds',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    genre_id: text('genre_id').notNull(),
    /** `deezer`, `anilist` or `wikidata`. */
    source: text('source').notNull(),
    /** The source's own id: a Deezer track, an AniList id, a Wikidata Q-number. */
    source_key: text('source_key').notNull(),
    /** Empty for a work. */
    artist: text('artist').notNull().default(''),
    /** The track, or the work's display name. */
    title: text('title').notNull(),
    /** What to type into YouTube for it, when that differs from the title. */
    search: text('search').notNull().default(''),
    /** JSON array of other names, from the source. Facts, not guesses. */
    aliases: text('aliases').notNull().default('[]'),
    year: integer('year'),
    fame: real('fame').notNull().default(0),
    /** The recording's length in seconds, when the source gives it (Deezer does). */
    duration: integer('duration'),
    /** When it was spent. A hit is spent once its song is in the catalogue, or once it has been tried enough. */
    searched_at: text('searched_at'),
    /**
     * What its search found, for diagnostics: how many videos, for an artist or a
     * work; for a hit, 1 when its song reached the catalogue and 0 when it never did.
     */
    found: integer('found').notNull().default(0),
    /** A hit's last search, which it rests after; see `HIT_REST_MS`. */
    tried_at: text('tried_at'),
    /** How often the overnight prefill searched a hit and could not file it. */
    tries: integer('tries').notNull().default(0),
    /**
     * A hit's YouTube videos, found without a search: JSON ids, `[]` when none
     * were, null until somebody looked. See `lookUpVideos`.
     */
    videos: text('videos'),
    /** Where they came from: `wikidata`, whose video of the song is filed without the model, or `channel`. */
    videos_from: text('videos_from'),
    /**
     * A listed song's place in the queue of requested songs, the lowest first in
     * every genre at once: a chart's No. 1s, then its No. 2s. Set by the request
     * script, null for what an admin asks from the page. See `queueOrder`.
     */
    queue_position: integer('queue_position'),
    created_at: text('created_at').default(now)
  },
  (table) => [
    uniqueIndex('BlindtestSeeds_source_unique').on(table.genre_id, table.source, table.source_key),
    index('BlindtestSeeds_genre_idx').on(table.genre_id, table.searched_at)
  ]
);

export type BlindtestSeedRow = typeof blindtestSeeds.$inferSelect;

/** When each genre's seeds were last fetched, and how that went. */
export const blindtestSeedHarvests = sqliteTable('BlindtestSeedHarvests', {
  genre_id: text('genre_id').primaryKey(),
  harvested_at: text('harvested_at').notNull(),
  /** Seeds the harvest returned, new or already known. */
  seeds: integer('seeds').notNull().default(0),
  error: text('error')
});

/** YouTube searches spent per Pacific day, and the units of the cheaper calls. See `youtube-budget`. */
export const blindtestSearchLedger = sqliteTable('BlindtestSearchLedger', {
  day: text('day').primaryKey(),
  searches: integer('searches').notNull().default(0),
  units: integer('units').notNull().default(0)
});

/**
 * What the outside catalogues said about one track or one work.
 *
 * A difficulty is scored from Deezer, Wikipedia, Last.fm, AniList and TMDB, and
 * a song's fame does not move between two evenings, so each answer is kept for
 * months. Keyed by what was asked (`music:artist::title`, `work:kind:name`,
 * normalised), so two uploads of one song are looked up once. See `blindtest-fame`.
 */
export const blindtestFame = sqliteTable('BlindtestFame', {
  key: text('key').primaryKey(),
  /** JSON: `FameFacts`. */
  facts: text('facts').notNull(),
  /** Months after the lookup, or a day when one of its requests failed. */
  expires_at: text('expires_at').notNull()
});

/**
 * What the slow catalogues said about one song, and where each of their queues
 * stands for it: `<source>_done` once that source answered (even "nothing"),
 * `<source>_retry` when its request failed and it is to be asked again after.
 * See `blindtest-song-facts`.
 */
export const blindtestSongFacts = sqliteTable('BlindtestSongFacts', {
  key: text('key').primaryKey(),
  artist: text('artist').notNull(),
  title: text('title').notNull(),
  artist_qid: text('artist_qid'),
  /** JSON: `SongFacts`. */
  facts: text('facts').notNull().default('{}'),
  musicbrainz_done: text('musicbrainz_done'),
  musicbrainz_retry: text('musicbrainz_retry'),
  wikipedia_done: text('wikipedia_done'),
  wikipedia_retry: text('wikipedia_retry'),
  billboard_done: text('billboard_done'),
  /** Read first when higher: the song's Deezer rank, so hits and oldies get their facts first. */
  priority: real('priority').notNull().default(0),
  updated_at: text('updated_at').notNull()
});

/**
 * How one genre's fame figures spread, on a log scale.
 *
 * A difficulty is a distance from the genre's own middle, because a room that
 * picked metal on purpose knows Metallica: the same Deezer fan count that is
 * famous for metal is ordinary for pop. Fitted over the shared catalogue by the
 * rescoring script, one row per signal, plus `composite` for the blend itself.
 * A genre with no rows falls back on the defaults in `blindtest-difficulty`.
 */
export const blindtestCalibration = sqliteTable(
  'BlindtestCalibration',
  {
    genre_id: text('genre_id').notNull(),
    signal: text('signal').notNull(),
    mean: real('mean').notNull(),
    sd: real('sd').notNull(),
    /** Where the genre's top tenth starts, on the same scale. See `Scale.top`. */
    top: real('top'),
    samples: integer('samples').notNull().default(0),
    fitted_at: text('fitted_at').notNull()
  },
  (table) => [primaryKey({ columns: [table.genre_id, table.signal] })]
);

/**
 * How often each song or question has been heard, in any game.
 *
 * A blind test is counted by its YouTube video (`yt:<id>`), so one song kept
 * in two playlists is one song heard; anything else by its item (`media:<id>`).
 *
 * The `BlindtestRoundStats` table a deployed database still holds counted, for
 * typed games only, whether anybody found each round. Nothing reads or writes it
 * since its flag went: a room playing aloud in a typed game counted every round
 * as never found.
 */
export const mediaPlays = sqliteTable('MediaPlays', {
  key: text('key').primaryKey(),
  plays: integer('plays').notNull().default(0),
  /**
   * The plays lately: one per play, five forgotten a month, as of
   * `last_played_at`. What the catalogue's replays read; see `replayWeight`.
   */
  recent: real('recent').notNull().default(0),
  last_played_at: text('last_played_at')
});

/* ------------------------------------------------------------------------- *
 * Groups of friends and what they plan together.
 *
 * A few accounts, granted `Users.groups_access`, ask others to be their
 * friends, gather friends into groups, and every member of a group can put an
 * activity on its calendar ("Sunday 19:00 to 22:00, Pictionary") and answer
 * the others' with coming, maybe or can't. Everything cascades off the
 * account, so erasing one takes its friendships, its groups and what it
 * planned with it. See `groups-service`.
 * ------------------------------------------------------------------------- */

/**
 * One row per pair, written by whoever asked: `user_id` asked `friend_id`.
 * `pending` until the other side accepts, and deleted, not flagged, when
 * either side declines or ends it, so asking again is just asking.
 */
export const friendships = sqliteTable(
  'Friendships',
  {
    user_id: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    friend_id: integer('friend_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** `pending` or `accepted`. */
    status: text('status').notNull().default('pending'),
    created_at: text('created_at').default(now),
    accepted_at: text('accepted_at')
  },
  (table) => [
    primaryKey({ columns: [table.user_id, table.friend_id] }),
    index('Friendships_friend_id_idx').on(table.friend_id)
  ]
);

export const groups = sqliteTable('Groups', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  /** Who started it, and the one who adds and removes its members. */
  owner_id: integer('owner_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  created_at: text('created_at').default(now)
});

/** The owner is a member like the others, so "my groups" is one lookup. */
export const groupMembers = sqliteTable(
  'GroupMembers',
  {
    group_id: integer('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
    user_id: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    added_at: text('added_at').default(now)
  },
  (table) => [
    primaryKey({ columns: [table.group_id, table.user_id] }),
    index('GroupMembers_user_id_idx').on(table.user_id)
  ]
);

/**
 * Something on a group's calendar. Times are ISO-8601 instants in UTC; the
 * browser shows them in its own zone. `media_url` is a link, never a file:
 * a YouTube video is played from YouTube and an image is shown from where it
 * lives, so nothing anybody posts is stored here but its address.
 */
export const activities = sqliteTable(
  'Activities',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    group_id: integer('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
    /** Who put it there, who may change it besides the group's owner. */
    user_id: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    place: text('place').notNull().default(''),
    media_url: text('media_url').notNull().default(''),
    starts_at: text('starts_at').notNull(),
    ends_at: text('ends_at').notNull(),
    /** How many may answer coming, or null for no limit. */
    max_places: integer('max_places'),
    created_at: text('created_at').default(now),
    updated_at: text('updated_at').default(now)
  },
  (table) => [index('Activities_group_id_idx').on(table.group_id, table.starts_at)]
);

/** One answer per member per activity: `yes`, `maybe` or `no`. */
export const activityAnswers = sqliteTable(
  'ActivityAnswers',
  {
    activity_id: integer('activity_id')
      .notNull()
      .references(() => activities.id, { onDelete: 'cascade' }),
    user_id: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    answer: text('answer').notNull(),
    answered_at: text('answered_at').default(now)
  },
  (table) => [
    primaryKey({ columns: [table.activity_id, table.user_id] }),
    index('ActivityAnswers_user_id_idx').on(table.user_id)
  ]
);

export type MediaRow = typeof media.$inferSelect;
export type GameResultRow = typeof gameResults.$inferSelect;
export type NewMediaRow = typeof media.$inferInsert;
export type PlaylistItemRow = typeof playlistItems.$inferSelect;
export type GameSessionRow = typeof gameSessions.$inferSelect;

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Video = typeof videos.$inferSelect;
export type NewVideo = typeof videos.$inferInsert;
export type Image = typeof images.$inferSelect;
export type NewImage = typeof images.$inferInsert;
export type Playlist = typeof playlists.$inferSelect;
export type NewPlaylist = typeof playlists.$inferInsert;
export type ContentPlaylist = typeof contentPlaylists.$inferSelect;
export type NewContentPlaylist = typeof contentPlaylists.$inferInsert;
