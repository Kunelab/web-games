/**
 * Quay and retaining walls, and the concrete decks between walls close together (the build finds
 * them: scripts/terrain/walls.ts): what a heightfield cannot hold, drawn as stone walls from
 * their bottom to the ground on top, and as surfaces to stand on. The ground under them is squared
 * off by the build so its step stays inside the wall.
 *
 * The fixes made by hand since the last build (terrain/wall-edits.ts) are replayed on the walls it
 * wrote, as a preview: erased walls go, drawn walls stand on the ground as it is (the build will
 * square the ground against them and deck them).
 */
import * as THREE from 'three';

import { StandGround } from './stand.ts';
import { sunShadowGLSL, type SunShadowUniforms } from './sun-shadow.ts';
import type { Look } from './terrain/materials.ts';
// Below the highest astronomical tide a quay face is wet and weedy.
import { HAT } from './terrain/site.ts';
import { applyWallEdits, type DrawWall, drawnPoints, type WallEdit } from './terrain/wall-edits.ts';
import type { WallPoint, WallRun, WallsData } from './terrain/walls-format.ts';

/** Lets a standard material darken where the sun's shadow map says something stands between. */
export function receiveShadow(shader: THREE.WebGLProgramParametersWithUniforms, shadow: SunShadowUniforms, world: string): void {
  Object.assign(shader.uniforms, shadow);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${sunShadowGLSL}`)
    .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\nreflectedLight.directDiffuse *= sunShadow(${world});\nreflectedLight.directSpecular *= sunShadow(${world});`);
}

function stoneMaterial(look: Look, shadow: SunShadowUniforms, preview = false): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    color: preview ? new THREE.Color().setRGB(0.95, 0.62, 0.2, THREE.SRGBColorSpace) : new THREE.Color().setRGB(0.5, 0.47, 0.42, THREE.SRGBColorSpace),
    roughness: 0.92,
    side: THREE.DoubleSide,
    transparent: preview,
    opacity: preview ? 0.75 : 1
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uRelief = look.uRelief;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWallWorld;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWallWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWallWorld;\nuniform float uRelief;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float wy = vWallWorld.y / uRelief;
        // Stone courses 0.6 m high, a darker joint between them.
        float course = fract(wy / 0.6);
        diffuseColor.rgb *= 0.9 + 0.1 * smoothstep(0.0, 0.06, course) * smoothstep(1.0, 0.94, course);
        // Wet, weedy and dark below the highest tide.
        float wet = 1.0 - smoothstep(${HAT - 0.4}, ${HAT}, wy);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.17, 0.19, 0.13), wet * 0.6);`
      );
    receiveShadow(shader, shadow, 'vWallWorld');
  };
  return material;
}

function concreteMaterial(shadow: SunShadowUniforms): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color().setRGB(0.46, 0.45, 0.42, THREE.SRGBColorSpace),
    roughness: 0.95,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2
  });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vDeckWorld;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvDeckWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vDeckWorld;\n#define vDeckXZ vDeckWorld.xz').replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      // Slabs 4 m square, a dark joint between them.
      vec2 slab = abs(fract(vDeckXZ / 4.0) - 0.5);
      diffuseColor.rgb *= 0.93 + 0.07 * smoothstep(0.47, 0.485, 0.5 - max(slab.x, slab.y) + 0.47);`
    );
    receiveShadow(shader, shadow, 'vDeckWorld');
  };
  return material;
}

