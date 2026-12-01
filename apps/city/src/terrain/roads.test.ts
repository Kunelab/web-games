import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { findJunctions, inJunction } from './junctions.ts';
import { alignment, centreAt, centreCount, designRoad, designRoundabout, gradeLine, gradeRoad, GRADES, layout, lightPhase, moveRoad, type RoadSpec, saintNazaireBridge, signalState, SIGNAL_CYCLE, STEP } from './road-design.ts';
import { RoadNetwork } from './road-network.ts';
import { decodeSurface, encodeSurface } from './surface-format.ts';
import { applyWallEdits, higherSide, moveWallEdits, resampleDrawn, type WallEdit } from './wall-edits.ts';

const deg = (rise: number, run: number) => (Math.atan2(rise, run) * 180) / Math.PI;

/** A straight road due north from (100, 100), `length` metres, over ground `ground`. */
function road(profile: RoadSpec['profile'], length: number, ground: (e: number, n: number) => number = () => 5, extra: Partial<RoadSpec> = {}): RoadSpec {
  return designRoad({ id: 'r', profile, barriers: false, median: 'none', bike: false, stunt: false, maxSlope: 8, corners: [100, 100, 100, 100 + length], joins: {}, ...extra }, ground);
}

describe('road layout', () => {
  it('gives an autoroute two lanes each way, traffic keeping right, with its central reservation', () => {
    const lay = layout({ profile: 'autoroute', barriers: true, median: 'metal' });
    const cars = lay.lanes.filter((l) => l.kind === 'car');
    assert.equal(cars.length, 4);
    // Right of the way drawn (negative offsets) runs along it; left, against it.
    assert.ok(cars.filter((l) => l.at < 0).every((l) => l.dir === 1 && l.limit === 130));
    assert.ok(cars.filter((l) => l.at > 0).every((l) => l.dir === -1));
    assert.equal(lay.separator, 'metal');
    assert.equal(lay.rails.length, 2);
    // Lanes 3.5 m, a metre inside them, hard shoulders 3 m, the reservation 3 m, verges 1.5 m: 28 m across.
    assert.equal(lay.half * 2, 28);
  });

  it('puts bike lanes outside the car lanes, and a one-way slip road all one way', () => {
    const lay = layout({ profile: 'nationale', barriers: false, median: 'none', bike: true });
    const bikes = lay.lanes.filter((l) => l.kind === 'bike');
    assert.equal(bikes.length, 2);
    for (const b of bikes) assert.ok(Math.abs(b.at) > 3.5 && b.width === 1.5);
    const slip = layout({ profile: 'bretelle', barriers: true, median: 'concrete' });
    assert.ok(slip.lanes.every((l) => l.dir === 1));
    assert.equal(slip.separator, null);
  });

  it('dashes the axis of a two-way road, or paints it continuous', () => {
    const dashed = layout({ profile: 'departementale', barriers: false, median: 'none' });
    assert.deepEqual(dashed.lines.find((l) => l.at === 0)?.dash, [3, 10]);
    const painted = layout({ profile: 'departementale', barriers: false, median: 'paint' });
    assert.equal(painted.lines.filter((l) => Math.abs(l.at) < 0.2 && l.dash === null).length, 2);
  });
});

