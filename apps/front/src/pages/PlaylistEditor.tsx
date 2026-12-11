import { msg, type MsgKey } from 'i18n';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent
} from '@dnd-kit/core';
import { restrictToVerticalAxis } from '@dnd-kit/modifiers';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  alsoInOf,
  genreKeysOf,
  normalizeAnswer,
  playedWindows,
  videoInDoubt,
  videoProposalOf,
  type BlindtestVideoProposal
} from 'game-core';
import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';

import {
  api,
  isGenerated,
  type BlindtestGenre,
  type DuplicateReason,
  type ExtremeDoubt,
  type GeneratedFilter,
  type GenreFlagReason,
  type MediaItem,
  type Playlist
} from '../api/client';
import { isAdmin, useAuth } from '../hooks/useAuth';
import { useT } from '../i18n/locale-context';
import { kindColor, kindName } from '../app/kinds';
import { useAsync } from '../hooks/useAsync';
import { PAGE_SIZE, usePaged } from '../hooks/usePaged';
import { Badge, Button, Chip, Dialog, Field, IconButton, Input, Loading, Select, Switch } from '../ui';
import { GeneratedFilterChips } from '../ui/GeneratedFilterChips';
import { Pagination } from '../ui/Pagination';
import { CatalogueRequests } from './CatalogueRequests';
import { CatalogueTable } from './CatalogueTable';
import './library.css';
import './playlists.css';

/**
 * What a shared quiz looks like when it is not yours: its contents, and nothing
 * you can press.
 *
 * Deliberately not a disabled copy of the editor. A greyed-out drag handle and a
 * dead "Save" button invite the same misunderstanding the editor did — that this
 * is nearly editable and something is merely broken. A plain list says what it
 * is, and the one action on the screen is the one that works.
 */
function PlaylistPreview({ playlist }: { playlist: Playlist }) {
  const t = useT();
  const items = playlist.items ?? [];
  const paged = usePaged(items);
  const listRef = useRef<HTMLUListElement>(null);

  return (
    <section className="pl-panel">
      <header className="pl-panel-head">
        <h2 className="pl-panel-title">{t(msg('ple.inPlaylist'))}</h2>
        <span className="pl-panel-count">{items.length}</span>
      </header>
      {items.length === 0 ? (
        <p className="pl-panel-empty">{t(msg('ple.addFromLibrary'))}</p>
      ) : (
        <ul className="pl-list" ref={listRef}>
          {paged.pageItems.map((item) => (
            <li className="pl-row" key={item.id}>
              <span className="pl-row-title">{item.title}</span>
              <Badge>{t(kindName(item.kind))}</Badge>
            </li>
          ))}
        </ul>
      )}
      <Pagination
        page={paged.page}
        pageCount={paged.pageCount}
        start={paged.start}
        shown={paged.pageItems.length}
        total={paged.total}
        onPage={paged.setPage}
        anchor={listRef}
      />
    </section>
  );
}

/**
 * Contents on the left, library on the right.
 *
 * Both are visible at once, which is the fix for the old editor's mode switch: it
 * toggled between "the list" and "add items" so you could never see what you were
 * building while choosing what to add.
 */
export default function PlaylistEditor() {
  const t = useT();
  const { user } = useAuth();
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const playlistId = Number(id);
  const [copying, setCopying] = useState(false);

  const playlist = useAsync(() => api.getPlaylist(playlistId), [playlistId]);
  const library = useAsync(() => api.listMedia(), []);

  if (playlist.loading) return <Loading />;

  if (!playlist.data) {
    return (
      <>
        <Link to="/playlists" className="backlink">
          {t(msg('ple.back'))}
        </Link>
        <p className="field-error">{playlist.error ?? t(msg('launch.notFound'))}</p>
      </>
    );
  }

  /**
   * Somebody else's public quiz opens as a copy, not as an editor.
   *
   * The server has always refused the write — `PATCH /playlists/:id` checks
   * ownership, and public means readable, not editable — but this screen had no
   * idea whose playlist it was showing. So it offered the full editor on a quiz
   * you do not own, let you rename it, reorder it, add to it, and then failed
   * the save silently. Nothing was ever at risk; it simply lied about what it
   * could do.
   *
   * Duplicating is the real answer and already exists on both sides, so the
   * screen offers that instead of a save it cannot perform.
   *
   * Admins are the exception, and they have to be: the generated-rounds
   * catalogue is written with no owner at all, so no id ever matches it and the
   * ownership test alone locked every account out of the one playlist that is
   * meant to be maintained. The server has always allowed this: `mayEdit` runs
   * `ownerFilter`, which an admin's role widens to "any row". So this only stops
   * the screen from hiding an edit the API would have accepted all along.
   */
  const mine = playlist.data.user_id === user?.id || isAdmin(user);
  if (!mine) {
    return (
      <>
        <Link to="/playlists" className="backlink">
          {t(msg('ple.back'))}
        </Link>
        <div className="page-head">
          <div>
            <h1 className="page-title">{playlist.data.name}</h1>
            <p className="page-sub">{t(msg('ple.readOnly'))}</p>
          </div>
          <div className="page-actions">
            <Button
              variant="primary"
              busy={copying}
              onClick={() => {
                setCopying(true);
                void api
                  .duplicatePlaylist(playlistId)
                  .then((copy) => navigate(`/playlists/${copy.id}`))
                  .finally(() => setCopying(false));
              }}
            >
              {t(msg('ple.duplicateToEdit'))}
            </Button>
          </div>
        </div>
        <p className="field-hint">{t(msg('ple.readOnlyHint', { owner: playlist.data.owner?.login ?? '-' }))}</p>
        <PlaylistPreview playlist={playlist.data} />
      </>
    );
  }

  // Keyed on the loaded playlist, so its editable state is seeded from props on
  // mount rather than copied in by an effect. Reloading after a save remounts with
  // the saved values and resets the dirty flag for free.
  return (
    <Editor
      key={`${playlist.data.id}-${playlist.data.last_modified ?? ''}`}
      playlist={playlist.data}
      library={library.data ?? []}
      libraryLoading={library.loading}
      onSaved={() => playlist.reload()}
    />
  );
}

interface EditorProps {
  playlist: Playlist;
  library: MediaItem[];
  libraryLoading: boolean;
  onSaved: () => void;
}

/**
 * The shared generated-rounds catalogue, by the name the server files it
 * under. Kept as a literal with the sync note rather than served by the API:
 * the playlist itself is the identifier here, and renaming it on either side
 * without the other only hides the duplicate flags, never breaks an edit.
 * Must stay identical to `EVERYTHING_PLAYLIST_NAME` in
 * `apps/back/src/services/blindtest-library.ts`.
 */
const EVERYTHING_PLAYLIST_NAME = 'Tout (généré)';

interface DuplicatePartner {
  id: number;
  reason: DuplicateReason;
}

interface DuplicateInfo {
  /** Strongest reason found against this entry. */
  reason: DuplicateReason;
  partners: DuplicatePartner[];
}

const DUPLICATE_RANK: Record<DuplicateReason, number> = { 'same-video': 0, 'same-track': 1, similar: 2 };

/** How the part of the song a drawn clip plays is named on its row. */
const ANGLE_KEYS = { intro: 'ple.angle.intro', verse: 'ple.angle.verse', chorus: 'ple.angle.chorus' } as const;

function duplicateReasonKey(reason: DuplicateReason): MsgKey {
  if (reason === 'same-video') return 'ple.duplicate.sameVideo';
  if (reason === 'same-track') return 'ple.duplicate.sameTrack';
  return 'ple.duplicate.similar';
}

/** Why an entry's genre is in question, as the dialog says it. */
const GENRE_REASON_KEYS: Record<GenreFlagReason, MsgKey> = {
  'unknown-genre': 'ple.genre.unknownGenre',
  'wrong-shape': 'ple.genre.wrongShape',
  'label-disagrees': 'ple.genre.labelDisagrees',
  'seed-elsewhere': 'ple.genre.seedElsewhere',
  'artist-elsewhere': 'ple.genre.artistElsewhere'
};

/**
 * The reasons an admin can answer with "the genre is right".
 *
 * The other three are facts about the row rather than opinions about it: a
 * genre that no longer exists, answer boxes that cannot fit it, a prompt naming
 * another genre. Those are fixed by applying a genre, never waved away.
 */
const DISMISSABLE: ReadonlySet<GenreFlagReason> = new Set(['seed-elsewhere', 'artist-elsewhere']);

