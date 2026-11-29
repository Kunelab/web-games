/**
 * Quays and retaining walls, from IGN BD TOPO's lines and the LiDAR's drop.
 *
 * 1. Found: every 2 m along a line, the drop is looked for within a few metres either side (the
 *    vector and the LiDAR disagree by that much), the line moved onto it, and the top and the foot
 *    read on each side. Stretches without a drop are not walls.
 * 2. Kept only where a wall belongs: along the port's basins and the canals, and at the deep-water
 *    berths where ships lie (a beach's sea wall, a slipway or a garden's retaining wall becomes
 *    ground again).
 * 3. Joined: runs that carry on from one another (end to end, or an end short of another wall's
 *    side) across a gap under 5 m become one, so no ramp of ground shows through the gap.
 * 4. Decked: where two walls run side by side less than 5 m apart, a flat concrete deck spans
 *    them: a pier between two water faces is levelled across at the walls' tops; a terrace below a
 *    higher wall is paved to it; a dry slot between two low faces gets a floor.
 * 5. Levelled: a wall's top is the ground 4–8 m back from it (beyond the edge of a hand edit's
 *    blur), unless that ground falls away again (a narrow crest standing in water).
 * 6. Squared: the ground is set to the top on the high side and to the foot on the low side, with
 *    the step on the wall's middle line, and to the decks' levels under them; the build keeps every
 *    2 m of it in the blocks walls pass through, so the step stays inside the wall the viewer draws.
 *
 * Grids are 1 m, row-major, south row first, in area metres.
 */
import type { Deck, WallsData } from '../../src/terrain/walls-format.ts';
import { type Feature, lines } from './curate.ts';
import { bilinear, median, medianFilter } from './grid.ts';

export interface BuildPoint {
  e: number;
  n: number;
  /** The ground on the high side and at the foot, IGN69 metres. */
  top: number;
  foot: number;
  /** Unit normal towards the high side (area metres). */
  hx: number;
  hy: number;
  /** How far down the faces go (set by `wallBottoms`). */
  bottom?: number;
  /** How far out from the line the ground on top is brought up to the top (set by `levelTops`). */
  fill?: number;
}

export interface BuildWall {
  kind: 'quay' | 'retaining';
  points: BuildPoint[];
}

export function findWalls(H: Float32Array, size: number, features: Feature[], x0: number, y0: number, minDrop: number, reach: number): BuildWall[] {
  const walls: BuildWall[] = [];
  for (const f of features) {
    const nature = String(f.properties.nature ?? '');
    const kind = nature === 'Quai' ? 'quay' : nature === 'Mur de soutènement' ? 'retaining' : null;
    if (!kind) continue;
    for (const line of lines(f, x0, y0)) {
      // Resample every 2 m.
      const pts: { e: number; n: number; ux: number; uy: number }[] = [];
      for (let k = 0; k + 1 < line.length; k++) {
        const [ax, ay] = line[k]!;
        const [bx, by] = line[k + 1]!;
        const len = Math.hypot(bx - ax, by - ay);
        if (len < 1e-6) continue;
        const steps = Math.max(1, Math.round(len / 2));
        for (let s = 0; s < steps; s++) pts.push({ e: ax + ((bx - ax) * s) / steps, n: ay + ((by - ay) * s) / steps, ux: (bx - ax) / len, uy: (by - ay) / len });
      }
      // And the line's last vertex, so a run reaches the end of its line.
      const last = pts[pts.length - 1];
      if (last) pts.push({ e: line[line.length - 1]![0], n: line[line.length - 1]![1], ux: last.ux, uy: last.uy });
      if (pts.length < 3) continue;
      // Along the normal, where the ground drops most.
      const offsets: number[] = [];
      const drops: number[] = [];
      for (const p of pts) {
        const nx = -p.uy;
        const ny = p.ux;
        let best = 0;
        let bestDrop = 0;
        for (let s = -reach; s <= reach; s += 0.5) {
          const hi = bilinear(H, size, p.e + nx * (s + 1.5), p.n + ny * (s + 1.5));
          const lo = bilinear(H, size, p.e + nx * (s - 1.5), p.n + ny * (s - 1.5));
          if (Math.abs(hi - lo) > Math.abs(bestDrop)) [best, bestDrop] = [s, hi - lo];
        }
        offsets.push(best);
        drops.push(bestDrop);
      }
      const shift = medianFilter(offsets, 3);
      const run: BuildPoint[] = [];
      const flush = () => {
        if (run.length >= 3) {
          const top = medianFilter(run.map((r) => r.top), 3);
          const foot = medianFilter(run.map((r) => r.foot), 3);
          walls.push({ kind, points: run.map((r, k) => ({ ...r, top: top[k]!, foot: foot[k]! })) });
        }
        run.length = 0;
      };
      pts.forEach((p, k) => {
        if (Math.abs(drops[k]!) < minDrop) {
          flush();
          return;
        }
        // The high side is where the drop comes from; read the top and the foot 2–5 m away.
        const side = Math.sign(drops[k]!);
        const hx = -p.uy * side;
        const hy = p.ux * side;
        const e = p.e - p.uy * shift[k]!;
        const n = p.n + p.ux * shift[k]!;
        const top = median([2, 3, 4, 5].map((d) => bilinear(H, size, e + hx * d, n + hy * d)));
        const foot = Math.min(...[2, 3, 4, 5, 6].map((d) => bilinear(H, size, e - hx * d, n - hy * d)));
        if (top - foot < minDrop) {
          flush();
          return;
        }
        run.push({ e, n, top, foot, hx, hy });
      });
      flush();
    }
  }
  return walls;
}

