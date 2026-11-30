#!/usr/bin/env node
/**
 * Everything the city needs, in one command, from a fresh clone:
 *
 *   node apps/city/scripts/setup.mjs          (or: pnpm city:setup, once pnpm is there)
 *
 * 1. Checks Node (22 or later) and gets pnpm through corepack if it is missing.
 * 2. Says if the machine is short of disk (about 3 GB) or memory (the build wants 12 GB).
 * 3. Installs the workspace's packages from the lockfile.
 * 4. Downloads the terrain's sources (IGN LiDAR, EMODnet, BD TOPO, the aerial photo), skipping
 *    what is already there: about 1.5 GB the first time.
 * 5. Builds the terrain (about 2 minutes), unless it is built already.
 *
 * Options: --rebuild builds the terrain again even if it is there; --no-build stops after the
 * download; --dev starts the viewer at the end (http://localhost:5180).
 *
 * Plain Node, no packages: it has to run before anything is installed.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, statfsSync } from 'node:fs';
import { totalmem } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = path.resolve(app, '../..');
const args = new Set(process.argv.slice(2));
const PNPM = '10.30.0';

const say = (text) => console.log(`\n\x1b[1m▸ ${text}\x1b[0m`);
const fail = (text) => {
  console.error(`\n\x1b[31m✖ ${text}\x1b[0m`);
  process.exit(1);
};
/** Runs a command in the repo, its output shown; stops everything if it fails. */
const run = (command, cwd = root) => {
  console.log(`  $ ${command}`);
  const r = spawnSync(command, { cwd, stdio: 'inherit', shell: true });
  if (r.status !== 0) fail(`${command} failed (exit ${r.status ?? r.signal})`);
};
const works = (command) => spawnSync(command, { cwd: root, stdio: 'ignore', shell: true }).status === 0;

say('Node');
const major = Number(process.versions.node.split('.')[0]);
if (major < 22) fail(`Node ${process.versions.node}: the city needs Node 22 or later (https://nodejs.org).`);
console.log(`  Node ${process.versions.node}`);

say('pnpm');
let pnpm = 'pnpm';
if (!works('pnpm --version')) {
  console.log('  pnpm is not installed: enabling it through corepack (it comes with Node).');
  if (works('corepack enable') && works(`corepack prepare pnpm@${PNPM} --activate`) && works('pnpm --version')) pnpm = 'pnpm';
  else if (works(`npx --yes pnpm@${PNPM} --version`)) pnpm = `npx --yes pnpm@${PNPM}`;
  else fail(`Could not get pnpm. Install it (https://pnpm.io/installation), then run this again.`);
}
console.log(`  ${pnpm} ${spawnSync(`${pnpm} --version`, { cwd: root, shell: true, encoding: 'utf8' }).stdout.trim()}`);

say('Room');
try {
  const fs = statfsSync(app);
  const free = (fs.bavail * fs.bsize) / 1e9;
  console.log(`  ${free.toFixed(0)} GB free on disk, ${(totalmem() / 1e9).toFixed(0)} GB of memory`);
  if (free < 3) console.warn('  \x1b[33mUnder 3 GB free: the downloads take about 1.5 GB and the build writes more.\x1b[0m');
} catch {
  console.log(`  ${(totalmem() / 1e9).toFixed(0)} GB of memory`);
}
if (totalmem() < 12e9) console.warn('  \x1b[33mUnder 12 GB of memory: the terrain build may run out. Close what you can.\x1b[0m');

say('Packages');
run(`${pnpm} install --frozen-lockfile`);

say('Terrain sources (skips what is already downloaded)');
run(`${pnpm} --filter city terrain:fetch`);

const pack = path.join(app, 'public/terrain/saint-nazaire.terrain');
if (args.has('--no-build')) say('Terrain build skipped (--no-build)');
else if (existsSync(pack) && !args.has('--rebuild')) say('Terrain already built (--rebuild builds it again)');
else {
  say('Terrain build');
  run(`${pnpm} --filter city terrain:build`);
}

say('Ready');
console.log(`  Start the viewer: ${pnpm} --filter city dev   → http://localhost:5180`);
if (args.has('--dev')) run(`${pnpm} --filter city dev`);
