/**
 * Builds the terrain pack from the raw downloads (run `terrain:fetch` first).
 *
 * 1. Mosaic the 1 m LiDAR tiles into one grid (IGN69 metres).
 * 2. Water: over the estuary the LiDAR saw the water surface at flight time (about -2 m), not the
 *    bed. Every low sample connected to the open sea is replaced by EMODnet's bathymetry, eased in
 *    from natural shores, dropping steeply from quays, and dredged for ships along them. The still
 *    water IGN maps (locked basins, ponds, canals) keeps the level the LiDAR saw, over a bed:
 *    dredged in the port, shallow elsewhere.
 *    Then the hand edits: the baked raster (bake.ts) and every stroke since (strokes.ts).
 *    Then the spill: the level the sea must pass to reach each place, so the tide stays off hollows
 *    that a dike, a quay or a sluice shuts off.
 * 3. Base: 8 m box averages, prefiltered so the cubic B-spline passes through them.
 * 4. Roughness: what the base misses below 8 m, per cell. It scales the seeded noise.
 * 5. Patches: blocks where the real ground is more than PATCH_THRESHOLD away from the base keep
 *    their 1 m difference to base + noise, feathered to zero where they meet unpatched blocks.
 * 6. Classes, then the pack (gzipped) and a report of what it cost.
 */
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

import {
  decodeBase,
  decodeSpill,
  encodePack,
  encodeSections,
  GroundClass,
  roughByte,
  type TerrainData,
  type TerrainHeader
} from '../../src/terrain/format.ts';
import { TerrainSampler } from '../../src/terrain/height.ts';
import { fbmRaw, type NoiseParams } from '../../src/terrain/noise.ts';
import { existsSync } from 'node:fs';
import { rename } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';

import type { EditsFile, Stroke } from '../../src/terrain/edits.ts';
import { decodePack } from '../../src/terrain/format.ts';
import { applyBaked, BAKED_FORMAT, BakedEdits } from './bake.ts';
import { moveAll, readStrokes, replayStrokes, replaySurface, writeStrokes } from './strokes.ts';
import { gradeRoad, type RoadSpec } from '../../src/terrain/road-design.ts';
import { encodeSurface } from '../../src/terrain/surface-format.ts';
import { applyWallEdits, drawnPoints, type WallEdit } from '../../src/terrain/wall-edits.ts';
import {
  AREA,
  BAKED_EDITS_FILE,
  BATHY_FILE,
  BDTOPO_LAYERS,
  EDITS_BACKUP_DIR,
  HYDRO_FILE,
  lidarTileFile,
  inDisc,
  lidarTiles,
  MARGIN,
  OUTSIDE_GROUND,
  RADIUS,
  PACK_FILE,
  QA_FILE,
  REPORT_FILE,
  SPILL_BARRIERS,
  STROKES_FILE,
  TILE,
  WALLS_FILE,
  ROADS_FILE,
  SURFACE_FILE,
  WORKING_EDITS_FILE
} from './config.ts';
import { bodyKind, type BodyKind, distanceTo, rasterize, type WaterFeature } from './hydro.ts';
import { type Feature, lines, removeSpikes, removeStructures, smoothRoads } from './curate.ts';
import { type BuildPoint, type BuildWall, clearOfGround, deckWalls, findWalls, joinWalls, keepWalls, levelTops, shapeWalls, wallBlocks, wallBottoms, wallsFile } from './walls.ts';
import { encodeWalls } from '../../src/terrain/walls-format.ts';
import { fromLambert93 } from '../../src/terrain/lambert93.ts';
import { readTiff } from './tiff.ts';
import { shapeBed } from './stages/bed.ts';
import { type UnrealExport, unrealDir, writeUnrealGround, writeUnrealRest, writeUnrealWater } from './stages/unreal.ts';
import { bilinear, smoothRamp } from './grid.ts';
import { spillFlood } from './stages/spill.ts';
import { fitBase } from './stages/base.ts';
import {
  BASE_CELL,
  BASE_FIRST,
  BASE_N,
  BASE_OFFSET,
  BASE_STEP,
  BED_SLOPE,
  BLOCK,
  BLOCKS_N,
  BODY_GROW,
  CHANNEL_FLOOR,
  DREDGED,
  DREDGE_ABOVE,
  DREDGE_REACH,
  FAIRWAY_HALF,
  FAIRWAY_SIDE,
  FEATHER,
  HAT,
  LAT_IGN69,
  LEVEL,
  NOISE,
  PATCH_MIN_SAMPLES,
  PATCH_S,
  PATCH_STEP,
  PATCH_THRESHOLD,
  PORT_DEPTH,
  QUAY_REACH,
  QUAY_RISE,
  QUAY_SLOPE,
  ROAD_SHOULDER,
  ROUGH_MAX,
  S,
  SHORE_MAX,
  SPIKE,
  SPILL_MIN,
  SPILL_STEP,
  STEEP_GRADIENT,
  STRUCTURE_RISE,
  WALL_BASIN_REACH,
  WALL_BERTH_FOOT,
  WALL_CAP,
  WALL_DROP,
  WALL_GAP,
  WALL_HALF,
  WALL_REACH,
  WALL_SEARCH,
  WATER_LEVEL_AT_FLIGHT,
  WATER_SURFACE_MAX
} from './settings.ts';


const started = performance.now();
const log = (message: string) => console.log(`[${((performance.now() - started) / 1000).toFixed(1)}s] ${message}`);
const stats: Record<string, number> = {};

// 1. Mosaic ------------------------------------------------------------------------------------
const H = new Float32Array(S * S).fill(Number.NaN);
for (const { tx, ty } of lidarTiles()) {
  const r = readTiff(await readFile(lidarTileFile(tx, ty)));
  if (r.width !== TILE || r.height !== TILE) throw new Error(`tile ${tx}_${ty} is ${r.width}x${r.height}`);
  const e0 = tx * TILE - AREA.x0;
  const n0 = ty * TILE - AREA.y0;
  for (let row = 0; row < TILE; row++) {
    const n = n0 + TILE - 1 - row;
    if (n < 0 || n >= S) continue;
    for (let col = Math.max(0, -e0); col < Math.min(TILE, S - e0); col++) {
      const v = r.data[row * TILE + col]!;
      // IGN resamples to 1 m with its -9999 marker blended into the next pixels (-2501, -8906…):
      // nothing here is really below -30 m.
      H[n * S + e0 + col] = v === r.noData || v < -30 || !Number.isFinite(v) ? Number.NaN : v;
    }
  }
}
// Beyond the disc and its margin: high ground, so the sea and the shores end at the map's edge
// (the square's corners have no LiDAR, which would read as open sea).
let missing = 0;
let inside = 0;
for (let n = 0; n < S; n++) {
  for (let e = 0; e < S; e++) {
    const k = n * S + e;
    if (!inDisc(e, n, MARGIN)) H[k] = OUTSIDE_GROUND;
    else {
      inside++;
      if (Number.isNaN(H[k]!)) missing++;
    }
  }
}
stats.lidarMissingShare = missing / inside;
log(`mosaic: ${S}x${S} at 1 m, a disc of ${((RADIUS + MARGIN) / 1000).toFixed(2)} km, ${(stats.lidarMissingShare * 100).toFixed(1)}% of it without LiDAR (open sea)`);

