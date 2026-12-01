/**
 * Continuous level of detail (after Strugar's CDLOD): a quadtree over the area, every selected node
 * drawn with the same small grid, instanced. Nodes near the camera are small, so their vertices are
 * dense; far ones are big. Each vertex slides onto its parent's coarser grid as it nears the edge of
 * its node's range, so neighbouring levels meet without cracks and switch without popping.
 *
 * Choosing nodes and sliding vertices must measure distance the same way, or the two disagree at a
 * level boundary and the edges open. Both use the "eye distance": horizontal distance plus the
 * camera's height above the ground under it, the same for every node. With true 3D distance the
 * nodes' height bounds (padded for noise and patches) would make the choice drift from the slide.
 *
 * Three.js world: x = e - size/2, y = height × relief, z = size/2 - n (north is -z).
 */
import * as THREE from 'three';

import type { TerrainData } from './format.ts';

export interface LodOptions {
  /** Quads per node side; must be even. */
  grid: number;
  /** Depth of the smallest nodes: leaf side = area size / 2^depth (by default, leaves of 28 m at most). */
  leafDepth: number;
  /**
   * A node is drawn up to this many of its own sides away. 8 keeps any two neighbours within one
   * level of each other with the morph starting at 70% of the range.
   */
  rangeFactor: number;
}

const DEFAULTS: LodOptions = { grid: 32, leafDepth: 9, rangeFactor: 8 };
const MAX_NODES = 4096;

export class TerrainLod {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  readonly options: LodOptions;
  /** Per depth: [min, max] height of each node, row-major from the south-west. */
  private readonly bounds: Float32Array[] = [];
  /** How far hand edits have moved the ground, at most, down and up: the boxes widen by as much. */
  editLow = 0;
  editHigh = 0;
  private readonly ranges: number[] = [];
  private readonly nodeAttr: THREE.InstancedBufferAttribute;
  private readonly metaAttr: THREE.InstancedBufferAttribute;
  private readonly frustum = new THREE.Frustum();
  private readonly box = new THREE.Box3();
  private readonly matrix = new THREE.Matrix4();
  private readonly size: number;
  private readonly half: number;
  private count = 0;
  private readonly cameraPos = new THREE.Vector3();
  private eyeHeight = 1;
  private relief = 1;

