/* eslint-disable no-console -- a CLI's output is its interface */
import { readFileSync } from 'node:fs';

import { closeDb } from '../db/index.js';
import {
  REQUEST_SONGS_LIST_MAX,
  type ChartSide,
  type RequestedSong,
  type SkippedSongReason
} from '../services/blindtest-seeds.js';
import { catalogue } from '../services/catalogue-service.js';

/**
 * Asks for songs by artist and title, without Deezer.
 *
 * An artist request takes the artist's top tracks from Deezer, so it brings
 * nothing of an artist Deezer does not know (R. Kelly's own catalogue is not
 * there), nor a hit that is not among its artist's top tracks. This files the
 * songs of a list instead, each as a requested hit in its artist's genre (else
 * pop, or French chanson for a French song). The next fill finds each one's
 * video, Wikidata's or the artist's channel's for free, else by a YouTube
 * search out of the day's budget, and files it like any requested song.
 *
 *   pnpm --filter back blindtest:request-songs songs.json                 # what would be asked
 *   pnpm --filter back blindtest:request-songs songs.json --write --limit 300 --name "Billboard 1960-2026"
 *   node dist/cli/blindtest-request-songs.js songs.json ...               # in the container
 *
 * The list is JSON, either songs (`[{ "artist", "title", "year"?, "side"? }]`)
 * or chart rows (`[{ "songName", "artistName", "dateTop50", "positionInTop50",
 * "isInKune", "chart"? }]`, `chart` "US" or "FR"). Chart rows are taken once a
 * song, the longest charted first, leaving out the ones marked `isInKune`; a
 * song's year is the one it first charted. Songs the catalogue holds, or that
 * wait on another request, are left out either way.
 */

interface Options {
  file: string;
  write: boolean;
  limit: number;
  name: string;
  genreId: string | undefined;
  side: ChartSide | undefined;
}

const USAGE =
  'usage: blindtest-request-songs <list.json> [--write] [--limit <n>] [--name <label>] [--genre <id>] [--side world|france]';

function parseOptions(argv: string[]): Options {
  const options: Options = {
    file: '',
    write: false,
    limit: Number.POSITIVE_INFINITY,
    name: 'Titres demandés',
    genreId: undefined,
    side: undefined
  };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index] ?? '';
    if (flag === '--write') options.write = true;
    else if (flag === '--limit') options.limit = Number(argv[++index]);
    else if (flag === '--name') options.name = argv[++index] ?? '';
    else if (flag === '--genre') options.genreId = argv[++index];
    else if (flag === '--side') {
      const side = argv[++index];
      if (side !== 'world' && side !== 'france') fail('--side takes world or france');
      options.side = side;
    } else if (!flag.startsWith('--') && !options.file) options.file = flag;
    else fail(USAGE);
  }
  if (!options.file) fail(USAGE);
  if (options.limit !== Number.POSITIVE_INFINITY && (!Number.isInteger(options.limit) || options.limit < 1)) {
    fail('--limit takes a positive whole number');
  }
  if (!options.name.trim()) fail('--name takes a label');
  return options;
}

function fail(message: string): never {
  console.error(message);
  process.exit(2);
}

/** A song of the list, with where it falls back to and how much it charted. */
interface Listed {
  song: RequestedSong;
  side: ChartSide;
  /** Months in a chart, for the order: the most first. */
  months: number;
  best: number;
}

/** The words charts print with stars, for a room that has to type them. */
const CENSORED = ['motherfucker', 'fucking', 'fuckin', 'fucked', 'fuck', 'bitches', 'bitch', 'shit', 'niggas', 'nigga', 'pussy', 'dick', 'ass'];

