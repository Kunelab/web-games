/**
 * The terrain pack: everything needed to rebuild the relief anywhere in the area, in a few MB.
 *
 *   height(e, n) = base(e, n) + roughness(e, n) × noise(seed, e, n) + patch(e, n)
 *
 * - base: the real relief averaged on an 8 m grid, read back as a smooth cubic B-spline.
 * - roughness: how bumpy the real ground is below 8 m, per base cell. It scales the seeded noise.
 * - patches: the second pass. Where the real ground differs from base + noise by more than the
 *   threshold (quays, dikes, ditches, embankments), its 1 m difference is stored for that block.
 * - class: sea, shore, land or steep, per base cell, for materials.
 * - spill: per base cell, the water level the sea must pass before it reaches the cell's low
 *   ground, where something higher stands in between (a dike, a quay, a sluice). Hollows inland
 *   stay dry until the tide tops what shuts them off.
 * - bodies: per base cell, the level of the still water there (a locked basin, a pond, a canal),
 *   which the tide does not move.
 *
 * Area coordinates are metres from the south-west corner: e east, n north. Grids are stored
 * row-major from the south row up.
 */
import type { NoiseParams } from './noise.ts';

export const MAGIC = 0x5452_4e53; // "SNRT" little-endian
export const VERSION = 4;
/** Spill code 0: nothing stands between the cell and the sea but its own ground. */
export const NO_SPILL = -1000;
/** Body code 0: no still water in the cell. */
export const NO_BODY = -1000;

export const enum GroundClass {
  Sea = 0,
  Shore = 1,
  Land = 2,
  Steep = 3
}

export interface TerrainHeader {
  name: string;
  /** Lambert-93 (EPSG:2154) of the south-west corner, metres. Heights are IGN69 metres. */
  origin: { x: number; y: number };
  size: number;
  base: {
    /** Metres between coefficients. */
    cell: number;
    /** Position of coefficient 0 along each axis, metres. */
    first: number;
    count: number;
    /** Stored as uint16: height = q × step + offset. */
    offset: number;
    step: number;
  };
  /** Spill and still-water levels: level = q × step + offset. */
  level: { offset: number; step: number };
  /** Roughness byte b decodes to (b / 255)² × max metres; the build only uses 16 levels. */
  rough: { max: number };
  block: {
    /** Metres per block side. */
    size: number;
    count: number;
    /** Patch samples per side, corners included: spaced size / (samples - 1) metres apart. */
    samples: number;
  };
  patchCount: number;
  noise: NoiseParams;
  attribution: string[];
  /** Free-form numbers from the build, kept for the viewer's info panel. */
  stats: Record<string, number>;
}

export interface TerrainData {
  header: TerrainHeader;
  /** Decoded base coefficients, metres. */
  base: Float32Array;
  /** Raw roughness bytes, decoded by `roughMetres`. */
  rough: Uint8Array;
  cls: Uint8Array;
  /** Per block: 0 for none, k + 1 for patch k. */
  blocks: Uint16Array;
  /** Per patch: metres per int8 step. */
  scales: Float32Array;
  /** All patches back to back, `samples²` int8 each, south row first. */
  patches: Int8Array;
  /** Per base cell, the sea level that reaches its low ground, metres; NO_SPILL where any level does. */
  spill: Float32Array;
  /** Per base cell, the level of the still water body there, metres; NO_BODY where none. */
  body: Float32Array;
}

export const roughMetres = (byte: number, max: number) => (byte / 255) ** 2 * max;
/** 16 levels (multiples of 17): roughness only scales the noise, and coarse levels pack small. */
export const roughByte = (metres: number, max: number) =>
  Math.round(Math.sqrt(Math.min(Math.max(metres, 0), max) / max) * 15) * 17;

export interface Section {
  name: keyof Omit<TerrainData, 'header'>;
  bytes: Uint8Array;
}

const align4 = (n: number) => (n + 3) & ~3;

