/**
 * Build roads: French road types (terrain/road-design.ts), drawn corner by corner, laid on a deck
 * a little above the ground with the ground graded under them; then pedestrian crossings and
 * traffic lights put on them, and roads picked to delete. A road started or ended on another is
 * joined to it, at its height: the network (road-network.ts) knows where roads meet.
 */
import type { Roads } from '../roads.ts';
import { designRoad, GRADES, type MedianKind, profile, type ProfileId, PROFILES, roadId, roadLength, type RoadSpec, steepest } from '../terrain/road-design.ts';
import { choices, choose, type Picked, type Tool, type ToolHost } from './tool.ts';

type Mode = 'draw' | 'crossing' | 'lights' | 'select';

const MODES: { id: Mode; label: string; key: string; hint: string }[] = [
  { id: 'draw', label: 'Draw', key: '1', hint: 'Click corners along the way; Enter or a double click builds it. Start or end on a road to join it.' },
  { id: 'crossing', label: 'Crossing', key: '2', hint: 'Click a road to paint a pedestrian crossing there; click one to take it away.' },
  { id: 'lights', label: 'Lights', key: '3', hint: 'Click a road to put traffic lights there, with their stop lines; click them to take them away. Crossing roads take turns.' },
  { id: 'select', label: 'Select', key: '4', hint: 'Click a road to see it, or delete it (the ground it graded stays).' }
];

const MEDIANS: { id: MedianKind; label: string }[] = [
  { id: 'none', label: 'None (dashed axis)' },
  { id: 'paint', label: 'Painted (continuous line)' },
  { id: 'metal', label: 'Metal barriers' },
  { id: 'concrete', label: 'Concrete wall (GBA)' }
];

/** A corner put down: where, and the road it was put on, if any. */
interface Corner {
  e: number;
  n: number;
  join?: { road: string; at: number; z: number };
}

export class RoadsTool implements Tool {
  readonly id = 'roads' as const;
  readonly label = 'Roads';
  readonly panel = document.createElement('div');
  mode: Mode = 'draw';
  options: { profile: ProfileId; barriers: boolean; median: MedianKind; bike: boolean; maxSlope: number; stunt: boolean } = {
    profile: 'departementale',
    barriers: false,
    median: 'none',
    bike: false,
    maxSlope: 8,
    stunt: false
  };
  private corners: Corner[] = [];
  private cursor: Picked | null = null;
  private previewAt = 0;
  private previewSpec: RoadSpec | null = null;
  private selected: RoadSpec | null = null;
  private readonly info: HTMLElement;

  constructor(
    private readonly host: ToolHost,
    private readonly roads: Roads,
    private readonly ground: (e: number, n: number) => number
  ) {
    this.panel.innerHTML = `
      ${choices('mode', MODES)}
      <div class="hint" data-hint></div>
      <div data-design>
        <div class="profiles">${PROFILES.map((p) => `<button data-profile="${p.id}" title="${p.hint}">${p.label}</button>`).join('')}</div>
        <label class="row wide"><span>Separation</span><select data-median>${MEDIANS.map((m) => `<option value="${m.id}">${m.label}</option>`).join('')}</select></label>
        <label class="row wide"><span>Steepest</span><select data-slope>${GRADES.slice(1).map((g) => `<option value="${g}">${g}°</option>`).join('')}</select></label>
        <div class="checks">
          <label><input type="checkbox" data-barriers /> Barriers</label>
          <label><input type="checkbox" data-bike /> Bike lanes</label>
          <label title="Slopes up to 35° and curves banked hard: a stunt track"><input type="checkbox" data-stunt /> Stunt</label>
        </div>
      </div>
      <div class="info" data-info></div>
      <div class="actions"><button data-clear-roads title="Every road on the map, as one step to undo">Remove all roads</button></div>`;
    this.info = this.panel.querySelector('[data-info]')!;
    this.panel.addEventListener('click', (event) => {
      const b = (event.target as HTMLElement).closest<HTMLElement>('button');
      if (!b) return;
      if (b.dataset.mode) this.setMode(b.dataset.mode as Mode);
      else if (b.dataset.profile) this.setProfile(b.dataset.profile as ProfileId);
      else if (b.hasAttribute('data-finish')) this.finish();
      else if (b.hasAttribute('data-cancel')) this.cancel();
      else if (b.hasAttribute('data-delete')) this.deleteSelected();
      else if (b.hasAttribute('data-clear-roads')) this.removeAll();
    });
    this.panel.addEventListener('change', (event) => {
      const t = event.target as HTMLInputElement | HTMLSelectElement;
      if (t.matches('[data-median]')) this.options.median = t.value as MedianKind;
      else if (t.matches('[data-slope]')) this.options.maxSlope = Number(t.value);
      else if (t.matches('[data-barriers]')) this.options.barriers = (t as HTMLInputElement).checked;
      else if (t.matches('[data-bike]')) this.options.bike = (t as HTMLInputElement).checked;
      else if (t.matches('[data-stunt]')) this.options.stunt = (t as HTMLInputElement).checked;
      this.showPreview(true);
    });
    this.setProfile(this.options.profile);
    this.setMode('draw');
  }

