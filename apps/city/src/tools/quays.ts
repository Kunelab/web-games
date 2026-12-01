/**
 * Fix quays: the walls the build found (walls.ts) set right by hand (terrain/wall-edits.ts).
 * Select a wall to delete it or turn it round; draw a missing one corner by corner (it stands
 * on the ground as it is, its high side found from the ground or flipped); erase part of one with
 * a brush. The build replays every fix and squares the ground against the walls it ends with.
 */
import { drawnRun, type Walls } from '../walls.ts';
import { higherSide, RUN_ERASE_RADIUS } from '../terrain/wall-edits.ts';
import type { WallRun } from '../terrain/walls-format.ts';
import { choices, choose, type Picked, type Tool, type ToolHost } from './tool.ts';

type Mode = 'select' | 'draw' | 'erase';

const MODES: { id: Mode; label: string; key: string; hint: string }[] = [
  { id: 'select', label: 'Select', key: '1', hint: 'Click a wall to pick it, then delete it or turn it round.' },
  { id: 'draw', label: 'Draw', key: '2', hint: 'Click along the foot of a missing quay, corner by corner; Enter or a double click builds it. Its top is the ground on its high side.' },
  { id: 'erase', label: 'Erase', key: '3', hint: 'Drag over the walls to take away.' }
];

/** How near a click must be to a wall to pick it, and to snap a drawn corner onto it. */
const PICK = 12;
const SNAP = 3;

export class QuaysTool implements Tool {
  readonly id = 'walls' as const;
  readonly label = 'Quays';
  readonly panel = document.createElement('div');
  mode: Mode = 'select';
  radius = 6;
  private selected: WallRun | null = null;
  private corners: { e: number; n: number; h: number }[] = [];
  /** The side chosen for the wall being drawn; null: the higher ground's. */
  private flip = false;
  private cursor: Picked | null = null;
  private previewAt = 0;
  private last: { e: number; n: number } | null = null;
  private readonly info: HTMLElement;

  constructor(
    private readonly host: ToolHost,
    private readonly walls: Walls,
    private readonly ground: (e: number, n: number) => number
  ) {
    this.panel.innerHTML = `
      ${choices('mode', MODES)}
      <div class="hint" data-hint></div>
      <label class="row" data-erase-row><span>Radius</span><input type="range" min="2" max="40" step="1" value="${this.radius}" data-radius /><b data-radius-value></b></label>
      <div class="info" data-info></div>`;
    this.info = this.panel.querySelector('[data-info]')!;
    const radius = this.panel.querySelector<HTMLInputElement>('[data-radius]')!;
    radius.addEventListener('input', () => {
      this.radius = Number(radius.value);
      this.showMode();
    });
    this.panel.addEventListener('click', (event) => {
      const b = (event.target as HTMLElement).closest<HTMLElement>('button');
      if (!b) return;
      if (b.dataset.mode) this.setMode(b.dataset.mode as Mode);
      else if (b.hasAttribute('data-delete')) this.deleteSelected();
      else if (b.hasAttribute('data-turn')) this.turnSelected();
      else if (b.hasAttribute('data-finish')) this.finish();
      else if (b.hasAttribute('data-flip')) {
        this.flip = !this.flip;
        this.showPreview(true);
      } else if (b.hasAttribute('data-cancel')) this.cancel();
    });
    this.setMode('select');
  }

  drags(): boolean {
    return this.mode === 'erase';
  }

  activate(): void {
    this.showMode();
  }

  deactivate(): void {
    this.cancel();
    this.select(null);
    this.walls.outline('hover', null);
    this.host.brush.w = 0;
  }

  private setMode(mode: Mode): void {
    if (mode !== 'draw') this.cancel();
    if (mode !== 'select') this.select(null);
    this.mode = mode;
    this.showMode();
  }

  private showMode(): void {
    choose(this.panel, 'mode', this.mode);
    this.panel.querySelector('[data-hint]')!.textContent = MODES.find((m) => m.id === this.mode)!.hint;
    (this.panel.querySelector('[data-erase-row]') as HTMLElement).hidden = this.mode !== 'erase';
    this.panel.querySelector('[data-radius-value]')!.textContent = `${this.radius} m`;
    if (this.mode === 'select') {
      const run = this.selected;
      if (!run) {
        this.info.innerHTML = '';
        return;
      }
      const tops = run.points.map((p) => p.top);
      const length = (run.points.length - 1) * 2;
      this.info.innerHTML = `
        <dl><dt>Wall</dt><dd>${run.kind}, ${length} m</dd>
        <dt>Top</dt><dd>${Math.min(...tops).toFixed(1)} to ${Math.max(...tops).toFixed(1)} m</dd>
        <dt>Foot</dt><dd>${Math.min(...run.points.map((p) => p.bottom)).toFixed(1)} m</dd></dl>
        <div class="actions"><button data-delete title="Delete (Del)">Delete</button><button data-turn title="Rebuild it with its high side on the other side">Turn round</button></div>`;
    } else if (this.mode === 'draw') {
      this.info.innerHTML = this.corners.length === 0
        ? ''
        : `<div>${this.corners.length} corner${this.corners.length > 1 ? 's' : ''}, high side ${this.flip ? 'flipped' : 'from the ground'}</div>
           <div class="actions"><button data-finish title="Enter" ${this.corners.length < 2 ? 'disabled' : ''}>Build</button><button data-flip title="Put its top on the other side">Flip side</button><button data-cancel title="Esc">Cancel</button></div>`;
    } else this.info.innerHTML = '';
  }

  private select(run: WallRun | null): void {
    this.selected = run;
    this.walls.outline('selected', run);
    this.showMode();
  }