describe('road plan and profile', () => {
  it('rounds a corner with a curve of the profile radius, as far as the straights allow', () => {
    const pts = alignment([0, 0, 500, 0, 500, 500], 100);
    const curved = pts.filter((p) => p.curvature !== 0);
    assert.ok(curved.length > 10);
    for (const p of curved) assert.ok(Math.abs(p.curvature - 1 / 100) < 1e-9, `${p.curvature}`);
    // Points every STEP m along it.
    for (let k = 1; k < pts.length - 1; k++) assert.ok(Math.abs(Math.hypot(pts[k]!.e - pts[k - 1]!.e, pts[k]!.n - pts[k - 1]!.n) - STEP) < 0.05);
  });

  it('holds grades from the set over a slope, never steeper than allowed', () => {
    // Land rising 10% (5.7°) for a kilometre: a road allowed 3° holds 3°.
    const land = Array.from({ length: 500 }, (_, k) => k * STEP * 0.1);
    const z = gradeLine(land, 3, false);
    const grades = z.slice(1).map((v, k) => deg(v - z[k]!, STEP));
    assert.ok(Math.max(...grades.map(Math.abs)) <= 3 + 1e-6);
    // Away from the crests and dips, the grade is one of the set.
    const mid = grades.slice(60, 440);
    assert.ok(mid.every((g) => GRADES.some((a) => Math.abs(Math.abs(g) - a) < 0.05)), mid.join(' '));
  });

  it('keeps level over gentle bumps, and lets a stunt road climb steeply', () => {
    const bumps = Array.from({ length: 200 }, (_, k) => 0.6 * Math.sin(k / 9));
    const flat = gradeLine(bumps, 8, false);
    assert.ok(Math.max(...flat) - Math.min(...flat) < 0.05);
    const hill = Array.from({ length: 200 }, (_, k) => Math.min(k, 60) * STEP * 0.5);
    const stunt = gradeLine(hill, 8, true);
    assert.ok(Math.max(...stunt.slice(1).map((v, k) => deg(v - stunt[k]!, STEP))) > 20);
  });

  it('pins its ends to the roads it joins', () => {
    const z = gradeLine(Array.from({ length: 100 }, () => 0), 3, false, 2, 4);
    assert.ok(Math.abs(z[0]! - 2) < 1e-9 && Math.abs(z[99]! - 4) < 1e-9);
  });

  it('grades the ground flat under it and eases it back into the land', () => {
    const spec = road('nationale', 100, () => 5);
    const cells = new Map<number, { target: number; weight: number }>();
    gradeRoad(spec, 400, (i, j, target, weight) => cells.set(j * 400 + i, { target, weight }));
    const at = (i: number, j: number) => cells.get(j * 400 + i);
    // Under the middle: pulled all the way, to the surface less the deck.
    assert.equal(at(100, 150)!.weight, 1);
    assert.ok(Math.abs(at(100, 150)!.target - (centreAt(spec, 25).z - 0.3)) < 1e-6);
    // Past the earthworks: untouched.
    const lay = layout(spec);
    assert.equal(at(Math.ceil(100 + lay.half + centreAt(spec, 25).reach + 1), 150), undefined);
  });

  it('moves the middle of a roundabout with its ring', () => {
    const ring = designRoundabout('r', 100, 100, 16, () => 0);
    assert.deepEqual([moveRoad(ring, 5, -3).ring!.e, moveRoad(ring, 5, -3).ring!.n], [105, 97]);
  });

  it('moves with its corner', () => {
    const spec = road('rue', 20);
    const moved = moveRoad(spec, 10, -5);
    assert.deepEqual(moved.corners.slice(0, 2), [110, 95]);
    assert.equal(centreAt(moved, 0).e, centreAt(spec, 0).e + 10);
    assert.equal(centreAt(moved, 0).z, centreAt(spec, 0).z);
  });
});

describe('road network', () => {
  it('finds the lane under a point, which way it runs and its limit', () => {
    const net = new RoadNetwork([road('nationale', 200)]);
    // Drawn north: its east side is its right, where traffic runs north (it keeps right).
    const right = net.locate(101.75, 150)!;
    assert.equal(right.lane?.kind, 'car');
    assert.equal(right.lane?.dir, 1);
    assert.equal(right.lane?.limit, 80);
    const left = net.locate(98.25, 150)!;
    assert.equal(left.lane?.dir, -1);
    assert.ok(Math.abs(left.at - 50) < 0.01);
    assert.equal(net.locate(300, 150), null);
  });

  it('says what the next light shows, and crossing roads take turns', () => {
    const north = road('nationale', 200, () => 5, { lights: [120] });
    const net = new RoadNetwork([north]);
    const ahead = net.lightAhead(north, 50, 1, 0)!;
    assert.equal(ahead.distance, 70);
    assert.equal(net.lightAhead(north, 50, -1, 0), null);
    assert.equal(lightPhase(north, 120), 0);
    for (let t = 0; t < SIGNAL_CYCLE; t += 0.5) assert.ok(!(signalState(0, t) === 'green' && signalState(1, t) === 'green'), `both green at ${t}`);
    assert.deepEqual(['green', 'amber', 'red'].map((s) => [0, 31, 40].some((t) => signalState(0, t) === s)), [true, true, true]);
  });

  it('lists where roads were joined', () => {
    const a = road('nationale', 200);
    const b = { ...road('rue', 50), id: 'b', joins: { start: { road: 'r', at: 80 } } };
    const [j, ...rest] = new RoadNetwork([a, b]).junctions();
    assert.equal(rest.length, 0);
    assert.equal(j!.arms.length, 3);
    assert.deepEqual(j!.arms.filter((x) => x.road.id === 'b').map((x) => [x.major, x.control]), [[false, 'yield']]);
    assert.ok(j!.arms.filter((x) => x.road.id === 'r').every((x) => x.major && x.control === 'none'));
  });
});

