/**
 * The menu bar: a row of short menus at the top left, each dropping a panel of items. An item runs
 * an action, switches something on or off, opens a submenu beside it, or holds controls of its own
 * (sliders, the clock). One menu open at a time; a click outside or Esc closes it, and while one is
 * open, pointing at another title opens that one instead.
 */

export type MenuItem =
  | { type: 'action'; label: string; key?: () => string; run: () => void }
  | { type: 'check'; label: string; key?: () => string; get: () => boolean; set: (on: boolean) => void }
  | { type: 'sub'; label: string; items: MenuItem[] }
  | { type: 'element'; element: HTMLElement }
  | { type: 'line' };

export interface MenuSpec {
  id: string;
  label: string;
  items: MenuItem[];
}

interface Rendered {
  refresh: () => void;
}

export class MenuBar {
  readonly root: HTMLElement;
  private openId: string | null = null;
  /** When pointing at a title last opened its menu. */
  private hoverOpened = -Infinity;
  private readonly menus = new Map<string, { title: HTMLButtonElement; panel: HTMLElement }>();
  private readonly rendered: Rendered[] = [];

  constructor(brand: string, specs: MenuSpec[]) {
    this.root = document.createElement('nav');
    this.root.id = 'menubar';
    this.root.setAttribute('aria-label', 'Menu');
    const name = document.createElement('span');
    name.className = 'brand';
    name.textContent = brand;
    this.root.append(name);
    for (const spec of specs) {
      const menu = document.createElement('div');
      menu.className = 'menu';
      const title = document.createElement('button');
      title.className = 'menu-title';
      title.textContent = spec.label;
      title.setAttribute('aria-haspopup', 'true');
      title.setAttribute('aria-expanded', 'false');
      const panel = this.panel(spec.items);
      panel.classList.add('drop');
      panel.hidden = true;
      menu.append(title, panel);
      this.root.append(menu);
      this.menus.set(spec.id, { title, panel });
      // A click on the open menu's title closes it, unless pointing at it just opened it (on the way to click it).
      title.addEventListener('click', () => this.show(this.openId === spec.id && performance.now() - this.hoverOpened > 500 ? null : spec.id));
      title.addEventListener('pointerenter', (event) => {
        if (event.pointerType === 'mouse' && this.openId && this.openId !== spec.id) {
          this.show(spec.id);
          this.hoverOpened = performance.now();
        }
      });
    }
    document.body.append(this.root);
    document.addEventListener('pointerdown', (event) => {
      if (this.openId && !this.root.contains(event.target as Node)) this.show(null);
    });
    window.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && this.openId) {
        event.stopPropagation();
        this.show(null);
      }
    }, true);
  }

  get open(): string | null {
    return this.openId;
  }

  /** Opens a menu by its id, or closes them all. */
  show(id: string | null): void {
    this.openId = id && this.menus.has(id) ? id : null;
    for (const [key, { title, panel }] of this.menus) {
      const on = key === this.openId;
      panel.hidden = !on;
      title.classList.toggle('on', on);
      title.setAttribute('aria-expanded', String(on));
      if (!on) panel.querySelectorAll('.sub.open').forEach((s) => s.classList.remove('open'));
    }
    if (this.openId) this.refresh();
  }

  /** Reads every switch's state and every key's name again. */
  refresh(): void {
    for (const r of this.rendered) r.refresh();
  }

  private panel(items: MenuItem[]): HTMLElement {
    const panel = document.createElement('div');
    panel.className = 'menu-panel';
    panel.setAttribute('role', 'menu');
    for (const item of items) panel.append(this.item(item, panel));
    return panel;
  }

  private item(item: MenuItem, parent: HTMLElement): HTMLElement {
    const keyHint = (key: (() => string) | undefined) => {
      const kbd = document.createElement('kbd');
      if (key) this.rendered.push({ refresh: () => (kbd.textContent = key()) });
      return kbd;
    };
    switch (item.type) {
      case 'line':
        return document.createElement('hr');
      case 'element':
        return item.element;
      case 'action': {
        const b = document.createElement('button');
        b.className = 'item';
        b.setAttribute('role', 'menuitem');
        const label = document.createElement('span');
        label.textContent = item.label;
        b.append(label, keyHint(item.key));
        b.addEventListener('click', () => {
          this.show(null);
          item.run();
        });
        return b;
      }
      case 'check': {
        const b = document.createElement('button');
        b.className = 'item check';
        b.setAttribute('role', 'menuitemcheckbox');
        const label = document.createElement('span');
        label.textContent = item.label;
        b.append(label, keyHint(item.key));
        const refresh = () => {
          const on = item.get();
          b.classList.toggle('on', on);
          b.setAttribute('aria-checked', String(on));
        };
        this.rendered.push({ refresh });
        b.addEventListener('click', () => {
          item.set(!item.get());
          this.refresh();
        });
        return b;
      }
      case 'sub': {
        const wrap = document.createElement('div');
        wrap.className = 'sub';
        const b = document.createElement('button');
        b.className = 'item';
        b.setAttribute('aria-haspopup', 'true');
        const label = document.createElement('span');
        label.textContent = item.label;
        const arrow = document.createElement('i');
        arrow.className = 'arrow';
        arrow.textContent = '›';
        b.append(label, arrow);
        const panel = this.panel(item.items);
        panel.classList.add('fly');
        wrap.append(b, panel);
        const open = (on: boolean) => {
          parent.querySelectorAll(':scope > .sub.open').forEach((s) => s !== wrap && s.classList.remove('open'));
          wrap.classList.toggle('open', on);
        };
        b.addEventListener('click', () => open(!wrap.classList.contains('open')));
        wrap.addEventListener('pointerenter', (event) => event.pointerType === 'mouse' && open(true));
        wrap.addEventListener('pointerleave', (event) => event.pointerType === 'mouse' && open(false));
        return wrap;
      }
    }
  }
}

/** Per-viewer choices of what shows on screen, kept in this browser (or not, in a private window). */
export class Prefs<T extends Record<string, boolean>> {
  readonly values: T;

  constructor(
    private readonly store: string,
    defaults: T
  ) {
    this.values = { ...defaults };
    try {
      const saved = JSON.parse(localStorage.getItem(store) ?? 'null') as Partial<T> | null;
      if (saved) for (const k of Object.keys(defaults) as (keyof T)[]) if (typeof saved[k] === 'boolean') this.values[k] = saved[k] as T[keyof T];
    } catch {
      // The defaults, then.
    }
  }

  set<K extends keyof T>(key: K, value: T[K]): void {
    this.values[key] = value;
    try {
      localStorage.setItem(this.store, JSON.stringify(this.values));
    } catch {
      // Not kept.
    }
  }
}
