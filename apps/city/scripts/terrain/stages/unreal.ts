/**
 * What the Unreal Engine 5 project (~/workspace/city) imports, written by the build when it runs
 * with `--ue[=<dir>]` (`pnpm export:ue`; the default <dir> is ../city/Import beside this
 * repository). The ground is taken from the build's own curated heights, the real LiDAR at
 * 1 m with the edits, quays, bed and roads in it, not from the web pack, whose seeded noise and
 * 8 m base only exist to keep the web download small.
 *
 * - Heightmap.png: 16-bit, north up (row 0 the north edge, column 0 the west), laid out as Unreal
 *   5.9's landscape scripting API takes it in a World Partition world (at most 16 components a
 *   side and 8,192 samples): 16 components of 2 sections of 255 quads, 8,161 samples, one every
 *   2.5 m over 20.4 km, centred on the disc. Each sample averages the ground over its 2.5 m.
 * - Spill.png, Still.png: 4096², 16-bit, over the same 20.4 km: the level the sea must reach to
 *   get to each place (the hollows behind dikes stay dry below it), and the level of the still
 *   water there (0: none). Coded as the heights are.
 * - Layer_<name>.png: the ground types' weights; Walls.json: quays and decks; manifest.json.
 *
 * Unreal's axes: X east, Y south, Z up, centimetres, the origin at the disc's centre. A code v is
 * (v - 32768) × zScale / 128 cm.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';

import { GroundClass } from '../../../src/terrain/format.ts';
import type { TerrainSampler } from '../../../src/terrain/height.ts';
import { HAT, SITE } from '../../../src/terrain/site.ts';
import { decodeWalls } from '../../../src/terrain/walls-format.ts';
import { greyPng } from '../../export/png.ts';
import { AREA, RADIUS } from '../config.ts';
import { bilinear } from '../grid.ts';
import { S, SPILL_STEP } from '../settings.ts';

const QUADS_PER_SECTION = 255;
const SECTIONS = 2;
const COMPONENTS = 16;
const QUADS = COMPONENTS * SECTIONS * QUADS_PER_SECTION;
/** Samples a side, and the spacing that covers the stored square, to the next 5 cm. */
const N = QUADS + 1;
const SPACING = Math.ceil((S / QUADS) * 20) / 20;
const EXTENT = QUADS * SPACING;
/** Area metres of the north-west sample (the grid overhangs the stored square a little). */
const E0 = (S - EXTENT) / 2;
const N_TOP = S - E0;
/** The water maps' size. */
const WATER = 4096;

export interface UnrealExport {
  dir: string;
  zScale: number;
  /** Each still-water level (cm) and the box it covers, Unreal cm (min X, min Y, max X, max Y). */
  still: { levelCm: number; box: [number, number, number, number] }[];
}

/** The directory `--ue[=<dir>]` names, or null. */
export function unrealDir(argv: string[], appDir: string): string | null {
  const flag = argv.find((a) => a === '--ue' || a.startsWith('--ue='));
  if (!flag) return null;
  return path.resolve(flag.includes('=') ? flag.slice(5) : path.join(appDir, '../../../city/Import'));
}

const code = (cm: number, zScale: number) => Math.min(Math.max(Math.round(32768 + (cm * 128) / zScale), 1), 65534);

/** The heightmap, from the curated 1 m heights H; returns the Z scale it chose. */
export function writeUnrealGround(dir: string, H: Float32Array, log: (m: string) => void): UnrealExport {
  mkdirSync(dir, { recursive: true });
  const heights = new Float32Array(N * N);
  let lo = Infinity;
  let hi = -Infinity;
  const q = SPACING / 4;
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const e = E0 + i * SPACING;
      const n = N_TOP - j * SPACING;
      // The ground over the sample's 2.5 m: four bilinear reads a quarter of it apart.
      const h =
        (bilinear(H, S, e - q, n - q) + bilinear(H, S, e + q, n - q) + bilinear(H, S, e - q, n + q) + bilinear(H, S, e + q, n + q)) / 4;
      heights[j * N + i] = h;
      if (h < lo) lo = h;
      if (h > hi) hi = h;
    }
  }
  // The smallest whole Z scale that holds the range with room: a code step is zScale / 128 cm.
  const zScale = Math.ceil((Math.max(Math.abs(lo), Math.abs(hi)) * 100 * 1.1 * 128) / 32767);
  const coded = new Uint16Array(N * N);
  for (let k = 0; k < N * N; k++) coded[k] = code(heights[k]! * 100, zScale);
  writeFileSync(path.join(dir, 'Heightmap.png'), greyPng(N, N, 16, coded));
  log(`unreal: Heightmap.png ${N}×${N} every ${SPACING} m, ${lo.toFixed(2)} to ${hi.toFixed(2)} m, Z scale ${zScale} (steps of ${(zScale / 128).toFixed(2)} cm)`);
  return { dir, zScale, still: [] };
}

