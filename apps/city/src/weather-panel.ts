/**
 * Time and weather: which month, when in it and how fast time runs (the Time menu), the clock at
 * the top right, and what the sky is doing (the weather card).
 */
import { keepFieldKeys } from './hud.ts';
import type { Calendar, CalendarMode, CalendarState, Moment } from './sky/calendar.ts';
import type { MoonState, SkyPosition } from './sky/astro.ts';
import type { CloudSky } from './sky/cloud-types.ts';
import { moonPhaseName } from './sky/astro.ts';
import { compass, describe, type WeatherFile } from './sky/weather.ts';

export interface WeatherActions {
  season: (month: number) => void;
  mode: (mode: CalendarMode, pace: number) => void;
  seek: (hours: number) => void;
  speed: (simSecondsPerSecond: number) => void;
}

export interface WeatherReadout {
  moment: Moment;
  hours: number;
  sun: SkyPosition;
  moon: MoonState;
  key: 'sun' | 'moon' | 'none';
  clouds: CloudSky | null;
}

const SPEEDS: { label: string; value: number; title: string }[] = [
  { label: '❚❚', value: 0, title: 'Pause' },
  { label: '1 s/s', value: 1, title: 'Real time' },
  { label: '1 min/s', value: 60, title: 'One minute a second' },
  { label: '10 min/s', value: 600, title: 'Ten minutes a second' },
  { label: '1 h/s', value: 3600, title: 'One hour a second' }
];
const PACES = [3, 7, 30];

const dateFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Paris',
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric'
});
const dayFormat = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', day: 'numeric', month: 'long' });
const timeFormat = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });
const monthFormat = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' });