/**
 * Median edge prediction (LOCO-I's): from the left, upper and upper-left neighbours, the planar
 * guess left + up - up-left kept between left and up, so an edge is followed rather than smeared.
 * Encoding turns a grid into its residuals, zigzagged (0, -1, 1, -2… as 0, 1, 2, 3…) so small
 * either way is small; decoding undoes it. `bits` 8 or 16.
 */
export function predictMed(values: Uint8Array | Uint16Array, w: number, h: number, bits: 8 | 16, encode: boolean): Uint8Array | Uint16Array {
  const mask = bits === 8 ? 0xff : 0xffff;
  const half = bits === 8 ? 0x80 : 0x8000;
  const out = bits === 8 ? new Uint8Array(values.length) : new Uint16Array(values.length);
  // Decoding predicts from what it has restored, encoding from the original values.
  const src = encode ? values : out;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const k = y * w + x;
      const a = x > 0 ? src[k - 1]! : y > 0 ? src[k - w]! : 0;
      const b = y > 0 ? src[k - w]! : a;
      const c = x > 0 && y > 0 ? src[k - w - 1]! : b;
      const guess = c >= Math.max(a, b) ? Math.min(a, b) : c <= Math.min(a, b) ? Math.max(a, b) : a + b - c;
      if (encode) {
        // The residual, wrapped to a signed value, zigzagged.
        let r = (values[k]! - guess) & mask;
        if (r >= half) r -= mask + 1;
        out[k] = ((r << 1) ^ (r >> 31)) & mask;
      } else {
        const z = values[k]!;
        const r = (z >>> 1) ^ -(z & 1);
        out[k] = (guess + r) & mask;
      }
    }
  }
  return out;
}

/** 16-bit values as two planes, low bytes then high bytes: the high ones of small residuals are runs of zeros. */
export function splitPlanes(v: Uint16Array): Uint8Array {
  const out = new Uint8Array(v.length * 2);
  for (let k = 0; k < v.length; k++) {
    out[k] = v[k]! & 0xff;
    out[v.length + k] = v[k]! >> 8;
  }
  return out;
}

export function joinPlanes(bytes: Uint8Array): Uint16Array {
  const n = bytes.length / 2;
  const out = new Uint16Array(n);
  for (let k = 0; k < n; k++) out[k] = bytes[k]! | (bytes[n + k]! << 8);
  return out;
}

/** Roughness bytes keep 16 levels (multiples of 17): stored as the level. */
const roughLevel = (byte: number) => Math.round(byte / 17);

function predictPatches(patches: Int8Array, samples: number, encode: boolean): Int8Array {
  const bytes = new Uint8Array(patches.buffer, patches.byteOffset, patches.byteLength);
  const out = new Uint8Array(bytes.length);
  const each = samples * samples;
  for (let at = 0; at < bytes.length; at += each) out.set(predictMed(bytes.subarray(at, at + each), samples, samples, 8, encode), at);
  return new Int8Array(out.buffer, out.byteOffset, out.byteLength);
}

export interface PackInput {
  header: TerrainHeader;
  base: Uint16Array;
  rough: Uint8Array;
  cls: Uint8Array;
  blocks: Uint16Array;
  scales: Float32Array;
  patches: Int8Array;
  /** Per base cell: 0 for no spill, else height = q × level.step + level.offset. */
  spill: Uint16Array;
  /** Per base cell: 0 for no still water, else its level = q × level.step + level.offset. */
  body: Uint16Array;
}

