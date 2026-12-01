import { z } from 'zod';

import { defineKind } from '../kind-definition.js';

/**
 * What an automatic difficulty was worked out from.
 *
 * Kept on the item so the number can be worked out again, by a later version
 * of the scoring or for a genre whose calibration moved, without asking every
 * outside service a second time. Every figure is the raw one, on the source's
 * own scale, and nullable: null is "not known", which the scoring treats very
 * differently from a zero ("looked, and there is nothing").
 */
export const blindtestFameSchema = z.object({
  /** YouTube views of this upload, and what kind of upload it is. */
  views: z.number().nullish(),
  upload: z.enum(['topic', 'audio', 'video']).nullish(),
  /** Deezer's own popularity figure for the track, 0 to a million. */
  deezerRank: z.number().nullish(),
  /** Fans of the artist on Deezer. */
  deezerFans: z.number().nullish(),
  /** Listeners of the track on Last.fm. */
  lastfmListeners: z.number().nullish(),
  /** How many Wikipedia languages have an article on the artist or the work. */
  wikiLanguages: z.number().nullish(),
  /** Views of the French and English articles over the last sixty days. */
  frPageviews: z.number().nullish(),
  enPageviews: z.number().nullish(),
  /** AniList users with the anime on their list. */
  anilistMembers: z.number().nullish(),
  /** Votes on TMDB, for a film or a series. */
  tmdbVotes: z.number().nullish(),
  /** 0 to 1 within the genre's seed harvest, 1 the most famous. */
  seedFame: z.number().nullish(),
  /** The language model's own difficulty, and whether it knew the answer at all. */
  model: z.number().nullish(),
  recognised: z.boolean().nullish(),
  /** The year the song first came out (not its remaster or compilation). */
  year: z.number().nullish(),
  /** Best chart position reached in France, the UK or the US, 1 the top. */
  chartPeak: z.number().nullish(),
  /** Most weeks spent on one of those charts. */
  chartWeeks: z.number().nullish(),
  /** Highest certification in those countries, as a multiple of gold (platinum 2, diamond 10). */
  certLevel: z.number().nullish(),
  /** How many Wikipedias have an article on the song itself, not its artist. */
  songWikiLanguages: z.number().nullish(),
  /** Whether the outside catalogues were asked, so a missing figure means "nothing there". */
  looked: z.boolean().optional(),
  /** The catalogues' ids for what was found, so a later lookup need not search again. */
  ids: z.record(z.string(), z.string()).optional()
});

export type BlindtestFame = z.infer<typeof blindtestFameSchema>;

/** How many refused replacement videos a round remembers. See `videoRejected`. */
export const VIDEO_REJECTED_MAX = 20;

/** A replacement video proposed for a round whose video is in doubt. See `videoProposal`. */
export const blindtestVideoProposalSchema = z.object({
  code: z.string().regex(/^[A-Za-z0-9_-]{11}$/),
  title: z.string().max(300),
  channel: z.string().max(200),
  /** The video it replaces: the proposal holds only while that one is still the round's. */
  for: z.string(),
  /** When it was found, as an ISO timestamp. */
  foundAt: z.string(),
  /** Why it was picked, in a few words, for the admin deciding. */
  reason: z.string().max(300).optional(),
  /** Its length, so accepting it can place the clip again without asking YouTube. */
  durationSeconds: z.number().int().min(0).max(86_400).optional()
});

export type BlindtestVideoProposal = z.infer<typeof blindtestVideoProposalSchema>;

/**
 * The original game: a clip plays, players name it.
 *
 * YouTube hosts the media, so nothing here is stored except the id and the two
 * windows: the guess window is the excerpt players hear, the reveal window is
 * what plays once the answer is shown (usually the chorus).
 */
