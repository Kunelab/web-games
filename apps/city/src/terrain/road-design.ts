/**
 * Roads built by hand (the editor's Roads tool), as French roads are built: a profile (an
 * autoroute's two carriageways, lanes, hard shoulders and central reservation; a nationale's two
 * lanes and paved shoulders; a street with its pavements…), laid out as straights joined by
 * circular curves, on a deck standing a little above the ground, the ground graded under it and
 * eased back into the land on either side.
 *
 * Its slope follows the land in steps: a grade held over long stretches, from the set 0°, 1°, 2°,
 * 3°, 5°, 8° and 13°, no steeper than the profile allows (an autoroute 3°), with smooth crests and
 * dips between. Stunt roads drop the rule: they climb what the land climbs, up to 35°, and bank
 * hard into their curves.
 *
 * Everything the build needs to replay a road (its centre line with its heights, banking and how
 * far its earthworks reach) is worked out once, here, when it is drawn, and stored with it: the
 * build grades the same ground whatever the pipeline becomes (scripts/terrain/strokes.ts).
 */

export type ProfileId = 'autoroute3' | 'autoroute' | 'express' | 'bretelle' | 'nationale' | 'departementale' | 'rue' | 'chemin' | 'giratoire' | 'giratoire2';
export type MedianKind = 'none' | 'paint' | 'metal' | 'concrete';

export interface Profile {
  id: ProfileId;
  label: string;
  hint: string;
  /** Lanes each way (a chemin: one lane in all). */
  lanes: number;
  lane: number;
  /** The paved shoulder outside the lanes (bande d'arrêt d'urgence, or dérasée revêtue), and inside them, by the central reservation. */
  shoulder: number;
  inner: number;
  /** The central reservation's width, for a road with two carriageways (0: one carriageway). */
  median: number;
  /** Unpaved verge outside the shoulders, or a pavement for a street. */
  verge: number;
  pavement?: boolean;
  gravel?: boolean;
  oneLane?: boolean;
  /** All its lanes go the way it was drawn (a slip road). */
  oneWay?: boolean;
  /** The speed limit, km/h (French rules). */
  limit: number;
  /** A roundabout's ring: not offered to draw. */
  ring?: boolean;
  /** Dashes between lanes, metres on and off; the edge lines' (null: continuous). */
  dash: [number, number];
  edgeDash: [number, number] | null;
  /** Marking widths: lane lines and edge lines (French unit u: 7.5 cm on fast roads, 6 cm elsewhere). */
  line: number;
  edge: number;
  /** Curve radius it is laid out with, metres; the design speed its curves bank for, km/h. */
  radius: number;
  speed: number;
  /** Steepest grade by default, degrees; barriers and central separation by default. */
  maxSlope: number;
  barriers: boolean;
  medianKind: MedianKind;
}