export function encodePack(data: PackInput): Uint8Array {
  const sections = encodeSections(data);
  const json = new TextEncoder().encode(JSON.stringify(data.header));
  let offset = align4(12 + json.byteLength);
  const placed = sections.map((s) => {
    const at = offset;
    offset = align4(offset + s.bytes.byteLength);
    return { ...s, at };
  });
  const out = new Uint8Array(offset);
  const view = new DataView(out.buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint32(4, VERSION, true);
  view.setUint32(8, json.byteLength, true);
  out.set(json, 12);
  for (const s of placed) out.set(s.bytes, s.at);
  return out;
}

/**
 * The sections as stored, predicted where that helps: also what the build measures. Grids are
 * median-edge predicted and zigzagged, 16-bit ones split into byte planes; spill and still water,
 * mostly zeros and flat runs, need no help.
 */
export function encodeSections(data: PackInput): Section[] {
  const n = data.header.base.count;
  const base = splitPlanes(predictMed(data.base, n, n, 16, true) as Uint16Array);
  const patches = predictPatches(data.patches, data.header.block.samples, true);
  const levels = new Uint8Array(data.rough.length);
  for (let k = 0; k < levels.length; k++) levels[k] = roughLevel(data.rough[k]!);
  const sections: Section[] = [
    { name: 'base', bytes: base },
    { name: 'rough', bytes: predictMed(levels, n, n, 8, true) as Uint8Array },
    { name: 'cls', bytes: data.cls },
    { name: 'blocks', bytes: new Uint8Array(data.blocks.buffer, data.blocks.byteOffset, data.blocks.byteLength) },
    { name: 'scales', bytes: new Uint8Array(data.scales.buffer, data.scales.byteOffset, data.scales.byteLength) },
    { name: 'patches', bytes: new Uint8Array(patches.buffer, patches.byteOffset, patches.byteLength) },
    // Mostly zeros and flat runs: gzip needs no help.
    { name: 'spill', bytes: new Uint8Array(data.spill.buffer, data.spill.byteOffset, data.spill.byteLength) },
    { name: 'body', bytes: new Uint8Array(data.body.buffer, data.body.byteOffset, data.body.byteLength) }
  ];
  return sections;
}

export function decodePack(bytes: Uint8Array): TerrainData {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== MAGIC) throw new Error('not a terrain pack');
  const version = view.getUint32(4, true);
  if (version !== VERSION) throw new Error(`terrain pack version ${version}: this viewer reads ${VERSION}; build it again (pnpm terrain:build)`);
  const jsonLength = view.getUint32(8, true);
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(12, 12 + jsonLength))) as TerrainHeader;

  const n = header.base.count;
  const b = header.block.count;
  const s = header.block.samples;
  // Copied out so every view is aligned and owns its memory, whatever buffer the bytes came in.
  let offset = align4(12 + jsonLength);
  const take = (length: number) => {
    const chunk = bytes.slice(offset, offset + length);
    offset = align4(offset + length);
    return chunk.buffer;
  };
  const q = predictMed(joinPlanes(new Uint8Array(take(n * n * 2))), n, n, 16, false) as Uint16Array;
  // Levels back to bytes (a plain loop: Uint8Array.from with a map is several times slower here).
  const rough = predictMed(new Uint8Array(take(n * n)), n, n, 8, false) as Uint8Array;
  for (let k = 0; k < rough.length; k++) rough[k] = rough[k]! * 17;
  const cls = new Uint8Array(take(n * n));
  const blocks = new Uint16Array(take(b * b * 2));
  const scales = new Float32Array(take(header.patchCount * 4));
  const patches = predictPatches(new Int8Array(take(header.patchCount * s * s)), s, false);
  const spill = decodeSpill(new Uint16Array(take(n * n * 2)), header);
  const body = decodeSpill(new Uint16Array(take(n * n * 2)), header);

  return { header, base: decodeBase(q, header), rough, cls, blocks, scales, patches, spill, body };
}

/** Spill and body codes share an encoding: 0 is none (-1000), else q × level.step + level.offset. */
export function decodeSpill(q: Uint16Array, header: TerrainHeader): Float32Array {
  const { step, offset } = header.level;
  const spill = new Float32Array(q.length);
  for (let k = 0; k < q.length; k++) spill[k] = q[k] === 0 ? NO_SPILL : q[k]! * step + offset;
  return spill;
}

export function decodeBase(q: Uint16Array, header: TerrainHeader): Float32Array {
  const base = new Float32Array(q.length);
  for (let k = 0; k < q.length; k++) base[k] = q[k]! * header.base.step + header.base.offset;
  return base;
}

/** The pack is served gzipped; some servers already undo that, so look before inflating. */
export async function inflateIfNeeded(bytes: Uint8Array): Promise<Uint8Array> {
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
