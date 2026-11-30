/**
 * Hand edits as strokes: every dab the viewer's brushes made (tool, where, how wide, how much),
 * kept in order in terrain-edits/<area>.strokes.gz and replayed on the ground at every build,
 * like Flight Simulator's terraforming: never baked into the data, so they hold whatever the
 * pipeline becomes. A flatten keeps its level; a raise or a dig moves whatever ground is there.
 *
 * The brush is the viewer's (src/terrain/edits.ts): weight (1 − (d/r)²)² inside radius r, over
 * the 1 m samples. A road's stroke grades the ground under it as the viewer did
 * (src/terrain/road-design.ts, gradeRoad); a surface stroke paints what the ground is made of,
 * replayed apart (replaySurface) into a file for the viewer.
 *
 * The same file keeps the fixes to the quays (src/terrain/wall-edits.ts), replayed on the walls
 * the build finds, and every road on the map.
 */
import { gunzipSync, gzipSync } from 'node:zlib';

import { EDIT_TILE, type Stroke } from '../../src/terrain/edits.ts';
import { gradeRoad, moveRoad, type RoadSpec } from '../../src/terrain/road-design.ts';
import type { SurfaceTile } from '../../src/terrain/surface-format.ts';
import { moveWallEdits, type WallEdit } from '../../src/terrain/wall-edits.ts';

/** Lambert-93 metres of the corner the dabs are placed from. */
export interface Origin {
  x: number;
  y: number;
}

export interface StrokesFile {
  /** The corner they were placed from. */
  origin: Origin;
  strokes: Stroke[];
  walls: WallEdit[];
  roads: RoadSpec[];
}

/** The strokes, the quay fixes and the roads, and the corner they were placed from. */
export function readStrokes(file: Buffer): StrokesFile {
  const read = JSON.parse(gunzipSync(file).toString('utf8')) as Partial<StrokesFile> & { origin: Origin; strokes: Stroke[] };
  return { origin: read.origin, strokes: read.strokes, walls: read.walls ?? [], roads: read.roads ?? [] };
}

export function writeStrokes(file: StrokesFile): Buffer {
  return gzipSync(JSON.stringify(file), { level: 9 });
}

/** Everything in a strokes file moved by (de, dn) metres. */
export function moveAll(file: Omit<StrokesFile, 'origin'>, de: number, dn: number): Omit<StrokesFile, 'origin'> {
  return { strokes: moveStrokes(file.strokes, de, dn), walls: moveWallEdits(file.walls, de, dn), roads: file.roads.map((r) => moveRoad(r, de, dn)) };
}

/** The strokes moved by (de, dn) metres: placed from a corner that far south-west. */
export function moveStrokes(strokes: Stroke[], de: number, dn: number): Stroke[] {
  if (de === 0 && dn === 0) return strokes;
  return strokes.map((s) => {
    const dabs = s.dabs.slice();
    for (let k = 0; k + 3 < dabs.length; k += 4) {
      dabs[k] = dabs[k]! + de;
      dabs[k + 1] = dabs[k + 1]! + dn;
    }
    return { ...s, dabs, ...(s.road ? { road: moveRoad(s.road, de, dn) } : {}) };
  });
}

