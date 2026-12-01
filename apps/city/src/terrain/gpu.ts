/** The pack's grids as GPU textures, read with texelFetch only (no filtering, exact values). */
import * as THREE from 'three';

import { EDIT_TILE, type TerrainEdits } from './edits.ts';

import type { TerrainData } from './format.ts';
import { type PatchLayout, terrainGLSL } from './glsl.ts';

export interface TerrainGPU {
  glsl: string;
  /** Shared by every material that reads the terrain; toggle the layers through them. */
  uniforms: {
    tBase: THREE.IUniform<THREE.Texture>;
    tMask: THREE.IUniform<THREE.Texture>;
    tBlocks: THREE.IUniform<THREE.Texture>;
    tScales: THREE.IUniform<THREE.Texture>;
    tPatches: THREE.IUniform<THREE.Texture>;
    tSpill: THREE.IUniform<THREE.Texture>;
    tBody: THREE.IUniform<THREE.Texture>;
    tEditIndex: THREE.IUniform<THREE.Texture>;
    tEditAtlas: THREE.IUniform<THREE.Texture>;
    uEditOn: THREE.IUniform<number>;
    uNoiseOn: THREE.IUniform<number>;
    uPatchOn: THREE.IUniform<number>;
  };
}

function dataTexture(
  data: Float32Array | Uint8Array,
  width: number,
  height: number,
  format: THREE.PixelFormat,
  type: THREE.TextureDataType
): THREE.DataTexture {
  const t = new THREE.DataTexture(data, width, height, format, type);
  t.minFilter = THREE.NearestFilter;
  t.magFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

export function createTerrainGPU(data: TerrainData, maxTextureSize: number): TerrainGPU {
  const { header } = data;
  const n = header.base.count;
  const b = header.block.count;
  const s = header.block.samples;

  const mask = new Uint8Array(n * n * 2);
  for (let k = 0; k < n * n; k++) {
    mask[2 * k] = data.rough[k]!;
    mask[2 * k + 1] = data.cls[k]!;
  }

  const count = Math.max(header.patchCount, 1);
  const perRow = Math.max(1, Math.min(Math.floor(Math.min(maxTextureSize, 8192) / s), count));
  const rows = Math.ceil(count / perRow);
  if (rows * s > maxTextureSize) throw new Error(`${header.patchCount} patches do not fit a ${maxTextureSize} texture`);
  // int8 stored as byte + 128 in an R8 texture, read back as round(v × 255) - 128.
  const atlas = new Uint8Array(perRow * s * rows * s).fill(128);
  for (let p = 0; p < header.patchCount; p++) {
    const ox = (p % perRow) * s;
    const oy = Math.floor(p / perRow) * s;
    for (let j = 0; j < s; j++) {
      for (let i = 0; i < s; i++) {
        atlas[(oy + j) * perRow * s + ox + i] = data.patches[p * s * s + j * s + i]! + 128;
      }
    }
  }

  const scalesWidth = Math.min(1024, count);
  const scales = new Float32Array(scalesWidth * Math.ceil(count / scalesWidth));
  scales.set(data.scales);

  const layout: PatchLayout = { perRow, scalesWidth };
  return {
    glsl: terrainGLSL(header, layout),
    uniforms: {
      tBase: { value: dataTexture(data.base, n, n, THREE.RedFormat, THREE.FloatType) },
      tMask: { value: dataTexture(mask, n, n, THREE.RGFormat, THREE.UnsignedByteType) },
      tBlocks: { value: dataTexture(Float32Array.from(data.blocks), b, b, THREE.RedFormat, THREE.FloatType) },
      tScales: {
        value: dataTexture(scales, scalesWidth, scales.length / scalesWidth, THREE.RedFormat, THREE.FloatType)
      },
      tPatches: { value: dataTexture(atlas, perRow * s, rows * s, THREE.RedFormat, THREE.UnsignedByteType) },
      tSpill: { value: dataTexture(data.spill, n, n, THREE.RedFormat, THREE.FloatType) },
      tBody: { value: dataTexture(data.body, n, n, THREE.RedFormat, THREE.FloatType) },
      tEditIndex: { value: dataTexture(new Float32Array(1), 1, 1, THREE.RedFormat, THREE.FloatType) },
      tEditAtlas: { value: editAtlas(1) },
      uEditOn: { value: 1 },
      uNoiseOn: { value: 1 },
      uPatchOn: { value: 1 }
    }
  };
}

/** Edit tiles per atlas layer (4 × 4), so the layer count stays far below what GPUs allow. */
const PER_LAYER = 16;
const LAYER = EDIT_TILE * 4;

/** The edit tiles' GPU home: layers of 256 × 256, sixteen tiles each: delta, keep, the surface painted since the last build and the one it replayed. */
function editAtlas(layers: number): THREE.DataArrayTexture {
  const t = new THREE.DataArrayTexture(new Float32Array(LAYER * LAYER * 4 * layers), LAYER, LAYER, layers);
  t.format = THREE.RGBAFormat;
  t.type = THREE.FloatType;
  t.minFilter = THREE.NearestFilter;
  t.magFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

/**
 * Sends the edit tiles changed since last time: their layers only, unless the atlas has to grow,
 * then all of it. The index texture is small and goes whole.
 */
export function syncEdits(gpu: TerrainGPU, edits: TerrainEdits): void {
  if (edits.dirty.size === 0) return;
  const tiles = edits.all();
  const u = gpu.uniforms;
  let atlas = u.tEditAtlas.value as THREE.DataArrayTexture;
  const needed = Math.ceil(tiles.length / PER_LAYER);
  const grow = needed > atlas.image.depth;
  if (grow) {
    atlas.dispose();
    atlas = editAtlas(Math.max(4, Math.ceil(needed * 1.5)));
    u.tEditAtlas.value = atlas;
  }
  const data = atlas.image.data as Float32Array;
  for (const tile of grow ? tiles : edits.dirty) {
    const layer = Math.floor(tile.slot / PER_LAYER);
    const sub = tile.slot % PER_LAYER;
    const ox = (sub % 4) * EDIT_TILE;
    const oy = Math.floor(sub / 4) * EDIT_TILE;
    const base = layer * LAYER * LAYER * 4;
    for (let y = 0; y < EDIT_TILE; y++) {
      for (let x = 0; x < EDIT_TILE; x++) {
        const k = y * EDIT_TILE + x;
        const at = base + ((oy + y) * LAYER + ox + x) * 4;
        data[at] = tile.delta[k]!;
        data[at + 1] = tile.keep[k]!;
        data[at + 2] = tile.surface[k]!;
        data[at + 3] = tile.built[k]!;
      }
    }
    if (!grow) atlas.addLayerUpdate(layer);
  }
  atlas.needsUpdate = true;

  const n = edits.perSide;
  let index = u.tEditIndex.value as THREE.DataTexture;
  if (index.image.width !== n) {
    index.dispose();
    index = dataTexture(new Float32Array(n * n), n, n, THREE.RedFormat, THREE.FloatType);
    u.tEditIndex.value = index;
  }
  const slots = index.image.data as Float32Array;
  for (const tile of tiles) slots[tile.ty * n + tile.tx] = tile.slot + 1;
  index.needsUpdate = true;
  edits.dirty.clear();
}
