/**
 * The minimap, at the top right while walking or driving: the land around you from above, turned
 * so the way you face is up, with the roads and the quays on it. It zooms out as you go faster:
 * about 140 m around you on foot, half a kilometre at motorway speed, more when sprinting across
 * the map; smoothly, so it breathes rather than jumps.
 *
 * The land is one picture of the whole disc made once from the pack, a pixel per 8 m base cell:
 * its class's colour, shaded by the relief, the sea at mean level and the still water. Roads and
 * quays are drawn over it at every frame, at their real width (never thinner than a line).
 */
import { GroundClass, NO_BODY, type TerrainData } from './terrain/format.ts';
import { centreAt, centreCount, layout, type RoadSpec } from './terrain/road-design.ts';
import type { WallsData } from './terrain/walls-format.ts';

const COLOURS: Record<number, [number, number, number]> = {
  [GroundClass.Sea]: [92, 82, 66],
  [GroundClass.Shore]: [190, 176, 138],
  [GroundClass.Land]: [104, 132, 70],
  [GroundClass.Steep]: [140, 134, 126]
};
const SEA: [number, number, number] = [52, 82, 96];
const STILL: [number, number, number] = [66, 104, 122];

/** Metres a pixel: on foot, and how much more per m/s of speed; the most it ever shows. */
const NEAR = 1.4;
const PER_SPEED = 0.115;
const FAR = 30;

export class Minimap {
  readonly root: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private land: HTMLCanvasElement | null = null;
  private scale = NEAR;
  private last: { x: number; z: number } | null = null;
  private speed = 0;

