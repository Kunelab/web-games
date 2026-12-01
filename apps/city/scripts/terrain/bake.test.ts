import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { applyBaked, BakedEdits, type BakedTile, N, STEP, TILE } from './bake.ts';

const SIZE = 256;

/** Real ground: a 2 m slope east plus 30 cm of 1 m detail. */
const real = (e: number, n: number) => 2 + 0.01 * e + 0.3 * Math.sin(e * 2.1) * Math.cos(n * 1.7);
const smooth = (e: number) => 2 + 0.01 * e;

/** A baked tile, every 2 m: what the edit adds, how much of the real ground it keeps, its reference. */
function tile(tx: number, ty: number, f: (e: number, n: number) => { d: number; keep: number }): BakedTile {
  const t: BakedTile = { tx, ty, d: new Float32Array(N * N), keep: new Float32Array(N * N), ref: new Float32Array(N * N) };
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const e = tx * TILE + i * STEP;
      const n = ty * TILE + j * STEP;
      const v = f(e, n);
      t.d[j * N + i] = v.d;
      t.keep[j * N + i] = v.keep;
      t.ref[j * N + i] = smooth(e);
    }
  }
  return t;
}

/** The real ground with the tile applied, through the file format. */
function bake(t: BakedTile): Float32Array {
  const baked = new BakedEdits('test');
  baked.tiles.set(baked.key(t.tx, t.ty), t);
  const again = BakedEdits.decode(baked.encode(), 'test');
  const H = new Float32Array(SIZE * SIZE);
  for (let n = 0; n < SIZE; n++) for (let e = 0; e < SIZE; e++) H[n * SIZE + e] = real(e, n);
  applyBaked(again, H, SIZE);
  return H;
}

describe('bake', () => {
  it('keeps a flattened level flat, without the real detail', () => {
    // Flattened to +5 m across tile (1, 1): nothing of the real ground kept, the reference made up to 5.
    const H = bake(tile(1, 1, (e) => ({ d: 5 - smooth(e), keep: 0 })));
    for (const [e, n] of [[70, 70], [96, 100], [120, 90]] as const) assert.ok(Math.abs(H[n * SIZE + e]! - 5) < 0.03, `${H[n * SIZE + e]}`);
    // Outside the tile, the real ground.
    assert.ok(Math.abs(H[30 * SIZE + 30]! - real(30, 30)) < 1e-6);
  });

  it('moves raised ground with its real detail', () => {
    const H = bake(tile(1, 1, () => ({ d: 2, keep: 1 })));
    for (const [e, n] of [[70, 70], [96, 100]] as const) assert.ok(Math.abs(H[n * SIZE + e]! - real(e, n) - 2) < 0.03);
  });

  it('moves its tiles onto a grid that starts from another corner', () => {
    const baked = new BakedEdits('test', { x: 1000 + 3 * TILE, y: 2000 + 5 * TILE });
    const t = tile(1, 1, () => ({ d: 2, keep: 1 }));
    baked.tiles.set(baked.key(1, 1), t);
    const moved = BakedEdits.decode(baked.encode(), 'test', { x: 1000, y: 2000 });
    assert.deepEqual(moved.moved, { dx: 3, dy: 5 });
    assert.deepEqual([...moved.tiles.values()].map((m) => `${m.tx},${m.ty}`), ['4,6']);
    // Read back from its own corner, nothing moves.
    assert.equal(BakedEdits.decode(baked.encode(), 'test', { x: 1000 + 3 * TILE, y: 2000 + 5 * TILE }).moved, null);
  });

  it('stores a tile every 2 m, both edges included', () => {
    assert.equal(N, TILE / 2 + 1);
  });
});