/** The French road types, from the autoroute down to the farm track (ICTAAL, ARP). */
export const PROFILES: Profile[] = [
  { id: 'autoroute3', label: 'Autoroute 2×3', hint: 'Three lanes each way, hard shoulders, central reservation with barriers', lanes: 3, lane: 3.5, shoulder: 3, inner: 1, median: 3, verge: 1.5, dash: [39, 13], edgeDash: null, line: 0.225, edge: 0.3, radius: 400, speed: 130, limit: 130, maxSlope: 3, barriers: true, medianKind: 'metal' },
  { id: 'autoroute', label: 'Autoroute 2×2', hint: 'Two lanes each way, hard shoulders, central reservation with barriers', lanes: 2, lane: 3.5, shoulder: 3, inner: 1, median: 3, verge: 1.5, dash: [39, 13], edgeDash: null, line: 0.225, edge: 0.3, radius: 400, speed: 130, limit: 130, maxSlope: 3, barriers: true, medianKind: 'metal' },
  { id: 'express', label: 'Voie express 2×2', hint: 'Dual carriageway, narrow shoulders, concrete central barrier', lanes: 2, lane: 3.5, shoulder: 2, inner: 0.5, median: 1.5, verge: 1.5, dash: [39, 13], edgeDash: null, line: 0.225, edge: 0.3, radius: 250, speed: 110, limit: 110, maxSlope: 3, barriers: true, medianKind: 'concrete' },
  { id: 'bretelle', label: 'Bretelle', hint: 'A one-way slip road onto or off a fast road, drawn the way it runs', lanes: 1, lane: 3.5, shoulder: 2.5, inner: 1, median: 0, verge: 1.5, oneWay: true, dash: [39, 13], edgeDash: null, line: 0.225, edge: 0.3, radius: 80, speed: 70, limit: 90, maxSlope: 5, barriers: true, medianKind: 'none' },
  { id: 'nationale', label: 'Route nationale', hint: 'One lane each way, paved shoulders', lanes: 1, lane: 3.5, shoulder: 1.75, inner: 0, median: 0, verge: 1.5, dash: [3, 10], edgeDash: [3, 1.33], line: 0.18, edge: 0.18, radius: 150, speed: 80, limit: 80, maxSlope: 5, barriers: false, medianKind: 'none' },
  { id: 'departementale', label: 'Départementale', hint: 'A country road, one lane each way', lanes: 1, lane: 3, shoulder: 0.5, inner: 0, median: 0, verge: 1.5, dash: [3, 10], edgeDash: [3, 1.33], line: 0.12, edge: 0.12, radius: 60, speed: 70, limit: 80, maxSlope: 8, barriers: false, medianKind: 'none' },
  { id: 'rue', label: 'Rue', hint: 'A town street with pavements', lanes: 1, lane: 3, shoulder: 0.25, inner: 0, median: 0, verge: 2.5, pavement: true, dash: [1.5, 5], edgeDash: null, line: 0.1, edge: 0, radius: 12, speed: 50, limit: 50, maxSlope: 8, barriers: false, medianKind: 'none' },
  { id: 'giratoire', label: 'Giratoire', hint: 'A roundabout ring, one lane, turning anticlockwise', lanes: 1, lane: 7, shoulder: 0, inner: 0, median: 0, verge: 1.5, oneWay: true, ring: true, dash: [3, 3.5], edgeDash: null, line: 0.15, edge: 0.15, radius: 0, speed: 30, limit: 30, maxSlope: 3, barriers: false, medianKind: 'none' },
  { id: 'giratoire2', label: 'Giratoire 2 voies', hint: 'A large roundabout ring, two lanes', lanes: 2, lane: 4.5, shoulder: 0, inner: 0, median: 0, verge: 1.5, oneWay: true, ring: true, dash: [3, 3.5], edgeDash: null, line: 0.15, edge: 0.15, radius: 0, speed: 40, limit: 50, maxSlope: 3, barriers: false, medianKind: 'none' },
  { id: 'chemin', label: 'Chemin', hint: 'A single-lane gravel track', lanes: 1, lane: 3.5, shoulder: 0, inner: 0, median: 0, verge: 1, gravel: true, oneLane: true, dash: [0, 0], edgeDash: null, line: 0, edge: 0, radius: 10, speed: 40, limit: 30, maxSlope: 13, barriers: false, medianKind: 'none' }
];

export const profile = (id: ProfileId): Profile => PROFILES.find((p) => p.id === id) ?? PROFILES[3]!;

/** The grades a road holds, degrees: it changes from one to another, rarely. */
export const GRADES = [0, 1, 2, 3, 5, 8, 13];
/** Stunt roads: as steep as this, and banked up to STUNT_BANK. */
export const STUNT_SLOPE = 35;
const STUNT_BANK = 40;
/** Normal roads bank no more than this in their curves (7% in French rules). */
const BANK = 4;

/** The road surface stands this high over the graded ground under it, metres. */
export const DECK = 0.3;
/** Centre line samples, metres apart. */
export const STEP = 2;

export interface RoadSpec {
  id: string;
  profile: ProfileId;
  barriers: boolean;
  median: MedianKind;
  /** A bike lane (bande cyclable) along each side. */
  bike: boolean;
  stunt: boolean;
  /** Steepest grade, degrees (one of GRADES; ignored by a stunt road). */
  maxSlope: number;
  /** The corners clicked, e, n in turn (area metres). */
  corners: number[];
  /**
   * The centre line every STEP m, five numbers each: e, n, the road surface's height, its bank
   * (radians, positive: the left side up) and how far its earthworks reach past its edge.
   */
  centre: number[];
  /** Pedestrian crossings and traffic lights, by distance along the road from its start (metres). */
  crossings: number[];
  lights: number[];
  /** The roads its ends were joined onto, and where along them. */
  joins: { start?: { road: string; at: number }; end?: { road: string; at: number } };
  /** Bridges and tunnels allowed where its grades leave it high over the land or deep under it. */
  structures?: boolean;
  /** Its bridges and tunnels, by centre point index (inclusive). */
  spans?: Span[];
  /** A cable-stayed bridge: its pylons (metres along) and their masts' height over the deck. */
  bridge?: { pylons: number[]; mast: number };
  /** A roundabout: its middle and the ring's centre-line radius. */
  ring?: { e: number; n: number; radius: number };
  /** Who gives way where it meets other roads (metres along): give way, stop or traffic lights. */
  controls?: Control[];
}

export interface Span {
  from: number;
  to: number;
  kind: 'bridge' | 'tunnel';
}

export type ControlKind = 'none' | 'yield' | 'stop' | 'lights';

export interface Control {
  at: number;
  kind: ControlKind;
}

/** Clearance over water a bridge keeps, and how high or deep a road must be for a bridge or a tunnel, metres. */
const CLEARANCE = 7;
const BRIDGE_OVER = 6;
const TUNNEL_UNDER = 9;

export const CENTRE = 5;

export type Band = { from: number; to: number; kind: BandKind; lift: number };
export const enum BandKind {
  Tarmac = 0,
  Verge = 1,
  Median = 2,
  Pavement = 3,
  Gravel = 4,
  Barrier = 5,
  Bike = 6
}