/** Replays strokes on a 1 m grid (row-major, south row first), in order. Returns the dabs replayed. */
export function replayStrokes(H: Float32Array, size: number, strokes: Stroke[]): number {
  // The ground before any stroke, for Restore, taken a tile at a time as strokes first reach it.
  const TILE = 64;
  const original = new Map<number, Float32Array>();
  const keepOriginal = (i: number, j: number) => {
    const key = Math.floor(j / TILE) * 4096 + Math.floor(i / TILE);
    if (original.has(key)) return;
    const tile = new Float32Array(TILE * TILE);
    const ti = Math.floor(i / TILE) * TILE;
    const tj = Math.floor(j / TILE) * TILE;
    for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) tile[y * TILE + x] = H[Math.min(tj + y, size - 1) * size + Math.min(ti + x, size - 1)]!;
    original.set(key, tile);
  };
  const originalAt = (i: number, j: number) => original.get(Math.floor(j / TILE) * 4096 + Math.floor(i / TILE))![(j % TILE) * TILE + (i % TILE)]!;

  let dabs = 0;
  for (const stroke of strokes) {
    // Paint changes what the ground is made of, not its height.
    if (stroke.tool === 'surface') continue;
    if (stroke.tool === 'road') {
      if (stroke.road) {
        gradeRoad(stroke.road, size, (i, j, target, w) => {
          keepOriginal(i, j);
          const k2 = j * size + i;
          H[k2] = H[k2]! + (target - H[k2]!) * w;
        });
      }
      continue;
    }
    for (let k = 0; k + 3 < stroke.dabs.length; k += 4) {
      const e = stroke.dabs[k]!;
      const n = stroke.dabs[k + 1]!;
      const r = stroke.dabs[k + 2]!;
      const amount = stroke.dabs[k + 3]!;
      const i0 = Math.max(Math.ceil(e - r), 0);
      const i1 = Math.min(Math.floor(e + r), size - 1);
      const j0 = Math.max(Math.ceil(n - r), 0);
      const j1 = Math.min(Math.floor(n + r), size - 1);
      // Every tile the dab reaches keeps its ground from before any stroke.
      for (let tj = Math.floor(j0 / TILE); tj <= Math.floor(j1 / TILE); tj++) {
        for (let ti = Math.floor(i0 / TILE); ti <= Math.floor(i1 / TILE); ti++) keepOriginal(ti * TILE, tj * TILE);
      }
      let blurred: ((i: number, j: number) => number) | null = null;
      if (stroke.tool === 'smooth') blurred = blurAround(H, size, e, n, r);
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const d = Math.hypot(i - e, j - n) / r;
          if (d >= 1) continue;
          const w = (1 - d * d) ** 2;
          const k2 = j * size + i;
          const z = H[k2]!;
          switch (stroke.tool) {
            case 'raise':
            case 'lower':
              H[k2] = z + amount * w;
              break;
            case 'flatten':
              H[k2] = z + (stroke.level! - z) * amount * w;
              break;
            case 'smooth':
              H[k2] = z + (blurred!(i, j) - z) * amount * w;
              break;
            case 'restore':
              H[k2] = z + (originalAt(i, j) - z) * amount * w;
              break;
          }
        }
      }
      dabs++;
    }
  }
  return dabs;
}

/**
 * The surface strokes replayed, in order, on 64 m tiles of a code per metre (src/terrain/surface.ts):
 * every sample inside a dab's radius takes the stroke's surface. Tiles left with nothing painted
 * but the build's own are dropped.
 */
export function replaySurface(strokes: Stroke[], size: number): SurfaceTile[] {
  const T = EDIT_TILE;
  const tiles = new Map<number, SurfaceTile>();
  for (const stroke of strokes) {
    if (stroke.tool !== 'surface' || stroke.surface === undefined) continue;
    for (let k = 0; k + 3 < stroke.dabs.length; k += 4) {
      const [e, n, r] = [stroke.dabs[k]!, stroke.dabs[k + 1]!, stroke.dabs[k + 2]!];
      for (let j = Math.max(Math.ceil(n - r), 0); j <= Math.min(Math.floor(n + r), size - 1); j++) {
        for (let i = Math.max(Math.ceil(e - r), 0); i <= Math.min(Math.floor(e + r), size - 1); i++) {
          if (Math.hypot(i - e, j - n) >= r) continue;
          const tx = Math.floor(i / T);
          const ty = Math.floor(j / T);
          const key = ty * 4096 + tx;
          let tile = tiles.get(key);
          if (!tile) tiles.set(key, (tile = { tx, ty, codes: new Uint8Array(T * T) }));
          tile.codes[(j % T) * T + (i % T)] = stroke.surface;
        }
      }
    }
  }
  return [...tiles.values()].filter((t) => t.codes.some((c) => c > 1));
}

/** The ground around a dab, box-blurred over a sixth of its radius (at least a metre), as the viewer's Smooth. */
function blurAround(H: Float32Array, size: number, e: number, n: number, r: number): (i: number, j: number) => number {
  const m = Math.max(1, Math.round(r / 6));
  const i0 = Math.ceil(e - r) - m;
  const j0 = Math.ceil(n - r) - m;
  const w = Math.floor(e + r) + m - i0 + 1;
  const h = Math.floor(n + r) + m - j0 + 1;
  const clamp = (v: number) => Math.min(Math.max(v, 0), size - 1);
  let grid = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) grid[y * w + x] = H[clamp(j0 + y) * size + clamp(i0 + x)]!;
  for (const [dx, dy] of [
    [1, 0],
    [0, 1]
  ] as const) {
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let sum = 0;
        let count = 0;
        for (let t = -m; t <= m; t++) {
          const xx = x + t * dx;
          const yy = y + t * dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          sum += grid[yy * w + xx]!;
          count++;
        }
        out[y * w + x] = sum / count;
      }
    }
    grid = out;
  }
  const blurred = grid;
  return (i, j) => blurred[(j - j0) * w + (i - i0)]!;
}
