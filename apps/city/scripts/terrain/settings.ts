/**
 * The build's settings: grids, thresholds and the physical constants of the site. Some can be
 * tried from the command line (`--cell=8 --step=2 --threshold=1.25`).
 */
import type { NoiseParams } from '../../src/terrain/noise.ts';
import { AREA } from './config.ts';

/** `--name=value` on the command line, for trying the trade-offs without editing the file. */
export const arg = (name: string, fallback: number) => {
  const found = process.argv.find((a) => a.startsWith(`--${name}=`));
  return found ? Number(found.slice(name.length + 3)) : fallback;
};

export const S = AREA.size;
export const BASE_CELL = arg('cell', 8);
export const BASE_N = S / BASE_CELL;
export const BASE_FIRST = (BASE_CELL - 1) / 2;
export const BLOCK = 56;
export const BLOCKS_N = S / BLOCK;
/** Metres between patch samples. */
export const PATCH_STEP = arg('step', 2);
export const PATCH_S = BLOCK / PATCH_STEP + 1;
/** A block is patched when at least PATCH_MIN_SAMPLES of its samples miss the base by more than this. */
export const PATCH_THRESHOLD = arg('threshold', 1.25);
export const PATCH_MIN_SAMPLES = 16;
if (!Number.isInteger(BASE_N) || !Number.isInteger(BLOCK / BASE_CELL) || !Number.isInteger(PATCH_S)) {
  throw new Error(`--cell must divide ${BLOCK} and --step must divide ${BLOCK}`);
}
/** Metres over which a patch fades out where it meets an unpatched block. */
export const FEATHER = 8;
export const ROUGH_MAX = 2;
/** Above this, a sea-connected sample is ground; below, the water surface the LiDAR saw. */
export const WATER_SURFACE_MAX = -1.5;
/** Where there is no LiDAR at all (open sea), the surface is taken at the flight's level. */
export const WATER_LEVEL_AT_FLIGHT = -2.05;
/** The bed may drop at most this many metres per metre away from the shoreline. */
export const BED_SLOPE = 0.06;
/** Highest tides reach about +3 m IGN69 at Saint-Nazaire: below that and sea-connected is shore. */
export const SHORE_MAX = 3;
export const STEEP_GRADIENT = 0.7;
export const NOISE: Omit<NoiseParams, 'scale'> = { seed: 1, wavelengths: [8, 4, 2, 1], gain: 0.5 };
/** The spill's flood runs on 2 m cells: fine enough for dikes and channels, light enough for RAM. */
export const SPILL_STEP = 2;
/** Hollows shallower than this are puddles: not worth keeping dry. */
export const SPILL_MIN = 0.1;
export { HAT } from '../../src/terrain/site.ts';
/**
 * EMODnet's DTM is referenced to the lowest astronomical tide: at Saint-Nazaire 0.06 m above chart
 * datum, itself 3.16 m below IGN69 (Shom). Its channel then sits about 13 m below chart datum.
 * (On the mudflats its 115 m cells read 0.6 to 3.3 m below the LiDAR: no datum to calibrate on.)
 */
export const LAT_IGN69 = -3.1;
/** A shore is a quay (or a cliff) when the ground rises this much within QUAY_REACH metres of the water. */
export const QUAY_RISE = 3.5;
export const QUAY_REACH = 3;
/** Off a quay the bed drops this many metres per metre: a wall, near enough. */
export const QUAY_SLOPE = 3;
/** Along quays, the sea is dredged to this (IGN69, about 12.8 m below chart datum) out to DREDGE_REACH m. */
export const DREDGED = -16;
export const DREDGE_REACH = 300;
/** Port basins: dredged this deep below their level, so a loaded ship floats at any tide. */
export const PORT_DEPTH = 15;
/** Ground in still water or dredged sea below this is dredged; ground standing above it is kept. */
export const DREDGE_ABOVE = 0.5;
/** A footprint whose ground stands this far above the ground around it is a structure the MNT kept. */
export const STRUCTURE_RISE = 1.5;
/** Walls: the drop that makes one, how far either side of the IGN line to look for it, the wall's half thickness, and how far the ground is squared off. */
export const WALL_DROP = 1.2;
export const WALL_SEARCH = 5;
/** Walls are 4 m thick: the ground's step, kept every 2 m, always falls inside one. */
export const WALL_HALF = 2;
/** The coping runs on this far over the ground on the high side. */
export const WALL_CAP = 2;
export const WALL_REACH = 3;
/** Walls this close (their faces, metres) are joined end to end, or decked across side by side. */
export const WALL_GAP = 5;
/** Walls stand within this many metres of a port basin or a canal (IGN's outlines and quay lines disagree by a few metres)… */
export const WALL_BASIN_REACH = 20;
/** …or where the water at their foot is this deep (IGN69): a berth dredged for ships. */
export const WALL_BERTH_FOOT = -5;
/** A sample this far beyond all its neighbours, the same way, is a spike. */
export const SPIKE = 2.5;
/** Still water also takes the flat surface just outside IGN's outline, out to this many metres. */
export const BODY_GROW = 12;
/**
 * The estuary's floor where EMODnet has no channel: the Loire's fairway is dredged to about 13 m
 * below chart datum (-16 m IGN69), and EMODnet reads 0 to 3 m over most of the estuary upstream
 * of the mouth, where it plainly has no survey of it.
 */
export const CHANNEL_FLOOR = -16;
/** The fairway dredged along the channel's middle: its width and how its sides rise (1 in 5). */
export const FAIRWAY_HALF = 125;
export const FAIRWAY_SIDE = 0.2;
/** Roads: how far beyond their edge the ground eases back. */
export const ROAD_SHOULDER = 4;


export const BASE_OFFSET = -50;
/** Base coefficients every 2 cm: a centimetre at most off, half the bits of the 1 cm it was. */
export const BASE_STEP = 0.02;
/** Spill and still-water levels to the centimetre. */
export const LEVEL = { offset: -50, step: 0.01 };
