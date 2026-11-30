/**
 * The roads built by hand (terrain/road-design.ts), as things standing on the ground: a deck a
 * little above the graded ground with its bands (lanes, bike lanes, shoulders, verges, pavements
 * behind their kerbs), its markings in the French manner (dashed lanes, continuous edges,
 * crossings, stop and give-way lines, lane arrows, bike symbols), its barriers (glissières) and
 * its central separation (a double rail or a concrete GBA), traffic lights whose lamps follow
 * their cycle, pedestrian lights, and signs (STOP, Cédez le passage, speed limits, crossings,
 * roundabouts).
 *
 * Where roads meet (terrain/junctions.ts) a junction is paved over them, corners rounded, their
 * lines and barriers opened through it, and its arms get their give-way or stop lines and signs,
 * or lights taking turns. A roundabout's ring has its island. Bridges stand on a girder and piers
 * (a cable-stayed one on its pylons and stays), tunnels are a lit tube with a head wall over each
 * portal, and the terrain is opened at the portals (holes, for the terrain shader).
 *
 * The deck, the junctions, the barriers and the separators are stood on (StandGround); tunnel
 * floors apart, for whoever is inside one. All roads go into a handful of meshes, built again
 * when the roads change.
 */
import * as THREE from 'three';

import { Glyph, glyphUV, limitGlyph, signAtlas } from './road-signs.ts';
import { StandGround } from './stand.ts';
import type { SunShadowUniforms } from './sun-shadow.ts';
import { type Arm, inJunction, type Junction } from './terrain/junctions.ts';
import { type Band, BandKind, centreAt, centreCount, DECK, layout, type Layout, lightPhase, profile, type RoadSpec, signalState, type Span, STEP } from './terrain/road-design.ts';
import { RoadNetwork } from './terrain/road-network.ts';
import { receiveShadow } from './walls.ts';

const srgb = (r: number, g: number, b: number) => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
const BAND_COLOURS: Record<number, THREE.Color> = {
  [BandKind.Tarmac]: srgb(0.3, 0.3, 0.31),
  [BandKind.Bike]: srgb(0.33, 0.42, 0.34),
  [BandKind.Verge]: srgb(0.33, 0.4, 0.24),
  [BandKind.Median]: srgb(0.48, 0.47, 0.45),
  [BandKind.Pavement]: srgb(0.47, 0.46, 0.44),
  [BandKind.Gravel]: srgb(0.55, 0.51, 0.45)
};
const WHITE = srgb(0.93, 0.93, 0.9);
const APRON = srgb(0.5, 0.42, 0.36);
/** How far the deck's sides go down into the ground below its surface. */
const SKIRT = DECK + 0.6;
/** A tunnel's height inside, from the road to the ceiling; a bridge girder's depth. */
const TUNNEL_HEIGHT = 6.5;
const GIRDER = 2.5;

type P3 = [number, number, number];

interface Buf {
  position: number[];
  normal: number[];
  color: number[];
  uv: number[];
}
const buf = (): Buf => ({ position: [], normal: [], color: [], uv: [] });

/** A point along a road: its centre, the way it runs, its bank's tangent. */
interface Frame {
  e: number;
  n: number;
  z: number;
  ux: number;
  uy: number;
  tan: number;
}

/** The road's centre line, readable at any distance along it. */
class Centre {
  readonly frames: Frame[] = [];
  readonly chain: number[] = [];
  readonly length: number;

  constructor(spec: RoadSpec) {
    const count = centreCount(spec);
    let along = 0;
    for (let k = 0; k < count; k++) {
      const c = centreAt(spec, k);
      const a = centreAt(spec, Math.max(k - 1, 0));
      const b = centreAt(spec, Math.min(k + 1, count - 1));
      const len = Math.hypot(b.e - a.e, b.n - a.n) || 1;
      if (k > 0) {
        const p = centreAt(spec, k - 1);
        along += Math.hypot(c.e - p.e, c.n - p.n);
      }
      this.chain.push(along);
      this.frames.push({ e: c.e, n: c.n, z: c.z, ux: (b.e - a.e) / len, uy: (b.n - a.n) / len, tan: Math.tan(c.bank) });
    }
    this.length = along;
  }

  at(s: number): Frame {
    const f = this.frames;
    if (s <= 0) return f[0]!;
    if (s >= this.length) return f[f.length - 1]!;
    let k = Math.min(Math.floor(s / STEP), f.length - 2);
    while (k > 0 && this.chain[k]! > s) k--;
    while (k < f.length - 2 && this.chain[k + 1]! < s) k++;
    const a = f[k]!;
    const b = f[k + 1]!;
    const t = (s - this.chain[k]!) / (this.chain[k + 1]! - this.chain[k]! || 1);
    const ux = a.ux + (b.ux - a.ux) * t;
    const uy = a.uy + (b.uy - a.uy) * t;
    const l = Math.hypot(ux, uy) || 1;
    return { e: a.e + (b.e - a.e) * t, n: a.n + (b.n - a.n) * t, z: a.z + (b.z - a.z) * t, ux: ux / l, uy: uy / l, tan: a.tan + (b.tan - a.tan) * t };
  }

  /** The distances along it to visit between s0 and s1: both ends and every sample between. */
  stops(s0: number, s1: number): number[] {
    const out = [s0];
    for (const c of this.chain) if (c > s0 + 1e-3 && c < s1 - 1e-3) out.push(c);
    out.push(s1);
    return out;
  }

  /** A span's start and end, metres along. */
  range(span: Span): [number, number] {
    return [this.chain[span.from] ?? 0, this.chain[span.to] ?? this.length];
  }
}

/** Area e, n and a height for a lateral offset `x` (left of the way positive) and a lift over the deck there. */
const pointAt = (f: Frame, x: number, lift: number): P3 => [f.e - f.uy * x, f.n + f.ux * x, f.z + x * f.tan + lift];

/** A terrain hole at a tunnel portal: its middle, axis, half length and width, and the floor it stops at. */
export interface Hole {
  e: number;
  n: number;
  ue: number;
  un: number;
  halfLength: number;
  halfWidth: number;
  floor: number;
}

