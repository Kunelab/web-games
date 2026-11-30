import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { TerrainEdits } from './edits.ts';
import { designRoad } from './road-design.ts';
import { decodePack, encodePack, NO_SPILL, type PackInput, roughByte, roughMetres, type TerrainHeader } from './format.ts';
import { bsplineWeights, TerrainSampler } from './height.ts';
import { fromLambert93, toLambert93 } from './lambert93.ts';
import { fbm, gradientNoise, hash2, pcg } from './noise.ts';

describe('noise', () => {
  it('hashes the same on every run', () => {
    // Pinned: the GPU copy in glsl.ts must give these too, and a saved world depends on them.
    assert.deepEqual([pcg(0), pcg(1), pcg(0xffffffff), hash2(12, 34, 1)], [129708002, 2831084092, 3861530882, 3092445419]);
  });

  it('is zero on the lattice and continuous across it', () => {
    assert.equal(gradientNoise(5, 9, 3), 0);
    const step = 1e-6;
    for (const x of [2, 7, 13]) {
      assert.ok(Math.abs(gradientNoise(x - step, 4.5, 3) - gradientNoise(x + step, 4.5, 3)) < 1e-4);
    }
  });

  it('gives the same relief for the same seed', () => {
    const p = { seed: 1, wavelengths: [8, 4, 2, 1], gain: 0.5, scale: 5 };
    assert.equal(fbm(1234.5, 678.25, p), fbm(1234.5, 678.25, { ...p }));
    assert.notEqual(fbm(1234.5, 678.25, p), fbm(1234.5, 678.25, { ...p, seed: 2 }));
  });
});

describe('lambert93', () => {
  it('puts its origin, 3°E 46.5°N, at 700 km / 6600 km', () => {
    const { x, y } = toLambert93(3, 46.5);
    assert.ok(Math.abs(x - 700_000) < 1e-6 && Math.abs(y - 6_600_000) < 1e-6, `${x}, ${y}`);
  });

  it('comes back from where it goes, across the area', () => {
    for (const [x, y] of [
      [302_000, 6_692_000],
      [316_000, 6_706_000],
      [652_000, 6_862_000]
    ] as const) {
      const { lon, lat } = fromLambert93(x, y);
      const back = toLambert93(lon, lat);
      assert.ok(Math.abs(back.x - x) < 1e-6 && Math.abs(back.y - y) < 1e-6);
    }
  });
});

function tinyPack(): PackInput {
  const count = 4;
  const header: TerrainHeader = {
    name: 'test',
    origin: { x: 0, y: 0 },
    size: 32,
    base: { cell: 8, first: 3.5, count, offset: -50, step: 0.01 },
    level: { offset: -50, step: 0.01 },
    rough: { max: 2 },
    block: { size: 16, count: 2, samples: 9 },
    patchCount: 1,
    noise: { seed: 1, wavelengths: [8, 4, 2, 1], gain: 0.5, scale: 5 },
    attribution: [],
    stats: {}
  };
  const base = new Uint16Array(count * count);
  base.forEach((_, k) => (base[k] = 5000 + 37 * k));
  const patches = new Int8Array(81);
  patches.forEach((_, k) => (patches[k] = ((k * 13) % 255) - 127));
  return {
    header,
    base,
    rough: Uint8Array.from({ length: count * count }, (_, k) => roughByte(k * 0.05, 2)),
    cls: Uint8Array.from({ length: count * count }, (_, k) => k % 4),
    blocks: Uint16Array.of(0, 1, 0, 0),
    scales: Float32Array.of(0.02),
    patches,
    // Cell 5 sits behind something: the sea reaches it only above +2 m.
    spill: Uint16Array.from({ length: count * count }, (_, k) => (k === 5 ? 5200 : 0)),
    // Cell 10 holds still water at +3.5 m.
    body: Uint16Array.from({ length: count * count }, (_, k) => (k === 10 ? 5350 : 0))
  };
}

describe('pack', () => {
  it('decodes what it encodes, through the prediction', () => {
    const input = tinyPack();
    const out = decodePack(encodePack(input));
    assert.deepEqual(out.header, input.header);
    assert.deepEqual(Array.from(out.base), Array.from(input.base, (q) => Math.fround(q * 0.01 - 50)));
    assert.deepEqual(out.rough, input.rough);
    assert.deepEqual(out.cls, input.cls);
    assert.deepEqual(out.blocks, input.blocks);
    assert.deepEqual(out.scales, input.scales);
    assert.deepEqual(out.patches, input.patches);
    assert.deepEqual(Array.from(out.spill), Array.from(input.spill, (q) => (q === 0 ? NO_SPILL : Math.fround(q * 0.01 - 50))));
  });

  it('keeps roughness to 16 levels', () => {
    for (const m of [0, 0.01, 0.3, 1.9, 5]) {
      const b = roughByte(m, 2);
      assert.equal(b % 17, 0);
      assert.ok(Math.abs(roughMetres(b, 2) - Math.min(m, 2)) < 0.3);
    }
  });
});