/**
 * Only the walls that `keep` keeps, point by point: a run is cut where it stops being kept, and
 * pieces under 3 points are dropped.
 */
export function keepWalls(walls: BuildWall[], keep: (w: BuildWall, p: BuildPoint) => boolean): BuildWall[] {
  const out: BuildWall[] = [];
  for (const w of walls) {
    let run: BuildPoint[] = [];
    const flush = () => {
      if (run.length >= 3) out.push({ kind: w.kind, points: run });
      run = [];
    };
    for (const p of w.points) {
      if (keep(w, p)) run.push(p);
      else flush();
    }
    flush();
  }
  return out;
}

/** Points every 2 m or less from a to b (both excluded), their values in between. */
function bridge(a: BuildPoint, b: BuildPoint): BuildPoint[] {
  const len = Math.hypot(b.e - a.e, b.n - a.n);
  const steps = Math.ceil(len / 2);
  const out: BuildPoint[] = [];
  for (let s = 1; s < steps; s++) {
    const t = s / steps;
    const hx = a.hx + (b.hx - a.hx) * t;
    const hy = a.hy + (b.hy - a.hy) * t;
    const hl = Math.hypot(hx, hy) || 1;
    out.push({ e: a.e + (b.e - a.e) * t, n: a.n + (b.n - a.n) * t, top: a.top + (b.top - a.top) * t, foot: a.foot + (b.foot - a.foot) * t, hx: hx / hl, hy: hy / hl });
  }
  return out;
}

/** Outward direction at a run's start (`end` false) or end. */
function outward(w: BuildWall, end: boolean): { x: number; y: number } {
  const p = w.points;
  const a = end ? p[p.length - 1]! : p[0]!;
  const b = end ? p[Math.max(0, p.length - 4)]! : p[Math.min(p.length - 1, 3)]!;
  const len = Math.hypot(a.e - b.e, a.n - b.n) || 1;
  return { x: (a.e - b.e) / len, y: (a.n - b.n) / len };
}

/** Segments of all runs in 16 m buckets, for finding what a ray meets. */
class SegmentIndex {
  private readonly cells = new Map<number, [number, number][]>();
  constructor(private readonly walls: BuildWall[]) {
    walls.forEach((w, r) => {
      for (let k = 0; k + 1 < w.points.length; k++) {
        const a = w.points[k]!;
        const b = w.points[k + 1]!;
        for (let y = Math.floor(Math.min(a.n, b.n) / 16); y <= Math.floor(Math.max(a.n, b.n) / 16); y++) {
          for (let x = Math.floor(Math.min(a.e, b.e) / 16); x <= Math.floor(Math.max(a.e, b.e) / 16); x++) {
            const key = y * 65536 + x;
            let list = this.cells.get(key);
            if (!list) this.cells.set(key, (list = []));
            list.push([r, k]);
          }
        }
      }
    });
  }

