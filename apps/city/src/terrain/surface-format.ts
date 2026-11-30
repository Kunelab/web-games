/**
 * The painted ground types as the last build replayed them (scripts/terrain/strokes.ts,
 * replaySurface), for the viewer: the hand edits' 64 m tiles, only where something was painted,
 * a code every metre (surface.ts), south row first. Each tile as runs of one code: (code, length).
 * Stored with codec.ts; gzipped by the build.
 */
import { Reader, Writer } from './codec.ts';
import { EDIT_TILE } from './edits.ts';

export interface SurfaceTile {
  tx: number;
  ty: number;
  codes: Uint8Array;
}

const MAGIC = 0x4653_4e53; // "SNSF"
const VERSION = 1;
const T2 = EDIT_TILE * EDIT_TILE;

export function encodeSurface(tiles: SurfaceTile[]): Uint8Array {
  const w = new Writer(MAGIC, VERSION).uint(EDIT_TILE).uint(tiles.length);
  for (const t of tiles) {
    w.uint(t.tx).uint(t.ty);
    const runs: number[] = [];
    for (let k = 0; k < T2; ) {
      let end = k + 1;
      while (end < T2 && t.codes[end] === t.codes[k]) end++;
      runs.push(t.codes[k]!, end - k);
      k = end;
    }
    w.uint(runs.length / 2);
    for (const v of runs) w.uint(v);
  }
  return w.finish();
}

export function decodeSurface(bytes: Uint8Array): SurfaceTile[] {
  const r = new Reader(bytes, MAGIC, VERSION, 'surface');
  const tile = r.uint();
  if (tile !== EDIT_TILE) throw new Error(`surface file in tiles of ${tile} m, not ${EDIT_TILE}`);
  return Array.from({ length: r.uint() }, () => {
    const tx = r.uint();
    const ty = r.uint();
    const codes = new Uint8Array(T2);
    let at = 0;
    for (let runs = r.uint(); runs > 0; runs--) {
      const code = r.uint();
      const length = r.uint();
      codes.fill(code, at, Math.min(at + length, T2));
      at += length;
    }
    return { tx, ty, codes };
  });
}