/** A lane, for whoever drives or walks the roads (NPCs): where it lies across the road, which way it runs, what for. */
export interface Lane {
  /** Lateral offset of its middle (left of the way drawn positive) and its width, metres. */
  at: number;
  width: number;
  /** 1 the way the road was drawn, -1 against it (traffic keeps right, as in France). */
  dir: 1 | -1;
  kind: 'car' | 'bike' | 'pavement';
  /** Speed limit, km/h. */
  limit: number;
}

export interface Line {
  /** Lateral offset of its middle (left of the way positive), width, dashes (null: continuous). */
  at: number;
  width: number;
  dash: [number, number] | null;
}

export interface Layout {
  /** Half the whole width, verges included; half the paved width. */
  half: number;
  paved: number;
  bands: Band[];
  lines: Line[];
  /** Offsets of the metal barriers along the edges, with the side they face (1: the road is to their left). */
  rails: { at: number; face: 1 | -1 }[];
  /** What separates the carriageways, standing on the median at offset 0. */
  separator: 'metal' | 'concrete' | null;
  lanes: Lane[];
  /** Where the carriageway ends on each side (crossings and stop lines stop there), and the median's half width. */
  carriage: number;
  median: number;
}

/** The cross-section of a road: its bands from one edge to the other, its markings, its barriers and its lanes. */
export function layout(spec: Pick<RoadSpec, 'profile' | 'barriers' | 'median'> & { bike?: boolean }): Layout {
  const p = profile(spec.profile);
  const bands: Band[] = [];
  const lines: Line[] = [];
  const lanes: Lane[] = [];
  // Half the central reservation: the profile's, or a narrow one where the road gets a barrier it has no room for.
  const physical = !p.oneWay && (spec.median === 'metal' || spec.median === 'concrete');
  const m = physical ? Math.max(p.median / 2, spec.median === 'concrete' ? 0.5 : 0.75) : 0;
  const inner = physical ? p.inner || 0.5 : 0;
  const bike = spec.bike && !p.oneLane ? 1.5 : 0;
  // Lanes either side of the middle line; a one-way road's all run the same way, half of them either side.
  const each = p.oneLane ? p.lane / 2 : p.oneWay ? (p.lanes * p.lane) / 2 : p.lanes * p.lane;
  const carriage = m + inner + each + bike;
  const paved = carriage + p.shoulder;
  const half = paved + p.verge;
  for (const s of [1, -1] as const) {
    const put = (from: number, to: number, kind: BandKind, lift = 0) => {
      if (to > from) bands.push(s > 0 ? { from, to, kind, lift } : { from: -to, to: -from, kind, lift });
    };
    const surface = p.gravel ? BandKind.Gravel : BandKind.Tarmac;
    put(m, m + inner + each, surface);
    put(m + inner + each, carriage, BandKind.Bike);
    put(carriage, paved, surface);
    put(paved, half, p.pavement ? BandKind.Pavement : BandKind.Verge, p.pavement ? 0.15 : 0);
    // Right of the way drawn, lanes run along it; left of it, against it (traffic keeps right).
    const dir: 1 | -1 = p.oneWay ? 1 : s > 0 ? -1 : 1;
    if (!p.oneWay && !p.oneLane) for (let k = 0; k < p.lanes; k++) lanes.push({ at: s * (m + inner + (k + 0.5) * p.lane), width: p.lane, dir, kind: 'car', limit: p.limit });
    if (bike) lanes.push({ at: s * (m + inner + each + bike / 2), width: bike, dir, kind: 'bike', limit: 25 });
    if (p.pavement) lanes.push({ at: s * (paved + p.verge / 2), width: p.verge, dir, kind: 'pavement', limit: 5 });
    if (p.line > 0 && !p.oneLane) {
      if (physical) lines.push({ at: s * (m + inner), width: p.edge, dash: null });
      if (!p.oneWay) for (let k = 1; k < p.lanes; k++) lines.push({ at: s * (m + inner + k * p.lane), width: p.line, dash: p.dash });
      // The bike lane's line is dashed, the edge line beyond it continuous.
      if (bike) lines.push({ at: s * (m + inner + each), width: 0.15, dash: [3, 1.33] });
      if (p.edge > 0) lines.push({ at: s * carriage, width: p.edge, dash: bike ? null : p.edgeDash });
    }
  }
  if (p.oneLane) lanes.push({ at: 0, width: p.lane, dir: 1, kind: 'car', limit: p.limit }, { at: 0, width: p.lane, dir: -1, kind: 'car', limit: p.limit });
  if (p.oneWay) {
    for (let k = 0; k < p.lanes; k++) lanes.push({ at: -each + (k + 0.5) * p.lane, width: p.lane, dir: 1, kind: 'car', limit: p.limit });
    for (let k = 1; k < p.lanes; k++) lines.push({ at: -each + k * p.lane, width: p.line, dash: p.dash });
  }
  if (m > 0) bands.push({ from: -m, to: m, kind: spec.median === 'concrete' || m < 1 ? BandKind.Median : BandKind.Verge, lift: 0 });
  if (!physical && !p.oneLane && !p.oneWay && p.line > 0) {
    // One carriageway: the axis, dashed, or a continuous double line where painted.
    if (spec.median === 'paint') lines.push({ at: 0.15, width: p.line, dash: null }, { at: -0.15, width: p.line, dash: null });
    else lines.push({ at: 0, width: p.line, dash: p.dash });
  }
  bands.sort((a, b) => a.from - b.from);
  lanes.sort((a, b) => a.at - b.at);
  const rails: Layout['rails'] = spec.barriers ? [{ at: paved + 0.6, face: -1 }, { at: -paved - 0.6, face: 1 }] : [];
  return { half, paved, bands, lines, rails, separator: physical ? (spec.median as 'metal' | 'concrete') : null, lanes, carriage, median: m };
}

