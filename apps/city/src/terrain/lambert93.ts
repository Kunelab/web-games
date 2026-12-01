/**
 * Lambert-93 (EPSG:2154): conformal conic on GRS80, standard parallels 44° and 49°, origin
 * 46.5°N 3°E, false easting 700 km, false northing 6600 km. RGF93 and WGS84 differ by
 * centimetres, far below what any input here resolves, so lon/lat are taken as WGS84.
 */

const A = 6378137;
const F = 1 / 298.257222101;
const E = Math.sqrt(2 * F - F * F);
const rad = Math.PI / 180;
const PHI1 = 44 * rad;
const PHI2 = 49 * rad;
const PHI0 = 46.5 * rad;
const LAMBDA0 = 3 * rad;
const X0 = 700_000;
const Y0 = 6_600_000;

const m = (phi: number) => Math.cos(phi) / Math.sqrt(1 - (E * Math.sin(phi)) ** 2);
const t = (phi: number) =>
  Math.tan(Math.PI / 4 - phi / 2) / ((1 - E * Math.sin(phi)) / (1 + E * Math.sin(phi))) ** (E / 2);

const N = (Math.log(m(PHI1)) - Math.log(m(PHI2))) / (Math.log(t(PHI1)) - Math.log(t(PHI2)));
const FF = m(PHI1) / (N * t(PHI1) ** N);
const R0 = A * FF * t(PHI0) ** N;

export function toLambert93(lon: number, lat: number): { x: number; y: number } {
  const r = A * FF * t(lat * rad) ** N;
  const theta = N * (lon * rad - LAMBDA0);
  return { x: X0 + r * Math.sin(theta), y: Y0 + R0 - r * Math.cos(theta) };
}

export function fromLambert93(x: number, y: number): { lon: number; lat: number } {
  const dx = x - X0;
  const dy = R0 - (y - Y0);
  const r = Math.sign(N) * Math.hypot(dx, dy);
  const tt = (r / (A * FF)) ** (1 / N);
  const theta = Math.atan2(dx, dy);
  let phi = Math.PI / 2 - 2 * Math.atan(tt);
  for (let k = 0; k < 8; k++) {
    const es = E * Math.sin(phi);
    phi = Math.PI / 2 - 2 * Math.atan(tt * ((1 - es) / (1 + es)) ** (E / 2));
  }
  return { lon: (theta / N + LAMBDA0) / rad, lat: phi / rad };
}
