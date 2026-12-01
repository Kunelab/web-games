/**
 * The car's look: a compact crossover, built from extruded side profiles (car axes: x right,
 * y up, -z forward, origin at the centre of mass). Its wheels turn, steer and ride the
 * suspension as the simulation says; it casts the sun's shadow.
 */
import * as THREE from 'three';

import { SHADOW_LAYER } from '../sun-shadow.ts';
import type { Car } from './car.ts';

const PAINT = new THREE.Color().setRGB(0.03, 0.32, 0.36, THREE.SRGBColorSpace);

/** A side profile (forward along +u, up along v) extruded across the car's width, centred. */
function profile(points: [number, number][], width: number, bevel: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(points.map(([u, v]) => new THREE.Vector2(u, v)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: width - 2 * bevel, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 4 });
  // Profile u forward → car -z; extrusion along +z → car x, centred.
  g.translate(0, 0, -(width - 2 * bevel) / 2);
  g.rotateY(Math.PI / 2);
  return g;
}

function wheel(material: { tyre: THREE.Material; rim: THREE.Material }): { pivot: THREE.Group; spin: THREE.Group } {
  const pivot = new THREE.Group();
  const spin = new THREE.Group();
  const tyre = new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.33, 0.23, 24), material.tyre);
  tyre.rotation.z = Math.PI / 2;
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.235, 12), material.rim);
  rim.rotation.z = Math.PI / 2;
  spin.add(tyre, rim);
  // Five spokes, so the wheel is seen to turn.
  for (let k = 0; k < 5; k++) {
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.035, 0.32), material.tyre);
    spoke.rotation.x = (k / 5) * Math.PI;
    spin.add(spoke);
  }
  pivot.add(spin);
  return { pivot, spin };
}

export class CarModel {
  readonly group = new THREE.Group();
  private readonly wheels: { pivot: THREE.Group; spin: THREE.Group }[] = [];
  private readonly brakeLights: THREE.MeshStandardMaterial;
  private readonly headLights: THREE.MeshStandardMaterial;

  constructor() {
    const paint = new THREE.MeshStandardMaterial({ color: PAINT, metalness: 0.35, roughness: 0.38 });
    const trim = new THREE.MeshStandardMaterial({ color: 0x151719, roughness: 0.8 });
    const rubber = new THREE.MeshStandardMaterial({ color: 0x2a2b2d, roughness: 0.9 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x0b1418, metalness: 0.2, roughness: 0.12 });
    const rim = new THREE.MeshStandardMaterial({ color: 0xa7adb3, metalness: 0.7, roughness: 0.35 });
    this.headLights = new THREE.MeshStandardMaterial({ color: 0xfff4dd, emissive: 0xfff1d6, emissiveIntensity: 0.4 });
    this.brakeLights = new THREE.MeshStandardMaterial({ color: 0x5a0606, emissive: 0xff1a10, emissiveIntensity: 0.3 });

    // Lower body: bumpers, bonnet, the waistline. Forward is +u here.
    const body = new THREE.Mesh(
      profile(
        [
          [-2.14, -0.18],
          [2.12, -0.18],
          [2.24, 0.02],
          [2.1, 0.2],
          [0.92, 0.32],
          [-1.86, 0.4],
          [-2.17, 0.3]
        ],
        1.78,
        0.06
      ),
      paint
    );
    // The glasshouse, narrower, and its roof.
    const cabin = new THREE.Mesh(
      profile(
        [
          [0.94, 0.3],
          [0.12, 0.9],
          [-1.42, 0.93],
          [-1.9, 0.48],
          [-1.86, 0.38]
        ],
        1.58,
        0.04
      ),
      glass
    );
    const roof = new THREE.Mesh(
      profile(
        [
          [0.2, 0.9],
          [-1.4, 0.93],
          [-1.45, 0.98],
          [0.1, 0.96]
        ],
        1.5,
        0.03
      ),
      paint
    );
    // Black cladding along the sills and the bumpers' lower edge.
    const sills = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.16, 4.3), trim);
    sills.position.set(0, -0.24, 0.02);
    const group = this.group;
    group.add(body, cabin, roof, sills);
    for (const x of [-0.58, 0.58]) {
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.1, 0.06), this.headLights);
      head.position.set(x, 0.22, -2.17);
      const tail = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.1, 0.06), this.brakeLights);
      tail.position.set(x, 0.3, 2.16);
      group.add(head, tail);
    }
    for (let k = 0; k < 4; k++) {
      const w = wheel({ tyre: rubber, rim });
      this.wheels.push(w);
      group.add(w.pivot);
    }
    group.name = 'car';
    group.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.layers.enable(SHADOW_LAYER);
    });
  }

  /** Follows the simulation: body, wheels, lights (`night` 0–1 brightens the headlights). */
  update(car: Car, braking: boolean, night: number): void {
    this.group.position.copy(car.position);
    this.group.quaternion.copy(car.quaternion);
    car.wheels.forEach((w, k) => {
      const m = this.wheels[k]!;
      m.pivot.position.set(w.mount.x, w.mount.y - w.length, w.mount.z);
      m.pivot.rotation.y = -w.steer;
      m.spin.rotation.x = -w.turned;
    });
    this.brakeLights.emissiveIntensity = braking ? 2.5 : 0.25 + night * 0.6;
    this.headLights.emissiveIntensity = 0.3 + night * 2.2;
  }
}