/**
 * The plan: straights between the corners, each corner rounded by a circular curve of the
 * profile's radius (smaller where the straights are too short for it), as points every STEP m
 * with the curvature there (1/m, positive turning left).
 */
export function alignment(corners: readonly number[], radius: number): { e: number; n: number; curvature: number }[] {
  const pts: { e: number; n: number }[] = [];
  for (let k = 0; k + 1 < corners.length; k += 2) {
    const p = { e: corners[k]!, n: corners[k + 1]! };
    const last = pts[pts.length - 1];
    if (!last || Math.hypot(p.e - last.e, p.n - last.n) > 0.5) pts.push(p);
  }
  if (pts.length < 2) return [];
  // A dense line first (curves in pieces of a metre or less), then resampled every STEP m.
  const dense: { e: number; n: number; curvature: number }[] = [{ ...pts[0]!, curvature: 0 }];
  const straightTo = (e: number, n: number) => dense.push({ e, n, curvature: 0 });
  for (let k = 1; k < pts.length - 1; k++) {
    const a = pts[k - 1]!;
    const b = pts[k]!;
    const c = pts[k + 1]!;
    const l1 = Math.hypot(b.e - a.e, b.n - a.n);
    const l2 = Math.hypot(c.e - b.e, c.n - b.n);
    const u1 = { x: (b.e - a.e) / l1, y: (b.n - a.n) / l1 };
    const u2 = { x: (c.e - b.e) / l2, y: (c.n - b.n) / l2 };
    const turn = Math.atan2(u1.x * u2.y - u1.y * u2.x, u1.x * u2.x + u1.y * u2.y);
    if (Math.abs(turn) < 1e-3) {
      straightTo(b.e, b.n);
      continue;
    }
    // Each straight gives at most half itself to a curve (all of itself at the line's ends).
    const t = Math.min(radius * Math.tan(Math.abs(turn) / 2), l1 * (k === 1 ? 0.95 : 0.5), l2 * (k === pts.length - 2 ? 0.95 : 0.5));
    const r = t / Math.tan(Math.abs(turn) / 2);
    const start = { e: b.e - u1.x * t, n: b.n - u1.y * t };
    straightTo(start.e, start.n);
    // The centre is to the left of the way for a left turn.
    const s = Math.sign(turn);
    const centre = { e: start.e - u1.y * r * s, n: start.n + u1.x * r * s };
    const a0 = Math.atan2(start.n - centre.n, start.e - centre.e);
    const pieces = Math.max(2, Math.ceil((r * Math.abs(turn)) / 1));
    for (let q = 1; q <= pieces; q++) {
      const ang = a0 + (turn * q) / pieces;
      dense.push({ e: centre.e + Math.cos(ang) * r, n: centre.n + Math.sin(ang) * r, curvature: s / r });
    }
  }
  straightTo(pts[pts.length - 1]!.e, pts[pts.length - 1]!.n);

  const out: { e: number; n: number; curvature: number }[] = [{ ...dense[0]!, curvature: 0 }];
  let carry = 0;
  for (let k = 1; k < dense.length; k++) {
    const a = dense[k - 1]!;
    const b = dense[k]!;
    const len = Math.hypot(b.e - a.e, b.n - a.n);
    if (len < 1e-9) continue;
    let along = STEP - carry;
    while (along <= len) {
      const f = along / len;
      out.push({ e: a.e + (b.e - a.e) * f, n: a.n + (b.n - a.n) * f, curvature: b.curvature });
      along += STEP;
    }
    carry = len - (along - STEP);
  }
  const end = dense[dense.length - 1]!;
  const tail = out[out.length - 1]!;
  if (Math.hypot(end.e - tail.e, end.n - tail.n) > 0.2) out.push({ e: end.e, n: end.n, curvature: 0 });
  return out;
}