  /**
   * The nearest segment a ray from (e, n) along unit (dx, dy) meets within `reach`, skipping the
   * ones `skip` rules out: its run, index, distance t and position s along it.
   */
  cast(e: number, n: number, dx: number, dy: number, reach: number, skip: (r: number, k: number) => boolean) {
    let best: { r: number; k: number; t: number; s: number } | null = null;
    const seen = new Set<number>();
    const x0 = Math.floor(Math.min(e, e + dx * reach) / 16);
    const x1 = Math.floor(Math.max(e, e + dx * reach) / 16);
    const y0 = Math.floor(Math.min(n, n + dy * reach) / 16);
    const y1 = Math.floor(Math.max(n, n + dy * reach) / 16);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        for (const [r, k] of this.cells.get(y * 65536 + x) ?? []) {
          const id = r * 1e6 + k;
          if (seen.has(id) || skip(r, k)) continue;
          seen.add(id);
          const a = this.walls[r]!.points[k]!;
          const b = this.walls[r]!.points[k + 1]!;
          const sx = b.e - a.e;
          const sy = b.n - a.n;
          const den = dx * sy - dy * sx;
          if (Math.abs(den) < 1e-9) continue;
          const t = ((a.e - e) * sy - (a.n - n) * sx) / den;
          const s = ((a.e - e) * dy - (a.n - n) * dx) / den;
          if (s < 0 || s > 1 || t <= 0.3 || t > reach) continue;
          if (!best || t < best.t) best = { r, k, t, s };
        }
      }
    }
    return best;
  }
}

/**
 * Runs that carry on from one another across a gap under `maxGap` metres become one: end to end
 * (straight on, or round a corner up to about 100°, the high sides agreeing), then an end that
 * stops short of another wall's side is carried on to meet it.
 */
export function joinWalls(walls: BuildWall[], maxGap: number): { walls: BuildWall[]; joined: number; extended: number } {
  let runs = walls.map((w) => ({ kind: w.kind, points: [...w.points] }));
  let joined = 0;
  for (;;) {
    let best: { i: number; ei: boolean; j: number; ej: boolean; gap: number } | null = null;
    for (let i = 0; i < runs.length; i++) {
      for (const ei of [false, true]) {
        const a = ei ? runs[i]!.points[runs[i]!.points.length - 1]! : runs[i]!.points[0]!;
        const da = outward(runs[i]!, ei);
        for (let j = i + 1; j < runs.length; j++) {
          for (const ej of [false, true]) {
            const b = ej ? runs[j]!.points[runs[j]!.points.length - 1]! : runs[j]!.points[0]!;
            const gap = Math.hypot(b.e - a.e, b.n - a.n);
            if (gap > maxGap || (best && gap >= best.gap)) continue;
            const db = outward(runs[j]!, ej);
            if (gap > 0.3) {
              const gx = (b.e - a.e) / gap;
              const gy = (b.n - a.n) / gap;
              // Both ends point at each other, and the way on turns by 100° at most.
              if (gx * da.x + gy * da.y <= 0 || -(gx * db.x + gy * db.y) <= 0) continue;
            }
            if (-(da.x * db.x + da.y * db.y) < -0.17) continue;
            if (a.hx * b.hx + a.hy * b.hy < -0.3) continue;
            best = { i, ei, j, ej, gap };
          }
        }
      }
    }
    if (!best) break;
    const A = runs[best.i]!;
    const B = runs[best.j]!;
    const first = best.ei ? A.points : [...A.points].reverse();
    const second = best.ej ? [...B.points].reverse() : B.points;
    const merged = { kind: A.kind === 'quay' || B.kind === 'quay' ? ('quay' as const) : ('retaining' as const), points: [...first, ...bridge(first[first.length - 1]!, second[0]!), ...second] };
    runs = runs.filter((_, k) => k !== best.i && k !== best.j);
    runs.push(merged);
    joined++;
  }

  // An end short of another wall's side: carried on to it.
  let extended = 0;
  const index = new SegmentIndex(runs);
  for (let r = 0; r < runs.length; r++) {
    for (const end of [false, true]) {
      const w = runs[r]!;
      const p = end ? w.points[w.points.length - 1]! : w.points[0]!;
      const d = outward(w, end);
      const last = w.points.length - 1;
      const hit = index.cast(p.e, p.n, d.x, d.y, maxGap, (r2, k2) => r2 === r && (end ? k2 >= last - 4 : k2 <= 3));
      if (!hit) continue;
      const other = runs[hit.r]!;
      const a = other.points[hit.k]!;
      const b = other.points[hit.k + 1]!;
      const to: BuildPoint = { e: p.e + d.x * hit.t, n: p.n + d.y * hit.t, top: a.top + (b.top - a.top) * hit.s, foot: a.foot + (b.foot - a.foot) * hit.s, hx: p.hx, hy: p.hy };
      if (a.hx * p.hx + a.hy * p.hy < -0.3) continue;
      const added = [...bridge(p, to), to];
      if (end) w.points.push(...added);
      else w.points.unshift(...added.reverse());
      extended++;
    }
  }
  return { walls: runs, joined, extended };
}

