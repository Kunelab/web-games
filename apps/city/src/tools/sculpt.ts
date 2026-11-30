/**
 * Sculpt: brushes that paint the hand-edit layer (terrain/edits.ts) straight onto the ground:
 * Raise, Lower, Flatten (to where the stroke starts, or a typed level), Smooth and Restore.
 */
import { TerrainEdits, type EditTile } from '../terrain/edits.ts';
import { choices, choose, type Picked, type Tool, type ToolHost } from './tool.ts';

export type Brush = 'raise' | 'lower' | 'flatten' | 'smooth' | 'restore';

const BRUSHES: { id: Brush; label: string; key: string; hint: string }[] = [
  { id: 'raise', label: 'Raise', key: '1', hint: 'Lifts the ground, most at the centre.' },
  { id: 'lower', label: 'Lower', key: '2', hint: 'Digs the ground down.' },
  { id: 'flatten', label: 'Flatten', key: '3', hint: 'Levels the ground to the height where the stroke starts, or to the level typed below, and takes its bumps away.' },
  { id: 'smooth', label: 'Smooth', key: '4', hint: 'Evens out bumps, steps and zigzags.' },
  { id: 'restore', label: 'Restore', key: '5', hint: 'Brings the original ground back under the brush.' }
];

export class SculptTool implements Tool {
  readonly id = 'sculpt' as const;
  readonly label = 'Sculpt';
  readonly panel = document.createElement('div');
  brush: Brush = 'raise';
  radius = 12;
  strength = 1;
  /** A typed level for Flatten; null levels to where each stroke starts. */
  level: number | null = null;
  private strokeLevel = 0;
  private readonly radiusInput: HTMLInputElement;

  constructor(private readonly host: ToolHost) {
    this.panel.innerHTML = `
      ${choices('brush', BRUSHES)}
      <div class="hint" data-hint></div>
      <label class="row"><span>Radius</span><input type="range" min="1" max="80" step="1" data-radius /><b data-radius-value></b></label>
      <label class="row"><span>Strength</span><input type="range" min="0.1" max="5" step="0.1" data-strength /><b data-strength-value></b></label>
      <label class="row" data-level-row><span>Level</span><input type="number" step="0.1" placeholder="where the stroke starts" data-level /><b>m</b></label>`;
    this.radiusInput = this.panel.querySelector('[data-radius]')!;
    const strength = this.panel.querySelector<HTMLInputElement>('[data-strength]')!;
    const level = this.panel.querySelector<HTMLInputElement>('[data-level]')!;
    this.radiusInput.value = String(this.radius);
    strength.value = String(this.strength);
    this.panel.addEventListener('click', (event) => {
      const b = (event.target as HTMLElement).closest<HTMLElement>('[data-brush]');
      if (b) this.select(b.dataset.brush as Brush);
    });
    this.panel.addEventListener('input', (event) => {
      const input = event.target as HTMLInputElement;
      if (input === this.radiusInput) this.radius = Number(input.value);
      if (input === strength) this.strength = Number(strength.value);
      if (input === level) this.level = level.value.trim() === '' ? null : Number(level.value);
      this.showValues();
    });
    this.select(this.brush);
  }

  drags(): boolean {
    return true;
  }

  activate(): void {}

  deactivate(): void {}

  private select(brush: Brush): void {
    this.brush = brush;
    choose(this.panel, 'brush', brush);
    this.panel.querySelector('[data-hint]')!.textContent = BRUSHES.find((t) => t.id === brush)!.hint;
    (this.panel.querySelector('[data-level-row]') as HTMLElement).hidden = brush !== 'flatten';
    this.showValues();
  }

  private showValues(): void {
    this.panel.querySelector('[data-radius-value]')!.textContent = `${this.radius} m`;
    const unit = this.brush === 'raise' || this.brush === 'lower' ? ' m/s' : '×';
    this.panel.querySelector('[data-strength-value]')!.textContent = `${this.strength.toFixed(1)}${unit}`;
  }

  down(at: Picked): void {
    this.strokeLevel = this.level ?? at.h;
    this.host.edits.beginStroke(this.brush, this.brush === 'flatten' ? this.strokeLevel : undefined);
  }

