import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { Reader, Writer } from './codec.ts';
import { decodeRoads, encodeRoads, RoadKind } from './roads-format.ts';
import { decodeWalls, encodeWalls } from './walls-format.ts';

describe('codec', () => {
  it('reads back integers of any sign and size, and quantised series', () => {
    const w = new Writer(7, 1).uint(0).uint(300).uint(2 ** 31).int(-1).int(-123456).int(65000);
    w.series([10.24, -3.5, 20271.75, 0], 0.25);
    const r = new Reader(w.finish(), 7, 1, 'test');
    assert.deepEqual([r.uint(), r.uint(), r.uint(), r.int(), r.int(), r.int()], [0, 300, 2 ** 31, -1, -123456, 65000]);
    assert.deepEqual([...r.series(4, 0.25)], [10.25, -3.5, 20271.75, 0]);
  });

  it('round-trips roads and walls', () => {
    const roads = [
      { kind: RoadKind.Paved, width: 7, lanes: 2, points: [[100, 200], [150.5, 260.25]] as [number, number][] },
      { kind: RoadKind.Path, width: 1.5, lanes: 0, points: [[20000, 3], [19990.75, 10]] as [number, number][] }
    ];
    assert.deepEqual(decodeRoads(encodeRoads(roads)), roads);
    const walls = {
      half: 2,
      cap: 2,
      runs: [{ kind: 'quay' as const, points: [{ e: 10, n: 20, top: 4.5, bottom: -17.25, high: 1 as const }, { e: 12, n: 20.5, top: 4.52, bottom: -16, high: -1 as const }] }],
      decks: [[[1, 2, 3.5], [4, 5, 3.5], [6, 7, 3.6], [8, 9, 3.6]] as [number, number, number][]]
    };
    assert.deepEqual(decodeWalls(encodeWalls(walls)), walls);
  });
});