  /** Erase dabs over every point of a run: it goes, here and at every build. */
  private eraseRun(run: WallRun): void {
    this.host.edits.wallEdit({ op: 'erase', whole: true, dabs: run.points.flatMap((p) => [Math.round(p.e * 100) / 100, Math.round(p.n * 100) / 100, RUN_ERASE_RADIUS]) });
  }

  private deleteSelected(): void {
    if (!this.selected) return;
    this.eraseRun(this.selected);
    this.select(null);
    this.host.changed();
    this.host.say('Wall deleted. The build squares the ground again without it.');
  }

  private turnSelected(): void {
    const run = this.selected;
    if (!run) return;
    // High side relative to the run's way: the majority of its points', turned round.
    const high = run.points.reduce((s, p) => s + p.high, 0) >= 0 ? -1 : 1;
    this.eraseRun(run);
    this.host.edits.wallEdit({ op: 'draw', points: run.points.flatMap((p) => [p.e, p.n]), high });
    this.select(null);
    this.host.changed();
  }

  private flat(points: { e: number; n: number }[]): number[] {
    return points.flatMap((p) => [Math.round(p.e * 100) / 100, Math.round(p.n * 100) / 100]);
  }

  private high(points: number[]): 1 | -1 {
    const side = higherSide(points, this.ground);
    return (this.flip ? -side : side) as 1 | -1;
  }

  private showPreview(force = false): void {
    const now = performance.now();
    if (!force && now - this.previewAt < 80) return;
    this.previewAt = now;
    const pts = [...this.corners];
    if (this.cursor && pts.length > 0) pts.push({ e: this.cursor.e, n: this.cursor.n, h: this.cursor.h });
    if (pts.length < 2) {
      this.walls.showPreview(null, pts);
      return;
    }
    const flat = this.flat(pts);
    this.walls.showPreview(drawnRun({ op: 'draw', points: flat, high: this.high(flat) }, this.ground, this.walls.data.half), pts);
  }

  private finish(): void {
    if (this.corners.length < 2) return;
    const points = this.flat(this.corners);
    this.host.edits.wallEdit({ op: 'draw', points, high: this.high(points) });
    this.corners = [];
    this.flip = false;
    this.walls.showPreview(null, []);
    this.showMode();
    this.host.changed();
    this.host.say('Wall drawn. The build squares the ground against it and decks it where it stands close to another.');
  }

  private cancel(): void {
    this.corners = [];
    this.flip = false;
    this.walls.showPreview(null, []);
    this.showMode();
  }

  click(at: Picked): void {
    if (this.mode === 'select') {
      this.select(this.walls.nearest(at.e, at.n, PICK)?.run ?? null);
    } else if (this.mode === 'draw') {
      // Onto a wall's end or side, if one is that near: walls meet without a gap.
      const near = this.walls.nearest(at.e, at.n, SNAP);
      const p = near ? near.run.points[near.index]! : at;
      this.corners.push({ e: p.e, n: p.n, h: this.ground(p.e, p.n) });
      this.showMode();
      this.showPreview(true);
    }
  }

  dblclick(): void {
    if (this.mode !== 'draw') return;
    // The double click's two clicks put two corners on the same spot.
    const [a, b] = this.corners.slice(-2);
    if (a && b && Math.hypot(a.e - b.e, a.n - b.n) < 1) this.corners.pop();
    this.finish();
  }

  down(at: Picked): void {
    this.host.edits.wallEdit({ op: 'erase', dabs: [] });
    this.last = null;
    this.erase(at);
  }

  up(): void {
    this.host.edits.endWallEdit();
    this.host.changed();
  }

  private erase(at: Picked): void {
    if (this.last && Math.hypot(at.e - this.last.e, at.n - this.last.n) < this.radius / 3) return;
    this.last = { e: at.e, n: at.n };
    this.host.edits.eraseDab(at.e, at.n, this.radius);
  }

  frame(_dt: number, at: Picked | null, held: boolean): void {
    this.host.brush.w = 0;
    this.cursor = at;
    if (this.mode === 'erase') {
      if (at) this.host.brush.set(at.x, at.z, this.radius, 1);
      if (at && held) this.erase(at);
      return;
    }
    if (this.mode === 'select') this.walls.outline('hover', at ? (this.walls.nearest(at.e, at.n, PICK)?.run ?? null) : null);
    if (this.mode === 'draw' && this.corners.length > 0) this.showPreview();
  }

  key(event: KeyboardEvent): boolean {
    if (this.mode === 'draw' && this.corners.length > 0) {
      if (event.key === 'Enter') this.finish();
      else if (event.key === 'Escape') this.cancel();
      else if (event.key === 'Backspace') {
        this.corners.pop();
        this.showMode();
        this.showPreview(true);
      } else return false;
      return true;
    }
    if (this.mode === 'select' && this.selected && (event.key === 'Delete' || event.key === 'Backspace')) {
      this.deleteSelected();
      return true;
    }
    if (this.mode === 'select' && this.selected && event.key === 'Escape') {
      this.select(null);
      return true;
    }
    const mode = MODES.find((m) => `Digit${m.key}` === event.code.replace('Numpad', 'Digit'));
    if (mode) this.setMode(mode.id);
    return !!mode;
  }

  keys(): string {
    const k = this.host.keymap;
    return this.mode === 'draw'
      ? '<kbd>Click</kbd> corner · <kbd>Enter</kbd> build · <kbd>Backspace</kbd> undo corner · <kbd>Esc</kbd> cancel'
      : this.mode === 'erase'
        ? '<kbd>Drag</kbd> erase'
        : `<kbd>Click</kbd> pick · <kbd>Del</kbd> delete · <kbd>${k.name('Digit1')}</kbd>–<kbd>${k.name('Digit3')}</kbd> modes`;
  }
}
