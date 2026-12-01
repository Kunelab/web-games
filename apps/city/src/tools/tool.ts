/** What every tool of the editor (editor.ts) is, and what the editor gives it. */
import type * as THREE from 'three';

import type { ToolId } from '../hud.ts';
import type { Keymap } from '../keys.ts';
import type { TerrainEdits } from '../terrain/edits.ts';
import type { TerrainSampler } from '../terrain/height.ts';

/** The ground under the pointer: area metres (e, n), its height (true scale), and world x, z. */
export interface Picked {
  e: number;
  n: number;
  h: number;
  x: number;
  z: number;
}

export interface ToolHost {
  edits: TerrainEdits;
  sampler: TerrainSampler;
  keymap: Keymap;
  /** The terrain shader's brush ring: world x, z, radius, shown (1) or not. */
  brush: THREE.Vector4;
  /** After any change to the edits: the status, and whatever stands on the ground, again. */
  changed(): void;
  /** A message for the status line, for a while. */
  say(message: string): void;
}

export interface Tool {
  readonly id: ToolId;
  readonly label: string;
  /** Its own controls, shown in the editor's panel while it is open. */
  readonly panel: HTMLElement;
  /** Whether a left drag works it (painting); otherwise a drag pans the map and a click works it. */
  drags(): boolean;
  activate(): void;
  deactivate(): void;
  /** A drag starting and ending on the ground. */
  down?(at: Picked): void;
  up?(): void;
  click?(at: Picked): void;
  dblclick?(): void;
  /** Every frame while open: the ground under the pointer (null off it), and whether the button is held. */
  frame(dt: number, at: Picked | null, held: boolean): void;
  /** Its own keys; true when it took the key. */
  key(event: KeyboardEvent): boolean;
  /** Its keys, for the line at the foot of the panel (HTML). */
  keys(): string;
}

/** A row of buttons, one on at a time, as HTML. */
export function choices(name: string, options: { id: string; label: string; hint?: string; key?: string }[]): string {
  return `<div class="choices" data-choices="${name}">${options
    .map((o) => `<button data-${name}="${o.id}" title="${(o.hint ?? '') + (o.key ? ` (${o.key})` : '')}">${o.label}${o.key ? `<small>${o.key}</small>` : ''}</button>`)
    .join('')}</div>`;
}

/** Lights the chosen button of a row. */
export function choose(panel: HTMLElement, name: string, id: string): void {
  panel.querySelectorAll<HTMLElement>(`[data-${name}]`).forEach((b) => b.classList.toggle('on', b.getAttribute(`data-${name}`) === id));
}