// 2. Bathymetry --------------------------------------------------------------------------------
const bathyRaster = readTiff(await readFile(BATHY_FILE));
if (!bathyRaster.origin || !bathyRaster.pixel) throw new Error('EMODnet grid has no placement');
/** EMODnet at lon/lat, bilinear between its pixel centres, in its own vertical datum. */
function emodnet(lon: number, lat: number): number {
  const { origin, pixel, width, height, data } = bathyRaster;
  const u = Math.min(Math.max((lon - origin!.x) / pixel!.x - 0.5, 0), width - 1.001);
  const v = Math.min(Math.max((origin!.y - lat) / pixel!.y - 0.5, 0), height - 1.001);
  const i = Math.floor(u);
  const j = Math.floor(v);
  const fu = u - i;
  const fv = v - j;
  const at = (a: number, b: number) => data[b * width + a]!;
  const top = at(i, j) + (at(i + 1, j) - at(i, j)) * fu;
  const bottom = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * fu;
  return top + (bottom - top) * fv;
}
/** EMODnet on the base grid, in its own datum; read at 1 m by bilinear interpolation. */
const bathyGrid = new Float32Array(BASE_N * BASE_N);
for (let J = 0; J < BASE_N; J++) {
  for (let I = 0; I < BASE_N; I++) {
    const { lon, lat } = fromLambert93(AREA.x0 + BASE_FIRST + I * BASE_CELL, AREA.y0 + BASE_FIRST + J * BASE_CELL);
    bathyGrid[J * BASE_N + I] = emodnet(lon, lat);
  }
}
function bathyAt(e: number, n: number): number {
  const u = Math.min(Math.max((e - BASE_FIRST) / BASE_CELL, 0), BASE_N - 1.001);
  const v = Math.min(Math.max((n - BASE_FIRST) / BASE_CELL, 0), BASE_N - 1.001);
  const i = Math.floor(u);
  const j = Math.floor(v);
  const fu = u - i;
  const fv = v - j;
  const g = bathyGrid;
  const a = g[j * BASE_N + i]! + (g[j * BASE_N + i + 1]! - g[j * BASE_N + i]!) * fu;
  const b = g[(j + 1) * BASE_N + i]! + (g[(j + 1) * BASE_N + i + 1]! - g[(j + 1) * BASE_N + i]!) * fu;
  return a + (b - a) * fv;
}

stats.bathyDatumOffset = LAT_IGN69;
log(`EMODnet to IGN69: ${LAT_IGN69.toFixed(2)} m (its lowest astronomical tide)`);

// Water region: 1 = the water surface the LiDAR saw, 2 = no LiDAR. Flood-filled from the open
// sea, so the marshes' and basins' still water stays as it is.
const water = new Uint8Array(S * S);
{
  // A stack that grows as it must (the region is a set: the order it is found in does not matter).
  let stack = new Int32Array(1 << 20);
  let top = 0;
  let tail = 0;
  const visit = (k: number) => {
    if (water[k] !== 0) return;
    const v = H[k]!;
    if (Number.isNaN(v)) water[k] = 2;
    else if (v <= WATER_SURFACE_MAX) water[k] = 1;
    else return;
    if (top === stack.length) {
      const grown = new Int32Array(stack.length * 2);
      grown.set(stack);
      stack = grown;
    }
    stack[top++] = k;
    tail++;
  };
  for (let k = 0; k < S * S; k++) if (Number.isNaN(H[k]!)) visit(k);
  for (let t = 0; t < S; t++) {
    visit(t);
    visit((S - 1) * S + t);
    visit(t * S);
    visit(t * S + S - 1);
  }
  while (top > 0) {
    const k = stack[--top]!;
    const x = k % S;
    if (x > 0) visit(k - 1);
    if (x < S - 1) visit(k + 1);
    if (k >= S) visit(k - S);
    if (k < S * (S - 1)) visit(k + S);
  }
  stats.waterShare = tail / (S * S);
  log(`water region: ${(stats.waterShare * 100).toFixed(1)}% of the area`);
}

/** A BD TOPO layer's features, read once (the roads file alone is 98 MB of JSON). */
const featureCache = new Map<string, Promise<Feature[]>>();
const readFeatures = (file: string) => {
  let features = featureCache.get(file);
  if (!features) featureCache.set(file, (features = readFile(file, 'utf8').then((text) => (JSON.parse(text) as { features: Feature[] }).features)));
  return features;
};

// IGN's water surfaces, on the 2 m grid: the still water below, and here the sea's own ones.
const M2 = S / SPILL_STEP;
const hydro = JSON.parse(await readFile(HYDRO_FILE, 'utf8')) as { features: WaterFeature[] };
const bodyLabels = rasterize(hydro.features, AREA.x0, AREA.y0, M2, SPILL_STEP);
// Water surfaces the sea reaches that the LiDAR flew over at a higher tide than the -1.5 m it was
// taken for water at (a port basin seen at +0.2 m): their flat surface is water too.
{
  const cells = new Uint32Array(hydro.features.length);
  const wet = new Uint32Array(hydro.features.length);
  const dry: number[][] = hydro.features.map(() => []);
  for (let c = 0; c < M2 * M2; c++) {
    const label = bodyLabels[c]!;
    if (label === 0) continue;
    const k = Math.floor(c / M2) * SPILL_STEP * S + (c % M2) * SPILL_STEP;
    cells[label - 1]!++;
    if (water[k] !== 0) wet[label - 1]!++;
    else dry[label - 1]!.push(H[k]!);
  }
  const levels = hydro.features.map((f, index) =>
    // Man-made water only: a natural shore's mudflats are as flat as water, and stay ground.
    String(f.properties.origine ?? '').startsWith('Artificiel') && wet[index]! > cells[index]! * 0.2 && dry[index]!.length >= 6 ? surfaceLevel(dry[index]!) : null
  );
  let added = 0;
  for (let c = 0; c < M2 * M2; c++) {
    const level = levels[bodyLabels[c]! - 1];
    if (level === null || level === undefined) continue;
    for (let y = 0; y < SPILL_STEP; y++) {
      for (let x = 0; x < SPILL_STEP; x++) {
        const k = (Math.floor(c / M2) * SPILL_STEP + y) * S + (c % M2) * SPILL_STEP + x;
        if (water[k] === 0 && H[k]! < 2.5 && Math.abs(H[k]! - level) < 0.3) {
          water[k] = 1;
          added++;
        }
      }
    }
  }
  log(`sea: ${(added / 1e4).toFixed(1)} ha of water the LiDAR saw at a higher tide, from IGN's outlines`);
}

const dredge2 = shapeBed(H, water, bathyAt, await readFeatures(BDTOPO_LAYERS.construction_lineaire), log, stats);

// The hand edits' files, read first: the steps that curate the ground on their own leave what a
// person shaped alone. Applied after the water, below.
// Both are placed from a corner of their own (the area's, when they were made): moved onto this one.
const baked = existsSync(BAKED_EDITS_FILE)
  ? BakedEdits.decode(await readFile(BAKED_EDITS_FILE), AREA.name, { x: AREA.x0, y: AREA.y0 })
  : new BakedEdits(AREA.name, { x: AREA.x0, y: AREA.y0 });