  drags(): boolean {
    return false;
  }

  activate(): void {
    this.showMode();
  }

  deactivate(): void {
    this.cancel();
    this.select(null);
    this.roads.outline('hover', null);
  }

  /** A road type with its usual equipment: an autoroute's barriers and separation, its gentle grades. */
  private setProfile(id: ProfileId): void {
    const p = profile(id);
    this.options = { ...this.options, profile: id, barriers: p.barriers, median: p.medianKind, maxSlope: p.maxSlope };
    choose(this.panel, 'profile', id);
    (this.panel.querySelector('[data-median]') as HTMLSelectElement).value = p.medianKind;
    (this.panel.querySelector('[data-slope]') as HTMLSelectElement).value = String(p.maxSlope);
    (this.panel.querySelector('[data-barriers]') as HTMLInputElement).checked = p.barriers;
    this.showPreview(true);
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
    (this.panel.querySelector('[data-design]') as HTMLElement).hidden = this.mode !== 'draw';
    if (this.mode === 'draw') {
      const spec = this.previewSpec;
      this.info.innerHTML = this.corners.length === 0
        ? ''
        : `<div>${this.corners.length} corner${this.corners.length > 1 ? 's' : ''}${spec ? `, ${Math.round(roadLength(spec))} m, steepest ${steepest(spec).toFixed(1)}°` : ''}</div>
           <div class="actions"><button data-finish title="Enter" ${this.corners.length < 2 ? 'disabled' : ''}>Build</button><button data-cancel title="Esc">Cancel</button></div>`;
    } else if (this.mode === 'select' && this.selected) {
      const r = this.selected;
      const p = profile(r.profile);
      const lanes = this.roads.network.lanes(r);
      this.info.innerHTML = `
        <dl><dt>Road</dt><dd>${p.label}${r.stunt ? ', stunt' : ''}</dd>
        <dt>Length</dt><dd>${Math.round(roadLength(r))} m, steepest ${steepest(r).toFixed(1)}°</dd>
        <dt>Lanes</dt><dd>${lanes.filter((l) => l.kind === 'car').length} for cars at ${p.limit} km/h${lanes.some((l) => l.kind === 'bike') ? ', bike lanes' : ''}</dd>
        <dt>On it</dt><dd>${r.crossings.length} crossings, ${r.lights.length} lights</dd>
        <dt>Joins</dt><dd>${[r.joins.start && 'its start', r.joins.end && 'its end'].filter(Boolean).join(' and ') || 'none'}</dd></dl>
        <div class="actions"><button data-delete title="Delete (Del)">Delete</button></div>`;
    } else this.info.innerHTML = '';
  }

  private select(road: RoadSpec | null): void {
    this.selected = road;
    this.roads.outline('selected', road);
    this.showMode();
  }

  private deleteSelected(): void {
    if (!this.selected) return;
    this.host.edits.removeRoads([this.selected.id]);
    this.select(null);
    this.host.changed();
  }

  private removeAll(): void {
    const ids = this.host.edits.roads.map((r) => r.id);
    if (ids.length === 0 || !confirm(`Remove all ${ids.length} roads? (Undo brings them back.)`)) return;
    this.host.edits.removeRoads(ids);
    this.select(null);
    this.host.changed();
  }

  /** The road under or near area (e, n), and where along it. */
  private roadAt(e: number, n: number, reach = 2) {
    return this.roads.network.locate(e, n, reach);
  }

