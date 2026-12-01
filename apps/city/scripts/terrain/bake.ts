/**
 * Hand edits, baked: the viewer's edits (src/terrain/edits.ts, saved as JSON against one pack) are
 * folded into a compact file the build reads every time, terrain-edits/<area>.edits. It is the
 * source of the edits from then on; the pack carries them in its own layers.
 *
 * Every 2 m, in the same 64 m tiles, a baked edit holds three values:
 *
 *   ground = keep × real + (1 − keep) × ref + d
 *
 * `real` is the ground the build makes from the raw data, `ref` a smooth reference (the 8 m base
 * of that ground when the tile was first baked, kept in the file so the edits never move when the
 * build changes), and `d` what the user added. Flattened ground is `keep` 0 and `ref + d` its
 * level; raised or dug ground keeps its real detail and moves by `d`.
 *
 * Stored lightly smoothed (a 1-2-1 blur, then every 2 m), `d` to the centimetre and `keep` in 16
 * levels; `ref`, an 8 m surface, every 8 m (to the centimetre, read back bilinearly, `d` taking
 * up the difference). Each grid is predicted from its neighbours, then gzipped.
 */
import { gunzipSync, gzipSync } from 'node:zlib';

import { joinPlanes, predictMed, splitPlanes } from '../../src/terrain/format.ts';

export const TILE = 64;
export const STEP = 2;
/** Samples per side, both edges included: the last row is the next tile's first. */
export const N = TILE / STEP + 1;
const MAGIC = 0x4445_4e53; // "SNED"
const KEEP_LEVELS = 16;
/** 3: median-edge prediction, zigzag, byte planes, and the corner the tiles count from. */
export const BAKED_FORMAT = 3;
const FORMAT = BAKED_FORMAT;
/** `ref` is stored every REF_STEP samples (8 m): R × R per tile. */
const REF_STEP = 4;
const R = (N - 1) / REF_STEP + 1;

/** `ref` at the 2 m samples, bilinear from its 8 m samples. */
function refFromCoarse(coarse: Float32Array, out: Float32Array): void {
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const u = i / REF_STEP;
      const v = j / REF_STEP;
      const a = Math.min(Math.floor(u), R - 2);
      const b = Math.min(Math.floor(v), R - 2);
      const fu = u - a;
      const fv = v - b;
      const top = coarse[b * R + a]! + (coarse[b * R + a + 1]! - coarse[b * R + a]!) * fu;
      const bottom = coarse[(b + 1) * R + a]! + (coarse[(b + 1) * R + a + 1]! - coarse[(b + 1) * R + a]!) * fu;
      out[j * N + i] = top + (bottom - top) * fv;
    }
  }
}
const OFFSET = -100;

export interface BakedTile {
  tx: number;
  ty: number;
  d: Float32Array;
  keep: Float32Array;
  ref: Float32Array;
}

export class BakedEdits {
  readonly tiles = new Map<number, BakedTile>();
  /** The format the file was read in: older ones are written again in the current one. */
  readFormat = FORMAT;
  /** Set when the file's tiles were counted from another corner and moved onto this one (in tiles). */
  moved: { dx: number; dy: number } | null = null;

  /** `origin`: Lambert-93 metres of the corner tile (0, 0) starts at. */
  constructor(
    readonly area: string,
    readonly origin: { x: number; y: number } = { x: 0, y: 0 }
  ) {}

  key(tx: number, ty: number): number {
    return ty * 4096 + tx;
  }

  get(tx: number, ty: number): BakedTile | undefined {
    return this.tiles.get(this.key(tx, ty));
  }

  /** The baked values at a 1 m sample (area metres), bilinear between the 2 m samples. */
  at(e: number, n: number, out: { d: number; keep: number; ref: number }): boolean {
    const tile = this.get(Math.floor(e / TILE), Math.floor(n / TILE));
    if (!tile) return false;
    const lx = (e - tile.tx * TILE) / STEP;
    const ly = (n - tile.ty * TILE) / STEP;
    const i = Math.min(Math.floor(lx), N - 2);
    const j = Math.min(Math.floor(ly), N - 2);
    const fx = lx - i;
    const fy = ly - j;
    const lerp = (a: Float32Array) => {
      const k = j * N + i;
      const top = a[k]! + (a[k + 1]! - a[k]!) * fx;
      const bottom = a[k + N]! + (a[k + N + 1]! - a[k + N]!) * fx;
      return top + (bottom - top) * fy;
    };
    out.d = lerp(tile.d);
    out.keep = lerp(tile.keep);
    out.ref = lerp(tile.ref);
    return true;
  }

