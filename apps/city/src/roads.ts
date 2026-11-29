/**
 * Roads on the terrain (src/terrain/roads-format.ts has the data).
 *
 * Painted, not modelled: the roads are drawn flat, seen from above, into four textures centred on
 * the camera (a clipmap: 256 m at 25 cm a texel, then 1 km, 4 km and 16 km), and the terrain
 * shader colours the ground from them. So a road lies exactly on the ground at any distance and
 * under any hand edit, with no geometry to fight the terrain's. A level is drawn again only when
 * the camera has moved an eighth of its width.
 *
 * The car asks `RoadNetwork.at` what it stands on.
 */
import * as THREE from 'three';

import { type Road, RoadKind } from './terrain/roads-format.ts';

export interface RoadHit {
  kind: RoadKind;
  /** Half the road's width and how far from its middle the point is, metres. */
  half: number;
  offset: number;
}

const CELL = 32;

/** The roads, for asking what is underfoot, and as flat strips for the mask. */
export class RoadNetwork {
  private readonly cells = new Map<number, number[]>();
  /** Per segment: ae, an, be, bn, half, kind. */
  private readonly segs: Float32Array;

  constructor(readonly roads: Road[]) {
    const segs: number[] = [];
    for (const r of roads) {
      for (let k = 0; k + 1 < r.points.length; k++) {
        const [ae, an] = r.points[k]!;
        const [be, bn] = r.points[k + 1]!;
        const id = segs.length / 6;
        segs.push(ae, an, be, bn, r.width / 2, r.kind);
        const pad = r.width / 2;
        for (let y = Math.floor((Math.min(an, bn) - pad) / CELL); y <= Math.floor((Math.max(an, bn) + pad) / CELL); y++) {
          for (let x = Math.floor((Math.min(ae, be) - pad) / CELL); x <= Math.floor((Math.max(ae, be) + pad) / CELL); x++) {
            const key = y * 65536 + x;
            let list = this.cells.get(key);
            if (!list) this.cells.set(key, (list = []));
            list.push(id);
          }
        }
      }
    }
    this.segs = Float32Array.from(segs);
  }

  /** The road at area (e, n), the best-made one where two overlap; null off the roads. */
  at(e: number, n: number): RoadHit | null {
    let best: RoadHit | null = null;
    for (const id of this.cells.get(Math.floor(n / CELL) * 65536 + Math.floor(e / CELL)) ?? []) {
      const s = this.segs;
      const [ae, an, be, bn, half, kind] = [s[id * 6]!, s[id * 6 + 1]!, s[id * 6 + 2]!, s[id * 6 + 3]!, s[id * 6 + 4]!, s[id * 6 + 5]!];
      const dx = be - ae;
      const dy = bn - an;
      const t = Math.min(Math.max(((e - ae) * dx + (n - an) * dy) / (dx * dx + dy * dy || 1), 0), 1);
      const d = Math.hypot(ae + dx * t - e, an + dy * t - n);
      if (d > half) continue;
      if (!best || kind < best.kind || (kind === best.kind && d < best.offset)) best = { kind, half, offset: d };
    }
    return best;
  }

