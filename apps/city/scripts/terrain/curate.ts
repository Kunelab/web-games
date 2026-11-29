/**
 * Curating the ground with IGN BD TOPO, after the lessons of the projects that rebuilt whole
 * countries (Denmark's and Britain's mapping agencies, Build The Earth, Arnis, Flight Simulator):
 *
 * - structures the bare-ground model kept (tanks, big buildings, the submarine base) are found by
 *   comparing a footprint's ground with a ring around it, and filled from the ring;
 * - quays and retaining walls (walls.ts) become walls the viewer draws, which a heightfield
 *   cannot hold;
 * - lone spikes and pits are smoothed away, and everything done is reported for a person to check.
 *
 * Grids are 1 m, row-major, south row first, in area metres (e east, n north from the south-west
 * corner); features are in Lambert-93.
 */

import { bilinear as at, chamfer, median, quantile } from './grid.ts';

export interface Feature {
  properties: Record<string, unknown>;
  geometry: { type: string; coordinates: unknown } | null;
}

type Ring = [number, number][];

/** A feature's polygons as rings in area metres (outer first, then holes). */
export function polygons(f: Feature, x0: number, y0: number): Ring[][] {
  if (!f.geometry) return [];
  const g = f.geometry;
  const raw = (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []) as number[][][][];
  return raw.map((poly) => poly.map((ring) => ring.map((p) => [p[0]! - x0, p[1]! - y0] as [number, number])));
}

/** A feature's lines in area metres. */
export function lines(f: Feature, x0: number, y0: number): Ring[] {
  if (!f.geometry) return [];
  const g = f.geometry;
  const raw = (g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : []) as number[][][];
  return raw.map((line) => line.map((p) => [p[0]! - x0, p[1]! - y0] as [number, number]));
}

function area(ring: Ring): number {
  let a = 0;
  for (let k = 0; k + 1 < ring.length; k++) a += ring[k]![0] * ring[k + 1]![1] - ring[k + 1]![0] * ring[k]![1];
  return Math.abs(a) / 2;
}

/** Calls `fill(i, j)` for each 1 m sample (i, j) inside the rings (even-odd), within [0, size). */
function scan(rings: Ring[], size: number, fill: (i: number, j: number) => void): void {
  let minY = Infinity;
  let maxY = -Infinity;
  for (const r of rings) for (const p of r) [minY, maxY] = [Math.min(minY, p[1]), Math.max(maxY, p[1])];
  const xs: number[] = [];
  for (let j = Math.max(0, Math.ceil(minY)); j <= Math.min(size - 1, Math.floor(maxY)); j++) {
    xs.length = 0;
    for (const r of rings) {
      for (let k = 0; k + 1 < r.length; k++) {
        const [ax, ay] = r[k]!;
        const [bx, by] = r[k + 1]!;
        if (ay <= j === by <= j) continue;
        xs.push(ax + ((j - ay) / (by - ay)) * (bx - ax));
      }
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      for (let i = Math.max(0, Math.ceil(xs[k]!)); i <= Math.min(size - 1, Math.floor(xs[k + 1]!)); i++) fill(i, j);
    }
  }
}


export interface StructureReport {
  layer: string;
  nature: string;
  e: number;
  n: number;
  area: number;
  /** How far the ground inside stood above the ground around, metres. */
  rise: number;
}

/**
 * Footprints whose ground stands clearly above the ground around them are structures the
 * bare-ground model kept: their inside becomes the plane fitted to a ring 2–5 m outside (other
 * footprints left out of the ring), easing into the real ground over the first 2 m outside.
 */
