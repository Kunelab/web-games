/**
 * A car, simulated: a rigid body on four wheels, stepped at 240 Hz.
 *
 * - Suspension: each wheel hangs on a spring and damper along the body's down axis, its ray cast
 *   onto the ground (terrain, wall tops, decks); anti-roll bars tie the two wheels of an axle, and
 *   a bump stop ends the travel.
 * - Tyres: the longitudinal slip ratio and the slip angle, each over its peak, make one combined
 *   slip whose Pacejka-shaped curve gives the force, shared between the two directions (a tyre
 *   pushed to its limit one way has less the other: drifts and wheelspin come from this). The
 *   grip scales with the load, a little less than in proportion, and with the surface under the
 *   wheel: tarmac, gravel, earth, grass, sand and mud, rock, concrete, wet or dry.
 * - Wheels spin: drive torque in, brake torque and the tyre's own force out; ABS keeps a braked
 *   wheel near its peak slip; the handbrake locks the rear.
 * - Drivetrain: an engine torque curve, six gears and reverse, an automatic box with a short
 *   torque cut on each shift, the clutch slipping below 1,500 rpm; all-wheel drive, 40 % front;
 *   traction control easing the torque when a driven wheel spins past its peak slip.
 * - Air drag; rolling resistance by surface; buoyancy and drag in water, where a drowned engine
 *   stalls.
 * - The body's corners and bumpers push off the ground and walls they hit.
 *
 * World axes are three.js's (y up). The car's own: x right, y up, -z forward.
 */
import * as THREE from 'three';

export interface Surface {
  name: string;
  /** Peak friction coefficient. */
  grip: number;
  /** Rolling resistance coefficient. */
  roll: number;
}

export interface CarWorld {
  /** Ground height (world y) at world x, z: terrain, wall tops and decks. */
  /** The ground's height at world x, z; for a point at height `y`, inside a tunnel, its floor. */
  ground(x: number, z: number, y?: number): number;
  /** Water surface (world y) at world x, z, or -Infinity. */
  water(x: number, z: number): number;
  /** What the ground at world x, z is made of. */
  surface(x: number, z: number): Surface;
  /** Boxes that cannot be driven into: centre and half sizes, world x, z. */
  obstacles(): { x: number; z: number; hx: number; hz: number }[];
  /** Whether world x, z is on the map. */
  inside(x: number, z: number): boolean;
}

export interface CarInput {
  /** 0–1 each. */
  throttle: number;
  brake: number;
  /** -1 full left to 1 full right. */
  steer: number;
  handbrake: boolean;
}

const MASS = 1450;
/** Inertia about the car's x (pitch), y (yaw) and z (roll) axes, kg m². */
const INERTIA = new THREE.Vector3(2200, 2500, 620);
const GRAVITY = 9.81;
const STEP = 1 / 240;

const WHEEL_RADIUS = 0.33;
const WHEEL_INERTIA = 1.2;
/** The engine's and gearbox's own inertia, kg m²: each wheel drags its share round, times the gearing squared. */
const ENGINE_INERTIA = 0.2;
const REST = 0.36;
const TRAVEL = 0.3;
const TRACK = 0.79;
/** Axles along z from the centre of mass (forward is -z): 56 % of the weight on the front. */
const FRONT_Z = -1.15;
const REAR_Z = 1.45;
const MOUNT_Y = -0.05;
const SPRING = [44000, 40000];
const BUMP = [3400, 3000];
const REBOUND = [5200, 4600];
const ANTI_ROLL = [16000, 9000];

/** Peak slip ratio and slip angle (rad); the curve's shape past them. */
const PEAK_RATIO = 0.1;
const PEAK_ANGLE = 0.14;
const PACEJKA = { B: 1.4, C: 1.65, E: 0.3 };

