/**
 * What the viewer downloads: the terrain pack, the walls and decks, the roads, the weather and
 * the hand edits saved so far.
 */
import type { EditsFile } from './terrain/edits.ts';
import { decodePack, inflateIfNeeded, type TerrainData } from './terrain/format.ts';
import { decodeRoads, type Road } from './terrain/roads-format.ts';
import { decodeWalls, type WallsData } from './terrain/walls-format.ts';
import type { WeatherFile } from './sky/weather.ts';

export const AREA = 'saint-nazaire';
export const PACK_URL = `${import.meta.env.BASE_URL}terrain/${AREA}.terrain`;
export const ORTHO_URL = `${import.meta.env.BASE_URL}terrain/${AREA}-ortho.jpg`;
export const WEATHER_URL = `${import.meta.env.BASE_URL}weather/${AREA}.json`;
export const EDITS_URL = `${import.meta.env.BASE_URL}terrain-edits/${AREA}.json`;
export const WALLS_URL = `${import.meta.env.BASE_URL}terrain/${AREA}-walls.bin`;
export const ROADS_URL = `${import.meta.env.BASE_URL}terrain/${AREA}-roads.bin`;
export const EDITS_SAVE_URL = `/__city/edits/${AREA}`;

export async function loadTerrain(): Promise<{ data: TerrainData; bytes: number }> {
  const res = await fetch(PACK_URL);
  if (!res.ok) {
    throw new Error(
      `No terrain at ${PACK_URL} (HTTP ${res.status}).\nBuild it first, in apps/city:\npnpm terrain:fetch && pnpm terrain:build`
    );
  }
  const packed = new Uint8Array(await res.arrayBuffer());
  return { data: decodePack(await inflateIfNeeded(packed)), bytes: packed.byteLength };
}

/** The quay and retaining walls and the decks the build found, if it wrote them. */
export async function loadWalls(): Promise<WallsData> {
  try {
    const res = await fetch(WALLS_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return decodeWalls(await inflateIfNeeded(new Uint8Array(await res.arrayBuffer())));
  } catch {
    return { half: 2, cap: 2, runs: [], decks: [] };
  }
}

/** The roads at ground level, if the build wrote them. */
export async function loadRoads(): Promise<Road[]> {
  try {
    const res = await fetch(ROADS_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return decodeRoads(await inflateIfNeeded(new Uint8Array(await res.arrayBuffer())));
  } catch {
    return [];
  }
}

/** The hand edits saved so far, if any. */
export async function loadEdits(): Promise<EditsFile | null> {
  const res = await fetch(EDITS_URL, { cache: 'no-store' });
  if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return null;
  return (await res.json()) as EditsFile;
}

export async function loadWeather(): Promise<WeatherFile> {
  const res = await fetch(WEATHER_URL);
  if (!res.ok) throw new Error(`No weather at ${WEATHER_URL} (HTTP ${res.status}).\nFetch it first, in apps/city:\npnpm weather:fetch`);
  return (await res.json()) as WeatherFile;
}
