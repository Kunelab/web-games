/**
 * Four real months of Saint-Nazaire weather (scripts/weather/fetch.ts), played back: what the
 * sky, the wind and the sea were doing at any moment of them.
 */

export interface WeatherHourly {
  temperature: number[];
  humidity: number[];
  /** °C. */
  dewPoint: number[];
  /** How high the air near the ground mixes, m: cumulus grows where it reaches the condensation level. */
  boundaryLayer: number[];
  /** mm over the hour. */
  precipitation: number[];
  /** cm over the hour. */
  snowfall: number[];
  /** WMO weather code. */
  code: number[];
  /** Cloud cover, %. */
  cloud: number[];
  cloudLow: number[];
  cloudMid: number[];
  cloudHigh: number[];
  /** Wind at 10 m, m/s, and where it blows from, degrees from north. */
  wind: number[];
  windFrom: number[];
  gust: number[];
  /** Wind at 100 m: steadier, and what drives the low clouds. */
  wind100: number[];
  wind100From: number[];
  /** hPa. */
  pressure: number[];
  /** Significant wave height off the estuary, m, the direction it comes from, and its period, s. */
  waveHeight: number[];
  waveFrom: number[];
  wavePeriod: number[];
  /** Surface current, m/s, and where it flows to. */
  current: number[];
  currentTo: number[];
  seaTemperature: number[];
}

export interface WeatherMonth {
  id: string;
  label: string;
  /** ISO time of the first hour, UTC. */
  start: string;
  hours: number;
  hourly: WeatherHourly;
  /** The tide gauge's sea level, IGN69 metres, every `step` seconds. */
  tide: { step: number; values: number[]; bridged: number; modelled: number };
}

export interface WeatherFile {
  location: { name: string; lat: number; lon: number };
  datum: 'IGN69';
  attribution: string[];
  months: WeatherMonth[];
}

export interface Conditions {
  temperature: number;
  humidity: number;
  dewPoint: number;
  boundaryLayer: number;
  precipitation: number;
  snowfall: number;
  code: number;
  /** Cover as fractions, 0–1. */
  cloud: number;
  cloudLow: number;
  cloudMid: number;
  cloudHigh: number;
  wind: number;
  windFrom: number;
  gust: number;
  wind100: number;
  wind100From: number;
  pressure: number;
  waveHeight: number;
  waveFrom: number;
  wavePeriod: number;
  current: number;
  currentTo: number;
  seaTemperature: number;
  /** Sea level, IGN69 metres, and how fast it moves, metres per hour. */
  tide: number;
  tideRate: number;
}

const RAD = Math.PI / 180;

/** Directions interpolate as vectors, so 350° to 10° passes through north, not south. */
export function angleLerp(a: number, b: number, t: number, wa = 1, wb = 1): number {
  const x = (1 - t) * wa * Math.sin(a * RAD) + t * wb * Math.sin(b * RAD);
  const y = (1 - t) * wa * Math.cos(a * RAD) + t * wb * Math.cos(b * RAD);
  if (x === 0 && y === 0) return a;
  return (Math.atan2(x, y) / RAD + 360) % 360;
}

export class WeatherPlayback {
  /** Where the 100 m wind has carried the air since the month began, metres east and north, per hour. */
  private readonly driftE: Float64Array;
  private readonly driftN: Float64Array;
  readonly startMs: number;

  constructor(readonly month: WeatherMonth) {
    this.startMs = Date.parse(month.start);
    const { wind100, wind100From } = month.hourly;
    this.driftE = new Float64Array(month.hours + 1);
    this.driftN = new Float64Array(month.hours + 1);
    for (let h = 0; h < month.hours; h++) {
      // Blowing from θ means moving towards θ + 180°.
      const to = (wind100From[h]! + 180) * RAD;
      this.driftE[h + 1] = this.driftE[h]! + Math.sin(to) * wind100[h]! * 3600;
      this.driftN[h + 1] = this.driftN[h]! + Math.cos(to) * wind100[h]! * 3600;
    }
  }

  get hours(): number {
    return this.month.hours;
  }