interface GenreFlagInfo {
  reason: GenreFlagReason;
  suggestions: string[];
}

/**
 * What can be wrong with a row, each one a filter of its own.
 *
 * In the order a curator settles them: a duplicate may be deleted outright,
 * which makes every other question about it moot.
 */
type Problem = 'duplicate' | 'video' | 'genre' | 'legacy' | 'extreme' | 'unfinished';

const PROBLEM_LABELS: Record<Problem, MsgKey> = {
  duplicate: 'ple.problem.duplicate',
  video: 'ple.problem.video',
  genre: 'ple.problem.genre',
  legacy: 'ple.problem.legacy',
  extreme: 'ple.problem.extreme',
  unfinished: 'ple.problem.unfinished'
};

/** Why a difficulty at either end is in doubt, as the row's badge says it on hover. */
const EXTREME_REASON_KEYS: Record<ExtremeDoubt, MsgKey> = {
  'easy-unconfirmed': 'ple.extreme.easyUnconfirmed',
  'hard-contradicted': 'ple.extreme.hardContradicted',
  unscored: 'ple.extreme.unscored',
  'not-found': 'ple.extreme.notFound',
  'deep-cut': 'ple.extreme.deepCut'
};

/** Every row, the rows with any problem, or the rows with one problem in particular. */
type ProblemFilter = null | 'any' | Problem;

/**
 * How an admin reads the catalogue: the playlist's list, or the table sorted
 * by difficulty with the numbers and genres edited in the row. Remembered on
 * this device, since a curator who works from the table wants it back.
 */
type CatalogueView = 'list' | 'table';
const CATALOGUE_VIEW_KEY = 'kune.catalogue.view';

function storedCatalogueView(): CatalogueView {
  try {
    return localStorage.getItem(CATALOGUE_VIEW_KEY) === 'table' ? 'table' : 'list';
  } catch {
    return 'list';
  }
}

/** Which genres an entry could move to: the ones asking for the answers it has. */
function shapeOfItem(item: MediaItem): BlindtestGenre['answerShape'] {
  return item.answers.some((answer) => answer.key === 'work') ? 'work' : 'artist-title';
}

