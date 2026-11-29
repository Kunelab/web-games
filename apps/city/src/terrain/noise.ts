/**
 * The seeded detail: gradient noise on an integer hash, so the same seed gives the same relief on
 * every machine. glsl.ts carries a line-for-line copy for the GPU; change both together, or the
 * ground the physics walks on drifts away from the ground on screen.
 */

/** PCG hash (Jarzynski & Olano 2020) on unsigned 32-bit integers. */
export function pcg(v: number): number {
  const state = (Math.imul(v, 747796405) + 2891336453) >>> 0;
  const word = Math.imul(((state >>> ((state >>> 28) + 4)) ^ state) >>> 0, 277803737) >>> 0;
  return ((word >>> 22) ^ word) >>> 0;
}

export function hash2(x: number, y: number, seed: number): number {
  return pcg(((x >>> 0) + pcg(((y >>> 0) + seed) >>> 0)) >>> 0);
}

const D = Math.SQRT1_2;
/** Eight gradient directions, picked by the hash's low bits: exact on both CPU and GPU. */
const GX = [1, -1, 0, 0, D, -D, D, -D];
const GY = [0, 0, 1, -1, D, D, -D, -D];

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/** 2D gradient noise, zero on lattice points, roughly within [-0.7, 0.7]. */
export function gradientNoise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const g = (ix: number, iy: number, dx: number, dy: number) => {
    const h = hash2(ix, iy, seed) & 7;
    return GX[h]! * dx + GY[h]! * dy;
  };
  const a = g(xi, yi, fx, fy);
  const b = g(xi + 1, yi, fx - 1, fy);
  const c = g(xi, yi + 1, fx, fy - 1);
  const d = g(xi + 1, yi + 1, fx - 1, fy - 1);
  const ux = fade(fx);
  const uy = fade(fy);
  const ab = a + (b - a) * ux;
  const cd = c + (d - c) * ux;
  return ab + (cd - ab) * uy;
}

export interface NoiseParams {
  seed: number;
  /** Octave wavelengths in metres, coarsest first. */
  wavelengths: number[];
  /** Amplitude ratio between successive octaves. */
  gain: number;
  /** 1 / standard deviation of the raw sum, measured by the build, so `fbm` has unit spread. */
  scale: number;
}

/**
 * Octave k is shifted by a fraction of its own lattice, so the octaves' zero points never line up
 * on the 8 m grid all at once.
 */
export const octaveShift = (k: number) => ({ x: 0.1234 + 0.6180339 * k, y: 0.5678 + 0.7548776 * k });

/** Sum of octaves at area position (e, n) metres, before scaling. */
export function fbmRaw(e: number, n: number, p: NoiseParams): number {
  let sum = 0;
  let amp = 1;
  for (let k = 0; k < p.wavelengths.length; k++) {
    const s = octaveShift(k);
    const w = p.wavelengths[k]!;
    sum += amp * gradientNoise(e / w + s.x, n / w + s.y, (p.seed + k) >>> 0);
    amp *= p.gain;
  }
  return sum;
}

/** Unit-spread noise: multiply by a roughness in metres to get a height offset. */
export function fbm(e: number, n: number, p: NoiseParams): number {
  return fbmRaw(e, n, p) * p.scale;
}