export const blindtestPayloadSchema = z
  .object({
    /**
     * YouTube video id, 11 characters. Empty is allowed so a draft can be saved;
     * `missingForPlay` is what stops an empty one reaching a game.
     */
    code: z.string().regex(/^([A-Za-z0-9_-]{11})?$/, "Ce n'est pas un identifiant YouTube valide"),
    startGuess: z.number().int().min(0).max(86_400),
    endGuess: z.number().int().min(0).max(86_400),
    startReveal: z.number().int().min(0).max(86_400),
    endReveal: z.number().int().min(0).max(86_400),
    /**
     * Playback volume for this clip, as a percentage.
     *
     * The embed API offers no loudness normalisation — there is no figure to read
     * and nothing to feed a compressor, because the audio lives inside a
     * cross-origin iframe the page cannot touch. So the levelling is authored:
     * a clip mastered ten decibels hotter than the rest of the playlist gets
     * turned down once, here, beside the clip it belongs to, instead of the room
     * reaching for the television remote every third round.
     *
     * Defaulted rather than required, so every row saved before this existed
     * parses and plays at full volume.
     */
    volume: z.number().int().min(10).max(100).default(100),
    /**
     * How hard this clip is to name, 0 to 100.
     *
     * Written by the draw, which reads it off the pool the entry came from, and
     * editable afterwards by anybody who may edit the item — the pool's number is
     * a rank among search results and is wrong often enough to be worth a second
     * opinion from the room that just heard it.
     *
     * Optional rather than defaulted, because the two states are genuinely
     * different: 50 means somebody judged this middling, absent means nobody has
     * judged it at all, and a default would quietly turn every row saved before
     * this existed into the former.
     */
    /*
     * Nullish rather than merely optional: the editor's number box writes null
     * when it is cleared, and clearing it is the one way to say "withdraw the
     * judgement". Every reader tests for a number, so the two empties behave
     * alike.
     */
    difficulty: z.number().int().min(0).max(100).nullish(),
    /**
     * Who set the difficulty and who set the clip window: the automatic scoring,
     * or a person.
     *
     * A person's number is never overwritten by a later rescoring. Absent on
     * rows saved before this existed, which a rescoring treats as automatic.
     */
    difficultyBy: z.enum(['auto', 'human']).optional(),
    timingBy: z.enum(['auto', 'human']).optional(),
    /** The evidence an automatic difficulty came from. See `blindtestFameSchema`. */
    fame: blindtestFameSchema.optional(),
    /**
     * Which part of the song the clip was cut from when it was drawn: its
     * intro, a verse or its chorus. A note for the librarian, used to sit at the
     * end of the title. Absent on a round made by hand.
     */
    angle: z.enum(['intro', 'verse', 'chorus']).optional(),
    /**
     * The genres this round plays in besides its own `category`, which still
     * decides its difficulty scale and its answer prompt. See `genreKeysOf`.
     */
    alsoIn: z.array(z.string().min(1).max(80)).max(20).optional(),
    /**
     * Set when an admin chose `alsoIn` by hand. Without it the eras in it are
     * kept in step with the round's year and genre automatically.
     */
    alsoInBy: z.enum(['human']).optional(),
    /**
     * The video is not what the round says it is, and must be replaced: a cover
     * of a film's score, or a song that only shares the work's name.
     *
     * Holds the video id it was raised against, so it lapses by itself when an
     * admin puts another video in: a doubt about a video no longer there is
     * nothing. While it holds, the round is not played. See `videoInDoubt`.
     */
    videoDoubt: z
      .object({
        reason: z.enum(['cover', 'not-from-work']),
        code: z.string(),
        note: z.string().max(300).optional()
      })
      .optional(),
    /**
     * A video found to replace one in doubt, waiting for an admin to accept or
     * refuse it. Written by the replacement search, never by the editor.
     *
     * `for` is the video it would replace, so it lapses the way the doubt does:
     * a proposal for a video no longer there proposes nothing. See
     * `videoProposalOf`.
     */
    videoProposal: blindtestVideoProposalSchema.optional(),
    /**
     * Videos an admin refused as replacements, newest last, so the search never
     * offers them again. Bounded: the oldest fall off past `VIDEO_REJECTED_MAX`.
     */
    videoRejected: z.array(z.string().max(20)).max(VIDEO_REJECTED_MAX).optional(),
    /**
     * When the replacement search last looked for this video's replacement and
     * found nothing, so it is not searched again every night. Lapses with the
     * video, like the doubt.
     */
    videoSearched: z.object({ for: z.string(), at: z.string() }).optional()
  })
  .refine((payload) => payload.endGuess > payload.startGuess, {
    message: 'La fin du extrait doit être après le début',
    path: ['endGuess']
  })
  .refine((payload) => payload.endReveal > payload.startReveal, {
    message: 'La fin de la révélation doit être après le début',
    path: ['endReveal']
  });

