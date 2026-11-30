/**
 * Walking the ground as a person: first person, or from behind the character (V).
 *
 * Mouse look (the pointer is captured on a click; Escape lets it go), WASD or the arrows to move,
 * Shift to run, Ctrl to sprint across the map, Space to jump. Gravity holds the feet to the
 * ground the physics reads (the same height function the GPU draws); a step over half a metre
 * (a quay wall, a cliff) cannot be climbed; deeper than the chest, the walker swims at the
 * surface. Solid things (the tower, the tree) block the way.
 */
import * as THREE from 'three';

import type { Keymap } from './keys.ts';
import { createPerson } from './scale.ts';

export interface WalkWorld {
  /** The ground's height (world y) under world x, z. */
  /** The ground's height at world x, z; for a point at height `y`, inside a tunnel, its floor. */
  ground(x: number, z: number, y?: number): number;
  /** The water's surface (world y) over world x, z, or -Infinity where there is none. */
  water(x: number, z: number): number;
  /** Boxes that cannot be walked into: centre and half sizes, world x, z. */
  obstacles(): { x: number; z: number; hx: number; hz: number }[];
  /** Whether a world x, z is on the map. */
  inside(x: number, z: number): boolean;
}

const EYE = 1.62;
const WALK = 1.5;
const RUN = 5.5;
const SPRINT = 30;
const SWIM = 1.1;
const JUMP = 4.4;
const GRAVITY = 9.81;
/** The highest step the feet take without a jump. */
const STEP = 0.55;
/** Deeper than this the walker swims. */
const SWIM_DEPTH = 1.3;
const RADIUS = 0.3;

