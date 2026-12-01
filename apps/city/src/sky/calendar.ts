/**
 * How the four real months play as time: two ways, to try.
 *
 * - Real year: January, April, July and October 2026 in turn, each as it was, joined by 2-day
 *   bridges. Across a bridge the weather blends from the last day of one month into the first day
 *   of the next, and the date slides on, so the Sun's path and the Moon's phase catch up smoothly
 *   (the Moon runs through its phases in those two days). Each lap of the year moves on a year.
 * - Fast seasons: the Earth turns once a game day, but the Sun and the Moon move along their
 *   orbits `k` times as fast, so a season passes in a quarter-year / k of game days, and the Moon
 *   waxes and wanes k times as often. Each game day takes its weather from the real month of that
 *   date (blended between months the data does not cover), its tide from a model fitted to the
 *   gauge and driven by the Moon, so high water still follows it.
 *
 * Game time is in hours. The weather of an hour, its sky and its tide are the same whenever it is
 * asked for, so scrubbing back and forth replays the same day.
 */
import { SITE } from '../terrain/site.ts';
import { tideDrivers } from './astro.ts';
import { angleLerp, type Conditions, type WeatherFile, WeatherPlayback } from './weather.ts';

export type CalendarMode = 'year' | 'fast';

export interface CalendarState {
  mode: CalendarMode;
  /** Game hours since the calendar's start. */
  hours: number;
  /** Fast seasons: days of orbit per game day. */
  pace: number;
}

export interface Moment {
  conditions: Conditions;
  /** Drives the season and the Moon's phase (UTC ms). */
  orbitMs: number;
  /** Drives day and night (UTC ms). */
  clockMs: number;
  /** The season whose data it mostly is, 0–3. */
  season: number;
  /** Between two seasons: the next one and how far into the bridge, 0–1. */
  bridge: { to: number; progress: number } | null;
}

const BRIDGE = 48;
const H = 3_600_000;
const DAY = 24 * H;
const YEAR_DAYS = 365.25;
/** A lap of the year moves the dates on by whole days, so the clock keeps its hours. */
const LAP_DAYS = 365;
const LON = SITE.lon;

const smooth = (t: number) => {
  const x = Math.min(Math.max(t, 0), 1);
  return x * x * (3 - 2 * x);
};

/** Conditions between a and b, `s` of the way: directions turn the short way round. */
export function blendConditions(a: Conditions, b: Conditions, s: number): Conditions {
  const out = { ...a };
  for (const key of Object.keys(a) as (keyof Conditions)[]) {
    if (key === 'code') out.code = s < 0.5 ? a.code : b.code;
    else if (key === 'windFrom' || key === 'wind100From' || key === 'waveFrom' || key === 'currentTo') out[key] = angleLerp(a[key], b[key], s);
    else out[key] = a[key] + (b[key] - a[key]) * s;
  }
  return out;
}

interface Segment {
  kind: 'month' | 'bridge';
  month: number;
  start: number;
  hours: number;
}

export class Calendar {
  readonly months: WeatherPlayback[];
  readonly segments: Segment[] = [];
  readonly yearHours: number;
  /** Tide = Σ coefficient × driver, fitted to the gauge on all four months (fitTide). */
  readonly tideModel: number[];
  readonly tideRms: number;
  /** Cumulative drift of the air, per game hour of a year lap / of fast seasons. */
  private readonly yearDrift: { e: Float64Array; n: Float64Array };
  private readonly fastDrift = new Map<number, { e: Float64Array; n: Float64Array }>();

  constructor(file: WeatherFile) {
    this.months = file.months.map((m) => new WeatherPlayback(m));
    let at = 0;
    this.months.forEach((m, k) => {
      this.segments.push({ kind: 'month', month: k, start: at, hours: m.hours });
      at += m.hours;
      this.segments.push({ kind: 'bridge', month: k, start: at, hours: BRIDGE });
      at += BRIDGE;
    });
    this.yearHours = at;
    const fit = fitTide(this.months);
    this.tideModel = fit.coefficients;
    this.tideRms = fit.rms;
    this.yearDrift = this.integrate(Math.ceil(this.yearHours), (h) => this.at({ mode: 'year', hours: h, pace: 1 }).conditions);
  }

  /** The tide the model gives at a moment, IGN69 metres, and its rate, metres per hour. */
  tideAt(orbitMs: number, clockMs: number): { tide: number; tideRate: number } {
    const z = (o: number, c: number) => {
      const f = tideFeatures(o, c);
      return f.reduce((sum, v, k) => sum + v * this.tideModel[k]!, 0);
    };
    const tide = z(orbitMs, clockMs);
    // Ten minutes of the day clock (the orbit keeps its own pace).
    const ahead = z(orbitMs, clockMs + H / 6);
    return { tide, tideRate: (ahead - tide) * 6 };
  }

  /** Where the game hour falls, and what it holds. */
  at(state: CalendarState): Moment {
    return state.mode === 'year' ? this.yearAt(state.hours) : this.fastAt(state.hours, state.pace);
  }