export type BlindtestPayload = z.infer<typeof blindtestPayloadSchema>;

/** Whether a round's current video is the one flagged as wrong. See `videoDoubt`. */
export function videoInDoubt(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object') return false;
  const { code, videoDoubt } = payload as { code?: unknown; videoDoubt?: { code?: unknown } };
  return typeof code === 'string' && code !== '' && videoDoubt?.code === code;
}

/**
 * The replacement waiting for a round's video, or null.
 *
 * Only while it still replaces the video the round has: once the code moved
 * (an admin put another video in, or accepted this one) it is stale.
 */
export function videoProposalOf(payload: unknown): BlindtestVideoProposal | null {
  if (!payload || typeof payload !== 'object') return null;
  const { code, videoProposal } = payload as { code?: unknown; videoProposal?: unknown };
  if (typeof code !== 'string' || code === '') return null;
  const parsed = blindtestVideoProposalSchema.safeParse(videoProposal);
  if (!parsed.success || parsed.data.for !== code || parsed.data.code === code) return null;
  return parsed.data;
}

const CLIP_KEYS = ['startGuess', 'endGuess', 'startReveal', 'endReveal'] as const;

/** Whether a save moved the difficulty, and whether it moved the clip window. */
export function changedByHand(previous: unknown, next: unknown): { difficulty: boolean; timing: boolean } {
  const before = (previous && typeof previous === 'object' ? previous : {}) as Record<string, unknown>;
  const after = (next && typeof next === 'object' ? next : {}) as Record<string, unknown>;
  return {
    difficulty: (after.difficulty ?? null) !== (before.difficulty ?? null),
    timing: CLIP_KEYS.some((key) => after[key] !== before[key])
  };
}

/**
 * A payload a person saved, with what they changed marked as theirs.
 *
 * The draw and the rescoring write the difficulty and the clip window as
 * automatic, and a rescoring never overwrites a person's. So a save that moves
 * either marks it `human`, and one that leaves it alone keeps whatever it was.
 * The evidence the difficulty was scored from is kept too, since an editor
 * that does not show it would otherwise drop it on every save.
 */
export function withHandEdits(previous: unknown, next: BlindtestPayload): BlindtestPayload {
  const before = (previous && typeof previous === 'object' ? previous : {}) as Partial<BlindtestPayload>;
  const merged: BlindtestPayload = { ...next };
  if (merged.fame === undefined && before.fame !== undefined) merged.fame = before.fame;
  // An editor that does not show the doubt must not clear it by saving: only another video does.
  if (merged.videoDoubt === undefined && before.videoDoubt !== undefined) merged.videoDoubt = before.videoDoubt;
  if (merged.videoDoubt && merged.videoDoubt.code !== merged.code) delete merged.videoDoubt;
  // The replacement search's state, likewise: the proposal lapses with the video it replaces,
  // and the refused videos are kept whatever the video is, so none is offered twice.
  if (merged.videoProposal === undefined && before.videoProposal !== undefined)
    merged.videoProposal = before.videoProposal;
  if (merged.videoProposal && !videoProposalOf(merged)) delete merged.videoProposal;
  if (merged.videoRejected === undefined && before.videoRejected !== undefined)
    merged.videoRejected = before.videoRejected;
  if (merged.videoSearched === undefined && before.videoSearched !== undefined)
    merged.videoSearched = before.videoSearched;
  if (merged.videoSearched && merged.videoSearched.for !== merged.code) delete merged.videoSearched;

  const changed = changedByHand(previous, next);
  const difficultyBy = changed.difficulty ? 'human' : (next.difficultyBy ?? before.difficultyBy);
  const timingBy = changed.timing ? 'human' : (next.timingBy ?? before.timingBy);
  if (difficultyBy) merged.difficultyBy = difficultyBy;
  if (timingBy) merged.timingBy = timingBy;
  return merged;
}