/** The walls and decks as geometry (three.js world: x = e - half, z = half - n), and what they hold up into `ground`. */
function wallGeometry(data: WallsData, half: number, ground: StandGround): { walls: THREE.BufferGeometry; decks: THREE.BufferGeometry } {
  const position: number[] = [];
  const normal: number[] = [];
  const world = (e: number, n: number, y: number) => [e - half, y, half - n];
  const quad = (a: number[], b: number[], c: number[], d: number[], out = { position, normal }) => {
    // Two triangles, each with a flat normal from its own winding (a quad twisted at a sharp
    // corner then still shades right from either side).
    for (const [p, q, r] of [
      [a, b, c],
      [a, c, d]
    ] as const) {
      const u = [q[0]! - p[0]!, q[1]! - p[1]!, q[2]! - p[2]!];
      const v = [r[0]! - p[0]!, r[1]! - p[1]!, r[2]! - p[2]!];
      const n = new THREE.Vector3(u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!);
      if (n.lengthSq() < 1e-12) continue;
      n.normalize();
      for (const pt of [p, q, r]) {
        out.position.push(pt[0]!, pt[1]!, pt[2]!);
        out.normal.push(n.x, n.y, n.z);
      }
    }
  };
  for (const run of data.runs) {
    const pts = run.points;
    // Left of the way along a segment, unit, area metres.
    const leftOf = (a: WallPoint, b: WallPoint) => {
      const len = Math.hypot(b.e - a.e, b.n - a.n) || 1;
      return [-(b.n - a.n) / len, (b.e - a.e) / len] as const;
    };
    const corners = pts.map(({ e, n, top, bottom, high }, k) => {
      // Mitred: along the bisector of the two segments' normals, longer as the wall turns (up to
      // twice), so a corner's outside is not cut short.
      const n1 = leftOf(pts[Math.max(k - 1, 0)]!, pts[Math.max(k, 1)]!);
      const n2 = leftOf(pts[Math.min(k, pts.length - 2)]!, pts[Math.min(k + 1, pts.length - 1)]!);
      const mx = n1[0] + n2[0];
      const my = n1[1] + n2[1];
      const ml = Math.hypot(mx, my) || 1;
      const stretch = 1 / Math.max((mx / ml) * n1[0] + (my / ml) * n1[1], 0.5);
      const px = (mx / ml) * stretch;
      const py = (my / ml) * stretch;
      // The coping runs on over the high side.
      const left = high > 0 ? data.half + data.cap : data.half;
      const right = high > 0 ? data.half : data.half + data.cap;
      const l = [e + px * left, n + py * left];
      const r = [e - px * right, n - py * right];
      return {
        l,
        r,
        top,
        lt: world(l[0]!, l[1]!, top),
        rt: world(r[0]!, r[1]!, top),
        lb: world(l[0]!, l[1]!, bottom),
        rb: world(r[0]!, r[1]!, bottom)
      };
    });
    for (let k = 0; k + 1 < corners.length; k++) {
      const a = corners[k]!;
      const b = corners[k + 1]!;
      quad(a.lt, b.lt, b.rt, a.rt); // coping on top
      quad(a.lb, b.lb, b.lt, a.lt); // one face
      quad(a.rt, b.rt, b.rb, a.rb); // the other
      ground.add([a.l[0]!, a.l[1]!, a.top, b.l[0]!, b.l[1]!, b.top, b.r[0]!, b.r[1]!, b.top]);
      ground.add([a.l[0]!, a.l[1]!, a.top, b.r[0]!, b.r[1]!, b.top, a.r[0]!, a.r[1]!, a.top]);
    }
    const first = corners[0]!;
    const last = corners[corners.length - 1]!;
    quad(first.lt, first.rt, first.rb, first.lb);
    quad(last.rt, last.lt, last.lb, last.rb);
  }

  // Where a run ends against another wall, a round joint fills the wedge their copings leave.
  const segments = new Map<number, [WallPoint, WallPoint][]>();
  for (const run of data.runs) {
    for (let k = 0; k + 1 < run.points.length; k++) {
      const a = run.points[k]!;
      const b = run.points[k + 1]!;
      const key = Math.floor((a.n + b.n) / 2 / 16) * 65536 + Math.floor((a.e + b.e) / 2 / 16);
      let list = segments.get(key);
      if (!list) segments.set(key, (list = []));
      list.push([a, b]);
    }
  }
  const reach = data.half + data.cap;
  const joint = (end: WallPoint, r: number) => {
    const ring = Array.from({ length: 17 }, (_, i) => {
      const angle = (i / 16) * Math.PI * 2;
      return [end.e + Math.cos(angle) * r, end.n + Math.sin(angle) * r] as const;
    });
    for (let i = 0; i < 16; i++) {
      const [ae, an] = ring[i]!;
      const [be, bn] = ring[i + 1]!;
      // A quad with its last corner on the first: one triangle (the degenerate one is skipped).
      quad(world(end.e, end.n, end.top), world(ae, an, end.top), world(be, bn, end.top), world(end.e, end.n, end.top));
      quad(world(ae, an, end.top), world(ae, an, end.bottom), world(be, bn, end.bottom), world(be, bn, end.top));
      ground.add([end.e, end.n, end.top, ae, an, end.top, be, bn, end.top]);
    }
  };
  for (const run of data.runs) {
    // Sharp corners: a round joint covers whatever notch the copings leave on the outside.
    for (let k = 1; k + 1 < run.points.length; k++) {
      const a = run.points[k - 1]!;
      const p = run.points[k]!;
      const b = run.points[k + 1]!;
      const turn = Math.acos(Math.min(1, Math.max(-1, ((p.e - a.e) * (b.e - p.e) + (p.n - a.n) * (b.n - p.n)) / ((Math.hypot(p.e - a.e, p.n - a.n) || 1) * (Math.hypot(b.e - p.e, b.n - p.n) || 1)))));
      if (turn > (40 * Math.PI) / 180) joint(p, reach);
    }
    for (const [end, next] of [
      [run.points[0]!, run.points[1]!],
      [run.points[run.points.length - 1]!, run.points[run.points.length - 2]!]
    ] as const) {
      let nearest = Number.POSITIVE_INFINITY;
      for (let y = -1; y <= 1; y++) {
        for (let x = -1; x <= 1; x++) {
          for (const [a, b] of segments.get((Math.floor(end.n / 16) + y) * 65536 + Math.floor(end.e / 16) + x) ?? []) {
            if (a === end || b === end || a === next || b === next) continue;
            const dx = b.e - a.e;
            const dy = b.n - a.n;
            const t = Math.min(Math.max(((end.e - a.e) * dx + (end.n - a.n) * dy) / (dx * dx + dy * dy || 1), 0), 1);
            nearest = Math.min(nearest, Math.hypot(a.e + dx * t - end.e, a.n + dy * t - end.n));
          }
        }
      }
      if (nearest > reach + 1) continue;
      joint(end, Math.max(reach, nearest + data.half));
    }
  }
  const deck = { position: [] as number[], normal: [] as number[] };
  for (const d of data.decks) {
    const [a, b, c, e] = d.map(([de, dn, h]) => world(de, dn, h));
    quad(a!, b!, c!, e!, deck);
    // A skirt round it, so a step to the next deck or a coping never shows a gap.
    const corners = [a!, b!, c!, e!];
    for (let k = 0; k < 4; k++) {
      const top0 = corners[k]!;
      const top1 = corners[(k + 1) % 4]!;
      quad(top0, top1, [top1[0]!, top1[1]! - 0.6, top1[2]!], [top0[0]!, top0[1]! - 0.6, top0[2]!], deck);
    }
    const [p, q, r, s] = d;
    ground.add([p![0], p![1], p![2], q![0], q![1], q![2], r![0], r![1], r![2]]);
    ground.add([p![0], p![1], p![2], r![0], r![1], r![2], s![0], s![1], s![2]]);
  }

  const geometry = (g: { position: number[]; normal: number[] }) => {
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.Float32BufferAttribute(g.position, 3));
    out.setAttribute('normal', new THREE.Float32BufferAttribute(g.normal, 3));
    return out;
  };
  return { walls: geometry({ position, normal }), decks: geometry(deck) };
}

