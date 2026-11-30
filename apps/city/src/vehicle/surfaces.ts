/**
 * What the car's tyres find underfoot: the road's deck (tarmac, gravel, the verge's grass, a
 * barrier), the concrete of quays and decks, the ground painted by hand, or the ground's own class;
 * mud under shallow water; all slicker in the wet.
 */
import { GroundClass } from '../terrain/format.ts';
import { BandKind } from '../terrain/road-design.ts';
import { SurfaceCode } from '../terrain/surface.ts';
import type { Surface } from './car.ts';

export const TARMAC: Surface = { name: 'tarmac', grip: 1.0, roll: 0.012 };
export const GRAVEL: Surface = { name: 'gravel', grip: 0.72, roll: 0.03 };
export const GROUND_SURFACES: Record<number, Surface> = {
  [GroundClass.Sea]: { name: 'mud', grip: 0.32, roll: 0.25 },
  [GroundClass.Shore]: { name: 'sand', grip: 0.45, roll: 0.16 },
  [GroundClass.Land]: { name: 'grass', grip: 0.58, roll: 0.07 },
  [GroundClass.Steep]: { name: 'rock', grip: 0.75, roll: 0.025 }
};
export const CONCRETE: Surface = { name: 'concrete', grip: 0.95, roll: 0.013 };
/** On a road's deck, by band. */
export const ROAD_SURFACES: Record<number, Surface> = {
  [BandKind.Tarmac]: TARMAC,
  [BandKind.Bike]: TARMAC,
  [BandKind.Gravel]: GRAVEL,
  [BandKind.Verge]: GROUND_SURFACES[GroundClass.Land]!,
  [BandKind.Median]: CONCRETE,
  [BandKind.Pavement]: CONCRETE,
  [BandKind.Barrier]: { name: 'barrier', grip: 0.5, roll: 0.05 }
};
/** Ground painted by hand (terrain/surface.ts). */
export const PAINTED_SURFACES: Record<number, Surface> = {
  [SurfaceCode.Grass]: GROUND_SURFACES[GroundClass.Land]!,
  [SurfaceCode.Field]: { name: 'field', grip: 0.55, roll: 0.08 },
  [SurfaceCode.Sand]: GROUND_SURFACES[GroundClass.Shore]!,
  [SurfaceCode.Mud]: GROUND_SURFACES[GroundClass.Sea]!,
  [SurfaceCode.Rock]: GROUND_SURFACES[GroundClass.Steep]!,
  [SurfaceCode.Gravel]: GRAVEL,
  [SurfaceCode.Concrete]: CONCRETE,
  [SurfaceCode.Tarmac]: TARMAC
};

export interface SurfaceWorld {
  /** The terrain's height (no walls) at area e, n. */
  terrain(e: number, n: number): number;
  /** The wall top or deck over area e, n, or -Infinity. */
  wall(e: number, n: number): number;
  /** The road deck over area e, n and its band (BandKind), or -Infinity and -1. */
  road(e: number, n: number): { height: number; band: number };
  /** The surface painted by hand there (terrain/surface.ts), 0 for none. */
  painted(e: number, n: number): number;
  groundClass(e: number, n: number): number;
  /** Water surface over area e, n (true scale), or -Infinity. */
  water(e: number, n: number): number;
  /** How wet the ground is after rain, 0–1. */
  wetness(): number;
}

/** The surface at area e, n. */
export function surfaceAt(world: SurfaceWorld, e: number, n: number): Surface {
  const terrain = world.terrain(e, n);
  const wall = world.wall(e, n);
  const road = world.road(e, n);
  let s: Surface;
  if (road.band >= 0 && road.height > terrain - 0.05 && road.height >= wall) s = ROAD_SURFACES[road.band] ?? TARMAC;
  else if (wall > terrain - 0.05) s = CONCRETE;
  else {
    s = PAINTED_SURFACES[world.painted(e, n)] ?? GROUND_SURFACES[world.groundClass(e, n)] ?? GROUND_SURFACES[GroundClass.Land]!;
    // Under shallow water, what is under it is mud.
    if (world.water(e, n) > terrain + 0.05) s = GROUND_SURFACES[GroundClass.Sea]!;
  }
  // Rain: tarmac and concrete lose a quarter of their grip, earth and grass more.
  const wet = world.wetness();
  if (wet <= 0) return s;
  const paved = s === TARMAC || s === CONCRETE;
  return { name: wet > 0.3 ? `wet ${s.name}` : s.name, grip: s.grip * (1 - wet * (paved ? 0.25 : 0.4)), roll: s.roll };
}