describe('quay fixes', () => {
  type P = { e: number; n: number };
  const run = (e0: number, n0: number, de: number, dn: number, count: number) => ({ points: Array.from({ length: count }, (_, k): P => ({ e: e0 + de * k, n: n0 + dn * k })) });
  const piece = (_r: { points: P[] }, points: P[]) => ({ points });

  it('cuts a wall where an erase reaches, dropping pieces too short to stand', () => {
    const out = applyWallEdits([run(0, 0, 2, 0, 50)], [{ op: 'erase', dabs: [50, 0, 5] }], piece, () => null);
    assert.equal(out.length, 2);
    assert.ok(out.every((r) => r.points.every((p) => Math.abs(p.e - 50) >= 5)));
  });

  it('takes a deleted wall away wherever the build finds it now, and leaves the wall it meets', () => {
    const deleted = run(0, 0, 2, 0, 40);
    const dabs = deleted.points.flatMap((p) => [p.e, p.n, 1.5]);
    // The build found it again 3 m further north (the ground changed); another wall meets its end.
    const shifted = run(0, 3, 2, 0, 40);
    const meeting = run(78, 0, 0, 2, 30);
    const out = applyWallEdits([shifted, meeting], [{ op: 'erase', whole: true, dabs }], piece, () => null);
    assert.equal(out.length, 1);
    assert.ok(out[0]!.points.length >= 28, 'the meeting wall loses at most its corner');
  });

  it('adds drawn walls in order, so a later erase can take them away again', () => {
    const edits: WallEdit[] = [
      { op: 'draw', points: [0, 0, 20, 0], high: 1 },
      { op: 'erase', dabs: [10, 0, 30] }
    ];
    const draw = (e: WallEdit & { op: 'draw' }) => ({ points: resampleDrawn(e.points).map(({ e: pe, n }) => ({ e: pe, n })) });
    assert.equal(applyWallEdits([], edits.slice(0, 1), piece, draw).length, 1);
    assert.equal(applyWallEdits([], edits, piece, draw).length, 0);
  });

  it('resamples a drawn wall every 2 m, corners kept, and finds its high side', () => {
    const pts = resampleDrawn([0, 0, 5, 0, 5, 3]);
    assert.deepEqual(pts.map((p) => [p.e, p.n]), [[0, 0], [1.6666666666666667, 0], [3.3333333333333335, 0], [5, 0], [5, 1.5], [5, 3]]);
    // Ground rising to the north: left of a wall drawn east.
    assert.equal(higherSide([0, 0, 20, 0], (_e, n) => n), 1);
    assert.equal(higherSide([20, 0, 0, 0], (_e, n) => n), -1);
    assert.deepEqual(moveWallEdits([{ op: 'erase', dabs: [1, 2, 3] }], 10, 20), [{ op: 'erase', dabs: [11, 22, 3] }]);
  });
});

describe('surface file', () => {
  it('reads back the painted codes', () => {
    const codes = new Uint8Array(64 * 64);
    codes.fill(4, 100, 900);
    codes.fill(8, 2000, 2100);
    const tiles = [{ tx: 3, ty: 140, codes }];
    assert.deepEqual(decodeSurface(encodeSurface(tiles)), tiles);
    assert.ok(centreCount(road('rue', 10)) > 0);
  });
});

