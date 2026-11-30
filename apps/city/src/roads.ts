/**
 * The roads built by hand (terrain/road-design.ts), as things standing on the ground: a deck a
 * little above the graded ground with its bands (lanes, bike lanes, shoulders, verges, pavements
 * behind their kerbs), its markings in the French manner (dashed lanes, continuous edges,
 * crossings, stop lines), its barriers (glissières) and its central separation (a double rail or
 * a concrete GBA), and traffic lights whose lamps follow their cycle. All roads go into a handful
 * of meshes, built again when the roads change.
 *
 * The deck, the barriers and the separators are stood on (StandGround), so the car drives on the
 * road and stops against its barriers; the network (road-network.ts) says which lane is where.
 */
import * as THREE from 'three';

import { StandGround } from './stand.ts';
import type { SunShadowUniforms } from './sun-shadow.ts';
import { type Band, BandKind, centreAt, centreCount, DECK, layout, type Layout, lightPhase, type RoadSpec, signalState, STEP } from './terrain/road-design.ts';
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
/** How far the deck's sides go down into the ground below its surface. */
const SKIRT = DECK + 0.6;

interface Buf {
  position: number[];
  normal: number[];
  color: number[];
}
const buf = (): Buf => ({ position: [], normal: [], color: [] });

/** A point along a road: its centre, the way it runs, its left, its bank. */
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
}

/** Area e, n and a height for a lateral offset `x` and a lift over the deck there. */
const pointAt = (f: Frame, x: number, lift: number): [number, number, number] => [f.e - f.uy * x, f.n + f.ux * x, f.z + x * f.tan + lift];

class Builder {
  readonly deck = buf();
  readonly marks = buf();
  readonly sides = buf();
  readonly metal = buf();
  readonly concrete = buf();
  readonly poles = buf();
  /** Lamps by phase and colour: red, amber, green for phase 0, then phase 1. */
  readonly lamps = Array.from({ length: 6 }, buf);

  constructor(
    private readonly half: number,
    private readonly ground: StandGround | null
  ) {}

