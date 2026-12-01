/**
 * Where roads meet (road-design.ts), worked out from the roads themselves: a road's end joined
 * onto another (a T, or an arm onto a roundabout), and two roads crossing at the same level (an X;
 * one passing over or under the other on a bridge or in a tunnel is no junction).
 *
 * Each junction has its arms (each road leaving it, which way, how wide), which of them has the
 * priority (the road joined onto, or the better of two crossing; the ring of a roundabout), who
 * gives way, stops or waits at lights there, which lights go together, and the paved area it
 * takes: its arms' carriageways out to where they leave it, the corners between them rounded.
 * The viewer draws it (roads.ts) and whoever drives or walks reads it (road-network.ts).
 */
import { centreAt, centreCount, type ControlKind, layout, profile, PROFILES, type RoadSpec, spanAt, STEP } from './road-design.ts';

export interface Arm {
  road: RoadSpec;
  /** Metres along the road at the junction's middle, and the way the arm leaves it along the road. */
  at: number;
  dir: 1 | -1;
  /** Unit heading leaving the junction (area metres). */
  ue: number;
  un: number;
  /** Half its paved width; how far from the junction's middle it leaves the junction area. */
  half: number;
  reach: number;
  major: boolean;
  /** What traffic coming in on it does: nothing (it has priority), give way, stop, or obey lights. */
  control: ControlKind;
  /** Its lights' phase: arms along the same axis go together. */
  phase: 0 | 1;
}

export interface Junction {
  id: string;
  e: number;
  n: number;
  z: number;
  arms: Arm[];
  /** The paved area, anticlockwise: area metres. */
  outline: [number, number][];
  /** A roundabout's: arms give way to the ring. */
  roundabout: boolean;
}

/** How a road ranks for priority: the order of the profiles, roundabout rings first of all. */
const rank = (road: RoadSpec) => (profile(road.profile).ring ? -1 : PROFILES.findIndex((p) => p.id === road.profile));

interface Point {
  e: number;
  n: number;
  arms: { road: RoadSpec; at: number; dir: 1 | -1; major: boolean }[];
}

/** The road's middle at `at` metres, its height and its unit direction. */
function frame(road: RoadSpec, at: number) {
  const count = centreCount(road);
  const k = Math.min(Math.max(Math.floor(at / STEP), 0), count - 2);
  const a = centreAt(road, k);
  const b = centreAt(road, k + 1);
  const len = Math.hypot(b.e - a.e, b.n - a.n) || 1;
  const f = Math.min(Math.max((at - k * STEP) / len, 0), 1);
  return { e: a.e + (b.e - a.e) * f, n: a.n + (b.n - a.n) * f, z: a.z + (b.z - a.z) * f, ue: (b.e - a.e) / len, un: (b.n - a.n) / len };
}

const lengthOf = (road: RoadSpec) => (centreCount(road) - 1) * STEP;

/** Both arms of a road passing through at `at`, or one where it starts or ends there (a ring always has both). */
function through(road: RoadSpec, at: number, major: boolean): Point['arms'] {
  const ring = !!road.ring;
  const arms: Point['arms'] = [];
  if (ring || at < lengthOf(road) - 4) arms.push({ road, at, dir: 1, major });
  if (ring || at > 4) arms.push({ road, at, dir: -1, major });
  return arms;
}