/** The sea's spill level and the still water's level, on WATER² texels over the landscape. */
export function writeUnrealWater(
  out: UnrealExport,
  spill2: Float32Array,
  bodyLabels: Uint16Array,
  bodyLevel: (label: number) => number | null,
  log: (m: string) => void
): void {
  const M = S / SPILL_STEP;
  const texel = EXTENT / WATER;
  const spill = new Uint16Array(WATER * WATER);
  const still = new Uint16Array(WATER * WATER);
  const boxes = new Map<number, [number, number, number, number]>();
  for (let j = 0; j < WATER; j++) {
    for (let i = 0; i < WATER; i++) {
      const e = E0 + (i + 0.5) * texel;
      const n = N_TOP - (j + 0.5) * texel;
      const I = Math.floor(e / SPILL_STEP);
      const J = Math.floor(n / SPILL_STEP);
      const k = j * WATER + i;
      if (I < 0 || J < 0 || I >= M || J >= M) {
        spill[k] = 65535;
        continue;
      }
      const c = J * M + I;
      const level = spill2[c]!;
      spill[k] = Number.isFinite(level) ? code(level * 100, out.zScale) : 65535;
      const body = bodyLabels[c]! > 0 ? bodyLevel(bodyLabels[c]!) : null;
      still[k] = body === null ? 0 : code(body * 100, out.zScale);
      if (body !== null) {
        // Each level's box, in texels, for a surface of its own.
        const cm = Math.round(body * 100);
        let b = boxes.get(cm);
        if (!b) boxes.set(cm, (b = [i, j, i, j]));
        b[0] = Math.min(b[0], i);
        b[1] = Math.min(b[1], j);
        b[2] = Math.max(b[2], i);
        b[3] = Math.max(b[3], j);
      }
    }
  }
  // Texels to Unreal cm (X east from the west edge, Y south from the north edge), a texel's margin round.
  const x0 = (E0 - RADIUS) * 100;
  const y0 = (RADIUS - N_TOP) * 100;
  const t = texel * 100;
  out.still = [...boxes].sort((a, b) => a[0] - b[0]).map(([levelCm, [i0, j0, i1, j1]]) => ({
    levelCm,
    box: [Math.round(x0 + (i0 - 1) * t), Math.round(y0 + (j0 - 1) * t), Math.round(x0 + (i1 + 2) * t), Math.round(y0 + (j1 + 2) * t)] as [number, number, number, number]
  }));
  writeFileSync(path.join(out.dir, 'Spill.png'), greyPng(WATER, WATER, 16, spill));
  writeFileSync(path.join(out.dir, 'Still.png'), greyPng(WATER, WATER, 16, still));
  log(`unreal: Spill.png and Still.png, ${WATER}² over ${(EXTENT / 1000).toFixed(1)} km; ${out.still.length} still-water levels`);
}