class Builder {
  readonly deck = buf();
  readonly marks = buf();
  readonly sides = buf();
  readonly metal = buf();
  readonly concrete = buf();
  readonly poles = buf();
  readonly tube = buf();
  readonly glow = buf();
  readonly decals = buf();
  readonly signs = buf();
  readonly backs = buf();
  /** Car lamps by phase and colour (red, amber, green for phase 0, then 1); pedestrian lamps (red, green per phase). */
  readonly lamps = Array.from({ length: 6 }, buf);
  readonly peds = Array.from({ length: 4 }, buf);
  /** Stay cables: world-space line pairs. */
  readonly cables: number[] = [];
  readonly holes: Hole[] = [];

  constructor(
    private readonly half: number,
    private readonly ground: StandGround | null,
    private readonly tunnels: StandGround | null,
    private readonly terrain: (e: number, n: number) => number,
    private readonly junctions: readonly Junction[]
  ) {}

  /** Roundabouts' rings: other roads stop at their outer edge (2 m in, where the entries' paving begins). */
  private readonly rings: { e: number; n: number; r: number }[] = [];

  setRings(roads: readonly RoadSpec[]): void {
    for (const r of roads) if (r.ring) this.rings.push({ e: r.ring.e, n: r.ring.n, r: r.ring.radius + layout(r).half - 2 });
  }

  private cut(p: P3 | [number, number], margin = 0.3, ringToo = false): boolean {
    for (const j of this.junctions) if (inJunction(j, p[0], p[1], margin)) return true;
    if (ringToo) for (const r of this.rings) if (Math.hypot(p[0] - r.e, p[1] - r.n) < r.r) return true;
    return false;
  }

  /** Whether all its corners lie in a junction (or a ring): a piece the junction's paving covers whole. */
  private covered(pts: P3[], ringToo: boolean): boolean {
    return pts.every((p) => this.cut(p, 0, ringToo));
  }

  private world(p: P3): P3 {
    return [p[0] - this.half, p[2], this.half - p[1]];
  }