if (baked.moved) log(`edits: the baked tiles moved by ${baked.moved.dx}, ${baked.moved.dy} tiles onto this area's corner`);
const strokesRead = existsSync(STROKES_FILE) ? readStrokes(await readFile(STROKES_FILE)) : null;
const stored = strokesRead ? moveAll(strokesRead, strokesRead.origin.x - AREA.x0, strokesRead.origin.y - AREA.y0) : { strokes: [], walls: [], roads: [] };
const strokes: Stroke[] = stored.strokes;
const strokesMoved = strokesRead !== null && (strokesRead.origin.x !== AREA.x0 || strokesRead.origin.y !== AREA.y0);
let newStrokes: Stroke[] = [];
/** The fixes to the quays: stored, then the viewer's since. */
let newWallEdits: WallEdit[] = [];
/** Every road on the map: the viewer's latest list where it saved one, else the stored one. */
let roads: RoadSpec[] = stored.roads;
let roadsChanged = false;
let workingFile: EditsFile | null = null;
let painted: TerrainSampler | null = null;
if (existsSync(WORKING_EDITS_FILE)) {
  workingFile = JSON.parse(await readFile(WORKING_EDITS_FILE, 'utf8')) as EditsFile;
  if (!existsSync(PACK_FILE)) throw new Error(`${WORKING_EDITS_FILE} was painted on a pack that is gone: ${PACK_FILE}`);
  painted = new TerrainSampler(decodePack(new Uint8Array(gunzipSync(await readFile(PACK_FILE)))));
  const id = painted.data.header.stats.buildId;
  if (workingFile.pack !== undefined && workingFile.pack !== id) throw new Error(`${WORKING_EDITS_FILE} was painted on pack ${workingFile.pack}, not the one on disk (${id})`);
  if (!workingFile.strokes) throw new Error(`${WORKING_EDITS_FILE} holds tiles without their strokes (a save from before strokes): save it again from the viewer`);
  // Painted on the pack on disk, placed from its corner.
  const { origin } = painted.data.header;
  const moved = moveAll({ strokes: workingFile.strokes, walls: workingFile.walls ?? [], roads: workingFile.roads ?? [] }, origin.x - AREA.x0, origin.y - AREA.y0);
  newStrokes = moved.strokes;
  newWallEdits = moved.walls;
  if (workingFile.roads) {
    roadsChanged = JSON.stringify(moved.roads) !== JSON.stringify(roads);
    roads = moved.roads;
  }
  log(`edits: ${newStrokes.length} new strokes, ${newWallEdits.length} quay fixes and ${roads.length} roads from the viewer`);
}
/** Per 2 m cell: 1 where a person shaped the ground (baked edits, strokes, the viewer's latest). */
const edited2 = new Uint8Array((S / SPILL_STEP) ** 2);
{
  const M = S / SPILL_STEP;
  const mark = (e: number, n: number) => {
    const i = Math.floor(e / SPILL_STEP);
    const j = Math.floor(n / SPILL_STEP);
    if (i >= 0 && j >= 0 && i < M && j < M) edited2[j * M + i] = 1;
  };
  for (const t of baked.tiles.values()) {
    for (let j = 0; j < 33; j++) for (let i = 0; i < 33; i++) if (Math.abs(t.d[j * 33 + i]!) > 0.05 || t.keep[j * 33 + i]! < 0.95) mark(t.tx * 64 + i * 2, t.ty * 64 + j * 2);
  }
  for (const stroke of [...strokes, ...newStrokes]) {
    // Paint leaves the ground's shape to the build; a road's works are shaped by hand.
    if (stroke.tool === 'surface') continue;
    if (stroke.road) gradeRoad(stroke.road, S, (i, j, _target, w) => w > 0.05 && mark(i, j));
    for (let k = 0; k + 3 < stroke.dabs.length; k += 4) {
      const [e, n, r] = [stroke.dabs[k]!, stroke.dabs[k + 1]!, stroke.dabs[k + 2]!];
      for (let b = -r; b <= r; b += SPILL_STEP) for (let a = -r; a <= r; a += SPILL_STEP) if (a * a + b * b < r * r) mark(e + a, n + b);
    }
  }
  let count = 0;
  for (const v of edited2) count += v;
  log(`edits: ${((count * SPILL_STEP ** 2) / 1e6).toFixed(2)} km² shaped by hand, left to the hand`);
}
const isEdited = (e: number, n: number) => edited2[Math.floor(n / SPILL_STEP) * (S / SPILL_STEP) + Math.floor(e / SPILL_STEP)] === 1;

// Structures --------------------------------------------------------------------------------------
// Tanks and buildings the bare-ground model kept: their ground stands above the ground around.
const structures = removeStructures(
  H,
  S,
  [
    ...(await readFeatures(BDTOPO_LAYERS.reservoir)).map((feature) => ({ layer: 'reservoir', feature })),
    ...(await readFeatures(BDTOPO_LAYERS.batiment)).map((feature) => ({ layer: 'batiment', feature }))
  ],
  AREA.x0,
  AREA.y0,
  STRUCTURE_RISE,
  isEdited
);
stats.structures = structures.length;
log(`structures: ${structures.length} footprints stood clear of the ground around them, filled from it (highest ${Math.max(0, ...structures.map((r) => r.rise)).toFixed(1)} m)`);

// Still water -----------------------------------------------------------------------------------
// IGN's water surfaces that the sea does not reach: each keeps the level the LiDAR saw on it.
interface Body {
  kind: BodyKind;
  level: number;
}
/**
 * The water surface the LiDAR saw over a body: the most common height (10 cm bins, smoothed over
 * three), then the median of the heights near it. A median of all of them would lean towards a
 * dry part or the banks.
 */
function surfaceLevel(hs: number[]): number {
  const bins = new Map<number, number>();
  for (const h of hs) bins.set(Math.round(h * 10), (bins.get(Math.round(h * 10)) ?? 0) + 1);
  let best = 0;
  let most = -1;
  for (const b of bins.keys()) {
    const n = (bins.get(b - 1) ?? 0) + 2 * bins.get(b)! + (bins.get(b + 1) ?? 0);
    if (n > most) [best, most] = [b, n];
  }
  const near = hs.filter((h) => Math.abs(h - best / 10) <= 0.3).sort((a, b) => a - b);
  return near[Math.floor(near.length / 2)]!;
}
const bodies: (Body | null)[] = hydro.features.map(() => null);
{
  const heights: number[][] = hydro.features.map(() => []);
  const seaCells = new Uint32Array(hydro.features.length);
  for (let c = 0; c < M2 * M2; c++) {
    const label = bodyLabels[c]!;
    if (label === 0) continue;
    const k = Math.floor(c / M2) * SPILL_STEP * S + (c % M2) * SPILL_STEP;
    if (water[k] !== 0) seaCells[label - 1]!++;
    else heights[label - 1]!.push(H[k]!);
  }
  const kinds: Record<string, number> = {};
  hydro.features.forEach((f, index) => {
    const kind = bodyKind(f);
    const hs = heights[index]!;
    // Part of the tidal sea (the estuary itself, a river mouth), or too small to read a level on.
    if (!kind || hs.length < 6 || seaCells[index]! > hs.length * 0.2) return;
    // Ditches, garden pools and farm ponds are left as ground: from a distance they read as
    // spots of water scattered over the land. Ponds and reservoirs from 0.5 ha, canals from 0.25.
    const hectares = (hs.length * SPILL_STEP ** 2) / 1e4;
    if ((kind === 'natural' || kind === 'artificial') && hectares < 0.5) return;
    if (kind === 'canal' && hectares < 0.25) return;
    // Dry docks: port surfaces only sometimes in water, and small. The LiDAR saw their floors.
    if (kind === 'port' && f.properties.persistance !== 'Permanent' && hs.length * SPILL_STEP ** 2 < 20_000) return;
    bodies[index] = { kind, level: surfaceLevel(hs) };
    kinds[kind] = (kinds[kind] ?? 0) + 1;
  });
  for (let c = 0; c < M2 * M2; c++) if (bodyLabels[c]! > 0 && !bodies[bodyLabels[c]! - 1]) bodyLabels[c] = 0;
  // IGN's outlines and the LiDAR disagree by a few metres: the flat surface the LiDAR saw just
  // outside an outline, at the body's level, is the body too.
  let grown = 0;
  let front: number[] = [];
  for (let c = 0; c < M2 * M2; c++) if (bodyLabels[c]! > 0) front.push(c);
  for (let step = 0; step < BODY_GROW / SPILL_STEP && front.length > 0; step++) {
    const next: number[] = [];
    for (const c of front) {
      const label = bodyLabels[c]!;
      const level = bodies[label - 1]!.level;
      const x = c % M2;
      for (const m of [x > 0 ? c - 1 : -1, x < M2 - 1 ? c + 1 : -1, c - M2, c + M2]) {
        if (m < 0 || m >= M2 * M2 || bodyLabels[m] !== 0) continue;
        const k = Math.floor(m / M2) * SPILL_STEP * S + (m % M2) * SPILL_STEP;
        if (water[k] !== 0 || Math.abs(H[k]! - level) > 0.15) continue;
        bodyLabels[m] = label;
        next.push(m);
        grown++;
      }
    }
    front = next;
  }
  stats.bodyGrown = grown * SPILL_STEP ** 2;
  log(`still water: ${((grown * SPILL_STEP ** 2) / 1e4).toFixed(1)} ha of flat water surface outside IGN's outlines taken in`);
  stats.bodies = bodies.filter(Boolean).length;
  log(`still water: ${stats.bodies} bodies (${Object.entries(kinds).map(([k, v]) => `${v} ${k}`).join(', ')}) of ${hydro.features.length} IGN water surfaces`);
}

