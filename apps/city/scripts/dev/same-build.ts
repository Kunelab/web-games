/** Compares the build's outputs with a reference copy: the pack's grids, and the other files byte for byte. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { decodePack } from '../../src/terrain/format.ts';

const ref = process.argv[2]!;
const app = path.resolve(import.meta.dirname, '../..');
const a = decodePack(new Uint8Array(gunzipSync(readFileSync(path.join(ref, 'saint-nazaire.terrain')))));
const b = decodePack(new Uint8Array(gunzipSync(readFileSync(path.join(app, 'public/terrain/saint-nazaire.terrain')))));
let same = true;
for (const k of ['base', 'rough', 'cls', 'blocks', 'scales', 'patches', 'spill', 'body'] as const) {
  const x = a[k];
  const y = b[k];
  let diff = x.length === y.length ? 0 : -1;
  if (diff === 0) for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) diff++;
  if (diff !== 0) same = false;
  console.log(`${k.padEnd(8)} ${diff === 0 ? 'same' : diff < 0 ? `length ${x.length} vs ${y.length}` : `${diff} values differ`}`);
}
for (const f of ['saint-nazaire-walls.bin', 'saint-nazaire-roads.bin']) {
  const x = gunzipSync(readFileSync(path.join(ref, f)));
  const y = gunzipSync(readFileSync(path.join(app, 'public/terrain', f)));
  const eq = Buffer.compare(x, y) === 0;
  if (!eq) same = false;
  console.log(`${f.padEnd(24)} ${eq ? 'same' : 'differs'}`);
}
console.log(same ? 'SAME' : 'DIFFERENT');
