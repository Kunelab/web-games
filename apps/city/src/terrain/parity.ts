/**
 * Checks that the GPU's height function agrees with the CPU's: the GPU evaluates it at a grid of
 * scattered points into a float texture, read back and compared. Open the viewer with `?parity`.
 */
import * as THREE from 'three';

import type { TerrainGPU } from './gpu.ts';
import type { TerrainSampler } from './height.ts';
import { pcg } from './noise.ts';

export interface ParityResult {
  points: number;
  /** Largest |GPU - CPU| per layer, metres. */
  height: number;
  base: number;
  noise: number;
  patch: number;
}

export function checkParity(renderer: THREE.WebGLRenderer, gpu: TerrainGPU, sampler: TerrainSampler): ParityResult {
  const side = 64;
  const size = sampler.size;
  const points = new Float32Array(side * side * 4);
  for (let k = 0; k < side * side; k++) {
    // Scattered, reproducible, and never on a whole metre, where every layer is at its simplest.
    points[4 * k] = (pcg(2 * k + 1) / 2 ** 32) * (size - 1);
    points[4 * k + 1] = (pcg(2 * k + 2) / 2 ** 32) * (size - 1);
  }
  const input = new THREE.DataTexture(points, side, side, THREE.RGBAFormat, THREE.FloatType);
  input.needsUpdate = true;

  const material = new THREE.ShaderMaterial({
    uniforms: { ...gpu.uniforms, tPoints: { value: input } },
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: /* glsl */ `
      ${gpu.glsl}
      uniform sampler2D tPoints;
      void main() {
        vec2 p = texelFetch(tPoints, ivec2(gl_FragCoord.xy), 0).xy;
        float n = 0.0;
        float r = roughAt(p);
        if (r > 0.0) n = r * fbm(p);
        gl_FragColor = vec4(terrainHeight(p), baseAt(p), n, patchAt(p));
      }
    `
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  const scene = new THREE.Scene();
  scene.add(quad);
  const target = new THREE.WebGLRenderTarget(side, side, { type: THREE.FloatType, format: THREE.RGBAFormat });
  const camera = new THREE.Camera();

  const previous = renderer.getRenderTarget();
  const toneMapping = renderer.toneMapping;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.setRenderTarget(target);
  renderer.render(scene, camera);
  const out = new Float32Array(side * side * 4);
  renderer.readRenderTargetPixels(target, 0, 0, side, side, out);
  renderer.setRenderTarget(previous);
  renderer.toneMapping = toneMapping;

  const worst = { height: 0, base: 0, noise: 0, patch: 0 };
  for (let k = 0; k < side * side; k++) {
    const e = points[4 * k]!;
    const n = points[4 * k + 1]!;
    worst.height = Math.max(worst.height, Math.abs(out[4 * k]! - sampler.height(e, n)));
    worst.base = Math.max(worst.base, Math.abs(out[4 * k + 1]! - sampler.base(e, n)));
    worst.noise = Math.max(worst.noise, Math.abs(out[4 * k + 2]! - sampler.noise(e, n)));
    worst.patch = Math.max(worst.patch, Math.abs(out[4 * k + 3]! - sampler.patch(e, n)));
  }
  target.dispose();
  material.dispose();
  input.dispose();
  return { points: side * side, ...worst };
}
