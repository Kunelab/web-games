/**
 * Quay and retaining walls, and the concrete decks between walls close together: what a
 * heightfield cannot hold, found by the build (scripts/terrain/walls.ts), drawn and walked on by
 * the viewer (src/walls.ts).
 *
 * A wall is a run of points every 2 m along its middle line; it stands `half` metres to its low
 * side and `half + cap` to its high side (its coping runs on over the ground there), from `bottom`
 * (below the ground on both sides) up to `top` (the ground on its high side). The build sinks the
 * ground under the coping and the decks a little, so it never shows through them. A deck is a
 * quad, flat or gently sloping, from one wall's face to the next wall's.
 *
 * Stored with codec.ts, to the centimetre, each series as differences from the previous value:
 * walls change slowly along their length, so the differences are small.
 */
import { Reader, Writer } from './codec.ts';

export interface WallPoint {
  /** Area metres. */
  e: number;
  n: number;
  /** IGN69 metres: the ground on the high side, and how far down the faces go. */
  top: number;
  bottom: number;
  /** Which side is high: 1 to the left of the run's way (e, n turning a quarter anticlockwise), -1 to its right. */
  high: 1 | -1;
}

export interface WallRun {
  kind: 'quay' | 'retaining';
  points: WallPoint[];
}

/** Four corners, in order round the quad: area metres and height. */
export type Deck = [number, number, number][];

export interface WallsData {
  /** Half a wall's thickness, metres. */
  half: number;
  /** How far its coping runs on over the ground on its high side, metres. */
  cap: number;
  runs: WallRun[];
  decks: Deck[];
}

const MAGIC = 0x4c57_4e53; // "SNWL"
const VERSION = 3;
const KINDS = ['quay', 'retaining'] as const;

export function encodeWalls(data: WallsData): Uint8Array {
  const w = new Writer(MAGIC, VERSION).uint(Math.round(data.half * 100)).uint(Math.round(data.cap * 100)).uint(data.runs.length).uint(data.decks.length);
  for (const r of data.runs) w.uint(KINDS.indexOf(r.kind)).uint(r.points.length);
  const pts = data.runs.flatMap((r) => r.points);
  // Positions, tops and bottoms to the centimetre; the high side as a bit.
  w.series(pts.map((p) => p.e), 0.01).series(pts.map((p) => p.n), 0.01).series(pts.map((p) => p.top), 0.01).series(pts.map((p) => p.bottom), 0.01);
  for (const p of pts) w.uint(p.high > 0 ? 1 : 0);
  // Decks: each corner's e, n and height.
  for (let c = 0; c < 4; c++) for (let i = 0; i < 3; i++) w.series(data.decks.map((d) => d[c]![i]!), 0.01);
  return w.finish();
}

export function decodeWalls(bytes: Uint8Array): WallsData {
  const r = new Reader(bytes, MAGIC, VERSION, 'walls');
  const half = r.uint() / 100;
  const cap = r.uint() / 100;
  const nRuns = r.uint();
  const nDecks = r.uint();
  const meta = Array.from({ length: nRuns }, () => ({ kind: KINDS[r.uint()] ?? 'quay', count: r.uint() }));
  const total = meta.reduce((s, m) => s + m.count, 0);
  const [e, n, top, bottom] = [r.series(total, 0.01), r.series(total, 0.01), r.series(total, 0.01), r.series(total, 0.01)];
  const high = Array.from({ length: total }, () => (r.uint() ? 1 : -1) as 1 | -1);
  const corners = Array.from({ length: 12 }, () => r.series(nDecks, 0.01));
  let k = 0;
  const runs: WallRun[] = meta.map((m) => {
    const points: WallPoint[] = [];
    for (let i = 0; i < m.count; i++, k++) points.push({ e: e[k]!, n: n[k]!, top: top[k]!, bottom: bottom[k]!, high: high[k]! });
    return { kind: m.kind, points };
  });
  const decks: Deck[] = Array.from({ length: nDecks }, (_, d) => [0, 1, 2, 3].map((c) => [corners[c * 3]![d]!, corners[c * 3 + 1]![d]!, corners[c * 3 + 2]![d]!] as [number, number, number]));
  return { half, cap, runs, decks };
}