function boxBlur(values: number[], radius: number, passes = 3): number[] {
  let v = values;
  for (let p = 0; p < passes; p++) {
    const out = new Array<number>(v.length);
    for (let k = 0; k < v.length; k++) {
      let sum = 0;
      let count = 0;
      for (let d = -radius; d <= radius; d++) {
        const q = k + d;
        if (q < 0 || q >= v.length) continue;
        sum += v[q]!;
        count++;
      }
      out[k] = sum / count;
    }
    v = out;
  }
  return v;
}

const rad = (deg: number) => (deg * Math.PI) / 180;

/**
 * The heights along the road: the land under it smoothed, followed by grades held over 60 m or
 * more, each from GRADES up to `maxSlope` (kept as long as the land stays within 1.5 m of it),
 * crests and dips rounded over about 20 m. `start` and `end` pin the ends (joining another road).
 */
export function gradeLine(ground: number[], maxSlope: number, stunt: boolean, start?: number, end?: number): number[] {
  const n = ground.length;
  if (n === 0) return [];
  if (stunt) {
    let z = boxBlur(ground, 4);
    const rise = Math.tan(rad(STUNT_SLOPE)) * STEP;
    for (let k = 1; k < n; k++) z[k] = Math.min(Math.max(z[k]!, z[k - 1]! - rise), z[k - 1]! + rise);
    z = pin(boxBlur(z, 2), start, end);
    return z;
  }
  const land = boxBlur(ground, Math.round(25 / STEP));
  const allowed = GRADES.filter((g) => g <= maxSlope).flatMap((g) => (g === 0 ? [0] : [Math.tan(rad(g)), -Math.tan(rad(g))]));
  const SEG = Math.round(60 / STEP);
  const z = new Array<number>(n);
  z[0] = start ?? land[0]!;
  let grade: number | null = null;
  for (let i0 = 0; i0 < n - 1; ) {
    const i1 = Math.min(i0 + SEG, n - 1);
    const run = (i1 - i0) * STEP;
    const want = (land[i1]! - z[i0]!) / run;
    if (grade === null || Math.abs(z[i0]! + grade * run - land[i1]!) > 1.5) {
      grade = allowed.reduce((best, g) => (Math.abs(Math.atan(g) - Math.atan(want)) < Math.abs(Math.atan(best) - Math.atan(want)) ? g : best), 0);
    }
    for (let k = i0 + 1; k <= i1; k++) z[k] = z[i0]! + grade * (k - i0) * STEP;
    i0 = i1;
  }
  return pin(boxBlur(z, Math.round(6 / STEP)), start, end);
}

/** Pins the ends to given heights, spreading the difference along the line. */
function pin(z: number[], start?: number, end?: number): number[] {
  const n = z.length;
  const ds = start === undefined ? 0 : start - z[0]!;
  const de = end === undefined ? 0 : end - z[n - 1]!;
  if (ds === 0 && de === 0) return z;
  return z.map((v, k) => {
    const f = n > 1 ? k / (n - 1) : 0;
    return v + ds * (1 - f) + de * f;
  });
}

/**
 * A road from the corners clicked: its plan, its heights on the land (`ground`, true-scale
 * metres), its banking and its earthworks' reach. `join` pins an end to the height of a road it
 * starts or ends on.
 */
export function designRoad(
  base: Omit<RoadSpec, 'centre' | 'crossings' | 'lights'> & Partial<Pick<RoadSpec, 'crossings' | 'lights'>>,
  ground: (e: number, n: number) => number,
  join: { start?: number; end?: number } = {},
  /** The water's surface (or -Infinity): a bridge keeps clear of it. */
  water: (e: number, n: number) => number = () => Number.NEGATIVE_INFINITY
): RoadSpec {
  const p = profile(base.profile);
  const lay = layout(base);
  const plan = alignment(base.corners, base.stunt ? Math.min(p.radius, 60) : p.radius);
  const normals = plan.map((pt, k) => {
    const a = plan[Math.max(k - 1, 0)]!;
    const b = plan[Math.min(k + 1, plan.length - 1)]!;
    const len = Math.hypot(b.e - a.e, b.n - a.n) || 1;
    return { x: -(b.n - a.n) / len, y: (b.e - a.e) / len };
  });
  // The land under the road: across its paved width, the lowest and the middle weighed in.
  const land = plan.map((pt, k) => {
    const nn = normals[k]!;
    const across = [-lay.paved, -lay.paved / 2, 0, lay.paved / 2, lay.paved].map((d) => ground(pt.e + nn.x * d, pt.n + nn.y * d));
    return across.reduce((s, v) => s + v, 0) / across.length;
  });
  // With bridges allowed, water counts as land CLEARANCE above its surface: the grades carry the road over it.
  const structures = base.structures !== false && !base.stunt;
  const wet = plan.map((pt) => water(pt.e, pt.n));
  const z = gradeLine(structures ? land.map((h, k) => Math.max(h, wet[k]! + CLEARANCE)) : land, base.maxSlope, base.stunt, join.start, join.end);
  const spans = structures ? findSpans(plan, normals, lay.paved, z, ground, wet) : [];
  const maxBank = rad(base.stunt ? STUNT_BANK : BANK);
  const v = ((base.stunt ? 120 : p.speed) / 3.6) ** 2;
  const bank = boxBlur(plan.map((pt) => -Math.sign(pt.curvature) * Math.min(Math.atan((v * Math.abs(pt.curvature)) / 9.81), maxBank)), Math.round(10 / STEP), 2);
  const centre: number[] = [];
  plan.forEach((pt, k) => {
    const nn = normals[k]!;
    // Earthworks: an embankment or a cutting at 2 in 3 from the edge to the land, 3 m at least, 30 m at most.
    let reach = 3;
    for (const s of [1, -1]) {
      const edge = z[k]! + s * lay.half * Math.tan(bank[k]!) - DECK;
      const landAt = ground(pt.e + nn.x * s * (lay.half + 3), pt.n + nn.y * s * (lay.half + 3));
      reach = Math.max(reach, 3 + 1.5 * Math.abs(landAt - edge));
    }
    centre.push(round(pt.e), round(pt.n), round(z[k]!), Math.round(bank[k]! * 1e4) / 1e4, Math.round(Math.min(reach, 30) * 10) / 10);
  });
  return { crossings: [], lights: [], ...base, centre, ...(spans.length > 0 ? { spans } : {}) };
}

