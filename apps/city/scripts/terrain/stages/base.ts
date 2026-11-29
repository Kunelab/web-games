/**
 * The base: 8 m box means of the ground, prefiltered so the cubic B-spline read back passes
 * through them, quantised.
 */
import { BASE_CELL, BASE_N, BASE_OFFSET, BASE_STEP, S } from '../settings.ts';

/** In-place cubic B-spline prefilter along one line (Unser; Thévenaz's mirror boundaries). */
function prefilterLine(c: Float64Array, start: number, stride: number, length: number) {
  const z = Math.sqrt(3) - 2;
  const at = (k: number) => start + k * stride;
  for (let k = 0; k < length; k++) c[at(k)]! *= 6;
  const horizon = Math.min(length, Math.ceil(Math.log(1e-9) / Math.log(Math.abs(z))));
  let zn = z;
  let sum = c[at(0)]!;
  for (let k = 1; k < horizon; k++) {
    sum += zn * c[at(k)]!;
    zn *= z;
  }
  c[at(0)] = sum;
  for (let k = 1; k < length; k++) c[at(k)] = c[at(k)]! + z * c[at(k - 1)]!;
  c[at(length - 1)] = (z / (z * z - 1)) * (c[at(length - 1)]! + z * c[at(length - 2)]!);
  for (let k = length - 2; k >= 0; k--) c[at(k)] = z * (c[at(k + 1)]! - c[at(k)]!);
}
/** 8 m box means of H, prefiltered so the cubic B-spline passes through them, quantised. */
export function fitBase(H: Float32Array): { means: Float64Array; q: Uint16Array } {
  const means = new Float64Array(BASE_N * BASE_N);
  for (let J = 0; J < BASE_N; J++) {
    for (let I = 0; I < BASE_N; I++) {
      let sum = 0;
      for (let y = 0; y < BASE_CELL; y++) {
        const row = (J * BASE_CELL + y) * S + I * BASE_CELL;
        for (let x = 0; x < BASE_CELL; x++) sum += H[row + x]!;
      }
      means[J * BASE_N + I] = sum / (BASE_CELL * BASE_CELL);
    }
  }
  const coef = Float64Array.from(means);
  for (let J = 0; J < BASE_N; J++) prefilterLine(coef, J * BASE_N, 1, BASE_N);
  for (let I = 0; I < BASE_N; I++) prefilterLine(coef, I, BASE_N, BASE_N);
  const q = new Uint16Array(BASE_N * BASE_N);
  for (let k = 0; k < coef.length; k++) q[k] = Math.min(Math.max(Math.round((coef[k]! - BASE_OFFSET) / BASE_STEP), 0), 65535);
  return { means, q };
}
