/**
 * The roads at ground level (IGN BD TOPO's road sections; bridges and tunnels left out), for the
 * viewer to paint on the terrain and for the car to know what it drives on.
 *
 * Stored with codec.ts: per road its kind, width (decimetres), lanes and point count; then all
 * points, to the quarter metre, each coordinate as differences from the previous point.
 */
import { Reader, Writer } from './codec.ts';

export const enum RoadKind {
  /** Tarmac: motorways, roads, roundabouts, slip roads. */
  Paved = 0,
  /** Metalled but not tarred ("route empierrée"). */
  Gravel = 1,
  /** A farm or forest track. */
  Track = 2,
  /** A footpath. */
  Path = 3
}

export interface Road {
  kind: RoadKind;
  /** Carriageway width, metres. */
  width: number;
  /** Lanes (0 when IGN does not say). */
  lanes: number;
  /** Area metres (e, n). */
  points: [number, number][];
}

const MAGIC = 0x4452_4e53; // "SNRD"
const VERSION = 2;
/** Positions to the quarter metre: finer than IGN's own accuracy and the 0.3 m simplification. */
const STEP = 0.25;

export function encodeRoads(roads: Road[]): Uint8Array {
  const w = new Writer(MAGIC, VERSION).uint(roads.length);
  for (const r of roads) w.uint(r.kind).uint(Math.round(r.width * 10)).uint(r.lanes).uint(r.points.length);
  const points = roads.flatMap((r) => r.points);
  w.series(points.map((p) => p[0]), STEP).series(points.map((p) => p[1]), STEP);
  return w.finish();
}

export function decodeRoads(bytes: Uint8Array): Road[] {
  const r = new Reader(bytes, MAGIC, VERSION, 'roads');
  const n = r.uint();
  const meta = Array.from({ length: n }, () => ({ kind: r.uint() as RoadKind, width: r.uint() / 10, lanes: r.uint(), count: r.uint() }));
  const total = meta.reduce((s, m) => s + m.count, 0);
  const e = r.series(total, STEP);
  const nn = r.series(total, STEP);
  let k = 0;
  return meta.map((m) => {
    const points: [number, number][] = [];
    for (let i = 0; i < m.count; i++, k++) points.push([e[k]!, nn[k]!]);
    return { kind: m.kind, width: m.width, lanes: m.lanes, points };
  });
}
