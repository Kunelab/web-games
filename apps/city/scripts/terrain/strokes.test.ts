import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { Stroke } from '../../src/terrain/edits.ts';
import { designRoad } from '../../src/terrain/road-design.ts';
import { SurfaceCode } from '../../src/terrain/surface.ts';
import { moveAll, readStrokes, replayStrokes, replaySurface, writeStrokes } from './strokes.ts';

const SIZE = 256;

describe('strokes', () => {
  it('paints surfaces apart from the heights, the last stroke winning', () => {
    const H = new Float32Array(SIZE * SIZE).fill(3);
    const strokes: Stroke[] = [
      { tool: 'surface', surface: SurfaceCode.Sand, dabs: [100, 100, 10, 1] },
      { tool: 'surface', surface: SurfaceCode.Concrete, dabs: [105, 100, 3, 1] }
    ];
    replayStrokes(H, SIZE, strokes);
    assert.ok(H.every((h) => h === 3), 'paint leaves the ground where it is');
    const tiles = replaySurface(strokes, SIZE);
    const at = (e: number, n: number) => tiles.find((t) => t.tx === Math.floor(e / 64) && t.ty === Math.floor(n / 64))?.codes[(n % 64) * 64 + (e % 64)] ?? 0;
    assert.equal(at(95, 100), SurfaceCode.Sand);
    assert.equal(at(105, 100), SurfaceCode.Concrete);
    assert.equal(at(120, 100), 0);
  });

  it('grades the ground under a road as the viewer did', () => {
    const H = new Float32Array(SIZE * SIZE);
    for (let j = 0; j < SIZE; j++) for (let i = 0; i < SIZE; i++) H[j * SIZE + i] = 2 + Math.sin(i / 5) * 0.8;
    const road = designRoad({ id: 'a', profile: 'nationale', barriers: false, median: 'none', bike: false, stunt: false, maxSlope: 5, corners: [40, 128, 210, 128], joins: {} }, (e) => 2 + Math.sin(e / 5) * 0.8);
    replayStrokes(H, SIZE, [{ tool: 'road', road, dabs: [] }]);
    const under = [60, 90, 120, 150].map((i) => H[128 * SIZE + i]!);
    assert.ok(Math.max(...under) - Math.min(...under) < 0.2, `level under the road: ${under.join(', ')}`);
  });

  it('keeps the quay fixes and the roads beside the strokes, and moves them all with the corner', () => {
    const road = designRoad({ id: 'a', profile: 'rue', barriers: false, median: 'none', bike: false, stunt: false, maxSlope: 8, corners: [10, 10, 40, 10], joins: {} }, () => 1);
    const file = { origin: { x: 1000, y: 2000 }, strokes: [{ tool: 'raise' as const, dabs: [1, 2, 3, 0.5] }], walls: [{ op: 'erase' as const, dabs: [5, 6, 2] }], roads: [road] };
    assert.deepEqual(readStrokes(writeStrokes(file)), file);
    const moved = moveAll(file, 100, -50);
    assert.deepEqual(moved.strokes[0]!.dabs, [101, -48, 3, 0.5]);
    assert.deepEqual((moved.walls[0] as { dabs: number[] }).dabs, [105, -44, 2]);
    assert.deepEqual(moved.roads[0]!.corners, [110, -40, 140, -40]);
  });
});