describe('junctions', () => {
  /** A road from (e0, n0) to (e1, n1) over flat ground at 5 m. */
  const line = (id: string, p: RoadSpec['profile'], e0: number, n0: number, e1: number, n1: number, extra: Partial<RoadSpec> = {}) =>
    designRoad({ id, profile: p, barriers: false, median: 'none', bike: false, stunt: false, maxSlope: 8, corners: [e0, n0, e1, n1], joins: {}, ...extra }, () => 5);

  it('makes a crossing at the same level a junction of four arms, the better road first', () => {
    const [j, ...rest] = findJunctions([line('ns', 'nationale', 200, 0, 200, 400), line('ew', 'rue', 0, 200, 400, 200)]);
    assert.equal(rest.length, 0);
    assert.equal(j!.arms.length, 4);
    assert.ok(Math.hypot(j!.e - 200, j!.n - 200) < 0.5);
    assert.ok(j!.arms.filter((a) => a.road.id === 'ns').every((a) => a.major && a.control === 'none'));
    assert.ok(j!.arms.filter((a) => a.road.id === 'ew').every((a) => !a.major && a.control === 'yield'));
    assert.ok(inJunction(j!, 200, 200) && inJunction(j!, 203, 203) && !inJunction(j!, 260, 200));
  });

  it('makes no junction where one road passes over the other', () => {
    const over = line('over', 'nationale', 200, 0, 200, 400);
    const raised = { ...over, centre: over.centre.map((v, k) => (k % 5 === 2 ? v + 8 : v)) };
    assert.equal(findJunctions([raised, line('under', 'rue', 0, 200, 400, 200)]).length, 0);
  });

  it('puts lights on every arm once one has them, roads across each other taking turns', () => {
    const ns = line('ns', 'nationale', 200, 0, 200, 400, { controls: [{ at: 200, kind: 'lights' }] });
    const [j] = findJunctions([ns, line('ew', 'nationale', 0, 200, 400, 200)]);
    assert.ok(j!.arms.every((a) => a.control === 'lights'));
    assert.deepEqual(new Set(j!.arms.filter((a) => a.road.id === 'ns').map((a) => a.phase)), new Set([0]));
    assert.deepEqual(new Set(j!.arms.filter((a) => a.road.id === 'ew').map((a) => a.phase)), new Set([1]));
  });

  it('has roads onto a roundabout give way to its ring, which turns anticlockwise', () => {
    const ring = designRoundabout('ring', 300, 300, 16, () => 5);
    const a = centreAt(ring, 0);
    const b = centreAt(ring, 5);
    assert.ok((a.e - 300) * (b.n - 300) - (a.n - 300) * (b.e - 300) > 0, 'anticlockwise');
    const arm = { ...line('arm', 'departementale', 450, 300, a.e, a.n), joins: { end: { road: 'ring', at: 0 } } };
    const [j] = findJunctions([ring, arm]);
    assert.ok(j!.roundabout);
    assert.deepEqual(j!.arms.filter((x) => x.road.id === 'arm').map((x) => x.control), ['yield']);
    assert.ok(j!.arms.filter((x) => x.road.id === 'ring').every((x) => x.control === 'none'));
  });
});

describe('bridges and tunnels', () => {
  it('carries a road over water on a bridge, and leaves the ground under it alone', () => {
    // Land at 5 m, a channel 200 m wide at -10 m with water at 0 m.
    const ground = (e: number) => (e > 400 && e < 600 ? -10 : 5);
    const water = (e: number) => (e > 380 && e < 620 ? 0 : Number.NEGATIVE_INFINITY);
    const spec = designRoad({ id: 'b', profile: 'nationale', barriers: false, median: 'none', bike: false, stunt: false, maxSlope: 5, corners: [100, 100, 900, 100], joins: {} }, ground, {}, water);
    const bridges = (spec.spans ?? []).filter((s) => s.kind === 'bridge');
    assert.equal(bridges.length, 1);
    const [from, to] = [centreAt(spec, bridges[0]!.from).e, centreAt(spec, bridges[0]!.to).e];
    assert.ok(from < 410 && to > 590, `${from}–${to}`);
    assert.ok(centreAt(spec, Math.floor((bridges[0]!.from + bridges[0]!.to) / 2)).z >= 7 - 0.5, 'clear of the water');
    let graded = 0;
    gradeRoad(spec, 1000, (i) => i > 450 && i < 550 && graded++);
    assert.equal(graded, 0);
  });

  it('runs a gentle road through a hill in a tunnel', () => {
    const hill = (e: number) => 5 + Math.max(0, 40 - Math.abs(e - 500) * 0.25);
    const spec = designRoad({ id: 't', profile: 'nationale', barriers: false, median: 'none', bike: false, stunt: false, maxSlope: 3, corners: [100, 100, 900, 100], joins: {} }, hill);
    const tunnels = (spec.spans ?? []).filter((s) => s.kind === 'tunnel');
    assert.equal(tunnels.length, 1);
    assert.ok(centreAt(spec, tunnels[0]!.from).e < 480 && centreAt(spec, tunnels[0]!.to).e > 520);
    let over = 0;
    gradeRoad(spec, 1000, (i) => i > 490 && i < 510 && over++);
    assert.equal(over, 0, 'the hill over it untouched');
  });

  it('builds the Saint-Nazaire bridge on its line, bigger than life', () => {
    const origin = { x: 298_864, y: 6_688_864 };
    const loire = () => -12;
    const spec = saintNazaireBridge('sn', origin, loire);
    const tops = Array.from({ length: centreCount(spec) }, (_, k) => centreAt(spec, k).z);
    assert.ok(Math.abs(Math.max(...tops) - 80) < 1, `${Math.max(...tops)}`);
    assert.ok(Math.abs((centreCount(spec) - 1) * STEP - 3357) < 60, `${(centreCount(spec) - 1) * STEP} m`);
    assert.equal(spec.bridge!.pylons[1]! - spec.bridge!.pylons[0]!, 600);
    assert.equal(spec.spans!.length, 1);
    assert.equal(spec.spans![0]!.kind, 'bridge');
  });
});
