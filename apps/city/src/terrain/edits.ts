/**
 * Hand edits on top of the pack: a third pass the user paints in the viewer.
 *
 *   height = base + roughness × noise × keep + patch + delta
 *
 * `delta` (metres) and `keep` (how much of the seeded noise survives, 0–1) are stored every metre,
 * in tiles of 64 m that exist only where something was painted, and read bilinearly. Flattening
 * a quay both moves it and takes its noise away, so it comes out flat.
 *
 * The same tiles carry what the ground is made of where a person painted it (surface.ts): the
 * paint since the last build, and the paint the last build replayed (surface-format.ts) under it.
 * The fixes to the quays (wall-edits.ts) are kept beside them, as operations, and the roads built
 * by hand (road-design.ts), each grading the ground under it as a stroke.
 *
 * Saved as JSON next to the viewer (public/terrain-edits/<area>.json): delta as int16 centimetres,
 * keep and surface as bytes, all base64. glsl.ts reads the same tiles on the GPU (gpu.ts uploads
 * them).
 */
import type { TerrainSampler } from './height.ts';
import { gradeRoad, type RoadSpec } from './road-design.ts';
import type { SurfaceTile } from './surface-format.ts';
import type { WallEdit } from './wall-edits.ts';

export const EDIT_TILE = 64;
const T2 = EDIT_TILE * EDIT_TILE;

export interface EditTile {
  tx: number;
  ty: number;
  /** Its layer in the GPU atlas, in order of creation. */
  slot: number;
  delta: Float32Array;
  keep: Float32Array;
  /** The surface painted since the last build (surface.ts codes, 0 none), and the one the last build replayed. */
  surface: Uint8Array;
  built: Uint8Array;
  /** The pack's own ground here, without noise (base + patch), and the noise at full strength. */
  fixed: Float32Array;
  noise: Float32Array;
}

/** A brush stroke as the build replays it (scripts/terrain/strokes.ts): its dabs, in order. */
export interface Stroke {
  tool: 'raise' | 'lower' | 'flatten' | 'smooth' | 'restore' | 'surface' | 'road';
  /** Flatten's level, metres. */
  level?: number;
  /** The surface painted (surface.ts code). */
  surface?: number;
  /** The road whose ground this grades (no dabs: the road says where). */
  road?: RoadSpec;
  /**
   * Per dab: e, n (area metres), radius (m) and amount: metres at the centre for Raise and Lower,
   * the fraction of the way for the others; for a surface, every sample inside the radius takes it.
   */
  dabs: number[];
}

export interface EditsFile {
  version: 2;
  area: string;
  /** The pack they were painted on (its stats.buildId): the build folds them onto that one only. */
  pack?: number;
  tile: number;
  tiles: { x: number; y: number; delta: string; keep: string; surface?: string }[];
  /** The strokes that made the tiles, which the build replays. */
  strokes: Stroke[];
  /** The fixes to the quays, in order, which the build replays too. */
  walls?: WallEdit[];
  /** Every road on the map, those of earlier builds included. */
  roads?: RoadSpec[];
}

type Snapshot = { tiles: Map<number, { delta: Float32Array; keep: Float32Array; surface: Uint8Array }>; strokes: Stroke[]; walls: WallEdit[]; roads: RoadSpec[] };

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let k = 0; k < bytes.length; k += 0x8000) s += String.fromCharCode(...bytes.subarray(k, k + 0x8000));
  return btoa(s);
}

function fromBase64(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let k = 0; k < s.length; k++) out[k] = s.charCodeAt(k);
  return out;
}