describe('height', () => {
  it('weighs a B-spline to one', () => {
    const w = new Float64Array(4);
    for (const t of [0, 0.25, 0.5, 0.99]) {
      bsplineWeights(t, w);
      assert.ok(Math.abs(w.reduce((a, b) => a + b, 0) - 1) < 1e-12);
    }
  });

  it('reads a patch at its own samples and between them', () => {
    const data = decodePack(encodePack(tinyPack()));
    const s = new TerrainSampler(data);
    // Block 1 is (bx 1, by 0): samples every 2 m from e = 16.
    const at = (i: number, j: number) => data.patches[j * 9 + i]! * 0.02;
    assert.ok(Math.abs(s.patch(16 + 2 * 3, 2 * 5) - at(3, 5)) < 1e-6);
    const mid = (at(3, 5) + at(4, 5)) / 2;
    assert.ok(Math.abs(s.patch(16 + 7, 10) - mid) < 1e-6);
    assert.equal(s.patch(3, 3), 0);
  });

  it('floods only where the sea gets in', () => {
    const input = tinyPack();
    input.rough.fill(0);
    input.blocks.fill(0);
    input.base.fill(5000); // flat at 0 m
    const s = new TerrainSampler(decodePack(encodePack(input)));
    // Cell 5 is (i 1, j 1): e and n from 7.5 to 15.5.
    assert.equal(s.flooded(3, 3, 1), true);
    assert.equal(s.flooded(11, 11, 1), false);
    assert.equal(s.flooded(11, 11, 2.5), true);
    assert.equal(s.flooded(3, 3, -1), false);
  });

  it('keeps still water at its own level, whatever the tide', () => {
    const input = tinyPack();
    input.rough.fill(0);
    input.blocks.fill(0);
    input.base.fill(5000); // flat at 0 m
    const s = new TerrainSampler(decodePack(encodePack(input)));
    // Cell 10 is (i 2, j 2): e and n from 15.5 to 23.5; its water stands at +3.5 m.
    assert.ok(Math.abs(s.waterLevel(19, 19, -2) - 3.5) < 1e-6);
    assert.equal(s.flooded(19, 19, -2), true);
    assert.equal(s.flooded(3, 3, -2), false);
  });

  it('only adds noise where there is roughness', () => {
    const input = tinyPack();
    input.rough.fill(0);
    const s = new TerrainSampler(decodePack(encodePack(input)));
    assert.equal(s.noise(10.3, 20.7), 0);
    assert.equal(s.height(10.3, 20.7, { noise: true, patches: false }), s.base(10.3, 20.7));
  });
});