/** The ground types, the quays and the manifest, once the classes and the walls are made. */
export function writeUnrealRest(out: UnrealExport, sampler: TerrainSampler, wallsFile: string, log: (m: string) => void): void {
  const at = (i: number, j: number) => ({ e: E0 + i * SPACING, n: N_TOP - j * SPACING });
  const clamp = (v: number) => Math.min(Math.max(v, 0), S - 0.001);
  // Paint layers from the build's ground classes (8 m), eased over a cell so they blend.
  const LAYERS: { name: string; cls: number }[] = [
    { name: 'Mud', cls: GroundClass.Sea },
    { name: 'Sand', cls: GroundClass.Shore },
    { name: 'Grass', cls: GroundClass.Land },
    { name: 'Rock', cls: GroundClass.Steep }
  ];
  const cell = sampler.data.header.base.cell;
  const weights = LAYERS.map(() => new Uint8Array(N * N));
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const p = at(i, j);
      const count = [0, 0, 0, 0];
      for (const [de, dn] of [
        [-0.5, -0.5],
        [0.5, -0.5],
        [-0.5, 0.5],
        [0.5, 0.5]
      ] as const) {
        const l = LAYERS.findIndex((x) => x.cls === sampler.groundClass(clamp(p.e + de * cell), clamp(p.n + dn * cell)));
        count[l >= 0 ? l : 2]!++;
      }
      // Quarters of 255, the last taking the rounding so they sum to 255.
      let left = 255;
      for (let l = 0; l < 4; l++) {
        const w = l === 3 ? left : Math.round((count[l]! * 255) / 4);
        weights[l]![j * N + i] = w;
        left -= w;
      }
    }
  }
  LAYERS.forEach((layer, l) => writeFileSync(path.join(out.dir, `Layer_${layer.name}.png`), greyPng(N, N, 8, weights[l]!)));
  log(`unreal: layers ${LAYERS.map((l) => l.name).join(', ')}`);

  const ue = (e: number, n: number, h: number) => [Math.round((e - RADIUS) * 100), Math.round((RADIUS - n) * 100), Math.round(h * 100)];
  const walls = decodeWalls(new Uint8Array(gunzipSync(readFileSync(wallsFile))));
  writeFileSync(
    path.join(out.dir, 'Walls.json'),
    JSON.stringify({
      half: walls.half * 100,
      cap: walls.cap * 100,
      runs: walls.runs.map((r) => ({ kind: r.kind, points: r.points.map((p) => [...ue(p.e, p.n, p.top), Math.round(p.bottom * 100), p.high]) })),
      decks: walls.decks.map((d) => d.map(([e, n, h]) => ue(e, n, h)))
    })
  );

  const manifest = {
    area: AREA.name,
    /** Lambert-93 (EPSG:2154) metres of Unreal's origin, the disc's centre; heights are IGN69 metres. */
    origin: { lambert93: { x: AREA.x0 + RADIUS, y: AREA.y0 + RADIUS }, wgs84: SITE },
    radiusCm: RADIUS * 100,
    landscape: {
      heightmap: 'Heightmap.png',
      size: N,
      quadsPerSection: QUADS_PER_SECTION,
      sectionsPerComponent: SECTIONS,
      components: COMPONENTS,
      /** World Partition streaming proxies: components a side each. */
      gridSize: 1,
      /** Its centre (what CreateLandscape takes), and the min corner sample. */
      centre: { x: 0, y: 0, z: 0 },
      corner: { x: Math.round((E0 - RADIUS) * 100), y: Math.round((RADIUS - N_TOP) * 100) },
      extentCm: Math.round(EXTENT * 100),
      scale: { x: SPACING * 100, y: SPACING * 100, z: out.zScale },
      heightEncoding: 'cm = (v - 32768) * scale.z / 128',
      layers: LAYERS.map((l) => ({ name: l.name, file: `Layer_${l.name}.png` }))
    },
    water: {
      /** Over the landscape's extent, north up: the sea's spill level and still water's level, coded as heights (65535: never; Still 0: none). */
      spill: 'Spill.png',
      still: 'Still.png',
      size: WATER,
      /** Each still-water level, cm, and the box (Unreal cm) its surface must cover. */
      stillLevels: out.still,
      /** Highest astronomical tide and mean sea level, metres IGN69. The tide itself comes from the weather file. */
      hat: HAT,
      meanSeaLevel: 0.45
    },
    walls: 'Walls.json',
    built: { pack: sampler.data.header.stats.buildId, exported: new Date().toISOString() }
  };
  writeFileSync(path.join(out.dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  log(`unreal: Walls.json, manifest.json → ${out.dir}`);
}
