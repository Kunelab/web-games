/**
 * Clouds as volumes: three layers (low, mid, high) whose kind, height, thickness and shape come
 * from the hour's weather (cloud-types.ts).
 *
 * Where the cells are comes from a 2D field (two reads of a tileable noise texture, at two scales
 * and angles so it never visibly repeats), cut at the level that covers as much sky as the data
 * says. How far above the cut a point is (its "core") sets the cloud's height there; a tileable
 * 3D billow texture erodes the edges. The CPU reads the same texture bytes (cloudCore below), so
 * the models' shadows match what the GPU draws.
 */
import type { CloudLayerShape, CloudSky } from './cloud-types.ts';

/** Per layer (low, mid, high): how much faster than the 100 m wind it drifts, and how far the wind veers up there, degrees. */
export const CLOUD_DRIFT = [
  { drift: 1.4, veer: 10 },
  { drift: 2.2, veer: 20 },
  { drift: 3.5, veer: 35 }
] as const;

export const WEATHER_SIZE = 512;
export const DETAIL_SIZE = 64;
/** Cells per texture tile at the coarsest octave: a layer's `scale` is one cell. */
const CELLS_PER_TILE = 16;

let seed = 0;
const random = () => ((seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0) / 2 ** 32);

/** A tileable 2D fractal noise, 0–255: periodic gradient noise, five octaves. */
export function weatherTexture(): Uint8Array {
  seed = 20_261_129;
  const n = WEATHER_SIZE;
  const out = new Float32Array(n * n);
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  let amp = 1;
  for (let octave = 0, period = CELLS_PER_TILE; octave < 5; octave++, period *= 2, amp *= 0.5) {
    const gx = new Float32Array(period * period);
    const gy = new Float32Array(period * period);
    for (let k = 0; k < period * period; k++) {
      const a = random() * Math.PI * 2;
      gx[k] = Math.cos(a);
      gy[k] = Math.sin(a);
    }
    const g = (i: number, j: number, dx: number, dy: number) => {
      const k = (((j % period) + period) % period) * period + (((i % period) + period) % period);
      return gx[k]! * dx + gy[k]! * dy;
    };
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const u = ((x + 0.5) / n) * period;
        const v = ((y + 0.5) / n) * period;
        const i = Math.floor(u);
        const j = Math.floor(v);
        const fx = u - i;
        const fy = v - j;
        const a = g(i, j, fx, fy);
        const b = g(i + 1, j, fx - 1, fy);
        const c = g(i, j + 1, fx, fy - 1);
        const d = g(i + 1, j + 1, fx - 1, fy - 1);
        const sx = fade(fx);
        const ab = a + (b - a) * sx;
        const cd = c + (d - c) * sx;
        out[y * n + x]! += amp * (ab + (cd - ab) * fade(fy));
      }
    }
  }
  return normalise(out);
}

/** A tileable 3D billow texture, 0–255: inverted Worley distance, three octaves. */
export function detailTexture(): Uint8Array {
  seed = 7_041_973;
  const n = DETAIL_SIZE;
  const out = new Float32Array(n * n * n);
  let amp = 0.625;
  for (const cells of [4, 8, 16]) {
    const points = new Float32Array(cells ** 3 * 3);
    for (let k = 0; k < points.length; k++) points[k] = random();
    const size = n / cells;
    for (let z = 0; z < n; z++) {
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
          const px = (x + 0.5) / size;
          const py = (y + 0.5) / size;
          const pz = (z + 0.5) / size;
          const cx = Math.floor(px);
          const cy = Math.floor(py);
          const cz = Math.floor(pz);
          let best = 9;
          for (let c = -1; c <= 1; c++) {
            for (let b = -1; b <= 1; b++) {
              for (let a = -1; a <= 1; a++) {
                const ix = (((cx + a) % cells) + cells) % cells;
                const iy = (((cy + b) % cells) + cells) % cells;
                const iz = (((cz + c) % cells) + cells) % cells;
                const k = ((iz * cells + iy) * cells + ix) * 3;
                const dx = cx + a + points[k]! - px;
                const dy = cy + b + points[k + 1]! - py;
                const dz = cz + c + points[k + 2]! - pz;
                best = Math.min(best, dx * dx + dy * dy + dz * dz);
              }
            }
          }
          out[(z * n + y) * n + x]! += amp * (1 - Math.min(Math.sqrt(best), 1));
        }
      }
    }
    amp /= 2.5;
  }
  return normalise(out);
}