// Hand edits ------------------------------------------------------------------------------------
// First the edits baked into a raster (the first ones, kept as they were), then every stroke since,
// replayed on this ground, the viewer's latest added.
// In the sea, the modelled bed is kept wherever it is deeper than the edits leave it (the rule:
// on land a person's shaping wins; in water, ships must float).
{
  const seaBed = new Float32Array(S * S);
  for (let k = 0; k < S * S; k++) seaBed[k] = water[k] !== 0 ? H[k]! : Number.NaN;
  if (baked.tiles.size > 0) {
    const changed = applyBaked(baked, H, S);
    stats.editTiles = baked.tiles.size;
    log(`edits: ${baked.tiles.size} baked tiles move ${(changed / 1e6).toFixed(2)} km² of ground`);
  }
  if (strokes.length + newStrokes.length > 0) {
    const dabs = replayStrokes(H, S, [...strokes, ...newStrokes]);
    stats.editStrokes = strokes.length + newStrokes.length;
    log(`edits: ${strokes.length + newStrokes.length} strokes (${dabs} dabs) replayed`);
  }

  {
    let deepened = 0;
    for (let k = 0; k < S * S; k++) {
      const bed = seaBed[k]!;
      // Ground a person raised out of the water stays; under the water, the deeper wins.
      if (Number.isNaN(bed) || H[k]! > DREDGE_ABOVE || H[k]! <= bed) continue;
      H[k] = bed;
      deepened++;
    }
    log(`edits: ${(deepened / 1e6).toFixed(2)} km² of sea bed kept deeper than the edits left it`);
  }
}

// Roads -----------------------------------------------------------------------------------------
/** Per base cell, how much of it the roads and their verges cover (in 1 m samples, weighted). */
const roadCover = new Float32Array(BASE_N * BASE_N);
// Level across, smooth along, junctions met at one height, verges eased: what a road is built as.
// Only with --ign-roads: IGN's roads are no longer drawn (roads are built by hand, grading their
// own ground), and levelling where they were left raised ribbons with no road on them.
if (process.argv.includes('--ign-roads')) {
  const r = smoothRoads(H, S, await readFeatures(BDTOPO_LAYERS.troncon_de_route), AREA.x0, AREA.y0, ROAD_SHOULDER, isEdited, (e, n, w) => {
    roadCover[Math.floor(n / BASE_CELL) * BASE_N + Math.floor(e / BASE_CELL)]! += w;
  });
  stats.roadSections = r.sections;
  log(`roads: ${r.sections} sections on the ground smoothed, ${(r.metres / 1e6).toFixed(2)} km² of ground under them and their verges`);
}

// Still water and dredged sea, after the edits: ground under the water is dredged (unless it is
// already deeper), ground standing out of it is kept.
{
  const bodyDist = distanceTo((c) => bodyLabels[c] === 0, M2);
  let dug = 0;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const c = Math.floor(y / SPILL_STEP) * M2 + Math.floor(x / SPILL_STEP);
      const k = y * S + x;
      const label = bodyLabels[c]!;
      if (label > 0) {
        const body = bodies[label - 1]!;
        if (H[k]! > body.level + DREDGE_ABOVE) continue;
        const d = bodyDist[c]! * SPILL_STEP;
        const depth =
          body.kind === 'port'
            ? Math.min(PORT_DEPTH, QUAY_SLOPE * d)
            : body.kind === 'canal'
              ? Math.min(3.5, 0.6 * d)
              : body.kind === 'artificial'
                ? Math.min(4, 0.5 * d)
                : Math.min(2.5, 0.3 * d);
        if (body.level - depth < H[k]!) {
          H[k] = body.level - depth;
          dug++;
        }
      } else if (!Number.isNaN(dredge2[c]!) && water[k] !== 0 && H[k]! < DREDGE_ABOVE && H[k]! > dredge2[c]!) {
        H[k] = dredge2[c]!;
        dug++;
      }
    }
  }
  log(`still water and dredging: ${(dug / 1e6).toFixed(2)} km² of bed lowered`);
}

