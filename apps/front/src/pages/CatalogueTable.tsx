import { msg } from 'i18n';
import { alsoInOf, mediaDifficulty } from 'game-core';
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

import { api, type BlindtestGenre, type MediaItem } from '../api/client';
import { useT } from '../i18n/locale-context';
import { usePaged } from '../hooks/usePaged';
import { Input } from '../ui';
import { Pagination } from '../ui/Pagination';

/** More rows a page than the list: a table row is one line, not a card. */
const TABLE_PAGE_SIZE = 100;

type SortKey = 'difficulty' | 'title' | 'genre' | 'year';
type SortDir = 'asc' | 'desc';

const SORT_LABELS = {
  difficulty: 'ple.table.difficulty',
  title: 'ple.table.title',
  genre: 'ple.table.genre',
  year: 'ple.table.year'
} as const;

interface CatalogueTableProps {
  /** The rows the editor's own filters leave (search, problem, genre). */
  rows: MediaItem[];
  /** Every row as last saved, for one edited out of the filters but still on screen. */
  byId: ReadonlyMap<number, MediaItem>;
  /** Names the editor's filters in force: a new one sorts the table again. */
  filterKey: string;
  genres: BlindtestGenre[];
  /** A genre as a person reads it: "Rap · Rap US". */
  genreName: (id: string | null | undefined) => string;
  /** Why the row's difficulty is in doubt, for the cell's warning, or null. */
  difficultyDoubt: (item: MediaItem) => string | null;
  /** Rows the server rewrote, which replace the editor's copies. */
  onSaved: (items: MediaItem[]) => void;
  /** The row's buttons: listen, the genre dialog, the media editor. */
  actions: (item: MediaItem) => ReactNode;
}

/** Artist and title, or the work, whichever the round asks for. */
function shapeOf(item: MediaItem): BlindtestGenre['answerShape'] {
  return item.answers.some((answer) => answer.key === 'work') ? 'work' : 'artist-title';
}

function yearOf(item: MediaItem): number | null {
  const year = Number(item.date?.slice(0, 4));
  return Number.isFinite(year) && year > 0 ? year : null;
}

/**
 * The shared catalogue as a table, for an admin: sorted by difficulty, a
 * genre at a time, with the difficulty and the genre edited in the row.
 *
 * The list beside it is built to reorder a playlist, which the catalogue never
 * needs: it is dealt by difficulty, not in order. What a curator does there is
 * read a genre from easiest to hardest and fix the numbers that are off, which
 * took a dialog or a trip to the media editor per row.
 *
 * Every edit is saved at once, on its own route, and has nothing to do with
 * the playlist's Save button: the catalogue's rows are its contents, not its
 * order. The order shown is frozen while editing: a row whose number or genre
 * changes stays where it was, so it can be checked, until the sort or a filter
 * changes. One that no longer matches is greyed rather than taken away.
 */
