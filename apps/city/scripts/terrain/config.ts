import path from 'node:path';

/**
 * The area: a disc in Lambert-93 (EPSG:2154, metres), stored as the square around it. Everything
 * downstream works in area coordinates: metres from the square's south-west corner, `e` east and
 * `n` north. The map is the disc; outside it the ground is held flat and the viewer draws nothing.
 *
 * The disc holds the first 14 km square (Lambert x 302–316 km, y 6692–6706 km: Saint-Nazaire, its
 * port and basins, the bridge, Saint-Brevin, Montoir, the edge of the Brière) whole, and around it
 * Pornichet and the bay to the west, more of the Brière, Donges' refinery, and the south bank.
 * It grew by 3,136 m each way (49 edit tiles of 64 m, 56 patch blocks of 56 m), so the old grids
 * line up with the new.
 */
export const AREA = {
  name: 'saint-nazaire',
  x0: 298_864,
  y0: 6_688_864,
  size: 20_272
} as const;
/** The map's disc: centred in the square, touching its sides. */
export const RADIUS = AREA.size / 2;
/** Beyond the disc, the ground the build still reads (shores and the bed are shaped from it). */
export const MARGIN = 300;
/** Further out, it is taken as high ground: the sea cannot come round the map's edge. */
export const OUTSIDE_GROUND = 20;

/** Whether area metres (e, n) are within `pad` metres beyond the map's disc. */
export function inDisc(e: number, n: number, pad = 0): boolean {
  // Squared: the build asks this of every one of 411 million samples.
  const de = e - RADIUS;
  const dn = n - RADIUS;
  return de * de + dn * dn <= (RADIUS + pad) * (RADIUS + pad);
}

/** IGN serves LiDAR HD in 1 km tiles; we take them at 1 m (the native grid is 50 cm). */
export const TILE = 1000;
export const LIDAR_STEP = 1;

const appDir = path.resolve(import.meta.dirname, '../..');
export const RAW_DIR = path.join(appDir, 'data/raw');
export const LIDAR_DIR = path.join(RAW_DIR, 'lidar-1m');
export const BATHY_FILE = path.join(RAW_DIR, 'emodnet-mean.tif');
export const OUT_DIR = path.join(appDir, 'public/terrain');
export const PACK_FILE = path.join(OUT_DIR, `${AREA.name}.terrain`);
export const ORTHO_FILE = path.join(OUT_DIR, `${AREA.name}-ortho.jpg`);
export const REPORT_FILE = path.join(RAW_DIR, '..', `${AREA.name}-report.json`);
export const HYDRO_FILE = path.join(RAW_DIR, 'bdtopo-surface-hydrographique.json');
/** IGN BD TOPO layers the build curates the ground with: footprints, tanks, quays and walls. */
export const BDTOPO_LAYERS = {
  batiment: path.join(RAW_DIR, 'bdtopo-batiment.json'),
  reservoir: path.join(RAW_DIR, 'bdtopo-reservoir.json'),
  construction_lineaire: path.join(RAW_DIR, 'bdtopo-construction-lineaire.json'),
  troncon_de_route: path.join(RAW_DIR, 'bdtopo-troncon-de-route.json')
} as const;
/** The quay and retaining walls the build finds, for the viewer to draw. */
export const WALLS_FILE = path.join(appDir, 'public/terrain', `${AREA.name}-walls.bin`);
/** The roads built by hand, for the viewer to draw and the car to drive on. */
export const ROADS_FILE = path.join(appDir, 'public/terrain', `${AREA.name}-roads.json`);
/** The ground painted by hand, as the build replayed it, for the viewer. */
export const SURFACE_FILE = path.join(appDir, 'public/terrain', `${AREA.name}-surface.bin`);
/** What the build checked and changed on its own, for a person to look over. */
export const QA_FILE = path.join(RAW_DIR, '..', `${AREA.name}-qa.json`);
/** The hand edits baked so far: a build input, kept in git (bake.ts). */
export const BAKED_EDITS_FILE = path.join(appDir, 'terrain-edits', `${AREA.name}.edits`);
/** Every hand stroke since the raster bake, replayed at every build (strokes.ts): kept in git. */
export const STROKES_FILE = path.join(appDir, 'terrain-edits', `${AREA.name}.strokes.gz`);
/** The viewer's latest saved edits, added to the strokes (or, from an older save, folded into the raster) by the next build. */
export const WORKING_EDITS_FILE = path.join(appDir, 'public/terrain-edits', `${AREA.name}.json`);
/** Where a folded working file goes afterwards, in case. */
export const EDITS_BACKUP_DIR = path.join(RAW_DIR, '..', 'edits-backup');