function normalise(v: Float32Array): Uint8Array {
  let lo = Infinity;
  let hi = -Infinity;
  for (const x of v) {
    lo = Math.min(lo, x);
    hi = Math.max(hi, x);
  }
  return Uint8Array.from(v, (x) => Math.round(((x - lo) / (hi - lo)) * 255));
}

/** Hours either side of now in the cover series: upwind, the air that will arrive; downwind, the air that has passed. */
export const COVER_HOURS = 6;
const SERIES = 2 * COVER_HOURS + 1;
/** Cut levels for covers 1 − k/64, from the field's quantiles. */
const CUT_STEPS = 64;

/**
 * Where the wind has carried a layer's air, as offsets of each texture read, in that read's own
 * units and wrapped to one tile. Each frame adds the frame's travel divided by the scale of the
 * moment: the clouds keep the wind's speed while their scale eases from one hour's kind to the
 * next. (Offsetting world metres instead and dividing by the scale made a change of scale slide
 * the field by the whole distance travelled since the month began: kilometres a second.)
 */
export interface CloudMotion {
  /** The weather field's two reads (cloudRaw), texture units. */
  a: { x: number; z: number };
  b: { x: number; z: number };
  /** The big billows, in their texture's units at their scale (billowScale). */
  big: { x: number; z: number };
  /** World metres, modulo the warp's 1700 m and the small billows' 230 m tiles. */
  warp: { x: number; z: number };
  small: { x: number; z: number };
}

export const newMotion = (): CloudMotion => ({ a: { x: 0, z: 0 }, b: { x: 0, z: 0 }, big: { x: 0, z: 0 }, warp: { x: 0, z: 0 }, small: { x: 0, z: 0 } });

/** The big billows' size, metres: from the layer's scale and thickness (the GPU's cloudVolume). */
export const billowScale = (scale: number, thickness: number) => Math.max(Math.min(scale * 0.5, thickness * 0.4), 450);

const wrap = (v: number, period: number) => v - Math.floor(v / period) * period;

/** Moves a layer's air by (dx, dz) world metres, at the layer's current scale and thickness. */
export function advanceMotion(m: CloudMotion, layer: number, dx: number, dz: number, scale: number, thickness: number): void {
  const px = layer === 2 ? dx * 0.35 : dx;
  const s = scale * CELLS_PER_TILE;
  m.a.x = wrap(m.a.x + px / s, 1);
  m.a.z = wrap(m.a.z + dz / s, 1);
  m.b.x = wrap(m.b.x + (0.8 * px + 0.6 * dz) / (s * 0.37), 1);
  m.b.z = wrap(m.b.z + (-0.6 * px + 0.8 * dz) / (s * 0.37), 1);
  const big = billowScale(scale, thickness);
  m.big.x = wrap(m.big.x + dx / big, 1);
  m.big.z = wrap(m.big.z + dz / big, 1);
  m.warp.x = wrap(m.warp.x + dx, 1700);
  m.warp.z = wrap(m.warp.z + dz, 1700);
  m.small.x = wrap(m.small.x + dx, 230);
  m.small.z = wrap(m.small.z + dz, 230);
}