  /** Two triangles, each with its own flat normal, in area metres and heights. */
  quad(b: Buf, a: [number, number, number], c: [number, number, number], d: [number, number, number], e: [number, number, number], color?: THREE.Color, stand = -1): void {
    const w = [a, c, d, e].map(([pe, pn, h]) => [pe - this.half, h, this.half - pn] as const);
    for (const [p, q, r] of [
      [w[0]!, w[1]!, w[2]!],
      [w[0]!, w[2]!, w[3]!]
    ] as const) {
      const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
      const v = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
      const nx = u[1]! * v[2]! - u[2]! * v[1]!;
      const ny = u[2]! * v[0]! - u[0]! * v[2]!;
      const nz = u[0]! * v[1]! - u[1]! * v[0]!;
      const l = Math.hypot(nx, ny, nz);
      if (l < 1e-12) continue;
      for (const pt of [p, q, r]) {
        b.position.push(pt[0], pt[1], pt[2]);
        b.normal.push(nx / l, ny / l, nz / l);
        if (color) b.color.push(color.r, color.g, color.b);
      }
    }
    if (stand >= 0 && this.ground) {
      this.ground.add([a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2]], stand);
      this.ground.add([a[0], a[1], a[2], d[0], d[1], d[2], e[0], e[1], e[2]], stand);
    }
  }

  /** A flat strip from lateral x0 to x1 (left positive), from s0 to s1 along, `lift` over the deck. */
  strip(b: Buf, c: Centre, x0: number, x1: number, s0: number, s1: number, lift: number, color?: THREE.Color, stand = -1): void {
    const stops = c.stops(Math.max(s0, 0), Math.min(s1, c.length));
    for (let k = 0; k + 1 < stops.length; k++) {
      const f0 = c.at(stops[k]!);
      const f1 = c.at(stops[k + 1]!);
      // Right edge first, so the quad faces up.
      this.quad(b, pointAt(f0, x0, lift), pointAt(f1, x0, lift), pointAt(f1, x1, lift), pointAt(f0, x1, lift), color, stand);
    }
  }

  /** A face standing at lateral x, from `y0` to `y1` over the deck, along s0..s1. */
  face(b: Buf, c: Centre, x: number, y0: number, y1: number, s0: number, s1: number, color?: THREE.Color): void {
    const stops = c.stops(Math.max(s0, 0), Math.min(s1, c.length));
    for (let k = 0; k + 1 < stops.length; k++) {
      const f0 = c.at(stops[k]!);
      const f1 = c.at(stops[k + 1]!);
      this.quad(b, pointAt(f0, x, y0), pointAt(f1, x, y0), pointAt(f1, x, y1), pointAt(f0, x, y1), color);
    }
  }

  /** A profile (lateral x, height y over the deck) drawn along the road. */
  extrude(b: Buf, c: Centre, profile: [number, number][], s0: number, s1: number): void {
    for (let k = 0; k + 1 < profile.length; k++) {
      const [xa, ya] = profile[k]!;
      const [xb, yb] = profile[k + 1]!;
      const stops = c.stops(s0, s1);
      for (let q = 0; q + 1 < stops.length; q++) {
        const f0 = c.at(stops[q]!);
        const f1 = c.at(stops[q + 1]!);
        this.quad(b, pointAt(f0, xa, ya), pointAt(f1, xa, ya), pointAt(f1, xb, yb), pointAt(f0, xb, yb));
      }
    }
  }

  /** A box at distance s along, lateral x: `w` across, `d` along, from y0 to y1 over the deck. */
  box(b: Buf, c: Centre, s: number, x: number, w: number, d: number, y0: number, y1: number): void {
    const f = c.at(s);
    const corner = (dx: number, ds: number, y: number): [number, number, number] => {
      const p = pointAt(f, x + dx, 0);
      return [p[0] + f.ux * ds, p[1] + f.uy * ds, f.z + x * f.tan + y];
    };
    const [hw, hd] = [w / 2, d / 2];
    const ring = [corner(-hw, -hd, 0), corner(hw, -hd, 0), corner(hw, hd, 0), corner(-hw, hd, 0)];
    const top = ring.map(([pe, pn]) => [pe, pn, f.z + x * f.tan + y1] as [number, number, number]);
    const bottom = ring.map(([pe, pn]) => [pe, pn, f.z + x * f.tan + y0] as [number, number, number]);
    for (let k = 0; k < 4; k++) this.quad(b, bottom[k]!, bottom[(k + 1) % 4]!, top[(k + 1) % 4]!, top[k]!);
    this.quad(b, top[0]!, top[3]!, top[2]!, top[1]!);
  }

  road(spec: RoadSpec): void {
    const c = new Centre(spec);
    if (c.frames.length < 2) return;
    const lay = layout(spec);
    const L = c.length;
    // The deck's bands, and the kerbs where a pavement stands higher than its neighbour.
    lay.bands.forEach((band: Band, k: number) => {
      this.strip(this.deck, c, band.from, band.to, 0, L, band.lift, BAND_COLOURS[band.kind], band.kind);
      const left = lay.bands[k + 1];
      if (left && left.lift !== band.lift) this.face(this.sides, c, band.to, Math.min(band.lift, left.lift), Math.max(band.lift, left.lift), 0, L);
    });
    // Its sides down into the ground, and its ends.
    const first = lay.bands[0]!;
    const last = lay.bands[lay.bands.length - 1]!;
    this.face(this.sides, c, -lay.half, -SKIRT, first.lift, 0, L);
    this.face(this.sides, c, lay.half, last.lift, -SKIRT, 0, L);
    for (const s of [0, L]) {
      const f = c.at(s);
      for (const band of lay.bands) {
        const quad = [pointAt(f, band.from, -SKIRT), pointAt(f, band.to, -SKIRT), pointAt(f, band.to, band.lift), pointAt(f, band.from, band.lift)] as const;
        if (s === 0) this.quad(this.sides, quad[0], quad[1], quad[2], quad[3]);
        else this.quad(this.sides, quad[1], quad[0], quad[3], quad[2]);
      }
    }
    this.markings(spec, c, lay);
    // Barriers along the edges: a rail at bumper height on posts every 4 m.
    for (const rail of lay.rails) {
      this.face(this.metal, c, rail.at + rail.face * 0.12, 0.45, 0.75, 0, L);
      this.strip(this.metal, c, rail.at - 0.12, rail.at + 0.12, 0, L, 0.75);
      for (let s = 1; s < L; s += 4) this.box(this.poles, c, s, rail.at, 0.1, 0.1, 0, 0.72);
      this.strip(this.metal, c, rail.at - 0.3, rail.at + 0.3, 0, L, 0.75, undefined, BandKind.Barrier);
    }
    if (lay.separator === 'concrete') {
      // A GBA: the New Jersey profile, 80 cm high.
      const gba: [number, number][] = [[-0.3, 0], [-0.25, 0.25], [-0.12, 0.8], [0.12, 0.8], [0.25, 0.25], [0.3, 0]];
      this.extrude(this.concrete, c, gba, 0, L);
      this.strip(this.concrete, c, -0.3, 0.3, 0, L, 0.8, undefined, BandKind.Barrier);
    } else if (lay.separator === 'metal') {
      for (const x of [-0.2, 0.2]) this.face(this.metal, c, x, 0.45, 0.75, 0, L);
      for (let s = 1; s < L; s += 4) this.box(this.poles, c, s, 0, 0.1, 0.1, 0, 0.72);
      this.strip(this.metal, c, -0.3, 0.3, 0, L, 0.75, undefined, BandKind.Barrier);
    }
    // Traffic lights: a pole on each side, the head facing the traffic that comes to it.
    for (const at of spec.lights) {
      const phase = lightPhase(spec, at);
      for (const dir of [1, -1] as const) {
        if (dir < 0 && lay.lanes.every((l) => l.dir > 0)) continue;
        const x = -dir * (lay.paved + 0.9);
        this.box(this.poles, c, at, x, 0.14, 0.14, 0, 3.9);
        this.box(this.poles, c, at, x, 0.38, 0.3, 3.0, 3.95);
        // The lamps, on the face the traffic sees: red at the top, green at the bottom.
        for (let k = 0; k < 3; k++) this.box(this.lamps[phase * 3 + k]!, c, at - dir * 0.17, x, 0.22, 0.05, 3.7 - k * 0.3, 3.9 - k * 0.3);
      }
    }
  }

  private markings(spec: RoadSpec, c: Centre, lay: Layout): void {
    const white = srgb(0.93, 0.93, 0.9);
    const L = c.length;
    const lift = 0.012;
    for (const line of lay.lines) {
      const x0 = line.at - line.width / 2;
      const x1 = line.at + line.width / 2;
      if (!line.dash) {
        this.strip(this.marks, c, x0, x1, 0, L, lift, white);
        continue;
      }
      const [on, off] = line.dash;
      for (let s = off / 2; s < L; s += on + off) this.strip(this.marks, c, x0, x1, s, Math.min(s + on, L), lift, white);
    }
    // Pedestrian crossings: bars 50 cm wide and 4 m long, along the road, across the carriageway.
    const carriage = (x: number) => Math.abs(x) >= lay.median;
    for (const at of spec.crossings) {
      for (let x = -lay.carriage + 0.3; x + 0.5 <= lay.carriage - 0.1; x += 1.1) {
        if (carriage(x) && carriage(x + 0.5)) this.strip(this.marks, c, x, x + 0.5, at - 2, at + 2, lift, white);
      }
    }
    // Stop lines before each light, across the lanes coming to it.
    for (const at of spec.lights) {
      const oneWay = lay.lanes.every((l) => l.dir > 0);
      this.strip(this.marks, c, -lay.carriage, oneWay ? lay.carriage : -lay.median, at - 3.25, at - 2.75, lift, white);
      if (!oneWay) this.strip(this.marks, c, lay.median, lay.carriage, at + 2.75, at + 3.25, lift, white);
    }
  }
}