const IDLE = 850;
const REDLINE = 6600;
/** Engine torque, N m, every 1,000 rpm from 0. */
const TORQUE = [140, 185, 245, 275, 290, 282, 255, 215];
const GEARS = [3.6, 2.19, 1.52, 1.16, 0.92, 0.75];
const REVERSE = 3.4;
const FINAL = 4.06;
const EFFICIENCY = 0.88;
const SHIFT_TIME = 0.28;
/** Seconds in a gear before the box will shift down again. */
const DWELL = 0.8;
const FRONT_SHARE = 0.4;
const BRAKE = [2600, 1500];
const HANDBRAKE = 3200;
const MAX_STEER = 0.58;
const STEER_RATE = 2.4;
/** Drag area: ½ ρ Cd A. */
const DRAG = 0.5 * 1.2 * 0.34 * 2.25;
/** The body's corners and bumpers, for collisions (car axes, from the centre of mass). */
const HULL: [number, number, number][] = [];
for (const x of [-0.88, 0.88]) for (const z of [-2.2, 2.15]) for (const y of [-0.32, 0.95]) HULL.push([x, y, z]);
HULL.push([0, -0.32, -2.25], [0, -0.32, 2.2], [0, 0.25, -2.3], [0, 0.25, 2.25], [-0.9, 0.2, 0], [0.9, 0.2, 0]);

export class Wheel {
  /** Suspension mount, car axes. */
  readonly mount: THREE.Vector3;
  readonly front: boolean;
  /** Spring length now (mount to wheel centre), metres. */
  length = REST;
  /** Spin, rad/s; angle turned so far, rad; steering angle, rad. */
  spin = 0;
  turned = 0;
  steer = 0;
  contact = false;
  load = 0;
  /** Drive torque at the wheel, N m; the drivetrain's inertia it carries while the clutch is in. */
  drive = 0;
  inertia = WHEEL_INERTIA;
  /** Slip ratio and angle, for sound and smoke; how fast the tread slides over the ground, m/s. */
  slipRatio = 0;
  slipSpeed = 0;
  groundSpeed = 0;
  slipAngle = 0;
  surface: Surface = { name: 'air', grip: 0, roll: 0 };
  private previousLength = REST;

  constructor(x: number, z: number) {
    this.mount = new THREE.Vector3(x, MOUNT_Y, z);
    this.front = z < 0;
  }

  get compression(): number {
    return REST - this.length;
  }

  /** Remembers the length the step began with, for the damper. */
  begin(): void {
    this.previousLength = this.length;
  }

  rate(dt: number): number {
    return (this.previousLength - this.length) / dt;
  }
}

const v3 = () => new THREE.Vector3();

export class Car {
  readonly position = new THREE.Vector3();
  readonly quaternion = new THREE.Quaternion();
  readonly velocity = new THREE.Vector3();
  readonly angular = new THREE.Vector3();
  readonly wheels = [new Wheel(-TRACK, FRONT_Z), new Wheel(TRACK, FRONT_Z), new Wheel(-TRACK, REAR_Z), new Wheel(TRACK, REAR_Z)];
  gear = 1;
  rpm = IDLE;
  /** Shift in progress: seconds left of the torque cut; seconds since the last shift. */
  shifting = 0;
  private sinceShift = 0;
  /** The engine drowned. */
  flooded = false;
  /** Seconds since the car stood still with the brake held, for engaging reverse. */
  private stopped = 0;
  /** Engine torque at the flywheel last step, for sound. */
  load = 0;
  /** Traction control's share of the torque it lets through, 0–1. */
  traction = 1;
  private steer = 0;
  private remainder = 0;

  // Scratch vectors: the step makes none.
  private readonly up = v3();
  private readonly forward = v3();
  private readonly right = v3();
  private readonly force = v3();
  private readonly torque = v3();
  private readonly tmp = v3();
  private readonly tmp2 = v3();
  private readonly at = v3();
  private readonly normal = v3();
  private readonly wf = v3();
  private readonly ws = v3();
  private readonly inverseInertia = new THREE.Matrix3();
  private readonly rotation = new THREE.Matrix3();
  private readonly rotationT = new THREE.Matrix3();
  private readonly m4 = new THREE.Matrix4();
  private readonly spinQ = new THREE.Quaternion();
  private static readonly BODY_INVERSE = new THREE.Matrix3().set(1 / INERTIA.x, 0, 0, 0, 1 / INERTIA.y, 0, 0, 0, 1 / INERTIA.z);