function Editor({ playlist, library, libraryLoading, onSaved }: EditorProps) {
  const t = useT();
  const { user } = useAuth();
  const playlistId = playlist.id;
  const admin = isAdmin(user);

  /**
   * Whether this row offers a way through to the media editor.
   *
   * The same test the server applies in `ownerFilter`, asked here so the link is
   * absent rather than dead: a member who took a copy of a public quiz has rows
   * in it they cannot open, and a pencil that leads to "média introuvable" is
   * worse than no pencil.
   *
   * For an admin it is always true, which is the point of it. The generated
   * rounds belong to nobody, so they appear in no library and there is otherwise
   * no route to them at all: you could see that a clip's artist was wrong, sat
   * in a playlist you were allowed to edit, and have nowhere to go to fix it.
   */
  function mayEditMedia(item: MediaItem): boolean {
    return isAdmin(user) || (user !== null && item.user_id === user.id);
  }

  const [name, setName] = useState(playlist.name ?? '');
  const [isPublic, setIsPublic] = useState(Boolean(playlist.public));
  const [order, setOrder] = useState<number[]>(playlist.items.map((item) => item.id));
  const [search, setSearch] = useState('');
  const [kindFilter, setKindFilter] = useState('');
  /** The generated catalogue in the library panel: admin only, see `GeneratedFilterChips`. */
  const [generatedFilter, setGeneratedFilter] = useState<GeneratedFilter>('include');
  /** Narrows the playlist's own list once it runs to several pages. */
  const [chosenSearch, setChosenSearch] = useState('');
  const [problemFilter, setProblemFilter] = useState<ProblemFilter>(null);
  /** One genre of the playlist's list, `''` for the rows with none, or null for all of them. */
  const [genreFilter, setGenreFilter] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  /** The entry whose duplicate flag the admin is settling, by id. */
  const [dupTargetId, setDupTargetId] = useState<number | null>(null);
  /** The row whose clip is being listened to. */
  const [listening, setListening] = useState<MediaItem | null>(null);
  const [dupBusy, setDupBusy] = useState<'clear' | 'delete' | null>(null);
  /** Whether the "delete every exact duplicate" confirmation is open, and whether it is running. */
  const [redundantOpen, setRedundantOpen] = useState(false);
  const [redundantBusy, setRedundantBusy] = useState(false);
  /** Copies unticked in the delete dialog: kept, flag and all. */
  const [redundantKept, setRedundantKept] = useState<ReadonlySet<number>>(() => new Set());
  /**
   * Entries deleted from this screen, until the page is next loaded.
   *
   * Deleting used to reload the playlist, and a reload unmounts this editor
   * (the page shows its loader while the request is out), so every unsaved
   * reorder, rename or addition was thrown away and the list jumped back to
   * the top: in a catalogue of hundreds, once per duplicate settled. The row
   * is gone on the server already; this only stops the stale copies in the
   * props from offering it back.
   */
  const [deletedIds, setDeletedIds] = useState<ReadonlySet<number>>(() => new Set());
  /** The entry whose genre the admin is looking at, and the genre picked for it. */
  const [genreTargetId, setGenreTargetId] = useState<number | null>(null);
  const [genreChoice, setGenreChoice] = useState('');
  /** The other genres the entry plays in, as the dialog will save them. */
  const [genreAlso, setGenreAlso] = useState<ReadonlySet<string>>(() => new Set());
  const [genreBusy, setGenreBusy] = useState<'apply' | 'applyAll' | 'dismiss' | 'fixAll' | null>(null);
  /**
   * Entries moved to another genre from this screen, as the server saved them.
   *
   * Whole entries rather than their genre alone: a move rewrites the title's
   * tag and the difficulty as well, and moving an artist rewrites dozens of
   * rows at once, none of which should wait for a reload to say so.
   */
  const [refiledItems, setRefiledItems] = useState<ReadonlyMap<number, MediaItem>>(() => new Map());
  /** The round whose proposed video is being accepted or refused, and which of the two. */
  const [proposalBusy, setProposalBusy] = useState<{ id: number; answer: 'accept' | 'reject' } | null>(null);
  const [catalogueView, setCatalogueView] = useState<CatalogueView>(storedCatalogueView);

  function chooseCatalogueView(view: CatalogueView) {
    setCatalogueView(view);
    try {
      localStorage.setItem(CATALOGUE_VIEW_KEY, view);
    } catch {
      // A private window without storage only forgets the choice.
    }
  }

  const byId = useMemo(() => {
    const map = new Map<number, MediaItem>();
    for (const item of library) map.set(item.id, item);
    for (const item of playlist.items) map.set(item.id, item);
    for (const item of refiledItems.values()) map.set(item.id, item);
    return map;
  }, [library, playlist.items, refiledItems]);

  const chosen = order.map((mediaId) => byId.get(mediaId)).filter((item): item is MediaItem => Boolean(item));
  const chosenIds = new Set(order);

  /**
   * Possible duplicates in the shared catalogue, admin only.
   *
   * Fetched solely on the `Tout (généré)` playlist: that playlist *is* the
   * catalogue the detector scans, so anywhere else the flags would be about
   * rows that are not even on screen. Non-admins never fetch — the endpoint
   * would refuse them, and there is no icon to feed.
   */
  /** The shared catalogue, which the endless blind test finds by this very name. */
  const isCatalogue = playlist.user_id === null && playlist.name === EVERYTHING_PLAYLIST_NAME;
  const curating = admin && isCatalogue;
  const tableView = curating && catalogueView === 'table';
  const duplicates = useAsync(
    () =>
      curating ? api.blindtestDuplicates() : Promise.resolve({ groups: [], pairs: [], hidden: [], redundant: [] }),
    [curating, playlistId]
  );
  /** The newer side of each unsettled pair, which no game deals until it is settled. */
  const hiddenIds = useMemo(
    () => new Set((duplicates.data?.hidden ?? []).filter((mediaId) => !deletedIds.has(mediaId))),
    [duplicates.data, deletedIds]
  );

  /**
   * Difficulties at either end that nothing backs, admin only, on the
   * catalogue only: the same rule as the duplicates, for the same reason.
   */
  const extremes = useAsync(
    () => (curating ? api.blindtestExtremeFlags() : Promise.resolve({ flags: [] })),
    [curating, playlistId]
  );
  const extremeById = useMemo(
    () =>
      new Map(
        (extremes.data?.flags ?? []).filter((flag) => !deletedIds.has(flag.mediaId)).map((flag) => [flag.mediaId, flag])
      ),
    [extremes.data, deletedIds]
  );

  /**
   * Flags by entry, with the partners each entry collides with.
   *
   * Built from the direct pairs, not the groups. A group is transitive (A≈B
   * and B≈C put A and C together even when they share nothing), and the dialog
   * used to name every member of it as a partner under the group's headline
   * reason: "same YouTube video" against a row that was only a typo away from
   * a third one. Each partner here is a comparison that actually matched, with
   * its own reason.
   */
  const dupById = useMemo(() => {
    const acc = new Map<number, { reason: DuplicateReason; partners: Map<number, DuplicateReason> }>();
    const note = (id: number, other: number, reason: DuplicateReason) => {
      let entry = acc.get(id);
      if (!entry) {
        entry = { reason, partners: new Map() };
        acc.set(id, entry);
      } else if (DUPLICATE_RANK[reason] < DUPLICATE_RANK[entry.reason]) {
        entry.reason = reason;
      }
      const current = entry.partners.get(other);
      if (!current || DUPLICATE_RANK[reason] < DUPLICATE_RANK[current]) entry.partners.set(other, reason);
    };
    for (const pair of duplicates.data?.pairs ?? []) {
      if (deletedIds.has(pair.a) || deletedIds.has(pair.b)) continue;
      note(pair.a, pair.b, pair.reason);
      note(pair.b, pair.a, pair.reason);
    }
    const map = new Map<number, DuplicateInfo>();
    for (const [id, entry] of acc) {
      map.set(id, {
        reason: entry.reason,
        partners: [...entry.partners.entries()].map(([partnerId, partnerReason]) => ({
          id: partnerId,
          reason: partnerReason
        }))
      });
    }
    return map;
  }, [duplicates.data, deletedIds]);

  /**
   * Genre flags and old prompts, admin only, on the catalogue only: the same
   * rule as the duplicates, for the same reason.
   */
  const genreCheck = useAsync(
    () => (curating ? api.blindtestGenreFlags() : Promise.resolve({ flags: [], legacyLabels: [] })),
    [curating, playlistId]
  );
  const catalog = useAsync(() => (curating ? api.blindtestCatalog() : Promise.resolve(null)), [curating]);

  const genreFlagById = useMemo(() => {
    const map = new Map<number, GenreFlagInfo>();
    for (const flag of genreCheck.data?.flags ?? []) {
      if (!deletedIds.has(flag.mediaId)) map.set(flag.mediaId, flag);
    }
    return map;
  }, [genreCheck.data, deletedIds]);
  const legacyIds = useMemo(
    () => new Set((genreCheck.data?.legacyLabels ?? []).filter((mediaId) => !deletedIds.has(mediaId))),
    [genreCheck.data, deletedIds]
  );

  const genreById = useMemo(
    () => new Map((catalog.data?.genres ?? []).map((genre) => [genre.id, genre])),
    [catalog.data]
  );
  const sectionLabel = useMemo(
    () => new Map((catalog.data?.sections ?? []).map((section) => [section.id, section.label])),
    [catalog.data]
  );

  /**
   * The old prompts the bulk fix can rewrite: those whose genre is a known work genre.
   *
   * The rest (an unknown genre, a genre of the other shape) are left for the
   * per-row dialog, and the button offering to fix them did nothing when pressed.
   */
  const fixableLegacy = [...legacyIds].filter((mediaId) => {
    const category = byId.get(mediaId)?.category;
    return category ? genreById.get(category)?.answerShape === 'work' : false;
  }).length;

  /** A genre as a person reads it: "Rap · Rap US". The raw id when unknown. */
  function genreName(id: string | null | undefined): string {
    if (!id) return t(msg('ple.genre.none'));
    const genre = genreById.get(id);
    if (!genre) return id;
    const section = sectionLabel.get(genre.section);
    return section ? `${section} · ${genre.label}` : genre.label;
  }

  /** Its own genre, then the others it plays in, then the part of the song: "Rap · Rap FR + Rap 90s · refrain". */
  function genresLabel(item: MediaItem): string {
    const others = alsoInOf(item.payload).filter((id) => id !== item.category);
    const genres = [genreName(item.category), ...others.map((id) => genreById.get(id)?.label ?? id)].join(' + ');
    const angle = (item.payload as { angle?: unknown } | null)?.angle;
    return typeof angle === 'string' && angle in ANGLE_KEYS
      ? `${genres} · ${t(msg(ANGLE_KEYS[angle as keyof typeof ANGLE_KEYS]))}`
      : genres;
  }

  const genreTarget = genreTargetId !== null ? byId.get(genreTargetId) : undefined;
  const genreFlag = genreTargetId !== null ? genreFlagById.get(genreTargetId) : undefined;
  /** The artist as the entry spells it, and as the server matches it: the whole answer, normalised. */
  const targetArtist = genreTarget?.answers.find((answer) => answer.key === 'artist')?.value ?? '';
  const targetArtistKey = normalizeAnswer(targetArtist);
  /** How many of this playlist's rows "all songs by this artist" would move. Counted only while the dialog is open. */
  const artistSongs = targetArtistKey
    ? chosen.filter(
        (item) =>
          normalizeAnswer(item.answers.find((answer) => answer.key === 'artist')?.value ?? '') === targetArtistKey
      ).length
    : 0;
  const genreOptions = genreTarget
    ? (catalog.data?.genres ?? [])
        .filter((genre) => genre.answerShape === shapeOfItem(genreTarget))
        .map((genre) => ({ value: genre.id, label: genreName(genre.id) }))
    : [];

  /**
   * Opens the genre dialog on the evidence's best guess.
   *
   * The first suggestion when there is one, the current genre when it can hold
   * this entry, and otherwise the first genre that can.
   */
  function openGenre(item: MediaItem) {
    const shape = shapeOfItem(item);
    const fits = (id: string | null | undefined) => Boolean(id && genreById.get(id)?.answerShape === shape);
    const suggestion = genreFlagById.get(item.id)?.suggestions.find(fits);
    const current = item.category;
    const first = (catalog.data?.genres ?? []).find((genre) => genre.answerShape === shape)?.id ?? '';
    setGenreChoice(suggestion ?? (current && fits(current) ? current : first));
    setGenreAlso(new Set(alsoInOf(item.payload)));
    setGenreTargetId(item.id);
  }

  /**
   * Files the entry under the chosen genre, and in the other genres ticked;
   * its prompt and difficulty follow on the server. With `allByArtist`, every song by its
   * artist goes too, and the artist's later songs are filed there.
   */
  async function applyGenre(item: MediaItem, allByArtist = false) {
    if (!genreChoice) return;
    setGenreBusy(allByArtist ? 'applyAll' : 'apply');
    try {
      // Sent only when changed: untouched, the eras follow the round's genre and year on their own.
      const alsoIn = [...genreAlso].filter((id) => id !== genreChoice);
      const before = alsoInOf(item.payload);
      const changed = alsoIn.length !== before.length || alsoIn.some((id) => !before.includes(id));
      const { moved } = await api.blindtestSetGenre(item.id, genreChoice, allByArtist, changed ? alsoIn : undefined);
      setRefiledItems((current) => {
        const next = new Map(current);
        for (const entry of moved) next.set(entry.id, entry);
        return next;
      });
      setGenreTargetId(null);
      genreCheck.reload();
    } finally {
      setGenreBusy(null);
    }
  }

  /** "The genre is right": settled for as long as the entry keeps it. */
  async function dismissGenre(item: MediaItem) {
    setGenreBusy('dismiss');
    try {
      await api.blindtestDismissGenre(item.id);
      setGenreTargetId(null);
      genreCheck.reload();
    } finally {
      setGenreBusy(null);
    }
  }

  /**
   * Accepts or refuses the video proposed for a round in doubt.
   *
   * The round comes back as the server saved it and replaces the stale copy
   * the way a genre move does (`refiledItems`), so an accepted one leaves the
   * "wrong video" list at once and nothing is reloaded.
   */
  async function answerVideoProposal(item: MediaItem, answer: 'accept' | 'reject') {
    setProposalBusy({ id: item.id, answer });
    try {
      const { item: saved } = await api.blindtestAnswerVideoProposal(item.id, answer);
      setRefiledItems((current) => new Map(current).set(saved.id, saved));
    } finally {
      setProposalBusy(null);
    }
  }

  /** Every old prompt whose genre is known, in one press. */
  async function fixAllLabels() {
    setGenreBusy('fixAll');
    try {
      await api.blindtestFixLabels();
      genreCheck.reload();
    } finally {
      setGenreBusy(null);
    }
  }

  const dupTarget = dupTargetId !== null ? byId.get(dupTargetId) : undefined;
  const dupInfo = dupTargetId !== null ? dupById.get(dupTargetId) : undefined;

  /**
   * "These are not duplicates": settles every flag raised against the entry.
   *
   * Stored server-side as the entry's current pairs, so a genuinely new
   * collision later still flags. The icon drops on the reload below.
   */
  async function clearDuplicateFlag(item: MediaItem) {
    setDupBusy('clear');
    try {
      await api.blindtestDismissDuplicate(item.id);
      setDupTargetId(null);
      duplicates.reload();
    } finally {
      setDupBusy(null);
    }
  }

  /**
   * Deletes the duplicate entry outright.
   *
   * The row goes through the ordinary `DELETE /media/:id` — an admin may call
   * it on any row, including an ownerless one — whose cascade drops the
   * playlist link with it. Local order follows, and nothing is reloaded: see
   * `deletedIds` for what a reload used to cost.
   */
  async function deleteDuplicateMedia(item: MediaItem) {
    setDupBusy('delete');
    try {
      await api.deleteMedia(item.id);
      setOrder((current) => current.filter((mediaId) => mediaId !== item.id));
      setDeletedIds((current) => new Set(current).add(item.id));
      setDupTargetId(null);
      duplicates.reload();
    } finally {
      setDupBusy(null);
    }
  }

  /** The copies exact duplicates leave out of games, which one press deletes. */
  const redundantIds = (duplicates.data?.redundant ?? []).filter((mediaId) => !deletedIds.has(mediaId));
  const redundantSet = new Set(redundantIds);
  /**
   * Each copy to delete beside the one that stays, and why they are the same.
   * The one that stays is its exact partner that is not deleted itself.
   */
  const redundantRows = redundantIds.map((mediaId) => {
    const partner = (duplicates.data?.pairs ?? [])
      .filter((pair) => pair.reason !== 'similar' && (pair.a === mediaId || pair.b === mediaId))
      .map((pair) => ({ id: pair.a === mediaId ? pair.b : pair.a, reason: pair.reason }))
      .sort((left, right) => Number(redundantSet.has(left.id)) - Number(redundantSet.has(right.id)))[0];
    return { mediaId, partner };
  });
  const redundantTicked = redundantIds.filter((mediaId) => !redundantKept.has(mediaId));

  /**
   * Deletes the ticked copies an exact duplicate leaves out, keeping the most viewed.
   *
   * The server works the list out again rather than trusting this page's, and
   * deletes only the ticked ones still on it, and says what it deleted; the rows go from the order the way a single delete
   * does, without a reload. See `deletedIds`.
   */
  async function deleteRedundant() {
    setRedundantBusy(true);
    try {
      const { deleted } = await api.blindtestDeleteRedundant(redundantTicked);
      const gone = new Set(deleted);
      setOrder((current) => current.filter((mediaId) => !gone.has(mediaId)));
      setDeletedIds((current) => new Set([...current, ...deleted]));
      setRedundantOpen(false);
      duplicates.reload();
    } finally {
      setRedundantBusy(false);
    }
  }

  const available = library.filter((item) => {
    if (chosenIds.has(item.id) || deletedIds.has(item.id)) return false;
    if (kindFilter && item.kind !== kindFilter) return false;
    if (search && !item.title.toLowerCase().includes(search.toLowerCase())) return false;
    if (generatedFilter === 'exclude' && isGenerated(item)) return false;
    if (generatedFilter === 'only' && !isGenerated(item)) return false;
    return true;
  });
  const availablePaged = usePaged(available, undefined, `${search}|${kindFilter}|${generatedFilter}`);
  const availableRef = useRef<HTMLUListElement>(null);

  /**
   * Whether a row in the playlist has a given problem, so the admin can look at
   * those alone, all of them or one kind at a time. Paging the catalogue
   * scattered them across dozens of pages that used to be one long scroll.
   *
   * The curation flags are the catalogue's, for an admin; an unfinished row is
   * a problem in any playlist, since no game will deal it.
   */
  const hasProblem: Record<Problem, (item: MediaItem) => boolean> = {
    duplicate: (item) => dupById.has(item.id),
    // A cover or a namesake where the work's own music should be: replace the video.
    video: (item) => videoInDoubt(item.payload),
    genre: (item) => genreFlagById.has(item.id),
    legacy: (item) => legacyIds.has(item.id),
    extreme: (item) => extremeById.has(item.id),
    unfinished: (item) => !item.readiness.ready
  };
  const problems: Problem[] = curating ? ['duplicate', 'video', 'genre', 'legacy', 'extreme', 'unfinished'] : ['unfinished'];
  const hasAnyProblem = (item: MediaItem) => problems.some((problem) => hasProblem[problem](item));
  const problemCount = chosen.filter(hasAnyProblem).length;
  const countOf = (problem: Problem) => chosen.filter(hasProblem[problem]).length;

  /**
   * The playlist's genres, biggest first, for looking through one at a time.
   *
   * Scrolling rap US alone is how a French rapper filed there gets noticed; in
   * the whole catalogue he is one row in twenty thousand. `''` stands for the
   * rows with no genre at all.
   */
  const genreCounts = new Map<string, number>();
  for (const item of chosen) {
    // Under every genre it plays in, as a room choosing that genre would hear it.
    for (const key of genreKeysOf(item)) genreCounts.set(key, (genreCounts.get(key) ?? 0) + 1);
  }
  const playlistGenres = [...genreCounts.entries()].sort((left, right) => right[1] - left[1]);

  /**
   * The playlist's own list, narrowed. Reordering still works on the result:
   * a row dropped on another takes that row's place in the whole order.
   */
  const shownChosen = chosen.filter((item) => {
    if (chosenSearch && !item.title.toLowerCase().includes(chosenSearch.toLowerCase())) return false;
    if (genreFilter !== null && !genreKeysOf(item).includes(genreFilter)) return false;
    if (problemFilter === 'any' && !hasAnyProblem(item)) return false;
    if (problemFilter && problemFilter !== 'any' && !hasProblem[problemFilter](item)) return false;
    return true;
  });
  const chosenPaged = usePaged(shownChosen, undefined, `${chosenSearch}|${problemFilter}|${genreFilter}`);
  const chosenRef = useRef<HTMLUListElement>(null);
  /** Position of each row in the whole playlist, which a narrowed list no longer tells. */
  const positionOf = new Map(order.map((mediaId, index) => [mediaId, index]));

  const sensors = useSensors(
    // A small distance threshold so a tap still counts as a click on the row.
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor)
  );

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const from = order.indexOf(Number(active.id));
    const to = order.indexOf(Number(over.id));
    if (from === -1 || to === -1) return;

    const next = [...order];
    const [moved] = next.splice(from, 1);
    if (moved !== undefined) next.splice(to, 0, moved);
    setOrder(next);
    setDirty(true);
  }

  function add(mediaId: number) {
    setOrder([...order, mediaId]);
    setDirty(true);
  }

  /**
   * Everything the filters are currently showing, in one press.
   *
   * Building a thirty-item blind test was thirty presses, each of which removed
   * the row from under the cursor and moved the next one up into it. The search
   * box and the kind chips above are already the selection — "every 90s clip",
   * "everything with 'Queen' in the title" — so this only had to act on what
   * they had narrowed the list to rather than grow a second way of choosing.
   *
   * Appended in the order shown, which is the order the list is sorted in, and
   * the whole point of the panel to the left is that it can then be rearranged.
   */
  function addAll() {
    if (available.length === 0) return;
    setOrder([...order, ...available.map((item) => item.id)]);
    setDirty(true);
  }

  function remove(mediaId: number) {
    setOrder(order.filter((candidate) => candidate !== mediaId));
    setDirty(true);
  }

  async function save() {
    setSaving(true);
    try {
      await api.updatePlaylist(playlistId, {
        name: name.trim() || t(msg('pl.untitled')),
        public: isPublic,
        mediaIds: order,
        // What this screen loaded: the catalogue gains rounds while it is open,
        // and the server keeps the ones this list never saw.
        baseMediaIds: playlist.items.map((item) => item.id)
      });
      setDirty(false);
      onSaved();
    } finally {
      setSaving(false);
    }
  }

  const notReady = chosen.filter((item) => !item.readiness.ready).length;
  const kinds = [...new Set(library.map((item) => item.kind))];

  return (
    <>
      <Link to="/playlists" className="backlink">
        {t(msg('ple.back'))}
      </Link>

      <div className="page-head">
        <div style={{ flex: 1, minWidth: '14rem' }}>
          <Field label={t(msg('ple.name'))} hint={isCatalogue ? t(msg('ple.catalogueName')) : undefined}>
            {({ id: fieldId, describedBy }) => (
              <Input
                id={fieldId}
                aria-describedby={describedBy}
                disabled={isCatalogue}
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  setDirty(true);
                }}
              />
            )}
          </Field>
        </div>
        <div className="page-actions">
          <Link to={`/playlists/${playlistId}/lancer`}>
            <Button variant="secondary" disabled={chosen.length - notReady === 0 || dirty}>
              {t(msg('ple.launch'))}
            </Button>
          </Link>
          <Button variant="primary" busy={saving} disabled={!dirty} onClick={() => void save()}>
            {t(msg(dirty ? 'ple.save' : 'ple.saved'))}
          </Button>
        </div>
      </div>

      <div style={{ marginBottom: 'var(--space-5)', maxWidth: '32rem' }}>
        <Switch
          label={t(msg('ple.public'))}
          hint={t(msg('ple.publicHint'))}
          checked={isPublic}
          onCheckedChange={(checked) => {
            setIsPublic(checked);
            setDirty(true);
          }}
        />
      </div>

      <div className={`pl-editor${tableView ? ' is-wide' : ''}`}>
        <section className="pl-panel">
          <header className="pl-panel-head">
            <h2 className="pl-panel-title">{t(msg('ple.inPlaylist'))}</h2>
            <span className="pl-panel-count">
              {chosen.length} · {notReady > 0 ? t(msg('pl.toFinish', { count: notReady })) : t(msg('ple.allReady'))}
              {dupById.size > 0 && <> · {t(msg('ple.duplicate.count', { count: dupById.size }))}</>}
              {genreFlagById.size > 0 && <> · {t(msg('ple.genre.count', { count: genreFlagById.size }))}</>}
              {legacyIds.size > 0 && <> · {t(msg('ple.genre.legacyCount', { count: legacyIds.size }))}</>}
              {extremeById.size > 0 && <> · {t(msg('ple.extreme.count', { count: extremeById.size }))}</>}
            </span>
          </header>

          {/*
            The old prompts, all at once.

            Nothing to decide for most of them: the genre already says which
            kind of work it is. The ones whose genre is unknown stay flagged
            for a person, which is what the per-row dialog is for.
          */}
          {/*
            And the exact duplicates, all at once: the copy games already skip,
            behind a confirmation since a delete is not undone.
          */}
          {curating && (fixableLegacy > 0 || redundantIds.length > 0) && (
            <div className="pl-curation-bar">
              {fixableLegacy > 0 && (
                <Button variant="secondary" size="sm" busy={genreBusy === 'fixAll'} onClick={() => void fixAllLabels()}>
                  {t(msg('ple.genre.fixAll'))}
                </Button>
              )}
              {redundantIds.length > 0 && (
                <Button variant="secondary" size="sm" onClick={() => setRedundantOpen(true)}>
                  {t(msg('ple.duplicate.deleteRedundant', { count: redundantIds.length }))}
                </Button>
              )}
            </div>
          )}

          {/* Asking the next fill for more of an artist or a work. */}
          {curating && catalog.data && (
            <CatalogueRequests genres={catalog.data.genres.filter((genre) => !genre.facet)} />
          )}

          {(curating ||
            chosen.length > PAGE_SIZE ||
            chosenSearch ||
            problemCount > 0 ||
            problemFilter ||
            playlistGenres.length > 1 ||
            genreFilter !== null) && (
            <div style={{ padding: 'var(--space-3) var(--space-4)' }} className="stack-3">
              {curating && (
                <div className="filters" role="group" aria-label={t(msg('ple.view.label'))}>
                  <span className="filters-label">{t(msg('ple.view.label'))}</span>
                  <Chip active={catalogueView === 'list'} onClick={() => chooseCatalogueView('list')}>
                    {t(msg('ple.view.list'))}
                  </Chip>
                  <Chip active={catalogueView === 'table'} onClick={() => chooseCatalogueView('table')}>
                    {t(msg('ple.view.table'))}
                  </Chip>
                </div>
              )}
              {/*
                Offered once the list runs past a page, which no hand-built quiz
                does and the shared catalogue does many times over.
              */}
              {(chosen.length > PAGE_SIZE || chosenSearch) && (
                <Input
                  type="search"
                  value={chosenSearch}
                  placeholder={t(msg('ple.searchPlaylist'))}
                  aria-label={t(msg('ple.searchPlaylistLabel'))}
                  onChange={(event) => setChosenSearch(event.target.value)}
                />
              )}
              {/*
                The problems, together or one kind at a time. A kind with
                nothing in it has no chip, unless it is the one selected: a
                chip that vanished under the cursor once its last row was
                settled would leave no way back but "All".
              */}
              {(problemCount > 0 || problemFilter) && (
                <div className="filters" role="group" aria-label={t(msg('ple.problem.label'))}>
                  <span className="filters-label">{t(msg('ple.problem.label'))}</span>
                  <Chip active={problemFilter === null} onClick={() => setProblemFilter(null)}>
                    {t(msg('lib.all'))}
                  </Chip>
                  {problems.length > 1 && (
                    <Chip active={problemFilter === 'any'} onClick={() => setProblemFilter('any')}>
                      {t(msg('ple.problem.any'))} {problemCount}
                    </Chip>
                  )}
                  {problems.map((problem) => {
                    const count = countOf(problem);
                    if (count === 0 && problemFilter !== problem) return null;
                    return (
                      <Chip key={problem} active={problemFilter === problem} onClick={() => setProblemFilter(problem)}>
                        {t(msg(PROBLEM_LABELS[problem]))} {count}
                      </Chip>
                    );
                  })}
                </div>
              )}
              {(playlistGenres.length > 1 || genreFilter !== null) && (
                <div className="filters" role="group" aria-label={t(msg('ple.filter.genre'))}>
                  <span className="filters-label">{t(msg('ple.filter.genre'))}</span>
                  <Chip active={genreFilter === null} onClick={() => setGenreFilter(null)}>
                    {t(msg('lib.all'))}
                  </Chip>
                  {playlistGenres.map(([genre, count]) => (
                    <Chip key={genre || 'none'} active={genreFilter === genre} onClick={() => setGenreFilter(genre)}>
                      {genreName(genre)} {count}
                    </Chip>
                  ))}
                  {/* Emptied by moving its last row from this screen: still the one selected. */}
                  {genreFilter !== null && !genreCounts.has(genreFilter) && (
                    <Chip active onClick={() => setGenreFilter(null)}>
                      {genreName(genreFilter)} 0
                    </Chip>
                  )}
                </div>
              )}
            </div>
          )}

          {tableView ? (
            <CatalogueTable
              rows={shownChosen}
              byId={byId}
              filterKey={`${chosenSearch}|${problemFilter}|${genreFilter}|${order.length}`}
              genres={catalog.data?.genres ?? []}
              genreName={genreName}
              difficultyDoubt={(item) => {
                const flag = extremeById.get(item.id);
                // Set by hand since the flags were loaded: never listed again, by the server's own rule.
                const byHand = (item.payload as { difficultyBy?: unknown } | null)?.difficultyBy === 'human';
                return flag && !byHand
                  ? t(msg(EXTREME_REASON_KEYS[flag.reason], { difficulty: flag.difficulty }))
                  : null;
              }}
              onSaved={(saved) =>
                setRefiledItems((current) => {
                  const next = new Map(current);
                  for (const entry of saved) next.set(entry.id, entry);
                  return next;
                })
              }
              actions={(item) => (
                <>
                  {clipOf(item) && (
                    <IconButton
                      icon={<PlayIcon />}
                      label={t(msg('ple.listen.open', { title: item.title }))}
                      onClick={() => setListening(item)}
                    />
                  )}
                  <IconButton
                    icon={<GenreIcon />}
                    className={genreFlagById.has(item.id) ? 'pl-dup-flag' : undefined}
                    label={t(
                      msg(genreFlagById.has(item.id) ? 'ple.genre.flag' : 'ple.genre.edit', { title: item.title })
                    )}
                    onClick={() => openGenre(item)}
                  />
                  {dupById.has(item.id) && (
                    <IconButton
                      icon={<DuplicateIcon />}
                      className="pl-dup-flag"
                      label={t(msg('ple.duplicate.flag', { title: item.title }))}
                      onClick={() => setDupTargetId(item.id)}
                    />
                  )}
                  <a
                    className="btn btn-icon"
                    href={`/bibliotheque/${item.id}`}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={t(msg('ple.editMedia', { title: item.title }))}
                    title={t(msg('ple.editMedia', { title: item.title }))}
                  >
                    <PencilIcon />
                  </a>
                </>
              )}
            />
          ) : chosen.length === 0 ? (
            <p className="pl-panel-empty">{t(msg('ple.addFromLibrary'))}</p>
          ) : shownChosen.length === 0 ? (
            <p className="pl-panel-empty">{t(msg('ple.noMatchInPlaylist'))}</p>
          ) : (
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              modifiers={[restrictToVerticalAxis]}
              onDragEnd={handleDragEnd}
            >
              {/* Only this page's rows are sortable: a row is dragged within the
                  page it is on, and keeps its place in the whole order. */}
              <SortableContext
                items={chosenPaged.pageItems.map((item) => item.id)}
                strategy={verticalListSortingStrategy}
              >
                <ul className="pl-items" ref={chosenRef}>
                  {chosenPaged.pageItems.map((item) => (
                    <SortableRow
                      key={item.id}
                      item={item}
                      index={positionOf.get(item.id) ?? 0}
                      canEdit={mayEditMedia(item)}
                      categoryLabel={curating ? genresLabel(item) : undefined}
                      duplicate={curating ? dupById.get(item.id) : undefined}
                      hiddenInGames={curating && hiddenIds.has(item.id)}
                      extreme={curating ? extremeById.get(item.id) : undefined}
                      onShowDuplicate={() => setDupTargetId(item.id)}
                      onListen={curating && clipOf(item) ? () => setListening(item) : undefined}
                      genreFlag={curating ? genreFlagById.get(item.id) : undefined}
                      legacyLabel={curating && legacyIds.has(item.id)}
                      onShowGenre={() => openGenre(item)}
                      videoProposal={curating && videoInDoubt(item.payload) ? videoProposalOf(item.payload) : null}
                      proposalBusy={proposalBusy?.id === item.id ? proposalBusy.answer : null}
                      onAnswerProposal={(answer) => void answerVideoProposal(item, answer)}
                      onRemove={() => remove(item.id)}
                    />
                  ))}
                </ul>
              </SortableContext>
            </DndContext>
          )}
          {!tableView && (
            <Pagination
              page={chosenPaged.page}
              pageCount={chosenPaged.pageCount}
              start={chosenPaged.start}
              shown={chosenPaged.pageItems.length}
              total={chosenPaged.total}
              onPage={chosenPaged.setPage}
              anchor={chosenRef}
            />
          )}
        </section>

        {/* The table takes the whole width: nothing is added to the catalogue from a library. */}
        {!tableView && (
          <section className="pl-panel">
            <header className="pl-panel-head">
              <h2 className="pl-panel-title">{t(msg('ple.library'))}</h2>
              <span className="pl-panel-count">{t(msg('ple.available', { count: available.length }))}</span>
            </header>

            <div style={{ padding: 'var(--space-3) var(--space-4)' }} className="stack-3">
              <Input
                type="search"
                value={search}
                placeholder={t(msg('ple.search'))}
                aria-label={t(msg('ple.searchLabel'))}
                onChange={(event) => setSearch(event.target.value)}
              />
              <div className="filters">
                <Chip active={!kindFilter} onClick={() => setKindFilter('')}>
                  {t(msg('lib.all'))}
                </Chip>
                {kinds.map((kind) => (
                  <Chip
                    key={kind}
                    active={kindFilter === kind}
                    dotColor={kindColor(kind)}
                    onClick={() => setKindFilter(kindFilter === kind ? '' : kind)}
                  >
                    {t(kindName(kind))}
                  </Chip>
                ))}
              </div>

              {admin && <GeneratedFilterChips value={generatedFilter} onChange={setGeneratedFilter} />}

              {/* Offered only when it would do something more than the row buttons
                already do: for one item it is the same press with a longer walk. */}
              {available.length > 1 && (
                <Button variant="secondary" size="sm" onClick={addAll}>
                  {t(msg('ple.addAll', { count: available.length }))}
                </Button>
              )}
            </div>

            {libraryLoading && <Loading />}

            {!libraryLoading && available.length === 0 ? (
              <p className="pl-panel-empty">
                {library.length === 0 ? (
                  <>
                    {t(msg('ple.libraryEmpty'))}{' '}
                    <Link to="/bibliotheque/nouveau" className="link-quiet">
                      {t(msg('ple.addMedia'))}
                    </Link>
                  </>
                ) : (
                  t(msg('ple.nothingLeft'))
                )}
              </p>
            ) : (
              <ul className="pl-items" ref={availableRef}>
                {availablePaged.pageItems.map((item) => (
                  <li className="pl-item" key={item.id}>
                    <span />
                    <span className="pl-item-bar" style={{ background: kindColor(item.kind) }} aria-hidden="true" />
                    <span className="pl-item-main">
                      <span className="pl-item-title">{item.title}</span>
                      <span className="pl-item-meta">
                        {t(kindName(item.kind))}
                        {item.category ? ` · ${item.category}` : ''}
                        {isGenerated(item) && t(msg('lib.generatedMeta'))}
                        {!item.readiness.ready && t(msg('ple.unfinishedMeta'))}
                      </span>
                    </span>
                    <IconButton
                      icon={<PlusIcon />}
                      label={t(msg('ple.add', { title: item.title }))}
                      onClick={() => add(item.id)}
                    />
                  </li>
                ))}
              </ul>
            )}
            <Pagination
              page={availablePaged.page}
              pageCount={availablePaged.pageCount}
              start={availablePaged.start}
              shown={availablePaged.pageItems.length}
              total={availablePaged.total}
              onPage={availablePaged.setPage}
              anchor={availableRef}
            />
          </section>
        )}
      </div>

      <Dialog
        open={dupTarget !== undefined && dupInfo !== undefined}
        onOpenChange={(open) => {
          if (!open) setDupTargetId(null);
        }}
        title={t(msg('ple.duplicate.title'))}
        description={dupTarget?.title}
        actions={
          <>
            <Button variant="ghost" disabled={dupBusy !== null} onClick={() => setDupTargetId(null)}>
              {t(msg('ple.duplicate.cancel'))}
            </Button>
            {dupTarget && (
              <Button variant="secondary" busy={dupBusy === 'clear'} onClick={() => void clearDuplicateFlag(dupTarget)}>
                {t(msg('ple.duplicate.clear'))}
              </Button>
            )}
            {dupTarget && (
              <Button variant="danger" busy={dupBusy === 'delete'} onClick={() => void deleteDuplicateMedia(dupTarget)}>
                {t(msg('ple.duplicate.delete'))}
              </Button>
            )}
          </>
        }
      >
        <p className="dialog-desc">{t(msg('ple.duplicate.explains'))}</p>
        {dupTarget && hiddenIds.has(dupTarget.id) && <p className="dialog-desc">{t(msg('ple.duplicate.hidden'))}</p>}
        {dupInfo && (
          <ul className="pl-dup-list">
            {dupInfo.partners.map((partner) => (
              <li key={partner.id}>
                <span className="pl-dup-partner">{byId.get(partner.id)?.title ?? `#${partner.id}`}</span>
                <span className="pl-dup-reason"> · {t(msg(duplicateReasonKey(partner.reason)))}</span>
              </li>
            ))}
          </ul>
        )}
      </Dialog>

      <ListenDialog item={listening} onClose={() => setListening(null)} />

      <Dialog
        open={genreTarget !== undefined}
        onOpenChange={(open) => {
          if (!open) setGenreTargetId(null);
        }}
        title={t(
          msg(genreFlag || (genreTarget && legacyIds.has(genreTarget.id)) ? 'ple.genre.title' : 'ple.genre.editTitle')
        )}
        description={genreTarget?.title}
        actions={
          <>
            <Button variant="ghost" disabled={genreBusy !== null} onClick={() => setGenreTargetId(null)}>
              {t(msg('ple.genre.cancel'))}
            </Button>
            {genreTarget && genreFlag && DISMISSABLE.has(genreFlag.reason) && (
              <Button variant="secondary" busy={genreBusy === 'dismiss'} onClick={() => void dismissGenre(genreTarget)}>
                {t(msg('ple.genre.dismiss'))}
              </Button>
            )}
            {genreTarget && artistSongs > 1 && (
              <Button
                variant="secondary"
                busy={genreBusy === 'applyAll'}
                disabled={!genreChoice || genreBusy !== null}
                onClick={() => void applyGenre(genreTarget, true)}
              >
                {t(msg('ple.genre.applyAll', { artist: targetArtist, count: artistSongs }))}
              </Button>
            )}
            {genreTarget && (
              <Button
                variant="primary"
                busy={genreBusy === 'apply'}
                disabled={!genreChoice}
                onClick={() => void applyGenre(genreTarget)}
              >
                {t(msg('ple.genre.apply'))}
              </Button>
            )}
          </>
        }
      >
        {genreFlag && <p className="dialog-desc">{t(msg(GENRE_REASON_KEYS[genreFlag.reason]))}</p>}
        {genreTarget && legacyIds.has(genreTarget.id) && <p className="dialog-desc">{t(msg('ple.genre.legacy'))}</p>}
        {genreTarget && artistSongs > 1 && (
          <p className="dialog-desc">{t(msg('ple.genre.applyAllHint', { artist: targetArtist }))}</p>
        )}
        {genreTarget && (
          <div className="stack-3">
            <p className="pl-dup-reason">{t(msg('ple.genre.current', { genre: genreName(genreTarget.category) }))}</p>
            {genreFlag && genreFlag.suggestions.length > 0 && (
              <p className="pl-dup-reason">
                {t(msg('ple.genre.suggested', { genres: genreFlag.suggestions.map(genreName).join(', ') }))}
              </p>
            )}
            <Field label={t(msg('ple.genre.choose'))}>
              {({ id: fieldId }) => (
                <Select id={fieldId} value={genreChoice} onValueChange={setGenreChoice} options={genreOptions} />
              )}
            </Field>
            <div className="stack-2">
              <p className="pl-dup-reason">{t(msg('ple.genre.alsoIn'))}</p>
              <div className="pl-genre-also">
                {genreOptions
                  .filter((option) => option.value !== genreChoice)
                  .map((option) => (
                    <Chip
                      key={option.value}
                      active={genreAlso.has(option.value)}
                      aria-pressed={genreAlso.has(option.value)}
                      onClick={() =>
                        setGenreAlso((current) => {
                          const next = new Set(current);
                          if (!next.delete(option.value)) next.add(option.value);
                          return next;
                        })
                      }
                    >
                      {option.label}
                    </Chip>
                  ))}
              </div>
            </div>
          </div>
        )}
      </Dialog>

      <Dialog
        open={redundantOpen}
        onOpenChange={(open) => {
          if (!open && !redundantBusy) {
            setRedundantOpen(false);
            setRedundantKept(new Set());
          }
        }}
        title={t(msg('ple.duplicate.deleteRedundantTitle'))}
        actions={
          <>
            <Button variant="ghost" disabled={redundantBusy} onClick={() => setRedundantOpen(false)}>
              {t(msg('ple.duplicate.cancel'))}
            </Button>
            <Button
              variant="danger"
              busy={redundantBusy}
              disabled={redundantTicked.length === 0}
              onClick={() => void deleteRedundant()}
            >
              {t(msg('ple.duplicate.deleteRedundantConfirm', { count: redundantTicked.length }))}
            </Button>
          </>
        }
      >
        <p className="dialog-desc">{t(msg('ple.duplicate.deleteRedundantExplains', { count: redundantIds.length }))}</p>
        <ul className="pl-redundant">
          {redundantRows.map(({ mediaId, partner }) => {
            const copy = byId.get(mediaId);
            const kept = partner ? byId.get(partner.id) : undefined;
            return (
              <li key={mediaId}>
                <label className="pl-redundant-row">
                  <input
                    type="checkbox"
                    checked={!redundantKept.has(mediaId)}
                    onChange={() =>
                      setRedundantKept((current) => {
                        const next = new Set(current);
                        if (!next.delete(mediaId)) next.add(mediaId);
                        return next;
                      })
                    }
                  />
                  <span>
                    <span className="pl-dup-partner">{copy?.title ?? `#${mediaId}`}</span>
                    <span className="pl-dup-reason"> · {genreName(copy?.category)}</span>
                    <br />
                    <span className="pl-dup-reason">
                      {kept
                        ? t(
                            msg('ple.duplicate.keeps', {
                              title: kept.title,
                              genre: genreName(kept.category),
                              reason: t(msg(duplicateReasonKey(partner.reason)))
                            })
                          )
                        : t(msg('ple.duplicate.keepsUnknown'))}
                    </span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </Dialog>
    </>
  );
}

function SortableRow({
  item,
  index,
  canEdit,
  categoryLabel,
  duplicate,
  hiddenInGames = false,
  extreme,
  onShowDuplicate,
  onListen,
  genreFlag,
  legacyLabel = false,
  onShowGenre,
  videoProposal = null,
  proposalBusy = null,
  onAnswerProposal,
  onRemove
}: {
  item: MediaItem;
  index: number;
  canEdit: boolean;
  /** The genre by name, on the catalogue only. */
  categoryLabel?: string;
  duplicate?: DuplicateInfo;
  /** The newer side of an unsettled duplicate: no game deals it until it is settled. */
  hiddenInGames?: boolean;
  /** At either end of the scale, with nothing to back it. */
  extreme?: { difficulty: number; reason: ExtremeDoubt };
  onShowDuplicate?: () => void;
  /** Opens the clip as a room hears it. On the catalogue only. */
  onListen?: () => void;
  genreFlag?: GenreFlagInfo;
  /** Still asking for "a film, series or game". */
  legacyLabel?: boolean;
  onShowGenre?: () => void;
  /** The video found to replace this round's, while its video is in doubt. On the catalogue only. */
  videoProposal?: BlindtestVideoProposal | null;
  /** Which answer to the proposal is on its way to the server. */
  proposalBusy?: 'accept' | 'reject' | null;
  onAnswerProposal?: (answer: 'accept' | 'reject') => void;
  onRemove: () => void;
}) {
  const t = useT();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id });

  return (
    <li
      ref={setNodeRef}
      className={`pl-item ${isDragging ? 'dragging' : ''}`}
      style={{ transform: CSS.Transform.toString(transform), transition }}
    >
      {/* A real button, so reordering works from the keyboard too. */}
      <button
        type="button"
        className="pl-handle"
        aria-label={t(msg('ple.move', { title: item.title, position: index + 1 }))}
        {...attributes}
        {...listeners}
      >
        <GripIcon />
      </button>
      <span className="pl-item-bar" style={{ background: kindColor(item.kind) }} aria-hidden="true" />
      <span className="pl-item-main">
        <span className="pl-item-title">
          {index + 1}. {item.title}
        </span>
        <span className="pl-item-meta">
          {t(kindName(item.kind))}
          {categoryLabel ? ` · ${categoryLabel}` : item.category ? ` · ${item.category}` : ''}
          {hiddenInGames && t(msg('ple.duplicate.hiddenMeta'))}
        </span>
      </span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
        {!item.readiness.ready && <Badge tone="warn">{t(msg('lib.unfinished'))}</Badge>}
        {/*
          At 1 to 10 or 90 to 100 with nothing to back it. A badge with its
          reason on hover, fixed from the media editor behind the pencil: a
          number set by hand there is the admin's, and never listed again.
        */}
        {extreme && (
          <span title={t(msg(EXTREME_REASON_KEYS[extreme.reason], { difficulty: extreme.difficulty }))}>
            <Badge tone="warn">{t(msg('ple.extreme.badge', { difficulty: extreme.difficulty }))}</Badge>
          </span>
        )}
        {/*
          An entry from before each genre named its work, still asking the room
          for "a film, series or game". A badge and not an icon, because it is
          a stale value rather than a question; it opens the genre dialog,
          where confirming the genre rewrites it.
        */}
        {legacyLabel && (
          <button
            type="button"
            className="pl-legacy-flag"
            aria-label={t(msg('ple.genre.legacyFlag', { title: item.title }))}
            title={t(msg('ple.genre.legacyFlag', { title: item.title }))}
            onClick={onShowGenre}
          >
            <Badge tone="warn">{t(msg('ple.genre.legacyBadge'))}</Badge>
          </button>
        )}
        {/*
          On every catalogue row, so an entry nothing flagged can still be
          moved or listed in more genres. Coloured only when the check doubts it.
        */}
        {(genreFlag || categoryLabel !== undefined) && onShowGenre && (
          <IconButton
            icon={<GenreIcon />}
            className={genreFlag ? 'pl-dup-flag' : undefined}
            label={t(msg(genreFlag ? 'ple.genre.flag' : 'ple.genre.edit', { title: item.title }))}
            onClick={onShowGenre}
          />
        )}
        {/*
          The duplicate flag, on the generated catalogue only and for admins.
          A warning triangle rather than a badge: the row is playable as is,
          and a badge would read as a verdict where this is a question.
        */}
        {duplicate && (
          <IconButton
            icon={<DuplicateIcon />}
            className="pl-dup-flag"
            label={t(msg('ple.duplicate.flag', { title: item.title }))}
            onClick={onShowDuplicate}
          />
        )}
        {/*
          A new tab, deliberately.

          This playlist is very likely half-edited: the order moved, the name
          changed, nothing saved yet, and none of that survives a navigation.
          Correcting one clip's artist should not cost you the reordering you
          just did, and the alternative would be a "leave without saving?"
          dialogue, which this app has nowhere else and does not need here.

          A real anchor rather than a button, so it also behaves the way a link
          should: the middle click and the context menu both work.
        */}
        {onListen && (
          <IconButton icon={<PlayIcon />} label={t(msg('ple.listen.open', { title: item.title }))} onClick={onListen} />
        )}
        {canEdit && (
          <a
            className="btn btn-icon"
            href={`/bibliotheque/${item.id}`}
            target="_blank"
            rel="noreferrer"
            aria-label={t(msg('ple.editMedia', { title: item.title }))}
            title={t(msg('ple.editMedia', { title: item.title }))}
          >
            <PencilIcon />
          </a>
        )}
        <IconButton icon={<MinusIcon />} label={t(msg('ple.remove', { title: item.title }))} onClick={onRemove} />
      </span>
      {/*
        The video found to replace one in doubt, under the row it would go in:
        its thumbnail and title open it on YouTube in a new tab, to be heard
        before it is accepted. Accepting puts it in and places the clip again.
      */}
      {videoProposal && onAnswerProposal && (
        <div className="pl-proposal">
          <a
            className="pl-proposal-video"
            href={`https://www.youtube.com/watch?v=${videoProposal.code}`}
            target="_blank"
            rel="noreferrer"
            aria-label={t(msg('ple.videoProposal.open', { title: videoProposal.title }))}
            title={videoProposal.reason ?? videoProposal.title}
          >
            <img
              className="pl-proposal-thumb"
              src={`https://i.ytimg.com/vi/${videoProposal.code}/hqdefault.jpg`}
              alt=""
              loading="lazy"
            />
            <span className="pl-item-main">
              <span className="pl-item-meta">{t(msg('ple.videoProposal.label'))}</span>
              <span className="pl-item-title">{videoProposal.title}</span>
              <span className="pl-item-meta">{videoProposal.channel}</span>
            </span>
          </a>
          <span className="pl-proposal-actions">
            <Button
              variant="ghost"
              size="sm"
              busy={proposalBusy === 'reject'}
              disabled={proposalBusy !== null}
              aria-label={t(msg('ple.videoProposal.rejectLabel', { title: item.title }))}
              onClick={() => onAnswerProposal('reject')}
            >
              {t(msg('ple.videoProposal.reject'))}
            </Button>
            <Button
              variant="primary"
              size="sm"
              busy={proposalBusy === 'accept'}
              disabled={proposalBusy !== null}
              aria-label={t(msg('ple.videoProposal.acceptLabel', { title: item.title }))}
              onClick={() => onAnswerProposal('accept')}
            >
              {t(msg('ple.videoProposal.accept'))}
            </Button>
          </span>
        </div>
      )}
    </li>
  );
}