export class Walker {
  active = false;
  thirdPerson = false;
  readonly feet = new THREE.Vector3();
  yaw = 0;
  pitch = 0;
  swimming = false;
  private vy = 0;
  private onGround = true;
  private stride = 0;
  readonly body: THREE.Group;
  private readonly limbs: THREE.Group[];

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly dom: HTMLElement,
    private readonly world: WalkWorld,
    private readonly keys: Keymap
  ) {
    this.body = createPerson();
    this.body.name = 'walker';
    this.body.visible = false;
    this.limbs = this.body.userData.limbs as THREE.Group[];
    document.addEventListener('mousemove', (event) => {
      if (!this.active || document.pointerLockElement !== this.dom) return;
      this.yaw -= event.movementX * 0.0022;
      this.pitch = Math.min(Math.max(this.pitch - event.movementY * 0.0022, -1.5), 1.5);
    });
    this.dom.addEventListener('click', () => {
      if (this.active && document.pointerLockElement !== this.dom) void this.dom.requestPointerLock();
    });
  }

  /** The water's surface over world x, z, or -Infinity. */
  waterAt(x: number, z: number): number {
    return this.world.water(x, z);
  }

  /** Stands the walker at world x, z, facing `yaw` (radians, 0 looks north). */
  start(x: number, z: number, yaw: number): void {
    this.feet.set(x, this.world.ground(x, z), z);
    this.yaw = yaw;
    this.pitch = 0;
    this.vy = 0;
    this.active = true;
    this.body.visible = this.thirdPerson;
    void this.dom.requestPointerLock?.();
  }

  stop(): void {
    this.active = false;
    this.body.visible = false;
    if (document.pointerLockElement === this.dom) document.exitPointerLock();
  }

  toggleView(): void {
    this.thirdPerson = !this.thirdPerson;
    this.body.visible = this.active && this.thirdPerson;
  }

  update(dt: number): void {
    if (!this.active) return;
    const k = this.keys;
    const ahead = Number(k.held('forward')) - Number(k.held('back'));
    const side = Number(k.held('right')) - Number(k.held('left'));
    const water = this.world.water(this.feet.x, this.feet.z);
    const ground = this.world.ground(this.feet.x, this.feet.z, this.feet.y + 0.5);
    this.swimming = water - ground > SWIM_DEPTH && this.feet.y < water - SWIM_DEPTH + 0.2;
    const speed = this.swimming ? SWIM : k.held('sprint') ? SPRINT : k.held('run') ? RUN : WALK;

    // Where the feet want to go, then whether they can.
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    let dx = (fx * ahead + -fz * side) * speed * dt;
    let dz = (fz * ahead + fx * side) * speed * dt;
    const length = Math.hypot(dx, dz);
    if (length > speed * dt) {
      dx *= (speed * dt) / length;
      dz *= (speed * dt) / length;
    }
    const moved = this.tryMove(dx, dz) || this.tryMove(dx, 0) || this.tryMove(0, dz);
    if (moved && this.onGround) this.stride += Math.hypot(dx, dz);

    // Up and down: swimming holds the head above the water; otherwise gravity and the ground.
    const under = this.world.ground(this.feet.x, this.feet.z, this.feet.y + 0.5);
    const surface = this.world.water(this.feet.x, this.feet.z);
    if (surface - under > SWIM_DEPTH && this.feet.y <= surface - SWIM_DEPTH + 0.2) {
      this.feet.y += (surface - SWIM_DEPTH - this.feet.y) * Math.min(1, dt * 4);
      this.vy = 0;
      this.onGround = false;
    } else {
      if (this.onGround && k.held('jump')) {
        this.vy = JUMP;
        this.onGround = false;
      }
      this.vy -= GRAVITY * dt;
      this.feet.y += this.vy * dt;
      if (this.feet.y <= under) {
        this.feet.y = under;
        this.vy = 0;
        this.onGround = true;
      } else if (this.feet.y - under > 0.05) {
        this.onGround = false;
      }
    }

    // The camera: at the eyes, or behind and above the character.
    const head = new THREE.Vector3(this.feet.x, this.feet.y + EYE, this.feet.z);
    if (this.thirdPerson) {
      const back = 4.5;
      const cx = head.x - fx * back * Math.cos(this.pitch);
      const cz = head.z - fz * back * Math.cos(this.pitch);
      const cy = Math.max(head.y - back * Math.sin(this.pitch) + 0.6, this.world.ground(cx, cz, head.y) + 0.5);
      this.camera.position.set(cx, cy, cz);
      this.camera.lookAt(head);
    } else {
      this.camera.position.copy(head);
      this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    }

    // The character: turned with the view, legs and arms swinging with the stride.
    this.body.position.copy(this.feet);
    this.body.rotation.set(0, this.yaw, 0);
    const swing = moved && !this.swimming ? Math.sin(this.stride * (speed > WALK ? 2.2 : 3.2)) * (speed > WALK ? 0.7 : 0.45) : 0;
    const [leftLeg, rightLeg, leftArm, rightArm] = this.limbs;
    leftLeg!.rotation.x += (swing - leftLeg!.rotation.x) * Math.min(1, dt * 12);
    rightLeg!.rotation.x += (-swing - rightLeg!.rotation.x) * Math.min(1, dt * 12);
    leftArm!.rotation.x += (-swing * 0.8 - leftArm!.rotation.x) * Math.min(1, dt * 12);
    rightArm!.rotation.x += (swing * 0.8 - rightArm!.rotation.x) * Math.min(1, dt * 12);
  }

  /** Moves the feet if the way is open: on the map, outside solid things, and no step too high. */
  private tryMove(dx: number, dz: number): boolean {
    if (dx === 0 && dz === 0) return false;
    const x = this.feet.x + dx;
    const z = this.feet.z + dz;
    if (!this.world.inside(x, z)) return false;
    for (const o of this.world.obstacles()) {
      if (Math.abs(x - o.x) < o.hx + RADIUS && Math.abs(z - o.z) < o.hz + RADIUS) return false;
    }
    const ground = this.world.ground(x, z, this.feet.y + 0.5);
    const water = this.world.water(x, z);
    const climbing = water - ground > SWIM_DEPTH ? false : ground - this.feet.y > STEP;
    if (climbing && this.onGround) return false;
    if (this.swimming && ground - this.feet.y > STEP && water - ground <= SWIM_DEPTH) {
      // Out of the water only where the bank is low.
      if (ground > water + STEP) return false;
    }
    this.feet.x = x;
    this.feet.z = z;
    return true;
  }
}
