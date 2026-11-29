/**
 * What the car's tyres find underfoot: the road's surface, or the ground's off the roads, the
 * concrete of quays and decks, mud under shallow water; all slicker in the wet.
 */
import { GroundClass } from '../terrain/format.ts';
import { RoadKind } from '../terrain/roads-format.ts';
import type { Surface } from './car.ts';

/** What the car's tyres find, by road kind and by ground class. */
export const ROAD_SURFACES: Record<RoadKind, Surface> = {
  [RoadKind.Paved]: { name: 'tarmac', grip: 1.0, roll: 0.012 },
  [RoadKind.Gravel]: { name: 'gravel', grip: 0.72, roll: 0.03 },
  [RoadKind.Track]: { name: 'dirt track', grip: 0.62, roll: 0.045 },
  [RoadKind.Path]: { name: 'footpath', grip: 0.62, roll: 0.045 }
};
export const GROUND_SURFACES: Record<number, Surface> = {
  [GroundClass.Sea]: { name: 'mud', grip: 0.32, roll: 0.25 },
  [GroundClass.Shore]: { name: 'sand', grip: 0.45, roll: 0.16 },
  [GroundClass.Land]: { name: 'grass', grip: 0.58, roll: 0.07 },
  [GroundClass.Steep]: { name: 'rock', grip: 0.75, roll: 0.025 }
};
export const CONCRETE: Surface = { name: 'concrete', grip: 0.95, roll: 0.013 };

export interface SurfaceWorld {
  /** The terrain's height (no walls) at area e, n. */
  terrain(e: number, n: number): number;
  /** The wall top or deck over area e, n, or -Infinity. */
  wall(e: number, n: number): number;
  road(e: number, n: number): { kind: RoadKind } | null;
  groundClass(e: number, n: number): number;
  /** Water surface over area e, n (true scale), or -Infinity. */
  water(e: number, n: number): number;
  /** How wet the ground is after rain, 0–1. */
  wetness(): number;
}

/** The surface at area e, n. */
export function surfaceAt(world: SurfaceWorld, e: number, n: number): Surface {
  const terrain = world.terrain(e, n);
  let s: Surface;
  if (world.wall(e, n) > terrain - 0.05) s = CONCRETE;
  else {
    const road = world.road(e, n);
    s = road ? ROAD_SURFACES[road.kind] : (GROUND_SURFACES[world.groundClass(e, n)] ?? GROUND_SURFACES[GroundClass.Land]!);
    // Under shallow water, what is under it is mud.
    if (!road && world.water(e, n) > terrain + 0.05) s = GROUND_SURFACES[GroundClass.Sea]!;
  }
  // Rain: tarmac and concrete lose a quarter of their grip, earth and grass more.
  const wet = world.wetness();
  if (wet <= 0) return s;
  const paved = s === ROAD_SURFACES[RoadKind.Paved] || s === CONCRETE;
  return { name: wet > 0.3 ? `wet ${s.name}` : s.name, grip: s.grip * (1 - wet * (paved ? 0.25 : 0.4)), roll: s.roll };
}