  constructor(private readonly world: CarWorld) {}

  /** Puts the car down at world x, z, facing `yaw` (radians, 0 looks north, -z), at rest. */
  place(x: number, z: number, yaw: number): void {
    this.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    // Ride height at rest: the springs carrying the car's weight.
    const sag = (MASS * GRAVITY) / 4 / ((SPRING[0]! + SPRING[1]!) / 2);
    let ground = -Infinity;
    for (const w of this.wheels) {
      const p = this.tmp.copy(w.mount).applyQuaternion(this.quaternion);
      ground = Math.max(ground, this.world.ground(x + p.x, z + p.z));
    }
    this.position.set(x, ground + WHEEL_RADIUS + REST - sag - MOUNT_Y + 0.05, z);
    this.velocity.set(0, 0, 0);
    this.angular.set(0, 0, 0);
    for (const w of this.wheels) {
      w.spin = 0;
      w.length = REST - sag;
    }
    this.gear = 1;
    this.flooded = false;
  }

  /** Speed along the car's forward axis, m/s (negative backing up). */
  get speed(): number {
    return -this.velocity.dot(this.tmp2.set(0, 0, 1).applyQuaternion(this.quaternion));
  }

  /** Advances the simulation by `dt` seconds of game time, in fixed steps. */
  update(dt: number, input: CarInput): void {
    this.remainder += Math.min(dt, 0.1);
    while (this.remainder >= STEP) {
      this.step(STEP, input);
      this.remainder -= STEP;
    }
  }

  private step(dt: number, input: CarInput): void {
    const q = this.quaternion;
    this.up.set(0, 1, 0).applyQuaternion(q);
    this.forward.set(0, 0, -1).applyQuaternion(q);
    this.right.set(1, 0, 0).applyQuaternion(q);
    this.force.set(0, -MASS * GRAVITY, 0);
    this.torque.set(0, 0, 0);
    // World inverse inertia: R I⁻¹ Rᵀ.
    this.rotation.setFromMatrix4(this.m4.makeRotationFromQuaternion(q));
    this.rotationT.copy(this.rotation).transpose();
    this.inverseInertia.copy(this.rotation).multiply(Car.BODY_INVERSE).multiply(this.rotationT);

    const speed = this.speed;
    this.drivetrain(dt, input, speed);
    this.steering(dt, input, speed);

    // Suspension: where each wheel's ray meets the ground.
    for (const w of this.wheels) {
      w.begin();
      const mount = this.at.copy(w.mount).applyQuaternion(q).add(this.position);
      const reach = REST + WHEEL_RADIUS;
      const hit = this.cast(mount, reach);
      if (hit === null) {
        w.contact = false;
        w.length = Math.min(REST, w.length + dt * 4);
        w.load = 0;
        continue;
      }
      w.contact = true;
      w.length = Math.max(hit - WHEEL_RADIUS, REST - TRAVEL);
    }
    // Spring, damper, bump stop and anti-roll bars: the load each wheel carries.
    this.wheels.forEach((w, k) => {
      if (!w.contact) return;
      const axle = w.front ? 0 : 1;
      const other = this.wheels[k ^ 1]!;
      const rate = w.rate(dt);
      let f = SPRING[axle]! * w.compression + (rate > 0 ? BUMP[axle]! : REBOUND[axle]!) * rate;
      f += ANTI_ROLL[axle]! * (w.compression - (other.contact ? other.compression : 0));
      if (w.compression > TRAVEL - 0.03) f += 250000 * (w.compression - (TRAVEL - 0.03));
      w.load = Math.max(f, 0);
    });

    // Tyres.
    for (const w of this.wheels) this.tyre(w, dt, input);

    // Air.
    const v = this.velocity;
    this.force.addScaledVector(v, -DRAG * v.length());

    // Water: buoyancy up to most of the weight (a car sinks, slowly), and drag.
    const surface = this.world.water(this.position.x, this.position.z);
    const depth = surface - (this.position.y - 0.5);
    if (depth > 0) {
      const sub = Math.min(depth / 1.4, 1);
      this.force.y += MASS * GRAVITY * 0.92 * sub;
      this.force.addScaledVector(v, -sub * (900 + 260 * v.length()));
      this.angular.multiplyScalar(1 - Math.min(1, dt * 2 * sub));
      if (surface > this.position.y + 0.35) this.flooded = true;
    }

    // Integrate (semi-implicit Euler).
    this.velocity.addScaledVector(this.force, dt / MASS);
    this.angular.add(this.tmp.copy(this.torque).applyMatrix3(this.inverseInertia).multiplyScalar(dt));
    this.position.addScaledVector(this.velocity, dt);
    const w = this.angular;
    const spin = this.spinQ.set(w.x * dt * 0.5, w.y * dt * 0.5, w.z * dt * 0.5, 0).multiply(q);
    q.set(q.x + spin.x, q.y + spin.y, q.z + spin.z, q.w + spin.w).normalize();

    this.collide();
  }

