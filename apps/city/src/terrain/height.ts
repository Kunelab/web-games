/**
 * The CPU side of the height function: what physics, the camera and the build read. glsl.ts is its
 * GPU twin; the two must stay identical step for step.
 */
import type { TerrainEdits } from './edits.ts';
import { NO_BODY, type TerrainData, roughMetres } from './format.ts';
import { fbm } from './noise.ts';

export interface HeightLayers {
  noise: boolean;
  patches: boolean;
  /** The hand edits (edits.ts), when the sampler has them; on unless set false. */
  edits?: boolean;
}

const ALL: HeightLayers = { noise: true, patches: true, edits: true };

/** Cubic B-spline weights for fraction t, as [w0, w1, w2, w3]. */
export function bsplineWeights(t: number, out: Float64Array): void {
  const t2 = t * t;
  const t3 = t2 * t;
  const s = 1 - t;
  out[0] = (s * s * s) / 6;
  out[1] = (3 * t3 - 6 * t2 + 4) / 6;
  out[2] = (-3 * t3 + 3 * t2 + 3 * t + 1) / 6;
  out[3] = t3 / 6;
}

export class TerrainSampler {
  readonly size: number;
  private readonly roughM: Float32Array;
  private readonly wx = new Float64Array(4);
  private readonly wy = new Float64Array(4);
  /** Hand edits on top of the pack, once loaded. */
  edits: TerrainEdits | null = null;

  constructor(readonly data: TerrainData) {
    this.size = data.header.size;
    const max = data.header.rough.max;
    this.roughM = new Float32Array(data.rough.length);
    for (let k = 0; k < data.rough.length; k++) this.roughM[k] = roughMetres(data.rough[k]!, max);
  }

  /** Keeps a point on the data: the last 1 m sample is at size - 1. */
  clamp(v: number): number {
    return Math.min(Math.max(v, 0), this.size - 1);
  }

  /** The 8 m relief, read back as a smooth cubic B-spline. */
  base(e: number, n: number): number {
    const { first, cell, count } = this.data.header.base;
    const u = (e - first) / cell;
    const v = (n - first) / cell;
    const iu = Math.floor(u);
    const iv = Math.floor(v);
    bsplineWeights(u - iu, this.wx);
    bsplineWeights(v - iv, this.wy);
    const c = this.data.base;
    let sum = 0;
    for (let b = 0; b < 4; b++) {
      const row = Math.min(Math.max(iv - 1 + b, 0), count - 1) * count;
      let line = 0;
      for (let a = 0; a < 4; a++) {
        line += this.wx[a]! * c[row + Math.min(Math.max(iu - 1 + a, 0), count - 1)]!;
      }
      sum += this.wy[b]! * line;
    }
    return sum;
  }

  /** Roughness in metres, bilinear between base cells. */
  roughness(e: number, n: number): number {
    const { first, cell, count } = this.data.header.base;
    const u = Math.min(Math.max((e - first) / cell, 0), count - 1);
    const v = Math.min(Math.max((n - first) / cell, 0), count - 1);
    const i = Math.min(Math.floor(u), count - 2);
    const j = Math.min(Math.floor(v), count - 2);
    const fu = u - i;
    const fv = v - j;
    const r = this.roughM;
    const a = r[j * count + i]! + (r[j * count + i + 1]! - r[j * count + i]!) * fu;
    const b = r[(j + 1) * count + i]! + (r[(j + 1) * count + i + 1]! - r[(j + 1) * count + i]!) * fu;
    return a + (b - a) * fv;
  }

  noise(e: number, n: number): number {
    const r = this.roughness(e, n);
    return r === 0 ? 0 : r * fbm(e, n, this.data.header.noise);
  }

  /** The stored difference to the real ground, 0 outside patched blocks. */
  patch(e: number, n: number): number {
    const { size, count, samples } = this.data.header.block;
    const bx = Math.min(Math.floor(e / size), count - 1);
    const by = Math.min(Math.floor(n / size), count - 1);
    const id = this.data.blocks[by * count + bx]!;
    if (id === 0) return 0;
    const p = id - 1;
    const spacing = size / (samples - 1);
    const lx = (e - bx * size) / spacing;
    const ly = (n - by * size) / spacing;
    const i = Math.min(Math.floor(lx), samples - 2);
    const j = Math.min(Math.floor(ly), samples - 2);
    const fx = lx - i;
    const fy = ly - j;
    const at = p * samples * samples;
    const q = this.data.patches;
    const a = q[at + j * samples + i]! + (q[at + j * samples + i + 1]! - q[at + j * samples + i]!) * fx;
    const b = q[at + (j + 1) * samples + i]! + (q[at + (j + 1) * samples + i + 1]! - q[at + (j + 1) * samples + i]!) * fx;
    return (a + (b - a) * fy) * this.data.scales[p]!;
  }

  height(e: number, n: number, layers: HeightLayers = ALL): number {
    const x = this.clamp(e);
    const y = this.clamp(n);
    let h = this.base(x, y);
    let keep = 1;
    if (this.edits && layers.edits !== false) {
      const edit = this.edits.sample(x, y);
      h += edit.delta;
      keep = edit.keep;
    }
    if (layers.noise) h += this.noise(x, y) * keep;
    if (layers.patches) h += this.patch(x, y);
    return h;
  }

  groundClass(e: number, n: number): number {
    return this.data.cls[this.cellIndex(e, n)]!;
  }

  /** The surface painted here by hand (surface.ts), 0 where none. */
  surface(e: number, n: number, layers: HeightLayers = ALL): number {
    return this.edits && layers.edits !== false ? this.edits.surfaceAt(e, n) : 0;
  }

  /** The sea level that reaches this cell's low ground (format.ts); NO_SPILL where any does. */
  spill(e: number, n: number): number {
    return this.data.spill[this.cellIndex(e, n)]!;
  }

  /** The level of the still water in this cell (a basin, a pond), or NO_BODY. */
  bodyLevel(e: number, n: number): number {
    return this.data.body[this.cellIndex(e, n)]!;
  }

  /**
   * The water surface over this cell with the sea at `sea`: the still water's own level, or the
   * sea where it gets in; NO_BODY where neither.
   */
  waterLevel(e: number, n: number, sea: number): number {
    const body = this.bodyLevel(e, n);
    if (body > NO_BODY) return body;
    return sea > this.spill(e, n) ? sea : NO_BODY;
  }

  /** Whether water covers this point with the sea at `sea`. */
  flooded(e: number, n: number, sea: number, layers: HeightLayers = ALL): boolean {
    return this.waterLevel(e, n, sea) > this.height(e, n, layers);
  }

  private cellIndex(e: number, n: number): number {
    const { first, cell, count } = this.data.header.base;
    const i = Math.min(Math.max(Math.round((this.clamp(e) - first) / cell), 0), count - 1);
    const j = Math.min(Math.max(Math.round((this.clamp(n) - first) / cell), 0), count - 1);
    return j * count + i;
  }
}