function uncensored(text: string): string {
  return text.replace(/[a-z]*\*+[a-z*]*/gi, (word) => {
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
      uncensored(side.replace(/\s*\((?:[^()]*\s)?(?:from|theme from)\s+"[^"]*"[^()]*\)/gi, '').replace(/\s+/g, ' ').trim())
    )
    .filter(Boolean);
}

function readList(file: string, side: ChartSide | undefined): Listed[] {
  const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (!Array.isArray(raw)) fail(`${file} is not a JSON array`);
  const rows = raw as Record<string, unknown>[];
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  const sideOf = (value: unknown): ChartSide =>
    side ?? (value === 'FR' || value === 'france' ? 'france' : 'world');

  if (rows.every((row) => typeof row.songName === 'string' && typeof row.artistName === 'string')) {
    const songs = new Map<string, Listed>();
    for (const row of rows) {
      if (row.isInKune === true) continue;
      const artist = chartArtist(text(row.artistName));
      const year = Number(text(row.dateTop50).slice(0, 4)) || null;
      const position = typeof row.positionInTop50 === 'number' ? row.positionInTop50 : 99;
      for (const title of chartTitles(text(row.songName))) {
        const key = `${artist.toLowerCase()}::${title.toLowerCase()}`;
        const known = songs.get(key);
        if (known) {
          known.months += 1;
          known.best = Math.min(known.best, position);
          if (year !== null && (known.song.year ?? year) > year) known.song.year = year;
        } else {
          songs.set(key, { song: { artist, title, year }, side: sideOf(row.chart), months: 1, best: position });
        }
      }
    }
    return [...songs.values()].sort((left, right) => right.months - left.months || left.best - right.best);
  }

  return rows
    .filter((row) => text(row.artist).trim() && text(row.title).trim())
    .map((row) => ({
      song: {
        artist: text(row.artist),
        title: text(row.title),
        year: typeof row.year === 'number' ? row.year : null
      },
      side: sideOf(row.side),
      months: 0,
      best: 0
    }));
}

async function main(): Promise<void> {
  const options = parseOptions(process.argv.slice(2));
  const listed = readList(options.file, options.side).slice(0, options.limit);
  console.log(`${listed.length} songs to ask for, from ${options.file}`);

  const byGenre = new Map<string, number>();
  const skipped = new Map<SkippedSongReason, string[]>();
  const examples = new Map<string, string[]>();
  let requests = 0;
  for (const side of ['world', 'france'] as const) {
    const songs = listed.filter((entry) => entry.side === side).map((entry) => entry.song);
    for (let start = 0; start < songs.length; start += REQUEST_SONGS_LIST_MAX) {
      const part = songs.slice(start, start + REQUEST_SONGS_LIST_MAX);
      const parts = Math.ceil(songs.length / REQUEST_SONGS_LIST_MAX);
      const name = parts > 1 ? `${options.name} ${start / REQUEST_SONGS_LIST_MAX + 1}/${parts}` : options.name;
      const result = await catalogue.requestSongs(part, {
        name,
        side,
        genreId: options.genreId,
        userId: null,
        dryRun: !options.write
      });
      if (!result.ok) fail(`not a genre songs can be asked in: ${options.genreId ?? ''}`);
      requests += result.requests.length;
      for (const { genreId, songs: stored } of result.planned) {
        byGenre.set(genreId, (byGenre.get(genreId) ?? 0) + stored.length);
        const shown = examples.get(genreId) ?? [];
        for (const song of stored.slice(0, Math.max(0, 5 - shown.length))) shown.push(`${song.artist} - ${song.title}`);
        examples.set(genreId, shown);
      }
      for (const { song, reason } of result.skipped) {
        skipped.set(reason, [...(skipped.get(reason) ?? []), `${song.artist} - ${song.title}`]);
      }
    }
  }

  const total = [...byGenre.values()].reduce((sum, count) => sum + count, 0);
  console.log(`\n${options.write ? 'Asked for' : 'Would ask for'} ${total} songs:`);
  for (const [genreId, count] of [...byGenre].sort((left, right) => right[1] - left[1])) {
    console.log(`  ${genreId}: ${count}  (${(examples.get(genreId) ?? []).join('; ')})`);
  }
  for (const [reason, songs] of skipped) {
    console.log(`left out, ${reason}: ${songs.length}  (${songs.slice(0, 5).join('; ')})`);
  }
  if (options.write) {
    console.log(`\n${requests} requests made. The next fill finds their videos: run it now from the admin's requests page.`);
  } else {
    console.log('\nDry run: nothing stored. Again with --write to ask for them.');
  }
}

await main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