/** The shortest round the timing schema allows, so a derived one cannot fall below it. */
const MIN_ANSWER_MS = 3_000;

/**
 * The most a room hears of the guess window, in seconds: its last fifteen.
 *
 * The window is cut from the front and keeps its end. Drawn windows are placed
 * to finish where the chorus starts, so the seconds that go are the ones
 * furthest from it, and what is left is the build-up into the part people
 * know. A round of twenty seconds was mostly a room waiting for the hook.
 */
export const BLINDTEST_GUESS_SECONDS = 15;

/**
 * The most a room hears of the reveal window, in seconds: its first five.
 *
 * Cut from the back, so the reveal still lands on the moment it was placed
 * on. It is long enough to hear that the answer was right and short enough
 * that the next song comes before anybody reaches for their phone.
 */
export const BLINDTEST_REVEAL_SECONDS = 5;

export interface ClipWindows {
  startGuess: number;
  endGuess: number;
  startReveal: number;
  endReveal: number;
}

/**
 * The windows a room actually hears, cut down from the authored ones.
 *
 * Applied where the clip is played and where the round is timed, never to
 * what is stored: the author's window stays what they set, so the editor and
 * the host's correction form keep showing and saving it whole, and changing
 * either limit here changes every round without rewriting a row.
 */
export function playedWindows(windows: ClipWindows): ClipWindows {
  return {
    startGuess: Math.max(windows.startGuess, windows.endGuess - BLINDTEST_GUESS_SECONDS),
    endGuess: windows.endGuess,
    startReveal: windows.startReveal,
    endReveal: Math.min(windows.endReveal, windows.startReveal + BLINDTEST_REVEAL_SECONDS)
  };
}

/** What a room hears, stretched to the round's clock. `endReveal` null: on to the end of the video. */
export interface HeardWindows {
  startGuess: number;
  endGuess: number;
  startReveal: number;
  endReveal: number | null;
}

/**
 * The played windows, stretched so the clip lasts as long as the phase it plays in.
 *
 * The windows are cut to the round's usual pace, and the round's clock is
 * usually cut to them, but not always: the guess has a floor (`MIN_ANSWER_MS`),
 * an item can carry a time of its own, and a reveal the host moves on by hand
 * lasts as long as they take. Played as cut, the clip stopped there and the room
 * sat through the rest of the phase in silence, which sounds like a fault.
 *
 * The guess grows later into the song first, but never past where the reveal
 * starts when the reveal comes later: playing into it would play the answer.
 * Whatever is still missing comes from before it instead. The reveal just plays
 * on, for its timer or, with no timer, until the round moves.
 *
 * Only ever longer, so the timing limits a room sets still cut the phase short
 * and the clip with it. Shared by the stage that plays the clip and the server
 * that tells it what to buffer next, so the two agree to the second.
 */
export function heardWindows(windows: ClipWindows, clock: { answerMs: number; revealMs: number | null }): HeardWindows {
  const played = playedWindows(windows);
  let { startGuess, endGuess } = played;

  const short = clock.answerMs / 1000 - (endGuess - startGuess);
  if (short > 0) {
    const ceiling =
      played.startReveal > played.startGuess ? Math.max(played.endGuess, played.startReveal) : Number.POSITIVE_INFINITY;
    const later = Math.min(short, ceiling - endGuess);
    endGuess += later;
    startGuess = Math.max(0, startGuess - (short - later));
  }

  return {
    startGuess,
    endGuess,
    startReveal: played.startReveal,
    endReveal: clock.revealMs === null ? null : Math.max(played.endReveal, played.startReveal + clock.revealMs / 1000)
  };
}

