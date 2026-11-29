/**
 * The terrain editor: brushes that paint the hand-edit layer (terrain/edits.ts) straight onto the
 * ground in the viewer, with undo, and a save that writes the edits next to the viewer.
 *
 * T opens it. Left drag paints; right drag still turns the view and the wheel still zooms.
 */
import type * as THREE from 'three';

import { keepFieldKeys } from './hud.ts';
import type { Keymap } from './keys.ts';
import { type EditTile, TerrainEdits } from './terrain/edits.ts';
import type { TerrainSampler } from './terrain/height.ts';

export type Tool = 'raise' | 'lower' | 'flatten' | 'smooth' | 'restore';

const TOOLS: { id: Tool; label: string; key: string; hint: string }[] = [
  { id: 'raise', label: 'Raise', key: '1', hint: 'Lifts the ground, most at the centre.' },
  { id: 'lower', label: 'Lower', key: '2', hint: 'Digs the ground down.' },
  {
    id: 'flatten',
    label: 'Flatten',
    key: '3',
    hint: 'Levels the ground to the height where the stroke starts, or to the level typed below, and takes its bumps away.'
  },
  { id: 'smooth', label: 'Smooth', key: '4', hint: 'Evens out bumps, steps and zigzags.' },
  { id: 'restore', label: 'Restore', key: '5', hint: 'Brings the original ground back under the brush.' }
];

export interface EditorHost {
  /** The ground under the pointer: area metres (e, n), its height, and world x, z. */
  pick(): { e: number; n: number; h: number; x: number; z: number } | null;
  /** Left drag pans the map when not painting. */
  setPanning(on: boolean): void;
  /** After a stroke, an undo or a load: whatever stands on the ground must stand again. */
  changed(): void;
  /** The terrain shader's brush ring: world x, z, radius, shown. */
  brush: THREE.Vector4;
}

export class TerrainEditor {
  active = false;
  tool: Tool = 'raise';
  radius = 12;
  strength = 1;
  /** A typed level for Flatten; null levels to where each stroke starts. */
  level: number | null = null;
  private painting = false;
  private strokeLevel = 0;
  private saved = true;
  private overCanvas = false;
  private readonly panel: HTMLElement;
  private readonly status: HTMLElement;