export function lidarTileUrl(tx: number, ty: number): string {
  // Pixel centres on whole metres: the box is shifted half a pixel, so sample (i, j) of a
  // tile sits exactly at Lambert (tx*1000 + i, ty*1000 + 999 - j).
  const x0 = tx * TILE - LIDAR_STEP / 2;
  const y0 = ty * TILE - LIDAR_STEP / 2;
  const params = new URLSearchParams({
    SERVICE: 'WMS',
    VERSION: '1.3.0',
    EXCEPTIONS: 'text/xml',
    REQUEST: 'GetMap',
    LAYERS: 'IGNF_LIDAR-HD_MNT_ELEVATION.ELEVATIONGRIDCOVERAGE.LAMB93',
    FORMAT: 'image/geotiff',
    STYLES: '',
    CRS: 'EPSG:2154',
    BBOX: `${x0},${y0},${x0 + TILE},${y0 + TILE}`,
    WIDTH: String(TILE / LIDAR_STEP),
    HEIGHT: String(TILE / LIDAR_STEP)
  });
  return `https://data.geopf.fr/wms-r?${params}`;
}

export function lidarTileFile(tx: number, ty: number): string {
  return path.join(LIDAR_DIR, `${tx}_${ty}.tif`);
}

/** Every 1 km tile that reaches the map's disc and its margin, by the Lambert kilometre of its south-west corner. */
export function lidarTiles(): { tx: number; ty: number }[] {
  const tiles = [];
  const cx = AREA.x0 + RADIUS;
  const cy = AREA.y0 + RADIUS;
  for (let ty = Math.floor(AREA.y0 / TILE); ty < Math.ceil((AREA.y0 + AREA.size) / TILE); ty++) {
    for (let tx = Math.floor(AREA.x0 / TILE); tx < Math.ceil((AREA.x0 + AREA.size) / TILE); tx++) {
      // The tile's nearest point to the disc's centre.
      const nx = Math.min(Math.max(cx, tx * TILE), (tx + 1) * TILE);
      const ny = Math.min(Math.max(cy, ty * TILE), (ty + 1) * TILE);
      if (Math.hypot(nx - cx, ny - cy) <= RADIUS + MARGIN) tiles.push({ tx, ty });
    }
  }
  return tiles;
}

export function orthoUrl(): string {
  // 4 to 5 m per pixel (the service gives 4,096 at most): enough to recognise every street,
  // light enough to keep as one texture.
  const px = Math.min(4096, Math.round(AREA.size / 4));
  const params = new URLSearchParams({
    SERVICE: 'WMS',
    VERSION: '1.3.0',
    REQUEST: 'GetMap',
    LAYERS: 'ORTHOIMAGERY.ORTHOPHOTOS',
    FORMAT: 'image/jpeg',
    STYLES: '',
    CRS: 'EPSG:2154',
    BBOX: `${AREA.x0},${AREA.y0},${AREA.x0 + AREA.size},${AREA.y0 + AREA.size}`,
    WIDTH: String(px),
    HEIGHT: String(px)
  });
  return `https://data.geopf.fr/wms-r?${params}`;
}

/** One page of a BD TOPO layer over the area, as GeoJSON in Lambert-93 (the service gives 5,000 at most). */
export function bdtopoUrl(layer: string, start: number): string {
  const params = new URLSearchParams({
    SERVICE: 'WFS',
    VERSION: '2.0.0',
    REQUEST: 'GetFeature',
    TYPENAMES: `BDTOPO_V3:${layer}`,
    SRSNAME: 'EPSG:2154',
    BBOX: `${AREA.x0},${AREA.y0},${AREA.x0 + AREA.size},${AREA.y0 + AREA.size},EPSG:2154`,
    OUTPUTFORMAT: 'application/json',
    COUNT: '5000',
    STARTINDEX: String(start)
  });
  return `https://data.geopf.fr/wfs/ows?${params}`;
}

/** IGN BD TOPO's water surfaces over the area, as GeoJSON in Lambert-93. */
export function hydroUrl(): string {
  const params = new URLSearchParams({
    SERVICE: 'WFS',
    VERSION: '2.0.0',
    REQUEST: 'GetFeature',
    TYPENAMES: 'BDTOPO_V3:surface_hydrographique',
    SRSNAME: 'EPSG:2154',
    BBOX: `${AREA.x0},${AREA.y0},${AREA.x0 + AREA.size},${AREA.y0 + AREA.size},EPSG:2154`,
    OUTPUTFORMAT: 'application/json',
    COUNT: '10000'
  });
  return `https://data.geopf.fr/wfs/ows?${params}`;
}

/** EMODnet's DTM on its native grid (1/16 arc-minute, about 115 m), over a lon/lat box. */
export function bathyUrl(box: { lonMin: number; latMin: number; lonMax: number; latMax: number }): string {
  const res = 1 / 960;
  const params = new URLSearchParams({
    service: 'wcs',
    version: '1.0.0',
    request: 'getcoverage',
    coverage: 'emodnet:mean',
    crs: 'EPSG:4326',
    BBOX: `${box.lonMin},${box.latMin},${box.lonMax},${box.latMax}`,
    format: 'image/tiff',
    interpolation: 'nearest',
    resx: String(res),
    resy: String(res)
  });
  return `https://ows.emodnet-bathymetry.eu/wcs?${params}`;
}

/**
 * Gates and sluices the bare-earth model leaves out, so the sea would run through them into the
 * marshes behind. Each is a line in Lambert-93 metres, raised to its crest (IGN69 metres) for the
 * spill's flood only; the ground itself is not changed.
 */
export const SPILL_BARRIERS: { name: string; line: [number, number][]; crest: number }[] = [];
