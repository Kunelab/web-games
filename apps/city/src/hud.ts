/**
 * The overlay, kept small: a menu bar at the top left (Go, View, Time, Tools, Show), a clock at the
 * top right, and a line of keys at the bottom. Everything else is a card the Show menu puts up or
 * takes down (the weather, what is under the cursor, statistics), remembered in this browser.
 */
import { ACTIONS, type Keymap } from './keys.ts';
import type { TerrainHeader } from './terrain/format.ts';
import { type MenuItem, MenuBar, Prefs } from './ui/menu.ts';

export interface HudState {
  ortho: boolean;
  noise: boolean;
  patches: boolean;
  water: boolean;
  edges: boolean;
  roads: boolean;
  walls: boolean;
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

type Switch = keyof Omit<HudState, 'tide' | 'relief' | 'followTide'>;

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

export type ToolId = 'sculpt' | 'surface' | 'walls' | 'roads';

export interface HudActions {
  reset: () => void;
  scale: () => void;
  walk: () => void;
  drive: () => void;
  /** Opens a tool of the editor, or closes it (null). */
  tool: (id: ToolId | null) => void;
  activeTool: () => ToolId | null;
}

/** What the Show menu puts on screen. */
const SHOWN = { clock: true, minimap: true, weather: false, pointer: false, stats: false, hints: true };
export type Shown = typeof SHOWN;

/** Stops a key at a panel's text, number or slider field; buttons and checkboxes let it through. */
export function keepFieldKeys(event: KeyboardEvent): void {
  const t = event.target as HTMLElement;
  if (t instanceof HTMLInputElement && ['text', 'number', 'range'].includes(t.type)) event.stopPropagation();
}

const mb = (bytes: number | undefined) => `${((bytes ?? 0) / 1e6).toFixed(1)} MB`;
const cm = (m: number | undefined) => `${Math.round((m ?? 0) * 100)} cm`;

function card(id: string, title: string): { root: HTMLElement; body: HTMLElement } {
  const root = document.createElement('section');
  root.id = id;
  root.className = 'panel card';
  root.innerHTML = `<header>${title}</header>`;
  const body = document.createElement('div');
  root.append(body);
  return { root, body };
}

export class Hud {
  readonly state: HudState = {
    ortho: false,
    noise: true,
    patches: true,
    water: true,
    edges: true,
    roads: true,
    walls: true,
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
  readonly shown = new Prefs('city-shown', SHOWN);
  readonly menu: MenuBar;
  /** Where the weather panel puts its controls (the Time menu), its readout (a card) and the clock. */
  readonly slots: { time: HTMLElement; weather: HTMLElement; clock: HTMLElement };
  private readonly cards: Record<'weather' | 'pointer' | 'stats', HTMLElement>;
  private readonly pointed: HTMLElement;
  private readonly frame: HTMLElement;
  private readonly tideValue: HTMLElement;
  private readonly reliefValue: HTMLElement;
  private readonly tideInput: HTMLInputElement;
  private readonly followInput: HTMLInputElement;
  private readonly help: HTMLElement;
  private readonly keysPanel: HTMLElement;
  private readonly dash: HTMLElement;
  private mode: 'map' | 'walk' | 'drive' = 'map';

  constructor(
    header: TerrainHeader,
    packBytes: number,
    private readonly onChange: (state: HudState, key: keyof HudState) => void,
    actions: HudActions,
    private readonly keymap: Keymap,
    /** The minimap's element, put at the top of the cards while walking or driving. */
    private readonly minimap: HTMLElement
  ) {
    const s = header.stats;
    const k = keymap;

    // Sliders and the like that live inside the menus.
    const relief = document.createElement('div');
    relief.className = 'field';
    relief.innerHTML = `
      <div class="row"><span>Relief exaggeration</span><b data-relief></b></div>
      <input type="range" min="1" max="6" step="0.5" value="${this.state.relief}" data-key="relief" />`;
    const water = document.createElement('div');
    water.className = 'field';
    water.innerHTML = `
      <div class="row"><span>Water level</span><b data-tide></b></div>
      <input type="range" min="-3.5" max="3.5" step="0.05" value="${this.state.tide}" data-key="tide" />
      <label class="row"><span>Follow the tide gauge</span><input type="checkbox" data-key="followTide" checked /></label>
      <small>Tides run from about −2.8 m to +3.3 m. Hollows behind dikes and quays stay dry.</small>`;
    const time = document.createElement('div');
    time.className = 'field time';
    for (const el of [relief, water]) {
      el.addEventListener('input', (event) => this.input(event.target as HTMLInputElement));
      el.addEventListener('keydown', keepFieldKeys);
    }
    this.reliefValue = relief.querySelector('[data-relief]')!;
    this.tideValue = water.querySelector('[data-tide]')!;
    this.tideInput = water.querySelector('[data-key="tide"]')!;
    this.followInput = water.querySelector('[data-key="followTide"]')!;

    const check = (key: Switch, label: string): MenuItem => ({
      type: 'check',
      label,
      get: () => this.state[key],
      set: (on) => {
        this.state[key] = on;
        this.onChange(this.state, key);
      }
    });
    const show = (key: keyof Shown, label: string): MenuItem => ({
      type: 'check',
      label,
      get: () => this.shown.values[key],
      set: (on) => this.setShown(key, on)
    });
    const tool = (id: ToolId, label: string, key?: () => string): MenuItem => ({
      type: 'check',
      label,
      key,
      get: () => actions.activeTool() === id,
      set: (on) => {
        actions.tool(on ? id : null);
        this.menu.show(null);
      }
    });

    this.menu = new MenuBar('Saint-Nazaire', [
      {
        id: 'go',
        label: 'Go',
        items: [
          { type: 'action', label: 'Walk', key: () => k.label('walk'), run: actions.walk },
          { type: 'action', label: 'Drive', key: () => k.label('drive'), run: actions.drive },
          { type: 'line' },
          { type: 'action', label: 'Scale models', run: actions.scale },
          { type: 'action', label: 'Reset view', run: actions.reset }
        ]
      },
      {
        id: 'view',
        label: 'View',
        items: [
          check('water', 'Water'),
          check('clouds', 'Clouds'),
          check('roads', 'Roads'),
          check('walls', 'Quays'),
          check('scale', 'Scale models'),
          check('edges', 'Map rim'),
          check('ortho', 'Aerial photo'),
          { type: 'line' },
          {
            type: 'sub',
            label: 'Terrain layers',
            items: [check('noise', 'Seeded noise'), check('patches', 'Patches (second pass)'), check('edits', 'Hand edits')]
          },
          {
            type: 'sub',
            label: 'Debug',
            items: [check('patchTint', 'Patched blocks'), check('lodTint', 'Detail levels'), check('wireframe', 'Wireframe')]
          },
          { type: 'line' },
          { type: 'element', element: relief }
        ]
      },
      {
        id: 'time',
        label: 'Time',
        items: [{ type: 'element', element: time }, { type: 'line' }, { type: 'element', element: water }, { type: 'line' }, show('weather', 'Weather details')]
      },
      {
        id: 'tools',
        label: 'Tools',
        items: [
          tool('sculpt', 'Sculpt ground', () => k.label('edit')),
          tool('surface', 'Terrain type'),
          tool('walls', 'Fix quays'),
          tool('roads', 'Build roads')
        ]
      },
      {
        id: 'show',
        label: 'Show',
        items: [
          show('clock', 'Clock'),
          show('minimap', 'Minimap (walking, driving)'),
          show('weather', 'Weather details'),
          show('pointer', 'Under the cursor'),
          show('stats', 'Statistics'),
          show('hints', 'Key hints'),
          { type: 'line' },
          { type: 'action', label: 'Keys…', run: () => this.toggleKeys(true) }
        ]
      }
    ]);
    keymap.onChange(() => this.menu.refresh());

    // The clock at the top right: the weather panel fills it; a click on it opens the Time menu.
    const clock = document.createElement('div');
    clock.id = 'clock';
    clock.className = 'panel';
    clock.addEventListener('click', (event) => {
      if ((event.target as HTMLElement).closest('[data-speed-toggle]')) return;
      event.stopPropagation();
      this.menu.show(this.menu.open === 'time' ? null : 'time');
    });
    document.body.append(clock);

    // Cards, stacked at the right under the clock.
    const stack = document.createElement('div');
    stack.id = 'cards';
    document.body.append(stack);
    const weather = card('weather-card', 'Weather');
    const pointer = card('pointer-card', 'Under the cursor');
    const stats = card('stats-card', 'Statistics');
    stack.append(minimap, weather.root, pointer.root, stats.root);
    this.cards = { weather: weather.root, pointer: pointer.root, stats: stats.root };
    for (const [key, el] of Object.entries(this.cards)) {
      const close = document.createElement('button');
      close.className = 'close';
      close.title = 'Hide';
      close.textContent = '×';
      close.addEventListener('click', () => this.setShown(key as keyof Shown, false));
      el.querySelector('header')!.append(close);
    }
    pointer.body.innerHTML = '<dl data-pointed></dl>';
    stats.body.innerHTML = `
      <dl data-frame></dl>
      <dl>
        <dt>Area</dt><dd>disc ${(header.size / 1000).toFixed(1)} km across, IGN69 heights</dd>
        <dt>Pack</dt><dd>${mb(packBytes)} (LiDAR at 1 m: ${mb(s.bytesLidar)})</dd>
        <dt>Base, 8 m</dt><dd>${mb(s.bytesBase)}</dd>
        <dt>Roughness</dt><dd>${mb(s.bytesRough)}</dd>
        <dt>Patches</dt><dd>${mb(s.bytesPatches)}, ${header.patchCount} blocks (${(((s.patchedBlocks ?? 0) / (s.blocks ?? 1)) * 100).toFixed(1)}%)</dd>
        <dt>Patch rule</dt><dd>over ${s.patchThreshold} m, every ${s.patchStep} m</dd>
        <dt>Error, p95</dt><dd>${cm(s.errorPatchedP95)} patched · ${cm(s.errorUnpatchedP95)} elsewhere</dd>
      </dl>`;
    this.pointed = pointer.body.querySelector('[data-pointed]')!;
    this.frame = stats.body.querySelector('[data-frame]')!;
    this.slots = { time, weather: weather.body, clock };

    // The keys, one line at the bottom.
    this.help = document.createElement('div');
    this.help.id = 'help';
    document.body.append(this.help);
    this.help.addEventListener('click', (event) => {
      if ((event.target as HTMLElement).closest('[data-keys-open]')) this.toggleKeys();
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
      else if (b.hasAttribute('data-keys-close')) this.toggleKeys(false);
    });
    keymap.onChange(() => {
      this.showHelp();
      this.showKeys();
    });

    this.dash = document.createElement('div');
    this.dash.id = 'dash';
    this.dash.className = 'panel';
    this.dash.hidden = true;
    document.body.append(this.dash);

    // The sources, one short line; the full credits on a click.
    const credits = document.createElement('button');
    credits.id = 'credits';
    credits.textContent = 'Sources: IGN, EMODnet, ERA5, Shom';
    credits.title = header.attribution.join('\n');
    const full = header.attribution.join(' · ');
    credits.addEventListener('click', () => {
      const open = credits.classList.toggle('open');
      credits.textContent = open ? full : 'Sources: IGN, EMODnet, ERA5, Shom';
    });
    document.body.append(credits);

    this.showValues();
    this.showHelp();
    this.showKeys();
    for (const key of Object.keys(SHOWN) as (keyof Shown)[]) this.setShown(key, this.shown.values[key]);
  }

  private input(input: HTMLInputElement): void {
    const key = input.dataset.key as keyof HudState | undefined;
    if (!key) return;
    if (key === 'tide' || key === 'relief') {
      this.state[key] = Number(input.value);
      if (key === 'tide' && this.state.followTide) {
        this.state.followTide = false;
        this.followInput.checked = false;
      }
      this.showValues();
    } else if (key === 'followTide') {
      this.state.followTide = input.checked;
    }
    this.onChange(this.state, key);
  }

  /** Puts a card, the clock or the keys line up or takes it down, and remembers it. */
  setShown(key: keyof Shown, on: boolean): void {
    this.shown.set(key, on);
    if (key === 'clock') this.slots.clock.hidden = !on;
    else if (key === 'hints') this.help.hidden = !on;
    else if (key === 'minimap') this.minimap.hidden = !on || this.mode === 'map';
    else this.cards[key].hidden = !on;
    this.menu.refresh();
  }

  toggleKeys(on = this.keysPanel.hidden): void {
    this.keysPanel.hidden = !on;
  }

  /** Map view, walking or driving: the help tells the keys that work now, by their names on this keyboard. */
  setMode(mode: 'map' | 'walk' | 'drive'): void {
    this.mode = mode;
    this.dash.hidden = mode !== 'drive';
    this.minimap.hidden = mode === 'map' || !this.shown.values.minimap;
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
      ? `<kbd>${k.label('forward')}</kbd> throttle · <kbd>${k.label('back')}</kbd> brake · <kbd>${k.label('left')}${k.label('right')}</kbd> steer · ` +
        `<kbd>${k.label('jump')}</kbd> handbrake · <kbd>${k.label('view')}</kbd> camera · <kbd>${k.label('drive')}</kbd> get out · <kbd>${k.label('walk')}</kbd> map ${keys}`
      : this.mode === 'walk'
      ? `<kbd>${k.moveKeys()}</kbd> walk · <kbd>${k.label('run')}</kbd> run · <kbd>${k.label('jump')}</kbd> jump · ` +
        `<kbd>${k.label('view')}</kbd> view · <kbd>${k.label('drive')}</kbd> car · <kbd>${k.label('walk')}</kbd> map ${keys}`
      : `<kbd>Drag</kbd> pan · <kbd>Right drag</kbd> turn · <kbd>Wheel</kbd> zoom · <kbd>${k.moveKeys()}</kbd> move · ` +
        `<kbd>${k.label('walk')}</kbd> walk · <kbd>${k.label('drive')}</kbd> drive · <kbd>${k.label('edit')}</kbd> tools ${keys}`;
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

  /** Whether the cursor card is up: no need to work out what is under the cursor otherwise. */
  get pointing(): boolean {
    return this.shown.values.pointer;
  }

  setPointed(p: Pointed | null): void {
    this.pointed.innerHTML = p
      ? `<dt>Ground</dt><dd>${p.height.toFixed(2)} m, ${p.ground}${p.patched ? ', patched' : ''}</dd>
         ${p.water ? `<dt>Water</dt><dd>${p.water.depth.toFixed(1)} m deep, ${p.water.still ? `still at ${p.water.level >= 0 ? '+' : ''}${p.water.level.toFixed(2)} m` : 'sea'}</dd>` : ''}
         <dt>Lambert-93</dt><dd>${p.x.toFixed(0)}, ${p.y.toFixed(0)}</dd>
         <dt>Lat, lon</dt><dd>${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}</dd>`
      : '<dt>Point at the ground</dt><dd></dd>';
  }

  get showingStats(): boolean {
    return this.shown.values.stats;
  }

  setFrame(f: { fps: number; nodes: number; triangles: number; altitude: number }): void {
    this.frame.innerHTML = `
      <dt>Camera</dt><dd>${f.altitude.toFixed(0)} m above ground</dd>
      <dt>Frame</dt><dd>${f.fps.toFixed(0)} fps</dd>
      <dt>Terrain</dt><dd>${f.nodes} nodes, ${(f.triangles / 1e6).toFixed(2)} M triangles</dd>`;
  }
}
