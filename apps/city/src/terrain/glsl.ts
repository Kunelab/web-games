/**
 * The GPU twin of height.ts and noise.ts, step for step: same hash, same octaves, same B-spline,
 * same bilinear reads, same clamps. The constants come from the pack's header.
 */
import { EDIT_TILE } from './edits.ts';
import type { TerrainHeader } from './format.ts';

/** The hash and gradient noise alone, for any shader that wants the same noise as the ground. */
export const noiseGLSL = /* glsl */ `
uint pcg(uint v) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

uint hash2(int x, int y, uint seed) {
  return pcg(uint(x) + pcg(uint(y) + seed));
}

const float GD = 0.7071067811865476;
const vec2 GRAD[8] = vec2[8](
  vec2(1.0, 0.0), vec2(-1.0, 0.0), vec2(0.0, 1.0), vec2(0.0, -1.0),
  vec2(GD, GD), vec2(-GD, GD), vec2(GD, -GD), vec2(-GD, -GD)
);

float fadeCurve(float t) { return t * t * t * (t * (t * 6.0 - 15.0) + 10.0); }

float gradientNoise(vec2 p, uint seed) {
  vec2 i = floor(p);
  vec2 fr = p - i;
  ivec2 c = ivec2(i);
  float a = dot(GRAD[int(hash2(c.x, c.y, seed) & 7u)], fr);
  float b = dot(GRAD[int(hash2(c.x + 1, c.y, seed) & 7u)], fr - vec2(1.0, 0.0));
  float cc = dot(GRAD[int(hash2(c.x, c.y + 1, seed) & 7u)], fr - vec2(0.0, 1.0));
  float d = dot(GRAD[int(hash2(c.x + 1, c.y + 1, seed) & 7u)], fr - vec2(1.0, 1.0));
  float ux = fadeCurve(fr.x);
  float uy = fadeCurve(fr.y);
  float ab = a + (b - a) * ux;
  float cd = cc + (d - cc) * ux;
  return ab + (cd - ab) * uy;
}
`;

const f = (v: number) => (Number.isInteger(v) ? `${v}.0` : String(v));

export interface PatchLayout {
  /** Patches per row in the atlas texture. */
  perRow: number;
  /** Width of the scales texture. */
  scalesWidth: number;
}