export interface CloudState {
  /** Per layer: where the wind has carried its air (advanceMotion). */
  motion: CloudMotion[];
  /** Per layer: its kind and shape. */
  shapes: CloudLayerShape[];
  /** Cover per layer (low, mid, high) at each hour from COVER_HOURS before now to as many after. */
  series: Float32Array;
  /** Per layer: the direction the air moves (world x, z) and hours per metre at its speed. */
  advect: { x: number; z: number; rate: number }[];
  /** The field's cut level for covers 1 − k/64. */
  cuts: Float32Array;
}

/**
 * The cover of a layer above a point. The air there now is the air that was, or will be, over
 * the middle of the area hours away: upwind, the coming hours; downwind, the past ones. So a
 * change in the weather crosses the area with the wind instead of appearing everywhere at once.
 */
export function coverAt(state: CloudState, layer: number, x: number, z: number): number {
  const a = state.advect[layer]!;
  const hours = -(x * a.x + z * a.z) * a.rate;
  const f = Math.min(Math.max(hours + COVER_HOURS, 0), SERIES - 1);
  const i = Math.min(Math.floor(f), SERIES - 2);
  const t = f - i;
  return state.series[i * 3 + layer]! + (state.series[(i + 1) * 3 + layer]! - state.series[i * 3 + layer]!) * t;
}

/** The cut level that leaves `cover` of the sky under cloud, from the table (as the GPU reads it). */
export function cutLevel(cuts: Float32Array, cover: number): number {
  if (cover <= 0.005) return 10;
  if (cover >= 0.995) return -10;
  const f = (1 - cover) * CUT_STEPS;
  const i = Math.min(Math.floor(f), CUT_STEPS - 1);
  return cuts[i]! + (cuts[i + 1]! - cuts[i]!) * (f - i);
}

/** The 2D field, bilinear with wrapping, as the GPU's linear filter reads the R8 texture. */
function sample(tex: Uint8Array, u: number, v: number): number {
  const n = WEATHER_SIZE;
  const x = u * n - 0.5;
  const y = v * n - 0.5;
  const i = Math.floor(x);
  const j = Math.floor(y);
  const fx = x - i;
  const fy = y - j;
  const at = (a: number, b: number) => tex[(((b % n) + n) % n) * n + (((a % n) + n) % n)]! / 255;
  const top = at(i, j) + (at(i + 1, j) - at(i, j)) * fx;
  const bottom = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * fx;
  return top + (bottom - top) * fy;
}

/** The raw 2D field of a layer at world x, z (cirrus stretched into streaks). */
export function cloudRaw(tex: Uint8Array, layer: number, scale: number, motion: CloudMotion, x: number, z: number): number {
  const px = layer === 2 ? x * 0.35 : x;
  const pz = z;
  const s = scale * CELLS_PER_TILE;
  const a = sample(tex, px / s + motion.a.x, pz / s + motion.a.z);
  const qx = 0.8 * px + 0.6 * pz;
  const qz = -0.6 * px + 0.8 * pz;
  const b = sample(tex, qx / (s * 0.37) + 0.5 + motion.b.x, qz / (s * 0.37) + 0.5 + motion.b.z);
  return 0.68 * a + 0.32 * b;
}

/** The field's spread, measured once: its quantiles, every 1/64, turn a cover into a cut level. */
export function cutTable(tex: Uint8Array): Float32Array {
  const values: number[] = [];
  seed = 99;
  const still = newMotion();
  for (let k = 0; k < 20_000; k++) values.push(cloudRaw(tex, 0, 1000, still, random() * 1e6, random() * 1e6));
  values.sort((a, b) => a - b);
  return Float32Array.from({ length: CUT_STEPS + 1 }, (_, k) => values[Math.floor((k / CUT_STEPS) * (values.length - 1))]!);
}

/** How far into a cell a point is, 0 at its edge to 1 deep inside. */
export function cloudCore(tex: Uint8Array, state: CloudState, layer: number, x: number, z: number): number {
  const t = cutLevel(state.cuts, coverAt(state, layer, x, z));
  if (t > 5) return 0;
  const raw = cloudRaw(tex, layer, state.shapes[layer]!.scale, state.motion[layer]!, x, z);
  return Math.min(Math.max(((raw - t) / Math.max(1 - t, 0.05)) * 3, 0), 1);
}