  /** Where the 100 m wind has carried the air since the calendar began, metres east and north. */
  drift(state: CalendarState): { e: number; n: number } {
    if (state.mode === 'year') {
      const laps = Math.floor(state.hours / this.yearHours);
      const h = state.hours - laps * this.yearHours;
      const d = this.yearDrift;
      const last = d.e.length - 1;
      return { e: laps * d.e[last]! + lerpAt(d.e, h), n: laps * d.n[last]! + lerpAt(d.n, h) };
    }
    let d = this.fastDrift.get(state.pace);
    const need = Math.ceil(state.hours) + 1;
    if (!d || d.e.length <= need) {
      d = this.integrate(Math.max(need * 2, 2000), (h) => this.fastAt(h, state.pace).conditions);
      this.fastDrift.set(state.pace, d);
    }
    return { e: lerpAt(d.e, state.hours), n: lerpAt(d.n, state.hours) };
  }

  /** The hours a mode spans before it starts again (fast seasons: one orbit of the Sun). */
  span(state: CalendarState): number {
    return state.mode === 'year' ? this.yearHours : (YEAR_DAYS * 24) / state.pace;
  }

  /** The game hour at which a season starts, on the lap the state is on. */
  seasonStart(state: CalendarState, season: number): number {
    const lap = Math.floor(state.hours / this.span(state)) * this.span(state);
    if (state.mode === 'year') return lap + this.segments.find((s) => s.kind === 'month' && s.month === season)!.start;
    const doy = (Date.parse(this.months[season]!.month.start) - Date.UTC(2026, 0, 1)) / DAY;
    return lap + (doy * 24) / state.pace;
  }

  private integrate(hours: number, conditions: (h: number) => Conditions): { e: Float64Array; n: Float64Array } {
    const e = new Float64Array(hours + 1);
    const n = new Float64Array(hours + 1);
    for (let h = 0; h < hours; h++) {
      const c = conditions(h + 0.5);
      // Blowing from θ means moving towards θ + 180°.
      const to = ((c.wind100From + 180) * Math.PI) / 180;
      e[h + 1] = e[h]! + Math.sin(to) * c.wind100 * 3600;
      n[h + 1] = n[h]! + Math.cos(to) * c.wind100 * 3600;
    }
    return { e, n };
  }

  private yearAt(hours: number): Moment {
    const lap = Math.floor(hours / this.yearHours);
    const h = hours - lap * this.yearHours;
    const shift = lap * LAP_DAYS * DAY;
    const seg = this.segments.find((s) => h >= s.start && h < s.start + s.hours) ?? this.segments[0]!;
    const local = h - seg.start;
    const a = this.months[seg.month]!;
    if (seg.kind === 'month') {
      const ms = a.startMs + local * H + shift;
      return { conditions: a.at(local), orbitMs: ms, clockMs: ms, season: seg.month, bridge: null };
    }
    // A bridge: the last day of this month and the first of the next, blended, their days
    // repeating so the weather keeps its daily round; the date slides from one to the other.
    const next = (seg.month + 1) % this.months.length;
    const b = this.months[next]!;
    const s = smooth(local / BRIDGE);
    const day = local % 24;
    // The month before: its last day again, easing out of where it ended over the first hour of
    // each day. The month after: its first day, easing into its own start over the last hour.
    const before = day < 1 ? blendConditions(a.at(a.hours - 0.01), a.at(a.hours - 23), day) : a.at(a.hours - 24 + day);
    const after = day >= 23 ? blendConditions(b.at(23), b.at(0), day - 23) : b.at(day);
    const conditions = blendConditions(before, after, s);
    const aEnd = a.startMs + a.hours * H + shift;
    // The next month on this lap, or January of the next lap.
    let bStart = b.startMs + shift;
    if (bStart < aEnd) bStart += LAP_DAYS * DAY;
    const orbitMs = aEnd + (bStart - aEnd) * s;
    const clockMs = aEnd + local * H;
    // The tide: the model, driven by the Moon as it runs through the bridge, set on the gauge's
    // own readings at both ends.
    const model = this.tideAt(orbitMs, clockMs);
    const fromA = a.tideAt(a.hours).tide - this.tideAt(aEnd, aEnd).tide;
    const intoB = b.tideAt(0).tide - this.tideAt(bStart, aEnd + BRIDGE * H).tide;
    conditions.tide = model.tide + fromA + (intoB - fromA) * s;
    conditions.tideRate = model.tideRate;
    return {
      conditions,
      orbitMs,
      clockMs,
      season: s < 0.5 ? seg.month : next,
      bridge: { to: next, progress: local / BRIDGE }
    };
  }