const medianOf = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

/**
 * A drawn wall as the build will make it, on the ground as it is: its top from the ground 4–8 m
 * back on its high side (scripts/terrain/walls.ts, levelTops), its faces down to a metre below the
 * lowest ground within 6 m of its low face (wallBottoms).
 */
export function drawnRun(edit: DrawWall, ground: (e: number, n: number) => number, wallHalf: number): WallRun {
  const pts = drawnPoints(edit, ground);
  const tops = pts.map((p) => {
    const level = medianOf([4, 5, 6, 7, 8].map((d) => ground(p.e + p.hx * d, p.n + p.hy * d)));
    return level >= p.top - 1 ? level : p.top;
  });
  return {
    kind: 'quay',
    points: pts.map((p, k): WallPoint => {
      let low = p.foot;
      for (let d = wallHalf; d <= wallHalf + 6; d += 0.5) low = Math.min(low, ground(p.e - p.hx * d, p.n - p.hy * d));
      return { e: p.e, n: p.n, top: medianOf(tops.slice(Math.max(0, k - 2), k + 3)), bottom: low - 1, high: edit.high };
    })
  };
}

/** The quays and decks on the map, with the fixes since the last build replayed on them. */
export class Walls {
  readonly group = new THREE.Group();
  /** Wall tops and decks, to stand on. */
  readonly ground = new StandGround();
  /** The walls as shown: the build's, with the fixes replayed. */
  data: WallsData;
  private edits: readonly WallEdit[] = [];
  private readonly walls: THREE.Mesh;
  private readonly decks: THREE.Mesh;
  private readonly hover: THREE.Line;
  private readonly selected: THREE.Line;
  private readonly preview: THREE.Mesh;
  private readonly previewLine: THREE.Line;