/** Along a run, the direction at point k. */
function along(w: BuildWall, k: number): { x: number; y: number } {
  const a = w.points[Math.max(0, k - 1)]!;
  const b = w.points[Math.min(w.points.length - 1, k + 1)]!;
  const len = Math.hypot(b.e - a.e, b.n - a.n) || 1;
  return { x: (b.e - a.e) / len, y: (b.n - a.n) / len };
}

/**
 * Concrete decks where two walls run side by side with less than `maxGap` metres between their
 * faces: from each wall's face to the middle between them (a pier: levelled across at the mean of
 * the tops), or to the lower wall's face (a terrace: at the higher wall's top), or, between two low
 * faces on dry ground (foot above `dryAbove`), a floor at their feet.
 */
export function deckWalls(walls: BuildWall[], maxGap: number, half: number, cap: number, dryAbove: number): Deck[] {
  const index = new SegmentIndex(walls);
  const reach = maxGap + 2 * half;
  type Span = { side: 1 | -1; from: number; to: number; h0: number; h1: number };
  const decks: Deck[] = [];
  walls.forEach((w, r) => {
    const spans: (Span | null)[] = w.points.map((p, k) => {
      const u = along(w, k);
      const skip = (r2: number, k2: number) => r2 === r && Math.abs(k2 - k) <= 6;
      const parallel = (r2: number, k2: number) => {
        const a = walls[r2]!.points[k2]!;
        const b = walls[r2]!.points[k2 + 1]!;
        const len = Math.hypot(b.e - a.e, b.n - a.n) || 1;
        return Math.abs(((b.e - a.e) * u.x + (b.n - a.n) * u.y) / len) >= 0.85;
      };
      const meet = (side: 1 | -1) => {
        const hit = index.cast(p.e, p.n, p.hx * side, p.hy * side, reach, (r2, k2) => skip(r2, k2) || !parallel(r2, k2));
        if (!hit) return null;
        const a = walls[hit.r]!.points[hit.k]!;
        const b = walls[hit.r]!.points[hit.k + 1]!;
        const lerp = (x: number, y: number) => x + (y - x) * hit.s;
        return { t: hit.t, top: lerp(a.top, b.top), foot: lerp(a.foot, b.foot), facing: lerp(a.hx, b.hx) * p.hx + lerp(a.hy, b.hy) * p.hy };
      };
      const up = meet(1);
      if (up) {
        // From the coping's edge on: the other's high side faces this one's: a pier, met at the
        // middle (where the two copings do not already meet).
        // (Half a metre under the coping, so no seam shows between them.)
        const edge = half + cap - 0.5;
        if (up.facing < -0.3 && up.t / 2 > edge + 0.2) return { side: 1, from: edge, to: up.t / 2, h0: p.top, h1: (p.top + up.top) / 2 };
        // Its low side faces this one's top: a terrace, paved to its face.
        if (up.facing > 0.3 && up.t - half > edge + 0.2 && up.top >= p.top) return { side: 1, from: edge, to: up.t - half, h0: p.top, h1: p.top };
      }
      const down = meet(-1);
      if (down && down.facing < -0.3 && down.t / 2 > half + 0.2) {
        // Two low faces on dry ground: a lane between them, floored at their feet.
        if (p.foot > dryAbove && down.foot > dryAbove) {
          const floor = (p.foot + down.foot) / 2;
          return { side: -1, from: half, to: down.t / 2, h0: floor, h1: floor };
        }
        // A wet slot between two walls: decked over at their tops, as one quay.
        const level = (p.top + down.top) / 2;
        return { side: -1, from: half, to: down.t / 2, h0: level, h1: level };
      }
      return null;
    });
    for (let k = 0; k + 1 < w.points.length; k++) {
      const a = spans[k];
      const b = spans[k + 1];
      if (!a || !b || a.side !== b.side) continue;
      const p = w.points[k]!;
      const q = w.points[k + 1]!;
      const at = (pt: BuildPoint, s: number, d: number, h: number): [number, number, number] => [pt.e + pt.hx * s * d, pt.n + pt.hy * s * d, h];
      decks.push([at(p, a.side, a.from, a.h0), at(q, b.side, b.from, b.h0), at(q, b.side, b.to, b.h1), at(p, a.side, a.to, a.h1)]);
    }
  });
  return decks;
}

