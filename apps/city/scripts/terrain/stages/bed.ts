/**
 * The sea bed, shaped by its shores: no deeper than 6 % from a natural shore allows (eased further
 * out), nor than 3 m per metre from a quay or a cliff does, whichever is shallower, so the two
 * meet without a seam. EMODnet where it has a survey; the channel's floor where it has none.
 * Along IGN's quays it is dredged for ships, and a fairway is dredged along the channel's middle.
 */
import { lines, type Feature } from '../curate.ts';
import { chamfer } from '../grid.ts';
import { AREA } from '../config.ts';
import {
  BED_SLOPE,
  CHANNEL_FLOOR,
  DREDGE_REACH,
  DREDGED,
  FAIRWAY_HALF,
  FAIRWAY_SIDE,
  LAT_IGN69,
  QUAY_REACH,
  QUAY_RISE,
  QUAY_SLOPE,
  S,
  SPILL_STEP,
  WATER_LEVEL_AT_FLIGHT
} from '../settings.ts';
import { inDisc, RADIUS } from '../config.ts';
import { smoothRamp } from '../grid.ts';

/**
 * Shapes the bed under the sea region (`water` non-zero) of the 1 m grid H, in place. `bathyAt`
 * is EMODnet at area metres (its own datum, LAT); `quayLines` IGN's quay lines. Returns, per 2 m
 * cell, the level dredged along quays that later steps must not raise the bed above (NaN elsewhere).
 */