/**
 * Bridges where the road stands BRIDGE_OVER m above the land under it or crosses water, tunnels
 * where it runs TUNNEL_UNDER m under it; runs closer than 10 m merged, bridges under 16 m and
 * tunnels under 30 m left as embankments and cuttings.
 */
function findSpans(plan: { e: number; n: number }[], normals: { x: number; y: number }[], paved: number, z: number[], ground: (e: number, n: number) => number, wet: number[]): Span[] {
  const kinds = plan.map((pt, k): Span['kind'] | null => {
    const nn = normals[k]!;
    const across = [-paved, 0, paved].map((d) => ground(pt.e + nn.x * d, pt.n + nn.y * d));
    if (z[k]! - Math.min(...across) > BRIDGE_OVER || wet[k]! > Math.min(...across) + 0.3) return 'bridge';
    if (Math.max(...across) - z[k]! > TUNNEL_UNDER) return 'tunnel';
    return null;
  });
  const spans: Span[] = [];
  for (let k = 0; k < kinds.length; k++) {
    const kind = kinds[k];
    if (!kind) continue;
    const last = spans[spans.length - 1];
    if (last && last.kind === kind && k - last.to <= 10 / STEP) last.to = k;
    else spans.push({ from: k, to: k, kind });
  }
  return spans
    .filter((s) => (s.to - s.from) * STEP >= (s.kind === 'bridge' ? 16 : 30))
    .map((s) => (s.kind === 'bridge' ? { ...s, from: Math.max(s.from - 1, 0), to: Math.min(s.to + 1, plan.length - 1) } : s));
}

/** The span (bridge or tunnel) a centre point lies on, if any. */
export function spanAt(spec: RoadSpec, k: number): Span | undefined {
  return spec.spans?.find((s) => k >= s.from && k <= s.to);
}

/**
 * A roundabout: a ring turning anticlockwise (as in France) round (e, n), its outer edge at
 * `outer` metres, two lanes from 24 m; level, at the land's height under it.
 */
export function designRoundabout(id: string, e: number, n: number, outer: number, ground: (e: number, n: number) => number): RoadSpec {
  const id2: ProfileId = outer >= 24 ? 'giratoire2' : 'giratoire';
  const lay = layout({ profile: id2, barriers: false, median: 'none' });
  const radius = Math.max(outer - lay.half, lay.half + 3);
  const count = Math.max(24, Math.ceil((2 * Math.PI * radius) / STEP));
  const heights: number[] = [];
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * 2 * Math.PI;
    for (const r of [radius - lay.paved, radius, radius + lay.paved]) heights.push(ground(e + Math.cos(a) * r, n + Math.sin(a) * r));
  }
  heights.sort((a, b) => a - b);
  const z = heights[Math.floor(heights.length / 2)]!;
  const centre: number[] = [];
  for (let k = 0; k <= count; k++) {
    const a = ((k % count) / count) * 2 * Math.PI;
    const pe = e + Math.cos(a) * radius;
    const pn = n + Math.sin(a) * radius;
    const reach = Math.min(3 + 1.5 * Math.abs(ground(e + Math.cos(a) * (radius + lay.half + 3), n + Math.sin(a) * (radius + lay.half + 3)) - (z - DECK)), 30);
    centre.push(round(pe), round(pn), round(z), 0, Math.round(reach * 10) / 10);
  }
  return { id, profile: id2, barriers: false, median: 'none', bike: false, stunt: false, maxSlope: 3, corners: [round(e), round(n)], joins: {}, centre, crossings: [], lights: [], ring: { e: round(e), n: round(n), radius: round(radius) } };
}