/**
 * Each wall's top from the ground 4–8 m back on its high side, and how far out the ground on top
 * is brought up to it: to where the ground first stands at the top (8 m at most). Where that
 * ground falls away more than a metre below the top read at the wall (a mole's narrow crest), the
 * top stays and only the squared strip is levelled.
 */
export function levelTops(H: Float32Array, size: number, walls: BuildWall[], coping: number): void {
  for (const w of walls) {
    const tops = w.points.map((p) => {
      const back = [4, 5, 6, 7, 8].map((d) => bilinear(H, size, p.e + p.hx * d, p.n + p.hy * d));
      const level = median(back);
      return level >= p.top - 1 ? level : p.top;
    });
    // Smoothed along the wall, so its coping runs level rather than following every bump.
    const smooth = medianFilter(tops, 2);
    w.points.forEach((p, k) => {
      p.top = smooth[k]!;
      let fill = coping + 2;
      for (let d = coping + 2; d <= 10; d += 0.5) {
        fill = d;
        if (bilinear(H, size, p.e + p.hx * d, p.n + p.hy * d) >= p.top - 0.05) break;
      }
      p.fill = fill;
    });
  }
}

/** Calls `fill(i, j, h)` for each 1 m sample inside a deck, `h` its height there. */
export function rasterizeDeck(deck: Deck, size: number, fill: (i: number, j: number, h: number) => void): void {
  for (const [a, b, c] of [
    [deck[0]!, deck[1]!, deck[2]!],
    [deck[0]!, deck[2]!, deck[3]!]
  ]) {
    const det = (b![1] - c![1]) * (a![0] - c![0]) + (c![0] - b![0]) * (a![1] - c![1]);
    if (Math.abs(det) < 1e-9) continue;
    for (let j = Math.max(0, Math.ceil(Math.min(a![1], b![1], c![1]))); j <= Math.min(size - 1, Math.floor(Math.max(a![1], b![1], c![1]))); j++) {
      for (let i = Math.max(0, Math.ceil(Math.min(a![0], b![0], c![0]))); i <= Math.min(size - 1, Math.floor(Math.max(a![0], b![0], c![0]))); i++) {
        const l1 = ((b![1] - c![1]) * (i - c![0]) + (c![0] - b![0]) * (j - c![1])) / det;
        const l2 = ((c![1] - a![1]) * (i - c![0]) + (a![0] - c![0]) * (j - c![1])) / det;
        const l3 = 1 - l1 - l2;
        if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
        fill(i, j, l1 * a![2] + l2 * b![2] + l3 * c![2]);
      }
    }
  }
}

