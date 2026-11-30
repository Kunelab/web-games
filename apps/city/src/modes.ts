/**
 * The three ways to be in the world, and the keys between them: the map view (MapControls),
 * walking (walker.ts) and driving (vehicle/driver.ts). The map view's camera is kept while
 * walking or driving, so going back to the map comes back to the same height and angle, above
 * where the walk or the drive ended.
 */
import * as THREE from 'three';
import type { MapControls } from 'three/addons/controls/MapControls.js';

import type { Hud } from './hud.ts';
import type { Keymap } from './keys.ts';
import type { RoadNetwork } from './terrain/road-network.ts';
import type { Driver } from './vehicle/driver.ts';
import type { Walker } from './walker.ts';

export interface ModeWorld {
  camera: THREE.PerspectiveCamera;
  controls: MapControls;
  hud: Hud;
  keymap: Keymap;
  walker: Walker;
  driver: Driver;
  /** The roads built by hand, as they are now. */
  roads(): RoadNetwork;
  /** Half the area's side: world x, z run from -half to half, the map is the disc of that radius. */
  half: number;
  /** World heights of the ground (walls and decks included) and of the water, at world x, z. */
  ground(x: number, z: number): number;
  water(x: number, z: number): number;
  /** Puts the terrain editor away (walking or driving, its brush has nothing to do). */
  stopEditing(): void;
}

export class Modes {
  private readonly mapView = { position: new THREE.Vector3(), target: new THREE.Vector3(), fov: 50, near: 0.5 };
  private readonly forward = new THREE.Vector3();

  constructor(private readonly w: ModeWorld) {
    window.addEventListener('keydown', (event) => {
      const k = w.keymap;
      if (k.capturing || (event.target as HTMLElement).closest?.('input')) return;
      if (k.is(event, 'walk')) this.toggleWalk();
      else if (k.is(event, 'drive')) this.toggleDrive();
      else if (k.is(event, 'view') && w.driver.active) w.driver.toggleView();
      else if (k.is(event, 'view') && w.walker.active) w.walker.toggleView();
    });
  }

  get mode(): 'map' | 'walk' | 'drive' {
    return this.w.driver.active ? 'drive' : this.w.walker.active ? 'walk' : 'map';
  }

  /** Map to walking (on dry ground: the pivot, or the nearest dry place to it), and back; from the car, to the map. */
  toggleWalk(): void {
    const { walker, driver, camera } = this.w;
    if (driver.active) {
      driver.exit();
      this.backToMap(driver.car.position);
    } else if (walker.active) {
      walker.stop();
      this.backToMap(walker.feet);
    } else {
      const target = this.leaveMap();
      const dry = (x: number, z: number) => this.w.ground(x, z) >= this.w.water(x, z);
      const at = dry(target.x, target.z) ? { x: target.x, z: target.z } : (this.search(target, 3000, 10, dry) ?? target);
      walker.start(at.x, at.z, this.heading());
      camera.fov = 70;
    }
    camera.updateProjectionMatrix();
    this.w.hud.setMode(this.mode);
  }

  /**
   * The car: from the map, it is put on the tarmac nearest the view's pivot; walking, you get in if
   * it is near, else it is brought to your side; driving, you get out beside it.
   */
  toggleDrive(): void {
    const { walker, driver, camera, roads, half } = this.w;
    if (driver.active) {
      const out = driver.exit();
      walker.start(out.x, out.z, out.yaw);
      camera.fov = 70;
    } else {
      if (walker.active) {
        const f = walker.feet;
        if (!driver.placed || Math.hypot(driver.car.position.x - f.x, driver.car.position.z - f.z) >= 6) {
          // Beside the walker, to the right, facing the same way.
          driver.place(f.x + Math.cos(walker.yaw) * 3.5, f.z - Math.sin(walker.yaw) * 3.5, walker.yaw);
        }
        walker.stop();
      } else {
        const target = this.leaveMap();
        // In the nearest lane of a road within 1.5 km, the way it runs; else on the nearest dry ground, never into the sea.
        const lane = this.nearestLane(roads(), target.x + half, half - target.z);
        if (lane) driver.place(lane.e - half, half - lane.n, Math.atan2(-lane.de, lane.dn));
        else {
          const dry = (x: number, z: number) => this.w.ground(x, z) > this.w.water(x, z) + 0.3;
          const at = this.search(target, 5000, 10, dry) ?? target;
          driver.place(at.x, at.z, this.heading());
        }
      }
      driver.enter();
    }
    camera.near = 0.1;
    camera.updateProjectionMatrix();
    this.w.hud.setMode(this.mode);
  }

  /** The middle of the car lane nearest area (e, n) within 1.5 km, and the way it runs (area metres). */
  private nearestLane(network: RoadNetwork, e: number, n: number): { e: number; n: number; de: number; dn: number } | null {
    const at = network.locate(e, n, 1500);
    if (!at) return null;
    const lanes = network.lanes(at.road).filter((l) => l.kind === 'car');
    const lane = lanes.reduce<(typeof lanes)[number] | null>((best, l) => (!best || Math.abs(l.at - at.offset) < Math.abs(best.at - at.offset) ? l : best), null);
    if (!lane) return null;
    // From the road's middle there, out to the lane's.
    const f = network.frame(at.road, at.at);
    return { e: f.e - f.dir.n * lane.at, n: f.n + f.dir.e * lane.at, de: f.dir.e * lane.dir, dn: f.dir.n * lane.dir };
  }

  /** Keeps the map view and hands the camera over; returns its pivot. */
  private leaveMap(): THREE.Vector3 {
    const { camera, controls } = this.w;
    this.mapView.position.copy(camera.position);
    this.mapView.target.copy(controls.target);
    this.mapView.fov = camera.fov;
    this.mapView.near = camera.near;
    controls.enabled = false;
    this.w.stopEditing();
    camera.near = 0.1;
    return controls.target;
  }

  /** The map view again, as it was, above `at`. */
  private backToMap(at: THREE.Vector3): void {
    const { camera, controls } = this.w;
    controls.target.copy(at);
    camera.position.copy(this.mapView.position).sub(this.mapView.target).add(controls.target);
    camera.up.set(0, 1, 0);
    controls.enabled = true;
    camera.fov = this.mapView.fov;
    camera.near = this.mapView.near;
    controls.update();
  }

  /** Which way the camera looks, as a heading (0 north). */
  private heading(): number {
    this.w.camera.getWorldDirection(this.forward);
    return Math.atan2(-this.forward.x, -this.forward.z);
  }

  /** The nearest point to `from` (world x, z) where `ok` holds, in rings `step` metres apart, on the map. */
  private search(from: THREE.Vector3, reach: number, step: number, ok: (x: number, z: number) => boolean): { x: number; z: number } | null {
    for (let r = 0; r <= reach; r += step) {
      for (let a = 0; a < Math.PI * 2; a += step / Math.max(r, step)) {
        const x = from.x + Math.cos(a) * r;
        const z = from.z + Math.sin(a) * r;
        if (Math.hypot(x, z) < this.w.half - 10 && ok(x, z)) return { x, z };
      }
    }
    return null;
  }
}