export function removeStructures(
  H: Float32Array,
  size: number,
  footprints: { layer: string; feature: Feature }[],
  x0: number,
  y0: number,
  minRise: number,
  /** Ground a person shaped: a footprint with any of it inside is left to them. */
  edited: (e: number, n: number) => boolean = () => false
): StructureReport[] {
  // All footprints on a 2 m grid, so a ring never takes a neighbour's roof for ground.
  const m = size / 2;
  const covered = new Uint8Array(m * m);
  const shapes = footprints.map(({ feature }) => polygons(feature, x0, y0));
  for (const shape of shapes) {
    for (const rings of shape) {
      scan(
        rings.map((r) => r.map(([x, y]) => [x / 2 - 0.25, y / 2 - 0.25] as [number, number])),
        m,
        (i, j) => (covered[j * m + i] = 1)
      );
    }
  }
  const reports: StructureReport[] = [];
  footprints.forEach(({ layer, feature }, index) => {
    for (const rings of shapes[index]!) {
      const outer = rings[0];
      if (!outer || area(outer) < 30) continue;
      let x0b = Infinity;
      let y0b = Infinity;
      let x1b = -Infinity;
      let y1b = -Infinity;
      for (const [x, y] of outer) [x0b, y0b, x1b, y1b] = [Math.min(x0b, x), Math.min(y0b, y), Math.max(x1b, x), Math.max(y1b, y)];
      const margin = 6;
      const i0 = Math.max(0, Math.floor(x0b) - margin);
      const j0 = Math.max(0, Math.floor(y0b) - margin);
      const i1 = Math.min(size - 1, Math.ceil(x1b) + margin);
      const j1 = Math.min(size - 1, Math.ceil(y1b) + margin);
      const w = i1 - i0 + 1;
      const h = j1 - j0 + 1;
      if (w <= 2 * margin || h <= 2 * margin || w * h > 2_000_000) continue;
      const inside = new Uint8Array(w * h);
      scan(rings, size, (i, j) => {
        if (i >= i0 && i <= i1 && j >= j0 && j <= j1) inside[(j - j0) * w + (i - i0)] = 1;
      });
      // Distance outside the footprint (chamfer), to find the ring and the easing band.
      const dist = new Float32Array(w * h);
      for (let k = 0; k < w * h; k++) dist[k] = inside[k] ? 0 : 1e9;
      chamfer(dist, w, h);
      let touched = false;
      for (let yy = 0; yy < h && !touched; yy += 2) for (let xx = 0; xx < w; xx += 2) if (inside[yy * w + xx] && edited(i0 + xx, j0 + yy)) touched = true;
      if (touched) continue;
      const inner: number[] = [];
      const ring: { x: number; y: number; z: number }[] = [];
      for (let yy = 0; yy < h; yy++) {
        for (let xx = 0; xx < w; xx++) {
          const k = yy * w + xx;
          const z = H[(j0 + yy) * size + i0 + xx]!;
          if (inside[k]) inner.push(z);
          else if (dist[k]! >= 2 && dist[k]! <= 5 && !covered[((j0 + yy) >> 1) * m + ((i0 + xx) >> 1)]) ring.push({ x: xx, y: yy, z });
        }
      }
      if (inner.length < 20 || ring.length < 12) continue;
      const rise = median(inner) - quantile(ring.map((r) => r.z), 0.3);
      if (rise < minRise) continue;
      // The ground around as a plane, refitted without the ring's high outliers (walls, rubble).
      let plane = fitPlane(ring);
      const cut = ring.filter((r) => r.z - (plane.a + plane.b * r.x + plane.c * r.y) < 0.75);
      if (cut.length >= 8) plane = fitPlane(cut);
      for (let yy = 0; yy < h; yy++) {
        for (let xx = 0; xx < w; xx++) {
          const k = yy * w + xx;
          const d = dist[k]!;
          if (d >= 2) continue;
          const g = (j0 + yy) * size + i0 + xx;
          const flat = plane.a + plane.b * xx + plane.c * yy;
          if (inside[k]) H[g] = flat;
          else if (H[g]! > flat) H[g] = flat + (H[g]! - flat) * (d / 2) * (d / 2);
        }
      }
      reports.push({
        layer,
        nature: String(feature.properties.nature ?? ''),
        e: Math.round((x0b + x1b) / 2),
        n: Math.round((y0b + y1b) / 2),
        area: Math.round(area(outer)),
        rise: Math.round(rise * 10) / 10
      });
    }
  });
  return reports;
}

function fitPlane(points: { x: number; y: number; z: number }[]): { a: number; b: number; c: number } {
  // Least squares z = a + b x + c y, around the centroid for stability.
  let sx = 0;
  let sy = 0;
  let sz = 0;
  for (const p of points) [sx, sy, sz] = [sx + p.x, sy + p.y, sz + p.z];
  const n = points.length;
  const [mx, my, mz] = [sx / n, sy / n, sz / n];
  let xx = 0;
  let xy = 0;
  let yy = 0;
  let xz = 0;
  let yz = 0;
  for (const p of points) {
    const dx = p.x - mx;
    const dy = p.y - my;
    const dz = p.z - mz;
    xx += dx * dx;
    xy += dx * dy;
    yy += dy * dy;
    xz += dx * dz;
    yz += dy * dz;
  }
  const det = xx * yy - xy * xy;
  const b = Math.abs(det) > 1e-6 ? (xz * yy - yz * xy) / det : 0;
  const c = Math.abs(det) > 1e-6 ? (yz * xx - xz * xy) / det : 0;
  return { a: mz - b * mx - c * my, b, c };
}

/**
 * Lone spikes and pits (a sample more than `limit` metres beyond all eight neighbours, the same
 * way) take their neighbours' median, unless `keep` says the sample was shaped on purpose.
 */