export class TerrainEdits {
  readonly perSide: number;
  private readonly tiles = new Map<number, EditTile>();
  private readonly order: EditTile[] = [];
  /** Tiles changed since the GPU last took them. */
  readonly dirty = new Set<EditTile>();
  /** Lowest and highest delta ever painted: the terrain's culling boxes widen by as much. */
  low = 0;
  high = 0;
  /** Bumped on every change, so whoever caches heights knows to look again. */
  version = 0;
  readonly out = { delta: 0, keep: 1 };
  /** The pack being painted on, stamped on the saved file. */
  pack: number | undefined;
  /** Every stroke painted on this pack, in order: what the build replays. */
  strokes: Stroke[] = [];
  /** Every fix to the quays since the last build, in order; a new array on every change. */
  walls: WallEdit[] = [];
  /** Every road on the map, and those the last build laid; new arrays on every change. */
  roads: RoadSpec[] = [];
  builtRoads: RoadSpec[] = [];
  private current: Stroke | null = null;

  private undoStack: Snapshot[] = [];
  private redoStack: Snapshot[] = [];
  private stroke: Snapshot | null = null;

  constructor(
    private readonly sampler: TerrainSampler,
    readonly area: string
  ) {
    this.perSide = Math.ceil(sampler.size / EDIT_TILE);
  }

  get tileCount(): number {
    return this.order.length;
  }

