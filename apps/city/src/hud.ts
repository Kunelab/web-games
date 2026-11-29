/** The overlay: what is under the cursor, the layer switches, the tide, and what it all costs. */
import { ACTIONS, type Keymap } from './keys.ts';
import type { TerrainHeader } from './terrain/format.ts';

export interface HudState {
  ortho: boolean;
  noise: boolean;
  patches: boolean;
  water: boolean;
  edges: boolean;
  roads: boolean;
  scale: boolean;
  clouds: boolean;
  edits: boolean;
  wireframe: boolean;
  lodTint: boolean;
  patchTint: boolean;
  tide: number;
  /** The water follows the tide gauge's readings; moving the slider takes it over. */
  followTide: boolean;
  relief: number;
}

export interface Pointed {
  x: number;
  y: number;
  lon: number;
  lat: number;
  height: number;
  ground: string;
  patched: boolean;
  /** The water over it, if any: its depth, its surface and whether it is still water. */
  water: { depth: number; level: number; still: boolean } | null;
}

const SWITCHES: { key: keyof Omit<HudState, 'tide' | 'relief' | 'followTide'>; label: string }[] = [
  { key: 'ortho', label: 'Aerial photo (reference)' },
  { key: 'noise', label: 'Seeded noise' },
  { key: 'patches', label: 'Patches (second pass)' },
  { key: 'edits', label: 'Hand edits (third pass)' },
  { key: 'water', label: 'Water' },
  { key: 'clouds', label: 'Clouds and their shadows' },
  { key: 'scale', label: 'Scale models: person, tree, tower' },
  { key: 'edges', label: 'Area walls' },
  { key: 'roads', label: 'Roads' },
  { key: 'patchTint', label: 'Show patched blocks' },
  { key: 'lodTint', label: 'Show detail levels' },
  { key: 'wireframe', label: 'Wireframe' }
];

/** Stops a key at a panel's text, number or slider field; buttons and checkboxes let it through. */
export function keepFieldKeys(event: KeyboardEvent): void {
  const t = event.target as HTMLElement;
  if (t instanceof HTMLInputElement && ['text', 'number', 'range'].includes(t.type)) event.stopPropagation();
}

const mb = (bytes: number | undefined) => `${((bytes ?? 0) / 1e6).toFixed(1)} MB`;
const cm = (m: number | undefined) => `${Math.round((m ?? 0) * 100)} cm`;

export class Hud {
  readonly state: HudState = {
    ortho: false,
    noise: true,
    patches: true,
    water: true,
    edges: true,
    roads: true,
    scale: true,
    clouds: true,
    edits: true,
    wireframe: false,
    lodTint: false,
    patchTint: false,
    tide: 0.45,
    followTide: true,
    relief: 1
  };
  private readonly pointed: HTMLElement;
  private readonly frame: HTMLElement;
  private readonly tideValue: HTMLElement;
  private readonly reliefValue: HTMLElement;
  private readonly tideInput: HTMLInputElement;
  private readonly followInput: HTMLInputElement;