  /** How far down the body's axis from `from` the ground is, within `reach`; null if further. */
  private cast(from: THREE.Vector3, reach: number): number | null {
    const down = this.tmp.copy(this.up).negate();
    const below = (t: number) => from.y + down.y * t - this.world.ground(from.x + down.x * t, from.z + down.z * t, from.y + down.y * t);
    if (below(0) <= 0) return 0;
    let a = 0;
    let found = -1;
    for (let k = 1; k <= 6; k++) {
      const t = (reach * k) / 6;
      if (below(t) <= 0) {
        found = t;
        break;
      }
      a = t;
    }
    if (found < 0) return null;
    let b = found;
    for (let k = 0; k < 6; k++) {
      const m = (a + b) / 2;
      if (below(m) <= 0) b = m;
      else a = m;
    }
    return (a + b) / 2;
  }

  /** Unit normal of the ground at world x, z, into `out`. */
  private groundNormal(x: number, z: number, out: THREE.Vector3, y?: number): THREE.Vector3 {
    const d = 0.3;
    const g = this.world;
    return out.set(g.ground(x - d, z, y) - g.ground(x + d, z, y), 2 * d, g.ground(x, z - d, y) - g.ground(x, z + d, y)).normalize();
  }

  private steering(dt: number, input: CarInput, speed: number): void {
    // Less lock as speed rises, as a driver gives at speed.
    const limit = MAX_STEER / (1 + Math.abs(speed) / 18);
    const target = input.steer * limit;
    const rate = STEER_RATE * (input.steer === 0 ? 1.4 : 1);
    this.steer += Math.min(Math.max(target - this.steer, -rate * dt), rate * dt);
    // Ackermann: the inner wheel turns more.
    const L = REAR_Z - FRONT_Z;
    const s = this.steer;
    if (Math.abs(s) < 1e-4) {
      this.wheels[0]!.steer = this.wheels[1]!.steer = 0;
    } else {
      const radius = L / Math.tan(Math.abs(s));
      const inner = Math.atan(L / (radius - TRACK)) * Math.sign(s);
      const outer = Math.atan(L / (radius + TRACK)) * Math.sign(s);
      // Steering right (s > 0) turns towards +x: the right wheel is inner.
      this.wheels[0]!.steer = s > 0 ? outer : inner;
      this.wheels[1]!.steer = s > 0 ? inner : outer;
    }
  }

