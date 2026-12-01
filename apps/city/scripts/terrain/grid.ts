/**
 * Small helpers on the build's grids: 1 m (or coarser) square grids, row-major, south row first.
 */

/** Bilinear value at (e, n), clamped to the grid. */
export function bilinear(H: Float32Array, size: number, e: number, n: number): number {
  const x = Math.min(Math.max(e, 0), size - 1.001);
  const y = Math.min(Math.max(n, 0), size - 1.001);
  const i = Math.floor(x);
  const j = Math.floor(y);
  const fx = x - i;
  const fy = y - j;
  const k = j * size + i;
  const a = H[k]! + (H[k + 1]! - H[k]!) * fx;
  const b = H[k + size]! + (H[k + size + 1]! - H[k + size]!) * fx;
  return a + (b - a) * fy;
}

export const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? 0;
};

export const quantile = (v: number[], q: number) => {
  const s = [...v].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))] ?? 0;
};

/** Each value replaced by the median of itself and `r` neighbours either side. */
export const medianFilter = (v: number[], r: number) => v.map((_, k) => median(v.slice(Math.max(0, k - r), k + r + 1)));

export const smoothRamp = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

/**
 * Chamfer distance (cells, 1 and √2) from every cell of a w × h grid to the nearest cell where
 * `dist` starts at 0 (set the others to a large number first). `label`, if given, is carried from
 * the nearest source cell.
 */
export function chamfer(dist: Float32Array, w: number, h = w, label: Uint8Array | null = null): void {
  const R2 = Math.SQRT2;
  const take = (k: number, from: number, step: number) => {
    if (dist[from]! + step < dist[k]!) {
      dist[k] = dist[from]! + step;
      if (label) label[k] = label[from]!;
    }
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const k = y * w + x;
      if (dist[k] === 0) continue;
      if (x > 0) take(k, k - 1, 1);
      if (y > 0) {
        take(k, k - w, 1);
        if (x > 0) take(k, k - w - 1, R2);
        if (x < w - 1) take(k, k - w + 1, R2);
      }
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const k = y * w + x;
      if (dist[k] === 0) continue;
      if (x < w - 1) take(k, k + 1, 1);
      if (y < h - 1) {
        take(k, k + w, 1);
        if (x < w - 1) take(k, k + w + 1, R2);
        if (x > 0) take(k, k + w - 1, R2);
      }
    }
  }
}