export function shapeBed(
  H: Float32Array,
  water: Uint8Array,
  bathyAt: (e: number, n: number) => number,
  quayLines: Feature[],
  log: (message: string) => void,
  stats: Record<string, number>
): Float32Array {
  const M2 = S / SPILL_STEP;
  const DATUM_OFFSET = LAT_IGN69;
  // The bed, shaped by its shores: no deeper than 3% from a natural shore allows, nor than 3 m per
  // metre from a quay or a cliff does, whichever is shallower; so the two meet without a seam.
  // Along IGN's quays it is dredged for ships.
  /** Where the sea is dredged along quays, per 2 m cell: the bed it must not rise above; NaN elsewhere. */
  const dredge2 = new Float32Array((S / SPILL_STEP) ** 2).fill(Number.NaN);
  {
    // IGN's quay lines, 12 m either side, on the 2 m grid: the steep shores there are quays.
    const quayZone = new Uint8Array(M2 * M2);
    for (const f of quayLines) {
      if (f.properties.nature !== 'Quai') continue;
      for (const line of lines(f, AREA.x0, AREA.y0)) {
        for (let k = 0; k + 1 < line.length; k++) {
          const [ax, ay] = line[k]!;
          const [bx, by] = line[k + 1]!;
          const steps = Math.ceil(Math.hypot(bx - ax, by - ay) / SPILL_STEP) + 1;
          for (let t = 0; t <= steps; t++) {
            const cx = Math.floor((ax + ((bx - ax) * t) / steps) / SPILL_STEP);
            const cy = Math.floor((ay + ((by - ay) * t) / steps) / SPILL_STEP);
            for (let b = -6; b <= 6; b++) for (let a = -6; a <= 6; a++) if (cx + a >= 0 && cy + b >= 0 && cx + a < M2 && cy + b < M2) quayZone[(cy + b) * M2 + cx + a] = 1;
          }
        }
      }
    }
    // Specks of land in the water (bridge piers, buoys, rocks, a moored hull) do not shape the bed:
    // only land of 2 ha or more, counted on the 2 m grid, makes a shore.
    const speck = new Uint8Array(M2 * M2);
    {
      const seen = new Uint8Array(M2 * M2);
      const dryCell = (c: number) => water[Math.floor(c / M2) * SPILL_STEP * S + (c % M2) * SPILL_STEP] === 0;
      const stack: number[] = [];
      const members: number[] = [];
      let specks = 0;
      for (let c0 = 0; c0 < M2 * M2; c0++) {
        if (seen[c0] || !dryCell(c0)) continue;
        seen[c0] = 1;
        stack.push(c0);
        members.length = 0;
        while (stack.length > 0) {
          const c = stack.pop()!;
          if (members.length <= 5000) members.push(c);
          const x = c % M2;
          for (const m of [x > 0 ? c - 1 : -1, x < M2 - 1 ? c + 1 : -1, c - M2, c + M2]) {
            if (m < 0 || m >= M2 * M2 || seen[m] || !dryCell(m)) continue;
            seen[m] = 1;
            stack.push(m);
          }
        }
        if (members.length < 5000) {
          for (const c of members) speck[c] = 1;
          specks++;
        }
      }
      log(`shores: ${specks} specks of land in the water left out`);
    }
    // Shore samples: 1 natural, 2 a cliff (the ground rises QUAY_RISE within QUAY_REACH), 3 a quay.
    const shore = new Uint8Array(S * S);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const k = y * S + x;
        if (water[k] !== 0) continue;
        const edge = (x > 0 && water[k - 1] !== 0) || (x < S - 1 && water[k + 1] !== 0) || (y > 0 && water[k - S] !== 0) || (y < S - 1 && water[k + S] !== 0);
        if (!edge || speck[Math.floor(y / SPILL_STEP) * M2 + Math.floor(x / SPILL_STEP)]) continue;
        let top = -Infinity;
        for (let b = -QUAY_REACH; b <= QUAY_REACH; b++) {
          for (let a = -QUAY_REACH; a <= QUAY_REACH; a++) {
            const xx = x + a;
            const yy = y + b;
            if (xx < 0 || yy < 0 || xx >= S || yy >= S) continue;
            const m = yy * S + xx;
            if (water[m] === 0) top = Math.max(top, H[m]!);
          }
        }
        shore[k] = top - WATER_LEVEL_AT_FLIGHT > QUAY_RISE ? 2 : 1;
      }
    }
    // A steep stretch counts only if it runs 10 m or more: a lone steep metre is a rock, not a quay.
    let quays = 0;
    let cliffs = 0;
    for (let y = 8; y < S - 8; y++) {
      for (let x = 8; x < S - 8; x++) {
        const k = y * S + x;
        if (shore[k] !== 2) continue;
        let run = 0;
        for (let b = -8; b <= 8; b++) for (let a = -8; a <= 8; a++) if (shore[k + b * S + a]! >= 2) run++;
        if (run < 10) shore[k] = 1;
        else if (quayZone[Math.floor(y / SPILL_STEP) * M2 + Math.floor(x / SPILL_STEP)]) {
          shore[k] = 3;
          quays++;
        } else cliffs++;
      }
    }
    log(`shores: ${quays} m of quay, ${cliffs} m of cliff or other steep shore`);
    // Two distances: to natural shores, and to steep ones, the steep one carrying whether it is a quay.
    const natural = new Float32Array(S * S);
    for (let k = 0; k < S * S; k++) natural[k] = shore[k] === 1 ? 0 : 1e9;
    chamfer(natural, S);
    const steep = new Float32Array(S * S);
    for (let k = 0; k < S * S; k++) steep[k] = shore[k]! >= 2 ? 0 : 1e9;
    chamfer(steep, S, S, shore);
    let deepest = 0;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const k = y * S + x;
        if (water[k] === 0) continue;
        const surface = water[k] === 1 ? H[k]! : WATER_LEVEL_AT_FLIGHT;
        const nearest = Math.min(natural[k]!, steep[k]!);
        // EMODnet where it has a survey; the fairway's floor where it claims too little water for a
        // channel that stays wet at low tide, away from the shore. Eased in, so the two never meet at
        // a cliff: EMODnet trusted from 8 m of water, the floor fully below 3 m, from 15–40 m off the shore.
        const emodnet = bathyAt(x, y) + DATUM_OFFSET;
        const unsurveyed = (1 - smoothRamp(3, 8, DATUM_OFFSET - emodnet)) * smoothRamp(15, 40, nearest);
        const bed = Math.min(emodnet, emodnet + (CHANNEL_FLOOR - emodnet) * unsurveyed);
        // A beach eases the bed for its first 150 m; further out, EMODnet's own depths stand.
        const fromBeach = natural[k]! <= 150 ? BED_SLOPE * natural[k]! : BED_SLOPE * 150 + (natural[k]! - 150) * 0.15;
        const allowed = Math.min(fromBeach, QUAY_SLOPE * steep[k]!);
        H[k] = Math.min(surface, Math.max(bed, surface - allowed));
        // Along IGN's quays, nearer them than any beach: dredged for ships, easing back further out.
        if (shore[k] === 3 && steep[k]! < DREDGE_REACH && steep[k]! < natural[k]!) {
          const t = smoothRamp(DREDGE_REACH * 0.6, DREDGE_REACH, steep[k]!);
          const floor = Math.max(DREDGED, surface - QUAY_SLOPE * steep[k]!);
          const dredged = floor + (H[k]! - floor) * t;
          H[k] = Math.min(H[k]!, dredged);
          const c = Math.floor(y / SPILL_STEP) * M2 + Math.floor(x / SPILL_STEP);
          dredge2[c] = Number.isNaN(dredge2[c]!) ? dredged : Math.max(dredge2[c]!, dredged);
        }
        deepest = Math.min(deepest, H[k]!);
      }
    }
    // The fairway: the cheapest way through the water that stays wet at low tide, from the deepest
    // water on the sea's edge of the area to the estuary's way out east, kept to the middle (the
    // cost of a step falls with the distance to the nearer shore). Dredged along it.
    {
      const G = 20;
      const n = Math.ceil(S / G);
      const shoreDist = new Float32Array(n * n).fill(-1);
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          const k = Math.min(j * G + G / 2, S - 1) * S + Math.min(i * G + G / 2, S - 1);
          if (water[k] !== 0) shoreDist[j * n + i] = Math.min(natural[k]!, steep[k]!);
        }
      }
      const cost = (c: number) => 1 + 400 / (1 + shoreDist[c]!);
      let start = -1;
      let end = -1;
      // The ends are on the map's rim: in from its western half, where the open sea is, at its
      // deepest; out through its eastern half, up the estuary, where the water is widest.
      for (let c = 0; c < n * n; c++) {
        if (shoreDist[c]! < 0) continue;
        const e = (c % n) * G + G / 2;
        const north = Math.floor(c / n) * G + G / 2;
        if (inDisc(e, north, -2 * G)) continue;
        if (e < RADIUS) {
          if (start < 0 || bathyAt(e, north) < bathyAt((start % n) * G + G / 2, Math.floor(start / n) * G + G / 2)) start = c;
        } else if (end < 0 || shoreDist[c]! > shoreDist[end]!) end = c;
      }
      if (start >= 0 && end >= 0) {
        const best = new Float64Array(n * n).fill(Infinity);
        const from = new Int32Array(n * n).fill(-1);
        const done = new Uint8Array(n * n);
        best[start] = 0;
        // Dijkstra with a plain binary heap.
        const heap: [number, number][] = [[0, start]];
        const push = (item: [number, number]) => {
          heap.push(item);
          for (let k = heap.length - 1; k > 0; ) {
            const p = (k - 1) >> 1;
            if (heap[p]![0] <= heap[k]![0]) break;
            [heap[p], heap[k]] = [heap[k]!, heap[p]!];
            k = p;
          }
        };
        const pop = () => {
          const top = heap[0]!;
          const last = heap.pop()!;
          if (heap.length > 0) {
            heap[0] = last;
            for (let k = 0; ; ) {
              const a = 2 * k + 1;
              const b = a + 1;
              let m = k;
              if (a < heap.length && heap[a]![0] < heap[m]![0]) m = a;
              if (b < heap.length && heap[b]![0] < heap[m]![0]) m = b;
              if (m === k) break;
              [heap[m], heap[k]] = [heap[k]!, heap[m]!];
              k = m;
            }
          }
          return top;
        };
        while (heap.length > 0) {
          const [d, c] = pop();
          if (done[c]) continue;
          done[c] = 1;
          if (c === end) break;
          const x = c % n;
          for (const [m, step] of [
            [x > 0 ? c - 1 : -1, 1],
            [x < n - 1 ? c + 1 : -1, 1],
            [c - n, 1],
            [c + n, 1],
            [x > 0 ? c - n - 1 : -1, Math.SQRT2],
            [x < n - 1 ? c - n + 1 : -1, Math.SQRT2],
            [x > 0 ? c + n - 1 : -1, Math.SQRT2],
            [x < n - 1 ? c + n + 1 : -1, Math.SQRT2]
          ] as const) {
            if (m < 0 || m >= n * n || shoreDist[m]! < 0 || done[m]) continue;
            const nd = d + step * G * cost(m);
            if (nd < best[m]!) {
              best[m] = nd;
              from[m] = c;
              push([nd, m]);
            }
          }
        }
        // The path, smoothed over 300 m, then dredged: flat 250 m wide, sides rising 1 in 5.
        const raw: [number, number][] = [];
        for (let c = end; c >= 0; c = from[c]!) raw.push([(c % n) * G + G / 2, Math.floor(c / n) * G + G / 2]);
        if (raw[raw.length - 1] && from[end] !== -1) {
          raw.reverse();
          const path = raw.map((_, k) => {
            const window = raw.slice(Math.max(0, k - 7), k + 8);
            return [window.reduce((sum, p) => sum + p[0], 0) / window.length, window.reduce((sum, p) => sum + p[1], 0) / window.length] as [number, number];
          });
          const reach = FAIRWAY_HALF + (CHANNEL_FLOOR - WATER_LEVEL_AT_FLIGHT) / -FAIRWAY_SIDE;
          let dredged = 0;
          for (let k = 0; k + 1 < path.length; k++) {
            const [ax, ay] = path[k]!;
            const [bx, by] = path[k + 1]!;
            const len = Math.hypot(bx - ax, by - ay) || 1;
            for (let y = Math.max(0, Math.floor(Math.min(ay, by) - reach)); y <= Math.min(S - 1, Math.ceil(Math.max(ay, by) + reach)); y++) {
              for (let x = Math.max(0, Math.floor(Math.min(ax, bx) - reach)); x <= Math.min(S - 1, Math.ceil(Math.max(ax, bx) + reach)); x++) {
                const kk = y * S + x;
                if (water[kk] === 0) continue;
                const t = Math.min(Math.max(((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / len, 0), len);
                const d = Math.hypot(x - (ax + ((bx - ax) * t) / len), y - (ay + ((by - ay) * t) / len));
                const floor = CHANNEL_FLOOR + Math.max(0, d - FAIRWAY_HALF) * FAIRWAY_SIDE;
                if (floor < H[kk]!) {
                  H[kk] = floor;
                  dredged++;
                }
              }
            }
          }
          stats.fairwayKm = Math.round(path.length * G) / 1000;
          log(`fairway: ${stats.fairwayKm.toFixed(1)} km along the channel's middle, ${(dredged / 1e6).toFixed(2)} km² dredged to ${CHANNEL_FLOOR} m`);
        }
      }
    }
    stats.deepest = deepest;
    log(`bed from EMODnet, eased from the shore at ${BED_SLOPE * 100}%: deepest ${deepest.toFixed(1)} m`);
  }
  return dredge2;
}
