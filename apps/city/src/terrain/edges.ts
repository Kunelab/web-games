/**
 * The map's rim as a wall, so it reads as a disc cut out of the coast: earth from the ground down
 * to a floor, and water from the ground up to the tide where the sea reaches the cut.
 */
import * as THREE from 'three';

import { NO_BODY } from './format.ts';
import type { HeightLayers, TerrainSampler } from './height.ts';

const FLOOR = -45;
const STEP = 2;

export class AreaEdges {
  readonly group = new THREE.Group();
  private readonly earth: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private readonly water: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  /** Perimeter samples as area coordinates, then the ground height at each. */
  private readonly perimeter: { e: number; n: number }[] = [];
  private ground = new Float32Array(0);

  /** `look` gives the tide and the relief, which the water's shader reads itself. */
  constructor(
    private readonly sampler: TerrainSampler,
    look: { uWaterLevel: THREE.IUniform<number>; uRelief: THREE.IUniform<number> }
  ) {
    // Round the disc the map is (centred in the stored square, touching its sides), closed.
    const r = sampler.size / 2;
    const steps = Math.round((2 * Math.PI * r) / STEP);
    const inside = sampler.size - 0.01;
    for (let k = 0; k <= steps; k++) {
      const a = (k / steps) * 2 * Math.PI;
      this.perimeter.push({ e: Math.min(r + r * Math.cos(a), inside), n: Math.min(r + r * Math.sin(a), inside) });
    }
    const count = this.perimeter.length * 2;
    const strip = () => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
      const index: number[] = [];
      for (let k = 0; k + 1 < this.perimeter.length; k++) {
        const a = 2 * k;
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
      g.setIndex(index);
      return g;
    };
    const earth = strip();
    // Earth: light at the ground, dark at the floor; set once.
    const colour = new Float32Array(count * 3);
    const top = new THREE.Color(0x6b5a45);
    const bottom = new THREE.Color(0x2a221b);
    for (let k = 0; k < this.perimeter.length; k++) {
      colour.set([top.r, top.g, top.b], 6 * k);
      colour.set([bottom.r, bottom.g, bottom.b], 6 * k + 3);
    }
    earth.setAttribute('color', new THREE.BufferAttribute(colour, 3));
    this.earth = new THREE.Mesh(earth, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));

    // Water: each vertex knows its ground, the level the sea must pass to reach it and the still
    // water's level there; the shader puts the surface where the tide stands, so a new tide
    // costs nothing here.
    const water = strip();
    const spill = new Float32Array(count);
    const body = new Float32Array(count);
    const upper = new Float32Array(count);
    this.perimeter.forEach((p, k) => {
      spill[2 * k] = spill[2 * k + 1] = sampler.spill(p.e, p.n);
      body[2 * k] = body[2 * k + 1] = sampler.bodyLevel(p.e, p.n);
      upper[2 * k] = 1;
    });
    water.setAttribute('aSpill', new THREE.BufferAttribute(spill, 1));
    water.setAttribute('aBody', new THREE.BufferAttribute(body, 1));
    water.setAttribute('aUpper', new THREE.BufferAttribute(upper, 1));
    water.setAttribute('aGround', new THREE.BufferAttribute(new Float32Array(count), 1));
    this.water = new THREE.Mesh(
      water,
      new THREE.ShaderMaterial({
        uniforms: { uWaterLevel: look.uWaterLevel, uRelief: look.uRelief },
        side: THREE.DoubleSide,
        transparent: true,
        depthWrite: false,
        vertexShader: /* glsl */ `
          uniform float uWaterLevel;
          uniform float uRelief;
          attribute float aGround;
          attribute float aSpill;
          attribute float aBody;
          attribute float aUpper;
          varying float vUpper;
          void main() {
            float top = aBody > ${NO_BODY.toFixed(1)} ? max(aBody, aGround) : uWaterLevel > aSpill ? max(uWaterLevel, aGround) : aGround;
            vUpper = aUpper;
            vec3 p = vec3(position.x, (aUpper > 0.5 ? top : aGround) * uRelief, position.z);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          varying float vUpper;
          void main() {
            vec3 surface = vec3(0.046, 0.066, 0.05);
            vec3 below = vec3(0.012, 0.016, 0.012);
            gl_FragColor = vec4(mix(below, surface, vUpper), 0.8);
            #include <colorspace_fragment>
          }
        `
      })
    );
    this.earth.frustumCulled = false;
    this.water.frustumCulled = false;
    this.group.add(this.earth, this.water);
  }

  /** Re-reads the ground: after a layer is switched on or off, an edit, or the relief scale changes. */
  setLayers(layers: HeightLayers, relief: number): void {
    this.ground = new Float32Array(this.perimeter.length);
    this.perimeter.forEach((p, k) => {
      this.ground[k] = this.sampler.height(p.e, p.n, layers);
    });
    const half = this.sampler.size / 2;
    const pos = this.earth.geometry.getAttribute('position') as THREE.BufferAttribute;
    const wpos = this.water.geometry.getAttribute('position') as THREE.BufferAttribute;
    const ground = this.water.geometry.getAttribute('aGround') as THREE.BufferAttribute;
    this.perimeter.forEach((p, k) => {
      const g = this.ground[k]!;
      pos.setXYZ(2 * k, p.e - half, g * relief, half - p.n);
      pos.setXYZ(2 * k + 1, p.e - half, Math.min(FLOOR, g * relief - 5), half - p.n);
      wpos.setXYZ(2 * k, p.e - half, 0, half - p.n);
      wpos.setXYZ(2 * k + 1, p.e - half, 0, half - p.n);
      ground.setX(2 * k, g);
      ground.setX(2 * k + 1, g);
    });
    pos.needsUpdate = true;
    wpos.needsUpdate = true;
    ground.needsUpdate = true;
  }
}
