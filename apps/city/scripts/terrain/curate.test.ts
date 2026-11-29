import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { removeSpikes, removeStructures } from './curate.ts';
import { deckWalls, findWalls, joinWalls, shapeWalls } from './walls.ts';
import { replayStrokes } from './strokes.ts';

const SIZE = 120;
const grid = (z: (e: number, n: number) => number) => {
  const H = new Float32Array(SIZE * SIZE);
  for (let n = 0; n < SIZE; n++) for (let e = 0; e < SIZE; e++) H[n * SIZE + e] = z(e, n);
  return H;
};
const square = (x0: number, y0: number, x1: number, y1: number) => ({
  properties: { nature: 'Réservoir industriel' },
  geometry: { type: 'Polygon', coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]] }
});

describe('curation', () => {
  it('fills a structure the ground model kept from the ground around it', () => {
    // A slope with a 12 m block standing on it between 40 and 70 m.
    const slope = (e: number) => 1 + 0.02 * e;
    const H = grid((e, n) => slope(e) + (e >= 40 && e <= 70 && n >= 40 && n <= 70 ? 12 : 0));
    const found = removeStructures(H, SIZE, [{ layer: 'reservoir', feature: square(40, 40, 70, 70) }], 0, 0, 1.5);
    assert.equal(found.length, 1);
    assert.ok(Math.abs(H[55 * SIZE + 55]! - slope(55)) < 0.05, `${H[55 * SIZE + 55]}`);
    // A footprint whose ground is the ground around it is left alone.
    const flat = grid(() => 2);
    assert.equal(removeStructures(flat, SIZE, [{ layer: 'reservoir', feature: square(40, 40, 70, 70) }], 0, 0, 1.5).length, 0);
  });

  it('moves a quay onto the drop the LiDAR sees, and squares the ground off', () => {
    // Quay top +5 east of e = 60, bed -10 west of it; IGN's line is 3 m off, at e = 63.
    const H = grid((e) => (e >= 60 ? 5 : -10));
    const line = { properties: { nature: 'Quai' }, geometry: { type: 'LineString', coordinates: [[63, 20], [63, 100]] } };
    const walls = findWalls(H, SIZE, [line], 0, 0, 1.2, 5);
    assert.equal(walls.length, 1);
    const p = walls[0]!.points[10]!;
    assert.ok(Math.abs(p.e - 59.5) <= 1, `${p.e}`);
    assert.ok(Math.abs(p.top - 5) < 0.01 && Math.abs(p.foot + 10) < 0.01);
    shapeWalls(H, SIZE, walls, [], 3, 0);
    assert.equal(H[50 * SIZE + 62], 5);
    assert.equal(H[50 * SIZE + 57], -10);
  });

  it('joins walls that carry on from one another across a short gap', () => {
    // One quay along e = 60, broken between n = 50 and n = 54.
    const H = grid((e) => (e >= 60 ? 5 : -10));
    const piece = (n0: number, n1: number) => ({ properties: { nature: 'Quai' }, geometry: { type: 'LineString', coordinates: [[60, n0], [60, n1]] } });
    const walls = findWalls(H, SIZE, [piece(10, 50), piece(54, 100)], 0, 0, 1.2, 5);
    assert.equal(walls.length, 2);
    const { walls: joined, joined: count } = joinWalls(walls, 5);
    assert.equal(count, 1);
    assert.equal(joined.length, 1);
    // No gap left wider than the 2 m spacing.
    const pts = joined[0]!.points;
    for (let k = 0; k + 1 < pts.length; k++) assert.ok(Math.hypot(pts[k + 1]!.e - pts[k]!.e, pts[k + 1]!.n - pts[k]!.n) <= 2.01);
  });

  it('decks a narrow pier between two quays, levelled at their tops', () => {
    // A pier 6 m wide (e = 57 to 63) at +4, water either side.
    const H = grid((e) => (e >= 57 && e <= 63 ? 4 : -10));
    const side = (e: number) => ({ properties: { nature: 'Quai' }, geometry: { type: 'LineString', coordinates: [[e, 10], [e, 100]] } });
    const walls = findWalls(H, SIZE, [side(57), side(63)], 0, 0, 1.2, 2);
    assert.equal(walls.length, 2);
    const decks = deckWalls(walls, 5, 1.5, 0, 3.44);
    assert.ok(decks.length > 20, `${decks.length}`);
    for (const d of decks) for (const [, , h] of d) assert.ok(Math.abs(h - 4) < 0.1, `${h}`);
  });

  it('smooths a lone spike unless it was shaped on purpose', () => {
    const H = grid(() => 3);
    H[50 * SIZE + 50] = 9;
    H[20 * SIZE + 20] = -6;
    const found = removeSpikes(H, SIZE, 2.5, (i) => i === 20);
    assert.equal(found.length, 1);
    assert.equal(H[50 * SIZE + 50], 3);
    assert.equal(H[20 * SIZE + 20], -6);
  });
});

describe('strokes', () => {
  it('replays a flatten, a raise and a restore', () => {
    const H = grid((e) => 0.05 * e);
    replayStrokes(H, SIZE, [
      { tool: 'flatten', level: 4, dabs: [60, 60, 10, 1] },
      { tool: 'raise', dabs: [30, 30, 8, 2] }
    ]);
    assert.ok(Math.abs(H[60 * SIZE + 60]! - 4) < 1e-6);
    assert.ok(Math.abs(H[30 * SIZE + 30]! - (0.05 * 30 + 2)) < 1e-6);
    // Restore brings back the ground from before any stroke of the same replay.
    const G = grid((e) => 0.05 * e);
    replayStrokes(G, SIZE, [
      { tool: 'flatten', level: 4, dabs: [60, 60, 10, 1] },
      { tool: 'restore', dabs: [60, 60, 10, 1] }
    ]);
    assert.ok(Math.abs(G[60 * SIZE + 60]! - 0.05 * 60) < 1e-6);
  });
});