  constructor(
    header: TerrainHeader,
    packBytes: number,
    onChange: (state: HudState, key: keyof HudState) => void,
    actions: { reset: () => void; scale: () => void; edit: () => void; walk: () => void; drive: () => void },
    private readonly keymap: Keymap
  ) {
    const s = header.stats;
    const hud = document.createElement('div');
    hud.id = 'hud';
    hud.className = 'panel';
    hud.innerHTML = `
      <h1>Saint-Nazaire</h1>
      <div class="sub">A disc ${(header.size / 1000).toFixed(1)} km across, real relief, IGN69 heights</div>
      <dl data-pointed></dl>
      <section>
        <div class="tide"><span>Water level</span><b data-tide></b></div>
        <input type="range" min="-3.5" max="3.5" step="0.05" value="${this.state.tide}" data-key="tide" />
        <label><input type="checkbox" data-key="followTide" checked /> Follow the Saint-Nazaire tide gauge</label>
        <div class="sub">Tides here run from about −2.8 m to +3.3 m. The sea only reaches ground it can get to: hollows behind dikes and quays stay dry.</div>
        <div class="tide"><span>Relief exaggeration</span><b data-relief></b></div>
        <input type="range" min="1" max="6" step="0.5" value="${this.state.relief}" data-key="relief" />
      </section>
      <section>
        ${SWITCHES.map(
          ({ key, label }) =>
            `<label><input type="checkbox" data-key="${key}" ${this.state[key] ? 'checked' : ''} /> ${label}</label>`
        ).join('')}
      </section>
      <section>
        <dl>
          <dt>Pack</dt><dd>${mb(packBytes)} (LiDAR at 1 m: ${mb(s.bytesLidar)})</dd>
          <dt>Base, 8 m</dt><dd>${mb(s.bytesBase)}</dd>
          <dt>Roughness</dt><dd>${mb(s.bytesRough)}</dd>
          <dt>Patches</dt><dd>${mb(s.bytesPatches)}, ${header.patchCount} blocks (${(((s.patchedBlocks ?? 0) / (s.blocks ?? 1)) * 100).toFixed(1)}%)</dd>
          <dt>Patch rule</dt><dd>over ${s.patchThreshold} m, every ${s.patchStep} m</dd>
          <dt>Error, p95</dt><dd>${cm(s.errorPatchedP95)} patched · ${cm(s.errorUnpatchedP95)} elsewhere</dd>
        </dl>
      </section>
      <section><dl data-frame></dl></section>
      <section class="buttons"><button data-walk>Walk</button><button data-drive>Drive</button><button data-edit>Edit terrain</button><button data-scale>Go to the scale models</button><button data-reset>Reset view</button></section>
    `;
    document.body.append(hud);
    this.pointed = hud.querySelector('[data-pointed]')!;
    this.frame = hud.querySelector('[data-frame]')!;
    this.tideValue = hud.querySelector('[data-tide]')!;
    this.reliefValue = hud.querySelector('[data-relief]')!;
    this.tideInput = hud.querySelector('[data-key="tide"]')!;
    this.followInput = hud.querySelector('[data-key="followTide"]')!;
    this.showValues();

    hud.addEventListener('input', (event) => {
      const input = event.target as HTMLInputElement;
      const key = input.dataset.key as keyof HudState | undefined;
      if (!key) return;
      if (key === 'tide' || key === 'relief') {
        this.state[key] = Number(input.value);
        if (key === 'tide' && this.state.followTide) {
          this.state.followTide = false;
          this.followInput.checked = false;
        }
        this.showValues();
      } else {
        this.state[key] = input.checked;
      }
      onChange(this.state, key);
    });
    hud.querySelector('[data-reset]')!.addEventListener('click', actions.reset);
    hud.querySelector('[data-scale]')!.addEventListener('click', actions.scale);
    hud.querySelector('[data-edit]')!.addEventListener('click', actions.edit);
    hud.querySelector('[data-walk]')!.addEventListener('click', actions.walk);
    hud.querySelector('[data-drive]')!.addEventListener('click', actions.drive);
    // Keys typed into the panel's fields belong to them, not to the camera or the shortcuts.
    hud.addEventListener('keydown', keepFieldKeys);

    this.help = document.createElement('div');
    this.help.id = 'help';
    this.help.className = 'panel';
    document.body.append(this.help);
    this.help.addEventListener('click', (event) => {
      if ((event.target as HTMLElement).closest('[data-keys-open]')) this.keysPanel.hidden = !this.keysPanel.hidden;
    });

    // The Keys panel: every action and its key; click one, press the new key.
    this.keysPanel = document.createElement('div');
    this.keysPanel.id = 'keys';
    this.keysPanel.className = 'panel';
    this.keysPanel.hidden = true;
    document.body.append(this.keysPanel);
    this.keysPanel.addEventListener('click', (event) => {
      const b = (event.target as HTMLElement).closest('button');
      if (!b) return;
      if (b.dataset.bind) {
        this.keymap.capturing = b.dataset.bind as (typeof ACTIONS)[number]['action'];
        this.showKeys();
      } else if (b.hasAttribute('data-keys-reset')) this.keymap.reset();
      else if (b.hasAttribute('data-keys-close')) this.keysPanel.hidden = true;
    });
    keymap.onChange(() => {
      this.showHelp();
      this.showKeys();
    });
    this.showHelp();
    this.showKeys();

    this.dash = document.createElement('div');
    this.dash.id = 'dash';
    this.dash.className = 'panel';
    this.dash.hidden = true;
    document.body.append(this.dash);

    const credits = document.createElement('div');
    credits.id = 'credits';
    credits.className = 'panel';
    credits.textContent = header.attribution.join(' · ');
    document.body.append(credits);
  }

  private readonly help: HTMLElement;
  private readonly keysPanel: HTMLElement;
  private readonly dash: HTMLElement;
  private mode: 'map' | 'walk' | 'drive' = 'map';

  /** Map view, walking or driving: the help tells the keys that work now, by their names on this keyboard. */
  setMode(mode: 'map' | 'walk' | 'drive'): void {
    this.mode = mode;
    this.dash.hidden = mode !== 'drive';
    this.showHelp();
  }

