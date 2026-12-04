/* eslint-disable no-console -- a CLI's output is its interface */
import { readFileSync } from 'node:fs';

import { closeDb } from '../db/index.js';
import type { ChartSide, RequestedSong, SkippedSongReason } from '../services/blindtest-seeds.js';
import { catalogue } from '../services/catalogue-service.js';
import { songList } from './song-list.js';

/**
 * Asks for songs by artist and title, without Deezer, as a queue.
 *
 * An artist request takes the artist's top tracks from Deezer, so it brings
 * nothing of an artist Deezer does not know (R. Kelly's own catalogue is not
 * there), nor a hit that is not among its artist's top tracks. This files the
 * songs of a list instead, each as a requested hit in its artist's genre (else
 * pop, or French chanson for a French song sung in French), one request a genre.
 *
 * They join the queue of listed songs, after what is already in it, and the
 * nights work through it strictly in its order, whatever the genre
 * (`queueOrder`): each song looked up when Wikidata or its artist's channel has
 * its video, else searched, `BLINDTEST_REQUEST_SEARCHES` YouTube searches a
 * night. What an admin asks from the page goes first. The night of the monthly
 * refresh runs the refresh first and gives the queue only what is left of the
 * day's searches.
 *
 *   pnpm --filter back blindtest:request-songs songs.json                 # what would be asked
 *   pnpm --filter back blindtest:request-songs songs.json --write --name "Charts 1960-2026"
 *   node back/dist/cli/blindtest-request-songs.js songs.json ...          # in the container, from /app
 *
 * The list is JSON, either songs (`[{ "artist", "title", "year"?, "side"? }]`),
 * queued in its order, or chart rows (`[{ "songName", "artistName",
 * "dateTop50", "positionInTop50", "isInKune", "chart"? }]`, `chart` "US" or
 * "FR"), queued every year's No. 1 first, then every year's No. 2, and so on
 * (see `yearlyRanks`), leaving out the ones marked `isInKune`; `--ranks 1-25`
 * keeps each year's top 25, and `--ranks 26-50` asks for the next ones later.
 * Songs the catalogue holds, or that wait on another request, are left out
 * either way.
 */

interface Options {
  file: string;
  write: boolean;
  limit: number;
  name: string;
  genreId: string | undefined;
  side: ChartSide | undefined;
  ranks: { from: number; to: number } | undefined;
}

const USAGE =
  'usage: blindtest-request-songs <list.json> [--write] [--limit <n>] [--ranks <from>-<to>] [--name <label>] [--genre <id>] [--side world|france]';

function parseOptions(argv: string[]): Options {
  const options: Options = {
    file: '',
    write: false,
    limit: Number.POSITIVE_INFINITY,
    name: 'Titres demandés',
    genreId: undefined,
    side: undefined,
    ranks: undefined
  };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index] ?? '';
    if (flag === '--write') options.write = true;
    else if (flag === '--limit') options.limit = Number(argv[++index]);
    else if (flag === '--name') options.name = argv[++index] ?? '';
    else if (flag === '--genre') options.genreId = argv[++index];
    else if (flag === '--ranks') {
      const [, from, to] = /^(\d+)-(\d+)$/.exec(argv[++index] ?? '') ?? [];
      if (!from || !to || Number(from) < 1 || Number(from) > Number(to)) fail('--ranks takes two ranks, like 1-25');
      options.ranks = { from: Number(from), to: Number(to) };
    } else if (flag === '--side') {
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

async function main(): Promise<void> {
  const options = parseOptions(process.argv.slice(2));
  let songs: RequestedSong[];
  try {
    songs = songList(JSON.parse(readFileSync(options.file, 'utf8')), {
      side: options.side,
      ranks: options.ranks
    }).slice(0, options.limit);
  } catch (error) {
    fail(`${options.file}: ${error instanceof Error ? error.message : String(error)}`);
  }
  console.log(`${songs.length} songs to ask for, from ${options.file}. The first in the queue:`);
  for (const [index, song] of songs.slice(0, 12).entries()) {
    console.log(`  ${index + 1}. ${song.artist} - ${song.title} (${song.year ?? '?'})`);
  }

  const result = await catalogue.requestSongs(songs, {
    name: options.name,
    side: options.side,
    genreId: options.genreId,
    userId: null,
    dryRun: !options.write,
    queue: true
  });
  if (!result.ok) fail(`not a genre songs can be asked in: ${options.genreId ?? ''}`);

  const total = result.planned.reduce((sum, { songs: stored }) => sum + stored.length, 0);
  console.log(`\n${options.write ? 'Asked for' : 'Would ask for'} ${total} songs:`);
  for (const { genreId, songs: stored } of [...result.planned].sort(
    (left, right) => right.songs.length - left.songs.length
  )) {
    const examples = stored.slice(0, 5).map((song) => `${song.artist} - ${song.title}`);
    console.log(`  ${genreId}: ${stored.length}  (${examples.join('; ')})`);
  }
  const skipped = new Map<SkippedSongReason, string[]>();
  for (const { song, reason } of result.skipped) {
    skipped.set(reason, [...(skipped.get(reason) ?? []), `${song.artist} - ${song.title}`]);
  }
  for (const [reason, names] of skipped) {
    console.log(`left out, ${reason}: ${names.length}  (${names.slice(0, 5).join('; ')})`);
  }
  if (options.write) {
    console.log(
      `\n${result.requests.length} requests made, one a genre, queued after what was already queued. ` +
        'The nights take them from the top of the list; the admin requests page shows how far they are.'
    );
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
