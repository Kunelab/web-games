/**
 * The editor: the tools that change the map by hand (tools/), in one panel docked under the menu
 * bar, with one undo, redo and save for all of them. Sculpt the ground, paint what it is made of,
 * fix the quays, build roads.
 *
 * T opens it (on the last tool used), Esc or T closes it. A tool that paints takes the left drag;
 * the others leave it to pan the map and work on a click. Right drag still turns the view and the
 * wheel still zooms. Save writes the edits next to the viewer (the dev server), else downloads them;
 * `pnpm terrain:build` replays them into the terrain.
 */
import type * as THREE from 'three';

import { keepFieldKeys, type ToolId } from './hud.ts';
import type { Keymap } from './keys.ts';
import type { TerrainEdits } from './terrain/edits.ts';
import type { TerrainSampler } from './terrain/height.ts';
import type { Picked, Tool, ToolHost } from './tools/tool.ts';

export interface EditorHost {
  /** The ground under the pointer. */
  pick(): Picked | null;
  /** Left drag pans the map when no tool paints with it. */
  setPanning(on: boolean): void;
  /** After any change: whatever stands on the ground must stand again. */
  changed(): void;
  /** The terrain shader's brush ring: world x, z, radius, shown. */
  brush: THREE.Vector4;
}

export class TerrainEditor {
  private tool: Tool;
  active = false;
  private painting = false;
  private saved = true;
  private overCanvas = false;
  private downAt: { x: number; y: number } | null = null;
  private message: { text: string; until: number } | null = null;
  private readonly panel: HTMLElement;
  private readonly status: HTMLElement;
  private readonly keysLine: HTMLElement;
  private readonly body: HTMLElement;
  readonly tools: Tool[];