  constructor(
    private readonly built: WallsData,
    private readonly half: number,
    look: Look,
    shadow: SunShadowUniforms
  ) {
    this.group.name = 'walls';
    this.data = built;
    this.walls = new THREE.Mesh(new THREE.BufferGeometry(), stoneMaterial(look, shadow));
    this.decks = new THREE.Mesh(new THREE.BufferGeometry(), concreteMaterial(shadow));
    const line = (color: number) => {
      const l = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true }));
      l.renderOrder = 20;
      l.frustumCulled = false;
      return l;
    };
    this.hover = line(0xffffff);
    this.selected = line(0xf0a640);
    this.preview = new THREE.Mesh(new THREE.BufferGeometry(), stoneMaterial(look, shadow, true));
    this.previewLine = line(0xf0a640);
    for (const m of [this.walls, this.decks, this.preview]) m.frustumCulled = false;
    this.group.add(this.walls, this.decks, this.hover, this.selected, this.preview, this.previewLine);
    this.rebuild();
  }

  /** Replays these fixes on the build's walls, if they changed. `ground` is the terrain, true scale. */
  setEdits(edits: readonly WallEdit[], ground: (e: number, n: number) => number): void {
    if (edits === this.edits) return;
    this.edits = edits;
    const erased: number[] = [];
    for (const w of edits) if (w.op === 'erase') erased.push(...w.dabs);
    const runs = applyWallEdits<WallPoint, WallRun>(this.built.runs, edits, (run, points) => ({ kind: run.kind, points }), (edit) => drawnRun(edit, ground, this.built.half));
    // A deck goes with the walls it spans: any corner in an erase (the build decks the walls it keeps afresh).
    const near = (e: number, n: number) => {
      for (let k = 0; k + 2 < erased.length; k += 3) if (Math.hypot(e - erased[k]!, n - erased[k + 1]!) < erased[k + 2]! + this.built.half) return true;
      return false;
    };
    const decks = erased.length === 0 ? this.built.decks : this.built.decks.filter((d) => !d.some(([e, n]) => near(e, n)));
    this.data = { ...this.built, runs, decks };
    this.rebuild();
  }

  private rebuild(): void {
    this.ground.clear();
    const g = wallGeometry(this.data, this.half, this.ground);
    this.walls.geometry.dispose();
    this.decks.geometry.dispose();
    this.walls.geometry = g.walls;
    this.decks.geometry = g.decks;
  }

  /** The run nearest area (e, n) within `reach` metres of one of its points. */
  nearest(e: number, n: number, reach: number): { run: WallRun; index: number; distance: number } | null {
    let best: { run: WallRun; index: number; distance: number } | null = null;
    for (const run of this.data.runs) {
      for (let index = 0; index < run.points.length; index++) {
        const p = run.points[index]!;
        const distance = Math.hypot(p.e - e, p.n - n);
        if (distance < reach && (!best || distance < best.distance)) best = { run, index, distance };
      }
    }
    return best;
  }

  /** A run outlined just over its coping: the one pointed at, or the one picked. */
  outline(which: 'hover' | 'selected', run: WallRun | null): void {
    const line = which === 'hover' ? this.hover : this.selected;
    line.geometry.dispose();
    line.geometry = new THREE.BufferGeometry().setFromPoints((run?.points ?? []).map((p) => new THREE.Vector3(p.e - this.half, p.top + 0.4, this.half - p.n)));
  }

  /** The wall being drawn, as it will stand, and the line through its corners. */
  showPreview(run: WallRun | null, corners: { e: number; n: number; h: number }[]): void {
    this.preview.geometry.dispose();
    this.preview.geometry = run && run.points.length >= 2 ? wallGeometry({ ...this.built, runs: [run], decks: [] }, this.half, new StandGround()).walls : new THREE.BufferGeometry();
    this.previewLine.geometry.dispose();
    this.previewLine.geometry = new THREE.BufferGeometry().setFromPoints(corners.map((c) => new THREE.Vector3(c.e - this.half, c.h + 0.3, this.half - c.n)));
  }

  /** Shows or hides the quays and decks (the tool's outlines and preview stay). */
  show(on: boolean): void {
    this.walls.visible = on;
    this.decks.visible = on;
  }
}