  /** Two triangles, each with its own flat normal, area metres and heights; optional colour, uv and what to stand on. */
  quad(b: Buf, a: P3, c: P3, d: P3, e: P3, color?: THREE.Color, stand = -1, standOn: StandGround | null = this.ground, uv?: [number, number][]): void {
    const w = [a, c, d, e].map((p) => this.world(p));
    for (const [i, j, k] of [
      [0, 1, 2],
      [0, 2, 3]
    ] as const) {
      const p = w[i]!;
      const q = w[j]!;
      const r = w[k]!;
      const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
      const v = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
      const nx = u[1]! * v[2]! - u[2]! * v[1]!;
      const ny = u[2]! * v[0]! - u[0]! * v[2]!;
      const nz = u[0]! * v[1]! - u[1]! * v[0]!;
      const l = Math.hypot(nx, ny, nz);
      if (l < 1e-12) continue;
      for (const idx of [i, j, k]) {
        const pt = w[idx]!;
        b.position.push(pt[0], pt[1], pt[2]);
        b.normal.push(nx / l, ny / l, nz / l);
        if (color) b.color.push(color.r, color.g, color.b);
        if (uv) b.uv.push(uv[idx]![0], uv[idx]![1]);
      }
    }
    if (stand >= 0 && standOn) {
      standOn.add([a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2]], stand);
      standOn.add([a[0], a[1], a[2], d[0], d[1], d[2], e[0], e[1], e[2]], stand);
    }
  }

  /** A flat strip from lateral x0 to x1, from s0 to s1 along, `lift` over the deck; pieces in a junction left out if `cut`. */
  strip(b: Buf, c: Centre, x0: number, x1: number, s0: number, s1: number, lift: number, color?: THREE.Color, stand = -1, opts: { cut?: boolean; whole?: boolean; ring?: boolean; standOn?: StandGround | null } = {}): void {
    const stops = c.stops(Math.max(s0, 0), Math.min(s1, c.length));
    for (let k = 0; k + 1 < stops.length; k++) {
      const f0 = c.at(stops[k]!);
      const f1 = c.at(stops[k + 1]!);
      if (opts.cut && this.cut(pointAt(c.at((stops[k]! + stops[k + 1]!) / 2), (x0 + x1) / 2, 0), 0.3, opts.ring)) continue;
      const q = [pointAt(f0, x0, lift), pointAt(f1, x0, lift), pointAt(f1, x1, lift), pointAt(f0, x1, lift)] as const;
      // A deck piece the junction's paving covers whole goes (a pavement would stand through it).
      if (opts.whole && this.covered([...q], !!opts.ring)) continue;
      this.quad(b, q[0], q[1], q[2], q[3], color, stand, opts.standOn === undefined ? this.ground : opts.standOn);
    }
  }

  /** A face standing at lateral x, from `y0` to `y1` over the deck, along s0..s1; pieces in a junction left out if `cut`. */
  face(b: Buf, c: Centre, x: number, y0: number, y1: number, s0: number, s1: number, cut = false, ring = false): void {
    const stops = c.stops(Math.max(s0, 0), Math.min(s1, c.length));
    for (let k = 0; k + 1 < stops.length; k++) {
      if (cut && this.cut(pointAt(c.at((stops[k]! + stops[k + 1]!) / 2), x, 0), 0.3, ring)) continue;
      const f0 = c.at(stops[k]!);
      const f1 = c.at(stops[k + 1]!);
      this.quad(b, pointAt(f0, x, y0), pointAt(f1, x, y0), pointAt(f1, x, y1), pointAt(f0, x, y1));
    }
  }

  /** A profile (lateral x, height y over the deck) drawn along the road. */
  extrude(b: Buf, c: Centre, shape: [number, number][], s0: number, s1: number, cut = false): void {
    const stops = c.stops(Math.max(s0, 0), Math.min(s1, c.length));
    for (let q = 0; q + 1 < stops.length; q++) {
      if (cut && this.cut(pointAt(c.at((stops[q]! + stops[q + 1]!) / 2), 0, 0))) continue;
      const f0 = c.at(stops[q]!);
      const f1 = c.at(stops[q + 1]!);
      for (let k = 0; k + 1 < shape.length; k++) {
        const [xa, ya] = shape[k]!;
        const [xb, yb] = shape[k + 1]!;
        this.quad(b, pointAt(f0, xa, ya), pointAt(f1, xa, ya), pointAt(f1, xb, yb), pointAt(f0, xb, yb));
      }
    }
  }

  /** A box at distance s along, lateral x: `w` across, `d` along, from y0 to y1 over the deck. */
  box(b: Buf, c: Centre, s: number, x: number, w: number, d: number, y0: number, y1: number): void {
    const f = c.at(s);
    const corner = (dx: number, ds: number, y: number): P3 => {
      const p = pointAt(f, x + dx, 0);
      return [p[0] + f.ux * ds, p[1] + f.uy * ds, f.z + x * f.tan + y];
    };
    const [hw, hd] = [w / 2, d / 2];
    const bottom = [corner(-hw, -hd, y0), corner(hw, -hd, y0), corner(hw, hd, y0), corner(-hw, hd, y0)];
    const top = bottom.map(([pe, pn]) => [pe, pn, f.z + x * f.tan + y1] as P3);
    for (let k = 0; k < 4; k++) this.quad(b, bottom[k]!, bottom[(k + 1) % 4]!, top[(k + 1) % 4]!, top[k]!);
    this.quad(b, top[0]!, top[3]!, top[2]!, top[1]!);
  }

  /** A square beam `w` wide from p0 to p1 (area metres and heights). */
  beam(b: Buf, p0: P3, p1: P3, w: number): void {
    const ax = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
    const al = Math.hypot(ax[0]!, ax[1]!, ax[2]!) || 1;
    const a = ax.map((v) => v / al);
    // Two directions across the beam: one level, one square to it.
    let s1 = [a[1]!, -a[0]!, 0];
    if (Math.hypot(s1[0]!, s1[1]!) < 1e-3) s1 = [1, 0, 0];
    const l1 = Math.hypot(s1[0]!, s1[1]!, s1[2]!);
    s1 = s1.map((v) => v / l1);
    const s2 = [a[1]! * s1[2]! - a[2]! * s1[1]!, a[2]! * s1[0]! - a[0]! * s1[2]!, a[0]! * s1[1]! - a[1]! * s1[0]!];
    const ring = (p: P3) =>
      [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1]
      ].map(([i, j]) => [p[0] + (s1[0]! * i! + s2[0]! * j!) * (w / 2), p[1] + (s1[1]! * i! + s2[1]! * j!) * (w / 2), p[2] + (s1[2]! * i! + s2[2]! * j!) * (w / 2)] as P3);
    const r0 = ring(p0);
    const r1 = ring(p1);
    for (let k = 0; k < 4; k++) this.quad(b, r0[k]!, r0[(k + 1) % 4]!, r1[(k + 1) % 4]!, r1[k]!);
    this.quad(b, r1[0]!, r1[1]!, r1[2]!, r1[3]!);
  }

  /** A symbol painted on the deck at (s, x), `len` along and `wid` across, its top the way `travel` goes. */
  decal(c: Centre, s: number, x: number, len: number, wid: number, travel: 1 | -1, glyph: Glyph): void {
    if (s - len < 0 || s + len > c.length || this.cut(pointAt(c.at(s), x, 0), 0.5)) return;
    const [u0, v0, u1, v1] = glyphUV(glyph);
    const at = (ds: number, dx: number) => pointAt(c.at(s + ds * travel), x + dx * travel, 0.018);
    const bl = at(-len / 2, wid / 2);
    const br = at(-len / 2, -wid / 2);
    const tr = at(len / 2, -wid / 2);
    const tl = at(len / 2, wid / 2);
    this.quad(this.decals, bl, br, tr, tl, undefined, -1, null, [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]);
  }

  /** A sign on its post at (s, x), facing `facing` along the road (1: towards larger s). */
  sign(c: Centre, s: number, x: number, facing: 1 | -1, glyph: Glyph, size = 0.8, top = 2.6): void {
    if (s < 0 || s > c.length) return;
    const f = c.at(s);
    if (this.cut(pointAt(f, x, 0), 0.2)) return;
    this.box(this.poles, c, s, x, 0.07, 0.07, -0.3, top - 0.1);
    const fe = f.ux * facing;
    const fn = f.uy * facing;
    // The reader's right, facing the sign.
    const re = -fn;
    const rn = fe;
    const base = pointAt(f, x, 0);
    const h0 = base[2] + top - size;
    const h1 = base[2] + top;
    const at = (side: number, h: number, off: number): P3 => [base[0] + re * side * (size / 2) + fe * off, base[1] + rn * side * (size / 2) + fn * off, h];
    const [u0, v0, u1, v1] = glyphUV(glyph);
    this.quad(this.signs, at(-1, h0, 0.06), at(1, h0, 0.06), at(1, h1, 0.06), at(-1, h1, 0.06), undefined, -1, null, [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]);
    this.quad(this.backs, at(1, h0, 0.04), at(-1, h0, 0.04), at(-1, h1, 0.04), at(1, h1, 0.04));
  }

  /** A traffic light's head on its post at (s, x), facing traffic coming along `facing`; its phase. */
  light(c: Centre, s: number, x: number, facing: 1 | -1, phase: 0 | 1): void {
    this.box(this.poles, c, s, x, 0.14, 0.14, 0, 3.9);
    this.box(this.poles, c, s, x, 0.38, 0.3, 3.0, 3.95);
    for (let k = 0; k < 3; k++) this.box(this.lamps[phase * 3 + k]!, c, s + facing * 0.17, x, 0.22, 0.05, 3.7 - k * 0.3, 3.9 - k * 0.3);
  }

  /** A pedestrian light at (s, x): green while the cars' phase is red. Lit all round, read from the opposite kerb. */
  pedestrian(c: Centre, s: number, x: number, phase: 0 | 1): void {
    this.box(this.poles, c, s, x, 0.1, 0.1, 0, 2.7);
    this.box(this.poles, c, s, x, 0.3, 0.3, 2.0, 2.75);
    this.box(this.peds[phase * 2]!, c, s, x, 0.32, 0.32, 2.42, 2.66);
    this.box(this.peds[phase * 2 + 1]!, c, s, x, 0.32, 0.32, 2.1, 2.34);
  }

  road(spec: RoadSpec): void {
    const c = new Centre(spec);
    if (c.frames.length < 2) return;
    const lay = layout(spec);
    const L = c.length;
    const spans = spec.spans ?? [];
    const tunnelRanges = spans.filter((s) => s.kind === 'tunnel').map((s) => c.range(s));
    const bridgeRanges = spans.filter((s) => s.kind === 'bridge').map((s) => c.range(s));
    // The deck's bands (tunnel floors stood on apart), and the kerbs where a pavement stands higher.
    const pieces: [number, number, boolean][] = [];
    let from = 0;
    for (const [a, b] of tunnelRanges) {
      if (a > from) pieces.push([from, a, false]);
      pieces.push([a, b, true]);
      from = b;
    }
    if (from < L) pieces.push([from, L, false]);
    lay.bands.forEach((band: Band, k: number) => {
      // In a tunnel no sun reaches the road: its own lights only.
      for (const [s0, s1, tunnel] of pieces) this.strip(this.deck, c, band.from, band.to, s0, s1, band.lift, tunnel ? BAND_COLOURS[band.kind]!.clone().multiplyScalar(0.28) : BAND_COLOURS[band.kind], band.kind, { whole: true, ring: !spec.ring, standOn: tunnel ? this.tunnels : this.ground });
      const left = lay.bands[k + 1];
      if (left && left.lift !== band.lift) this.face(this.sides, c, band.to, Math.min(band.lift, left.lift), Math.max(band.lift, left.lift), 0, L, true, !spec.ring);
    });
    // Its sides down into the ground (a cornice on a bridge), and its ends.
    const first = lay.bands[0]!;
    const last = lay.bands[lay.bands.length - 1]!;
    this.face(this.sides, c, -lay.half, -SKIRT, first.lift, 0, L, true, !spec.ring);
    this.face(this.sides, c, lay.half, last.lift, -SKIRT, 0, L, true, !spec.ring);
    if (!spec.ring) {
      for (const s of [0, L]) {
        const f = c.at(s);
        if (this.cut(pointAt(f, 0, 0), 1)) continue;
        for (const band of lay.bands) {
          const q = [pointAt(f, band.from, -SKIRT), pointAt(f, band.to, -SKIRT), pointAt(f, band.to, band.lift), pointAt(f, band.from, band.lift)] as const;
          if (s === 0) this.quad(this.sides, q[0], q[1], q[2], q[3]);
          else this.quad(this.sides, q[1], q[0], q[3], q[2]);
        }
      }
    }
    this.markings(spec, c, lay);
    // Barriers along the edges: a rail at bumper height on posts every 4 m.
    for (const rail of lay.rails) {
      this.face(this.metal, c, rail.at + rail.face * 0.12, 0.45, 0.75, 0, L, true);
      this.strip(this.metal, c, rail.at - 0.12, rail.at + 0.12, 0, L, 0.75, undefined, -1, { cut: true, standOn: null });
      for (let s = 1; s < L; s += 4) if (!this.cut(pointAt(c.at(s), rail.at, 0))) this.box(this.poles, c, s, rail.at, 0.1, 0.1, 0, 0.72);
      this.strip(this.metal, c, rail.at - 0.3, rail.at + 0.3, 0, L, 0.75, undefined, BandKind.Barrier, { cut: true });
    }
    if (lay.separator === 'concrete') {
      // A GBA: the New Jersey profile, 80 cm high.
      this.extrude(this.concrete, c, [[-0.3, 0], [-0.25, 0.25], [-0.12, 0.8], [0.12, 0.8], [0.25, 0.25], [0.3, 0]], 0, L, true);
      this.strip(this.concrete, c, -0.3, 0.3, 0, L, 0.8, undefined, BandKind.Barrier, { cut: true });
    } else if (lay.separator === 'metal') {
      for (const x of [-0.2, 0.2]) this.face(this.metal, c, x, 0.45, 0.75, 0, L, true);
      for (let s = 1; s < L; s += 4) if (!this.cut(pointAt(c.at(s), 0, 0))) this.box(this.poles, c, s, 0, 0.1, 0.1, 0, 0.72);
      this.strip(this.metal, c, -0.3, 0.3, 0, L, 0.75, undefined, BandKind.Barrier, { cut: true });
    }
    // Mid-road traffic lights: a pole on each side, the head facing the traffic coming to it.
    const oneWay = lay.lanes.every((l) => l.dir > 0);
    for (const at of spec.lights) {
      const phase = lightPhase(spec, at);
      for (const dir of [1, -1] as const) {
        if (dir < 0 && oneWay) continue;
        this.light(c, at, -dir * (lay.paved + 0.9), (-dir) as 1 | -1, phase);
      }
    }
    // Pedestrian lights at crossings next to traffic lights; crossing signs at the others.
    for (const at of spec.crossings) {
      const near = spec.lights.find((l) => Math.abs(l - at) < 15);
      // Or a junction's lights on this road, the crossing just before them.
      const arm = this.junctions.flatMap((j) => j.arms).find((a) => a.road.id === spec.id && a.control === 'lights' && Math.abs(a.at + a.dir * a.reach - at) < 20);
      if (near !== undefined || arm) for (const side of [1, -1]) this.pedestrian(c, at, side * (lay.paved + 0.5), arm ? arm.phase : lightPhase(spec, near!));
      else {
        this.sign(c, at - 2, -(lay.paved + 0.8), -1, Glyph.Crossing, 0.7);
        if (!oneWay) this.sign(c, at + 2, lay.paved + 0.8, 1, Glyph.Crossing, 0.7);
      }
    }
    // The speed limit, after each start.
    if (!spec.ring && L > 80) {
      const limit = limitGlyph(profile(spec.profile).limit);
      this.sign(c, 25, -(lay.paved + 0.9), -1, limit);
      if (!oneWay) this.sign(c, L - 25, lay.paved + 0.9, 1, limit);
    }
    // Bike symbols, every 40 m on each bike lane, upright for whoever rides it.
    for (const lane of lay.lanes.filter((l) => l.kind === 'bike')) for (let s = 20; s < L - 10; s += 40) this.decal(c, s, lane.at, 1.8, 1.2, lane.dir, Glyph.Bike);
    if (spec.ring) this.island(spec, c, lay);
    for (const [a, b] of bridgeRanges) this.bridge(spec, c, lay, a, b);
    for (const [a, b] of tunnelRanges) this.tunnel(c, lay, a, b);
  }

  private markings(spec: RoadSpec, c: Centre, lay: Layout): void {
    const L = c.length;
    const lift = 0.012;
    for (const line of lay.lines) {
      const x0 = line.at - line.width / 2;
      const x1 = line.at + line.width / 2;
      if (!line.dash) {
        this.strip(this.marks, c, x0, x1, 0, L, lift, WHITE, -1, { cut: true, ring: !spec.ring, standOn: null });
        continue;
      }
      const [on, off] = line.dash;
      for (let s = off / 2; s < L; s += on + off) this.strip(this.marks, c, x0, x1, s, Math.min(s + on, L), lift, WHITE, -1, { cut: true, ring: !spec.ring, standOn: null });
    }
    // Pedestrian crossings: bars 50 cm wide and 4 m long, along the road, across the carriageway.
    const carriage = (x: number) => Math.abs(x) >= lay.median;
    for (const at of spec.crossings) {
      for (let x = -lay.carriage + 0.3; x + 0.5 <= lay.carriage - 0.1; x += 1.1) {
        if (carriage(x) && carriage(x + 0.5)) this.strip(this.marks, c, x, x + 0.5, at - 2, at + 2, lift, WHITE, -1, { standOn: null });
      }
    }
    // Stop lines before each mid-road light, across the lanes coming to it.
    for (const at of spec.lights) {
      const oneWay = lay.lanes.every((l) => l.dir > 0);
      this.strip(this.marks, c, -lay.carriage, oneWay ? lay.carriage : -lay.median, at - 3.25, at - 2.75, lift, WHITE, -1, { standOn: null });
      if (!oneWay) this.strip(this.marks, c, lay.median, lay.carriage, at + 2.75, at + 3.25, lift, WHITE, -1, { standOn: null });
    }
  }

  /** A roundabout's island: a raised lawn behind a kerb, with a paved apron lorries can ride over. */
  private island(spec: RoadSpec, c: Centre, lay: Layout): void {
    const ring = spec.ring!;
    const z = c.frames[0]!.z;
    const inner = ring.radius - lay.half;
    const apron = Math.max(inner - 1.5, 1);
    const at = (r: number, a: number, h: number): P3 => [ring.e + Math.cos(a) * r, ring.n + Math.sin(a) * r, h];
    const N = 48;
    for (let k = 0; k < N; k++) {
      const a0 = (k / N) * 2 * Math.PI;
      const a1 = ((k + 1) / N) * 2 * Math.PI;
      this.quad(this.deck, at(apron, a0, z + 0.06), at(inner, a0, z + 0.06), at(inner, a1, z + 0.06), at(apron, a1, z + 0.06), APRON, BandKind.Median);
      this.quad(this.deck, at(0, a0, z + 0.25), at(apron, a0, z + 0.25), at(apron, a1, z + 0.25), at(0, a1, z + 0.25), BAND_COLOURS[BandKind.Verge], BandKind.Verge);
      this.quad(this.sides, at(apron, a0, z + 0.06), at(apron, a1, z + 0.06), at(apron, a1, z + 0.25), at(apron, a0, z + 0.25));
      this.quad(this.sides, at(inner, a1, z - SKIRT), at(inner, a0, z - SKIRT), at(inner, a0, z + 0.06), at(inner, a1, z + 0.06));
    }
  }

  /** A bridge from s0 to s1: a girder under the deck, parapets, piers; pylons and stays if cable-stayed. */
  private bridge(spec: RoadSpec, c: Centre, lay: Layout, s0: number, s1: number): void {
    const w = lay.paved * 0.75;
    this.face(this.concrete, c, -w, -GIRDER, -DECK, s0, s1);
    this.face(this.concrete, c, w, -DECK, -GIRDER, s0, s1);
    this.strip(this.concrete, c, w, -w, s0, s1, -GIRDER, undefined, -1, { standOn: null });
    // Parapets: a low concrete wall each side (on top of whatever barriers it has).
    for (const side of [1, -1]) {
      const x = side * (lay.half - 0.15);
      this.face(this.concrete, c, x - 0.15 * side, 0, 1.0, s0, s1);
      this.face(this.concrete, c, x + 0.15 * side, 0, 1.0, s0, s1);
      this.strip(this.concrete, c, x - 0.15, x + 0.15, s0, s1, 1.0, undefined, BandKind.Barrier);
    }
    const pylons = spec.bridge?.pylons ?? [];
    const main = pylons.length >= 2 ? [Math.min(...pylons), Math.max(...pylons)] : null;
    // Piers every 40 m (50 m on a cable-stayed bridge's approaches), none over its main span.
    const every = main ? 50 : 40;
    for (let s = s0 + every / 2; s < s1 - every / 3; s += every) {
      if (main && s > main[0]! - 30 && s < main[1]! + 30) continue;
      const f = c.at(s);
      this.box(this.concrete, c, s, 0, lay.paved * 1.4, 2, -GIRDER - 1.2, -GIRDER);
      for (const x of [-lay.paved * 0.45, lay.paved * 0.45]) {
        const top = pointAt(f, x, -GIRDER - 1.2);
        this.beam(this.concrete, top, [top[0], top[1], this.terrain(top[0], top[1]) - 3], 1.6);
      }
    }
    for (const p of pylons) this.pylon(c, lay, p, spec.bridge!.mast);
  }

  /** An inverted-Y pylon at s: legs from the water beside the deck, meeting above it, a mast on top, stays down to both deck edges. */
  private pylon(c: Centre, lay: Layout, s: number, mast: number): void {
    const f = c.at(s);
    const apex = 38;
    const out = lay.half + 2.5;
    for (const side of [1, -1]) {
      const footing = pointAt(f, side * (out + 6), 0);
      const base: P3 = [footing[0], footing[1], this.terrain(footing[0], footing[1]) - 4];
      const knee = pointAt(f, side * out, -4);
      this.beam(this.concrete, base, knee, 4);
      this.beam(this.concrete, knee, pointAt(f, 0, apex), 3.5);
    }
    // The cross-beam the deck rests on, and the mast.
    this.box(this.concrete, c, s, 0, out * 2, 3, -6, -GIRDER);
    this.beam(this.concrete, pointAt(f, 0, apex - 2), pointAt(f, 0, mast), 4);
    // Stays: from anchors up the mast to the deck's edges, a fan each way.
    const anchors = 12;
    for (let k = 0; k < anchors; k++) {
      const h = apex + 10 + ((mast - apex - 14) * k) / (anchors - 1);
      const top = this.world(pointAt(f, 0, h));
      const reach = 18 + k * 22;
      for (const way of [1, -1]) {
        const at = s + way * reach;
        if (at < 0 || at > c.length) continue;
        const g = c.at(at);
        for (const side of [1, -1]) {
          const deck = this.world(pointAt(g, side * (lay.paved + 0.4), 0.6));
          this.cables.push(...top, ...deck);
        }
      }
    }
  }

  /** A tunnel from s0 to s1: walls, a ceiling and its lights, a head wall over each portal, the terrain opened there. */
  private tunnel(c: Centre, lay: Layout, s0: number, s1: number): void {
    const x = lay.half + 0.2;
    this.face(this.tube, c, -x, -DECK, TUNNEL_HEIGHT, s0, s1);
    this.face(this.tube, c, x, TUNNEL_HEIGHT, -DECK, s0, s1);
    this.strip(this.tube, c, x, -x, s0, s1, TUNNEL_HEIGHT, undefined, -1, { standOn: null });
    for (let s = s0 + 6; s < s1 - 3; s += 12) for (const side of [-0.45, 0.45]) this.box(this.glow, c, s, side * lay.paved, 0.25, 1.4, TUNNEL_HEIGHT - 0.12, TUNNEL_HEIGHT - 0.02);
    for (const [s, inward] of [[s0, 1], [s1, -1]] as const) {
      const f = c.at(s);
      // The head wall rises to the hillside over the portal.
      let hill = f.z + TUNNEL_HEIGHT + 1;
      for (const dx of [-x, 0, x]) {
        for (const ds of [0, 4, 8]) {
          const p = pointAt(c.at(s + inward * ds), dx, 0);
          hill = Math.max(hill, this.terrain(p[0], p[1]) + 1);
        }
      }
      const top = Math.min(hill - f.z, TUNNEL_HEIGHT + 30);
      this.quad(this.concrete, pointAt(f, -x - 3, TUNNEL_HEIGHT), pointAt(f, x + 3, TUNNEL_HEIGHT), pointAt(f, x + 3, top), pointAt(f, -x - 3, top));
      for (const side of [-1, 1]) this.quad(this.concrete, pointAt(f, side * x, -DECK), pointAt(f, side * (x + 3), -DECK), pointAt(f, side * (x + 3), TUNNEL_HEIGHT), pointAt(f, side * x, TUNNEL_HEIGHT));
      // The hillside opened over the first 14 m in, down to the road.
      const mid = c.at(s + inward * 6);
      this.holes.push({ e: mid.e, n: mid.n, ue: mid.ux, un: mid.uy, halfLength: 8.5, halfWidth: x + 3, floor: f.z + 0.4 });
    }
  }

  /** A junction paved over its arms, corners rounded, and each arm's give-way, stop or lights. */
  junction(j: Junction): void {
    const rings = [1 / 3, 2 / 3, 1];
    const height = (e: number, n: number) => {
      const h = this.ground?.at(e, n) ?? Number.NEGATIVE_INFINITY;
      return (Number.isFinite(h) && Math.abs(h - j.z) < 2 ? h : j.z) + 0.025;
    };
    const at = (k: number, f: number): P3 => {
      const [e, n] = j.outline[k % j.outline.length]!;
      const pe = j.e + (e - j.e) * f;
      const pn = j.n + (n - j.n) * f;
      return [pe, pn, height(pe, pn)];
    };
    const centre: P3 = [j.e, j.n, height(j.e, j.n)];
    const tarmac = BAND_COLOURS[BandKind.Tarmac];
    const pts = j.outline.map((_, k) => rings.map((f) => at(k, f)));
    for (let k = 0; k < pts.length; k++) {
      const a = pts[k]!;
      const b = pts[(k + 1) % pts.length]!;
      this.quad(this.deck, centre, a[0]!, b[0]!, centre, tarmac, BandKind.Tarmac);
      for (let r = 0; r + 1 < rings.length; r++) this.quad(this.deck, a[r]!, a[r + 1]!, b[r + 1]!, b[r]!, tarmac, BandKind.Tarmac);
      // Its edge down into the ground.
      const ea = a[rings.length - 1]!;
      const eb = b[rings.length - 1]!;
      this.quad(this.sides, [ea[0], ea[1], j.z - SKIRT], [eb[0], eb[1], j.z - SKIRT], eb, ea);
    }
    for (const arm of j.arms) this.arm(j, arm);
  }

  /** What an arm's incoming traffic finds: give-way or stop line, sign and painted symbol, or lights; and lane arrows. */
  private arm(j: Junction, arm: Arm): void {
    const c = new Centre(arm.road);
    const lay = layout(arm.road);
    const incoming = lay.lanes.filter((l) => l.dir === -arm.dir && (l.kind === 'car' || l.kind === 'bike'));
    if (incoming.length === 0) return;
    const x0 = Math.min(...incoming.map((l) => l.at - l.width / 2));
    const x1 = Math.max(...incoming.map((l) => l.at + l.width / 2));
    const line = arm.at + arm.dir * (arm.reach + 0.4);
    const facing = arm.dir;
    const side = arm.dir * (lay.paved + 0.8);
    const across = (s: number, a: number, b: number) => this.strip(this.marks, c, a, b, Math.min(s, s + arm.dir * 0.5), Math.max(s, s + arm.dir * 0.5), 0.014, WHITE, -1, { standOn: null });
    const back = (to: number): 1 | -1 => (-arm.dir) as 1 | -1;
    if (arm.control === 'yield') {
      // Cédez le passage: a dashed line, the triangle painted before it, the sign.
      for (let x = x0; x < x1 - 0.2; x += 1) across(line, x, Math.min(x + 0.5, x1));
      for (const lane of incoming.filter((l) => l.kind === 'car')) this.decal(c, arm.at + arm.dir * (arm.reach + 5), lane.at, 3, 1.6, back(0), Glyph.YieldPaint);
      this.sign(c, arm.at + arm.dir * (arm.reach + 1), side, facing, Glyph.Yield);
      if (j.roundabout && !arm.road.ring) this.sign(c, arm.at + arm.dir * (arm.reach + 45), side, facing, Glyph.Roundabout);
    } else if (arm.control === 'stop') {
      across(line, x0, x1);
      for (const lane of incoming.filter((l) => l.kind === 'car')) this.decal(c, arm.at + arm.dir * (arm.reach + 5), lane.at, 3.5, 1.8, back(0), Glyph.StopPaint);
      this.sign(c, arm.at + arm.dir * (arm.reach + 1), side, facing, Glyph.Stop);
    } else if (arm.control === 'lights') {
      across(line, x0, x1);
      this.light(c, arm.at + arm.dir * (arm.reach + 1), side, facing, arm.phase);
    }
    // Lane arrows, where the junction offers turns: which ways the other arms leave, seen coming in.
    if (arm.road.ring || j.arms.length < 3) return;
    const inE = -arm.ue;
    const inN = -arm.un;
    let left = false;
    let straight = false;
    let right = false;
    for (const other of j.arms) {
      if (other === arm) continue;
      const turn = Math.atan2(inE * other.un - inN * other.ue, inE * other.ue + inN * other.un);
      if (turn > 0.5) left = true;
      else if (turn < -0.5) right = true;
      else straight = true;
    }
    const glyph = left && straight && right ? Glyph.All : left && straight ? Glyph.StraightLeft : straight && right ? Glyph.StraightRight : left && right ? Glyph.LeftRight : left ? Glyph.Left : right ? Glyph.Right : Glyph.Straight;
    for (const lane of incoming.filter((l) => l.kind === 'car')) {
      for (const d of [12, 34]) this.decal(c, arm.at + arm.dir * (arm.reach + d), lane.at, 5, Math.min(lane.width * 0.5, 1.8), back(0), glyph);
    }
  }
}