  constructor(data: TerrainData, material: THREE.ShaderMaterial, options: Partial<LodOptions> = {}) {
    // Leaves of 28 m at most, whatever the area's size: a vertex under a metre apart near the eye.
    const depthFor28 = Math.max(1, Math.ceil(Math.log2(data.header.size / 28)));
    this.options = { ...DEFAULTS, leafDepth: depthFor28, ...options };
    this.size = data.header.size;
    this.half = this.size / 2;
    const { grid, leafDepth, rangeFactor } = this.options;
    const leaf = this.size / 2 ** leafDepth;
    for (let d = 0; d <= leafDepth; d++) this.ranges[d] = leaf * rangeFactor * 2 ** (leafDepth - d);
    this.computeBounds(data);

    const geometry = new THREE.InstancedBufferGeometry();
    const positions = new Float32Array((grid + 1) * (grid + 1) * 3);
    for (let y = 0; y <= grid; y++) {
      for (let x = 0; x <= grid; x++) {
        const k = (y * (grid + 1) + x) * 3;
        positions[k] = x / grid;
        positions[k + 2] = y / grid;
      }
    }
    const index: number[] = [];
    for (let y = 0; y < grid; y++) {
      for (let x = 0; x < grid; x++) {
        const a = y * (grid + 1) + x;
        const b = a + 1;
        const c = a + grid + 1;
        const d = c + 1;
        // Counter-clockwise seen from above once n (local y) maps to -z.
        index.push(a, b, c, b, d, c);
      }
    }
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setIndex(index);
    this.nodeAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_NODES * 4), 4);
    this.metaAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_NODES * 4), 4);
    this.nodeAttr.setUsage(THREE.DynamicDrawUsage);
    this.metaAttr.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('aNode', this.nodeAttr);
    geometry.setAttribute('aMeta', this.metaAttr);
    geometry.instanceCount = 0;

    material.uniforms.uGrid = { value: grid };
    material.uniforms.uLodEye = { value: new THREE.Vector3() };
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
  }

  get nodes(): number {
    return this.count;
  }

  get triangles(): number {
    return this.count * this.options.grid * this.options.grid * 2;
  }

  /**
   * Node bounds from the data, conservative: the B-spline stays within its coefficients, the
   * noise within a few roughnesses, a patch within 127 of its steps.
   */
  private computeBounds(data: TerrainData): void {
    const { header } = data;
    const { first, cell, count } = header.base;
    const D = this.options.leafDepth;
    const leaves = 2 ** D;
    const leaf = this.size / leaves;
    const blocks = header.block.count;
    const blockReach = new Float32Array(blocks * blocks);
    for (let k = 0; k < blockReach.length; k++) {
      const id = data.blocks[k]!;
      blockReach[k] = id === 0 ? 0 : 127 * data.scales[id - 1]!;
    }
    const roughMax = header.rough.max;
    const noiseReach = 2 * header.noise.scale;

    const level = new Float32Array(leaves * leaves * 2);
    for (let j = 0; j < leaves; j++) {
      for (let i = 0; i < leaves; i++) {
        const i0 = Math.max(Math.floor((i * leaf - first) / cell) - 1, 0);
        const i1 = Math.min(Math.ceil(((i + 1) * leaf - first) / cell) + 2, count - 1);
        const j0 = Math.max(Math.floor((j * leaf - first) / cell) - 1, 0);
        const j1 = Math.min(Math.ceil(((j + 1) * leaf - first) / cell) + 2, count - 1);
        let lo = Infinity;
        let hi = -Infinity;
        let rough = 0;
        for (let y = j0; y <= j1; y++) {
          for (let x = i0; x <= i1; x++) {
            const v = data.base[y * count + x]!;
            lo = Math.min(lo, v);
            hi = Math.max(hi, v);
            rough = Math.max(rough, data.rough[y * count + x]!);
          }
        }
        let patch = 0;
        const b0x = Math.floor((i * leaf) / header.block.size);
        const b1x = Math.min(Math.floor(((i + 1) * leaf) / header.block.size), blocks - 1);
        const b0y = Math.floor((j * leaf) / header.block.size);
        const b1y = Math.min(Math.floor(((j + 1) * leaf) / header.block.size), blocks - 1);
        for (let by = b0y; by <= b1y; by++) {
          for (let bx = b0x; bx <= b1x; bx++) patch = Math.max(patch, blockReach[by * blocks + bx]!);
        }
        const reach = (rough / 255) ** 2 * roughMax * noiseReach + patch + 0.5;
        level[(j * leaves + i) * 2] = lo - reach;
        level[(j * leaves + i) * 2 + 1] = hi + reach;
      }
    }
    this.bounds[D] = level;
    for (let d = D - 1; d >= 0; d--) {
      const n = 2 ** d;
      const child = this.bounds[d + 1]!;
      const out = new Float32Array(n * n * 2);
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          let lo = Infinity;
          let hi = -Infinity;
          for (let c = 0; c < 4; c++) {
            const k = ((2 * j + (c >> 1)) * 2 * n + 2 * i + (c & 1)) * 2;
            lo = Math.min(lo, child[k]!);
            hi = Math.max(hi, child[k + 1]!);
          }
          out[(j * n + i) * 2] = lo;
          out[(j * n + i) * 2 + 1] = hi;
        }
      }
      this.bounds[d] = out;
    }
  }

  /**
   * @param eyeHeight the camera's height above the ground under it, in world units
   * @param relief the vertical exaggeration the material draws with
   */
  update(camera: THREE.Camera, eyeHeight: number, relief: number): void {
    this.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.matrix);
    camera.getWorldPosition(this.cameraPos);
    this.eyeHeight = Math.max(eyeHeight, 1);
    this.relief = relief;
    (this.mesh.material.uniforms.uLodEye!.value as THREE.Vector3).set(
      this.cameraPos.x,
      this.eyeHeight,
      this.cameraPos.z
    );
    this.count = 0;
    this.visit(0, 0, 0);
    this.mesh.geometry.instanceCount = this.count;
    this.nodeAttr.needsUpdate = true;
    this.metaAttr.needsUpdate = true;
  }

  private visit(depth: number, i: number, j: number): void {
    const n = 2 ** depth;
    const side = this.size / n;
    const e0 = i * side;
    const n0 = j * side;
    const b = this.bounds[depth]!;
    const lo = b[(j * n + i) * 2]! + this.editLow;
    const hi = b[(j * n + i) * 2 + 1]! + this.editHigh;
    this.box.min.set(e0 - this.half, lo * this.relief, this.half - (n0 + side));
    this.box.max.set(e0 + side - this.half, hi * this.relief, this.half - n0);
    if (!this.frustum.intersectsBox(this.box)) return;
    // The map is the disc in the square (centred on world 0, 0): nodes wholly outside it are not drawn.
    const ox = Math.max(this.box.min.x, 0, -this.box.max.x);
    const oz = Math.max(this.box.min.z, 0, -this.box.max.z);
    if (Math.hypot(ox, oz) > this.half) return;
    // Eye distance to the node's footprint: what the shader's slide measures too.
    const c = this.cameraPos;
    const dx = Math.max(this.box.min.x - c.x, 0, c.x - this.box.max.x);
    const dz = Math.max(this.box.min.z - c.z, 0, c.z - this.box.max.z);
    const distance = Math.hypot(dx, dz, this.eyeHeight);
    if (depth < this.options.leafDepth && distance < this.ranges[depth + 1]!) {
      for (let q = 0; q < 4; q++) this.visit(depth + 1, 2 * i + (q & 1), 2 * j + (q >> 1));
      return;
    }
    if (this.count >= MAX_NODES) return;
    this.nodeAttr.setXYZW(this.count, e0, n0, side, this.ranges[depth]!);
    this.metaAttr.setXYZW(this.count, (lo + hi) / 2, depth, 0, 0);
    this.count++;
  }
}
