/**
 * The spill: a priority flood from the sea over 2 m cells (mean of 2×2 samples). Each cell gets the
 * lowest level at which the sea reaches it, the highest point of its best way in. Where that is
 * its own ground, nothing stands in between; where it is higher, a dike or a quay does. Still
 * water is shut off by its locks and banks; gates the bare-earth model misses are drawn in.
 */
import { AREA, SPILL_BARRIERS } from '../config.ts';
import { S, SPILL_STEP } from '../settings.ts';

/** `water` marks the sea on the 1 m grid H; `bodyLabels` still water on the 2 m one. */
export function spillFlood(H: Float32Array, water: Uint8Array, bodyLabels: Uint16Array, log: (message: string) => void): { spill2: Float32Array; ground2: Float32Array } {
  const spill2 = new Float32Array((S / SPILL_STEP) ** 2);
  const ground2 = new Float32Array((S / SPILL_STEP) ** 2);
  {
    const M = S / SPILL_STEP;
    const isSea = new Uint8Array(M * M);
    for (let J = 0; J < M; J++) {
      for (let I = 0; I < M; I++) {
        let sum = 0;
        for (let y = 0; y < SPILL_STEP; y++) {
          for (let x = 0; x < SPILL_STEP; x++) {
            const k = (J * SPILL_STEP + y) * S + I * SPILL_STEP + x;
            sum += H[k]!;
            if (water[k] !== 0) isSea[J * M + I] = 1;
          }
        }
        ground2[J * M + I] = sum / SPILL_STEP ** 2;
      }
    }
    // Still water is shut off by its locks and banks: the sea never runs into it or through it.
    for (let c = 0; c < M * M; c++) {
      if (bodyLabels[c]! > 0) {
        ground2[c] = 1000;
        isSea[c] = 0;
      }
    }
    // What the bare-earth model leaves out: gates and sluices, drawn in at their crest.
    for (const barrier of SPILL_BARRIERS) {
      for (let p = 0; p + 1 < barrier.line.length; p++) {
        const [ax, ay] = barrier.line[p]!;
        const [bx, by] = barrier.line[p + 1]!;
        const steps = Math.ceil(Math.hypot(bx - ax, by - ay) / (SPILL_STEP / 2));
        for (let t = 0; t <= steps; t++) {
          const I = Math.floor((ax + ((bx - ax) * t) / steps - AREA.x0) / SPILL_STEP);
          const J = Math.floor((ay + ((by - ay) * t) / steps - AREA.y0) / SPILL_STEP);
          // Two cells thick, so the flood cannot slip through diagonally.
          for (const [di, dj] of [[0, 0], [1, 0], [0, 1]] as const) {
            const i = I + di;
            const j = J + dj;
            if (i < 0 || j < 0 || i >= M || j >= M) continue;
            ground2[j * M + i] = Math.max(ground2[j * M + i]!, barrier.crest);
            isSea[j * M + i] = 0;
          }
        }
      }
    }
    const LOW = -100;
    const BUCKET = 0.01;
    const buckets = Math.ceil((300 - LOW) / BUCKET);
    const head = new Int32Array(buckets).fill(-1);
    const next = new Int32Array(M * M);
    spill2.fill(Number.POSITIVE_INFINITY);
    const push = (k: number, level: number) => {
      spill2[k] = level;
      const b = Math.min(Math.max(Math.floor((level - LOW) / BUCKET), 0), buckets - 1);
      next[k] = head[b]!;
      head[b] = k;
    };
    for (let k = 0; k < M * M; k++) if (isSea[k]) push(k, ground2[k]!);
    for (let b = 0; b < buckets; ) {
      const k = head[b]!;
      if (k < 0) {
        b++;
        continue;
      }
      head[b] = next[k]!;
      const level = spill2[k]!;
      const x = k % M;
      // Four neighbours: water does not slip between two diagonal blocks.
      if (x > 0 && spill2[k - 1] === Number.POSITIVE_INFINITY) push(k - 1, Math.max(ground2[k - 1]!, level));
      if (x < M - 1 && spill2[k + 1] === Number.POSITIVE_INFINITY) push(k + 1, Math.max(ground2[k + 1]!, level));
      if (k >= M && spill2[k - M] === Number.POSITIVE_INFINITY) push(k - M, Math.max(ground2[k - M]!, level));
      if (k < M * (M - 1) && spill2[k + M] === Number.POSITIVE_INFINITY) push(k + M, Math.max(ground2[k + M]!, level));
    }
    log(`spill: priority flood over ${M}x${M} cells of ${SPILL_STEP} m, ${SPILL_BARRIERS.length} barriers drawn in`);
  }
  return { spill2, ground2 };
}
