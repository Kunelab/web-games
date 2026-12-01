/**
 * Driving: the keys (or a gamepad) to the car's pedals and wheel, the camera behind the car or
 * at the driver's eyes (V), and what the dashboard shows.
 *
 * Forward accelerates, back brakes and, held at a standstill, reverses; left and right steer;
 * Space is the handbrake. With a gamepad: the left stick steers, the triggers are throttle and
 * brake, A the handbrake. The mouse looks around once the pointer is taken (a click).
 */
import * as THREE from 'three';

import type { Keymap } from '../keys.ts';
import { Car, type CarInput, type CarWorld } from './car.ts';
import { CarModel } from './car-model.ts';
import { EngineSound } from './engine-sound.ts';

export interface Dashboard {
  /** km/h, forward positive. */
  speed: number;
  gear: string;
  rpm: number;
  surface: string;
  flooded: boolean;
}

export class Driver {
  active = false;
  /** 'chase' behind the car, 'seat' at the driver's eyes. */
  view: 'chase' | 'seat' = 'chase';
  readonly car: Car;
  readonly model = new CarModel();
  readonly sound = new EngineSound();
  /** Whether the car has been put on the map yet. */
  placed = false;
  private readonly input: CarInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  private lookYaw = 0;
  private lookPitch = 0;
  private lookIdle = 0;
  private readonly chase = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();
  private readonly euler = new THREE.Euler();

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly dom: HTMLElement,
    world: CarWorld,
    private readonly keys: Keymap,
    private readonly ground: (x: number, z: number, y?: number) => number
  ) {
    this.car = new Car(world);
    this.model.group.visible = false;
    document.addEventListener('mousemove', (event) => {
      if (!this.active || document.pointerLockElement !== this.dom) return;
      this.lookYaw -= event.movementX * 0.0025;
      this.lookPitch = Math.min(Math.max(this.lookPitch - event.movementY * 0.0025, -0.6), 0.5);
      this.lookIdle = 0;
    });
    this.dom.addEventListener('click', () => {
      if (!this.active) return;
      this.sound.start();
      if (document.pointerLockElement !== this.dom) void this.dom.requestPointerLock?.();
    });
    window.addEventListener('keydown', () => {
      if (this.active) this.sound.start();
    });
  }

  /** Puts the car at world x, z facing `yaw` (0 looks north). */
  place(x: number, z: number, yaw: number): void {
    this.car.place(x, z, yaw);
    this.placed = true;
    this.model.group.visible = true;
    this.model.update(this.car, false, 0);
  }

  enter(): void {
    this.active = true;
    this.lookYaw = 0;
    this.lookPitch = 0;
    this.chase.copy(this.camera.position);
    this.sound.start();
    void this.dom.requestPointerLock?.();
  }

  /** Leaves the car; returns where the driver steps out (world x, z), beside the door. */
  exit(): { x: number; z: number; yaw: number } {
    this.active = false;
    if (document.pointerLockElement === this.dom) document.exitPointerLock();
    const left = this.tmp.set(-1, 0, 0).applyQuaternion(this.car.quaternion);
    const forward = this.tmp2.set(0, 0, -1).applyQuaternion(this.car.quaternion);
    return { x: this.car.position.x + left.x * 1.9, z: this.car.position.z + left.z * 1.9, yaw: Math.atan2(-forward.x, -forward.z) };
  }

  toggleView(): void {
    this.view = this.view === 'chase' ? 'seat' : 'chase';
  }

  /** The car's heading, radians (0 north). */
  get yaw(): number {
    const f = this.tmp.set(0, 0, -1).applyQuaternion(this.car.quaternion);
    return Math.atan2(-f.x, -f.z);
  }

  /** One frame: input, physics (also while parked, so it settles), the model, the camera, sound. */
  update(dt: number, night: number): void {
    const i = this.input;
    if (this.active) this.read(dt);
    else {
      i.throttle = 0;
      i.brake = 1;
      i.steer = 0;
      i.handbrake = true;
    }
    this.car.update(dt, i);
    const braking = this.car.gear < 0 ? i.throttle > 0.05 : i.brake > 0.05;
    this.model.update(this.car, braking, night);
    const slip = Math.max(...this.car.wheels.map((w) => (w.contact ? Math.hypot(w.slipRatio / 0.1, Math.tan(w.slipAngle) / 0.14) : 0)));
    this.sound.update(this.active, this.car.rpm, this.car.gear < 0 ? i.brake : i.throttle, slip);
    if (this.active) this.follow(dt);
  }

  dashboard(): Dashboard {
    const c = this.car;
    const ground = c.wheels.find((w) => w.contact)?.surface.name ?? 'air';
    return { speed: c.speed * 3.6, gear: c.gear < 0 ? 'R' : String(c.gear), rpm: c.rpm, surface: ground, flooded: c.flooded };
  }

  private read(dt: number): void {
    const k = this.keys;
    const i = this.input;
    const pad = navigator.getGamepads?.().find((g) => g && g.connected) ?? null;
    if (pad) {
      const stick = pad.axes[0] ?? 0;
      i.steer = Math.abs(stick) < 0.06 ? 0 : stick;
      i.throttle = pad.buttons[7]?.value ?? 0;
      i.brake = pad.buttons[6]?.value ?? 0;
      i.handbrake = Boolean(pad.buttons[0]?.pressed);
      if (i.throttle + i.brake + Math.abs(i.steer) > 0.02 || i.handbrake) return;
    }
    // Keys press the pedals in a tenth of a second, as a foot would; steering is the car's to rate.
    const ramp = (v: number, target: number, rate: number) => v + Math.min(Math.max(target - v, -rate * dt), rate * dt);
    i.throttle = ramp(i.throttle, k.held('forward') ? 1 : 0, 8);
    i.brake = ramp(i.brake, k.held('back') ? 1 : 0, 10);
    i.steer = Number(k.held('right')) - Number(k.held('left'));
    i.handbrake = k.held('jump');
  }

  private follow(dt: number): void {
    const c = this.car;
    const cam = this.camera;
    this.lookIdle += dt;
    // The mouse's look eases back behind the car after a moment.
    if (this.lookIdle > 1.5) {
      this.lookYaw *= Math.exp(-dt * 2.5);
      this.lookPitch *= Math.exp(-dt * 2.5);
    }
    if (this.view === 'seat') {
      // At the driver's eyes (left-hand drive), looking where the car looks.
      cam.position.copy(this.tmp.set(-0.36, 0.66, -0.1).applyQuaternion(c.quaternion).add(c.position));
      cam.quaternion.copy(c.quaternion).multiply(new THREE.Quaternion().setFromEuler(this.euler.set(this.lookPitch - 0.05, this.lookYaw, 0, 'YXZ')));
      cam.fov = 75;
      cam.updateProjectionMatrix();
      return;
    }
    // Behind and above, following the heading (not the roll or pitch), a little late.
    const yaw = this.yaw + this.lookYaw;
    const back = 6.4;
    const height = 2.1 - this.lookPitch * 4;
    const want = this.tmp.set(c.position.x + Math.sin(yaw) * back, c.position.y + height, c.position.z + Math.cos(yaw) * back);
    want.y = Math.max(want.y, this.ground(want.x, want.z, c.position.y + 1) + 0.6);
    this.chase.lerp(want, 1 - Math.exp(-dt * 7));
    cam.position.copy(this.chase);
    const look = this.tmp2.set(c.position.x - Math.sin(yaw) * 2.5, c.position.y + 0.9, c.position.z - Math.cos(yaw) * 2.5);
    cam.lookAt(look);
    // A wider view as speed rises.
    cam.fov += (66 + Math.min(Math.abs(c.speed) * 0.35, 16) - cam.fov) * Math.min(1, dt * 2);
    cam.updateProjectionMatrix();
  }
}