export function CatalogueTable({
  rows,
  byId,
  filterKey,
  genres,
  genreName,
  difficultyDoubt,
  onSaved,
  actions
}: CatalogueTableProps) {
  const t = useT();
  const [sort, setSort] = useState<SortKey>('difficulty');
  const [dir, setDir] = useState<SortDir>('asc');
  const [min, setMin] = useState('');
  const [max, setMax] = useState('');
  /** A number or genre on its way to the server, shown in its place meanwhile. */
  const [pendingDifficulty, setPendingDifficulty] = useState<ReadonlyMap<number, number>>(() => new Map());
  const [pendingGenre, setPendingGenre] = useState<ReadonlyMap<number, string>>(() => new Map());
  /** Rows saved from this table since it opened, and rows whose last save failed. */
  const [edited, setEdited] = useState<ReadonlySet<number>>(() => new Set());
  const [failed, setFailed] = useState<ReadonlySet<number>>(() => new Set());
  const listRef = useRef<HTMLTableSectionElement>(null);

  function sortedIds(): number[] {
    const low = min.trim() === '' ? null : Number(min);
    const high = max.trim() === '' ? null : Number(max);
    const ranged =
      low === null && high === null
        ? rows
        : rows.filter((item) => {
            const rating = mediaDifficulty(item);
            if (rating === null) return false;
            return (low === null || rating >= low) && (high === null || rating <= high);
          });

    // The keys once per row, not once per comparison: the catalogue is tens of thousands.
    const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
    const keyed = ranged.map((item) => ({
      id: item.id,
      title: item.title,
      difficulty: mediaDifficulty(item),
      genre: genreName(item.category),
      year: yearOf(item)
    }));
    const sign = dir === 'asc' ? 1 : -1;
    /** Rows with no number go last whichever way the column is sorted. */
    const numeric = (left: number | null, right: number | null) => {
      if (left === null || right === null) return left === right ? 0 : left === null ? 1 : -1;
      return (left - right) * sign;
    };
    keyed.sort((left, right) => {
      const byTitle = collator.compare(left.title, right.title);
      if (sort === 'difficulty') return numeric(left.difficulty, right.difficulty) || byTitle;
      if (sort === 'year') return numeric(left.year, right.year) || byTitle;
      if (sort === 'genre') {
        return (
          collator.compare(left.genre, right.genre) * sign ||
          numeric(left.difficulty, right.difficulty) * sign ||
          byTitle
        );
      }
      return byTitle * sign;
    });
    return keyed.map((entry) => entry.id);
  }

  // Sorted again only when the sort or a filter changes, never on an edit: see above.
  const orderKey = `${filterKey}|${sort}|${dir}|${min}|${max}`;
  const [frozen, setFrozen] = useState(() => ({ key: orderKey, ids: sortedIds() }));
  let ids = frozen.ids;
  if (frozen.key !== orderKey) {
    ids = sortedIds();
    setFrozen({ key: orderKey, ids });
  }

  const shown = ids.map((id) => byId.get(id)).filter((item): item is MediaItem => item !== undefined);
  const matching = new Set(rows.map((item) => item.id));
  const paged = usePaged(shown, TABLE_PAGE_SIZE, orderKey);

  const genreById = new Map(genres.map((genre) => [genre.id, genre]));

  function sortBy(key: SortKey) {
    if (sort === key) {
      setDir(dir === 'asc' ? 'desc' : 'asc');
    } else {
      setSort(key);
      setDir('asc');
    }
  }

  function settle(id: number, ok: boolean) {
    setEdited((current) => (ok ? new Set(current).add(id) : current));
    setFailed((current) => {
      const next = new Set(current);
      if (ok) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function saveDifficulty(item: MediaItem, difficulty: number) {
    setPendingDifficulty((current) => new Map(current).set(item.id, difficulty));
    try {
      const { item: saved } = await api.blindtestSetDifficulty(item.id, difficulty);
      onSaved([saved]);
      settle(item.id, true);
    } catch {
      settle(item.id, false);
    } finally {
      setPendingDifficulty((current) => {
        const next = new Map(current);
        next.delete(item.id);
        return next;
      });
    }
  }

  /**
   * The row's own genre. Its other genres stay as they are: those, and moving
   * every song by the artist, are the genre dialog's, behind the tag button.
   */
  async function saveGenre(item: MediaItem, genreId: string) {
    setPendingGenre((current) => new Map(current).set(item.id, genreId));
    try {
      const { moved } = await api.blindtestSetGenre(item.id, genreId);
      onSaved(moved);
      settle(item.id, true);
    } catch {
      settle(item.id, false);
    } finally {
      setPendingGenre((current) => {
        const next = new Map(current);
        next.delete(item.id);
        return next;
      });
    }
  }

  /** The genres a row can be filed under: its answers' shape, eras left to the dialog. */
  function genreOptions(item: MediaItem): { value: string; label: string }[] {
    const shape = shapeOf(item);
    const options = genres
      .filter((genre) => !genre.facet && genre.answerShape === shape)
      .map((genre) => ({ value: genre.id, label: genreName(genre.id) }));
    if (item.category && !options.some((option) => option.value === item.category)) {
      options.unshift({ value: item.category, label: genreName(item.category) });
    }
    return options;
  }

  function header(key: SortKey, className?: string) {
    const active = sort === key;
    return (
      <th className={className} aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'} scope="col">
        <button type="button" className="cat-sort" onClick={() => sortBy(key)}>
          {t(msg(SORT_LABELS[key]))}
          <span className="cat-sort-arrow" aria-hidden="true">
            {active ? (dir === 'asc' ? '▲' : '▼') : ''}
          </span>
        </button>
      </th>
    );
  }

  return (
    <>
      <div className="cat-toolbar">
        <div className="cat-range" role="group" aria-label={t(msg('ple.table.range'))}>
          <span className="filters-label">{t(msg('ple.table.range'))}</span>
          <Input
            type="number"
            inputMode="numeric"
            min={0}
            max={100}
            value={min}
            placeholder="0"
            aria-label={t(msg('ple.table.rangeFrom'))}
            onChange={(event) => setMin(event.target.value)}
          />
          <span aria-hidden="true">–</span>
          <Input
            type="number"
            inputMode="numeric"
            min={0}
            max={100}
            value={max}
            placeholder="100"
            aria-label={t(msg('ple.table.rangeTo'))}
            onChange={(event) => setMax(event.target.value)}
          />
        </div>
        <span className="pl-panel-count">{t(msg('ple.table.count', { count: shown.length }))}</span>
        <p className="field-hint cat-hint">{t(msg('ple.table.hint'))}</p>
      </div>

      {shown.length === 0 ? (
        <p className="pl-panel-empty">{t(msg('ple.noMatchInPlaylist'))}</p>
      ) : (
        <div className="cat-table-wrap">
          <table className="cat-table">
            <thead>
              <tr>
                <th scope="col" className="cat-rank" title={t(msg('ple.table.rankHint'))}>
                  {t(msg('ple.table.rank'))}
                </th>
                {header('difficulty')}
                {header('title', 'cat-title')}
                {header('genre')}
                {header('year')}
                <th scope="col">
                  <span className="visually-hidden">{t(msg('ple.table.actions'))}</span>
                </th>
              </tr>
            </thead>
            <tbody ref={listRef}>
              {paged.pageItems.map((item, index) => {
                const also = alsoInOf(item.payload)
                  .filter((id) => id !== item.category)
                  .map((id) => genreById.get(id)?.label ?? id);
                const stale = !matching.has(item.id);
                const byHand = (item.payload as { difficultyBy?: unknown } | null)?.difficultyBy === 'human';
                const genreSaving = pendingGenre.get(item.id);
                return (
                  <tr
                    key={item.id}
                    className={`cat-row${stale ? ' is-stale' : ''}${edited.has(item.id) ? ' is-edited' : ''}`}
                    title={stale ? t(msg('ple.table.stale')) : undefined}
                  >
                    <td className="cat-rank">{paged.start + index + 1}</td>
                    <td className="cat-difficulty-cell">
                      <DifficultyCell
                        // Remounted when the saved number changes, so a stale draft never outlives it.
                        key={`${item.id}:${mediaDifficulty(item) ?? ''}`}
                        title={item.title}
                        value={pendingDifficulty.get(item.id) ?? mediaDifficulty(item)}
                        saving={pendingDifficulty.has(item.id)}
                        failed={failed.has(item.id)}
                        doubt={difficultyDoubt(item)}
                        onCommit={(difficulty) => void saveDifficulty(item, difficulty)}
                      />
                      {byHand && (
                        <span className="cat-by" title={t(msg('ple.table.byHandHint'))}>
                          {t(msg('ple.table.byHand'))}
                        </span>
                      )}
                    </td>
                    <td className="cat-title">
                      <span className="cat-title-text">{item.title}</span>
                    </td>
                    <td>
                      <select
                        className="input cat-genre"
                        value={genreSaving ?? item.category ?? ''}
                        disabled={genreSaving !== undefined}
                        aria-label={t(msg('ple.table.genreOf', { title: item.title }))}
                        onChange={(event) => {
                          if (event.target.value && event.target.value !== item.category) {
                            void saveGenre(item, event.target.value);
                          }
                        }}
                      >
                        {!item.category && <option value="">{genreName(null)}</option>}
                        {genreOptions(item).map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                      {also.length > 0 && <span className="cat-sub">+ {also.join(', ')}</span>}
                    </td>
                    <td className="cat-year">{yearOf(item) ?? ''}</td>
                    <td className="cat-actions">{actions(item)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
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
    </>
  );
}

/**
 * A difficulty typed in place: saved on Enter or on leaving the box, left as
 * it was on Escape or when blank. Enter goes on to the next row's box, and
 * Shift+Enter to the one before, so a genre can be gone through from the keyboard.
 */
function DifficultyCell({
  title,
  value,
  saving,
  failed,
  doubt,
  onCommit
}: {
  title: string;
  value: number | null;
  saving: boolean;
  failed: boolean;
  doubt: string | null;
  onCommit: (difficulty: number) => void;
}) {
  const t = useT();
  const [draft, setDraft] = useState<string | null>(null);
  /** Set by Escape, read by the blur it causes, which must not save. */
  const cancelled = useRef(false);

  const text = draft ?? (value === null ? '' : String(value));
  const number = Number(text);
  const invalid = draft !== null && draft.trim() !== '' && (!Number.isInteger(number) || number < 0 || number > 100);

  function commit() {
    if (cancelled.current || draft === null) {
      cancelled.current = false;
      setDraft(null);
      return;
    }
    setDraft(null);
    if (draft.trim() === '' || invalid || number === value) return;
    onCommit(number);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape') {
      cancelled.current = true;
      event.currentTarget.blur();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const row = event.currentTarget.closest('tr');
      const next = event.shiftKey ? row?.previousElementSibling : row?.nextElementSibling;
      const target = next?.querySelector<HTMLInputElement>('input.cat-difficulty');
      // Moving the focus blurs this box, which saves it.
      if (target) {
        target.focus();
        target.select();
      } else {
        event.currentTarget.blur();
      }
    }
  }

  const warning = failed ? t(msg('ple.table.failed')) : doubt;
  return (
    <input
      type="number"
      inputMode="numeric"
      min={0}
      max={100}
      step={1}
      className={`input cat-difficulty${saving ? ' is-saving' : ''}${doubt && !failed ? ' is-doubt' : ''}`}
      value={text}
      aria-label={t(msg('ple.table.difficultyOf', { title }))}
      aria-invalid={invalid || failed}
      title={warning ?? undefined}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={onKeyDown}
    />
  );
}
