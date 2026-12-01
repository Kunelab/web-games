import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { moonPosition, sunPosition } from './astro.ts';
import { classifyClouds, condensationLevel } from './cloud-types.ts';
import { compass, WeatherPlayback, type WeatherMonth } from './weather.ts';

const HERE = { lat: 47.2669, lon: -2.2016 };

/** The highest the Sun gets on a UTC day, sampled every minute. */
function noon(day: string): { altitude: number; azimuth: number } {
  let best = { altitude: -90, azimuth: 0 };
  for (let m = 0; m < 24 * 60; m++) {
    const p = sunPosition(Date.parse(`${day}T00:00:00Z`) + m * 60_000, HERE.lat, HERE.lon);
    if (p.altitude > best.altitude) best = p;
  }
  return best;
}

describe('astro', () => {
  it('puts the equinox noon Sun at 90° minus the latitude, due south', () => {
    const p = noon('2026-03-20');
    assert.ok(Math.abs(p.altitude - (90 - HERE.lat)) < 0.6, `${p.altitude}`);
    assert.ok(Math.abs(p.azimuth - 180) < 1, `${p.azimuth}`);
  });

  it('raises the solstice Sun by the tilt of the Earth', () => {
    const p = noon('2026-06-21');
    assert.ok(Math.abs(p.altitude - (90 - HERE.lat + 23.44)) < 0.3, `${p.altitude}`);
  });

  it('knows the full and the new moon of January 2026', () => {
    assert.ok(moonPosition(Date.parse('2026-01-03T10:03:00Z'), HERE.lat, HERE.lon).illumination > 0.99);
    const fresh = moonPosition(Date.parse('2026-01-18T19:52:00Z'), HERE.lat, HERE.lon);
    assert.ok(fresh.illumination < 0.01, `${fresh.illumination}`);
    assert.equal(moonPosition(Date.parse('2026-01-10T00:00:00Z'), HERE.lat, HERE.lon).waxing, false);
  });
});

function month(hours: number): WeatherMonth {
  const flat = (v: number) => new Array<number>(hours).fill(v);
  return {
    id: 'test',
    label: 'Test',
    start: '2026-01-01T00:00:00.000Z',
    hours,
    hourly: {
      temperature: flat(10),
      humidity: flat(80),
      dewPoint: flat(6.7),
      boundaryLayer: flat(800),
      precipitation: flat(0),
      snowfall: flat(0),
      code: flat(0),
      cloud: flat(50),
      cloudLow: flat(50),
      cloudMid: flat(0),
      cloudHigh: flat(0),
      wind: flat(5),
      windFrom: Array.from({ length: hours }, (_, h) => (h % 2 ? 10 : 350)),
      gust: flat(8),
      wind100: flat(10),
      // From the west: the air moves east.
      wind100From: flat(270),
      pressure: flat(1013),
      waveHeight: flat(1),
      waveFrom: flat(270),
      wavePeriod: flat(8),
      current: flat(0.2),
      currentTo: flat(90),
      seaTemperature: flat(12)
    },
    tide: { step: 600, values: Array.from({ length: hours * 6 }, (_, k) => 3 * Math.sin((k * Math.PI) / 37)), bridged: 0, modelled: 0 }
  };
}

describe('weather', () => {
  it('turns the wind through north, not south', () => {
    const c = new WeatherPlayback(month(4)).at(0.5);
    assert.ok(c.windFrom < 1 || c.windFrom > 359, `${c.windFrom}`);
    assert.equal(compass(c.windFrom), 'N');
  });

  it('passes the tide through the gauge readings', () => {
    const m = month(4);
    const w = new WeatherPlayback(m);
    for (const k of [3, 7, 12]) assert.ok(Math.abs(w.tideAt(k / 6).tide - m.tide.values[k]!) < 1e-9);
  });

  it('carries the clouds downwind', () => {
    const d = new WeatherPlayback(month(4)).drift(2);
    assert.ok(Math.abs(d.e - 72_000) < 1e-6 && Math.abs(d.n) < 1e-6, `${d.e}, ${d.n}`);
  });
});

describe('cloud types', () => {
  const base = new WeatherPlayback(month(4)).at(1);
  const sky = (change: Partial<typeof base>) => classifyClouds({ ...base, ...change });

  it('puts the cloud base where rising air condenses', () => {
    assert.equal(condensationLevel(20, 12), 1000);
  });

  it('heaps cumulus where the mixed air reaches the condensation level', () => {
    const s = sky({ temperature: 20, dewPoint: 12, boundaryLayer: 2000, cloudLow: 0.4 });
    assert.equal(s.low.genus, 'cumulus');
    assert.ok(Math.abs(s.low.base - 1000) < 1e-6 && s.low.thickness > 1000);
  });

  it('flattens a full low deck into stratocumulus, and rain under it into nimbostratus', () => {
    assert.equal(sky({ cloudLow: 0.9, boundaryLayer: 600 }).low.genus, 'stratocumulus');
    assert.equal(sky({ cloudLow: 0.95, code: 63, precipitation: 2 }).low.genus, 'nimbostratus');
  });

  it('reads a thunderstorm from rain falling in strong gusts', () => {
    const s = sky({ cloudLow: 0, cloudMid: 0.5, precipitation: 4, wind: 2, gust: 13 });
    assert.equal(s.low.genus, 'cumulonimbus');
    assert.ok(s.low.base + s.low.thickness > 8000);
  });

  it('veils the sky with cirrostratus when high cloud covers it', () => {
    assert.equal(sky({ cloudHigh: 0.9 }).high.genus, 'cirrostratus');
    assert.equal(sky({ cloudHigh: 0.3 }).high.genus, 'cirrus');
  });
});