function geometry(b: Buf): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(b.position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(b.normal, 3));
  if (b.color.length > 0) g.setAttribute('color', new THREE.Float32BufferAttribute(b.color, 3));
  if (b.uv.length > 0) g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
  return g;
}

const LAMP_ON = [srgb(1, 0.12, 0.06), srgb(1, 0.62, 0.05), srgb(0.15, 1, 0.35)];
const LAMP_OFF = [srgb(0.14, 0.03, 0.03), srgb(0.14, 0.1, 0.03), srgb(0.03, 0.12, 0.05)];

type Part = 'deck' | 'marks' | 'sides' | 'metal' | 'concrete' | 'poles' | 'tube' | 'glow' | 'decals' | 'signs' | 'backs';
/** A set of road meshes: one per material, one per lamp; and the stays. */
type Meshes = { group: THREE.Group; parts: { key: string; mesh: THREE.Mesh }[]; cables: THREE.LineSegments };

/** Holes the terrain shader opens at tunnel portals: at most this many. */
export const MAX_HOLES = 24;

export class Roads {
  readonly group = new THREE.Group();
  /** Decks, junctions and barriers, to stand on; what each is, by BandKind. */
  readonly ground = new StandGround();
  /** Tunnel floors, for whoever is inside one (below the hill's surface). */
  readonly tunnels = new StandGround();
  network = new RoadNetwork([]);
  roads: readonly RoadSpec[] = [];
  /** The terrain shader's holes at tunnel portals: per hole, (e, n, ue, un) and (half length, half width, floor, 0). */
  readonly holes = { a: Array.from({ length: MAX_HOLES }, () => new THREE.Vector4()), b: Array.from({ length: MAX_HOLES }, () => new THREE.Vector4()), count: { value: 0 } };
  private readonly built: Meshes;
  private readonly preview: Meshes;
  private readonly lampMaterials: THREE.MeshBasicMaterial[];
  private readonly pedMaterials: THREE.MeshBasicMaterial[];
  private readonly hover: THREE.Line;
  private readonly selected: THREE.Line;

