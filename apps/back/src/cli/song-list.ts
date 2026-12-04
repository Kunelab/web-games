import type { ChartSide, RequestedSong } from '../services/blindtest-seeds.js';

/** How a list is read: whose fallback genre, and which of a chart's ranks. */
export interface ListOptions {
  /** Every song's side, over the list's own. */
  side?: ChartSide;
  /** Only the songs ranked this high in their best year, both ends included: 1 to 25 is each year's top 25. */
  ranks?: { from: number; to: number };
}

/**
 * The songs of a list to ask for, in the order they should be searched.
 *
 * Either plain songs (`[{ "artist", "title", "year"?, "side"? }]`), taken in
 * the list's order, or chart rows (`[{ "songName", "artistName", "dateTop50",
 * "positionInTop50", "isInKune", "chart"? }]`, `chart` "US" or "FR"), taken
 * once a song and sorted by `yearlyRanks`, leaving out the ones marked
 * `isInKune`. Only chart rows have ranks to keep.
 */
export function songList(raw: unknown, options: ListOptions = {}): RequestedSong[] {
  if (!Array.isArray(raw)) throw new Error('the list is not a JSON array');
  const rows = raw as Record<string, unknown>[];
  const { side } = options;
  if (rows.every((row) => typeof row.songName === 'string' && typeof row.artistName === 'string')) {
    return yearlyRanks(rows.map(chartRow), options);
  }
  if (options.ranks) throw new Error('only a list of chart rows has ranks');
  return rows
    .filter((row) => text(row.artist).trim() && text(row.title).trim())
    .map((row) => ({
      artist: text(row.artist),
      title: text(row.title),
      year: typeof row.year === 'number' ? row.year : null,
      side: side ?? sideOf(row.side)
    }));
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const sideOf = (value: unknown): ChartSide => (value === 'FR' || value === 'france' ? 'france' : 'world');

/** One month of one song in a chart. */
export interface ChartRow {
  artist: string;
  title: string;
  /** `YYYY-MM`. */
  month: string;
  position: number;
  chart: 'US' | 'FR';
  inKune: boolean;
}

function chartRow(row: Record<string, unknown>): ChartRow {
  return {
    artist: text(row.artistName),
    title: text(row.songName),
    month: text(row.dateTop50).slice(0, 7),
    position: typeof row.positionInTop50 === 'number' ? row.positionInTop50 : 50,
    chart: row.chart === 'FR' ? 'FR' : 'US',
    inKune: row.isInKune === true
  };
}

/** The most a song scores in a month: at No. 1 of a top 50. */
const TOP = 51;

/** A song's rank in one chart's year. */
interface Place {
  rank: number;
  year: string;
  chart: 'US' | 'FR';
}

/** Which of two places goes first in the queue: the higher rank, then the earlier year, then the US chart. */
function before(left: Place, right: Place): number {
  return (
    left.rank - right.rank ||
    left.year.localeCompare(right.year) ||
    (left.chart === right.chart ? 0 : left.chart === 'US' ? -1 : 1)
  );
}

/**
 * Chart songs from each year's No. 1 down: every year's No. 1 first, from
 * 1960 on, then every year's No. 2, and so on, so the first nights cover every
 * year's biggest hits before any year's lesser ones.
 *
 * A song's year in a chart is ranked by its months there, each worth more the
 * higher it stood (`TOP` less its position), and it takes its best rank of any
 * year and chart. Within a rank the years go in order, the US chart before the
 * French one. A song on Kune keeps its place in its year, and is left out, and
 * so does one outside `ranks`: its rank is still its year's.
 */
export function yearlyRanks(rows: readonly ChartRow[], { side, ranks }: ListOptions = {}): RequestedSong[] {
  interface Song {
    artist: string;
    title: string;
    first: string;
    charts: Set<'US' | 'FR'>;
    inKune: boolean;
    best: Place | null;
  }
  const songs = new Map<string, Song>();
  /** Each chart's year, its songs' scores. */
  const years = new Map<string, Map<string, { score: number; peak: number; first: string }>>();

  for (const row of rows) {
    const artist = chartArtist(row.artist);
    for (const title of chartTitles(row.title)) {
      const key = `${artist.toLowerCase()}::${title.toLowerCase()}`;
      const song = songs.get(key) ?? { artist, title, first: row.month, charts: new Set(), inKune: false, best: null };
      song.charts.add(row.chart);
      song.inKune ||= row.inKune;
      if (row.month < song.first) song.first = row.month;
      songs.set(key, song);

      const yearKey = `${row.month.slice(0, 4)} ${row.chart}`;
      const year = years.get(yearKey) ?? new Map<string, { score: number; peak: number; first: string }>();
      const seen = year.get(key) ?? { score: 0, peak: TOP, first: row.month };
      seen.score += Math.max(1, TOP - row.position);
      seen.peak = Math.min(seen.peak, row.position);
      if (row.month < seen.first) seen.first = row.month;
      year.set(key, seen);
      years.set(yearKey, year);
    }
  }

  for (const [yearKey, scores] of years) {
    const [year = '', chart = 'US'] = yearKey.split(' ') as [string, 'US' | 'FR'];
    const ranked = [...scores].sort(
      ([, left], [, right]) =>
        right.score - left.score || left.peak - right.peak || left.first.localeCompare(right.first)
    );
    ranked.forEach(([key], index) => {
      const song = songs.get(key);
      if (!song) return;
      const place = { rank: index + 1, year, chart };
      if (!song.best || before(place, song.best) < 0) song.best = place;
    });
  }

  return [...songs.values()]
    .filter((song): song is Song & { best: Place } => !song.inKune && song.best !== null)
    .filter((song) => !ranks || (song.best.rank >= ranks.from && song.best.rank <= ranks.to))
    .sort((left, right) => before(left.best, right.best))
    .map((song) => ({
      artist: song.artist,
      title: song.title,
      year: Number(song.first.slice(0, 4)) || null,
      // A hit of both charts is the world's: only France's own fall back on French chanson.
      side: side ?? (song.charts.has('US') ? 'world' : 'france')
    }));
}

/** The words charts print with stars, for a room that has to type them. */
const CENSORED = [
  'motherfucker',
  'fucking',
  'fuckin',
  'fucked',
  'fuck',
  'bitches',
  'bitch',
  'shit',
  'niggas',
  'nigga',
  'pussy',
  'dick',
  'ass'
];

function uncensored(title: string): string {
  return title.replace(/[a-z]*\*+[a-z*]*/gi, (word) => {
    const pattern = new RegExp(`^${word.replace(/\*/g, '.')}$`, 'i');
    const found = CENSORED.find((candidate) => candidate.length === word.length && pattern.test(candidate));
    if (!found) return word;
    return word[0] === word[0]?.toUpperCase() ? found[0]?.toUpperCase() + found.slice(1) : found;
  });
}

/**
 * A chart's credit as an artist a room can name: its lead, not its guests.
 * "Pitbull Featuring Ke$ha" is Pitbull, "Elvis Presley With The Jordanaires"
 * Elvis Presley, and Billboard's "Bryan Adams/Tina Turner" a duet.
 */
export function chartArtist(credit: string): string {
  return credit
    .replace(/\s+(?:featuring|feat\.?|ft\.?|duet with|with)\s+.*$/i, '')
    .replace(/\s*\/\s*/g, ' & ')
    .trim();
}

/**
 * A chart's title as the songs it names: both sides of a double A-side
 * ("Come Together/Something"), without a film's name ("Gangsta's Paradise
 * (From "Dangerous Minds")") or the stars over a word.
 */
export function chartTitles(title: string): string[] {
  const sides = title.split(/\s*\/\s*/).every((side) => /\p{L}.*\p{L}/u.test(side)) ? title.split(/\s*\/\s*/) : [title];
  return sides
    .map((side) =>
      uncensored(
        side
          .replace(/\s*\((?:[^()]*\s)?(?:from|theme from)\s+"[^"]*"[^()]*\)/gi, '')
          .replace(/\s+/g, ' ')
          .trim()
      )
    )
    .filter(Boolean);
}