  up(): void {
    this.host.edits.endStroke();
    this.host.changed();
  }

  frame(dt: number, at: Picked | null, held: boolean): void {
    if (!at) {
      this.host.brush.w = 0;
      return;
    }
    this.host.brush.set(at.x, at.z, this.radius, 1);
    if (held) this.paint(at.e, at.n, Math.min(dt, 0.05));
  }

  key(event: KeyboardEvent): boolean {
    if (event.code === 'BracketLeft' || event.code === 'BracketRight') {
      this.radius = event.code === 'BracketLeft' ? Math.max(1, Math.round(this.radius / 1.25)) : Math.min(80, Math.round(this.radius * 1.25) + 1);
      this.radiusInput.value = String(this.radius);
      this.showValues();
      return true;
    }
    // The digit keys by place: on AZERTY they give & é " ' ( without Shift.
    const brush = BRUSHES.find((t) => `Digit${t.key}` === event.code.replace('Numpad', 'Digit'));
    if (brush) this.select(brush.id);
    return !!brush;
  }

  keys(): string {
    const k = this.host.keymap;
    return `<kbd>Drag</kbd> paint · <kbd>${k.name('BracketLeft')}</kbd><kbd>${k.name('BracketRight')}</kbd> radius · <kbd>${k.name('Digit1')}</kbd>–<kbd>${k.name('Digit5')}</kbd> brushes`;
  }

  private paint(e: number, n: number, dt: number): void {
    const edits = this.host.edits;
    const r = this.radius;
    const s = this.strength;
    const ease = 1 - Math.exp(-dt * 5 * s);
    const rate = (this.brush === 'raise' ? 1 : -1) * s * dt;
    // The build replays this dab on the ground it makes (scripts/terrain/strokes.ts).
    edits.dab(e, n, r, this.brush === 'raise' || this.brush === 'lower' ? rate : ease);
    switch (this.brush) {
      case 'raise':
      case 'lower':
        edits.brush(e, n, r, (tile, k, w) => (tile.delta[k] = tile.delta[k]! + rate * w));
        break;
      case 'flatten':
        edits.brush(e, n, r, (tile, k, w) => TerrainEdits.pull(tile, k, this.strokeLevel, ease * w));
        break;
      case 'smooth': {
        const blurred = this.blurAround(e, n, r);
        edits.brush(e, n, r, (tile, k, w, i, j) => TerrainEdits.pull(tile, k, blurred(i, j), ease * w));
        break;
      }
      case 'restore':
        edits.brush(e, n, r, (tile: EditTile, k, w) => {
          const a = ease * w;
          tile.delta[k] = tile.delta[k]! * (1 - a);
          tile.keep[k] = tile.keep[k]! + (1 - tile.keep[k]!) * a;
        });
        break;
    }
  }

  /** The ground around the brush, box-blurred over a sixth of its radius (at least a metre). */
  private blurAround(e: number, n: number, r: number): (i: number, j: number) => number {
    const m = Math.max(1, Math.round(r / 6));
    const i0 = Math.ceil(e - r) - m;
    const j0 = Math.ceil(n - r) - m;
    const w = Math.floor(e + r) + m - i0 + 1;
    const h = Math.floor(n + r) + m - j0 + 1;
    const grid = new Float32Array(w * h);
    const s = this.host.sampler;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) grid[y * w + x] = s.height(s.clamp(i0 + x), s.clamp(j0 + y));
    }
    const pass = (from: Float32Array, dx: number, dy: number) => {
      const to = new Float32Array(w * h);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          let sum = 0;
          let count = 0;
          for (let t = -m; t <= m; t++) {
            const xx = x + t * dx;
            const yy = y + t * dy;
            if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
            sum += from[yy * w + xx]!;
            count++;
          }
          to[y * w + x] = sum / count;
        }
      }
      return to;
    };
    const blurred = pass(pass(grid, 1, 0), 0, 1);
    return (i, j) => blurred[(j - j0) * w + (i - i0)]!;
  }
}