// Walls -----------------------------------------------------------------------------------------
// Quays and retaining walls from IGN's lines, moved onto the drop the LiDAR sees; the ground is
// squared off against them and the viewer draws the walls a heightfield cannot hold.
const found = findWalls(H, S, await readFeatures(BDTOPO_LAYERS.construction_lineaire), AREA.x0, AREA.y0, WALL_DROP, WALL_SEARCH);
// Only along the port's basins and the canals, and at deep-water berths: not a beach's sea wall,
// a slipway or a garden's retaining wall.
const nearBasin = (() => {
  const G = 4;
  const m = S / G;
  const basins = hydro.features.filter(
    (f) => ['Retenue-bassin portuaire', 'Canal', 'Réservoir-bassin'].includes(f.properties.nature ?? '') && String(f.properties.origine ?? '').startsWith('Artificiel')
  );
  const labels = rasterize(basins, AREA.x0, AREA.y0, m, G);
  const dist = distanceTo((k) => labels[k]! > 0, m);
  return (e: number, n: number) => dist[Math.min(m - 1, Math.floor(n / G)) * m + Math.min(m - 1, Math.floor(e / G))]! * G <= WALL_BASIN_REACH;
})();
const kept = keepWalls(found, (w, p) => w.kind === 'quay' && (nearBasin(p.e, p.n) || p.foot < WALL_BERTH_FOOT));
const joinedWalls = joinWalls(kept, WALL_GAP);
const { joined: wallsJoined, extended: wallsExtended } = joinedWalls;
// The fixes made by hand, in order: walls erased, walls drawn (read on the ground as it is now).
const wallEdits = [...stored.walls, ...newWallEdits];
const walls = applyWallEdits<BuildPoint, BuildWall>(
  joinedWalls.walls,
  wallEdits,
  (w, points) => ({ kind: w.kind, points }),
  (edit) => ({ kind: 'quay' as const, points: drawnPoints(edit, (e, n) => bilinear(H, S, e, n)) }),
  3
);
if (wallEdits.length > 0) log(`walls: ${wallEdits.length} fixes by hand replayed (${wallEdits.filter((w) => w.op === 'draw').length} drawn)`);
levelTops(H, S, walls, WALL_HALF + WALL_CAP);
const decks = deckWalls(walls, WALL_GAP, WALL_HALF, WALL_CAP, HAT);
/** Blocks walls pass through keep every 2 m of the ground, so a wall's step never smears out of it. */
const wallBlock = wallBlocks(walls, decks, BLOCK, BLOCKS_N, WALL_HALF + FEATHER);
{
  const squared = shapeWalls(H, S, walls, decks, WALL_REACH, WALL_HALF + WALL_CAP, isEdited);
  wallBottoms(H, S, walls, WALL_HALF);
  stats.wallsJoined = wallsJoined;
  stats.wallsExtended = wallsExtended;
  stats.decks = decks.length;
  log(`walls: ${found.length} runs found, ${kept.length} along basins, canals and deep berths, ${wallsJoined} joins across gaps, ${wallsExtended} ends carried on to the wall beyond, ${decks.length} deck quads between close walls`);
  const length = (kind: string) => walls.filter((w) => w.kind === kind).reduce((sum, w) => sum + (w.points.length - 1) * 2, 0);
  stats.wallQuay = length('quay');
  stats.wallRetaining = length('retaining');
  log(`walls: ${(stats.wallQuay / 1000).toFixed(1)} km of quay and ${(stats.wallRetaining / 1000).toFixed(1)} km of retaining wall, ${(squared / 1e4).toFixed(1)} ha of ground squared off`);
}

// Spikes ----------------------------------------------------------------------------------------
// Lone spikes and pits, except where the hand edits put them.
const spikes = removeSpikes(H, S, SPIKE, isEdited);
stats.spikes = spikes.length;
log(`spikes: ${spikes.length} lone samples smoothed`);

// Spill -----------------------------------------------------------------------------------------
// A priority flood from the water region over 2 m cells (mean of 2×2 samples): each cell gets the
// lowest level at which the sea reaches it, the highest point of its best way in. Where that is
// its own ground, nothing stands in between; where it is higher, a dike or a quay does.
const { spill2, ground2 } = spillFlood(H, water, bodyLabels, log);

// Outside the disc ------------------------------------------------------------------------------
// Nobody sees it: from just past the rim the ground eases to one flat level, which costs nothing
// to store (no patches, no roughness). The rim's own ground is carried out along each radius first,
// so the base's splines still meet it without a step.
{
  const RIM = RADIUS + 3 * BASE_CELL;
  const FLAT_FROM = RIM + 10 * BASE_CELL;
  const FLAT = 0;
  for (let n = 0; n < S; n++) {
    for (let e = 0; e < S; e++) {
      const de = e - RADIUS;
      const dn = n - RADIUS;
      const r2 = de * de + dn * dn;
      if (r2 <= RIM * RIM) continue;
      const r = Math.sqrt(r2);
      const ri = Math.min(S - 1, Math.max(0, Math.round(RADIUS + (dn * RIM) / r)));
      const ei = Math.min(S - 1, Math.max(0, Math.round(RADIUS + (de * RIM) / r)));
      const rim = H[ri * S + ei]!;
      H[n * S + e] = rim + (FLAT - rim) * smoothRamp(RIM, FLAT_FROM, r);
    }
  }
  log(`outside the disc: eased to ${FLAT} m from ${RIM - RADIUS} m past the rim`);
}

// Unreal (--ue): the ground as it stands now, the real heights, before the pack's base and noise.
const UE_DIR = unrealDir(process.argv, path.resolve(import.meta.dirname, '../..'));
let unreal: UnrealExport | null = null;
if (UE_DIR) {
  unreal = writeUnrealGround(UE_DIR, H, log);
  writeUnrealWater(unreal, spill2, bodyLabels, (label) => bodies[label - 1]?.level ?? null, log);
}

// 3. Base ---------------------------------------------------------------------------------------
const { means, q: baseQ } = fitBase(H);