export function removeSpikes(H: Float32Array, size: number, limit: number, keep: (i: number, j: number) => boolean): { e: number; n: number; by: number }[] {
  const found: { e: number; n: number; by: number }[] = [];
  const around = new Float64Array(8);
  for (let j = 1; j < size - 1; j++) {
    for (let i = 1; i < size - 1; i++) {
      const k = j * size + i;
      const z = H[k]!;
      let lo = Infinity;
      let hi = -Infinity;
      let c = 0;
      for (let b = -1; b <= 1; b++) {
        for (let a = -1; a <= 1; a++) {
          if (a === 0 && b === 0) continue;
          const v = H[k + b * size + a]!;
          around[c++] = v;
          lo = Math.min(lo, v);
          hi = Math.max(hi, v);
        }
      }
      if (z - hi <= limit && lo - z <= limit) continue;
      if (keep(i, j)) continue;
      const sorted = Array.from(around).sort((x, y) => x - y);
      const m = (sorted[3]! + sorted[4]!) / 2;
      found.push({ e: i, n: j, by: Math.round((z - m) * 10) / 10 });
      H[k] = m;
    }
  }
  return found;
}

/** Road widths by IGN's nature where the section gives none, metres; natures left out are not smoothed. */
const ROAD_WIDTH: Record<string, number> = {
  'Type autoroutier': 10,
  'Route à 2 chaussées': 7,
  'Route à 1 chaussée': 5,
  'Rond-point': 7,
  Bretelle: 6,
  'Route empierrée': 3.5,
  Chemin: 3
};

/**
 * Evens the ground along roads, the way a road is built: level across its width, smooth along
 * it (a 6 m Gaussian on the profile), every road meeting a junction at the same height, and the
 * verges easing back into the ground over `shoulder` metres. Bridges and tunnels are left alone
 * (the ground under a bridge is the river), and so is ground a person shaped.
 */