describe('edits', () => {
  /** A 128 m area, so the brushes cross tiles; rough everywhere, so there is noise to take away. */
  function area() {
    const input = tinyPack();
    const count = 16;
    input.header = { ...input.header, size: 128, base: { ...input.header.base, count }, block: { ...input.header.block, count: 8 } };
    input.base = new Uint16Array(count * count).fill(5000);
    input.rough = new Uint8Array(count * count).fill(roughByte(1, 2));
    input.cls = new Uint8Array(count * count);
    input.blocks = new Uint16Array(64);
    input.scales = new Float32Array(0);
    input.patches = new Int8Array(0);
    input.header.patchCount = 0;
    input.spill = new Uint16Array(count * count);
    input.body = new Uint16Array(count * count);
    const sampler = new TerrainSampler(decodePack(encodePack(input)));
    const edits = new TerrainEdits(sampler, 'test');
    sampler.edits = edits;
    return { sampler, edits };
  }

  it('raises the ground most at the centre and not past the rim', () => {
    const { sampler, edits } = area();
    const before = sampler.height(64, 64);
    edits.beginStroke();
    edits.brush(64, 64, 10, (tile, k, w) => (tile.delta[k] = tile.delta[k]! + 2 * w));
    edits.endStroke();
    assert.ok(Math.abs(sampler.height(64, 64) - before - 2) < 1e-6);
    assert.equal(sampler.height(80, 64), sampler.height(80, 64, { noise: true, patches: true, edits: false }));
    assert.ok(edits.high >= 2 && edits.low === 0);
  });

  it('flattens to a level and takes the noise away', () => {
    const { sampler, edits } = area();
    edits.beginStroke();
    edits.brush(64, 64, 20, (tile, k, w) => TerrainEdits.pull(tile, k, 3, w > 0.5 ? 1 : 0));
    edits.endStroke();
    for (const [e, n] of [[64, 64], [66.5, 61.25], [70, 66]] as const) assert.ok(Math.abs(sampler.height(e, n) - 3) < 1e-4);
  });

  it('undoes and redoes a stroke, and comes back from its file', () => {
    const { sampler, edits } = area();
    const before = sampler.height(10, 120);
    edits.beginStroke();
    edits.brush(10, 120, 8, (tile, k, w) => (tile.delta[k] = tile.delta[k]! - w));
    edits.endStroke();
    const after = sampler.height(10, 120);
    assert.ok(after < before - 0.9);
    edits.undo();
    assert.equal(sampler.height(10, 120), before);
    edits.redo();
    assert.equal(sampler.height(10, 120), after);

    const again = area();
    again.edits.load(JSON.parse(JSON.stringify(edits.toFile())));
    assert.ok(Math.abs(again.sampler.height(10, 120) - after) < 0.01);
  });

  it('paints a surface over the one the build laid, undoes it, and keeps it in its file', () => {
    const { sampler, edits } = area();
    edits.loadBuiltSurface([{ tx: 0, ty: 0, codes: new Uint8Array(64 * 64).fill(4) }]);
    assert.equal(sampler.surface(10, 10), 4);
    edits.beginStroke('surface', undefined, 8);
    edits.dab(10, 10, 3, 1);
    edits.brush(10, 10, 3, (tile, k) => (tile.surface[k] = 8));
    edits.endStroke();
    assert.equal(sampler.surface(10, 10), 8);
    assert.equal(sampler.surface(20, 10), 4, 'the paint of the build around it');
    assert.equal(sampler.height(10, 10), sampler.height(10, 10, { noise: true, patches: true, edits: false }), 'paint is not relief');
    const file = JSON.parse(JSON.stringify(edits.toFile()));
    assert.equal(file.strokes[0].tool, 'surface');
    edits.undo();
    assert.equal(sampler.surface(10, 10), 4);
    edits.redo();
    const again = area();
    again.edits.load(file);
    assert.equal(again.sampler.surface(10, 10), 8);
  });

  it('lays a road and grades the ground under it, as one step to undo', () => {
    const { sampler, edits } = area();
    const before = sampler.height(64, 64);
    const road = designRoad({ id: 'a', profile: 'rue', barriers: false, median: 'none', bike: false, stunt: false, maxSlope: 8, corners: [20, 64, 108, 64], joins: {} }, (e, n) => sampler.height(e, n));
    edits.addRoad(road);
    assert.equal(edits.roads.length, 1);
    assert.equal(edits.strokes.at(-1)?.tool, 'road');
    const deck = road.centre[Math.floor(road.centre.length / 10) * 5 + 2]!;
    assert.ok(Math.abs(sampler.height(64, 64) - (deck - 0.3)) < 0.01, 'the ground just under the deck');
    edits.updateRoad({ ...road, lights: [40] });
    assert.deepEqual(edits.roads[0]!.lights, [40]);
    edits.undo();
    assert.deepEqual(edits.roads[0]!.lights, []);
    edits.undo();
    assert.equal(edits.roads.length, 0);
    assert.equal(sampler.height(64, 64), before);
    edits.redo();
    edits.removeRoads(['a']);
    assert.equal(edits.roads.length, 0);
    assert.ok(Math.abs(sampler.height(64, 64) - before) > 1e-3 || Math.abs(deck - 0.3 - before) < 1e-3, 'its ground stays graded');
  });

  it('keeps quay fixes in order, an erase dragged as one step, and in its file', () => {
    const { edits } = area();
    edits.wallEdit({ op: 'draw', points: [0, 0, 10, 0], high: 1 });
    edits.wallEdit({ op: 'erase', dabs: [] });
    edits.eraseDab(5, 0, 2);
    edits.eraseDab(7, 0, 2);
    edits.endWallEdit();
    assert.deepEqual(edits.walls.map((w) => w.op), ['draw', 'erase']);
    assert.deepEqual(edits.walls[1], { op: 'erase', dabs: [5, 0, 2, 7, 0, 2] });
    edits.undo();
    assert.deepEqual(edits.walls.map((w) => w.op), ['draw']);
    // An erase that never touched leaves nothing to undo.
    edits.wallEdit({ op: 'erase', dabs: [] });
    edits.endWallEdit();
    assert.equal(edits.walls.length, 1);
    edits.undo();
    assert.equal(edits.walls.length, 0);
    edits.redo();
    assert.deepEqual(JSON.parse(JSON.stringify(edits.toFile())).walls, [{ op: 'draw', points: [0, 0, 10, 0], high: 1 }]);
  });
});