// A fixed sequence for the build's sampling, so the same inputs make the same pack.
let seed = 12345;
const random = () => {
  // Mulberry32.
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// Noise spread, measured on the same function the runtime calls.
let s1 = 0;
let s2 = 0;
for (let k = 0; k < 200_000; k++) {
  const v = fbmRaw(random() * S, random() * S, { ...NOISE, scale: 1 });
  s1 += v;
  s2 += v * v;
}
const noiseStd = Math.sqrt(s2 / 200_000 - (s1 / 200_000) ** 2);

const header: TerrainHeader = {
  name: AREA.name,
  origin: { x: AREA.x0, y: AREA.y0 },
  size: S,
  base: { cell: BASE_CELL, first: BASE_FIRST, count: BASE_N, offset: BASE_OFFSET, step: BASE_STEP },
  level: LEVEL,
  rough: { max: ROUGH_MAX },
  block: { size: BLOCK, count: BLOCKS_N, samples: PATCH_S },
  patchCount: 0,
  noise: { ...NOISE, scale: 1 / noiseStd },
  attribution: [
    'Relief: IGN LiDAR HD, Licence Ouverte 2.0',
    'Bathymetry: EMODnet Bathymetry Consortium, CC BY 4.0',
    'Aerial photo: IGN BD ORTHO, Licence Ouverte 2.0',
    'Water surfaces: IGN BD TOPO, Licence Ouverte 2.0'
  ],
  stats
};
// Per base cell, one level: high enough to keep its hollows dry, never so high that it stops the
// sea at the cell's open ground (a cell astride a quay keeps its water).
const spillQ = new Uint16Array(BASE_N * BASE_N);
{
  const M = S / SPILL_STEP;
  const per = BASE_CELL / SPILL_STEP;
  let kept = 0;
  let keptBelowHat = 0;
  for (let J = 0; J < BASE_N; J++) {
    for (let I = 0; I < BASE_N; I++) {
      let need = Number.NEGATIVE_INFINITY;
      let open = Number.POSITIVE_INFINITY;
      let lowest = Number.POSITIVE_INFINITY;
      for (let y = 0; y < per; y++) {
        for (let x = 0; x < per; x++) {
          const m = (J * per + y) * M + I * per + x;
          lowest = Math.min(lowest, ground2[m]!);
          if (spill2[m]! > ground2[m]! + SPILL_MIN) need = Math.max(need, spill2[m]!);
          else open = Math.min(open, ground2[m]!);
        }
      }
      if (need === Number.NEGATIVE_INFINITY) continue;
      const level = Math.min(need, open);
      if (level <= lowest + SPILL_MIN) continue;
      spillQ[J * BASE_N + I] = Math.max(1, Math.round((level - LEVEL.offset) / LEVEL.step));
      kept++;
      if (lowest < HAT && level > HAT) keptBelowHat++;
    }
  }
  stats.spillCells = kept;
  stats.spillDryBelowHat = keptBelowHat;
  log(
    `spill: ${kept} base cells behind something (${((kept / BASE_N ** 2) * 100).toFixed(1)}%), ` +
      `${((keptBelowHat * BASE_CELL ** 2) / 1e6).toFixed(2)} km² below the highest tide kept dry`
  );
}

// Per base cell, the still water's level where a quarter of the cell or more is in it; the sea
// never comes in there.
const bodyQ = new Uint16Array(BASE_N * BASE_N);
{
  const per = BASE_CELL / SPILL_STEP;
  let cells = 0;
  for (let J = 0; J < BASE_N; J++) {
    for (let I = 0; I < BASE_N; I++) {
      const count = new Map<number, number>();
      for (let y = 0; y < per; y++) {
        for (let x = 0; x < per; x++) {
          const label = bodyLabels[(J * per + y) * M2 + I * per + x]!;
          if (label > 0) count.set(label, (count.get(label) ?? 0) + 1);
        }
      }
      let best = 0;
      let most = 0;
      for (const [label, n] of count) if (n > most) [best, most] = [label, n];
      if (most * 4 < per * per) continue;
      bodyQ[J * BASE_N + I] = Math.round((bodies[best - 1]!.level - LEVEL.offset) / LEVEL.step);
      spillQ[J * BASE_N + I] = 65535;
      cells++;
    }
  }
  stats.bodyCells = cells;
}
// Outside the disc nothing is drawn: no dikes to keep the sea out, no still water.
for (let J = 0; J < BASE_N; J++) {
  for (let I = 0; I < BASE_N; I++) {
    if (inDisc(BASE_FIRST + I * BASE_CELL, BASE_FIRST + J * BASE_CELL, 2 * BASE_CELL)) continue;
    spillQ[J * BASE_N + I] = 0;
    bodyQ[J * BASE_N + I] = 0;
  }
}

const data: TerrainData = {
  header,
  base: decodeBase(baseQ, header),
  rough: new Uint8Array(BASE_N * BASE_N),
  cls: new Uint8Array(BASE_N * BASE_N),
  blocks: new Uint16Array(BLOCKS_N * BLOCKS_N),
  scales: new Float32Array(0),
  patches: new Int8Array(0),
  spill: decodeSpill(spillQ, header),
  body: decodeSpill(bodyQ, header)
};
const sampler = new TerrainSampler(data);
log(`base: ${BASE_N}x${BASE_N} at ${BASE_CELL} m`);

// 4. Residual and roughness --------------------------------------------------------------------
// R = real ground - base, read through the runtime's own function. H is no longer needed after.
const R = H;
for (let n = 0; n < S; n++) {
  for (let e = 0; e < S; e++) R[n * S + e] = H[n * S + e]! - sampler.base(e, n);
}
for (let J = 0; J < BASE_N; J++) {
  for (let I = 0; I < BASE_N; I++) {
    let sq = 0;
    for (let y = 0; y < BASE_CELL; y++) {
      const row = (J * BASE_CELL + y) * S + I * BASE_CELL;
      for (let x = 0; x < BASE_CELL; x++) sq += R[row + x]! ** 2;
    }
    // Roads take the noise away: a cell half covered by road and verge has none.
    const road = Math.min(1, (roadCover[J * BASE_N + I]! / (BASE_CELL * BASE_CELL)) * 2);
    data.rough[J * BASE_N + I] = roughByte(Math.sqrt(sq / (BASE_CELL * BASE_CELL)) * (1 - road), ROUGH_MAX);
  }
}
log('residual and roughness');

// 5. Patches -----------------------------------------------------------------------------------
const significant = new Uint8Array(BLOCKS_N * BLOCKS_N);
const blockPeak = new Float32Array(BLOCKS_N * BLOCKS_N);
for (let by = 0; by < BLOCKS_N; by++) {
  for (let bx = 0; bx < BLOCKS_N; bx++) {
    let over = 0;
    let peak = 0;
    for (let y = 0; y < BLOCK; y++) {
      const row = (by * BLOCK + y) * S + bx * BLOCK;
      for (let x = 0; x < BLOCK; x++) {
        const a = Math.abs(R[row + x]!);
        if (a > PATCH_THRESHOLD) over++;
        if (a > peak) peak = a;
      }
    }
    blockPeak[by * BLOCKS_N + bx] = peak;
    if (over >= PATCH_MIN_SAMPLES || wallBlock[by * BLOCKS_N + bx]) significant[by * BLOCKS_N + bx] = 1;
  }
}
// A significant block reaches into a neighbour only where its difference touches their shared
// edge: the feature continues there, and the neighbour's patch carries it on to where it is small
// enough to fade out. Elsewhere the fade happens inside the block itself.
const patched = significant.slice();
for (let by = 0; by < BLOCKS_N; by++) {
  for (let bx = 0; bx < BLOCKS_N; bx++) {
    if (!significant[by * BLOCKS_N + bx]) continue;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = bx + dx;
        const ny = by + dy;
        if ((dx === 0 && dy === 0) || nx < 0 || ny < 0 || nx >= BLOCKS_N || ny >= BLOCKS_N) continue;
        if (patched[ny * BLOCKS_N + nx]) continue;
        const [x0, x1] = dx < 0 ? [0, FEATHER] : dx > 0 ? [BLOCK - FEATHER, BLOCK] : [0, BLOCK];
        const [y0, y1] = dy < 0 ? [0, FEATHER] : dy > 0 ? [BLOCK - FEATHER, BLOCK] : [0, BLOCK];
        let touches = false;
        for (let y = y0; y < y1 && !touches; y++) {
          const row = (by * BLOCK + y) * S + bx * BLOCK;
          for (let x = x0; x < x1; x++) {
            if (Math.abs(R[row + x]!) > PATCH_THRESHOLD) {
              touches = true;
              break;
            }
          }
        }
        if (touches) patched[ny * BLOCKS_N + nx] = 1;
      }
    }
  }
}
// No noise under a patch: it holds the real ground already, and storing "real minus random"
// would not compress. The roughness ramps back up across the patch's edge.
for (let J = 0; J < BASE_N; J++) {
  for (let I = 0; I < BASE_N; I++) {
    const bx = Math.floor((BASE_FIRST + I * BASE_CELL) / BLOCK);
    const by = Math.floor((BASE_FIRST + J * BASE_CELL) / BLOCK);
    if (patched[by * BLOCKS_N + bx]) data.rough[J * BASE_N + I] = 0;
  }
}
const patchSampler = new TerrainSampler(data);
const order: number[] = [];
for (let k = 0; k < patched.length; k++) if (patched[k]) order.push(k);
header.patchCount = order.length;
data.scales = new Float32Array(order.length);
data.patches = new Int8Array(order.length * PATCH_S * PATCH_S);
const isPatched = (x: number, y: number) =>
  x < 0 || y < 0 || x >= BLOCKS_N || y >= BLOCKS_N ? true : patched[y * BLOCKS_N + x] === 1;
/**
 * The residual a patch sample stands for. At 1 m it is the sample itself; coarser, a tent-weighted
 * average over the neighbours, so a ditch narrower than the spacing is softened, not hit or missed.
 */