export function terrainGLSL(h: TerrainHeader, layout: PatchLayout): string {
  const { base, block, rough, noise } = h;
  return /* glsl */ `
uniform sampler2D tBase;
uniform sampler2D tMask;
uniform sampler2D tBlocks;
uniform sampler2D tScales;
uniform sampler2D tPatches;
uniform sampler2D tSpill;
uniform sampler2D tBody;
uniform float uNoiseOn;
uniform float uPatchOn;
uniform sampler2D tEditIndex;
uniform highp sampler2DArray tEditAtlas;
uniform float uEditOn;

#define AREA_SIZE ${f(h.size)}
#define EDIT_TILE ${EDIT_TILE}
#define BASE_FIRST ${f(base.first)}
#define BASE_CELL ${f(base.cell)}
#define BASE_N ${base.count}
#define BLOCK_SIZE ${f(block.size)}
#define BLOCKS_N ${block.count}
#define PATCH_S ${block.samples}
#define PATCH_SPACING ${f(block.size / (block.samples - 1))}
#define PATCH_PER_ROW ${layout.perRow}
#define SCALES_W ${layout.scalesWidth}
#define ROUGH_MAX ${f(rough.max)}
#define NOISE_SCALE ${f(noise.scale)}
#define NOISE_SEED ${noise.seed >>> 0}u
#define NOISE_OCTAVES ${noise.wavelengths.length}
#define NOISE_GAIN ${f(noise.gain)}
const float NOISE_WAVELENGTHS[NOISE_OCTAVES] = float[NOISE_OCTAVES](${noise.wavelengths.map(f).join(', ')});

${noiseGLSL}
float fbm(vec2 p) {
  float sum = 0.0;
  float amp = 1.0;
  for (int k = 0; k < NOISE_OCTAVES; k++) {
    float fk = float(k);
    vec2 s = vec2(0.1234 + 0.6180339 * fk, 0.5678 + 0.7548776 * fk);
    sum += amp * gradientNoise(p / NOISE_WAVELENGTHS[k] + s, NOISE_SEED + uint(k));
    amp *= NOISE_GAIN;
  }
  return sum * NOISE_SCALE;
}

vec4 bsplineWeights(float t) {
  float t2 = t * t;
  float t3 = t2 * t;
  float s = 1.0 - t;
  return vec4(s * s * s, 3.0 * t3 - 6.0 * t2 + 4.0, -3.0 * t3 + 3.0 * t2 + 3.0 * t + 1.0, t3) / 6.0;
}

float baseAt(vec2 p) {
  vec2 u = (p - BASE_FIRST) / BASE_CELL;
  vec2 iu = floor(u);
  vec4 wx = bsplineWeights(u.x - iu.x);
  vec4 wy = bsplineWeights(u.y - iu.y);
  ivec2 c = ivec2(iu) - 1;
  float sum = 0.0;
  for (int b = 0; b < 4; b++) {
    int row = clamp(c.y + b, 0, BASE_N - 1);
    float line = 0.0;
    for (int a = 0; a < 4; a++) {
      line += wx[a] * texelFetch(tBase, ivec2(clamp(c.x + a, 0, BASE_N - 1), row), 0).r;
    }
    sum += wy[b] * line;
  }
  return sum;
}

float roughTexel(ivec2 i) {
  float v = texelFetch(tMask, i, 0).r;
  return v * v * ROUGH_MAX;
}

float roughAt(vec2 p) {
  vec2 u = clamp((p - BASE_FIRST) / BASE_CELL, 0.0, float(BASE_N - 1));
  ivec2 i = min(ivec2(floor(u)), ivec2(BASE_N - 2));
  vec2 fr = u - vec2(i);
  float a = mix(roughTexel(i), roughTexel(i + ivec2(1, 0)), fr.x);
  float b = mix(roughTexel(i + ivec2(0, 1)), roughTexel(i + ivec2(1, 1)), fr.x);
  return mix(a, b, fr.y);
}

int patchIndex(vec2 p) {
  ivec2 b = min(ivec2(floor(p / BLOCK_SIZE)), ivec2(BLOCKS_N - 1));
  return int(texelFetch(tBlocks, b, 0).r + 0.5) - 1;
}

float patchTexel(ivec2 at) {
  return round(texelFetch(tPatches, at, 0).r * 255.0) - 128.0;
}

float patchAt(vec2 p) {
  ivec2 b = min(ivec2(floor(p / BLOCK_SIZE)), ivec2(BLOCKS_N - 1));
  int k = int(texelFetch(tBlocks, b, 0).r + 0.5) - 1;
  if (k < 0) return 0.0;
  vec2 l = (p - vec2(b) * BLOCK_SIZE) / PATCH_SPACING;
  ivec2 i = min(ivec2(floor(l)), ivec2(PATCH_S - 2));
  vec2 fr = l - vec2(i);
  ivec2 at = ivec2(k % PATCH_PER_ROW, k / PATCH_PER_ROW) * PATCH_S + i;
  float a = mix(patchTexel(at), patchTexel(at + ivec2(1, 0)), fr.x);
  float c = mix(patchTexel(at + ivec2(0, 1)), patchTexel(at + ivec2(1, 1)), fr.x);
  float scale = texelFetch(tScales, ivec2(k % SCALES_W, k / SCALES_W), 0).r;
  return mix(a, c, fr.y) * scale;
}

// Hand edits (edits.ts): delta and noise kept, and the surface painted, every metre, in 64 m
// tiles found through an index.
vec4 editTexel4(ivec2 i) {
  i = clamp(i, ivec2(0), ivec2(int(AREA_SIZE) - 1));
  ivec2 t = i / EDIT_TILE;
  int slot = int(texelFetch(tEditIndex, t, 0).r + 0.5) - 1;
  if (slot < 0) return vec4(0.0, 1.0, 0.0, 0.0);
  // Sixteen tiles to a 256 × 256 layer, four by four.
  int sub = slot % 16;
  ivec2 at = ivec2(sub % 4, sub / 4) * EDIT_TILE + i - t * EDIT_TILE;
  return texelFetch(tEditAtlas, ivec3(at, slot / 16), 0);
}

vec2 editTexel(ivec2 i) {
  return editTexel4(i).rg;
}

// The surface painted at the sample nearest p (surface.ts): since the last build, else by it; 0 none.
int paintedSurface(vec2 p) {
  if (uEditOn < 0.5) return 0;
  vec4 t = editTexel4(ivec2(floor(p + 0.5)));
  return int((t.b > 0.5 ? t.b : t.a) + 0.5);
}

vec2 editAt(vec2 p) {
  if (uEditOn < 0.5) return vec2(0.0, 1.0);
  ivec2 i = ivec2(floor(p));
  vec2 fr = p - vec2(i);
  vec2 a = mix(editTexel(i), editTexel(i + ivec2(1, 0)), fr.x);
  vec2 b = mix(editTexel(i + ivec2(0, 1)), editTexel(i + ivec2(1, 1)), fr.x);
  return mix(a, b, fr.y);
}

float terrainHeight(vec2 p) {
  p = clamp(p, vec2(0.0), vec2(AREA_SIZE - 1.0));
  vec2 edit = editAt(p);
  float h = baseAt(p) + edit.x;
  if (uNoiseOn > 0.5) {
    float r = roughAt(p);
    if (r > 0.0) h += r * fbm(p) * edit.y;
  }
  if (uPatchOn > 0.5) h += patchAt(p);
  return h;
}

ivec2 baseCell(vec2 p) {
  return ivec2(clamp(round((clamp(p, vec2(0.0), vec2(AREA_SIZE - 1.0)) - BASE_FIRST) / BASE_CELL), 0.0, float(BASE_N - 1)));
}

// The sea level that reaches this cell's low ground (format.ts); far below zero where any does.
float spillAt(vec2 p) {
  return texelFetch(tSpill, baseCell(p), 0).r;
}

// The level of the still water in this cell (format.ts); far below zero where there is none.
float bodyAt(vec2 p) {
  return texelFetch(tBody, baseCell(p), 0).r;
}

int groundClass(vec2 p) {
  return int(round(texelFetch(tMask, baseCell(p), 0).g * 255.0));
}
`;
}