  private drivetrain(dt: number, input: CarInput, speed: number): void {
    // Brake held at a standstill engages reverse; throttle from reverse at a standstill, first.
    if (Math.abs(speed) < 0.6 && input.brake > 0.1 && input.throttle < 0.05) this.stopped += dt;
    else this.stopped = 0;
    if (this.gear > 0 && this.stopped > 0.35) this.gear = -1;
    if (this.gear < 0 && Math.abs(speed) < 0.6 && input.throttle > 0.1) this.gear = 1;

    const ratio = this.gear < 0 ? -REVERSE * FINAL : GEARS[this.gear - 1]! * FINAL;
    const driven = (this.wheels[0]!.spin + this.wheels[1]!.spin) * FRONT_SHARE * 0.5 + (this.wheels[2]!.spin + this.wheels[3]!.spin) * (1 - FRONT_SHARE) * 0.5;
    const wheelRpm = (driven * ratio * 60) / (2 * Math.PI);
    // In reverse the pedals swap: back is the throttle, forward the brake.
    const pedal = this.gear < 0 ? input.brake : input.throttle;
    // The clutch slips below 1,500 rpm: the engine holds its revs and lets the torque through.
    const slipping = wheelRpm < 1500;
    const target = slipping ? Math.max(IDLE + pedal * 2200, wheelRpm) : wheelRpm;
    this.rpm += (Math.max(target, IDLE) - this.rpm) * Math.min(1, dt * (slipping ? 8 : 40));

    // Automatic box. It shifts on the revs the road speed gives, not the driven wheels': a wheel
    // spinning on grass or in the air would shift it up, and once it grips again, straight back
    // down (a 2-3-2 hunt). It shifts down only where the lower gear lands well under the shift
    // up, and not within DWELL of a shift unless the engine is about to stall.
    this.sinceShift += dt;
    if (this.shifting > 0) this.shifting -= dt;
    else if (this.gear > 0) {
      const roadRpm = ((Math.abs(speed) / WHEEL_RADIUS) * GEARS[this.gear - 1]! * FINAL * 60) / (2 * Math.PI);
      const up = pedal > 0.6 ? 6200 : 4200;
      // Floored under 4,500 rpm, it kicks down for power; otherwise only when the revs sag.
      const down = pedal > 0.8 ? 4500 : 1900;
      const lower = this.gear > 1 ? (roadRpm * GEARS[this.gear - 2]!) / GEARS[this.gear - 1]! : Infinity;
      if (roadRpm > up && this.gear < GEARS.length) this.shift(this.gear + 1);
      else if (this.gear > 1 && roadRpm < down && lower < up - 700 && (this.sinceShift > DWELL || roadRpm < 1200)) this.shift(this.gear - 1);
    }

    const k = Math.min(this.rpm / 1000, TORQUE.length - 1.001);
    const curve = TORQUE[Math.floor(k)]! + (TORQUE[Math.ceil(k)]! - TORQUE[Math.floor(k)]!) * (k - Math.floor(k));
    let engine = pedal * curve;
    if (this.rpm > REDLINE) engine = 0;
    // Off the throttle the engine brakes.
    engine -= (1 - pedal) * (12 + this.rpm * 0.006);
    if (this.flooded) engine = 0;
    if (this.shifting > 0) engine = 0;
    // Traction control: a driven wheel whose tread slides faster than its peak slip allows (and
    // than 0.8 m/s, so a launch is not choked) has the torque eased off, quickly, and given back
    // slowly.
    const direction = Math.sign(ratio);
    let excess = 0;
    for (const w of this.wheels) {
      if (!w.contact) continue;
      const allowed = Math.max(PEAK_RATIO * 1.5 * Math.abs(w.groundSpeed), 0.8);
      excess = Math.max(excess, (w.slipSpeed * direction - allowed) / 1.5);
    }
    const want = 1 - Math.min(Math.max(excess, 0), 0.85);
    this.traction += (want - this.traction) * Math.min(1, dt * (want < this.traction ? 30 : 4));
    if (engine > 0) engine *= this.traction;
    this.load = engine;
    const atWheels = engine * ratio * EFFICIENCY;
    const front = (atWheels * FRONT_SHARE) / 2;
    const rear = (atWheels * (1 - FRONT_SHARE)) / 2;
    // With the clutch in, each wheel turns its share of the engine: at 14:1 in first, ten times its own inertia.
    const engaged = !slipping && this.shifting <= 0;
    this.wheels.forEach((w, i) => {
      w.drive = i < 2 ? front : rear;
      const share = (i < 2 ? FRONT_SHARE : 1 - FRONT_SHARE) / 2;
      w.inertia = WHEEL_INERTIA + (engaged ? ENGINE_INERTIA * ratio * ratio * share : 0);
    });
  }