  constructor(
    private readonly half: number,
    shadow: SunShadowUniforms,
    private readonly terrain: (e: number, n: number) => number
  ) {
    this.group.name = 'roads';
    const standard = (params: THREE.MeshStandardMaterialParameters, offset = 0) => {
      const m = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, ...params, ...(offset ? { polygonOffset: true, polygonOffsetFactor: offset, polygonOffsetUnits: offset } : {}) });
      m.onBeforeCompile = (shader) => {
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vRoadWorld;')
          .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvRoadWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
        shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vRoadWorld;');
        receiveShadow(shader, shadow, 'vRoadWorld');
      };
      return m;
    };
    this.lampMaterials = [...LAMP_OFF, ...LAMP_OFF].map((c) => new THREE.MeshBasicMaterial({ color: c.clone() }));
    this.pedMaterials = [0, 1, 2, 3].map(() => new THREE.MeshBasicMaterial({ color: LAMP_OFF[0]!.clone() }));
    const atlas = signAtlas();
    const materials: Record<Part, THREE.Material> = {
      deck: standard({ vertexColors: true, roughness: 0.95 }, -1),
      marks: standard({ vertexColors: true, roughness: 0.7 }, -3),
      sides: standard({ color: srgb(0.42, 0.4, 0.37), roughness: 0.95 }),
      metal: standard({ color: srgb(0.74, 0.75, 0.77), metalness: 0.6, roughness: 0.4 }),
      concrete: standard({ color: srgb(0.66, 0.65, 0.62), roughness: 0.9 }),
      poles: standard({ color: srgb(0.2, 0.21, 0.22), metalness: 0.4, roughness: 0.6 }),
      tube: standard({ color: srgb(0.36, 0.35, 0.33), roughness: 0.9 }),
      glow: new THREE.MeshBasicMaterial({ color: srgb(1, 0.86, 0.62) }),
      decals: standard({ map: atlas, transparent: true, alphaTest: 0.35, depthWrite: false, roughness: 0.7 }, -4),
      signs: standard({ map: atlas, alphaTest: 0.5, side: THREE.FrontSide, roughness: 0.5 }),
      backs: standard({ color: srgb(0.55, 0.56, 0.57), side: THREE.FrontSide, metalness: 0.5, roughness: 0.5 })
    };
    const cableMaterial = new THREE.LineBasicMaterial({ color: srgb(0.85, 0.86, 0.88) });
    const meshes = (): Meshes => {
      const group = new THREE.Group();
      const parts: Meshes['parts'] = [
        ...(Object.keys(materials) as Part[]).map((key) => ({ key: key as string, mesh: new THREE.Mesh(new THREE.BufferGeometry(), materials[key]) })),
        ...this.lampMaterials.map((m, k) => ({ key: `lamp${k}`, mesh: new THREE.Mesh(new THREE.BufferGeometry(), m) })),
        ...this.pedMaterials.map((m, k) => ({ key: `ped${k}`, mesh: new THREE.Mesh(new THREE.BufferGeometry(), m) }))
      ];
      for (const p of parts) {
        p.mesh.frustumCulled = false;
        group.add(p.mesh);
      }
      const cables = new THREE.LineSegments(new THREE.BufferGeometry(), cableMaterial);
      cables.frustumCulled = false;
      group.add(cables);
      return { group, parts, cables };
    };
    this.built = meshes();
    this.preview = meshes();
    const line = (color: number) => {
      const l = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true }));
      l.renderOrder = 20;
      l.frustumCulled = false;
      return l;
    };
    this.hover = line(0xffffff);
    this.selected = line(0xf0a640);
    this.group.add(this.built.group, this.preview.group, this.hover, this.selected);
  }

  private fill(target: Meshes, roads: readonly RoadSpec[], junctions: readonly Junction[], ground: StandGround | null, tunnels: StandGround | null): Builder {
    const b = new Builder(this.half, ground, tunnels, this.terrain, junctions);
    b.setRings(roads);
    for (const r of roads) b.road(r);
    // Junctions after the decks: they lie on them.
    for (const j of junctions) b.junction(j);
    for (const p of target.parts) {
      p.mesh.geometry.dispose();
      const key = p.key;
      p.mesh.geometry = geometry(key.startsWith('lamp') ? b.lamps[Number(key.slice(4))]! : key.startsWith('ped') ? b.peds[Number(key.slice(3))]! : b[key as Part]);
    }
    target.cables.geometry.dispose();
    target.cables.geometry = new THREE.BufferGeometry();
    target.cables.geometry.setAttribute('position', new THREE.Float32BufferAttribute(b.cables, 3));
    return b;
  }

  /** The roads on the map: built again if they changed. */
  set(roads: readonly RoadSpec[]): void {
    if (roads === this.roads) return;
    this.roads = roads;
    this.network = new RoadNetwork(roads);
    this.ground.clear();
    this.tunnels.clear();
    const b = this.fill(this.built, roads, this.network.junctionList, this.ground, this.tunnels);
    const holes = b.holes.slice(0, MAX_HOLES);
    holes.forEach((h, k) => {
      this.holes.a[k]!.set(h.e, h.n, h.ue, h.un);
      this.holes.b[k]!.set(h.halfLength, h.halfWidth, h.floor, 0);
    });
    this.holes.count.value = holes.length;
  }

  /** The road being drawn, as it will be built. */
  showPreview(spec: RoadSpec | null): void {
    this.fill(this.preview, spec ? [spec] : [], [], null, null);
  }

  /** A road's centre line outlined over it: the one pointed at, or the one picked. */
  outline(which: 'hover' | 'selected', spec: RoadSpec | null): void {
    const line = which === 'hover' ? this.hover : this.selected;
    line.geometry.dispose();
    const pts: THREE.Vector3[] = [];
    if (spec) for (let k = 0; k < centreCount(spec); k++) {
      const c = centreAt(spec, k);
      pts.push(new THREE.Vector3(c.e - this.half, c.z + 0.6, this.half - c.n));
    }
    line.geometry = new THREE.BufferGeometry().setFromPoints(pts);
  }

  /** The lamps: lit as the cycle says, at `seconds` (real time). Walkers cross while the cars' light is red. */
  update(seconds: number): void {
    for (const phase of [0, 1] as const) {
      const state = signalState(phase, seconds);
      ['red', 'amber', 'green'].forEach((name, k) => this.lampMaterials[phase * 3 + k]!.color.copy(state === name ? LAMP_ON[k]! : LAMP_OFF[k]!));
      const walk = state === 'red';
      this.pedMaterials[phase * 2]!.color.copy(walk ? LAMP_OFF[0]! : LAMP_ON[0]!);
      this.pedMaterials[phase * 2 + 1]!.color.copy(walk ? LAMP_ON[2]! : LAMP_OFF[2]!);
    }
  }

  show(on: boolean): void {
    this.built.group.visible = on;
  }
}