/**
 * Squares the ground off against the walls: the top side becomes the top out to `reach` metres
 * and is brought up to it (never down) out to the wall's `fill`, the foot side becomes the foot,
 * the step on the wall's middle line (inside the wall the viewer draws); then the decks' levels
 * under them. The nearest wall wins where two are close. Hand-edited ground is squared too on
 * the top side, to the level its edit left 4–8 m back (levelTops): the edit's blurred edge is not
 * what the hand meant; under decks it keeps its shape (the deck covers it).
 */
export function shapeWalls(
  H: Float32Array,
  size: number,
  walls: BuildWall[],
  decks: Deck[],
  reach: number,
  /** How far from its middle line the wall's coping runs over the high side. */
  coping: number,
  /** Ground a person shaped keeps its shape on the wall's top side and under decks; the foot side is still squared. */
  edited: (e: number, n: number) => boolean = () => false
): number {
  // The top side's claims and the foot side's, apart: where they meet (one wall's water side
  // reaching another's land at a corner), the land wins.
  const best = new Map<number, { d: number; z: number }>();
  const foot = new Map<number, { d: number; z: number }>();
  for (const wall of walls) {
    for (let k = 0; k + 1 < wall.points.length; k++) {
      const a = wall.points[k]!;
      const b = wall.points[k + 1]!;
      const len = Math.hypot(b.e - a.e, b.n - a.n);
      if (len < 1e-6) continue;
      const ux = (b.e - a.e) / len;
      const uy = (b.n - a.n) / len;
      // The top side, from the points' own high sides: left (-uy, ux) or right.
      const topSide = -uy * (a.hx + b.hx) + ux * (a.hy + b.hy) > 0 ? 1 : -1;
      const out = Math.max(a.fill ?? reach, b.fill ?? reach, coping + 10);
      const r = out + 1;
      for (let j = Math.floor(Math.min(a.n, b.n) - r); j <= Math.ceil(Math.max(a.n, b.n) + r); j++) {
        for (let i = Math.floor(Math.min(a.e, b.e) - r); i <= Math.ceil(Math.max(a.e, b.e) + r); i++) {
          if (i < 0 || j < 0 || i >= size || j >= size) continue;
          const t = (i - a.e) * ux + (j - a.n) * uy;
          if (t < -0.5 || t > len + 0.5) continue;
          // Signed: positive on the top side.
          const d = (-(i - a.e) * uy + (j - a.n) * ux) * topSide;
          const f = Math.min(Math.max(t / len, 0), 1);
          const top = d >= 0;
          const fill = (a.fill ?? reach) + ((b.fill ?? reach) - (a.fill ?? reach)) * f;
          if (top ? d > Math.max(fill, coping + 10) : -d > reach) continue;
          const key = j * size + i;
          let z = top ? a.top + (b.top - a.top) * f : a.foot + (b.foot - a.foot) * f;
          // Out to 2 m past the coping the top exactly (nothing stands above it); beyond, brought
          // up to it where lower (out to `fill`), and eased down to it where up to 2 m above, less
          // and less over the next 8 m (higher ground, an embankment, is left standing).
          if (top && d > coping + 2) {
            const h = H[key]!;
            if (h < z) {
              if (d > fill) continue;
            } else {
              const excess = h - z;
              const near = 1 - Math.min(Math.max((d - coping - 2) / 8, 0), 1);
              const low = 1 - Math.min(Math.max(excess - 2, 0), 1);
              z = h - excess * near * low;
            }
          }
          const claims = top ? best : foot;
          const prev = claims.get(key);
          if (!prev || Math.abs(d) < prev.d) claims.set(key, { d: Math.abs(d), z });
        }
      }
    }
  }
  for (const [key, { z }] of foot) if (!best.has(key)) H[key] = z;
  for (const [key, { z }] of best) H[key] = z;
  let decked = 0;
  for (const deck of decks) {
    rasterizeDeck(deck, size, (i, j, h) => {
      H[j * size + i] = h;
      decked++;
    });
  }
  return best.size + foot.size + decked;
}

/**
 * Lifts each wall's coping and each deck just clear of the ground as the pack will rebuild it
 * (`ground`), wherever its rounding leaves it a little above them, so it never shows through.
 */