/** How dark a layer's full shadow is: thick, dense cloud lets little through. */
export function shadowStrength(shape: CloudLayerShape): number {
  if (!shape.genus) return 0;
  return Math.min(0.9, 1 - Math.exp(-shape.density * shape.thickness * 0.05));
}

/** Light let through by the low and mid layers to a point, towards a light (unit vector). */
export function cloudShadow(tex: Uint8Array, state: CloudState, x: number, y: number, z: number, to: { x: number; y: number; z: number }): number {
  const up = Math.max(to.y, 0.05);
  let lit = 1;
  for (let layer = 0; layer < 2; layer++) {
    const s = state.shapes[layer]!;
    if (!s.genus) continue;
    const k = (s.base + s.thickness * 0.5 - y) / up;
    lit *= 1 - shadowStrength(s) * cloudCore(tex, state, layer, x + to.x * k, z + to.z * k);
  }
  return lit;
}

export function shapesOf(sky: CloudSky): CloudLayerShape[] {
  return [sky.low, sky.mid, sky.high];
}

/** The GPU copy of the field, the core and the shadows. */
export const cloudGLSL = /* glsl */ `
uniform sampler2D tCloudWeather;
uniform highp sampler3D tCloudDetail;
uniform vec4 uCloudUv[3];      // the weather field's two reads: a.xz, b.xz (CloudMotion)
uniform vec2 uCloudBig[3];     // the big billows'
uniform vec4 uCloudDrift[3];   // world metres, wrapped: warp.xz, small billows.xz
uniform float uCoverSeries[${SERIES * 3}];
uniform float uCloudCuts[${CUT_STEPS + 1}];
uniform vec3 uCloudAdvect[3];
uniform vec3 uCloudBase;
uniform vec3 uCloudThick;
uniform vec3 uCloudScale;
uniform vec3 uCloudForm;
uniform vec3 uCloudErode;
uniform vec3 uCloudDensity;
uniform vec3 uCloudShadowStrength;
uniform vec3 uCloudOpacity;
uniform float uCloudAnvil;
uniform float uCloudShadowOn;

float cloudRaw(int layer, vec2 xz) {
  vec2 p = xz;
  if (layer == 2) p.x *= 0.35;
  float s = uCloudScale[layer] * ${CELLS_PER_TILE}.0;
  // Level 0 always: these reads sit inside loops that end early, where derivatives are undefined.
  float a = textureLod(tCloudWeather, p / s + uCloudUv[layer].xy, 0.0).r;
  vec2 q = vec2(0.8 * p.x + 0.6 * p.y, -0.6 * p.x + 0.8 * p.y);
  float b = textureLod(tCloudWeather, q / (s * 0.37) + 0.5 + uCloudUv[layer].zw, 0.0).r;
  return 0.68 * a + 0.32 * b;
}

// The cover over a point: the coming hours' upwind, the past hours' downwind (coverAt).
float cloudCover(int layer, vec2 xz) {
  vec3 a = uCloudAdvect[layer];
  float hours = -(xz.x * a.x + xz.y * a.y) * a.z;
  float f = clamp(hours + ${COVER_HOURS}.0, 0.0, ${SERIES - 1}.0);
  int i = int(min(floor(f), ${SERIES - 2}.0));
  return mix(uCoverSeries[i * 3 + layer], uCoverSeries[(i + 1) * 3 + layer], f - float(i));
}

// The cut level that leaves that cover under cloud (cutLevel).
float cloudCut(int layer, vec2 xz) {
  float cover = cloudCover(layer, xz);
  if (cover <= 0.005) return 10.0;
  if (cover >= 0.995) return -10.0;
  float f = (1.0 - cover) * ${CUT_STEPS}.0;
  int i = int(min(floor(f), ${CUT_STEPS - 1}.0));
  return mix(uCloudCuts[i], uCloudCuts[i + 1], f - float(i));
}

float cloudCore(int layer, vec2 xz) {
  float t = cloudCut(layer, xz);
  if (t > 5.0) return 0.0;
  return clamp((cloudRaw(layer, xz) - t) / max(1.0 - t, 0.05) * 3.0, 0.0, 1.0);
}

// Light let through by the low and mid layers to a point, towards a light.
float cloudShadow(vec3 world, vec3 toLight) {
  if (uCloudShadowOn < 0.5) return 1.0;
  float up = max(toLight.y, 0.05);
  float lit = 1.0;
  for (int l = 0; l < 2; l++) {
    if (uCloudThick[l] < 1.0) continue;
    vec2 p = world.xz + toLight.xz / up * (uCloudBase[l] + 0.5 * uCloudThick[l] - world.y);
    lit *= 1.0 - uCloudShadowStrength[l] * cloudCore(l, p);
  }
  return lit;
}

// Density 0–1 of a layer's cloud at a point. Heaps (form 1) narrow as they rise, so only strong
// cores reach the top: domes on flat bases. Sheets (form 0) fill the layer evenly. The billows eat
// the edges; a cumulonimbus spreads into an anvil at its top.
float cloudVolume(int layer, vec3 p) {
  float base = uCloudBase[layer];
  float thick = uCloudThick[layer];
  if (thick < 1.0) return 0.0;
  float h = (p.y - base) / thick;
  if (h <= 0.0 || h >= 1.0) return 0.0;
  // The field is pushed sideways by an amount that changes with height, so a cell's sides lean
  // and bulge instead of rising as walls.
  vec3 q = p + vec3(uCloudDrift[layer].x, 0.0, uCloudDrift[layer].y);
  vec2 warp = vec2(textureLod(tCloudDetail, q / 1700.0, 0.0).r, textureLod(tCloudDetail, q / 1700.0 + 0.37, 0.0).r) - 0.5;
  float t = cloudCut(layer, p.xz);
  if (t > 5.0) return 0.0;
  float raw = cloudRaw(layer, p.xz + warp * uCloudScale[layer] * 0.4);
  float core = (raw - t) / max(1.0 - t, 0.05) * 3.0;
  float form = uCloudForm[layer];
  // Heaps: narrowing towards the top, a little at the base, widest in the middle.
  float heap = core - h * h * 2.4 - (1.0 - smoothstep(0.0, 0.06, h)) * 0.6 + 0.35 * sin(h * 3.14159);
  // Sheets: lens-shaped, thinning towards their edges.
  float soft = smoothstep(0.0, 1.0, core);
  float hl = h / mix(0.3, 1.0, soft);
  float sheet = hl < 1.0 ? soft * smoothstep(0.0, 0.25, hl) * smoothstep(1.0, 0.6, hl) : 0.0;
  float d = clamp(mix(sheet, heap, form), 0.0, 1.0);
  if (layer == 0 && uCloudAnvil > 0.0) {
    float anvil = smoothstep(0.8, 0.88, h) * smoothstep(1.0, 0.94, h);
    d = max(d, uCloudAnvil * anvil * clamp((raw - t + 0.18) / 0.12, 0.0, 1.0));
  }
  if (d <= 0.0) return 0.0;
  float bigS = max(min(uCloudScale[layer] * 0.5, thick * 0.4), 450.0);
  float big = textureLod(tCloudDetail, p / bigS + vec3(uCloudBig[layer].x, 0.0, uCloudBig[layer].y), 0.0).r;
  float small = textureLod(tCloudDetail, (p + vec3(uCloudDrift[layer].z, 0.0, uCloudDrift[layer].w)) / 230.0, 0.0).r;
  float billow = 0.65 * big + 0.35 * small;
  float erode = uCloudErode[layer];
  return clamp((d - (1.0 - billow) * erode) / max(1.0 - erode, 0.05), 0.0, 1.0);
}
`;