  encode(): Buffer {
    const tiles = [...this.tiles.values()].sort((a, b) => a.ty - b.ty || a.tx - b.tx);
    const header = Buffer.from(
      JSON.stringify({ area: this.area, origin: this.origin, tile: TILE, step: STEP, refStep: REF_STEP * STEP, keepLevels: KEEP_LEVELS, count: tiles.length })
    );
    const coords = new Uint16Array(tiles.length * 2);
    const d = new Uint16Array(tiles.length * N * N);
    const ref = new Uint16Array(tiles.length * R * R);
    const keep = new Uint8Array(tiles.length * N * N);
    const coarse = new Float32Array(R * R);
    const fine = new Float32Array(N * N);
    tiles.forEach((t, k) => {
      coords[2 * k] = t.tx;
      coords[2 * k + 1] = t.ty;
      const tr = new Uint16Array(R * R);
      for (let j = 0; j < R; j++) {
        for (let i = 0; i < R; i++) {
          // Rounded first, so what is read back is what `d` makes up for.
          tr[j * R + i] = Math.round((t.ref[j * REF_STEP * N + i * REF_STEP]! - OFFSET) * 100);
          coarse[j * R + i] = tr[j * R + i]! / 100 + OFFSET;
        }
      }
      refFromCoarse(coarse, fine);
      const td = new Uint16Array(N * N);
      const tk = new Uint8Array(N * N);
      for (let s = 0; s < N * N; s++) {
        const kq = Math.round(Math.min(Math.max(t.keep[s]!, 0), 1) * (KEEP_LEVELS - 1));
        const kept = kq / (KEEP_LEVELS - 1);
        // The ground is keep × real + (1 − keep) × ref + d: with the stored ref and keep, d keeps it.
        const dd = t.d[s]! + (1 - t.keep[s]!) * t.ref[s]! - (1 - kept) * fine[s]!;
        td[s] = Math.round(dd * 100) & 0xffff;
        tk[s] = kq;
      }
      d.set(predictMed(td, N, N, 16, true), k * N * N);
      ref.set(predictMed(tr, R, R, 16, true), k * R * R);
      keep.set(predictMed(tk, N, N, 8, true), k * N * N);
    });
    const head = Buffer.alloc(12);
    head.writeUInt32LE(MAGIC, 0);
    head.writeUInt32LE(FORMAT, 4);
    head.writeUInt32LE(header.length, 8);
    const pad = Buffer.alloc((4 - ((12 + header.length) % 4)) % 4);
    return gzipSync(
      Buffer.concat([head, header, pad, Buffer.from(coords.buffer), Buffer.from(splitPlanes(d)), Buffer.from(splitPlanes(ref)), Buffer.from(keep.buffer)]),
      { level: 9 }
    );
  }

  /**
   * Reads a file, its tiles moved onto `origin`'s grid if they were counted from another corner
   * (the file's own, or `legacy` for a file from before it was written in).
   */
  static decode(file: Buffer, area: string, origin = { x: 0, y: 0 }): BakedEdits {
    const raw = gunzipSync(file);
    const format = raw.readUInt32LE(4);
    if (raw.readUInt32LE(0) !== MAGIC) throw new Error('not a baked edits file');
    if (format !== FORMAT) throw new Error(`baked edits format ${format}: this build reads ${FORMAT}`);
    const length = raw.readUInt32LE(8);
    const header = JSON.parse(raw.subarray(12, 12 + length).toString('utf8')) as {
      area: string;
      origin: { x: number; y: number };
      tile: number;
      step: number;
      keepLevels: number;
      count: number;
    };
    const from = header.origin;
    const dx = (from.x - origin.x) / TILE;
    const dy = (from.y - origin.y) / TILE;
    if (!Number.isInteger(dx) || !Number.isInteger(dy)) throw new Error(`baked edits placed from ${from.x}, ${from.y}: not on this area's ${TILE} m grid`);
    if (header.area !== area || header.tile !== TILE || header.step !== STEP) throw new Error(`baked edits for ${header.area}, tile ${header.tile}, step ${header.step}`);
    let at = 12 + length + ((4 - ((12 + length) % 4)) % 4);
    const take = (bytes: number) => {
      const chunk = raw.buffer.slice(raw.byteOffset + at, raw.byteOffset + at + bytes);
      at += bytes;
      return chunk;
    };
    const count = header.count;
    const coords = new Uint16Array(take(count * 4));
    const d = joinPlanes(new Uint8Array(take(count * N * N * 2)));
    const ref = joinPlanes(new Uint8Array(take(count * R * R * 2)));
    const keep = new Uint8Array(take(count * N * N));
    const out = new BakedEdits(area, origin);
    out.readFormat = format;
    if (dx !== 0 || dy !== 0) out.moved = { dx, dy };
    const coarse = new Float32Array(R * R);
    for (let k = 0; k < count; k++) {
      const s0 = k * N * N;
      const td = predictMed(d.subarray(s0, s0 + N * N), N, N, 16, false) as Uint16Array;
      const tr = predictMed(ref.subarray(k * R * R, (k + 1) * R * R), R, R, 16, false) as Uint16Array;
      const tk = predictMed(keep.subarray(s0, s0 + N * N), N, N, 8, false) as Uint8Array;
      const tile: BakedTile = { tx: coords[2 * k]! + dx, ty: coords[2 * k + 1]! + dy, d: new Float32Array(N * N), keep: new Float32Array(N * N), ref: new Float32Array(N * N) };
      if (tile.tx < 0 || tile.ty < 0) throw new Error(`baked tile ${tile.tx}, ${tile.ty} falls outside the area`);
      for (let s = 0; s < N * N; s++) {
        tile.d[s] = ((td[s]! << 16) >> 16) / 100;
        tile.keep[s] = tk[s]! / (header.keepLevels - 1);
      }
      for (let s = 0; s < R * R; s++) coarse[s] = tr[s]! / 100 + OFFSET;
      refFromCoarse(coarse, tile.ref);
      out.tiles.set(out.key(tile.tx, tile.ty), tile);
    }
    return out;
  }
}

/** Applies the baked edits to a 1 m grid of the real ground (row-major, south row first). */
export function applyBaked(baked: BakedEdits, H: Float32Array, size: number): number {
  const sample = { d: 0, keep: 1, ref: 0 };
  let changed = 0;
  for (const tile of baked.tiles.values()) {
    for (let y = 0; y < TILE; y++) {
      const n = tile.ty * TILE + y;
      if (n >= size) break;
      for (let x = 0; x < TILE; x++) {
        const e = tile.tx * TILE + x;
        if (e >= size) break;
        baked.at(e, n, sample);
        const k = n * size + e;
        const before = H[k]!;
        H[k] = sample.keep * before + (1 - sample.keep) * sample.ref + sample.d;
        if (Math.abs(H[k]! - before) > 0.005) changed++;
      }
    }
  }
  return changed;
}
