/**
 * Downloads everything the terrain build reads, into data/raw (git-ignored), skipping what is
 * already there:
 * - IGN LiDAR HD bare-ground model (MNT), 196 tiles of 1 km at 1 m, about 800 MB. Licence Ouverte 2.0.
 * - EMODnet's bathymetry over the area, about 115 m. CC BY 4.0.
 * - IGN's aerial photo at 4 m, a reference layer for the viewer. Licence Ouverte 2.0.
 */
import { existsSync } from 'node:fs';
import { mkdir, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  AREA,
  BATHY_FILE,
  bathyUrl,
  LIDAR_DIR,
  lidarTileFile,
  lidarTiles,
  lidarTileUrl,
  BDTOPO_LAYERS,
  bdtopoUrl,
  HYDRO_FILE,
  hydroUrl,
  ORTHO_FILE,
  orthoUrl
} from './config.ts';
import { fromLambert93 } from '../../src/terrain/lambert93.ts';

const CONCURRENCY = 6;

async function download(url: string, file: string, expect: { type: RegExp; minBytes: number }): Promise<number> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(180_000) });
      const type = res.headers.get('content-type') ?? '';
      const body = new Uint8Array(await res.arrayBuffer());
      if (!res.ok || !expect.type.test(type) || body.byteLength < expect.minBytes) {
        const hint = new TextDecoder().decode(body.subarray(0, 300)).replace(/\s+/g, ' ');
        throw new Error(`HTTP ${res.status} ${type}, ${body.byteLength} bytes: ${hint}`);
      }
      // Written aside then renamed, so an interrupted run never leaves a truncated file
      // that the next run would take as done.
      await writeFile(`${file}.part`, body);
      await rename(`${file}.part`, file);
      return body.byteLength;
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error(`${path.basename(file)}: ${String(lastError)}`);
}

async function fetchLidar(): Promise<void> {
  await mkdir(LIDAR_DIR, { recursive: true });
  const todo = lidarTiles().filter(({ tx, ty }) => !existsSync(lidarTileFile(tx, ty)));
  const total = lidarTiles().length;
  console.log(`LiDAR HD: ${total - todo.length}/${total} tiles already here, ${todo.length} to fetch`);
  let done = 0;
  let bytes = 0;
  const started = Date.now();
  const worker = async () => {
    for (let next = todo.shift(); next; next = todo.shift()) {
      // Awaited before adding: `bytes += await …` reads `bytes` first, losing the other workers' sums.
      const got = await download(lidarTileUrl(next.tx, next.ty), lidarTileFile(next.tx, next.ty), {
        type: /geotiff|tiff/,
        minBytes: 1_000_000
      });
      bytes += got;
      done++;
      if (done % 10 === 0 || todo.length === 0) {
        const s = (Date.now() - started) / 1000;
        console.log(`  ${done} tiles, ${(bytes / 1e6).toFixed(0)} MB, ${(bytes / 1e6 / s).toFixed(1)} MB/s`);
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
}

async function fetchBathy(): Promise<void> {
  if (existsSync(BATHY_FILE)) {
    console.log('EMODnet: already here');
    return;
  }
  // The area's corners in lon/lat, plus two grid cells of margin for the interpolation.
  const corners = [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1]
  ].map(([u, v]) => fromLambert93(AREA.x0 + u! * AREA.size, AREA.y0 + v! * AREA.size));
  const margin = 2 / 960;
  const box = {
    lonMin: Math.min(...corners.map((c) => c.lon)) - margin,
    lonMax: Math.max(...corners.map((c) => c.lon)) + margin,
    latMin: Math.min(...corners.map((c) => c.lat)) - margin,
    latMax: Math.max(...corners.map((c) => c.lat)) + margin
  };
  const bytes = await download(bathyUrl(box), BATHY_FILE, { type: /tiff/, minBytes: 10_000 });
  console.log(`EMODnet: ${(bytes / 1e3).toFixed(0)} kB`);
}

async function fetchHydro(): Promise<void> {
  if (existsSync(HYDRO_FILE)) {
    console.log(`water surfaces: ${HYDRO_FILE} already there`);
    return;
  }
  const bytes = await download(hydroUrl(), HYDRO_FILE, { type: /json/, minBytes: 1000 });
  console.log(`water surfaces: ${(bytes / 1e6).toFixed(1)} MB`);
}

/** A BD TOPO layer, page after page, into one GeoJSON file. */
async function fetchBdtopo(layer: keyof typeof BDTOPO_LAYERS): Promise<void> {
  const file = BDTOPO_LAYERS[layer];
  if (existsSync(file)) {
    console.log(`${layer}: ${file} already there`);
    return;
  }
  const features: unknown[] = [];
  for (let start = 0; ; start += 5000) {
    let page: { features?: unknown[] } | null = null;
    for (let attempt = 0; attempt < 5 && !page; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
      try {
        const res = await fetch(bdtopoUrl(layer, start), { signal: AbortSignal.timeout(180_000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        page = (await res.json()) as { features?: unknown[] };
      } catch (error) {
        console.warn(`${layer} from ${start}: ${String(error)}`);
      }
    }
    if (!page?.features) throw new Error(`${layer}: page at ${start} failed`);
    features.push(...page.features);
    if (page.features.length < 5000) break;
  }
  await writeFile(`${file}.part`, JSON.stringify({ type: 'FeatureCollection', features }));
  await rename(`${file}.part`, file);
  console.log(`${layer}: ${features.length} features`);
}

async function fetchOrtho(): Promise<void> {
  if (existsSync(ORTHO_FILE)) {
    console.log('Aerial photo: already here');
    return;
  }
  await mkdir(path.dirname(ORTHO_FILE), { recursive: true });
  const bytes = await download(orthoUrl(), ORTHO_FILE, { type: /jpeg/, minBytes: 100_000 });
  console.log(`Aerial photo: ${(bytes / 1e6).toFixed(1)} MB`);
}

await mkdir(path.dirname(BATHY_FILE), { recursive: true });
await fetchBathy();
await fetchOrtho();
await fetchHydro();
for (const layer of Object.keys(BDTOPO_LAYERS) as (keyof typeof BDTOPO_LAYERS)[]) await fetchBdtopo(layer);
await fetchLidar();
const size = (await Promise.all(lidarTiles().map(({ tx, ty }) => stat(lidarTileFile(tx, ty))))).reduce(
  (sum, s) => sum + s.size,
  0
);
console.log(`Done: ${(size / 1e6).toFixed(0)} MB of LiDAR on disk`);
