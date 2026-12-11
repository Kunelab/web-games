import type { AnswerField, FieldMeta, FinalAward, GenreWindow, KindTiming, Readiness, SessionConfig } from 'game-core';
import type { Currency, LobbyCard, LobbyGame, LockerView, ShopItem } from 'lobby-core';
import type { MafiaState } from 'mafia-core';

import { apiBaseUrl } from '../tools/api-url';

/**
 * Typed API client.
 *
 * Uses fetch rather than axios: the only thing axios was providing here was a
 * base URL and a 401 interceptor, both of which are three lines. One dependency
 * fewer, and the error shape is ours rather than axios's.
 */

export class ApiError extends Error {
  readonly status: number;
  readonly details: unknown;

  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

type Listener = () => void;
const unauthorizedListeners = new Set<Listener>();

/** Lets the app react to an expired session once, in one place. */
export function onUnauthorized(listener: Listener): () => void {
  unauthorizedListeners.add(listener);
  return () => unauthorizedListeners.delete(listener);
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
  /** Skips the global 401 handling, for the session probe on page load. */
  allowAnonymous?: boolean;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, signal, allowAnonymous } = options;

  const response = await fetch(`${apiBaseUrl}${path}`, {
    method,
    credentials: 'include',
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal
  });

  if (response.status === 401 && !allowAnonymous) {
    for (const listener of unauthorizedListeners) {
      listener();
    }
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const text = await response.text();
  const payload: unknown = text ? safeJson(text) : null;

  if (!response.ok) {
    const body = typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : {};
    const rawMessage = body.message;

    const message = (typeof rawMessage === 'string' ? rawMessage : '') || `La requête a échoué (${response.status})`;
    const details = body.details;

    throw new ApiError(message, response.status, details);
  }

  return payload as T;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/* ------------------------------------------------------------------- shapes */

export interface AuthUser {
  id: number;
  login: string;
  /**
   * What this account may do beyond its own things.
   *
   * Sent so a screen can *offer* what the server will allow — the correction
   * controls on a generated round are an admin's, and drawing them for
   * everybody would mean most hosts pressing a button that answers "réservée à
   * un administrateur". Never the authority: every one of those actions is
   * checked again on the server, against this same field read from the session
   * rather than from the client.
   */
  role?: string;
}

/** What a media list does with the rows the endless blind test generated. */
export type GeneratedFilter = 'include' | 'exclude' | 'only';

/**
 * Whether a row is one the endless blind test generated: an ownerless blind
 * test, the same test the server lists them by. Only an admin ever sees one in a
 * library; a member's lists hold their own rows alone.
 */
export function isGenerated(item: Pick<MediaItem, 'user_id' | 'kind'>): boolean {
  return item.user_id === null && item.kind === 'blindtest';
}

/** Mirrors MediaView on the server. */
export interface MediaItem {
  id: number;
  user_id: number | null;
  kind: string;
  title: string;
  category: string | null;
  date: string | null;
  answers: AnswerField[];
  payload: unknown;
  timing: KindTiming | null;
  effectiveTiming: KindTiming;
  readiness: Readiness;
  created_at: string | null;
  last_modified: string | null;
}

/** The kind registry as served by the API, which drives the generated forms. */
export interface KindDescriptor {
  id: string;
  label: { fr: string; en: string };
  description: { fr: string; en: string };
  icon: string;
  formFields: FieldMeta[];
  defaultPayload: unknown;
  defaultAnswers: AnswerField[];
  answersEditable: boolean;
  defaultTiming: KindTiming;
  presentedByHost: boolean;
}

export interface Playlist {
  id: number;
  user_id: number | null;
  name: string | null;
  public: boolean | null;
  created_at: string | null;
  last_modified: string | null;
  owner: { id: number; login: string | null } | null;
  items: MediaItem[];
  kindCounts: Record<string, number>;
  notReadyCount: number;
}

/**
 * One cell from the database explorer. Masked is a value of its own, never a
 * string that could be read as data; a long text comes as its start and length.
 */
export type DbCell = null | number | string | { masked: true } | { preview: string; length: number } | { blob: number };

export interface DbColumn {
  name: string;
  type: string;
  masked: boolean;
}

export interface DbTable {
  name: string;
  rows: number;
  columns: DbColumn[];
}

export interface DbRow {
  rowid: number;
  cells: DbCell[];
}

export interface DbPage {
  table: string;
  columns: DbColumn[];
  total: number;
  page: number;
  pageSize: number;
  rows: DbRow[];
}

/** A playlist as the lists get it: its rounds counted, not sent. */
export type PlaylistSummary = Omit<Playlist, 'items'> & { itemCount: number };

/** A round as the launch screen gets it: only what its filter reads. */
export interface PlayableItem {
  id: number;
  category: string | null;
  payload: { difficulty?: number; alsoIn?: string[] };
  readiness: { ready: boolean };
}

/** A playlist about to be played: what a game would deal, as `PlayableItem`s. */
export type PlayablePlaylist = Omit<Playlist, 'items'> & { items: PlayableItem[] };

export interface MediaInputBody {
  kind: string;
  title: string;
  category?: string | null;
  date?: string | null;
  answers: AnswerField[];
  payload: unknown;
  timing?: KindTiming | null;
}

/** One cell of a generated memory panel: a picture and the answer for it. */
export interface PanelItem {
  label: string;
  aliases: string[];
  imageUrl: string;
  /** The article it came from, so a doubtful cell can be checked. */
  pageUrl: string;
  theme: string;
}

export interface PanelTheme {
  id: string;
  label: string;
  /** Themes sharing a group render under one heading. */
  group: string;
  /** True when the nationality picker applies. */
  byNationality: boolean;
}

export interface PanelNationality {
  id: string;
  label: string;
}

/** A window on the 0–100 obscurity scale: 0 household names, 100 deep cuts. */
export interface DifficultyRange {
  min: number;
  max: number;
}

export interface DifficultyPreset extends DifficultyRange {
  id: string;
  label: string;
}

/** One subject from the generalized Wikipedia lookup. */
export interface WikiSubject {
  title: string;
  label: string;
  imageUrl: string;
  description: string;
  pageUrl: string;
  monthlyViews: number;
}

export interface YoutubeMetadata {
  videoId: string;
  rawTitle: string;
  title: string;
  artist: string;
  channel: string;
  year: string;
  durationSeconds: number | null;
}

export interface StartedSession {
  code: string;
  hostToken: string;
  total: number;
  skipped: { title: string; missing: string[] }[];
}

export interface SessionSummary {
  code: string;
  phase: string;
  playlistName: string;
  players: number;
  total: number;
}

/** One player's line in a recorded game. */
export interface ResultPlayer {
  name: string;
  score: number;
  rank: number;
  correct: number;
  wrong: number;
  fastestMs: number | null;
  roundsWon: number;
  bestCombo: number;
}

/** A finished game as the history page reads it. */
export interface GameResult {
  id: number;
  code: string;
  playlistName: string;
  finishedAt: number;
  roundsTotal: number;
  players: ResultPlayer[];
  awards: FinalAward[];
}

/** A filed bug report, as the operator's screen reads it. */
export interface BugReport {
  id: number;
  login: string | null;
  area: string;
  message: string;
  page: string | null;
  userAgent: string | null;
  gameCode: string | null;
  status: string;
  createdAt: string | null;
}

/** Lifetime tallies for one nickname. */
export interface PlayerCareer {
  name: string;
  games: number;
  wins: number;
  totalPoints: number;
  bestScore: number;
  correct: number;
  wrong: number;
  awards: number;
  fastestEverMs: number | null;
  bestComboEver: number;
  /** Achievement keys, in prestige order. See app/badges.ts for the labels. */
  badges: string[];
  /** The badge worn as a title, usually the last of `badges`. */
  title: string | null;
}

/* --------------------------------------------------------------------- calls */

export const api = {
  /* auth */
  me: () => request<AuthUser | null>('/user', { allowAnonymous: true }),
  login: (username: string, password: string) =>
    request<AuthUser>('/user/login', { method: 'POST', body: { username, password } }),
  register: (username: string, password: string, email: string) =>
    request<AuthUser>('/user/register', { method: 'POST', body: { username, password, email } }),
  logout: () => request<{ message: string }>('/user/logout', { method: 'POST' }),
  changePassword: (current: string, next: string) =>
    request<{ message: string }>('/user/password', { method: 'POST', body: { current, next } }),
  /**
   * Asks for a reset link. Anonymous, because the whole point is being locked out.
   *
   * Answers the same way whether or not the address is known, so the screen has
   * nothing to branch on and should not try. `link` comes back only on a
   * deployment running with `PASSWORD_RESET_ECHO`, which exists because there is
   * no mailer yet; normally the link is in the server log and this is undefined.
   */
  forgotPassword: (email: string) =>
    request<{ message: string; link?: string }>('/user/forgot-password', {
      method: 'POST',
      body: { email }
    }),
  checkResetToken: (token: string) =>
    request<{ valid: boolean }>('/user/reset-password/check', {
      method: 'POST',
      body: { token }
    }),
  resetPassword: (token: string, password: string) =>
    request<{ message: string }>('/user/reset-password', {
      method: 'POST',
      body: { token, password }
    }),

  /* bug reports */
  /**
   * Files a bug report. Works signed in or not, because the commonest moment to
   * meet a bug is halfway through a game and the players in one have no account.
   * Nothing is mailed; the report waits in a table for whoever runs the box.
   */
  reportBug: (report: { area: string; message: string; page?: string; gameCode?: string }) =>
    request<{ id: number; message: string }>('/bugs', { method: 'POST', body: report }),
  listBugs: (status?: 'new' | 'seen' | 'closed') => request<BugReport[]>(`/bugs${status ? `?status=${status}` : ''}`),
  setBugStatus: (id: number, status: 'new' | 'seen' | 'closed') =>
    request<{ message: string }>(`/bugs/${id}`, { method: 'PATCH', body: { status } }),
  deleteBug: (id: number) => request<void>(`/bugs/${id}`, { method: 'DELETE' }),

  /* media */
  kinds: () => request<KindDescriptor[]>('/media/kinds'),
  listMedia: (
    query: {
      kind?: string;
      category?: string;
      search?: string;
      /** The rows the endless blind test generated: kept, set aside, or alone. */
      generated?: GeneratedFilter;
    } = {}
  ) => {
    const params = new URLSearchParams();
    if (query.kind) params.set('kind', query.kind);
    if (query.category) params.set('category', query.category);
    if (query.search) params.set('search', query.search);
    if (query.generated) params.set('generated', query.generated);
    const suffix = params.toString();
    return request<MediaItem[]>(`/media${suffix ? `?${suffix}` : ''}`);
  },
  categories: () => request<string[]>('/media/categories'),
  getMedia: (id: number) => request<MediaItem>(`/media/${id}`),
  createMedia: (body: MediaInputBody) => request<MediaItem>('/media', { method: 'POST', body }),
  updateMedia: (id: number, body: MediaInputBody) => request<MediaItem>(`/media/${id}`, { method: 'PATCH', body }),
  duplicateMedia: (id: number) => request<MediaItem>(`/media/${id}/duplicate`, { method: 'POST' }),
  deleteMedia: (id: number) => request<void>(`/media/${id}`, { method: 'DELETE' }),
  mediaUsage: (id: number) => request<{ playlists: number }>(`/media/${id}/usage`),

  /* wikipedia */
  panelThemes: () =>
    request<{
      themes: PanelTheme[];
      nationalities: PanelNationality[];
      difficultyPresets: DifficultyPreset[];
      defaultRange: DifficultyRange;
    }>('/media/panel/themes'),
  buildPanel: (themes: string[], count: number, range: DifficultyRange, nationalities: string[]) => {
    const params = new URLSearchParams({
      themes: themes.join(','),
      count: String(count),
      dmin: String(range.min),
      dmax: String(range.max)
    });
    if (nationalities.length > 0) params.set('nats', nationalities.join(','));
    return request<{ items: PanelItem[] }>(`/media/panel?${params.toString()}`);
  },
  wikiSearch: (query: string) =>
    request<{ results: WikiSubject[] }>(`/media/wiki/search?q=${encodeURIComponent(query)}`),

  youtubeLookup: (ref: string) => request<YoutubeMetadata>('/media/youtube/lookup', { method: 'POST', body: { ref } }),
  youtubeImport: (playlistRef: string, category?: string) =>
    request<{ imported: number; notReady: number; items: MediaItem[] }>('/media/youtube/import', {
      method: 'POST',
      body: { playlistRef, category }
    }),

  /* the database explorer, super-admin only */
  dbTables: () => request<{ tables: DbTable[] }>('/admin/db/tables'),
  dbPage: (table: string, options: { page: number; sort?: string; direction: 'asc' | 'desc' }) => {
    const query = new URLSearchParams({ page: String(options.page), direction: options.direction });
    if (options.sort) query.set('sort', options.sort);
    return request<DbPage>(`/admin/db/tables/${encodeURIComponent(table)}?${query.toString()}`);
  },
  dbRow: (table: string, rowid: number) =>
    request<{ table: string; columns: DbColumn[]; row: DbRow }>(
      `/admin/db/tables/${encodeURIComponent(table)}/rows/${rowid}`
    ),

  /* playlists */
  listPlaylists: () => request<PlaylistSummary[]>('/playlists'),
  getPlaylist: (id: number) => request<Playlist>(`/playlists/${id}`),
  /** Leaves out what a game would not deal: possible duplicates awaiting review. */
  getPlaylistForPlay: (id: number) => request<PlayablePlaylist>(`/playlists/${id}?forPlay=1`),
  createPlaylist: (body: { name: string; public?: boolean; mediaIds?: number[] }) =>
    request<Playlist>('/playlists', { method: 'POST', body }),
  updatePlaylist: (
    id: number,
    /** `baseMediaIds`: the contents the editor loaded, so rows added since are kept. */
    body: { name?: string; public?: boolean; mediaIds?: number[]; baseMediaIds?: number[] }
  ) => request<Playlist>(`/playlists/${id}`, { method: 'PATCH', body }),
  /** `dropped` counts items the copy could not carry over, see the route. */
  duplicatePlaylist: (id: number) =>
    request<Playlist & { dropped: number }>(`/playlists/${id}/duplicate`, { method: 'POST' }),
  deletePlaylist: (id: number) => request<void>(`/playlists/${id}`, { method: 'DELETE' }),

  /* play */
  /**
   * `selection` is what the launch screen kept: the genres with their difficulty
   * windows, and a length. Absent plays the whole playlist.
   */
  startSession: (
    playlistId: number,
    config?: Partial<SessionConfig>,
    selection: { genres?: GenreWindow[]; maxRounds?: number } = {}
  ) =>
    request<StartedSession>('/play/sessions', {
      method: 'POST',
      body: { playlistId, config, genres: selection.genres, maxRounds: selection.maxRounds }
    }),
  /**
   * Plays one library item on its own, so its author can hear what players will.
   *
   * Same shape as `startSession` because it is the same thing: a real game with a
   * one-item order. It owns no playlist, and the server keeps it out of the
   * history — see `rehearsal` on the session state.
   */
  rehearseMedia: (mediaId: number, config?: Partial<SessionConfig>) =>
    request<StartedSession>('/play/rehearsals', { method: 'POST', body: { mediaId, config } }),
  sessionSummary: (code: string) => request<SessionSummary>(`/play/sessions/${code}`, { allowAnonymous: true }),
  endSession: (code: string) => request<void>(`/play/sessions/${code}`, { method: 'DELETE' }),
  mySessions: () =>
    request<
      {
        code: string;
        hostToken: string;
        phase: string;
        playlistName: string;
        /** Seats taken, and how many of them still have a socket. */
        players: number;
        connected: number;
      }[]
    >('/play/mine'),

  /* history */
  results: (limit = 30) => request<GameResult[]>(`/play/results?limit=${limit}`),
  careers: () => request<PlayerCareer[]>('/play/careers'),

  /* CoronaZ */
  czCreate: (config: unknown, seed?: number, gmLoadout?: string[]) =>
    request<{ code: string; hostToken: string; gmToken?: string }>('/zombie/sessions', {
      method: 'POST',
      body: { config, seed, gmLoadout }
    }),
  czSummary: (code: string) =>
    request<{ code: string; phase: string; scenario: string; mode: string; players: number }>(
      `/zombie/sessions/${code}`,
      { allowAnonymous: true }
    ),
  czEnd: (code: string) => request<void>(`/zombie/sessions/${code}`, { method: 'DELETE' }),
  czMine: () =>
    request<{ code: string; hostToken: string; gmToken?: string; phase: string; scenario: string }[]>('/zombie/mine'),
  czCareers: () => request<CzCareer[]>('/zombie/careers'),
  czMe: () => request<CzCareer>('/zombie/me'),
  czUnlockGm: (classId: string) => request<CzCareer>('/zombie/unlock', { method: 'POST', body: { classId } }),

  /* the board, and the shop */

  /**
   * Open lobbies across every game. Anonymous, like the join screen it feeds:
   * players have no accounts and a board you must sign in to read is a board
   * nobody arrives at.
   */
  lobbies: (game?: LobbyGame) =>
    request<LobbyCard[]>(`/lobbies${game ? `?game=${game}` : ''}`, { allowAnonymous: true }),

  shop: (game: LobbyGame) =>
    request<{ items: ShopItem[]; currency: Currency }>(`/shop/${game}`, { allowAnonymous: true }),
  locker: (game: LobbyGame) => request<LockerView>(`/locker/${game}`),
  buyItem: (game: LobbyGame, itemId: string) =>
    request<LockerView>(`/locker/${game}/buy`, { method: 'POST', body: { itemId } }),
  wearItem: (game: LobbyGame, slot: string, itemId: string | null) =>
    request<LockerView>(`/locker/${game}/wear`, { method: 'POST', body: { slot, itemId } }),

  /* Mafia */
  mafiaCreate: (config?: {
    maxPlayers?: number;
    dayMs?: number;
    nightMs?: number;
    /** What a corpse gives away; see MafiaConfig.revealOnDeath. */
    revealOnDeath?: 'role' | 'faction' | 'none';
    setup?:
      { mode: 'auto' } | { mode: 'chaos' } | { mode: 'preset'; presetId: string } | { mode: 'custom'; slots: string[] };
    /** Lists the table on the public board. Private by default. */
    public?: boolean;
    /** What the board calls this table; empty means the role list names it. */
    name?: string;
    /** The word at the door; empty means there is no door. */
    password?: string;
  }) => request<{ code: string; hostToken: string }>('/mafia/sessions', { method: 'POST', body: { config } }),
  mafiaSetups: () => request<{ id: string; name: string; description: string; slots: string[] }[]>('/mafia/setups'),
  mafiaTemplates: () => request<{ name: string; slots: string[] }[]>('/mafia/templates'),
  mafiaSaveTemplate: (name: string, slots: string[]) =>
    request<void>('/mafia/templates', { method: 'PUT', body: { name, slots } }),
  mafiaDeleteTemplate: (name: string) =>
    request<void>(`/mafia/templates/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  mafiaSummary: (code: string) =>
    request<{ code: string; phase: string; players: number; maxPlayers: number }>(`/mafia/sessions/${code}`, {
      allowAnonymous: true
    }),
  mafiaEnd: (code: string) => request<void>(`/mafia/sessions/${code}`, { method: 'DELETE' }),
  mafiaMine: () =>
    request<{ code: string; hostToken: string; phase: MafiaState['phase']; players: number }[]>('/mafia/mine'),
  /* Blind test infini */
  blindtestCatalog: () => request<BlindtestCatalog>('/blindtest/catalog', { allowAnonymous: true }),
  blindtestCount: (settings: BlindtestSettings) =>
    request<{
      region: string;
      total: number;
      /** Genres whose pool is still being fetched; poll again while above zero. */
      pending: number;
      /** null while that genre's pool has not arrived yet. */
      perGenre: { genreId: string; available: number | null }[];
    }>('/blindtest/count', {
      method: 'POST',
      body: settings
    }),
  blindtestCreate: (
    settings: BlindtestSettings & {
      maxRounds: number | null;
      /** 0 searches every round, 1 replays only the shared catalogue. */
      replayShare?: number;
      config?: Partial<SessionConfig>;
    }
  ) =>
    request<{ code: string; hostToken: string; total: number; infinite: boolean }>('/blindtest/sessions', {
      method: 'POST',
      body: settings
    }),
  blindtestStop: (code: string) =>
    request<{ stoppingAfter: number }>(`/blindtest/sessions/${code}/stop`, { method: 'POST' }),
  /**
   * Possible duplicates in the shared generated catalogue, for an admin's
   * cleanup. Each group is entries that look like the same recording, with
   * the strongest reason found between them.
   */
  blindtestDuplicates: () =>
    request<{
      groups: { reason: DuplicateReason; mediaIds: number[] }[];
      /** The direct comparisons behind the groups: what each entry actually collides with. */
      pairs: { a: number; b: number; reason: DuplicateReason }[];
      /** Left out of every game until their flags are settled: all but the most viewed of each pair. */
      hidden: number[];
      /** The copies exact pairs alone leave out, which `blindtestDeleteRedundant` deletes. */
      redundant: number[];
    }>('/blindtest/library/duplicates'),
  /** Deletes the copies an exact duplicate leaves out of games, these ones only. Returns the ids deleted. */
  blindtestDeleteRedundant: (mediaIds: number[]) =>
    request<{ deleted: number[] }>('/blindtest/library/duplicates/delete-redundant', {
      method: 'POST',
      body: { mediaIds }
    }),
  /** Catalogue rounds at either end of the scale that nothing backs. Admin only. */
  blindtestExtremeFlags: () =>
    request<{ flags: { mediaId: number; difficulty: number; reason: ExtremeDoubt }[] }>('/blindtest/library/extremes'),
  /** Settles every flag raised against one entry: "these are not duplicates". */
  blindtestDismissDuplicate: (mediaId: number) =>
    request<{ dismissed: number }>('/blindtest/library/duplicates/dismiss', {
      method: 'POST',
      body: { mediaId }
    }),
  /**
   * Catalogue entries that look filed under the wrong genre, and the ones still
   * carrying the old `field.work` prompt. Admin only.
   */
  blindtestGenreFlags: () => request<BlindtestGenreCheck>('/blindtest/library/genre-flags'),
  /** "This genre is right", for as long as the entry keeps it. */
  blindtestDismissGenre: (mediaId: number) =>
    request<{ dismissed: boolean }>('/blindtest/library/genre-flags/dismiss', {
      method: 'POST',
      body: { mediaId }
    }),
  /**
   * Files an entry under a genre; sending its current one fixes an old prompt.
   * `allByArtist` moves every song by its artist too, and files their later
   * songs there. `moved` is every entry rewritten, this one included.
   */
  /** Files an entry under `genreId`; `alsoIn` replaces the other genres it plays in, absent keeps them. */
  blindtestSetGenre: (mediaId: number, genreId: string, allByArtist = false, alsoIn?: string[]) =>
    request<{ item: MediaItem; moved: MediaItem[] }>('/blindtest/library/genre', {
      method: 'POST',
      body: { mediaId, genreId, allByArtist, ...(alsoIn ? { alsoIn } : {}) }
    }),
  /**
   * A catalogue round's difficulty, set by hand from the catalogue's table, so
   * no rescoring moves it again. Returns the round as saved. Admin only.
   */
  blindtestSetDifficulty: (mediaId: number, difficulty: number) =>
    request<{ item: MediaItem }>('/blindtest/library/difficulty', {
      method: 'POST',
      body: { mediaId, difficulty }
    }),
  /** Rewrites every old `field.work` prompt whose genre is known. */
  blindtestFixLabels: () => request<{ fixed: number }>('/blindtest/library/fix-labels', { method: 'POST' }),
  /**
   * Accepts or refuses the replacement video proposed for a catalogue round in
   * doubt. Accepting puts it in and places the clip again; refusing never
   * offers it again. Returns the round as saved.
   */
  blindtestAnswerVideoProposal: (mediaId: number, answer: 'accept' | 'reject') =>
    request<{ item: MediaItem }>(`/blindtest/library/video-proposal/${answer}`, {
      method: 'POST',
      body: { mediaId }
    }),
  /** The asks for more of an artist or a work, and the genres one can be made in. Admin only. */
  blindtestRequests: () => request<{ requests: BlindtestRequest[]; genres: string[] }>('/blindtest/requests'),
  /** Asks the next fill for an artist's top tracks (`count` of them) or a work. */
  blindtestRequest: (genreId: string, name: string, count?: number, artistId?: number) =>
    request<{ request: BlindtestRequest }>('/blindtest/requests', {
      method: 'POST',
      body: { genreId, name, ...(count ? { count } : {}), ...(artistId ? { artistId } : {}) }
    }),
  /**
   * Asks for songs by artist and title, without Deezer: each into its artist's
   * genre, or `genreId`. Songs already in the catalogue or asked for come back
   * in `skipped`.
   */
  blindtestRequestSongs: (songs: { artist: string; title: string }[], genreId?: string) =>
    request<{ requests: BlindtestRequest[]; skipped: { song: { artist: string; title: string }; reason: BlindtestSkippedReason }[] }>(
      '/blindtest/requests/songs',
      { method: 'POST', body: { songs, ...(genreId ? { genreId } : {}) } }
    ),
  /** Deezer's artists for a name, to pick from before asking. */
  blindtestArtistCandidates: (name: string) =>
    request<{ artists: BlindtestArtistCandidate[] }>(`/blindtest/requests/artists?name=${encodeURIComponent(name)}`),
  /** What the catalogue is surprisingly thin on. Admin only. */
  blindtestGaps: () => request<BlindtestGaps>('/blindtest/gaps'),
  /** The fill under way or the last one, with how far it has to go. Admin only. */
  blindtestPrefill: () => request<BlindtestPrefillStatus>('/blindtest/prefill'),
  /** Starts a fill now: `0` searches for the free lookups only, a number for at most that many. */
  blindtestRunPrefill: (searches: number) =>
    request<unknown>(`/blindtest/prefill?searches=${searches}`, { method: 'POST' }),
  blindtestCancelRequest: (id: number) =>
    request<{ cancelled: boolean }>(`/blindtest/requests/${id}`, { method: 'DELETE' }),
  mafiaMe: () => request<MafiaCareer>('/mafia/me'),

  /* -------------------------------------------- friends, groups, activities */
  social: () => request<SocialSummary>('/social'),
  friends: () => request<FriendLists>('/friends'),
  searchPeople: (query: string) =>
    request<(Person & { link: FriendLink })[]>(`/friends/search?q=${encodeURIComponent(query)}`),
  askFriend: (login: string) =>
    request<{ friend: Person; link: 'friend' | 'outgoing' }>('/friends', { method: 'POST', body: { login } }),
  acceptFriend: (id: number) => request<void>(`/friends/${id}/accept`, { method: 'POST' }),
  dropFriend: (id: number) => request<void>(`/friends/${id}`, { method: 'DELETE' }),
  groups: () => request<GroupSummary[]>('/groups'),
  createGroup: (body: { name: string; description: string }) =>
    request<{ id: number }>('/groups', { method: 'POST', body }),
  group: (id: number) => request<GroupDetail>(`/groups/${id}`),
  updateGroup: (id: number, body: { name?: string; description?: string }) =>
    request<void>(`/groups/${id}`, { method: 'PATCH', body }),
  deleteGroup: (id: number) => request<void>(`/groups/${id}`, { method: 'DELETE' }),
  addGroupMember: (id: number, userId: number) =>
    request<Person>(`/groups/${id}/members`, { method: 'POST', body: { userId } }),
  removeGroupMember: (id: number, userId: number) =>
    request<void>(`/groups/${id}/members/${userId}`, { method: 'DELETE' }),
  agenda: () => request<Activity[]>('/activities'),
  activity: (id: number) => request<Activity>(`/activities/${id}`),
  createActivity: (groupId: number, body: ActivityInput) =>
    request<Activity>(`/groups/${groupId}/activities`, { method: 'POST', body }),
  updateActivity: (id: number, body: ActivityInput) =>
    request<Activity>(`/activities/${id}`, { method: 'PUT', body }),
  deleteActivity: (id: number) => request<void>(`/activities/${id}`, { method: 'DELETE' }),
  answerActivity: (id: number, answer: ActivityAnswer | null) =>
    request<Activity>(`/activities/${id}/answer`, { method: 'PUT', body: { answer } }),
  /** Who may start groups. Super-admin only. */
  groupsAccess: () => request<Person[]>('/groups-access'),
  setGroupsAccess: (login: string, granted: boolean) =>
    request<Person>('/groups-access', { method: 'PUT', body: { login, granted } })
};

/** Why a song asked for by title was not stored. See `SkippedSongReason` on the server. */
export type BlindtestSkippedReason = 'invalid' | 'duplicate' | 'in-catalogue' | 'already-asked' | 'no-genre';

/** An admin's ask for more of an artist or a work. See `BlindtestRequests` on the server. */
export interface BlindtestRequest {
  id: number;
  genreId: string;
  name: string;
  /** The name the source answered with: what was actually asked for. */
  foundAs: string | null;
  createdAt: string | null;
  seeds: number;
  filed: number;
  missed: number;
  waiting: number;
  /** Of the waiting, the ones only a YouTube search can file: a fill without searches leaves them. */
  needSearch: number;
}

/** One of Deezer's artists for a name, to pick the one a request means. */
export interface BlindtestArtistCandidate {
  id: number;
  name: string;
  fans: number;
  picture: string | null;
}

/** Famous artists the catalogue has few songs of, and famous works it has none of. */
export interface BlindtestGaps {
  artists: { artist: string; genreId: string; rounds: number; seeds: number; charts: number }[];
  works: { work: string; genreId: string; fame: number; searched: boolean }[];
}

/** A catalogue fill, running or the last one. */
export interface BlindtestPrefillStatus {
  running: boolean;
  report: {
    startedAt: string;
    finishedAt: string | null;
    searches: number;
    lookups: number;
    saved: number;
    byGenre: Record<string, number>;
    stopped: string;
    maxSearches: number | null;
    searching: boolean;
    phase: 'loading' | 'filling' | null;
    genre: string | null;
  } | null;
  progress: { knownVideosLeft: number; searchesLeft: number | null; expectedEnd: string | null } | null;
  searches: { day: string; used: number; budget: number };
}

/** One selectable genre. `facet` marks an era filter over another genre's pool. */
export interface BlindtestGenre {
  id: string;
  label: string;
  section: string;
  answerShape: 'artist-title' | 'work';
  facet: boolean;
}

export type DuplicateReason = 'same-video' | 'same-track' | 'similar';

/**
 * Why a difficulty is in doubt: an easy end the song has not earned, a hard
 * end millions of views contradict, either scored before any figure was kept,
 * or an answer no catalogue found at all. See `extremeDoubt` on the server.
 */
export type ExtremeDoubt = 'easy-unconfirmed' | 'hard-contradicted' | 'unscored' | 'not-found' | 'deep-cut';

/** Why an entry's genre is in question. See `blindtest-genres` on the server. */
export type GenreFlagReason =
  'unknown-genre' | 'wrong-shape' | 'label-disagrees' | 'seed-elsewhere' | 'artist-elsewhere';

export interface BlindtestGenreCheck {
  flags: { mediaId: number; reason: GenreFlagReason; suggestions: string[] }[];
  /** Entries still asking for "a film, series or game" whatever their genre. */
  legacyLabels: number[];
}

export interface BlindtestCatalog {
  /** False when the server has no YouTube key, which no retry will fix. */
  available: boolean;
  region: string;
  sections: { id: string; label: string }[];
  genres: BlindtestGenre[];
}

export interface BlindtestSettings {
  genreIds: string[];
  difficultyMin: number;
  difficultyMax: number;
  region: string;
}

/** One nickname's Mafia wallet: the points the store will spend. */
export interface MafiaCareer {
  points: number;
  games: number;
  wins: number;
  soloWins: number;
  kills: number;
  survived: number;
  unlocked: string[];
}

/** One nickname's CoronaZ roguelite ledger. */
export interface CzCareer {
  name: string;
  stats: {
    raids: number;
    wins: number;
    deaths: number;
    escapes: number;
    kills: number;
    bossKills: number;
    searches: number;
    fastestWinTurns: Record<string, number>;
    gmRaids: number;
    gmWins: number;
    gmSpawns: number;
    rations: number;
    unlockedHeroes: string[];
    unlockedGm: string[];
  };
  trophies: string[];
  heroPerks: string[];
  gmPerks: string[];
}

/* ------------------------------------------------ friends, groups, activities */

/** Mirrors `groups-service` on the server. */
export interface Person {
  id: number;
  login: string;
}

export type FriendLink = 'none' | 'friend' | 'incoming' | 'outgoing';

/** What the bar needs to know: whether to show the way in, and what waits behind it. */
export interface SocialSummary {
  canStart: boolean;
  superAdmin: boolean;
  groups: number;
  incoming: number;
  unanswered: number;
}

export interface FriendLists {
  friends: Person[];
  incoming: Person[];
  outgoing: Person[];
}

export interface GroupSummary {
  id: number;
  name: string;
  description: string;
  owner: Person;
  isOwner: boolean;
  members: number;
  upcoming: number;
  next: { id: number; title: string; startsAt: string } | null;
}

export interface GroupDetail {
  id: number;
  name: string;
  description: string;
  owner: Person;
  isOwner: boolean;
  members: Person[];
  upcoming: Activity[];
  past: Activity[];
}

export type ActivityAnswer = 'yes' | 'maybe' | 'no';

export type Illustration = { kind: 'youtube'; id: string } | { kind: 'image'; url: string };

export interface Activity {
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
  counts: Record<ActivityAnswer, number>;
  mine: ActivityAnswer | null;
  canEdit: boolean;
  answers?: Record<ActivityAnswer, Person[]>;
}

export interface ActivityInput {
  title: string;
  description: string;
  place: string;
  startsAt: string;
  endsAt: string;
  mediaUrl: string;
  maxPlaces: number | null;
}