  /** Each segment as a quad, its ends carried on by half its width so bends close up. */
  strips(): THREE.BufferGeometry {
    const position: number[] = [];
    const road: number[] = [];
    const index: number[] = [];
    for (const r of this.roads) {
      const half = r.width / 2;
      let along = 0;
      for (let k = 0; k + 1 < r.points.length; k++) {
        const [ae, an] = r.points[k]!;
        const [be, bn] = r.points[k + 1]!;
        const len = Math.hypot(be - ae, bn - an);
        if (len < 1e-3) continue;
        const ux = (be - ae) / len;
        const uy = (bn - an) / len;
        const ext = Math.min(half, 3);
        const v = position.length / 3;
        for (const [s, lat] of [
          [-ext, -half],
          [-ext, half],
          [len + ext, half],
          [len + ext, -half]
        ] as const) {
          position.push(ae + ux * s - uy * lat, an + uy * s + ux * lat, 0);
          // Kind, half width, lanes, metres along, metres across.
          road.push(r.kind, half, r.lanes, along + s, lat);
        }
        index.push(v, v + 1, v + 2, v, v + 2, v + 3);
        along += len;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    const attr = new THREE.InterleavedBuffer(new Float32Array(road), 5);
    g.setAttribute('aKind', new THREE.InterleavedBufferAttribute(attr, 3, 0));
    g.setAttribute('aCoord', new THREE.InterleavedBufferAttribute(attr, 2, 3));
    g.setIndex(index);
    return g;
  }
}

/** Metres covered by each clipmap level, finest first, and its texture size. */
const LEVELS = [256, 1024, 4096, 16384];
const SIZE = 1024;

export interface RoadUniforms {
  tRoad0: THREE.IUniform<THREE.Texture>;
  tRoad1: THREE.IUniform<THREE.Texture>;
  tRoad2: THREE.IUniform<THREE.Texture>;
  tRoad3: THREE.IUniform<THREE.Texture>;
  /** Per level: its south-west corner (area metres), its width, and 1 once drawn. */
  uRoadRect: THREE.IUniform<THREE.Vector4[]>;
  uRoadsOn: THREE.IUniform<number>;
}

/** The terrain shader's side: tarmac in r, an unpaved surface in g (its kind in a), markings in b. */
export const roadGLSL = /* glsl */ `
uniform sampler2D tRoad0;
uniform sampler2D tRoad1;
uniform sampler2D tRoad2;
uniform sampler2D tRoad3;
uniform vec4 uRoadRect[4];
uniform float uRoadsOn;

vec4 roadLevel(sampler2D t, vec4 rect, vec2 p, out float w) {
  vec2 uv = (p - rect.xy) / rect.z;
  float edge = max(abs(uv.x - 0.5), abs(uv.y - 0.5));
  // Each level gives way to the next coarser one over its outer edge.
  w = (1.0 - smoothstep(0.40, 0.47, edge)) * rect.w;
  return texture(t, uv);
}

vec4 roadAt(vec2 p) {
  if (uRoadsOn < 0.5) return vec4(0.0);
  float w0, w1, w2, w3;
  vec4 r0 = roadLevel(tRoad0, uRoadRect[0], p, w0);
  vec4 r1 = roadLevel(tRoad1, uRoadRect[1], p, w1);
  vec4 r2 = roadLevel(tRoad2, uRoadRect[2], p, w2);
  vec4 r3 = roadLevel(tRoad3, uRoadRect[3], p, w3);
  vec4 r = r3 * w3;
  r = mix(r, r2, w2);
  r = mix(r, r1, w1);
  return mix(r, r0, w0);
}
`;

/** The clipmap: the roads drawn into four textures centred on the camera. */
export class RoadMask {
  readonly uniforms: RoadUniforms;
  private readonly targets: THREE.WebGLRenderTarget[];
  private readonly centres: { e: number; n: number }[] = LEVELS.map(() => ({ e: Number.NaN, n: Number.NaN }));
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -1, 1);
  private readonly texel = { value: 0.25 };

  constructor(network: RoadNetwork) {
    this.targets = LEVELS.map(
      () => new THREE.WebGLRenderTarget(SIZE, SIZE, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, depthBuffer: false })
    );
    const material = new THREE.ShaderMaterial({
      uniforms: { uTexel: this.texel },
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
      // Where strips overlap (bends, junctions) the strongest wins.
      blending: THREE.CustomBlending,
      blendEquation: THREE.MaxEquation,
      blendEquationAlpha: THREE.MaxEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      vertexShader: /* glsl */ `
        attribute vec3 aKind;   // kind, half width, lanes
        attribute vec2 aCoord;  // metres along, metres across
        varying vec3 vKind;
        varying vec2 vCoord;
        void main() {
          vKind = aKind;
          vCoord = aCoord;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTexel;
        varying vec3 vKind;
        varying vec2 vCoord;
        // A line of width w metres at distance d, at least a texel wide and as bright overall.
        float line(float d, float w) {
          float drawn = max(w, uTexel);
          return (1.0 - smoothstep(drawn * 0.5 - uTexel * 0.5, drawn * 0.5 + uTexel * 0.5, abs(d))) * (w / drawn);
        }
        void main() {
          float kind = vKind.x;
          float halfW = vKind.y;
          float lanes = vKind.z;
          float across = vCoord.y;
          float edge = halfW - abs(across);
          float cover = smoothstep(-0.5 * uTexel, 0.5 * uTexel, edge);
          vec4 o = vec4(0.0);
          if (kind < 0.5) {
            o.r = cover;
            // Markings on roads wide enough for two lanes: a dashed centre line (3 m of 10) where
            // traffic goes both ways, and edge lines on the wider ones.
            if (halfW >= 2.4) {
              float dash = step(fract(vCoord.x / 10.0), 0.3);
              if (lanes != 1.0) o.b = max(o.b, line(across, 0.15) * dash);
              if (halfW >= 3.0) o.b = max(o.b, line(edge - 0.3, 0.15) * cover);
            }
          } else {
            o.g = cover;
            o.a = cover * (kind < 1.5 ? 1.0 : kind < 2.5 ? 0.6 : 0.3);
          }
          gl_FragColor = o;
        }
      `
    });
    const mesh = new THREE.Mesh(network.strips(), material);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    const rect = () => new THREE.Vector4(0, 0, 1, 0);
    this.uniforms = {
      tRoad0: { value: this.targets[0]!.texture },
      tRoad1: { value: this.targets[1]!.texture },
      tRoad2: { value: this.targets[2]!.texture },
      tRoad3: { value: this.targets[3]!.texture },
      uRoadRect: { value: [rect(), rect(), rect(), rect()] },
      uRoadsOn: { value: 1 }
    };
  }

  /** Redraws the levels the camera (area e, n) has moved far enough to need. */
  update(renderer: THREE.WebGLRenderer, e: number, n: number): void {
    const previous = renderer.getRenderTarget();
    const clear = renderer.getClearColor(new THREE.Color());
    const alpha = renderer.getClearAlpha();
    let drew = false;
    LEVELS.forEach((size, k) => {
      const step = size / 8;
      const ce = Math.round(e / step) * step;
      const cn = Math.round(n / step) * step;
      const c = this.centres[k]!;
      if (c.e === ce && c.n === cn) return;
      c.e = ce;
      c.n = cn;
      const cam = this.camera;
      cam.left = ce - size / 2;
      cam.right = ce + size / 2;
      cam.bottom = cn - size / 2;
      cam.top = cn + size / 2;
      cam.updateProjectionMatrix();
      this.texel.value = size / SIZE;
      if (!drew) renderer.setClearColor(0x000000, 0);
      drew = true;
      renderer.setRenderTarget(this.targets[k]!);
      renderer.clear(true, false, false);
      renderer.render(this.scene, cam);
      this.uniforms.uRoadRect.value[k]!.set(ce - size / 2, cn - size / 2, size, 1);
    });
    if (drew) {
      renderer.setRenderTarget(previous);
      renderer.setClearColor(clear, alpha);
    }
  }
}