/** A play triangle, at the same weight as the pencil beside it. */
function PlayIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M7 5v14l12-7L7 5Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}

/** A blind test's video and the two windows a room hears of it, or null for anything else. */
function clipOf(item: MediaItem): { code: string; guess: [number, number]; reveal: [number, number] } | null {
  if (item.kind !== 'blindtest') return null;
  const payload = (item.payload ?? {}) as Record<string, unknown>;
  const number = (key: string) => (typeof payload[key] === 'number' ? payload[key] : null);
  const code = typeof payload.code === 'string' ? payload.code : '';
  const [startGuess, endGuess, startReveal, endReveal] = ['startGuess', 'endGuess', 'startReveal', 'endReveal'].map(
    number
  );
  if (!code || startGuess === null || endGuess === null) return null;
  // Cut as a game cuts them, so this is what a room hears and not what was authored.
  const played = playedWindows({
    startGuess,
    endGuess,
    startReveal: startReveal ?? startGuess,
    endReveal: endReveal ?? endGuess
  });
  return {
    code,
    guess: [played.startGuess, played.endGuess],
    reveal: [played.startReveal, played.endReveal]
  };
}

/**
 * The clip a room hears, without starting a game: the guess window, and the
 * reveal one at a press. A plain embed told where to start and stop, so it
 * needs nothing loaded; checking a timing should not cost a session.
 */
