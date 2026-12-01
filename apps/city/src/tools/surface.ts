/**
 * Terrain type: paints what the ground is made of (terrain/surface.ts), a metre at a time, with a
 * round brush: grass, field, sand, mud, rock, gravel, concrete, tarmac, or back to the build's own.
 */
import { SurfaceCode, SURFACES } from '../terrain/surface.ts';
import type { Picked, Tool, ToolHost } from './tool.ts';

export class SurfaceTool implements Tool {
  readonly id = 'surface' as const;
  readonly label = 'Type';
  readonly panel = document.createElement('div');
  code: SurfaceCode = SurfaceCode.Grass;
  radius = 8;
  private last: { e: number; n: number } | null = null;
  private readonly radiusInput: HTMLInputElement;

  constructor(private readonly host: ToolHost) {
    this.panel.innerHTML = `
      <div class="palette">${SURFACES.map(
        (s, k) => `<button data-surface="${s.code}" title="${s.hint} (${k + 1})"><i style="background:${s.swatch}"></i>${s.label}<small>${k + 1}</small></button>`
      ).join('')}</div>
      <div class="hint" data-hint></div>
      <label class="row"><span>Radius</span><input type="range" min="1" max="60" step="1" data-radius /><b data-radius-value></b></label>`;
    this.radiusInput = this.panel.querySelector('[data-radius]')!;
    this.radiusInput.value = String(this.radius);
    this.panel.addEventListener('click', (event) => {
      const b = (event.target as HTMLElement).closest<HTMLElement>('[data-surface]');
      if (b) this.select(Number(b.dataset.surface));
    });
    this.radiusInput.addEventListener('input', () => {
      this.radius = Number(this.radiusInput.value);
      this.showValues();
    });
    this.select(this.code);
  }

  drags(): boolean {
    return true;
  }

  activate(): void {}

  deactivate(): void {}

  private select(code: SurfaceCode): void {
    this.code = code;
    this.panel.querySelectorAll<HTMLElement>('[data-surface]').forEach((b) => b.classList.toggle('on', Number(b.dataset.surface) === code));
    this.panel.querySelector('[data-hint]')!.textContent = SURFACES.find((s) => s.code === code)!.hint;
    this.showValues();
  }

  private showValues(): void {
    this.panel.querySelector('[data-radius-value]')!.textContent = `${this.radius} m`;
  }

  down(at: Picked): void {
    this.host.edits.beginStroke('surface', undefined, this.code);
    this.last = null;
    this.paint(at);
  }

  up(): void {
    this.host.edits.endStroke();
    this.host.changed();
  }

  frame(_dt: number, at: Picked | null, held: boolean): void {
    if (!at) {
      this.host.brush.w = 0;
      return;
    }
    this.host.brush.set(at.x, at.z, this.radius, 1);
    if (held) this.paint(at);
  }

  /** A dab where the brush has moved a quarter of its radius since the last one: painting the same spot again changes nothing. */
  private paint(at: Picked): void {
    if (this.last && Math.hypot(at.e - this.last.e, at.n - this.last.n) < Math.max(this.radius / 4, 0.5)) return;
    this.last = { e: at.e, n: at.n };
    const code = this.code;
    this.host.edits.dab(at.e, at.n, this.radius, 1);
    this.host.edits.brush(at.e, at.n, this.radius, (tile, k) => (tile.surface[k] = code));
  }

  key(event: KeyboardEvent): boolean {
    if (event.code === 'BracketLeft' || event.code === 'BracketRight') {
      this.radius = event.code === 'BracketLeft' ? Math.max(1, Math.round(this.radius / 1.25)) : Math.min(60, Math.round(this.radius * 1.25) + 1);
      this.radiusInput.value = String(this.radius);
      this.showValues();
      return true;
    }
    const digit = Number(event.code.replace('Numpad', 'Digit').replace('Digit', ''));
    const surface = SURFACES[digit - 1];
    if (event.code.replace('Numpad', 'Digit').startsWith('Digit') && surface) {
      this.select(surface.code);
      return true;
    }
    return false;
  }

  keys(): string {
    const k = this.host.keymap;
    return `<kbd>Drag</kbd> paint · <kbd>${k.name('BracketLeft')}</kbd><kbd>${k.name('BracketRight')}</kbd> radius · <kbd>${k.name('Digit1')}</kbd>–<kbd>${k.name('Digit9')}</kbd> types`;
  }
}
