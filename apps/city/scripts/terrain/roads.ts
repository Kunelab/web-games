/**
 * The roads the viewer paints and the car drives on: IGN BD TOPO's sections at ground level (and
 * fords), by kind, with their width and lanes, simplified to 30 cm and cut to what `keep` keeps.
 */
import { type Road, RoadKind } from '../../src/terrain/roads-format.ts';
import { type Feature, lines } from './curate.ts';

const KINDS: Record<string, { kind: RoadKind; width: number }> = {
  'Type autoroutier': { kind: RoadKind.Paved, width: 10 },
  'Route à 2 chaussées': { kind: RoadKind.Paved, width: 7 },
  'Route à 1 chaussée': { kind: RoadKind.Paved, width: 5 },
  'Rond-point': { kind: RoadKind.Paved, width: 7 },
  Bretelle: { kind: RoadKind.Paved, width: 6 },
  'Route empierrée': { kind: RoadKind.Gravel, width: 3.5 },
  Chemin: { kind: RoadKind.Track, width: 3 },
  Sentier: { kind: RoadKind.Path, width: 1.5 }
};

/** Douglas–Peucker: the points that keep the line within `tolerance` metres. */
function simplify(pts: [number, number][], tolerance: number): [number, number][] {
  if (pts.length <= 2) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length > 0) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = pts[a]!;
    const [bx, by] = pts[b]!;
    const len = Math.hypot(bx - ax, by - ay) || 1;
    let worst = -1;
    let at = -1;
    for (let k = a + 1; k < b; k++) {
      const [px, py] = pts[k]!;
      const d = Math.abs((bx - ax) * (ay - py) - (ax - px) * (by - ay)) / len;
      if (d > worst) [worst, at] = [d, k];
    }
    if (worst > tolerance) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  return pts.filter((_, k) => keep[k]);
}

export function roadsForViewer(features: Feature[], x0: number, y0: number, keep: (e: number, n: number) => boolean): Road[] {
  const roads: Road[] = [];
  for (const f of features) {
    const p = f.properties;
    const position = String(p.position_par_rapport_au_sol ?? '0');
    if (position !== '0' && position !== 'Gué ou radier') continue;
    const spec = KINDS[String(p.nature ?? '')];
    if (!spec) continue;
    const width = Number(p.largeur_de_chaussee) > 0 ? Number(p.largeur_de_chaussee) : spec.width;
    const lanes = Number(p.nombre_de_voies) > 0 ? Number(p.nombre_de_voies) : 0;
    for (const line of lines(f, x0, y0)) {
      // Cut where the line leaves the map.
      let run: [number, number][] = [];
      const flush = () => {
        if (run.length >= 2) roads.push({ kind: spec.kind, width, lanes, points: simplify(run, 0.3) });
        run = [];
      };
      for (const pt of line) {
        if (keep(pt[0], pt[1])) run.push(pt);
        else flush();
      }
      flush();
    }
  }
  return roads;
}
