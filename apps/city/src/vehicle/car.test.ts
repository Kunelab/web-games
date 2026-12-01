import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { Car, type CarWorld } from './car.ts';

const world = (grip: number, roll: number, ground: (x: number, z: number) => number = () => 0): CarWorld => ({
  ground,
  water: () => -Infinity,
  surface: () => ({ name: 'test', grip, roll }),
  obstacles: () => [],
  inside: () => true
});

/** Drives for `seconds` with `throttle`, returning every gear change in order. */
function drive(car: Car, throttle: number, seconds: number): number[] {
  const input = { throttle, brake: 0, steer: 0, handbrake: false };
  const gears: number[] = [];
  let gear = car.gear;
  for (let k = 0; k < seconds * 60; k++) {
    car.update(1 / 60, input);
    if (car.gear !== gear) gears.push((gear = car.gear));
  }
  return gears;
}

describe('gearbox', () => {
  for (const [name, grip, roll, ground] of [
    ['tarmac', 1, 0.012, undefined],
    ['grass', 0.58, 0.07, undefined],
    // Bumps 12 cm high every 6 m: the driven wheels leave the ground and spin up.
    ['bumpy grass', 0.58, 0.07, (_x: number, z: number) => 0.12 * Math.sin(z)]
  ] as const) {
    it(`goes up through the gears on ${name} at full throttle, never back`, () => {
      const car = new Car(world(grip, roll, ground));
      car.place(0, 0, 0);
      drive(car, 0, 1);
      const gears = drive(car, 1, 20);
      assert.ok(gears.length >= 2, `only ${gears.join(' ')}`);
      for (let k = 1; k < gears.length; k++) assert.ok(gears[k]! > gears[k - 1]!, `hunting: 1 ${gears.join(' ')}`);
    });
  }

  it('kicks down when floored from a cruise, then climbs without bouncing', () => {
    const car = new Car(world(1, 0.012));
    car.place(0, 0, 0);
    drive(car, 0.4, 25);
    const cruising = car.gear;
    const gears = drive(car, 1, 10);
    assert.ok(gears[0]! < cruising, `no kickdown from ${cruising}: ${gears.join(' ')}`);
    const firstUp = gears.findIndex((g, k) => k > 0 && g > gears[k - 1]!);
    if (firstUp > 0) for (let k = firstUp; k < gears.length; k++) assert.ok(gears[k]! > gears[k - 1]!, `bounced: ${gears.join(' ')}`);
  });
});