/**
 * The Saint-Nazaire bridge, on its own line (IGN BD TOPO's D213, Lambert-93) but bigger than the
 * real one: a dual carriageway with bike lanes, its deck 80 m over the water at the channel
 * (61 m in life), a cable-stayed main span of 600 m (404 m) between two inverted-Y pylons whose
 * masts rise 95 m over the deck, approach viaducts on piers, ramps at 5% or less.
 */
export const SAINT_NAZAIRE_BRIDGE = [
  308976.4, 6701374.0, 309058.0, 6700992.7, 309076.9, 6700915.9, 309110.3, 6700796.2, 309174.9, 6700603.0, 309251.4, 6700414.5, 309287.1, 6700337.6,
  309650.7, 6699587.5, 309723.3, 6699413.4, 309788.8, 6699230.5, 309826.6, 6699101.1, 309849.8, 6699011.5, 309892.2, 6698810.3, 309910.8, 6698693.6,
  309980.7, 6698194.5
];

export function saintNazaireBridge(id: string, origin: { x: number; y: number }, ground: (e: number, n: number) => number): RoadSpec {
  const corners = SAINT_NAZAIRE_BRIDGE.map((v, k) => round(v - (k % 2 === 0 ? origin.x : origin.y)));
  const base = { id, profile: 'express' as const, barriers: true, median: 'concrete' as const, bike: true, stunt: false, maxSlope: 3, corners, joins: {} };
  const plan = alignment(corners, 600);
  const length = (plan.length - 1) * STEP;
  // The main span over the channel: the deepest water along the straight in the middle.
  let deepest = Math.floor(plan.length / 2);
  for (let k = Math.floor(plan.length * 0.3); k < plan.length * 0.7; k++) if (ground(plan[k]!.e, plan[k]!.n) < ground(plan[deepest]!.e, plan[deepest]!.n)) deepest = k;
  const middle = deepest * STEP;
  const pylons = [middle - 300, middle + 300];
  const top = 80;
  const startZ = ground(plan[0]!.e, plan[0]!.n) + 0.5;
  const endZ = ground(plan[plan.length - 1]!.e, plan[plan.length - 1]!.n) + 0.5;
  // Ramps just steep enough (3–6%) to be at the top 150 m before the pylons, level over the main
  // span; the crests and the feet rounded.
  const grade = Math.min(Math.max((top - startZ) / Math.max(pylons[0]! - 150, 1), (top - endZ) / Math.max(length - pylons[1]! - 150, 1), 0.03), 0.06);
  const z = plan.map((_, k) => {
    const s = k * STEP;
    return Math.min(startZ + grade * s, endZ + grade * (length - s), top);
  });
  const smooth = boxBlur(z, Math.round(40 / STEP), 3).map((v, k) => (k < 30 || k > plan.length - 31 ? z[k]! : Math.min(v, top)));
  const centre: number[] = [];
  plan.forEach((pt, k) => centre.push(round(pt.e), round(pt.n), round(smooth[k]!), 0, 4));
  const lay = layout(base);
  const normals = plan.map((pt, k) => {
    const a = plan[Math.max(k - 1, 0)]!;
    const b = plan[Math.min(k + 1, plan.length - 1)]!;
    const len = Math.hypot(b.e - a.e, b.n - a.n) || 1;
    return { x: -(b.n - a.n) / len, y: (b.e - a.e) / len };
  });
  const spans = findSpans(plan, normals, lay.paved, smooth, ground, plan.map(() => Number.NEGATIVE_INFINITY));
  // One bridge from the first span to the last: the whole crossing.
  const bridge: Span[] = spans.length > 0 ? [{ from: spans[0]!.from, to: spans[spans.length - 1]!.to, kind: 'bridge' }] : [];
  return { ...base, centre, crossings: [], lights: [], structures: true, spans: bridge, bridge: { pylons, mast: 95 } };
}

const round = (v: number) => Math.round(v * 100) / 100;

/** The centre line's points, read from a spec. */
export function centreAt(spec: RoadSpec, k: number): { e: number; n: number; z: number; bank: number; reach: number } {
  const c = spec.centre;
  return { e: c[k * CENTRE]!, n: c[k * CENTRE + 1]!, z: c[k * CENTRE + 2]!, bank: c[k * CENTRE + 3]!, reach: c[k * CENTRE + 4]! };
}

export const centreCount = (spec: RoadSpec) => Math.floor(spec.centre.length / CENTRE);

/**
 * The ground the road wants, for every 1 m sample its works reach (`size` the grid's side): the
 * height to pull it to and how far (1 under the road, easing to 0 where the earthworks end), the
 * nearest stretch of the road deciding. The viewer pulls its hand-edit layer, the build its grid.
 */