  constructor(
    private readonly data: TerrainData,
    private readonly half: number
  ) {
    this.root = document.createElement('div');
    this.root.id = 'minimap';
    this.root.hidden = true;
    this.canvas = document.createElement('canvas');
    this.root.append(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
  }

  /** The whole disc, a pixel per base cell, made the first time the map is shown. */
  private makeLand(): HTMLCanvasElement {
    const { count, cell, first } = this.data.header.base;
    const canvas = document.createElement('canvas');
    canvas.width = count;
    canvas.height = count;
    const ctx = canvas.getContext('2d')!;
    const image = ctx.createImageData(count, count);
    const h = this.data.base;
    const centre = this.data.header.size / 2;
    for (let J = 0; J < count; J++) {
      for (let I = 0; I < count; I++) {
        const k = J * count + I;
        const at = ((count - 1 - J) * count + I) * 4;
        const e = first + I * cell;
        const n = first + J * cell;
        if (Math.hypot(e - centre, n - centre) > centre) {
          image.data.set([24, 28, 32, 255], at);
          continue;
        }
        let rgb: [number, number, number];
        if (this.data.body[k]! > NO_BODY) rgb = STILL;
        else if (h[k]! < 0 && this.data.spill[k]! < 0) rgb = SEA;
        else {
          // Lit from the north-west: slopes facing it lighter, the others darker.
          const dx = h[J * count + Math.min(I + 1, count - 1)]! - h[J * count + Math.max(I - 1, 0)]!;
          const dy = h[Math.min(J + 1, count - 1) * count + I]! - h[Math.max(J - 1, 0) * count + I]!;
          const shade = Math.min(Math.max(1 + (-dx + dy) * 0.045, 0.6), 1.35);
          const base = COLOURS[this.data.cls[k]!] ?? COLOURS[GroundClass.Land]!;
          rgb = [base[0] * shade, base[1] * shade, base[2] * shade];
        }
        image.data.set([rgb[0], rgb[1], rgb[2], 255], at);
      }
    }
    ctx.putImageData(image, 0, 0);
    return canvas;
  }

  /**
   * One frame: where you are (world x, z), which way you face (radians, 0 north, as the walker
   * and the car count it), and what to draw on the land.
   */
  update(dt: number, x: number, z: number, yaw: number, roads: readonly RoadSpec[], walls: WallsData): void {
    if (this.root.hidden) {
      this.last = null;
      return;
    }
    this.land ??= this.makeLand();
    // How fast, from how far it moved: walking, running, driving or sprinting alike.
    if (this.last && dt > 0) this.speed += (Math.hypot(x - this.last.x, z - this.last.z) / dt - this.speed) * Math.min(1, dt * 3);
    this.last = { x, z };
    const target = Math.min(NEAR + this.speed * PER_SPEED, FAR);
    this.scale += (target - this.scale) * Math.min(1, dt * 1.2);

    const size = this.root.clientWidth || 180;
    const ratio = Math.min(window.devicePixelRatio, 2);
    if (this.canvas.width !== Math.round(size * ratio)) {
      this.canvas.width = this.canvas.height = Math.round(size * ratio);
    }
    const c = this.ctx;
    const r = size / 2;
    const e = x + this.half;
    const n = this.half - z;
    const { count, cell, first } = this.data.header.base;
    c.setTransform(ratio, 0, 0, ratio, 0, 0);
    c.clearRect(0, 0, size, size);
    c.save();
    c.beginPath();
    c.arc(r, r, r - 1, 0, Math.PI * 2);
    c.clip();
    // Metres from here on: east right, north up, turned so the way you face is up.
    c.translate(r, r);
    c.rotate(yaw);
    c.scale(1 / this.scale, 1 / this.scale);
    c.translate(-e, n);
    c.imageSmoothingEnabled = true;
    c.drawImage(this.land, first - cell / 2, -(first + (count - 0.5) * cell), count * cell, count * cell);
    const reach = r * this.scale * 1.5;
    const near = (pe: number, pn: number) => Math.abs(pe - e) < reach && Math.abs(pn - n) < reach;
    // Quays: dark lines.
    c.strokeStyle = 'rgba(40, 38, 34, 0.9)';
    c.lineWidth = Math.max(4, 2 * this.scale);
    c.lineCap = 'round';
    c.lineJoin = 'round';
    for (const run of walls.runs) {
      if (!run.points.some((p) => near(p.e, p.n))) continue;
      c.beginPath();
      run.points.forEach((p, k) => (k === 0 ? c.moveTo(p.e, -p.n) : c.lineTo(p.e, -p.n)));
      c.stroke();
    }
    // Roads: their width, an edge, then the surface; every few metres when far out.
    const every = Math.max(1, Math.round(this.scale / 2));
    for (const pass of ['edge', 'surface'] as const) {
      for (const road of roads) {
        const count2 = centreCount(road);
        let inView = false;
        for (let k = 0; k < count2; k += 10) if (near(centreAt(road, k).e, centreAt(road, k).n)) inView = true;
        if (!inView) continue;
        const width = layout(road).paved * 2;
        c.strokeStyle = pass === 'edge' ? 'rgba(20, 22, 26, 0.85)' : '#c9c6bf';
        c.lineWidth = Math.max(width, 2.5 * this.scale) + (pass === 'edge' ? 2 * this.scale : 0);
        c.beginPath();
        for (let k = 0; k < count2; k += every) {
          const p = centreAt(road, k);
          if (k === 0) c.moveTo(p.e, -p.n);
          else c.lineTo(p.e, -p.n);
        }
        const end = centreAt(road, count2 - 1);
        c.lineTo(end.e, -end.n);
        c.stroke();
      }
    }
    c.restore();

    // You, at the middle, facing up; north on the rim.
    c.save();
    c.translate(r, r);
    c.fillStyle = '#f0a640';
    c.strokeStyle = 'rgba(0, 0, 0, 0.6)';
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(0, -9);
    c.lineTo(6.5, 7);
    c.lineTo(0, 3.5);
    c.lineTo(-6.5, 7);
    c.closePath();
    c.fill();
    c.stroke();
    c.rotate(yaw);
    c.translate(0, -(r - 11));
    c.rotate(-yaw);
    c.fillStyle = '#fff';
    c.font = '600 11px system-ui, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('N', 0, 0);
    c.restore();
    // The scale: how far the rim is.
    this.root.dataset.reach = `${Math.round((r * this.scale) / 10) * 10} m`;
  }
}
