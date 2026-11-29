/**
 * Fetches four real months of weather at Saint-Nazaire, one per season, into one small JSON file
 * the viewer plays back: hourly weather (ERA5 reanalysis through Open-Meteo), hourly sea state
 * (Open-Meteo Marine) and the tide gauge's observed sea level every 10 minutes (Shom, REFMAR).
 *
 *   pnpm weather:fetch
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { WeatherFile, WeatherMonth } from '../../src/sky/weather.ts';

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT_FILE = path.join(appDir, 'public/weather/saint-nazaire.json');

/** The tide gauge, on the harbour's outer quay. */
const GAUGE = { id: 37, lat: 47.266862, lon: -2.20155 };
/** Shom: the gauge's chart datum is 3.16 m below IGN69, and its mean sea level is 3.61 m above it. */
const CHART_DATUM_IGN69 = -3.16;
const MEAN_SEA_LEVEL_IGN69 = 3.61 + CHART_DATUM_IGN69;
/** The nearest sea cell of the wave model, off the estuary's mouth. */
const SEA = { lat: 47.24, lon: -2.25 };
const TIDE_STEP = 600;

const MONTHS = [
  { id: 'winter', label: 'Winter', month: '2026-01' },
  { id: 'spring', label: 'Spring', month: '2026-04' },
  { id: 'summer', label: 'Summer', month: '2026-07' },
  { id: 'autumn', label: 'Autumn', month: '2026-10' }
] as const;

const WEATHER = {
  temperature_2m: 'temperature',
  relative_humidity_2m: 'humidity',
  dew_point_2m: 'dewPoint',
  boundary_layer_height: 'boundaryLayer',
  precipitation: 'precipitation',
  snowfall: 'snowfall',
  weather_code: 'code',
  cloud_cover: 'cloud',
  cloud_cover_low: 'cloudLow',
  cloud_cover_mid: 'cloudMid',
  cloud_cover_high: 'cloudHigh',
  wind_speed_10m: 'wind',
  wind_direction_10m: 'windFrom',
  wind_gusts_10m: 'gust',
  wind_speed_100m: 'wind100',
  wind_direction_100m: 'wind100From',
  surface_pressure: 'pressure'
} as const;

const MARINE = {
  wave_height: 'waveHeight',
  wave_direction: 'waveFrom',
  wave_period: 'wavePeriod',
  ocean_current_velocity: 'current',
  ocean_current_direction: 'currentTo',
  sea_surface_temperature: 'seaTemperature',
  sea_level_height_msl: 'seaLevelModel'
} as const;

async function getJson(url: string): Promise<unknown> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'user-agent': 'city-weather-fetch' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (error) {
      if (attempt >= 4) throw new Error(`${url}: ${String(error)}`);
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
}

const round = (v: number | null | undefined, digits: number) =>
  v === null || v === undefined || Number.isNaN(v) ? null : Math.round(v * 10 ** digits) / 10 ** digits;

const DIGITS: Record<string, number> = {
  temperature: 1,
  humidity: 0,
  dewPoint: 1,
  boundaryLayer: 0,
  precipitation: 1,
  snowfall: 2,
  code: 0,
  cloud: 0,
  cloudLow: 0,
  cloudMid: 0,
  cloudHigh: 0,
  wind: 1,
  windFrom: 0,
  gust: 1,
  wind100: 1,
  wind100From: 0,
  pressure: 1,
  waveHeight: 2,
  waveFrom: 0,
  wavePeriod: 1,
  current: 2,
  currentTo: 0,
  seaTemperature: 1,
  seaLevelModel: 2
};

/** Gaps in an hourly series: carried from the last value (the APIs rarely leave any). */
function fillHourly(values: (number | null)[]): number[] {
  let last = values.find((v) => v !== null) ?? 0;
  return values.map((v) => (v === null ? last : (last = v)));
}

