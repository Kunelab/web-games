import { Car, type CarWorld } from '../../src/vehicle/car.ts';
const flat = (grip: number, roll: number): CarWorld => ({ ground: () => 0, water: () => -Infinity, surface: () => ({ name: 'test', grip, roll }), obstacles: () => [], inside: () => true });
const car = new Car(flat(1, 0.012));
car.place(0, 0, 0);
const input = { throttle: 0, brake: 0, steer: 0, handbrake: false };
let t = 0;
const run = (seconds: number, f?: () => void) => { for (let k = 0; k < seconds * 60; k++) { car.update(1 / 60, input); t += 1 / 60; f?.(); } };
run(1);
console.log('settled y', car.position.y.toFixed(3), 'loads', car.wheels.map((w) => w.load.toFixed(0)).join(' '));
input.throttle = 1;
let at100 = -1;
run(15, () => { if (at100 < 0 && car.speed * 3.6 >= 100) at100 = t - 1; });
console.log('0-100 km/h', at100.toFixed(1), 's; after 15 s', (car.speed * 3.6).toFixed(0), 'km/h gear', car.gear, 'rpm', car.rpm.toFixed(0), 'slip', car.wheels.map((w) => w.slipRatio.toFixed(2)).join(' '));
input.throttle = 0; input.brake = 1;
const v0 = car.speed; const p0 = car.position.clone(); let stopT = -1;
run(8, () => { if (stopT < 0 && car.speed < 0.3) stopT = t; });
console.log('braking from', (v0 * 3.6).toFixed(0), 'km/h: stopped in', car.position.distanceTo(p0).toFixed(1), 'm');
// circle at 50 km/h
car.place(0, 0, 0); input.brake = 0; input.throttle = 0.5;
run(6, () => { if (car.speed * 3.6 > 50) input.throttle = 0.25; });
input.steer = 1;
run(6);
console.log('full lock at', (car.speed * 3.6).toFixed(0), 'km/h: yaw rate', car.angular.y.toFixed(2), 'rad/s, lateral g', (Math.abs(car.angular.y * car.speed) / 9.81).toFixed(2), 'roll', (car.quaternion.z).toFixed(3));
console.log('NaN check', [car.position.x, car.position.y, car.velocity.x].some(Number.isNaN));
// grass
const g = new Car(flat(0.58, 0.07)); g.place(0, 0, 0);
const gi = { throttle: 1, brake: 0, steer: 0, handbrake: false };
for (let k = 0; k < 300; k++) g.update(1 / 60, gi);
console.log('grass, 5 s full throttle:', (g.speed * 3.6).toFixed(0), 'km/h');