function residualAround(e: number, n: number): number {
  if (PATCH_STEP === 1) return R[n * S + e]!;
  let sum = 0;
  let weights = 0;
  for (let dy = 1 - PATCH_STEP; dy < PATCH_STEP; dy++) {
    const y = n + dy;
    if (y < 0 || y >= S) continue;
    for (let dx = 1 - PATCH_STEP; dx < PATCH_STEP; dx++) {
      const x = e + dx;
      if (x < 0 || x >= S) continue;
      const w = (1 - Math.abs(dx) / PATCH_STEP) * (1 - Math.abs(dy) / PATCH_STEP);
      sum += w * R[y * S + x]!;
      weights += w;
    }
  }
  return sum / weights;
}
const values = new Float64Array(PATCH_S * PATCH_S);
order.forEach((blockIndex, p) => {
  data.blocks[blockIndex] = p + 1;
  const bx = blockIndex % BLOCKS_N;
  const by = Math.floor(blockIndex / BLOCKS_N);
  let peak = 0;
  for (let l = 0; l < PATCH_S; l++) {
    for (let k = 0; k < PATCH_S; k++) {
      const lx = k * PATCH_STEP;
      const ly = l * PATCH_STEP;
      const e = Math.min(bx * BLOCK + lx, S - 1);
      const n = Math.min(by * BLOCK + ly, S - 1);
      // Distance to the nearest unpatched neighbour block, for the feathering.
      let d = Infinity;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if ((dx === 0 && dy === 0) || isPatched(bx + dx, by + dy)) continue;
          const gx = dx < 0 ? lx : dx > 0 ? BLOCK - lx : 0;
          const gy = dy < 0 ? ly : dy > 0 ? BLOCK - ly : 0;
          d = Math.min(d, Math.hypot(gx, gy));
        }
      }
      // Along walls, the samples themselves: averaging would smear the wall's step out of it.
      const residual = wallBlock[blockIndex] ? R[n * S + e]! : residualAround(e, n);
      const v = (residual - patchSampler.noise(e, n)) * smoothRamp(0, FEATHER, d);
      values[l * PATCH_S + k] = v;
      peak = Math.max(peak, Math.abs(v));
    }
  }
  const scale = Math.max(peak / 127, 0.001);
  data.scales[p] = scale;
  const at = p * PATCH_S * PATCH_S;
  for (let k = 0; k < values.length; k++) data.patches[at + k] = Math.round(values[k]! / scale);
});
stats.blocks = BLOCKS_N * BLOCKS_N;
stats.significantBlocks = significant.reduce((a, b) => a + b, 0);
stats.patchedBlocks = order.length;
log(`patches: ${stats.significantBlocks} blocks over ${PATCH_THRESHOLD} m, ${order.length} after growing (${((order.length / stats.blocks) * 100).toFixed(1)}%)`);

// 6. Classes ------------------------------------------------------------------------------------
{
  const N = BASE_N;
  const sea = new Uint8Array(N * N);
  const low = new Uint8Array(N * N);
  for (let J = 0; J < N; J++) {
    for (let I = 0; I < N; I++) {
      let wet = 0;
      for (let y = 0; y < BASE_CELL; y++) {
        for (let x = 0; x < BASE_CELL; x++) if (water[(J * BASE_CELL + y) * S + I * BASE_CELL + x]) wet++;
      }
      sea[J * N + I] = wet * 2 > BASE_CELL * BASE_CELL ? 1 : 0;
      low[J * N + I] = means[J * N + I]! < SHORE_MAX ? 1 : 0;
    }
  }
  // Shore: low ground the sea really reaches at the highest tide, by the spill's flood (not ground
  // behind a dike: the Brière's marshes are meadow and reed, not sand), flood-filled from the sea
  // cells.
  const M = S / SPILL_STEP;
  const per = BASE_CELL / SPILL_STEP;
  const reached = (k: number) => {
    const I = k % N;
    const J = Math.floor(k / N);
    for (let y = 0; y < per; y++) for (let x = 0; x < per; x++) if (spill2[(J * per + y) * M + I * per + x]! <= HAT) return true;
    return false;
  };
  const shore = new Uint8Array(N * N);
  const stack: number[] = [];
  for (let k = 0; k < N * N; k++) if (sea[k]) stack.push(k);
  while (stack.length > 0) {
    const k = stack.pop()!;
    const x = k % N;
    for (const m of [x > 0 ? k - 1 : -1, x < N - 1 ? k + 1 : -1, k - N, k + N]) {
      if (m < 0 || m >= N * N || sea[m] || shore[m] || !low[m] || !reached(m)) continue;
      shore[m] = 1;
      stack.push(m);
    }
  }
  for (let J = 0; J < N; J++) {
    for (let I = 0; I < N; I++) {
      const k = J * N + I;
      const c = BASE_FIRST + I * BASE_CELL;
      const r = BASE_FIRST + J * BASE_CELL;
      const gx = (sampler.base(c + 1, r) - sampler.base(c - 1, r)) / 2;
      const gy = (sampler.base(c, r + 1) - sampler.base(c, r - 1)) / 2;
      data.cls[k] = !inDisc(c, r, 2 * BASE_CELL)
        ? GroundClass.Land
        : sea[k]
        ? GroundClass.Sea
        : shore[k]
          ? GroundClass.Shore
          : Math.hypot(gx, gy) > STEEP_GRADIENT
            ? GroundClass.Steep
            : GroundClass.Land;
    }
  }
}

// Error check on random 1 m samples: the full runtime function against the real ground. A fresh
// sampler, since a sampler decodes the roughness once, when it is made.
{
  const final = new TerrainSampler(data);
  const inPatch: number[] = [];
  const outside: number[] = [];
  for (let k = 0; k < 400_000; k++) {
    const e = Math.floor(random() * S);
    const n = Math.floor(random() * S);
    if (!inDisc(e, n)) continue;
    const real = R[n * S + e]! + final.base(e, n);
    const err = Math.abs(final.height(e, n) - real);
    const b = Math.floor(n / BLOCK) * BLOCKS_N + Math.floor(e / BLOCK);
    (data.blocks[b] ? inPatch : outside).push(err);
  }
  for (const [name, list] of [
    ['Patched', inPatch],
    ['Unpatched', outside]
  ] as const) {
    list.sort((a, b) => a - b);
    const q = (p: number) => list[Math.floor(p * (list.length - 1))] ?? 0;
    stats[`error${name}P50`] = q(0.5);
    stats[`error${name}P95`] = q(0.95);
    stats[`error${name}P99`] = q(0.99);
  }
}

// Pack ------------------------------------------------------------------------------------------
const raw = encodePack({ ...data, base: baseQ, spill: spillQ, body: bodyQ });
const gz = Object.fromEntries(
  encodeSections({ ...data, base: baseQ, spill: spillQ, body: bodyQ }).map((s) => [s.name, gzipSync(s.bytes, { level: 9 }).byteLength])
);
stats.bytesRaw = raw.byteLength;
stats.bytesBase = gz.base!;
stats.bytesRough = gz.rough!;
stats.bytesClass = gz.cls!;
stats.bytesPatches = gz.patches! + gz.scales! + gz.blocks!;
stats.bytesSpill = gz.spill!;
stats.bytesBody = gz.body!;
// Which pack this is: the viewer stamps it on the edits it saves, so they fold onto the right one.
stats.buildId = Date.now();
stats.bytesLidar = S * S * 2;
stats.patchThreshold = PATCH_THRESHOLD;
stats.patchStep = PATCH_STEP;
// The header carries the stats: encode again now that they are complete.
const final = gzipSync(encodePack({ ...data, base: baseQ, spill: spillQ, body: bodyQ }), { level: 9 });
await mkdir(path.dirname(PACK_FILE), { recursive: true });
await writeFile(PACK_FILE, final);