export function findJunctions(roads: readonly RoadSpec[]): Junction[] {
  const byId = new Map(roads.map((r) => [r.id, r]));
  const points: Point[] = [];
  // Ends joined onto other roads.
  for (const road of roads) {
    for (const [end, join] of [['start', road.joins.start], ['end', road.joins.end]] as const) {
      const host = join && byId.get(join.road);
      if (!join || !host) continue;
      const at = end === 'start' ? 0 : lengthOf(road);
      const f = frame(road, at);
      points.push({ e: f.e, n: f.n, arms: [{ road, at, dir: end === 'start' ? 1 : -1, major: false }, ...through(host, join.at, true)] });
    }
  }
  // Roads crossing at the same level.
  const segs = roads.map((road) => {
    const out: { k: number; a: ReturnType<typeof centreAt>; b: ReturnType<typeof centreAt> }[] = [];
    for (let k = 0; k + 1 < centreCount(road); k++) if (!spanAt(road, k)) out.push({ k, a: centreAt(road, k), b: centreAt(road, k + 1) });
    return out;
  });
  for (let i = 0; i < roads.length; i++) {
    for (let j = i + 1; j < roads.length; j++) {
      const A = roads[i]!;
      const B = roads[j]!;
      // Joined ends are junctions already.
      const joined = (r: RoadSpec, o: RoadSpec) => r.joins.start?.road === o.id || r.joins.end?.road === o.id;
      for (const s of segs[i]!) {
        for (const t of segs[j]!) {
          if (Math.max(s.a.e, s.b.e) < Math.min(t.a.e, t.b.e) || Math.min(s.a.e, s.b.e) > Math.max(t.a.e, t.b.e)) continue;
          if (Math.max(s.a.n, s.b.n) < Math.min(t.a.n, t.b.n) || Math.min(s.a.n, s.b.n) > Math.max(t.a.n, t.b.n)) continue;
          const dx = s.b.e - s.a.e;
          const dy = s.b.n - s.a.n;
          const ex = t.b.e - t.a.e;
          const ey = t.b.n - t.a.n;
          const det = dx * ey - dy * ex;
          if (Math.abs(det) < 1e-9) continue;
          const u = ((t.a.e - s.a.e) * ey - (t.a.n - s.a.n) * ex) / det;
          const v = ((t.a.e - s.a.e) * dy - (t.a.n - s.a.n) * dx) / det;
          if (u < 0 || u > 1 || v < 0 || v > 1) continue;
          const za = s.a.z + (s.b.z - s.a.z) * u;
          const zb = t.a.z + (t.b.z - t.a.z) * v;
          if (Math.abs(za - zb) > 1.5) continue;
          const e = s.a.e + dx * u;
          const n = s.a.n + dy * u;
          if ((joined(A, B) || joined(B, A)) && points.some((p) => Math.hypot(p.e - e, p.n - n) < 20)) continue;
          const atA = s.k * STEP + u * Math.hypot(dx, dy);
          const atB = t.k * STEP + v * Math.hypot(ex, ey);
          const aMajor = rank(A) <= rank(B);
          points.push({ e, n, arms: [...through(A, atA, aMajor), ...through(B, atB, !aMajor)] });
        }
      }
    }
  }
  // Points close together are one junction.
  const merged: Point[] = [];
  for (const p of points) {
    const near = merged.find((m) => Math.hypot(m.e - p.e, m.n - p.n) < 8);
    if (!near) {
      merged.push({ e: p.e, n: p.n, arms: [...p.arms] });
      continue;
    }
    for (const arm of p.arms) {
      const same = near.arms.find((a) => a.road === arm.road && a.dir === arm.dir && Math.abs(a.at - arm.at) < 10);
      if (same) same.major ||= arm.major;
      else near.arms.push(arm);
    }
  }
  return merged.map((p, index) => junction(p, index));
}

function junction(p: Point, index: number): Junction {
  const roundabout = p.arms.some((a) => a.road.ring);
  const lights = p.arms.some((a) => controlAt(a.road, a.at) === 'lights');
  const base = p.arms.map((a) => {
    const f = frame(a.road, a.at);
    return { ...a, ue: f.ue * a.dir, un: f.un * a.dir, z: f.z, half: layout(a.road).paved };
  });
  const z = Math.max(...base.map((a) => a.z));
  const corner = p.arms.some((a) => a.road.profile === 'rue' || a.road.profile === 'chemin') ? 4 : roundabout ? 5 : 8;
  const arms: Arm[] = base.map((a, i) => {
    // Out past the other roads' carriageways (further when they meet at a slant), and the corner.
    let reach = 0;
    base.forEach((b, j) => {
      if (i === j) return;
      const sin = Math.abs(a.ue * b.un - a.un * b.ue);
      if (sin < 0.2 && a.ue * b.ue + a.un * b.un < 0) return;
      reach = Math.max(reach, b.half / Math.max(sin, 0.4) + a.half * Math.sqrt(Math.max(1 - sin * sin, 0)) * 0.5);
    });
    const explicit = controlAt(a.road, a.at);
    const control: ControlKind = lights ? 'lights' : explicit ?? (a.major ? 'none' : 'yield');
    return { road: a.road, at: a.at, dir: a.dir, ue: a.ue, un: a.un, half: a.half, reach: Math.min(reach + corner * 0.7, 45), major: a.major, control, phase: Math.abs(a.un) >= Math.abs(a.ue) ? 0 : 1 };
  });
  arms.sort((a, b) => Math.atan2(a.un, a.ue) - Math.atan2(b.un, b.ue));
  // A roundabout's entry: the arm's mouth flaring onto the ring's outer edge, not a crossroads.
  const ringArm = arms.find((a) => a.road.ring);
  const entry = arms.find((a) => !a.road.ring);
  if (roundabout && ringArm && entry) {
    const ring = ringArm.road.ring!;
    const outer = ring.radius + layout(ringArm.road).half;
    entry.reach = outer - ring.radius + corner;
    return { id: `j${index}`, e: p.e, n: p.n, z, arms, outline: entryOutline(ring, outer, entry, corner, p), roundabout };
  }
  return { id: `j${index}`, e: p.e, n: p.n, z, arms, outline: outline(p.e, p.n, arms), roundabout };
}

/**
 * Where a road comes onto a roundabout at `at` (on the ring's centre line): its end out to
 * `reach`, flaring onto the ring's outer edge (2 m inside it).
 */
