/**
 * Which clouds the hour's weather makes, by the usual rules of thumb, and how each kind looks:
 * where its base is, how thick it is, whether it piles into heaps or spreads into a sheet.
 *
 * - The base of low cloud is the lifting condensation level: about 125 m per degree between the
 *   air and its dew point.
 * - Cumulus grows where the air mixed up from the ground (the boundary layer) reaches that level,
 *   and stops at the top of the mixing; showers make it tower, thunder makes cumulonimbus.
 *   The reanalysis never codes showers or thunder, so convection is read from the rain and the
 *   wind instead: rain falling in gusts well above the mean wind comes from a convective cloud.
 * - A full low deck is stratocumulus; with steady rain, nimbostratus; very low and damp, stratus.
 * - The middle layer is altocumulus when broken, altostratus when it covers the sky; the high
 *   layer cirrus, or cirrostratus when it veils it.
 */
import type { Conditions } from './weather.ts';

export type CloudGenus =
  | 'cumulus'
  | 'cumulus congestus'
  | 'cumulonimbus'
  | 'stratocumulus'
  | 'stratus'
  | 'nimbostratus'
  | 'altocumulus'
  | 'altostratus'
  | 'cirrus'
  | 'cirrostratus';

export interface CloudLayerShape {
  genus: CloudGenus | null;
  /** Fraction of the sky covered, 0–1. */
  cover: number;
  /** Height of the base and thickness at the thickest, metres. */
  base: number;
  thickness: number;
  /** Size of the cells, metres. */
  scale: number;
  /** 0 a flat sheet, 1 heaps with rounded tops whose height follows their strength. */
  form: number;
  /** How much the billows eat into the edges, 0–1. */
  erosion: number;
  /** Extinction per metre where the cloud is full. */
  density: number;
  /** Spreading at the top, for cumulonimbus, 0–1. */
  anvil: number;
}