  private shift(gear: number): void {
    this.gear = gear;
    this.shifting = SHIFT_TIME;
    this.sinceShift = 0;
  }

  private tyre(w: Wheel, dt: number, input: CarInput): void {
    const drive = w.drive;
    const forwardPedal = this.gear < 0 ? input.throttle : input.brake;
    let brake = forwardPedal * (w.front ? BRAKE[0]! : BRAKE[1]!);
    if (input.handbrake && !w.front) brake = Math.max(brake, HANDBRAKE);

    if (!w.contact || w.load <= 0) {
      // In the air: the wheel spins up or down on its own.
      w.spin += ((drive - Math.sign(w.spin) * brake) / w.inertia) * dt;
      if (brake > 0 && Math.abs(w.spin) < (brake / w.inertia) * dt) w.spin = 0;
      w.turned += w.spin * dt;
      return;
    }
    const q = this.quaternion;
    // Contact point, and the wheel's heading on the ground.
    const contact = this.at.copy(w.mount).applyQuaternion(q).add(this.position).addScaledVector(this.up, -(w.length + WHEEL_RADIUS));
    const n = this.groundNormal(contact.x, contact.z, this.normal, contact.y + 0.5);
    this.wf.copy(this.forward).applyAxisAngle(this.up, -w.steer);
    this.wf.addScaledVector(n, -this.wf.dot(n)).normalize();
    this.ws.crossVectors(this.wf, n).normalize(); // to the right of the wheel's heading

    // Velocity of the ground point of the body: v + ω × r.
    const rel = this.tmp.subVectors(contact, this.position);
    const pv = this.tmp2.crossVectors(this.angular, rel).add(this.velocity);
    const vLong = pv.dot(this.wf);
    const vLat = pv.dot(this.ws);

    const surface = this.world.surface(contact.x, contact.z);
    w.surface = surface;
    // Grip falls a little short of the load: a heavier tyre grips less per newton.
    const mu = surface.grip * (1 - 0.08 * (w.load / 3600 - 1));

    // Wheel spin: brake torque that would stop it this step, at most.
    const wheelSpeed = w.spin * WHEEL_RADIUS;
    const denom = Math.max(Math.abs(vLong), 3);
    let ratio = (wheelSpeed - vLong) / denom;
    const angle = Math.atan2(vLat, Math.max(Math.abs(vLong), 0.5));
    // ABS: a front wheel braking past its peak slip has its brake eased.
    if (!input.handbrake && brake > 0 && ratio < -PEAK_RATIO * 1.3) brake *= 0.3;
    const sx = ratio / PEAK_RATIO;
    const sy = Math.tan(Math.max(Math.min(angle, 1.4), -1.4)) / Math.tan(PEAK_ANGLE);
    const s = Math.hypot(sx, sy);
    const { B, C, E } = PACEJKA;
    const shape = s < 1e-6 ? 0 : Math.sin(C * Math.atan(B * s - E * (B * s - Math.atan(B * s))));
    const total = mu * w.load * shape;
    let fx = s < 1e-6 ? 0 : (total * sx) / s;
    let fy = s < 1e-6 ? 0 : (-total * sy) / s;
    // Rolling resistance.
    fx -= Math.sign(vLong) * surface.roll * w.load * Math.min(Math.abs(vLong), 1);
    // Nearly stopped and braked: hold, rather than creep.
    const held = brake > 0 && Math.abs(vLong) < 0.4;
    if (held) {
      fx = Math.max(Math.min(-vLong * w.load * 3, mu * w.load), -mu * w.load);
    }
    if (Math.abs(vLong) < 2) {
      // At walking pace the slip angle means little: damp the sideways creep instead.
      const damp = Math.max(Math.min(-vLat * w.load * 2, mu * w.load), -mu * w.load);
      fy += (damp - fy) * (1 - Math.abs(vLong) / 2);
    }
    w.slipRatio = ratio;
    w.slipAngle = angle;
    w.slipSpeed = wheelSpeed - vLong;
    w.groundSpeed = vLong;

    // The wheel's spin: drive in, the tyre's force and the brake out.
    let spinTorque = drive - fx * WHEEL_RADIUS;
    const brakeStop = (Math.abs(w.spin) * w.inertia) / dt;
    if (held) w.spin = vLong / WHEEL_RADIUS;
    else {
      spinTorque -= Math.sign(w.spin) * Math.min(brake, brakeStop + Math.abs(spinTorque));
      w.spin += (spinTorque / w.inertia) * dt;
      // Rolling with the ground when nothing drives or brakes it hard.
      ratio = (w.spin * WHEEL_RADIUS - vLong) / denom;
    }
    w.turned += w.spin * dt;

    // Forces on the body at the contact point: the load along the ground's normal, the tyre's in its plane.
    const f = this.tmp.copy(n).multiplyScalar(w.load).addScaledVector(this.wf, fx).addScaledVector(this.ws, fy);
    this.force.add(f);
    this.torque.add(this.tmp2.subVectors(contact, this.position).cross(f));
  }

