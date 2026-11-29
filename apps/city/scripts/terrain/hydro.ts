/**
 * Still water from IGN BD TOPO's water surfaces: which ground is in fact a basin, a pond or a
 * canal, at the level the LiDAR saw its surface. Polygons are rasterised onto the 2 m grid the
 * spill uses, by scanlines with the even-odd rule, so holes (islands) come out.
 */
import { chamfer } from './grid.ts';

export interface WaterFeature {
  properties: { nature?: string; origine?: string; persistance?: string; cpx_toponyme_de_plan_d_eau?: string | null };
  geometry: { type: 'Polygon' | 'MultiPolygon'; coordinates: number[][][] | number[][][][] };
}

export type BodyKind = 'port' | 'canal' | 'artificial' | 'natural';

/** Which surfaces become still water, and how they are shaped. Marshes are wet ground, not water. */
export function bodyKind(f: WaterFeature): BodyKind | null {
  const { nature = '', origine = '', persistance = '' } = f.properties;
  if (nature === 'Retenue-bassin portuaire') return 'port';
  if (persistance !== 'Permanent') return null;
  if (nature.startsWith('Marais') || nature.includes("d'orage") || nature === 'Estuaire') return null;
  if (nature === 'Ecoulement canalisé' || nature === 'Canal') return 'canal';
  return origine.startsWith('Artificiel') ? 'artificial' : 'natural';
}

/**
 * Labels each cell of an m × m grid of `step` metre cells (row-major, south row first, origin at
 * Lambert x0, y0) with 1 + the index of the feature covering its centre, 0 for none. Later
 * features win where they overlap.
 */
export function rasterize(features: WaterFeature[], x0: number, y0: number, m: number, step: number): Uint16Array {
  const labels = new Uint16Array(m * m);
  const xs: number[] = [];
  features.forEach((f, index) => {
    const polygons = (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates) as number[][][][];
    const rings = polygons.flat();
    let minY = Infinity;
    let maxY = -Infinity;
    for (const ring of rings) {
      for (const p of ring) {
        minY = Math.min(minY, p[1]!);
        maxY = Math.max(maxY, p[1]!);
      }
    }
    const j0 = Math.max(0, Math.floor((minY - y0) / step - 0.5));
    const j1 = Math.min(m - 1, Math.ceil((maxY - y0) / step - 0.5));
    for (let j = j0; j <= j1; j++) {
      const y = y0 + (j + 0.5) * step;
      xs.length = 0;
      for (const ring of rings) {
        for (let k = 0; k + 1 < ring.length; k++) {
          const [ax, ay] = ring[k] as [number, number];
          const [bx, by] = ring[k + 1] as [number, number];
          if (ay <= y === by <= y) continue;
          xs.push(ax + ((y - ay) / (by - ay)) * (bx - ax));
        }
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const i0 = Math.max(0, Math.ceil((xs[k]! - x0) / step - 0.5));
        const i1 = Math.min(m - 1, Math.floor((xs[k + 1]! - x0) / step - 0.5));
        for (let i = i0; i <= i1; i++) labels[j * m + i] = index + 1;
      }
    }
  });
  return labels;
}

/** Chamfer distance (cells, 1 and √2) from every cell to the nearest cell where `outside` is true. */
export function distanceTo(outside: (k: number) => boolean, m: number): Float32Array {
  const dist = new Float32Array(m * m);
  for (let k = 0; k < m * m; k++) dist[k] = outside(k) ? 0 : 1e9;
  chamfer(dist, m);
  return dist;
}