export function clearOfGround(walls: BuildWall[], decks: Deck[], half: number, cap: number, ground: (e: number, n: number) => number): { walls: number; decks: number } {
  const CLEAR = 0.03;
  let raisedWalls = 0;
  let raisedDecks = 0;
  for (const w of walls) {
    w.points.forEach((p, k) => {
      const u = along(w, k);
      let high = Number.NEGATIVE_INFINITY;
      for (let s = -1; s <= 1; s += 0.5) {
        for (let d = -half; d <= half + cap; d += 0.5) high = Math.max(high, ground(p.e + u.x * s + p.hx * d, p.n + u.y * s + p.hy * d));
      }
      if (high + CLEAR > p.top) {
        p.top = high + CLEAR;
        raisedWalls++;
      }
    });
  }
  for (const deck of decks) {
    let lift = 0;
    for (let a = 0; a <= 1; a += 0.1) {
      for (let b = 0; b <= 1; b += 0.1) {
        // Bilinear over the quad's corners.
        const at = (c: number) => (1 - a) * (1 - b) * deck[0]![c]! + a * (1 - b) * deck[1]![c]! + a * b * deck[2]![c]! + (1 - a) * b * deck[3]![c]!;
        lift = Math.max(lift, ground(at(0), at(1)) + CLEAR - at(2));
      }
    }
    if (lift > 0) {
      for (const corner of deck) corner[2] += lift;
      raisedDecks++;
    }
  }
  return { walls: raisedWalls, decks: raisedDecks };
}

/** How far down each wall's faces go: a metre below the lowest ground within 6 m of its low face. */
export function wallBottoms(H: Float32Array, size: number, walls: BuildWall[], half: number): void {
  for (const w of walls) {
    for (const p of w.points) {
      let low = p.foot;
      for (let d = half; d <= half + 6; d += 0.5) low = Math.min(low, bilinear(H, size, p.e - p.hx * d, p.n - p.hy * d));
      p.bottom = low - 1;
    }
  }
}

/** Blocks of `block` metres (a count × count grid) that a wall or a deck reaches within `margin` metres. */
export function wallBlocks(walls: BuildWall[], decks: Deck[], block: number, count: number, margin: number): Uint8Array {
  const marked = new Uint8Array(count * count);
  const mark = (e: number, n: number) => {
    for (const [de, dn] of [
      [-margin, -margin],
      [margin, -margin],
      [-margin, margin],
      [margin, margin],
      [0, 0]
    ] as const) {
      const bx = Math.floor((e + de) / block);
      const by = Math.floor((n + dn) / block);
      if (bx >= 0 && by >= 0 && bx < count && by < count) marked[by * count + bx] = 1;
    }
  };
  for (const w of walls) {
    for (let k = 0; k + 1 < w.points.length; k++) {
      const a = w.points[k]!;
      const b = w.points[k + 1]!;
      const steps = Math.ceil(Math.hypot(b.e - a.e, b.n - a.n));
      for (let s = 0; s <= steps; s++) mark(a.e + ((b.e - a.e) * s) / steps, a.n + ((b.n - a.n) * s) / steps);
    }
  }
  for (const d of decks) for (const [e, n] of d) mark(e, n);
  return marked;
}

/** What the viewer needs: the runs (cut to what `keep` keeps) and the decks. */
export function wallsFile(walls: BuildWall[], decks: Deck[], half: number, cap: number, keep: (e: number, n: number) => boolean): WallsData {
  const runs: WallsData['runs'] = [];
  for (const w of walls) {
    let current: WallsData['runs'][number] | null = null;
    w.points.forEach((p, k) => {
      if (!keep(p.e, p.n)) {
        current = null;
        return;
      }
      if (!current) runs.push((current = { kind: w.kind, points: [] }));
      const u = along(w, k);
      // The high side left of the way (-u.y, u.x), or right.
      const high = -u.y * p.hx + u.x * p.hy >= 0 ? 1 : -1;
      current.points.push({ e: p.e, n: p.n, top: p.top, bottom: p.bottom ?? p.foot - 1, high });
    });
  }
  return { half, cap, runs: runs.filter((r) => r.points.length >= 2), decks: decks.filter((d) => d.every(([e, n]) => keep(e, n))) };
}