  private fastAt(hours: number, pace: number): Moment {
    const start = Date.UTC(2026, 0, 1);
    const clockMs = start + hours * H;
    const orbitMs = start + hours * pace * H;
    const day = Math.floor(hours / 24);
    const tod = hours - day * 24;
    // Each game day takes the weather of its orbit date; the last hour eases into the next day's.
    let conditions = this.weatherOfDate(day * pace, tod);
    if (tod > 23) conditions = blendConditions(conditions, this.weatherOfDate((day + 1) * pace, 0), smooth(tod - 23));
    const { tide, tideRate } = this.tideAt(orbitMs, clockMs);
    conditions.tide = tide;
    conditions.tideRate = tideRate;
    const doy = (((day * pace) % YEAR_DAYS) + YEAR_DAYS) % YEAR_DAYS;
    return { conditions, orbitMs, clockMs, season: this.nearestSeason(doy), bridge: null };
  }

  /** The weather of a day of the year (game days since January 1st × pace) at an hour of the day. */
  private weatherOfDate(days: number, tod: number): Conditions {
    const doy = ((days % YEAR_DAYS) + YEAR_DAYS) % YEAR_DAYS;
    const spans = this.months.map((m) => {
      const from = (m.startMs - Date.UTC(2026, 0, 1)) / DAY;
      return { m, from, to: from + m.hours / 24 };
    });
    const inside = spans.find((s) => doy >= s.from && doy < s.to);
    const dayOf = (s: (typeof spans)[number]) => {
      const len = s.m.hours / 24;
      return ((((Math.floor(doy) - Math.floor(s.from)) % len) + len) % len) * 24 + tod;
    };
    if (inside) return inside.m.at(dayOf(inside));
    // Between two months of data: the one before fades into the one after.
    const after = spans.find((s) => s.from > doy) ?? { ...spans[0]!, from: spans[0]!.from + YEAR_DAYS, to: spans[0]!.to + YEAR_DAYS };
    const before = [...spans].reverse().find((s) => s.to <= doy) ?? { ...spans[spans.length - 1]!, from: spans[spans.length - 1]!.from - YEAR_DAYS, to: spans[spans.length - 1]!.to - YEAR_DAYS };
    const s = smooth((doy - before.to) / (after.from - before.to));
    return blendConditions(before.m.at(dayOf(before)), after.m.at(dayOf(after)), s);
  }

  private nearestSeason(doy: number): number {
    let best = 0;
    let gap = Infinity;
    this.months.forEach((m, k) => {
      const mid = (m.startMs - Date.UTC(2026, 0, 1)) / DAY + m.hours / 48;
      const d = Math.min(Math.abs(doy - mid), YEAR_DAYS - Math.abs(doy - mid));
      if (d < gap) [best, gap] = [k, d];
    });
    return best;
  }
}

function lerpAt(a: Float64Array, h: number): number {
  const i = Math.min(Math.max(Math.floor(h), 0), a.length - 2);
  const t = Math.min(Math.max(h - i, 0), 1);
  return a[i]! + (a[i + 1]! - a[i]!) * t;
}

/**
 * What drives the tide at a moment: the Moon's passes (twice a lunar day, and once for the diurnal
 * part), stronger or weaker with its phase (springs a little after new and full moon).
 */
function tideFeatures(orbitMs: number, clockMs: number): number[] {
  const { moonHour, elongation } = tideDrivers(orbitMs, LON, clockMs);
  const h = (moonHour * Math.PI) / 180;
  const p = (2 * elongation * Math.PI) / 180;
  const c2 = Math.cos(2 * h);
  const s2 = Math.sin(2 * h);
  return [1, c2, s2, Math.cos(p) * c2, Math.cos(p) * s2, Math.sin(p) * c2, Math.sin(p) * s2, Math.cos(h), Math.sin(h)];
}

/** Least squares of the gauge's readings on the drivers, all four months, every 30 minutes. */
function fitTide(months: WeatherPlayback[]): { coefficients: number[]; rms: number } {
  const n = 9;
  const ata = Array.from({ length: n }, () => new Float64Array(n));
  const atb = new Float64Array(n);
  const samples: { f: number[]; z: number }[] = [];
  for (const m of months) {
    const { step, values } = m.month.tide;
    for (let k = 0; k < values.length; k += 3) {
      const ms = m.startMs + k * step * 1000;
      const f = tideFeatures(ms, ms);
      samples.push({ f, z: values[k]! });
      for (let i = 0; i < n; i++) {
        atb[i]! += f[i]! * values[k]!;
        for (let j = 0; j < n; j++) ata[i]![j]! += f[i]! * f[j]!;
      }
    }
  }
  // Gaussian elimination with partial pivoting.
  const a = ata.map((row, i) => [...row, atb[i]!]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r]![c]!) > Math.abs(a[p]![c]!)) p = r;
    [a[c], a[p]] = [a[p]!, a[c]!];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = a[r]![c]! / a[c]![c]!;
      for (let k = c; k <= n; k++) a[r]![k]! -= f * a[c]![k]!;
    }
  }
  const coefficients = a.map((row, i) => row[n]! / row[i]!);
  let sq = 0;
  for (const s of samples) sq += (s.f.reduce((sum, v, k) => sum + v * coefficients[k]!, 0) - s.z) ** 2;
  return { coefficients, rms: Math.sqrt(sq / samples.length) };
}
