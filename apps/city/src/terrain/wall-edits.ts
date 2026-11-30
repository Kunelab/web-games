/**
 * Hand fixes to the quays (the editor's Walls tool): walls erased where the build put one that is
 * not there, walls drawn where it missed one. Kept as operations in order, like the brush strokes
 * (edits.ts), so they hold whatever the pipeline becomes: the build replays them on the walls it
 * finds, before it levels their tops, decks them and squares the ground against them
 * (scripts/terrain/build.ts); the viewer replays them on the walls the last build wrote, as a
 * preview (src/walls.ts).
 */

export interface EraseWalls {
  op: 'erase';
  /** Per dab: e, n (area metres) and radius. Every wall point within a dab goes. */
  dabs: number[];
  /**
   * A whole wall deleted: its dabs run along it. Any run lying mostly along them (half its points
   * within WHOLE_REACH) goes too, wherever the build finds it now: changed ground can move a found
   * wall's points by as much as the build searches for its drop.
   */
  whole?: boolean;
}

export interface DrawWall {
  op: 'draw';
  /** The corners clicked, e, n in turn (area metres). */
  points: number[];
  /** The high side (the quay's top), seen along the way drawn: 1 left, -1 right. */
  high: 1 | -1;
}

export type WallEdit = EraseWalls | DrawWall;

/** Wall points are this far apart along a run, at most (as the build finds them). */
export const WALL_STEP = 2;

/** The radius of the dabs that take a whole run away, point by point: narrower than two walls stand apart. */
export const RUN_ERASE_RADIUS = 1.5;
/** How far a whole wall deleted reaches for the runs it was: as far as the build looks for a wall's drop. */
export const WHOLE_REACH = 5;

interface Point {
  e: number;
  n: number;
}

/**
 * The runs with the edits replayed in order: an erase cuts runs where it reaches (pieces under
 * `min` points go), a draw adds the run `draw` makes of it (null: nothing).
 */
export function applyWallEdits<P extends Point, R extends { points: P[] }>(
  runs: R[],
  edits: readonly WallEdit[],
  piece: (run: R, points: P[]) => R,
  draw: (edit: DrawWall) => R | null,
  min = 2
): R[] {
  let out = runs;
  for (const edit of edits) {
    if (edit.op === 'draw') {
      const run = draw(edit);
      if (run && run.points.length >= min) out = [...out, run];
      continue;
    }
    const d = edit.dabs;
    if (d.length < 3) continue;
    // The dabs' box first: most runs are nowhere near.
    let e0 = Infinity;
    let e1 = -Infinity;
    let n0 = Infinity;
    let n1 = -Infinity;
    for (let k = 0; k + 2 < d.length; k += 3) {
      e0 = Math.min(e0, d[k]! - d[k + 2]!);
      e1 = Math.max(e1, d[k]! + d[k + 2]!);
      n0 = Math.min(n0, d[k + 1]! - d[k + 2]!);
      n1 = Math.max(n1, d[k + 1]! + d[k + 2]!);
    }
    const within = (p: P, reach: number | null) => {
      const pad = reach ?? 0;
      if (p.e < e0 - pad || p.e > e1 + pad || p.n < n0 - pad || p.n > n1 + pad) return false;
      for (let k = 0; k + 2 < d.length; k += 3) {
        const r = reach ?? d[k + 2]!;
        if ((p.e - d[k]!) ** 2 + (p.n - d[k + 1]!) ** 2 < r * r) return true;
      }
      return false;
    };
    const erased = (p: P) => within(p, null);
    const next: R[] = [];
    for (const run of out) {
      if (edit.whole && run.points.filter((p) => within(p, WHOLE_REACH)).length * 2 >= run.points.length) continue;
      if (!run.points.some(erased)) {
        next.push(run);
        continue;
      }
      let current: P[] = [];
      const flush = () => {
        if (current.length >= min) next.push(piece(run, current));
        current = [];
      };
      for (const p of run.points) {
        if (erased(p)) flush();
        else current.push(p);
      }
      flush();
    }
    out = next;
  }
  return out;
}

/** A drawn wall's middle line every 2 m or less, corners kept, with the way it runs at each point. */
export function resampleDrawn(points: readonly number[]): { e: number; n: number; ux: number; uy: number }[] {
  const out: { e: number; n: number; ux: number; uy: number }[] = [];
  for (let k = 0; k + 3 < points.length; k += 2) {
    const [ae, an, be, bn] = [points[k]!, points[k + 1]!, points[k + 2]!, points[k + 3]!];
    const len = Math.hypot(be - ae, bn - an);
    if (len < 1e-6) continue;
    const steps = Math.max(1, Math.ceil(len / WALL_STEP));
    for (let s = 0; s < steps; s++) out.push({ e: ae + ((be - ae) * s) / steps, n: an + ((bn - an) * s) / steps, ux: (be - ae) / len, uy: (bn - an) / len });
  }
  const last = out[out.length - 1];
  if (last) out.push({ e: points[points.length - 2]!, n: points[points.length - 1]!, ux: last.ux, uy: last.uy });
  return out;
}

const median = (values: number[]) => {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
};

/**
 * A drawn wall's points as the build reads a found one (scripts/terrain/walls.ts, findWalls): the
 * unit normal to its high side, the top read 2–5 m out on that side, the foot the lowest ground
 * 2–6 m out on the other.
 */
export function drawnPoints(edit: DrawWall, ground: (e: number, n: number) => number): { e: number; n: number; top: number; foot: number; hx: number; hy: number }[] {
  return resampleDrawn(edit.points).map(({ e, n, ux, uy }) => {
    const hx = -uy * edit.high;
    const hy = ux * edit.high;
    const top = median([2, 3, 4, 5].map((d) => ground(e + hx * d, n + hy * d)));
    const foot = Math.min(...[2, 3, 4, 5, 6].map((d) => ground(e - hx * d, n - hy * d)));
    return { e, n, top, foot, hx, hy };
  });
}

/**
 * Which side of a line drawn through `points` stands higher: 1 left, -1 right, from the ground 3–8 m
 * out on either side all along it.
 */
export function higherSide(points: readonly number[], ground: (e: number, n: number) => number): 1 | -1 {
  let sum = 0;
  for (const { e, n, ux, uy } of resampleDrawn(points)) {
    for (const d of [3, 5, 8]) sum += ground(e - uy * d, n + ux * d) - ground(e + uy * d, n - ux * d);
  }
  return sum >= 0 ? 1 : -1;
}

/** The edits moved by (de, dn) metres: placed from a corner that far south-west. */
export function moveWallEdits(edits: WallEdit[], de: number, dn: number): WallEdit[] {
  if (de === 0 && dn === 0) return edits;
  return edits.map((w) => {
    if (w.op === 'draw') return { ...w, points: w.points.map((v, k) => v + (k % 2 === 0 ? de : dn)) };
    return { ...w, dabs: w.dabs.map((v, k) => v + (k % 3 === 0 ? de : k % 3 === 1 ? dn : 0)) };
  });
}