  /** The body pushed out of the ground, walls and obstacles it went into. */
  private collide(): void {
    const q = this.quaternion;
    for (const [x, y, z] of HULL) {
      const p = this.at.set(x, y, z).applyQuaternion(q).add(this.position);
      const g = this.world.ground(p.x, p.z, p.y);
      let depth = g - p.y;
      let n: THREE.Vector3 | null = null;
      if (depth > 0) n = this.groundNormal(p.x, p.z, this.normal, p.y);
      // Off the map or into a solid box: pushed back horizontally.
      if (!this.world.inside(p.x, p.z)) {
        n = this.normal.set(-p.x, 0, -p.z).normalize();
        depth = 0.05;
      }
      for (const o of this.world.obstacles()) {
        const dx = p.x - o.x;
        const dz = p.z - o.z;
        if (Math.abs(dx) < o.hx && Math.abs(dz) < o.hz && p.y < g + 150) {
          const px = o.hx - Math.abs(dx);
          const pz = o.hz - Math.abs(dz);
          n = px < pz ? this.normal.set(Math.sign(dx), 0, 0) : this.normal.set(0, 0, Math.sign(dz));
          depth = Math.min(px, pz);
        }
      }
      if (!n || depth <= 0) continue;
      const r = this.tmp.subVectors(p, this.position);
      const pv = this.tmp2.crossVectors(this.angular, r).add(this.velocity);
      const vn = pv.dot(n);
      // Out along the normal, a little bounce; friction against the slide.
      this.position.addScaledVector(n, Math.min(depth, 0.2) * 0.8);
      if (vn >= 0) continue;
      const rn = new THREE.Vector3().crossVectors(r, n);
      const k = 1 / MASS + rn.clone().applyMatrix3(this.inverseInertia).cross(r).dot(n);
      const j = (-(1 + 0.15) * vn) / k;
      const tangent = pv.clone().addScaledVector(n, -vn);
      const tl = tangent.length();
      const impulse = n.clone().multiplyScalar(j);
      if (tl > 1e-4) impulse.addScaledVector(tangent, -Math.min(0.45 * j, tl * MASS) / tl);
      this.velocity.addScaledVector(impulse, 1 / MASS);
      this.angular.add(new THREE.Vector3().crossVectors(r, impulse).applyMatrix3(this.inverseInertia));
    }
  }
}