  /** Strokes and wall fixes since the last build. */
  get changes(): number {
    return this.strokes.length + this.walls.length;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /** All tiles, in slot order (the GPU atlas's layers). */
  all(): readonly EditTile[] {
    return this.order;
  }

  tileAt(tx: number, ty: number): EditTile | undefined {
    return this.tiles.get(ty * this.perSide + tx);
  }

  /** The tile holding sample (i, j), made on first touch with the pack's ground cached in it. */
  ensure(tx: number, ty: number): EditTile {
    const key = ty * this.perSide + tx;
    let tile = this.tiles.get(key);
    if (tile) return tile;
    tile = {
      tx,
      ty,
      slot: this.order.length,
      delta: new Float32Array(T2),
      keep: new Float32Array(T2).fill(1),
      surface: new Uint8Array(T2),
      built: new Uint8Array(T2),
      fixed: new Float32Array(T2),
      noise: new Float32Array(T2)
    };
    const s = this.sampler;
    for (let y = 0; y < EDIT_TILE; y++) {
      for (let x = 0; x < EDIT_TILE; x++) {
        const e = s.clamp(tx * EDIT_TILE + x);
        const n = s.clamp(ty * EDIT_TILE + y);
        tile.fixed[y * EDIT_TILE + x] = s.base(e, n) + s.patch(e, n);
        tile.noise[y * EDIT_TILE + x] = s.noise(e, n);
      }
    }
    this.tiles.set(key, tile);
    this.order.push(tile);
    return tile;
  }

  /** Delta and keep at the 1 m sample (i, j), clamped to the area. */
  private texel(i: number, j: number): void {
    const last = this.sampler.size - 1;
    const x = Math.min(Math.max(i, 0), last);
    const y = Math.min(Math.max(j, 0), last);
    const tile = this.tiles.get(Math.floor(y / EDIT_TILE) * this.perSide + Math.floor(x / EDIT_TILE));
    if (!tile) {
      this.out.delta = 0;
      this.out.keep = 1;
      return;
    }
    const k = (y % EDIT_TILE) * EDIT_TILE + (x % EDIT_TILE);
    this.out.delta = tile.delta[k]!;
    this.out.keep = tile.keep[k]!;
  }

  /** Bilinear delta and keep at (e, n), into `this.out`. */
  sample(e: number, n: number): { delta: number; keep: number } {
    if (this.order.length === 0) {
      this.out.delta = 0;
      this.out.keep = 1;
      return this.out;
    }
    const i = Math.floor(e);
    const j = Math.floor(n);
    const fx = e - i;
    const fy = n - j;
    this.texel(i, j);
    const d00 = this.out.delta;
    const k00 = this.out.keep;
    this.texel(i + 1, j);
    const d10 = this.out.delta;
    const k10 = this.out.keep;
    this.texel(i, j + 1);
    const d01 = this.out.delta;
    const k01 = this.out.keep;
    this.texel(i + 1, j + 1);
    const d11 = this.out.delta;
    const k11 = this.out.keep;
    const d0 = d00 + (d10 - d00) * fx;
    const d1 = d01 + (d11 - d01) * fx;
    const k0 = k00 + (k10 - k00) * fx;
    const k1 = k01 + (k11 - k01) * fx;
    this.out.delta = d0 + (d1 - d0) * fy;
    this.out.keep = k0 + (k1 - k0) * fy;
    return this.out;
  }

  /** The surface painted at the sample nearest (e, n): since the last build, else by it; 0 for none. */
  surfaceAt(e: number, n: number): number {
    if (this.order.length === 0) return 0;
    const last = this.sampler.size - 1;
    const x = Math.min(Math.max(Math.round(e), 0), last);
    const y = Math.min(Math.max(Math.round(n), 0), last);
    const tile = this.tiles.get(Math.floor(y / EDIT_TILE) * this.perSide + Math.floor(x / EDIT_TILE));
    if (!tile) return 0;
    const k = (y % EDIT_TILE) * EDIT_TILE + (x % EDIT_TILE);
    return tile.surface[k] || tile.built[k]!;
  }

  /** The surface the last build replayed, under whatever is painted since. */
  loadBuiltSurface(tiles: SurfaceTile[]): void {
    for (const t of tiles) {
      const tile = this.ensure(t.tx, t.ty);
      tile.built.set(t.codes);
      this.dirty.add(tile);
    }
    this.version++;
  }

  /**
   * Visits every 1 m sample within `radius` of (e, n) with its brush weight (1 at the centre,
   * easing to 0 at the rim), making tiles as needed and recording them for undo.
   */
  brush(e: number, n: number, radius: number, visit: (tile: EditTile, k: number, w: number, i: number, j: number) => void): void {
    const last = this.sampler.size - 1;
    const i0 = Math.max(Math.ceil(e - radius), 0);
    const i1 = Math.min(Math.floor(e + radius), last);
    const j0 = Math.max(Math.ceil(n - radius), 0);
    const j1 = Math.min(Math.floor(n + radius), last);
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const d = Math.hypot(i - e, j - n) / radius;
        if (d >= 1) continue;
        const t = 1 - d * d;
        const tile = this.ensure(Math.floor(i / EDIT_TILE), Math.floor(j / EDIT_TILE));
        this.record(tile);
        visit(tile, (j % EDIT_TILE) * EDIT_TILE + (i % EDIT_TILE), t * t, i, j);
        this.dirty.add(tile);
      }
    }
    this.version++;
  }

  /** The full height at a sample, from the tile's cache (all layers on). */
  static height(tile: EditTile, k: number): number {
    return tile.fixed[k]! + tile.noise[k]! * tile.keep[k]! + tile.delta[k]!;
  }

  /** Moves a sample a fraction `a` of the way to height `target`, taking its noise with it. */
  static pull(tile: EditTile, k: number, target: number, a: number): void {
    tile.keep[k] = tile.keep[k]! * (1 - a);
    tile.delta[k] = (1 - a) * tile.delta[k]! + a * (target - tile.fixed[k]!);
  }

  /** Grows the culling margin to cover these tiles. */
  private widen(tiles: Iterable<EditTile>): void {
    for (const tile of tiles) {
      for (let k = 0; k < T2; k++) {
        this.low = Math.min(this.low, tile.delta[k]!);
        this.high = Math.max(this.high, tile.delta[k]!);
      }
    }
  }

  beginStroke(tool?: Stroke['tool'], level?: number, surface?: number): void {
    this.stroke = { tiles: new Map(), strokes: this.strokes.slice(), walls: this.walls, roads: this.roads };
    this.current = tool ? { tool, ...(level === undefined ? {} : { level }), ...(surface === undefined ? {} : { surface }), dabs: [] } : null;
  }

  /** Notes a dab of the stroke under way, for the build to replay. */
  dab(e: number, n: number, radius: number, amount: number): void {
    this.current?.dabs.push(Math.round(e * 100) / 100, Math.round(n * 100) / 100, radius, Math.round(amount * 1e5) / 1e5);
  }

  endStroke(): void {
    if (this.current && (this.current.dabs.length > 0 || this.current.road)) this.strokes.push(this.current);
    this.current = null;
    if (this.stroke) this.widen([...this.stroke.tiles.keys()].map((key) => this.tiles.get(key)!));
    if (this.stroke && (this.stroke.tiles.size > 0 || this.stroke.walls !== this.walls || this.stroke.roads !== this.roads)) this.pushUndo(this.stroke);
    this.stroke = null;
  }

  private pushUndo(snapshot: Snapshot): void {
    this.undoStack.push(snapshot);
    if (this.undoStack.length > 60) this.undoStack.shift();
    this.redoStack = [];
  }

  /**
   * A fix to the quays, as one step to undo. An erase being dragged is `wallEdit` with no dabs yet,
   * then `eraseDab` as it goes, and `endWallEdit` once it stops (dropped if it never touched).
   */
  wallEdit(edit: WallEdit): void {
    this.pushUndo({ tiles: new Map(), strokes: this.strokes, walls: this.walls, roads: this.roads });
    this.walls = [...this.walls, edit];
    this.version++;
  }

  /** Adds a dab to the erase being dragged: a new array, so whoever draws the walls sees the change. */
  eraseDab(e: number, n: number, radius: number): void {
    const last = this.walls[this.walls.length - 1];
    if (last?.op !== 'erase') return;
    this.walls = [...this.walls.slice(0, -1), { op: 'erase', dabs: [...last.dabs, Math.round(e * 100) / 100, Math.round(n * 100) / 100, radius] }];
    this.version++;
  }

  endWallEdit(): void {
    const last = this.walls[this.walls.length - 1];
    if (last?.op === 'erase' && last.dabs.length === 0) {
      this.walls = this.walls.slice(0, -1);
      this.undoStack.pop();
    }
  }

  /** A road laid, and the ground graded under it and eased back into the land, as one step to undo. */
  addRoad(spec: RoadSpec): void {
    this.beginStroke('road');
    this.current!.road = spec;
    const tiles = new Set<EditTile>();
    gradeRoad(spec, this.sampler.size, (i, j, target, weight) => {
      const tile = this.ensure(Math.floor(i / EDIT_TILE), Math.floor(j / EDIT_TILE));
      this.record(tile);
      TerrainEdits.pull(tile, (j % EDIT_TILE) * EDIT_TILE + (i % EDIT_TILE), target, weight);
      tiles.add(tile);
    });
    for (const tile of tiles) this.dirty.add(tile);
    this.roads = [...this.roads, spec];
    this.version++;
    this.endStroke();
  }

  /** A road changed in place (its crossings, its lights), as one step to undo. */
  updateRoad(spec: RoadSpec): void {
    this.updateRoads([spec]);
  }

  /** Roads changed in place together (a junction's lights on all its roads), as one step to undo. */
  updateRoads(specs: RoadSpec[]): void {
    this.pushUndo({ tiles: new Map(), strokes: this.strokes, walls: this.walls, roads: this.roads });
    const byId = new Map(specs.map((r) => [r.id, r]));
    this.roads = this.roads.map((r) => byId.get(r.id) ?? r);
    this.version++;
  }

  /** Roads taken off the map (the ground they graded stays as it is), as one step to undo. */
  removeRoads(ids: readonly string[]): void {
    const keep = this.roads.filter((r) => !ids.includes(r.id));
    if (keep.length === this.roads.length) return;
    this.pushUndo({ tiles: new Map(), strokes: this.strokes, walls: this.walls, roads: this.roads });
    this.roads = keep;
    this.version++;
  }

  private record(tile: EditTile): void {
    const key = tile.ty * this.perSide + tile.tx;
    if (this.stroke && !this.stroke.tiles.has(key)) this.stroke.tiles.set(key, { delta: tile.delta.slice(), keep: tile.keep.slice(), surface: tile.surface.slice() });
  }

  private swap(from: Snapshot[], to: Snapshot[]): boolean {
    const snap = from.pop();
    if (!snap) return false;
    const back: Snapshot = { tiles: new Map(), strokes: this.strokes, walls: this.walls, roads: this.roads };
    for (const [key, saved] of snap.tiles) {
      const tile = this.tiles.get(key)!;
      back.tiles.set(key, { delta: tile.delta.slice(), keep: tile.keep.slice(), surface: tile.surface.slice() });
      tile.delta.set(saved.delta);
      tile.keep.set(saved.keep);
      tile.surface.set(saved.surface);
      this.dirty.add(tile);
    }
    this.strokes = snap.strokes;
    this.walls = snap.walls;
    this.roads = snap.roads;
    to.push(back);
    this.widen([...snap.tiles.keys()].map((key) => this.tiles.get(key)!));
    this.version++;
    return true;
  }

  undo(): boolean {
    return this.swap(this.undoStack, this.redoStack);
  }

  redo(): boolean {
    return this.swap(this.redoStack, this.undoStack);
  }

  /** Back to the pack's ground everywhere, as one undoable step: the strokes, the paint and the wall fixes so far go too. */
  clear(): void {
    this.beginStroke();
    this.strokes = [];
    this.walls = [];
    this.roads = this.builtRoads;
    for (const tile of this.order) {
      this.record(tile);
      tile.delta.fill(0);
      tile.keep.fill(1);
      tile.surface.fill(0);
      this.dirty.add(tile);
    }
    this.version++;
    this.endStroke();
  }

  toFile(): EditsFile {
    const tiles: EditsFile['tiles'] = [];
    for (const tile of this.order) {
      let touched = false;
      let painted = false;
      const delta = new Int16Array(T2);
      const keep = new Uint8Array(T2);
      for (let k = 0; k < T2; k++) {
        delta[k] = Math.max(-32768, Math.min(32767, Math.round(tile.delta[k]! * 100)));
        keep[k] = Math.round(tile.keep[k]! * 255);
        if (delta[k] !== 0 || keep[k] !== 255) touched = true;
        if (tile.surface[k] !== 0) painted = true;
      }
      if (!touched && !painted) continue;
      tiles.push({
        x: tile.tx,
        y: tile.ty,
        delta: toBase64(new Uint8Array(delta.buffer)),
        keep: toBase64(keep),
        ...(painted ? { surface: toBase64(tile.surface) } : {})
      });
    }
    return { version: 2, area: this.area, pack: this.pack, tile: EDIT_TILE, tiles, strokes: this.strokes, walls: this.walls, roads: this.roads };
  }

  load(file: EditsFile): void {
    if (file.version !== 2 || file.tile !== EDIT_TILE) throw new Error(`edits file version ${file.version}, tile ${file.tile}`);
    this.strokes = file.strokes;
    this.walls = file.walls ?? [];
    if (file.roads) this.roads = file.roads;
    for (const t of file.tiles) {
      const tile = this.ensure(t.x, t.y);
      const delta = new Int16Array(fromBase64(t.delta).buffer);
      const keep = fromBase64(t.keep);
      for (let k = 0; k < T2; k++) {
        tile.delta[k] = delta[k]! / 100;
        tile.keep[k] = keep[k]! / 255;
      }
      if (t.surface) tile.surface.set(fromBase64(t.surface));
      this.dirty.add(tile);
    }
    this.widen(this.order);
    this.version++;
  }
}