function entryOutline(ring: { e: number; n: number; radius: number }, outer: number, arm: Arm, corner: number, at: { e: number; n: number }): [number, number][] {
  const r = outer - 2;
  const a0 = Math.atan2(at.n - ring.n, at.e - ring.e);
  const spread = (arm.half + corner) / r;
  // The arm's edges, `d` metres out from where it meets the ring's centre line.
  const edge = (d: number, side: 1 | -1): [number, number] => [at.e + arm.ue * d - arm.un * arm.half * side, at.n + arm.un * d + arm.ue * arm.half * side];
  const mouth = (side: 1 | -1) => edge(arm.reach, side);
  const onRing = (a: number): [number, number] => [ring.e + Math.cos(a) * r, ring.n + Math.sin(a) * r];
  const out: [number, number][] = [mouth(-1), mouth(1)];
  // Left side down to the ring, round the ring's edge, right side back up.
  const curve = (from: [number, number], to: [number, number], ctrl: [number, number]) => {
    for (let q = 1; q < 6; q++) {
      const f = q / 6;
      out.push([(1 - f) ** 2 * from[0] + 2 * (1 - f) * f * ctrl[0] + f * f * to[0], (1 - f) ** 2 * from[1] + 2 * (1 - f) * f * ctrl[1] + f * f * to[1]]);
    }
  };
  const reachRing = Math.max(r - ring.radius, 0);
  curve(mouth(1), onRing(a0 + spread), edge(reachRing, 1));
  for (let q = 0; q <= 8; q++) out.push(onRing(a0 + spread - (2 * spread * q) / 8));
  curve(onRing(a0 - spread), mouth(-1), edge(reachRing, -1));
  return out;
}

/** The control set on a road at a junction `at` metres along it, within 12 m, if any. */
function controlAt(road: RoadSpec, at: number): ControlKind | undefined {
  return road.controls?.find((c) => Math.abs(c.at - at) < 12)?.kind;
}

/** The junction's paved area: each arm's carriageway end, the corners between them rounded. */
function outline(e: number, n: number, arms: Arm[]): [number, number][] {
  const out: [number, number][] = [];
  arms.forEach((a, i) => {
    const b = arms[(i + 1) % arms.length]!;
    const le = (x: Arm, side: 1 | -1, back = 0) =>
      [e + x.ue * (x.reach - back) - x.un * x.half * side, n + x.un * (x.reach - back) + x.ue * x.half * side] as [number, number];
    out.push(le(a, -1), le(a, 1));
    if (arms.length === 1) return;
    // The corner from this arm's left edge to the next arm's right edge: through where their edge lines cross.
    const p0 = le(a, 1);
    const p2 = le(b, -1);
    const dx = a.ue;
    const dy = a.un;
    const fx = b.ue;
    const fy = b.un;
    let ctrl: [number, number] = [(p0[0] + p2[0]) / 2, (p0[1] + p2[1]) / 2];
    // p0 - s·(dx, dy) = p2 - t·(fx, fy): s·d - t·f = p0 - p2.
    const det = fx * dy - dx * fy;
    if (Math.abs(det) > 0.05) {
      const rx = p0[0] - p2[0];
      const ry = p0[1] - p2[1];
      const s = (fx * ry - rx * fy) / det;
      const t = (dx * ry - dy * rx) / det;
      if (s > 0 && t > 0 && s < 60 && t < 60) ctrl = [p0[0] - dx * s, p0[1] - dy * s];
    }
    for (let q = 1; q < 8; q++) {
      const f = q / 8;
      out.push([(1 - f) ** 2 * p0[0] + 2 * (1 - f) * f * ctrl[0] + f * f * p2[0], (1 - f) ** 2 * p0[1] + 2 * (1 - f) * f * ctrl[1] + f * f * p2[1]]);
    }
  });
  return out;
}

/** Whether area (e, n) lies in a junction's paved area (`margin` metres more). */
export function inJunction(j: Junction, e: number, n: number, margin = 0): boolean {
  const r = Math.max(...j.arms.map((a) => a.reach + a.half)) + margin;
  if (Math.abs(e - j.e) > r || Math.abs(n - j.n) > r) return false;
  let inside = false;
  const o = j.outline;
  for (let i = 0, k = o.length - 1; i < o.length; k = i++) {
    const [xi, yi] = o[i]!;
    const [xk, yk] = o[k]!;
    if (yi > n !== yk > n && e < ((xk - xi) * (n - yi)) / (yk - yi) + xi) inside = !inside;
  }
  if (inside || margin <= 0) return inside;
  // Within the margin of its edge.
  for (let i = 0, k = o.length - 1; i < o.length; k = i++) {
    const [ax, ay] = o[k]!;
    const [bx, by] = o[i]!;
    const lx = bx - ax;
    const ly = by - ay;
    const t = Math.min(Math.max(((e - ax) * lx + (n - ay) * ly) / (lx * lx + ly * ly || 1), 0), 1);
    if (Math.hypot(ax + lx * t - e, ay + ly * t - n) < margin) return true;
  }
  return false;
}
