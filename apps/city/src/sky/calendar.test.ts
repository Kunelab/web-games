import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

import { moonPosition, sunPosition } from './astro.ts';
import { Calendar, type CalendarState } from './calendar.ts';
import { blendSky, classifyClouds } from './cloud-types.ts';
import { type CloudState, COVER_HOURS, coverAt } from './clouds.ts';
import type { WeatherFile } from './weather.ts';

const file = JSON.parse(readFileSync(new URL('../../public/weather/saint-nazaire.json', import.meta.url), 'utf8')) as WeatherFile;
const calendar = new Calendar(file);

/** The largest change over 3 minutes of game time, across a stretch. */
function steadiness(state: Omit<CalendarState, 'hours'>, from: number, to: number) {
  const look = (hours: number) => {
    const m = calendar.at({ ...state, hours });
    return {
      sun: sunPosition(m.orbitMs, 47.27, -2.2, m.clockMs).altitude,
      tide: m.conditions.tide,
      cloud: m.conditions.cloud,
      wind: m.conditions.wind
    };
  };
  const worst = { sun: 0, tide: 0, cloud: 0, wind: 0 };
  for (let h = from; h < to; h += 0.05) {
    const a = look(h);
    const b = look(h + 0.05);
    for (const k of Object.keys(worst) as (keyof typeof worst)[]) worst[k] = Math.max(worst[k], Math.abs(a[k] - b[k]));
  }
  return worst;
}

describe('calendar', () => {
  it('fits the tide gauge with the Moon and the Sun to within half a metre', () => {
    assert.ok(calendar.tideRms < 0.5, `${calendar.tideRms}`);
  });

  it('plays the real year without a jump, bridges and the lap included', () => {
    const w = steadiness({ mode: 'year', pace: 1 }, calendar.yearHours - 900, calendar.yearHours + 50);
    assert.ok(w.sun < 0.8 && w.tide < 0.2 && w.cloud < 0.1 && w.wind < 0.5, JSON.stringify(w));
  });

  it('keeps fast seasons smooth across their midnights', () => {
    const w = steadiness({ mode: 'fast', pace: 7 }, 0, 24 * 20);
    assert.ok(w.sun < 0.8 && w.tide < 0.2 && w.cloud < 0.1 && w.wind < 0.6, JSON.stringify(w));
  });

  it('runs the Moon through its phases pace times as fast, days still at the clock', () => {
    const at = (hours: number) => calendar.at({ mode: 'fast', pace: 7, hours });
    const lit = (hours: number) => {
      const m = at(hours);
      return moonPosition(m.orbitMs, 47.27, -2.2, m.clockMs).illumination;
    };
    // Half a lunation is about 2.1 game days at ×7: new and full are that far apart.
    let lo = 1;
    let hi = 0;
    for (let h = 0; h < 24 * 4.3; h += 1) [lo, hi] = [Math.min(lo, lit(h)), Math.max(hi, lit(h))];
    assert.ok(lo < 0.05 && hi > 0.95, `${lo} ${hi}`);
    // Noon is still around 12:00 UTC-ish every game day.
    const noon = (day: number) => {
      let best = 0;
      let alt = -90;
      for (let h = 0; h < 24; h += 0.25) {
        const m = at(day * 24 + h);
        const a = sunPosition(m.orbitMs, 47.27, -2.2, m.clockMs).altitude;
        if (a > alt) [best, alt] = [h, a];
      }
      return best;
    };
    assert.ok(Math.abs(noon(1) - noon(30)) < 0.6, `${noon(1)} ${noon(30)}`);
  });
});

describe('clouds over time', () => {
  it("blends one hour's clouds into the next", () => {
    const a = classifyClouds(calendar.at({ mode: 'year', pace: 1, hours: 13 }).conditions);
    const b = classifyClouds(calendar.at({ mode: 'year', pace: 1, hours: 14 }).conditions);
    const mid = blendSky(a, b, 0.5);
    for (const k of ['low', 'mid', 'high'] as const) {
      const x = a[k].genus ? a[k].cover : 0;
      const y = b[k].genus ? b[k].cover : 0;
      assert.ok(Math.abs(mid[k].cover - (x + y) / 2) < 1e-9 || (!a[k].genus && !b[k].genus));
    }
  });

  it("brings the coming hours' cover from upwind", () => {
    const series = new Float32Array((2 * COVER_HOURS + 1) * 3);
    // Low cover rising from 0 to 1 over the 12 hours; the air moving east at 10 m/s.
    for (let k = 0; k <= 2 * COVER_HOURS; k++) series[k * 3] = k / (2 * COVER_HOURS);
    const state = { series, advect: [{ x: 1, z: 0, rate: 1 / 36_000 }] } as unknown as CloudState;
    assert.equal(coverAt(state, 0, 0, 0), 0.5);
    // 36 km west is upwind: the air there arrives in an hour, with the cover of an hour from now.
    assert.ok(Math.abs(coverAt(state, 0, -36_000, 0) - (COVER_HOURS + 1) / (2 * COVER_HOURS)) < 1e-6);
    assert.ok(coverAt(state, 0, 36_000, 0) < 0.5);
  });
});