  constructor(
    private readonly edits: TerrainEdits,
    private readonly sampler: TerrainSampler,
    private readonly host: EditorHost,
    private readonly canvas: HTMLElement,
    private readonly saveUrl: string,
    private readonly keymap: Keymap
  ) {
    this.panel = document.createElement('div');
    this.panel.id = 'editor';
    this.panel.className = 'panel';
    this.panel.hidden = true;
    this.panel.innerHTML = `
      <div class="head"><b>Edit terrain</b><button data-close title="Close">×</button></div>
      <div class="tools">
        ${TOOLS.map((t) => `<button data-tool="${t.id}" title="${t.hint} (${t.key})">${t.label}<small>${t.key}</small></button>`).join('')}
      </div>
      <div class="hint" data-hint></div>
      <label class="row"><span>Radius</span><input type="range" min="1" max="80" step="1" data-radius /><b data-radius-value></b></label>
      <label class="row"><span>Strength</span><input type="range" min="0.1" max="5" step="0.1" data-strength /><b data-strength-value></b></label>
      <label class="row" data-level-row><span>Level</span><input type="number" step="0.1" placeholder="where the stroke starts" data-level /><b>m</b></label>
      <div class="actions">
        <button data-undo title="Ctrl+Z">Undo</button>
        <button data-redo title="Ctrl+Shift+Z">Redo</button>
        <button data-save title="Ctrl+S">Save</button>
        <button data-clear title="Every edit, as one step you can undo">Restore all</button>
      </div>
      <div class="status" data-status></div>
      <div class="keys"><kbd>Left drag</kbd> paint · <span data-keys></span></div>
    `;
    document.body.append(this.panel);
    this.status = this.panel.querySelector('[data-status]')!;
    const radius = this.panel.querySelector<HTMLInputElement>('[data-radius]')!;
    const strength = this.panel.querySelector<HTMLInputElement>('[data-strength]')!;
    const level = this.panel.querySelector<HTMLInputElement>('[data-level]')!;
    radius.value = String(this.radius);
    strength.value = String(this.strength);

    this.panel.addEventListener('click', (event) => {
      const b = (event.target as HTMLElement).closest('button');
      if (!b) return;
      if (b.dataset.tool) this.select(b.dataset.tool as Tool);
      else if (b.hasAttribute('data-close')) this.toggle(false);
      else if (b.hasAttribute('data-undo')) this.undo();
      else if (b.hasAttribute('data-redo')) this.redo();
      else if (b.hasAttribute('data-save')) void this.save();
      else if (b.hasAttribute('data-clear')) {
        this.edits.clear();
        this.afterChange();
      }
    });
    this.panel.addEventListener('input', (event) => {
      const input = event.target as HTMLInputElement;
      if (input === radius) this.radius = Number(radius.value);
      if (input === strength) this.strength = Number(strength.value);
      if (input === level) this.level = level.value.trim() === '' ? null : Number(level.value);
      this.showValues();
    });
    this.panel.addEventListener('keydown', keepFieldKeys);

    canvas.addEventListener('pointerdown', (event) => {
      if (!this.active || event.button !== 0) return;
      const at = this.host.pick();
      if (!at) return;
      this.painting = true;
      this.strokeLevel = this.level ?? at.h;
      this.edits.beginStroke(this.tool, this.tool === 'flatten' ? this.strokeLevel : undefined);
      canvas.setPointerCapture(event.pointerId);
    });
    const finish = () => {
      if (!this.painting) return;
      this.painting = false;
      this.edits.endStroke();
      this.afterChange();
    };
    canvas.addEventListener('pointerup', finish);
    canvas.addEventListener('pointercancel', finish);
    canvas.addEventListener('pointerenter', () => (this.overCanvas = true));
    canvas.addEventListener('pointerleave', () => (this.overCanvas = false));

    window.addEventListener('keydown', (event) => {
      const mod = event.ctrlKey || event.metaKey;
      if (this.keymap.capturing) return;
      if (this.keymap.is(event, 'edit') && !mod) this.toggle();
      if (!this.active) return;
      // Undo, redo and save follow the letter on the keycap (Ctrl+Z is Z on any layout); the
      // other keys follow their place on the keyboard.
      const letter = event.key.toLowerCase();
      if (mod && letter === 'z') {
        event.preventDefault();
        if (event.shiftKey) this.redo();
        else this.undo();
      } else if (mod && letter === 'y') {
        event.preventDefault();
        this.redo();
      } else if (mod && letter === 's') {
        event.preventDefault();
        void this.save();
      } else if (!mod && event.code === 'BracketLeft') {
        this.radius = Math.max(1, Math.round(this.radius / 1.25));
        radius.value = String(this.radius);
        this.showValues();
      } else if (!mod && event.code === 'BracketRight') {
        this.radius = Math.min(80, Math.round(this.radius * 1.25) + 1);
        radius.value = String(this.radius);
        this.showValues();
      } else if (!mod) {
        // The digit keys by place: on AZERTY they give & é " ' ( without Shift.
        const digit = event.code.replace('Numpad', 'Digit');
        const tool = TOOLS.find((t) => `Digit${t.key}` === digit);
        if (tool) this.select(tool.id);
      }
    });
    window.addEventListener('beforeunload', (event) => {
      if (!this.saved) event.preventDefault();
    });

    this.select(this.tool);
    this.showStatus();
    const showKeys = () => {
      (this.panel.querySelector('[data-keys]') as HTMLElement).innerHTML =
        `<kbd>${keymap.name('BracketLeft')}</kbd> <kbd>${keymap.name('BracketRight')}</kbd> radius · ` +
        `<kbd>${keymap.name('Digit1')}</kbd>–<kbd>${keymap.name('Digit5')}</kbd> tools · <kbd>${keymap.label('edit')}</kbd> close`;
    };
    keymap.onChange(showKeys);
    showKeys();
  }