async function month(m: (typeof MONTHS)[number]): Promise<WeatherMonth> {
  const [year, mon] = m.month.split('-').map(Number) as [number, number];
  const days = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  const startDate = `${m.month}-01`;
  const endDate = `${m.month}-${String(days).padStart(2, '0')}`;
  const hours = days * 24;
  const start = Date.UTC(year, mon - 1, 1);

  const weather = (await getJson(
    `https://archive-api.open-meteo.com/v1/archive?latitude=${GAUGE.lat}&longitude=${GAUGE.lon}` +
      `&start_date=${startDate}&end_date=${endDate}&hourly=${Object.keys(WEATHER).join(',')}` +
      '&timezone=GMT&wind_speed_unit=ms'
  )) as { hourly: Record<string, (number | null)[]> };
  const marine = (await getJson(
    `https://marine-api.open-meteo.com/v1/marine?latitude=${SEA.lat}&longitude=${SEA.lon}` +
      `&start_date=${startDate}&end_date=${endDate}&hourly=${Object.keys(MARINE).join(',')}` +
      '&timezone=GMT&cell_selection=sea'
  )) as { hourly: Record<string, (number | null)[]> };

  const hourly: Record<string, number[]> = {};
  for (const [api, name] of [...Object.entries(WEATHER), ...Object.entries(MARINE)]) {
    const source = (api in WEATHER ? weather : marine).hourly[api];
    if (!source) throw new Error(`${m.month}: no ${api}`);
    let values = source.slice(0, hours);
    // The marine API gives currents in km/h.
    if (name === 'current') values = values.map((v) => (v === null ? null : v / 3.6));
    hourly[name] = fillHourly(values.map((v) => round(v, DIGITS[name] ?? 2)));
  }

  // The gauge, every 10 minutes, in chart datum: to IGN69. Short gaps are bridged; longer ones
  // take the marine model's sea level, put on the gauge's mean.
  const steps = hours * (3600 / TIDE_STEP);
  const observed = new Array<number | null>(steps).fill(null);
  const gauge = (await getJson(
    `https://services.data.shom.fr/maregraphie/observation/json/${GAUGE.id}?sources=1` +
      `&dtStart=${startDate}T00:00:00Z&dtEnd=${endDate}T23:59:59Z&interval=10`
  )) as { data: { value: number; timestamp: string }[] };
  for (const { value, timestamp } of gauge.data) {
    const t = Date.parse(`${timestamp.replace(/\//g, '-').replace(' ', 'T')}Z`);
    const k = Math.round((t - start) / 1000 / TIDE_STEP);
    if (k >= 0 && k < steps && Number.isFinite(value)) observed[k] = value + CHART_DATUM_IGN69;
  }
  let bridged = 0;
  let modelled = 0;
  const tide = new Array<number>(steps);
  const model = hourly.seaLevelModel!;
  const modelAt = (k: number) => {
    const h = (k * TIDE_STEP) / 3600;
    const i = Math.min(Math.floor(h), hours - 1);
    const j = Math.min(i + 1, hours - 1);
    return model[i]! + (model[j]! - model[i]!) * (h - i) + MEAN_SEA_LEVEL_IGN69;
  };
  for (let k = 0; k < steps; k++) {
    if (observed[k] !== null) {
      tide[k] = observed[k]!;
      continue;
    }
    let a = k - 1;
    while (a >= 0 && observed[a] === null) a--;
    let b = k + 1;
    while (b < steps && observed[b] === null) b++;
    if (a >= 0 && b < steps && b - a <= 6) {
      tide[k] = observed[a]! + ((observed[b]! - observed[a]!) * (k - a)) / (b - a);
      bridged++;
    } else {
      tide[k] = modelAt(k);
      modelled++;
    }
  }
  delete hourly.seaLevelModel;

  console.log(
    `${m.label} ${m.month}: ${hours} h of weather, ${gauge.data.length} gauge readings, ` +
      `${bridged} bridged, ${modelled} from the model; tide ${Math.min(...tide).toFixed(2)} to ${Math.max(...tide).toFixed(2)} m`
  );
  return {
    id: m.id,
    label: m.label,
    start: new Date(start).toISOString(),
    hours,
    hourly: hourly as unknown as WeatherMonth['hourly'],
    tide: { step: TIDE_STEP, values: tide.map((v) => round(v, 2)!), bridged, modelled }
  };
}

const file: WeatherFile = {
  location: { name: 'Saint-Nazaire', lat: GAUGE.lat, lon: GAUGE.lon },
  datum: 'IGN69',
  attribution: [
    'Weather: ERA5 (Copernicus) via Open-Meteo, CC BY 4.0',
    'Sea state: Open-Meteo Marine, CC BY 4.0',
    'Tide: Shom / Grand Port Maritime Nantes Saint-Nazaire, REFMAR tide gauge 37'
  ],
  months: []
};
for (const m of MONTHS) file.months.push(await month(m));
await mkdir(path.dirname(OUT_FILE), { recursive: true });
await writeFile(OUT_FILE, JSON.stringify(file));
console.log(`${OUT_FILE}: ${(JSON.stringify(file).length / 1e3).toFixed(0)} kB`);