/**
 * How long the excerpt runs, in milliseconds, at least something playable.
 *
 * The payload guarantees the window is at least one second wide, which is not
 * a round: a one second clip needs a moment to answer in even after it has
 * stopped. The top is `BLINDTEST_GUESS_SECONDS`, by way of `playedWindows`.
 */
function guessWindowMs(payload: BlindtestPayload): number {
  const played = playedWindows(payload);
  return Math.max(MIN_ANSWER_MS, Math.round((played.endGuess - played.startGuess) * 1000));
}

export const blindtest = defineKind<BlindtestPayload>({
  id: 'blindtest',
  label: { fr: 'Blind test', en: 'Blind test' },
  description: {
    fr: 'Un extrait audio à reconnaître',
    en: 'An audio excerpt to identify'
  },
  icon: '🎵',
  available: true,

  payloadSchema: blindtestPayloadSchema,
  defaultPayload: {
    code: '',
    startGuess: 0,
    endGuess: 20,
    startReveal: 20,
    endReveal: 40,
    volume: 100
  },

  formFields: [
    {
      name: 'code',
      label: 'field.youtube',
      control: 'youtube',
      placeholder: 'field.youtubeHint',
      help: 'field.youtubeHelp',
      width: 'full'
    },
    {
      name: 'startGuess',
      label: 'field.start',
      control: 'seconds',
      group: 'field.guessClip',
      width: 'half'
    },
    { name: 'endGuess', label: 'field.end', control: 'seconds', group: 'field.guessClip', width: 'half' },
    {
      name: 'startReveal',
      label: 'field.start',
      control: 'seconds',
      group: 'field.revealClip',
      width: 'half'
    },
    { name: 'endReveal', label: 'field.end', control: 'seconds', group: 'field.revealClip', width: 'half' },
    {
      name: 'volume',
      label: 'field.volume',
      control: 'number',
      min: 10,
      max: 100,
      step: 5,
      help: 'field.volumeHelp',
      width: 'half'
    },
    {
      name: 'difficulty',
      label: 'field.difficulty',
      control: 'number',
      min: 0,
      max: 100,
      step: 1,
      help: 'field.difficultyHelp',
      width: 'half'
    }
  ],

  // Title and artist carry most of the value; year and country are the bonuses.
  defaultAnswers: [
    { key: 'title', label: 'field.title', value: '', aliases: [], points: 3, tolerance: 0.17, directBonus: 0 },
    { key: 'artist', label: 'field.artist', value: '', aliases: [], points: 2, tolerance: 0.17, directBonus: 0 }
  ],
  answersEditable: true,

  // The reveal is as long as what plays of it. See `BLINDTEST_REVEAL_SECONDS`.
  defaultTiming: { answerMs: 30_000, revealMs: BLINDTEST_REVEAL_SECONDS * 1000 },

  /**
   * The round lasts as long as the clip, not thirty seconds regardless.
   *
   * The guess window is authored second by second, and it is the question. A
   * fixed answer time meant the two disagreed in whichever direction the author
   * chose: the twenty second default left the room sitting in ten seconds of
   * silence with a countdown still running, and a forty second window was cut
   * off at thirty with the clip mid phrase.
   *
   * So the window sets the clock. It is the same mechanism the memory panel uses
   * for its memorisation time, and for the same reason: this is a duration that
   * belongs to the content rather than to the game's settings.
   *
   * An explicit timing on the item still wins, per `resolveTiming`, so a host who
   * genuinely wants thinking time after the music stops can still ask for it. It
   * is no longer what happens by accident.
   */
  timingFromPayload: (payload) => ({ answerMs: guessWindowMs(payload) }),

  presentedByHost: true,

  // Nothing through this channel: the clip reaches whichever devices are stages
  // as a `stageRound`, and sending the video id to every phone regardless would
  // let anyone open it on YouTube and read the title.
  playerPresentation: () => ({}),

  missingForPlay: (payload) => (!payload.code ? ['miss.youtube'] : videoInDoubt(payload) ? ['miss.videoDoubt'] : [])
});