const signed = (v: number, digits = 2) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(digits)}`;

export interface WeatherSlots {
  /** The Time menu's controls. */
  time: HTMLElement;
  /** The weather card's body. */
  weather: HTMLElement;
  /** The clock at the top right. */
  clock: HTMLElement;
}

export class WeatherPanel {
  private readonly root: HTMLElement;
  private readonly seek: HTMLInputElement;
  private readonly date: HTMLElement;
  private readonly clock: HTMLElement;
  private readonly note: HTMLElement;
  private readonly readout: HTMLElement;
  private readonly chip: HTMLElement;
  private dragging = false;
  private readonly labels: string[];
  /** The speed a click on the clock's play button goes back to. */
  private lastSpeed = 60;

  constructor(
    file: WeatherFile,
    private readonly calendar: Calendar,
    private readonly state: CalendarState & { speed: number },
    private readonly actions: WeatherActions,
    private readonly slots: WeatherSlots
  ) {
    this.labels = file.months.map((m) => m.label);
    this.root = slots.time;
    this.root.innerHTML = `
      <div class="clock"><span data-date></span><b data-clock></b><small>Paris</small></div>
      <input type="range" min="0" max="1" step="0.01" value="0" data-seek />
      <div class="note" data-note></div>
      <div class="speeds">
        ${SPEEDS.map((s) => `<button data-speed="${s.value}" title="${s.title}">${s.label}</button>`).join('')}
      </div>
      <div class="seasons">
        ${file.months
          .map(
            (m, k) =>
              `<button data-season="${k}" title="${monthFormat.format(new Date(m.start))}">${m.label}<small>${monthFormat.format(new Date(m.start))}</small></button>`
          )
          .join('')}
      </div>
      <div class="modes">
        <button data-mode="year" title="January, April, July and October 2026 in turn, as they were, joined by 2-day bridges">Real year</button>
        <button data-mode="fast" title="Days at the clock's pace, Sun and Moon along their orbits faster: seasons and moon phases go by quickly">Fast seasons</button>
        <span class="paces">${PACES.map((p) => `<button data-pace="${p}" title="${p} days of orbit a game day">×${p}</button>`).join('')}</span>
      </div>
    `;
    slots.weather.innerHTML = `<dl data-readout></dl><div class="source">${file.attribution.join('<br>')}</div>`;
    slots.clock.innerHTML = `<button data-speed-toggle title="Pause or play"></button><span data-chip></span>`;
    this.seek = this.root.querySelector('[data-seek]')!;
    this.date = this.root.querySelector('[data-date]')!;
    this.clock = this.root.querySelector('[data-clock]')!;
    this.note = this.root.querySelector('[data-note]')!;
    this.readout = slots.weather.querySelector('[data-readout]')!;
    this.chip = slots.clock.querySelector('[data-chip]')!;
    if (state.speed > 0) this.lastSpeed = state.speed;

    this.root.addEventListener('click', (event) => {
      const button = (event.target as HTMLElement).closest('button');
      if (!button) return;
      if (button.dataset.season !== undefined) actions.season(Number(button.dataset.season));
      else if (button.dataset.mode !== undefined) actions.mode(button.dataset.mode as CalendarMode, this.state.pace);
      else if (button.dataset.pace !== undefined) actions.mode('fast', Number(button.dataset.pace));
      else if (button.dataset.speed !== undefined) this.setSpeed(Number(button.dataset.speed));
      this.showControls();
    });
    slots.clock.querySelector('[data-speed-toggle]')!.addEventListener('click', () => {
      this.setSpeed(this.state.speed > 0 ? 0 : this.lastSpeed);
      this.showControls();
    });
    // The slider runs over the whole cycle: the year's four months and bridges, or one orbit.
    this.seek.addEventListener('input', () => {
      const span = this.calendar.span(this.state);
      actions.seek(Math.floor(this.state.hours / span) * span + Number(this.seek.value));
    });
    this.seek.addEventListener('pointerdown', () => (this.dragging = true));
    window.addEventListener('pointerup', () => (this.dragging = false));
    this.root.addEventListener('keydown', keepFieldKeys);
    this.showControls();
  }

  private setSpeed(v: number): void {
    if (v > 0) this.lastSpeed = v;
    this.actions.speed(v);
  }

  private showControls(): void {
    const st = this.state;
    this.root.querySelectorAll<HTMLElement>('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === st.mode));
    this.root.querySelectorAll<HTMLElement>('[data-pace]').forEach((b) => b.classList.toggle('on', st.mode === 'fast' && Number(b.dataset.pace) === st.pace));
    (this.root.querySelector('.paces') as HTMLElement).hidden = st.mode !== 'fast';
    this.root.querySelectorAll<HTMLElement>('[data-speed]').forEach((b) => b.classList.toggle('on', Number(b.dataset.speed) === st.speed));
    (this.slots.clock.querySelector('[data-speed-toggle]') as HTMLElement).textContent = st.speed > 0 ? '❚❚' : '▶';
    this.seek.max = String(this.calendar.span(st) - 0.01);
  }

  /** Every quarter second: the clock always, the Time menu's controls and the weather card when they are up. */
  show(r: WeatherReadout, readout: boolean): void {
    const m = r.moment;
    const c = m.conditions;
    // The day from the orbit (the season), the hour from the clock.
    const DAY = 86_400_000;
    const when = new Date(Math.floor(m.orbitMs / DAY) * DAY + (((m.clockMs % DAY) + DAY) % DAY));
    const speed = SPEEDS.find((s) => s.value === this.state.speed);
    this.chip.innerHTML = `<b>${timeFormat.format(when)}</b> <span>${dayFormat.format(when)}</span> <span class="muted">${describe(c.code)}, ${c.temperature.toFixed(0)} °C${speed && speed.value > 1 ? ` · ${speed.label}` : ''}</span>`;
    if (this.root.closest("[hidden]") === null) {
      this.showControls();
      this.date.textContent = this.state.mode === 'year' && !m.bridge ? dateFormat.format(when) : dayFormat.format(when);
      this.clock.textContent = timeFormat.format(when);
      this.root.querySelectorAll<HTMLElement>('[data-season]').forEach((b) => b.classList.toggle('on', Number(b.dataset.season) === m.season));
      this.note.textContent = m.bridge
        ? `${this.labels[(m.bridge.to + this.labels.length - 1) % this.labels.length]} → ${this.labels[m.bridge.to]}: ${Math.round(m.bridge.progress * 100)}% of the 2-day bridge`
        : this.state.mode === 'fast'
          ? `Fast seasons ×${this.state.pace}: a moon cycle every ${(29.53 / this.state.pace).toFixed(1)} game days, weather from ${this.labels[m.season]}${this.calendar.months[m.season] && (m.orbitMs < this.calendar.months[m.season]!.startMs || m.orbitMs > this.calendar.months[m.season]!.startMs + this.calendar.months[m.season]!.hours * 3_600_000) ? ' (blended)' : ''}`
          : '';
      const span = this.calendar.span(this.state);
      if (!this.dragging) this.seek.value = String(r.hours - Math.floor(r.hours / span) * span);
    }
    if (!readout) return;
    const downwind = c.windFrom + 180;
    const rain = c.snowfall > 0.02 && c.temperature < 2 ? `snow ${(c.snowfall * 10).toFixed(1)} mm/h` : `${c.precipitation.toFixed(1)} mm/h`;
    const moonUp = r.moon.altitude > 0 ? `${r.moon.altitude.toFixed(0)}° up` : 'set';
    this.readout.innerHTML = `
      <dt>Sky</dt><dd>${describe(c.code)}, ${c.temperature.toFixed(1)} °C</dd>
      <dt>Clouds</dt><dd>${Math.round(c.cloud * 100)}% <span class="muted">low ${Math.round(c.cloudLow * 100)} · mid ${Math.round(c.cloudMid * 100)} · high ${Math.round(c.cloudHigh * 100)}</span></dd>
      ${(r.clouds ? [r.clouds.low, r.clouds.mid, r.clouds.high] : [])
        .filter((l) => l.genus)
        .map(
          (l) =>
            `<dt></dt><dd>${l.genus}, ${Math.round(l.cover * 100)}% <span class="muted">${l.thickness > 0 ? `${(l.base / 1000).toFixed(1)}–${((l.base + l.thickness) / 1000).toFixed(1)} km` : `at ${(l.base / 1000).toFixed(1)} km`}</span></dd>`
        )
        .join('')}
      <dt>Wind</dt><dd><span class="arrow" style="transform: rotate(${downwind}deg)">↑</span> ${c.wind.toFixed(1)} m/s from ${compass(c.windFrom)}, gusts ${c.gust.toFixed(0)}</dd>
      <dt>Rain</dt><dd>${rain}, humidity ${Math.round(c.humidity)}%</dd>
      <dt>Tide</dt><dd>${signed(c.tide)} m, ${c.tideRate >= 0 ? 'rising' : 'falling'} ${Math.abs(c.tideRate).toFixed(1)} m/h</dd>
      <dt>Sea</dt><dd>waves ${c.waveHeight.toFixed(1)} m, ${c.wavePeriod.toFixed(0)} s, from ${compass(c.waveFrom)}</dd>
      <dt>Sun</dt><dd>${r.sun.altitude.toFixed(0)}° ${r.sun.altitude > 0 ? 'up' : 'below'}, ${compass(r.sun.azimuth)}</dd>
      <dt>Moon</dt><dd>${moonPhaseName(r.moon)} ${Math.round(r.moon.illumination * 100)}%, ${moonUp}</dd>
      <dt>Light</dt><dd>${r.key === 'sun' ? 'sunlight' : r.key === 'moon' ? 'moonlight' : 'starlight'}</dd>`;
  }
}