  /** The car's dashboard, while driving. */
  setDashboard(d: { speed: number; gear: string; rpm: number; surface: string; flooded: boolean }): void {
    const rpm = Math.min(d.rpm / 7000, 1);
    this.dash.innerHTML = `
      <div class="speed"><b>${Math.abs(d.speed).toFixed(0)}</b> km/h <span class="gear">${d.gear}</span></div>
      <div class="rpm"><i style="width:${(rpm * 100).toFixed(0)}%" class="${d.rpm > 6000 ? 'red' : ''}"></i></div>
      <div class="sub">${d.flooded ? 'engine drowned' : d.surface}</div>`;
  }

  private showHelp(): void {
    const k = this.keymap;
    const keys = '<button data-keys-open title="See or change the keys">Keys</button>';
    this.help.innerHTML = this.mode === 'drive'
      ? `<kbd>Click</kbd> take the mouse · <kbd>${k.label('forward')}</kbd> throttle · <kbd>${k.label('back')}</kbd> brake, reverse · <kbd>${k.label('left')}${k.label('right')}</kbd> steer · ` +
        `<kbd>${k.label('jump')}</kbd> handbrake · <kbd>${k.label('view')}</kbd> camera · <kbd>${k.label('drive')}</kbd> get out · <kbd>${k.label('walk')}</kbd> map · ${keys}`
      : this.mode === 'walk'
      ? `<kbd>Click</kbd> take the mouse · <kbd>${k.moveKeys()}</kbd> walk · <kbd>${k.label('run')}</kbd> run · <kbd>${k.label('sprint')}</kbd> sprint · ` +
        `<kbd>${k.label('jump')}</kbd> jump · <kbd>${k.label('view')}</kbd> first/third person · <kbd>${k.label('drive')}</kbd> car · <kbd>${k.label('walk')}</kbd> map · ${keys}`
      : `<kbd>Left drag</kbd> pan · <kbd>Right drag</kbd> turn · <kbd>Wheel</kbd> zoom · <kbd>${k.moveKeys()}</kbd> move · ` +
        `<kbd>${k.label('run')}</kbd> faster · <kbd>${k.label('walk')}</kbd> walk · <kbd>${k.label('drive')}</kbd> drive · <kbd>${k.label('edit')}</kbd> edit terrain · ${keys}`;
    (document.querySelector('[data-walk]') as HTMLElement | null)?.setAttribute('title', k.label('walk'));
    (document.querySelector('[data-edit]') as HTMLElement | null)?.setAttribute('title', k.label('edit'));
  }

  private showKeys(): void {
    const k = this.keymap;
    this.keysPanel.innerHTML = `
      <div class="head"><b>Keys</b><button data-keys-close title="Close">×</button></div>
      <dl>
        ${ACTIONS.map(
          ({ action, label }) =>
            `<dt>${label}</dt><dd><button data-bind="${action}" class="${k.capturing === action ? 'on' : ''}">${
              k.capturing === action ? 'press a key…' : k.bindings[action].map((c) => k.name(c)).join(' / ')
            }</button></dd>`
        ).join('')}
      </dl>
      <div class="sub">Keys are kept by their place on the keyboard: on AZERTY the movement keys are ZQSD. Undo, redo and save follow the letter (Ctrl+Z).</div>
      <button data-keys-reset>Reset</button>`;
  }

  private showValues(): void {
    const t = this.state.tide;
    this.tideValue.textContent = `${t >= 0 ? '+' : ''}${t.toFixed(2)} m`;
    this.reliefValue.textContent = this.state.relief === 1 ? 'true scale' : `× ${this.state.relief}`;
  }

  /** The gauge's level, while the water follows it. */
  showTide(level: number): void {
    this.state.tide = level;
    this.tideInput.value = String(level);
    this.showValues();
  }

  setPointed(p: Pointed | null): void {
    this.pointed.innerHTML = p
      ? `<dt>Ground</dt><dd>${p.height.toFixed(2)} m, ${p.ground}${p.patched ? ', patched' : ''}</dd>
         ${p.water ? `<dt>Water</dt><dd>${p.water.depth.toFixed(1)} m deep, ${p.water.still ? `still at ${p.water.level >= 0 ? '+' : ''}${p.water.level.toFixed(2)} m` : 'sea'}</dd>` : ''}
         <dt>Lambert-93</dt><dd>${p.x.toFixed(0)}, ${p.y.toFixed(0)}</dd>
         <dt>Lat, lon</dt><dd>${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}</dd>`
      : '<dt>Point at the ground</dt><dd></dd>';
  }

  setFrame(f: { fps: number; nodes: number; triangles: number; altitude: number }): void {
    this.frame.innerHTML = `
      <dt>Camera</dt><dd>${f.altitude.toFixed(0)} m above ground</dd>
      <dt>Frame</dt><dd>${f.fps.toFixed(0)} fps</dd>
      <dt>Terrain</dt><dd>${f.nodes} nodes, ${(f.triangles / 1e6).toFixed(2)} M triangles</dd>`;
  }
}