  constructor(
    private readonly edits: TerrainEdits,
    sampler: TerrainSampler,
    private readonly host: EditorHost,
    canvas: HTMLElement,
    private readonly saveUrl: string,
    private readonly keymap: Keymap,
    make: (host: ToolHost) => Tool[]
  ) {
    const toolHost: ToolHost = {
      edits,
      sampler,
      keymap,
      brush: host.brush,
      changed: () => this.afterChange(),
      say: (text) => this.say(text)
    };
    this.tools = make(toolHost);
    this.tool = this.tools[0]!;
    this.panel = document.createElement('div');
    this.panel.id = 'editor';
    this.panel.className = 'panel';
    this.panel.hidden = true;
    this.panel.innerHTML = `
      <div class="head">
        <div class="tabs">${this.tools.map((t) => `<button data-tool="${t.id}">${t.label}</button>`).join('')}</div>
        <button class="close" data-close title="Close (Esc)">×</button>
      </div>
      <div data-body></div>
      <div class="foot">
        <div class="actions">
          <button data-undo title="Ctrl+Z">Undo</button>
          <button data-redo title="Ctrl+Shift+Z">Redo</button>
          <button data-save title="Ctrl+S">Save</button>
          <button data-clear title="Every change since the last build, as one step you can undo">Restore all</button>
        </div>
        <div class="status" data-status></div>
        <div class="keys" data-keys></div>
      </div>`;
    document.body.append(this.panel);
    this.body = this.panel.querySelector('[data-body]')!;
    this.status = this.panel.querySelector('[data-status]')!;
    this.keysLine = this.panel.querySelector('[data-keys]')!;

    this.panel.addEventListener('click', (event) => {
      const b = (event.target as HTMLElement).closest('button');
      if (!b) return;
      if (b.dataset.tool) this.open(b.dataset.tool as ToolId);
      else if (b.hasAttribute('data-close')) this.toggle(false);
      else if (b.hasAttribute('data-undo')) this.undo();
      else if (b.hasAttribute('data-redo')) this.redo();
      else if (b.hasAttribute('data-save')) void this.save();
      else if (b.hasAttribute('data-clear')) {
        this.edits.clear();
        this.afterChange();
      }
      this.showKeys();
    });
    this.panel.addEventListener('keydown', keepFieldKeys);

    canvas.addEventListener('pointerdown', (event) => {
      if (!this.active || event.button !== 0) return;
      this.downAt = { x: event.clientX, y: event.clientY };
      if (!this.tool.drags()) return;
      const at = this.host.pick();
      if (!at) return;
      this.painting = true;
      this.tool.down?.(at);
      canvas.setPointerCapture(event.pointerId);
    });
    const finish = (event: PointerEvent) => {
      if (this.painting) {
        this.painting = false;
        this.tool.up?.();
      } else if (this.active && event.button === 0 && this.downAt && Math.hypot(event.clientX - this.downAt.x, event.clientY - this.downAt.y) < 5) {
        // A click, not a drag (which panned the map).
        const at = this.host.pick();
        if (at) this.tool.click?.(at);
      }
      this.downAt = null;
      this.showKeys();
    };
    canvas.addEventListener('pointerup', finish);
    canvas.addEventListener('pointercancel', finish);
    canvas.addEventListener('dblclick', () => this.active && this.tool.dblclick?.());
    canvas.addEventListener('pointerenter', () => (this.overCanvas = true));
    canvas.addEventListener('pointerleave', () => (this.overCanvas = false));

    window.addEventListener('keydown', (event) => {
      const mod = event.ctrlKey || event.metaKey;
      if (this.keymap.capturing || (event.target as HTMLElement).closest?.('input, select')) return;
      if (this.keymap.is(event, 'edit') && !mod) {
        this.toggle();
        return;
      }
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
      } else if (!mod && this.tool.key(event)) {
        event.preventDefault();
        this.showKeys();
      } else if (!mod && event.key === 'Escape') this.toggle(false);
    });
    window.addEventListener('beforeunload', (event) => {
      if (!this.saved) event.preventDefault();
    });
    keymap.onChange(() => this.showKeys());
    this.showStatus();
  }

  /** The tool open now, if the editor is. */
  get current(): ToolId | null {
    return this.active ? this.tool.id : null;
  }

  /** Opens the editor on a tool. */
  open(id: ToolId): void {
    const next = this.tools.find((t) => t.id === id) ?? this.tool;
    if (next !== this.tool || !this.active) {
      this.tool.deactivate();
      this.tool = next;
      this.body.replaceChildren(next.panel);
      next.activate();
    }
    this.panel.querySelectorAll<HTMLElement>('[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === id));
    this.toggle(true);
  }

  toggle(on = !this.active): void {
    if (on && !this.body.firstChild) this.body.replaceChildren(this.tool.panel);
    if (on && !this.active) this.tool.activate();
    if (!on && this.active) this.tool.deactivate();
    this.active = on;
    this.panel.hidden = !on;
    this.panel.querySelectorAll<HTMLElement>('[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === this.tool.id));
    this.host.setPanning(!on || !this.tool.drags());
    if (!on) this.host.brush.w = 0;
    this.showKeys();
  }

  private showKeys(): void {
    this.host.setPanning(!this.active || !this.tool.drags());
    this.keysLine.innerHTML = `${this.tool.keys()} · <kbd>${this.keymap.label('edit')}</kbd> close`;
  }

  private say(text: string): void {
    this.message = { text, until: performance.now() + 6000 };
    this.showStatus();
  }

  private showStatus(): void {
    const e = this.edits;
    const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
    const now = performance.now();
    this.status.textContent =
      this.message && this.message.until > now
        ? this.message.text
        : `${e.changes === 0 ? 'No changes since the last build' : `${count(e.strokes.length, 'stroke')}, ${count(e.walls.length, 'quay fix')} since the last build`} · ${count(e.roads.length, 'road')} · ${this.saved ? 'saved' : 'not saved'}`;
    this.panel.querySelector<HTMLButtonElement>('[data-undo]')!.disabled = !e.canUndo;
    this.panel.querySelector<HTMLButtonElement>('[data-redo]')!.disabled = !e.canRedo;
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
      this.say(`Saved (${(body.length / 1e6).toFixed(1)} MB). pnpm terrain:build bakes it into the terrain and the edits kept in git.`);
    } catch {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([body], { type: 'application/json' }));
      a.download = `${this.edits.area}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
      this.saved = true;
      this.say(`Downloaded ${this.edits.area}.json: put it in apps/city/public/terrain-edits/, then pnpm terrain:build bakes it`);
    }
  }

  /** Each frame: the tool follows the pointer, and works while the button is held. */
  update(dt: number): void {
    if (!this.active) return;
    const at = this.overCanvas || this.painting ? this.host.pick() : null;
    this.tool.frame(dt, at, this.painting);
    if (this.message && this.message.until < performance.now()) {
      this.message = null;
      this.showStatus();
    }
  }
}
