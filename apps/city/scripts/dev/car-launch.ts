import { Car, type CarWorld } from '../../src/vehicle/car.ts';
const world = (bump: number): CarWorld => ({ ground: (x, z) => bump * (Math.sin(x * 2.1) * Math.sin(z * 1.7)), water: () => -Infinity, surface: () => ({ name: 't', grip: 1, roll: 0.012 }), obstacles: () => [], inside: () => true });
for (const bump of [0, 0.03]) {
  const car = new Car(world(bump));
  car.place(0, 0, 0);
  const input = { throttle: 0, brake: 1, steer: 0, handbrake: true };
  for (let k = 0; k < 60; k++) car.update(1 / 60, input);
  input.brake = 0; input.handbrake = false; input.throttle = 1;
  const log: string[] = [];
  for (let s = 0; s < 6; s++) { for (let k = 0; k < 60; k++) car.update(1 / 60, input); log.push(`${(car.speed * 3.6).toFixed(0)} tc${car.traction.toFixed(2)} sr${Math.max(...car.wheels.map((w) => w.slipRatio)).toFixed(2)}`); }
  console.log(`bump ${bump}:`, log.join(' | '));
}