  /** Conditions `hours` after the month's start (fractional), held at its ends. */
  at(hours: number): Conditions {
    const m = this.month.hourly;
    const h = Math.min(Math.max(hours, 0), this.month.hours - 1);
    const i = Math.floor(h);
    const j = Math.min(i + 1, this.month.hours - 1);
    const t = h - i;
    const lerp = (a: number[]) => a[i]! + (a[j]! - a[i]!) * t;
    const { tide, tideRate } = this.tideAt(hours);
    return {
      temperature: lerp(m.temperature),
      humidity: lerp(m.humidity),
      dewPoint: lerp(m.dewPoint),
      boundaryLayer: lerp(m.boundaryLayer),
      precipitation: lerp(m.precipitation),
      snowfall: lerp(m.snowfall),
      code: t < 0.5 ? m.code[i]! : m.code[j]!,
      cloud: lerp(m.cloud) / 100,
      cloudLow: lerp(m.cloudLow) / 100,
      cloudMid: lerp(m.cloudMid) / 100,
      cloudHigh: lerp(m.cloudHigh) / 100,
      wind: lerp(m.wind),
      windFrom: angleLerp(m.windFrom[i]!, m.windFrom[j]!, t, m.wind[i]! + 0.1, m.wind[j]! + 0.1),
      gust: lerp(m.gust),
      wind100: lerp(m.wind100),
      wind100From: angleLerp(m.wind100From[i]!, m.wind100From[j]!, t, m.wind100[i]! + 0.1, m.wind100[j]! + 0.1),
      pressure: lerp(m.pressure),
      waveHeight: lerp(m.waveHeight),
      waveFrom: angleLerp(m.waveFrom[i]!, m.waveFrom[j]!, t),
      wavePeriod: lerp(m.wavePeriod),
      current: lerp(m.current),
      currentTo: angleLerp(m.currentTo[i]!, m.currentTo[j]!, t, m.current[i]! + 0.01, m.current[j]! + 0.01),
      seaTemperature: lerp(m.seaTemperature),
      tide,
      tideRate
    };
  }

  /** The gauge's sea level through a Catmull-Rom curve, so the tide turns smoothly. */
  tideAt(hours: number): { tide: number; tideRate: number } {
    const { step, values } = this.month.tide;
    const last = values.length - 1;
    const x = Math.min(Math.max((hours * 3600) / step, 0), last);
    const k = Math.min(Math.floor(x), last - 1);
    const t = x - k;
    const p0 = values[Math.max(k - 1, 0)]!;
    const p1 = values[k]!;
    const p2 = values[k + 1]!;
    const p3 = values[Math.min(k + 2, last)]!;
    const a = -0.5 * p0 + 1.5 * p1 - 1.5 * p2 + 0.5 * p3;
    const b = p0 - 2.5 * p1 + 2 * p2 - 0.5 * p3;
    const c = -0.5 * p0 + 0.5 * p2;
    const tide = ((a * t + b) * t + c) * t + p1;
    const perStep = (3 * a * t + 2 * b) * t + c;
    return { tide, tideRate: (perStep * 3600) / step };
  }

  /**
   * How far the air at 100 m has moved since the month began, metres east and north: what the
   * clouds drift by, so scrubbing the time moves them back and forth consistently.
   */
  drift(hours: number): { e: number; n: number } {
    const h = Math.min(Math.max(hours, 0), this.month.hours);
    const i = Math.min(Math.floor(h), this.month.hours - 1);
    const t = h - i;
    return {
      e: this.driftE[i]! + (this.driftE[i + 1]! - this.driftE[i]!) * t,
      n: this.driftN[i]! + (this.driftN[i + 1]! - this.driftN[i]!) * t
    };
  }
}

/** WMO weather codes, as the sky would be described. */
export function describe(code: number): string {
  if (code === 0) return 'clear';
  if (code <= 2) return 'partly cloudy';
  if (code === 3) return 'overcast';
  if (code <= 48) return 'fog';
  if (code <= 55) return 'drizzle';
  if (code <= 57) return 'freezing drizzle';
  if (code <= 65) return code === 61 ? 'light rain' : code === 63 ? 'rain' : 'heavy rain';
  if (code <= 67) return 'freezing rain';
  if (code <= 77) return 'snow';
  if (code <= 82) return 'showers';
  if (code <= 86) return 'snow showers';
  return 'thunderstorm';
}

/** Sixteen compass points. */
export function compass(degrees: number): string {
  const points = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  return points[Math.round((((degrees % 360) + 360) % 360) / 22.5) % 16]!;
}