function geometry(b: Buf): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(b.position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(b.normal, 3));
  if (b.color.length > 0) g.setAttribute('color', new THREE.Float32BufferAttribute(b.color, 3));
  return g;
}

const LAMP_ON = [srgb(1, 0.12, 0.06), srgb(1, 0.62, 0.05), srgb(0.15, 1, 0.35)];
const LAMP_OFF = [srgb(0.14, 0.03, 0.03), srgb(0.14, 0.1, 0.03), srgb(0.03, 0.12, 0.05)];

type Part = 'deck' | 'marks' | 'sides' | 'metal' | 'concrete' | 'poles';
/** A set of road meshes: one per material, and one per lamp (phase and colour) by its index. */
type Meshes = { group: THREE.Group; parts: { key: Part | number; mesh: THREE.Mesh }[] };

export class Roads {
  readonly group = new THREE.Group();
  /** Decks and barriers, to stand on; what each is, by BandKind. */
  readonly ground = new StandGround();
  network = new RoadNetwork([]);
  roads: readonly RoadSpec[] = [];
  private readonly built: Meshes;
  private readonly preview: Meshes;
  private readonly lampMaterials: THREE.MeshBasicMaterial[];
  private readonly hover: THREE.Line;
  private readonly selected: THREE.Line;

  constructor(
    private readonly half: number,
    shadow: SunShadowUniforms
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
    const materials = {
      deck: standard({ vertexColors: true, roughness: 0.95 }, -1),
      marks: standard({ vertexColors: true, roughness: 0.7 }, -3),
      sides: standard({ color: srgb(0.42, 0.4, 0.37), roughness: 0.95 }),
      metal: standard({ color: srgb(0.74, 0.75, 0.77), metalness: 0.6, roughness: 0.4 }),
      concrete: standard({ color: srgb(0.74, 0.73, 0.7), roughness: 0.9 }),
      poles: standard({ color: srgb(0.2, 0.21, 0.22), metalness: 0.4, roughness: 0.6 })
    };
    const meshes = (): Meshes => {
      const group = new THREE.Group();
      const parts: Meshes['parts'] = [
        ...(Object.keys(materials) as (keyof typeof materials)[]).map((key) => ({ key, mesh: new THREE.Mesh(new THREE.BufferGeometry(), materials[key]) })),
        ...this.lampMaterials.map((m, k) => ({ key: k, mesh: new THREE.Mesh(new THREE.BufferGeometry(), m) }))
      ];
      for (const p of parts) {
        p.mesh.frustumCulled = false;
        group.add(p.mesh);
      }
      return { group, parts };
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

  private fill(target: Meshes, roads: readonly RoadSpec[], ground: StandGround | null): void {
    const b = new Builder(this.half, ground);
    for (const r of roads) b.road(r);
    for (const p of target.parts) {
      p.mesh.geometry.dispose();
      p.mesh.geometry = geometry(typeof p.key === 'number' ? b.lamps[p.key]! : b[p.key]);
    }
  }

  /** The roads on the map: built again if they changed. */
  set(roads: readonly RoadSpec[]): void {
    if (roads === this.roads) return;
    this.roads = roads;
    this.network = new RoadNetwork(roads);
    this.ground.clear();
    this.fill(this.built, roads, this.ground);
  }

  /** The road being drawn, as it will be built. */
  showPreview(spec: RoadSpec | null): void {
    this.fill(this.preview, spec ? [spec] : [], null);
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

  /** The lamps: lit as the cycle says, at `seconds` (real time). */
  update(seconds: number): void {
    for (const phase of [0, 1] as const) {
      const state = signalState(phase, seconds);
      ['red', 'amber', 'green'].forEach((name, k) => this.lampMaterials[phase * 3 + k]!.color.copy(state === name ? LAMP_ON[k]! : LAMP_OFF[k]!));
    }
  }

  show(on: boolean): void {
    this.built.group.visible = on;
  }
}