// The walls for the viewer, and what the build did on its own for a person to look over.
{
  // Copings and decks just clear of the ground as the pack rebuilds it.
  const packed = new TerrainSampler(data);
  const raised = clearOfGround(walls, decks, WALL_HALF, WALL_CAP, (e, n) => packed.height(e, n));
  log(`walls: ${raised.walls} coping points and ${raised.decks} decks lifted clear of the packed ground`);
}
{
  // The roads built by hand, and the ground painted by hand, for the viewer.
  await writeFile(ROADS_FILE, JSON.stringify({ roads }));
  const surface = replaySurface([...strokes, ...newStrokes], S);
  await writeFile(SURFACE_FILE, gzipSync(encodeSurface(surface), { level: 9 }));
  log(`roads: ${roads.length} built by hand; surface: ${surface.length} tiles of 64 m painted by hand`);
}
await writeFile(WALLS_FILE, gzipSync(encodeWalls(wallsFile(walls, decks, WALL_HALF, WALL_CAP, (e, n) => inDisc(e, n))), { level: 9 }));
if (unreal) {
  writeUnrealRest(unreal, new TerrainSampler(data), WALLS_FILE, log);
}
{
  const levels = bodies.filter((b): b is Body => b !== null);
  await writeFile(
    QA_FILE,
    JSON.stringify(
      {
        structures: { count: structures.length, highest: [...structures].sort((a, b) => b.rise - a.rise).slice(0, 40) },
        walls: { quayMetres: stats.wallQuay, retainingMetres: stats.wallRetaining, runs: walls.length },
        spikes: { count: spikes.length, first: spikes.slice(0, 100) },
        stillWater: {
          bodies: levels.length,
          // Levels a person should look at: below the lowest tide, or high for this flat country.
          odd: levels.filter((b) => b.level < -3 || b.level > 40).map((b) => ({ kind: b.kind, level: b.level }))
        }
      },
      null,
      2
    )
  );
  log(`QA: ${QA_FILE}`);
}

// The baked edits, written again if they were read in an older format or moved onto a new corner;
// the viewer's new strokes added to the strokes file, and its file put aside.
if (baked.tiles.size > 0 && (baked.readFormat < BAKED_FORMAT || baked.moved)) {
  const bytes = baked.encode();
  await writeFile(BAKED_EDITS_FILE, bytes);
  log(`edits: ${BAKED_EDITS_FILE} rewritten in the current format (${(bytes.byteLength / 1e6).toFixed(2)} MB)`);
}
if (newStrokes.length > 0 || newWallEdits.length > 0 || roadsChanged || strokesMoved) {
  const bytes = writeStrokes({ origin: { x: AREA.x0, y: AREA.y0 }, strokes: [...strokes, ...newStrokes], walls: wallEdits, roads });
  await mkdir(path.dirname(STROKES_FILE), { recursive: true });
  await writeFile(STROKES_FILE, bytes);
  await mkdir(EDITS_BACKUP_DIR, { recursive: true });
  const backup = path.join(EDITS_BACKUP_DIR, `${AREA.name}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  await rename(WORKING_EDITS_FILE, backup);
  log(`edits: ${newStrokes.length} strokes and ${newWallEdits.length} quay fixes added to ${STROKES_FILE} (${(bytes.byteLength / 1e3).toFixed(0)} kB); the viewer's file moved to ${backup}`);
}

const peaks = Array.from(blockPeak).sort((a, b) => a - b);
const report = {
  ...stats,
  blockPeakP50: peaks[Math.floor(0.5 * peaks.length)],
  blockPeakP90: peaks[Math.floor(0.9 * peaks.length)],
  blockPeakP99: peaks[Math.floor(0.99 * peaks.length)],
  noiseStd
};
await writeFile(REPORT_FILE, JSON.stringify(report, null, 2));

// `--debug`: a map of the blocks, 4 px each, north up. Red: over the threshold. Orange: grown
// into. Blue: sea. Grey: lighter the closer the block came to the threshold.
if (process.argv.includes('--debug')) {
  const px = 4;
  const w = BLOCKS_N * px;
  const img = new Uint8Array(w * w * 3);
  for (let by = 0; by < BLOCKS_N; by++) {
    for (let bx = 0; bx < BLOCKS_N; bx++) {
      const b = by * BLOCKS_N + bx;
      const centre = Math.floor(((by * BLOCK + BLOCK / 2) / BASE_CELL) | 0) * BASE_N + Math.floor((bx * BLOCK + BLOCK / 2) / BASE_CELL);
      const grey = 50 + Math.min(blockPeak[b]! / PATCH_THRESHOLD, 1) * 120;
      const rgb = significant[b]
        ? [220, 40, 40]
        : patched[b]
          ? [240, 160, 40]
          : data.cls[centre] === GroundClass.Sea
            ? [40, 70, 140]
            : [grey, grey, grey];
      for (let y = 0; y < px; y++) {
        for (let x = 0; x < px; x++) {
          const at = ((w - 1 - (by * px + y)) * w + bx * px + x) * 3;
          img.set(rgb, at);
        }
      }
    }
  }
  const file = path.join(path.dirname(REPORT_FILE), `${AREA.name}-blocks.ppm`);
  await writeFile(file, Buffer.concat([Buffer.from(`P6 ${w} ${w} 255\n`), img]));
  log(`debug map: ${file}`);

  // The sea at the highest tide, per 2 m cell, north up, downscaled 4×: blue where it reaches,
  // green where the ground is below it but something shuts it off, grey above it.
  const M = S / SPILL_STEP;
  const d = 4;
  const v = M / d;
  const sea = new Uint8Array(v * v * 3);
  for (let J = 0; J < v; J++) {
    for (let I = 0; I < v; I++) {
      let reached = 0;
      let shut = 0;
      for (let y = 0; y < d; y++) {
        for (let x = 0; x < d; x++) {
          const m = (J * d + y) * M + I * d + x;
          if (ground2[m]! >= HAT) continue;
          if (spill2[m]! < HAT) reached++;
          else shut++;
        }
      }
      const rgb = reached >= shut && reached > 0 ? [40, 90, 200] : shut > 0 ? [40, 170, 60] : [120, 120, 120];
      sea.set(rgb, ((v - 1 - J) * v + I) * 3);
    }
  }
  const seaFile = path.join(path.dirname(REPORT_FILE), `${AREA.name}-sea-at-hat.ppm`);
  await writeFile(seaFile, Buffer.concat([Buffer.from(`P6 ${v} ${v} 255\n`), sea]));
  log(`debug map: ${seaFile}`);
}

const mb = (b: number) => `${(b / 1e6).toFixed(2)} MB`;
log(`pack: ${mb(final.byteLength)} gzipped (${mb(raw.byteLength)} raw) at ${PACK_FILE}`);
console.log(
  `  base ${mb(stats.bytesBase)}, roughness ${mb(stats.bytesRough)}, classes ${mb(stats.bytesClass)}, patches ${mb(stats.bytesPatches)}, ` +
    `spill ${mb(stats.bytesSpill)}, still water ${mb(stats.bytesBody)}`
);
console.log(`  vs the LiDAR at 1 m as 16-bit: ${mb(stats.bytesLidar)} (${(stats.bytesLidar / final.byteLength).toFixed(0)}x)`);
console.log(
  `  error, patched blocks: p50 ${stats.errorPatchedP50!.toFixed(3)} p95 ${stats.errorPatchedP95!.toFixed(3)} p99 ${stats.errorPatchedP99!.toFixed(3)} m`
);
console.log(
  `  error, elsewhere: p50 ${stats.errorUnpatchedP50!.toFixed(3)} p95 ${stats.errorUnpatchedP95!.toFixed(3)} p99 ${stats.errorUnpatchedP99!.toFixed(3)} m`
);
