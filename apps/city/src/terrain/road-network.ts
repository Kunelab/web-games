/**
 * The roads as a network, for whoever moves on them (the car, NPCs later), with no drawing in it:
 * where a point is on which road and in which lane, which way that lane runs and how fast it may,
 * the traffic light ahead and what it shows, the crossings, and the junctions (junctions.ts):
 * their arms, who gives way, stops or waits at lights, and what each arm's light shows.
 */
import { type Arm, findJunctions, type Junction } from './junctions.ts';
import { centreAt, centreCount, type Lane, layout, type Layout, lightPhase, type RoadSpec, type Signal, signalState, STEP } from './road-design.ts';

export interface Located {
  road: RoadSpec;
  /** How far along the road, metres; how far left of its middle (negative: right). */
  at: number;
  offset: number;
  /** The road surface's height there, and which way the road runs (unit, area metres). */
  z: number;
  dir: { e: number; n: number };
  /** The lane it is in, if any (a verge or the median is in none). */
  lane: Lane | null;
  /** How far outside the road's edge (0 on it). */
  outside: number;
}

export type { Arm, Junction } from './junctions.ts';

const CELL = 32;

export class RoadNetwork {
  private readonly cells = new Map<number, number[]>();
  private readonly layouts = new Map<string, Layout>();
  /** Per centre segment: road index and segment index. */
  private readonly segs: [number, number][] = [];
  /** Where roads meet. */
  readonly junctionList: Junction[];

  constructor(readonly roads: readonly RoadSpec[]) {
    roads.forEach((road, r) => {
      const lay = layout(road);
      this.layouts.set(road.id, lay);
      for (let k = 0; k + 1 < centreCount(road); k++) {
        const a = centreAt(road, k);
        const b = centreAt(road, k + 1);
        const id = this.segs.length;
        this.segs.push([r, k]);
        const pad = lay.half + 1;
        for (let y = Math.floor((Math.min(a.n, b.n) - pad) / CELL); y <= Math.floor((Math.max(a.n, b.n) + pad) / CELL); y++) {
          for (let x = Math.floor((Math.min(a.e, b.e) - pad) / CELL); x <= Math.floor((Math.max(a.e, b.e) + pad) / CELL); x++) {
            const key = y * 65536 + x;
            let list = this.cells.get(key);
            if (!list) this.cells.set(key, (list = []));
            list.push(id);
          }
        }
      }
    });
    this.junctionList = findJunctions(roads);
  }

  layout(road: RoadSpec): Layout {
    return this.layouts.get(road.id) ?? layout(road);
  }

  lanes(road: RoadSpec): Lane[] {
    return this.layout(road).lanes;
  }

  /** The road nearest area (e, n) whose edge is no further than `reach` metres, and where on it. */
  locate(e: number, n: number, reach = 0): Located | null {
    let best: Located | null = null;
    const span = Math.ceil(reach / CELL);
    const seen = new Set<number>();
    for (let y = -span; y <= span; y++) {
      for (let x = -span; x <= span; x++) {
        for (const id of this.cells.get((Math.floor(n / CELL) + y) * 65536 + Math.floor(e / CELL) + x) ?? []) {
          if (seen.has(id)) continue;
          seen.add(id);
          const [r, k] = this.segs[id]!;
          const road = this.roads[r]!;
          const a = centreAt(road, k);
          const b = centreAt(road, k + 1);
          const len = Math.hypot(b.e - a.e, b.n - a.n) || 1;
          const ux = (b.e - a.e) / len;
          const uy = (b.n - a.n) / len;
          const along = Math.min(Math.max((e - a.e) * ux + (n - a.n) * uy, 0), len);
          const offset = -(e - a.e) * uy + (n - a.n) * ux;
          const lay = this.layout(road);
          const outside = Math.max(Math.abs(offset) - lay.half, 0) + Math.abs((e - a.e) * ux + (n - a.n) * uy - along);
          if (outside > reach || (best && (outside > best.outside || (outside === best.outside && Math.abs(offset) >= Math.abs(best.offset))))) continue;
          const f = along / len;
          const bank = a.bank + (b.bank - a.bank) * f;
          best = {
            road,
            at: k * STEP + along,
            offset,
            z: a.z + (b.z - a.z) * f + offset * Math.tan(bank),
            dir: { e: ux, n: uy },
            lane: lay.lanes.find((l) => Math.abs(offset - l.at) <= l.width / 2) ?? null,
            outside
          };
        }
      }
    }
    return best;
  }

  /** The road's middle at `at` metres along it: where, how high, which way it runs (unit, area metres). */
  frame(road: RoadSpec, at: number): { e: number; n: number; z: number; dir: { e: number; n: number } } {
    const count = centreCount(road);
    const k = Math.min(Math.max(Math.floor(at / STEP), 0), count - 2);
    const a = centreAt(road, k);
    const b = centreAt(road, k + 1);
    const len = Math.hypot(b.e - a.e, b.n - a.n) || 1;
    const f = Math.min(Math.max((at - k * STEP) / len, 0), 1);
    return { e: a.e + (b.e - a.e) * f, n: a.n + (b.n - a.n) * f, z: a.z + (b.z - a.z) * f, dir: { e: (b.e - a.e) / len, n: (b.n - a.n) / len } };
  }

  /** The next traffic light ahead on this road for traffic going `dir`, within `within` metres, and what it shows at `seconds`. */
  lightAhead(road: RoadSpec, at: number, dir: 1 | -1, seconds: number, within = 100): { at: number; distance: number; signal: Signal } | null {
    let best: { at: number; distance: number; signal: Signal } | null = null;
    for (const light of road.lights) {
      const distance = (light - at) * dir;
      if (distance < 0 || distance > within || (best && distance >= best.distance)) continue;
      best = { at: light, distance, signal: signalState(lightPhase(road, light), seconds) };
    }
    return best;
  }

  /** What a light shows now (real seconds). */
  signal(road: RoadSpec, at: number, seconds: number): Signal {
    return signalState(lightPhase(road, at), seconds);
  }

  /** Where roads meet: joined ends, crossings at the same level, roundabouts. */
  junctions(): Junction[] {
    return this.junctionList;
  }

  /** The junction nearest area (e, n) within `reach` metres of its middle. */
  junctionNear(e: number, n: number, reach: number): Junction | null {
    let best: Junction | null = null;
    for (const j of this.junctionList) if (Math.hypot(j.e - e, j.n - n) < reach && (!best || Math.hypot(j.e - e, j.n - n) < Math.hypot(best.e - e, best.n - n))) best = j;
    return best;
  }

  /** What traffic coming in on an arm must do now: go (it has priority, or green), give way, stop, or the light's colour. */
  armSignal(arm: Arm, seconds: number): Signal | 'priority' | 'yield' | 'stop' {
    if (arm.control === 'lights') return signalState(arm.phase, seconds);
    return arm.control === 'none' ? 'priority' : arm.control;
  }
}