  private design(corners: Corner[]): RoadSpec | null {
    if (corners.length < 2) return null;
    const first = corners[0]!;
    const last = corners[corners.length - 1]!;
    return designRoad(
      {
        id: roadId(),
        ...this.options,
        corners: corners.flatMap((c) => [Math.round(c.e * 100) / 100, Math.round(c.n * 100) / 100]),
        joins: {
          ...(first.join ? { start: { road: first.join.road, at: Math.round(first.join.at * 10) / 10 } } : {}),
          ...(last.join && corners.length > 1 ? { end: { road: last.join.road, at: Math.round(last.join.at * 10) / 10 } } : {})
        }
      },
      this.ground,
      { start: first.join?.z, end: last !== first ? last.join?.z : undefined }
    );
  }

  private showPreview(force = false): void {
    if (this.mode !== 'draw') return;
    const now = performance.now();
    if (!force && now - this.previewAt < 120) return;
    this.previewAt = now;
    const pts = [...this.corners];
    if (this.cursor && pts.length > 0) pts.push(this.corner(this.cursor));
    this.previewSpec = this.design(pts);
    this.roads.showPreview(this.previewSpec);
    this.showMode();
  }

  /** A corner where the pointer is: on a road's middle line if it is on a road, joined to it. */
  private corner(at: Picked): Corner {
    const on = this.roadAt(at.e, at.n, 0);
    if (!on) return { e: at.e, n: at.n };
    const f = this.roads.network.frame(on.road, on.at);
    return { e: f.e, n: f.n, join: { road: on.road.id, at: on.at, z: f.z } };
  }

  private finish(): void {
    const spec = this.design(this.corners);
    if (!spec) return;
    this.host.edits.addRoad(spec);
    this.corners = [];
    this.previewSpec = null;
    this.roads.showPreview(null);
    this.showMode();
    this.host.changed();
    this.host.say(`${profile(spec.profile).label} built: ${Math.round(roadLength(spec))} m, the ground graded under it.`);
  }

  private cancel(): void {
    this.corners = [];
    this.previewSpec = null;
    this.roads.showPreview(null);
    this.showMode();
  }

  /** Adds a mark at `at` along the road, or takes away the one within 6 m. */
  private toggle(list: 'crossings' | 'lights', road: RoadSpec, at: number): void {
    const near = road[list].find((x) => Math.abs(x - at) < 6);
    const next = near === undefined ? [...road[list], Math.round(at * 10) / 10].sort((a, b) => a - b) : road[list].filter((x) => x !== near);
    this.host.edits.updateRoad({ ...road, [list]: next });
    this.host.changed();
  }

  click(at: Picked): void {
    if (this.mode === 'draw') {
      this.corners.push(this.corner(at));
      this.showPreview(true);
      return;
    }
    const on = this.roadAt(at.e, at.n);
    if (this.mode === 'select') this.select(on?.road ?? null);
    else if (on && this.mode === 'crossing') this.toggle('crossings', on.road, on.at);
    else if (on && this.mode === 'lights') this.toggle('lights', on.road, on.at);
  }

  dblclick(): void {
    if (this.mode !== 'draw') return;
    const [a, b] = this.corners.slice(-2);
    if (a && b && Math.hypot(a.e - b.e, a.n - b.n) < 1) this.corners.pop();
    this.finish();
  }

  frame(_dt: number, at: Picked | null): void {
    this.host.brush.w = 0;
    const moved = at?.e !== this.cursor?.e || at?.n !== this.cursor?.n;
    this.cursor = at;
    if (this.mode === 'draw') {
      if (this.corners.length > 0 && moved) this.showPreview();
      return;
    }
    this.roads.outline('hover', at ? (this.roadAt(at.e, at.n)?.road ?? null) : null);
  }

  key(event: KeyboardEvent): boolean {
    if (this.mode === 'draw' && this.corners.length > 0) {
      if (event.key === 'Enter') this.finish();
      else if (event.key === 'Escape') this.cancel();
      else if (event.key === 'Backspace') {
        this.corners.pop();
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
      : `<kbd>Click</kbd> a road · <kbd>${k.name('Digit1')}</kbd>–<kbd>${k.name('Digit4')}</kbd> modes`;
  }
}