export interface CloudSky {
  low: CloudLayerShape;
  mid: CloudLayerShape;
  high: CloudLayerShape;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
const none = (base: number): CloudLayerShape => ({ genus: null, cover: 0, base, thickness: 0, scale: 3000, form: 0, erosion: 0, density: 0, anvil: 0 });

/** Lifting condensation level, metres above the ground. */
export function condensationLevel(temperature: number, dewPoint: number): number {
  return Math.max(0, 125 * (temperature - dewPoint));
}

export function classifyClouds(c: Conditions): CloudSky {
  const lcl = condensationLevel(c.temperature, c.dewPoint);
  const mixing = c.boundaryLayer;
  const code = c.code;
  // Gusts far above the mean wind with the rain: downdrafts, so a convective cloud overhead.
  const gustiness = c.gust / Math.max(c.wind, 1);
  const thunder = code >= 95 || (c.precipitation >= 1.5 && gustiness > 2.2);
  const showers = (code >= 80 && code <= 86) || thunder || (c.precipitation >= 0.3 && gustiness > 1.9 && c.cloud < 0.95);
  const steadyRain = (code >= 61 && code <= 67) || (code >= 71 && code <= 77);
  const drizzle = code >= 51 && code <= 57;
  const fog = code === 45 || code === 48;

  let low: CloudLayerShape = none(Math.max(lcl, 300));
  // Convective cloud is often filed higher by the reanalysis: it still stands on a low base.
  const lowCover = fog ? Math.max(c.cloudLow, 0.95) : showers ? Math.max(c.cloudLow, c.cloudMid * 0.6, 0.35) : c.cloudLow;
  if (lowCover > 0.02) {
    const base = clamp(lcl, 150, 2500);
    if (thunder) {
      // Storm cells stand apart: a few towers, however much cloud the data files around them.
      low = { genus: 'cumulonimbus', cover: clamp(lowCover, 0.15, 0.3), base: clamp(lcl, 500, 1800), thickness: 8500, scale: 5200, form: 1, erosion: 0.45, density: 0.05, anvil: 0.85 };
    } else if (showers) {
      low = { genus: 'cumulus congestus', cover: clamp(lowCover, 0.2, 0.45), base: clamp(lcl, 400, 1800), thickness: 4200, scale: 3000, form: 1, erosion: 0.5, density: 0.04, anvil: 0 };
    } else if (steadyRain && lowCover > 0.6) {
      low = { genus: 'nimbostratus', cover: Math.max(lowCover, 0.92), base: clamp(lcl, 250, 900), thickness: 3200, scale: 9000, form: 0.1, erosion: 0.2, density: 0.022, anvil: 0 };
    } else if ((fog || drizzle || c.humidity > 94) && lcl < 450) {
      low = { genus: 'stratus', cover: lowCover, base: clamp(lcl, 60, 400), thickness: 420, scale: 7000, form: 0.05, erosion: 0.15, density: 0.02, anvil: 0 };
    } else if (lowCover < 0.75 && mixing > lcl + 150) {
      // Heaps topped by the mixing: fair-weather cumulus when shallow, taller when the air mixes deep.
      low = { genus: 'cumulus', cover: lowCover, base, thickness: clamp(mixing - lcl + 350, 350, 2200), scale: 1700, form: 1, erosion: 0.6, density: 0.03, anvil: 0 };
    } else {
      low = { genus: 'stratocumulus', cover: lowCover, base: clamp(Math.min(lcl, Math.max(mixing - 400, 300)), 300, 2000), thickness: 550, scale: 2300, form: 0.45, erosion: 0.45, density: 0.022, anvil: 0 };
    }
  }

  const lowTop = low.genus ? low.base + low.thickness : 0;
  let mid: CloudLayerShape = none(3200);
  // Nimbostratus and cumulonimbus already fill the middle of the sky.
  if (c.cloudMid > 0.02 && low.genus !== 'nimbostratus' && low.genus !== 'cumulonimbus') {
    const base = Math.max(2800, lowTop + 400);
    mid =
      c.cloudMid > 0.7
        ? { genus: 'altostratus', cover: c.cloudMid, base, thickness: 1400, scale: 9000, form: 0.05, erosion: 0.15, density: 0.008, anvil: 0 }
        : { genus: 'altocumulus', cover: c.cloudMid, base, thickness: 550, scale: 1100, form: 0.7, erosion: 0.6, density: 0.014, anvil: 0 };
  }

  // Cirrus sits higher in warm air (the tropopause rises in summer).
  const highBase = clamp(7000 + 120 * c.temperature, 6500, 10000);
  const high: CloudLayerShape =
    c.cloudHigh > 0.02
      ? c.cloudHigh > 0.75
        ? { genus: 'cirrostratus', cover: c.cloudHigh, base: highBase, thickness: 0, scale: 12000, form: 0, erosion: 0, density: 0, anvil: 0 }
        : { genus: 'cirrus', cover: c.cloudHigh, base: highBase, thickness: 0, scale: 9000, form: 0, erosion: 0, density: 0, anvil: 0 }
      : none(highBase);
  return { low, mid, high };
}


const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * Between two hours' skies, `t` of the way: every number eases across, so a layer thickens,
 * rises or flattens instead of switching. A layer coming or going grows from, or shrinks to, nothing.
 */
export function blendSky(a: CloudSky, b: CloudSky, t: number): CloudSky {
  const layer = (x: CloudLayerShape, y: CloudLayerShape): CloudLayerShape => {
    if (!x.genus && !y.genus) return t < 0.5 ? x : y;
    // A layer missing on one side keeps the other's shape, with no cover and no thickness.
    const from = x.genus ? x : { ...y, cover: 0, thickness: 0 };
    const to = y.genus ? y : { ...x, cover: 0, thickness: 0 };
    return {
      genus: t < 0.5 ? (x.genus ?? y.genus) : (y.genus ?? x.genus),
      cover: lerp(from.cover, to.cover, t),
      base: lerp(from.base, to.base, t),
      thickness: lerp(from.thickness, to.thickness, t),
      scale: lerp(from.scale, to.scale, t),
      form: lerp(from.form, to.form, t),
      erosion: lerp(from.erosion, to.erosion, t),
      density: lerp(from.density, to.density, t),
      anvil: lerp(from.anvil, to.anvil, t)
    };
  };
  return { low: layer(a.low, b.low), mid: layer(a.mid, b.mid), high: layer(a.high, b.high) };
}