export function gradeRoad(spec: RoadSpec, size: number, visit: (i: number, j: number, target: number, weight: number) => void): void {
  const lay = layout(spec);
  const count = centreCount(spec);
  if (count < 2) return;
  const best = new Map<number, { d: number; target: number; weight: number }>();
  for (let k = 0; k + 1 < count; k++) {
    // Under a bridge and over a tunnel the land stays as it is.
    const span = spanAt(spec, k);
    if (span && k + 1 <= span.to) continue;
    const a = centreAt(spec, k);
    const b = centreAt(spec, k + 1);
    const len = Math.hypot(b.e - a.e, b.n - a.n);
    if (len < 1e-6) continue;
    const ux = (b.e - a.e) / len;
    const uy = (b.n - a.n) / len;
    const reach = Math.max(a.reach, b.reach);
    const r = lay.half + reach + 1;
    for (let j = Math.max(0, Math.floor(Math.min(a.n, b.n) - r)); j <= Math.min(size - 1, Math.ceil(Math.max(a.n, b.n) + r)); j++) {
      for (let i = Math.max(0, Math.floor(Math.min(a.e, b.e) - r)); i <= Math.min(size - 1, Math.ceil(Math.max(a.e, b.e) + r)); i++) {
        const along = (i - a.e) * ux + (j - a.n) * uy;
        const first = k === 0;
        const last = k + 2 === count;
        // Past the ends, only the first and the last stretch, rounding the works off.
        if ((along < 0 && !first) || (along > len && !last)) continue;
        const across = -(i - a.e) * uy + (j - a.n) * ux;
        const beyond = along < 0 ? -along : along > len ? along - len : 0;
        const f = Math.min(Math.max(along / len, 0), 1);
        const out = Math.hypot(Math.max(Math.abs(across) - lay.half, 0), beyond);
        const works = a.reach + (b.reach - a.reach) * f;
        if (out >= works) continue;
        const d = Math.hypot(across, beyond);
        const key = j * size + i;
        const prev = best.get(key);
        if (prev && prev.d <= d) continue;
        const z = a.z + (b.z - a.z) * f;
        const bank = a.bank + (b.bank - a.bank) * f;
        const side = Math.min(Math.max(across, -lay.half), lay.half);
        const target = z + side * Math.tan(bank) - DECK;
        const t = out / works;
        best.set(key, { d, target, weight: out <= 0 ? 1 : 1 - t * t * (3 - 2 * t) });
      }
    }
  }
  for (const [key, { target, weight }] of best) visit(key % size, Math.floor(key / size), target, weight);
}

/** The road's length, metres. */
export function roadLength(spec: RoadSpec): number {
  const n = centreCount(spec);
  if (n < 2) return 0;
  const a = centreAt(spec, n - 2);
  const b = centreAt(spec, n - 1);
  return (n - 2) * STEP + Math.hypot(b.e - a.e, b.n - a.n);
}

/** Its steepest grade, degrees. */
export function steepest(spec: RoadSpec): number {
  let worst = 0;
  for (let k = 0; k + 1 < centreCount(spec); k++) {
    const a = centreAt(spec, k);
    const b = centreAt(spec, k + 1);
    worst = Math.max(worst, Math.abs(Math.atan2(b.z - a.z, Math.hypot(b.e - a.e, b.n - a.n) || 1)));
  }
  return (worst * 180) / Math.PI;
}

/**
 * Traffic lights (feux tricolores): green 30 s, amber 3 s, then red while the crossing road has
 * its turn, with 2 s all red between; 70 s round. A light's phase comes from which way the road
 * runs through it: roads running more north–south than east–west go first, so two roads meeting
 * at right angles take turns. Real seconds, not the sky's clock.
 */
export const SIGNAL_CYCLE = 70;
export type Signal = 'green' | 'amber' | 'red';

export function lightPhase(spec: RoadSpec, at: number): 0 | 1 {
  const k = Math.min(Math.max(Math.round(at / STEP), 0), Math.max(centreCount(spec) - 2, 0));
  const a = centreAt(spec, k);
  const b = centreAt(spec, k + 1);
  return Math.abs(b.n - a.n) >= Math.abs(b.e - a.e) ? 0 : 1;
}

export function signalState(phase: 0 | 1, seconds: number): Signal {
  const t = (((seconds + phase * (SIGNAL_CYCLE / 2)) % SIGNAL_CYCLE) + SIGNAL_CYCLE) % SIGNAL_CYCLE;
  return t < 30 ? 'green' : t < 33 ? 'amber' : 'red';
}

/** The road moved by (de, dn) metres: placed from a corner that far south-west. */
export function moveRoad(spec: RoadSpec, de: number, dn: number): RoadSpec {
  if (de === 0 && dn === 0) return spec;
  return {
    ...spec,
    corners: spec.corners.map((v, k) => v + (k % 2 === 0 ? de : dn)),
    centre: spec.centre.map((v, k) => v + (k % CENTRE === 0 ? de : k % CENTRE === 1 ? dn : 0)),
    ...(spec.ring ? { ring: { ...spec.ring, e: spec.ring.e + de, n: spec.ring.n + dn } } : {})
  };
}

/** A new road's id: when it was made, and a little chance. */
export const roadId = () => `${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36).padStart(2, '0')}`;