function ListenDialog({ item, onClose }: { item: MediaItem | null; onClose: () => void }) {
  const t = useT();
  const [part, setPart] = useState<'guess' | 'reveal'>('guess');
  const clip = item ? clipOf(item) : null;
  const [from, to] = clip ? clip[part] : [0, 0];
  const answers = item?.answers.map((answer) => answer.value).join(' · ') ?? '';
  const difficulty = (item?.payload as { difficulty?: unknown } | null)?.difficulty;
  return (
    <Dialog
      open={item !== null}
      onOpenChange={(open) => {
        if (!open) {
          setPart('guess');
          onClose();
        }
      }}
      title={item?.title ?? ''}
      actions={
        <>
          <Button variant={part === 'guess' ? 'primary' : 'ghost'} size="sm" onClick={() => setPart('guess')}>
            {t(msg('ple.listen.guess', { from: Math.round(from), to: Math.round(to) }))}
          </Button>
          <Button variant={part === 'reveal' ? 'primary' : 'ghost'} size="sm" onClick={() => setPart('reveal')}>
            {t(msg('ple.listen.reveal'))}
          </Button>
        </>
      }
    >
      {clip && (
        <div className="pl-listen">
          <iframe
            key={`${clip.code}:${part}`}
            src={`https://www.youtube-nocookie.com/embed/${clip.code}?start=${Math.floor(from)}&end=${Math.ceil(to)}&autoplay=1&rel=0`}
            title={item?.title ?? ''}
            allow="autoplay; encrypted-media"
            allowFullScreen
          />
        </div>
      )}
      <p className="pl-dup-reason">
        {answers}
        {typeof difficulty === 'number' ? ` · ${t(msg('ple.listen.difficulty', { difficulty }))}` : ''}
      </p>
    </Dialog>
  );
}

/** A tag, at the same weight as the triangle beside it: the genre is in question. */
function GenreIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M3 12V4h8l10 10-8 8L3 12Z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="7.5" cy="8.5" r="1.4" fill="currentColor" />
    </svg>
  );
}

/** A warning triangle, at the same weight as the grip and the minus beside it. */
function DuplicateIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 4 2.5 20h19L12 4Z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M12 10v4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <circle cx="12" cy="17" r="1.2" fill="currentColor" />
    </svg>
  );
}

function GripIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="9" cy="6" r="1.6" />
      <circle cx="15" cy="6" r="1.6" />
      <circle cx="9" cy="12" r="1.6" />
      <circle cx="15" cy="12" r="1.6" />
      <circle cx="9" cy="18" r="1.6" />
      <circle cx="15" cy="18" r="1.6" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function MinusIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M5 12h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

/** A pencil, at the same weight as the grip and the minus beside it. */
function PencilIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17v3Z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="m14.5 7.5 2 2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