  toggle(on = !this.active): void {
    this.active = on;
    this.panel.hidden = !on;
    this.host.setPanning(!on);
    if (!on) this.host.brush.w = 0;
  }

  private select(tool: Tool): void {
    this.tool = tool;
    this.panel.querySelectorAll<HTMLElement>('[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === tool));
    this.panel.querySelector('[data-hint]')!.textContent = TOOLS.find((t) => t.id === tool)!.hint;
    (this.panel.querySelector('[data-level-row]') as HTMLElement).hidden = tool !== 'flatten';
    this.showValues();
  }

  private showValues(): void {
    this.panel.querySelector('[data-radius-value]')!.textContent = `${this.radius} m`;
    const unit = this.tool === 'raise' || this.tool === 'lower' ? ' m/s' : '×';
    this.panel.querySelector('[data-strength-value]')!.textContent = `${this.strength.toFixed(1)}${unit}`;
  }

  private showStatus(message?: string): void {
    const tiles = this.edits.tileCount;
    this.status.textContent =
      message ?? `${tiles === 0 ? 'No edits yet' : `${tiles} tiles of 64 m touched`} · ${this.saved ? 'saved' : 'not saved'}`;
    this.panel.querySelector<HTMLButtonElement>('[data-undo]')!.disabled = !this.edits.canUndo;
    this.panel.querySelector<HTMLButtonElement>('[data-redo]')!.disabled = !this.edits.canRedo;
  }

  private undo(): void {
    if (this.edits.undo()) this.afterChange();
  }

  private redo(): void {
    if (this.edits.redo()) this.afterChange();
  }

  private afterChange(): void {
    this.saved = false;
    this.host.changed();
    this.showStatus();
  }

  /** Writes the edits through the dev server; anywhere else, downloads them. */
  async save(): Promise<void> {
    const body = JSON.stringify(this.edits.toFile());
    try {
      const res = await fetch(this.saveUrl, { method: 'PUT', headers: { 'content-type': 'application/json' }, body });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      this.saved = true;
      this.showStatus(
        `Saved (${(body.length / 1e6).toFixed(1)} MB). pnpm terrain:build bakes them into the terrain and the edits file in git.`
      );
    } catch {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([body], { type: 'application/json' }));
      a.download = `${this.edits.area}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
      this.saved = true;
      this.showStatus(`Downloaded ${this.edits.area}.json: put it in apps/city/public/terrain-edits/, then pnpm terrain:build bakes it`);
    }
  }

  /** Each frame: the brush follows the pointer, and paints while the button is held. */
  update(dt: number): void {
    if (!this.active) return;
    const at = this.overCanvas || this.painting ? this.host.pick() : null;
    if (!at) {
      this.host.brush.w = 0;
      return;
    }
    this.host.brush.set(at.x, at.z, this.radius, 1);
    if (this.painting) this.paint(at.e, at.n, Math.min(dt, 0.05));
  }

  private paint(e: number, n: number, dt: number): void {
    const r = this.radius;
    const s = this.strength;
    const ease = 1 - Math.exp(-dt * 5 * s);
    const rate = (this.tool === 'raise' ? 1 : -1) * s * dt;
    // The build replays this dab on the ground it makes (scripts/terrain/strokes.ts).
    this.edits.dab(e, n, r, this.tool === 'raise' || this.tool === 'lower' ? rate : ease);
    switch (this.tool) {
      case 'raise':
      case 'lower': {
        this.edits.brush(e, n, r, (tile, k, w) => (tile.delta[k] = tile.delta[k]! + rate * w));
        break;
      }
      case 'flatten':
        this.edits.brush(e, n, r, (tile, k, w) => TerrainEdits.pull(tile, k, this.strokeLevel, ease * w));
        break;
      case 'smooth': {
        const blurred = this.blurAround(e, n, r);
        this.edits.brush(e, n, r, (tile, k, w, i, j) => TerrainEdits.pull(tile, k, blurred(i, j), ease * w));
        break;
      }
      case 'restore':
        this.edits.brush(e, n, r, (tile: EditTile, k, w) => {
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
    const s = this.sampler;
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