export function smoothRoads(
  H: Float32Array,
  size: number,
  features: Feature[],
  x0: number,
  y0: number,
  shoulder: number,
  edited: (e: number, n: number) => boolean,
  /** Told of every sample a road covers (weight 1 on the road, easing to 0 across the verge). */
  onRoad: (e: number, n: number, weight: number) => void = () => {}
): { sections: number; metres: number } {
  interface Road {
    pts: [number, number][];
    /** Arc length at each point. */
    arc: number[];
    half: number;
    /** Ground every 2 m along the road. */
    profile: Float64Array;
  }
  const roads: Road[] = [];
  for (const f of features) {
    const p = f.properties;
    if (String(p.position_par_rapport_au_sol ?? '0') !== '0') continue;
    const fallback = ROAD_WIDTH[String(p.nature ?? '')];
    if (fallback === undefined) continue;
    const width = Number(p.largeur_de_chaussee) > 0 ? Number(p.largeur_de_chaussee) : fallback;
    for (const pts of lines(f, x0, y0)) {
      if (pts.length < 2) continue;
      const arc = [0];
      for (let k = 1; k < pts.length; k++) arc.push(arc[k - 1]! + Math.hypot(pts[k]![0] - pts[k - 1]![0], pts[k]![1] - pts[k - 1]![1]));
      const length = arc[arc.length - 1]!;
      if (length < 4) continue;
      roads.push({ pts, arc, half: width / 2, profile: new Float64Array(Math.ceil(length / 2) + 1) });
    }
  }
  /** A point and the road's direction at an arc length. */
  const along = (r: Road, s: number) => {
    let k = 1;
    while (k < r.arc.length - 1 && r.arc[k]! < s) k++;
    const [ax, ay] = r.pts[k - 1]!;
    const [bx, by] = r.pts[k]!;
    const len = r.arc[k]! - r.arc[k - 1]! || 1;
    const t = Math.min(Math.max((s - r.arc[k - 1]!) / len, 0), 1);
    return { e: ax + (bx - ax) * t, n: ay + (by - ay) * t, ux: (bx - ax) / len, uy: (by - ay) / len };
  };
  // Level across: the mean of the ground over the road's width, every 2 m. Then smooth along.
  for (const r of roads) {
    const raw = new Float64Array(r.profile.length);
    for (let k = 0; k < raw.length; k++) {
      const p = along(r, Math.min(k * 2, r.arc[r.arc.length - 1]!));
      let sum = 0;
      let count = 0;
      for (let d = -r.half; d <= r.half + 1e-6; d += 1) {
        sum += at(H, size, p.e - p.uy * d, p.n + p.ux * d);
        count++;
      }
      raw[k] = sum / count;
    }
    for (let k = 0; k < raw.length; k++) {
      let sum = 0;
      let weight = 0;
      for (let j = Math.max(0, k - 9); j <= Math.min(raw.length - 1, k + 9); j++) {
        const w = Math.exp(-(((j - k) * 2) ** 2) / (2 * 6 * 6));
        sum += raw[j]! * w;
        weight += w;
      }
      r.profile[k] = sum / weight;
    }
  }
  // Junctions: every road ending at the same point (within a metre) meets it at their mean
  // height, the difference eased out over 20 m.
  const nodes = new Map<string, { sum: number; count: number }>();
  const nodeKey = (p: [number, number]) => `${Math.round(p[0])},${Math.round(p[1])}`;
  for (const r of roads) {
    for (const [p, z] of [
      [r.pts[0]!, r.profile[0]!],
      [r.pts[r.pts.length - 1]!, r.profile[r.profile.length - 1]!]
    ] as const) {
      const node = nodes.get(nodeKey(p)) ?? { sum: 0, count: 0 };
      node.sum += z;
      node.count++;
      nodes.set(nodeKey(p), node);
    }
  }
  for (const r of roads) {
    const last = r.profile.length - 1;
    const first = nodes.get(nodeKey(r.pts[0]!))!;
    const end = nodes.get(nodeKey(r.pts[r.pts.length - 1]!))!;
    const fixA = first.sum / first.count - r.profile[0]!;
    const fixB = end.sum / end.count - r.profile[last]!;
    for (let k = 0; k <= last; k++) {
      r.profile[k]! += fixA * Math.max(0, 1 - (k * 2) / 20) + fixB * Math.max(0, 1 - ((last - k) * 2) / 20);
    }
  }
  // Onto the ground, a tile of 256 m at a time: each sample takes the nearest road's profile.
  const TILE = 256;
  const tiles = Math.ceil(size / TILE);
  const byTile = new Map<number, { r: Road; k: number }[]>();
  for (const r of roads) {
    const reach = r.half + shoulder;
    for (let k = 0; k + 1 < r.pts.length; k++) {
      const [ax, ay] = r.pts[k]!;
      const [bx, by] = r.pts[k + 1]!;
      for (let ty = Math.max(0, Math.floor((Math.min(ay, by) - reach) / TILE)); ty <= Math.min(tiles - 1, Math.floor((Math.max(ay, by) + reach) / TILE)); ty++) {
        for (let tx = Math.max(0, Math.floor((Math.min(ax, bx) - reach) / TILE)); tx <= Math.min(tiles - 1, Math.floor((Math.max(ax, bx) + reach) / TILE)); tx++) {
          const key = ty * tiles + tx;
          if (!byTile.has(key)) byTile.set(key, []);
          byTile.get(key)!.push({ r, k });
        }
      }
    }
  }
  const best = new Float32Array(TILE * TILE);
  const target = new Float32Array(TILE * TILE);
  const weight = new Float32Array(TILE * TILE);
  let touched = 0;
  for (const [key, segments] of byTile) {
    const tx = (key % tiles) * TILE;
    const ty = Math.floor(key / tiles) * TILE;
    best.fill(1e9);
    weight.fill(0);
    for (const { r, k } of segments) {
      const [ax, ay] = r.pts[k]!;
      const [bx, by] = r.pts[k + 1]!;
      const len = r.arc[k + 1]! - r.arc[k]!;
      if (len < 1e-6) continue;
      const ux = (bx - ax) / len;
      const uy = (by - ay) / len;
      const reach = r.half + shoulder;
      const i0 = Math.max(tx, Math.floor(Math.min(ax, bx) - reach));
      const i1 = Math.min(tx + TILE - 1, size - 1, Math.ceil(Math.max(ax, bx) + reach));
      const j0 = Math.max(ty, Math.floor(Math.min(ay, by) - reach));
      const j1 = Math.min(ty + TILE - 1, size - 1, Math.ceil(Math.max(ay, by) + reach));
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const t = Math.min(Math.max((i - ax) * ux + (j - ay) * uy, 0), len);
          const d = Math.hypot(i - (ax + ux * t), j - (ay + uy * t));
          if (d > reach) continue;
          const local = (j - ty) * TILE + (i - tx);
          if (d >= best[local]!) continue;
          best[local] = d;
          const s = (r.arc[k]! + t) / 2;
          const p0 = Math.min(Math.floor(s), r.profile.length - 1);
          const p1 = Math.min(p0 + 1, r.profile.length - 1);
          target[local] = r.profile[p0]! + (r.profile[p1]! - r.profile[p0]!) * (s - p0);
          const x = Math.min(Math.max((d - r.half) / shoulder, 0), 1);
          weight[local] = 1 - x * x * (3 - 2 * x);
        }
      }
    }
    for (let j = 0; j < TILE && ty + j < size; j++) {
      for (let i = 0; i < TILE && tx + i < size; i++) {
        const local = j * TILE + i;
        const w = weight[local]!;
        if (w <= 0 || edited(tx + i, ty + j)) continue;
        onRoad(tx + i, ty + j, w);
        const g = (ty + j) * size + tx + i;
        H[g] = H[g]! + (target[local]! - H[g]!) * w;
        touched++;
      }
    }
  }
  return { sections: roads.length, metres: touched };
}
