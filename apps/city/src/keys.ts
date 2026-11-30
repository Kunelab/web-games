/**
 * Which keys do what, and what they are called on this keyboard.
 *
 * Actions are bound to physical keys (KeyboardEvent.code): the four movement keys sit where WASD
 * is on a QWERTY keyboard whatever the layout, so ZQSD on AZERTY. Their names on the keycaps are
 * learned as keys are pressed (event.key; Chrome can also say up front), so the help reads "ZQSD"
 * on an AZERTY keyboard. Every binding can be changed in the Keys panel and is kept in this
 * browser.
 */

export type Action = 'forward' | 'back' | 'left' | 'right' | 'run' | 'sprint' | 'jump' | 'walk' | 'drive' | 'view' | 'edit';

export const ACTIONS: { action: Action; label: string }[] = [
  { action: 'forward', label: 'Forward' },
  { action: 'back', label: 'Back' },
  { action: 'left', label: 'Left' },
  { action: 'right', label: 'Right' },
  { action: 'run', label: 'Run / faster' },
  { action: 'sprint', label: 'Sprint (walking)' },
  { action: 'jump', label: 'Jump / handbrake' },
  { action: 'walk', label: 'Walk / map view' },
  { action: 'drive', label: 'Car: drive / get out' },
  { action: 'view', label: 'First / third person' },
  { action: 'edit', label: 'Tools (edit the map)' }
];

const DEFAULTS: Record<Action, string[]> = {
  forward: ['KeyW', 'ArrowUp'],
  back: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  run: ['ShiftLeft', 'ShiftRight'],
  sprint: ['ControlLeft', 'ControlRight'],
  jump: ['Space'],
  walk: ['KeyF'],
  drive: ['KeyE'],
  view: ['KeyV'],
  edit: ['KeyT']
};

const STORE = 'city-keys';
const NAMES: Record<string, string> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  ShiftLeft: 'Shift',
  ShiftRight: 'Shift',
  ControlLeft: 'Ctrl',
  ControlRight: 'Ctrl',
  AltLeft: 'Alt',
  AltRight: 'AltGr',
  Space: 'Space',
  Escape: 'Esc',
  Enter: 'Enter',
  Tab: 'Tab'
};

export class Keymap {
  bindings: Record<Action, string[]>;
  /** Physical keys held down now. */
  readonly pressed = new Set<string>();
  /** What a physical key says on this keyboard, as learned. */
  private readonly names = new Map<string, string>();
  private readonly listeners: (() => void)[] = [];
  /** While set, the next key pressed is bound to this action (the Keys panel). */
  capturing: Action | null = null;

  constructor() {
    this.bindings = { ...DEFAULTS };
    try {
      const saved = JSON.parse(localStorage.getItem(STORE) ?? 'null') as Partial<Record<Action, string[]>> | null;
      if (saved) for (const a of Object.keys(DEFAULTS) as Action[]) if (Array.isArray(saved[a])) this.bindings[a] = saved[a]!;
      // An action added since the keys were saved keeps its default, unless that key is taken.
      for (const a of Object.keys(DEFAULTS) as Action[]) {
        if (saved?.[a]) continue;
        const taken = new Set(Object.entries(this.bindings).flatMap(([b, codes]) => (b === a ? [] : codes)));
        this.bindings[a] = DEFAULTS[a].filter((c) => !taken.has(c));
      }
    } catch {
      // No storage (a private window): the defaults it is.
    }
    // Chrome tells the layout up front; Firefox does not, and the names are learned instead.
    const keyboard = (navigator as Navigator & { keyboard?: { getLayoutMap?: () => Promise<Map<string, string>> } }).keyboard;
    void keyboard
      ?.getLayoutMap?.()
      .then((map) => {
        for (const [code, key] of map) this.names.set(code, key.toUpperCase());
        this.changed();
      })
      .catch(() => {});
    window.addEventListener(
      'keydown',
      (event) => {
        if (event.key.length === 1 && event.key !== ' ' && this.names.get(event.code) !== event.key.toUpperCase()) {
          this.names.set(event.code, event.key.toUpperCase());
          this.changed();
        }
        if (this.capturing) {
          event.preventDefault();
          event.stopImmediatePropagation();
          if (event.code !== 'Escape') this.bind(this.capturing, event.code);
          this.capturing = null;
          this.changed();
          return;
        }
        this.pressed.add(event.code);
      },
      true
    );
    window.addEventListener('keyup', (event) => this.pressed.delete(event.code));
    window.addEventListener('blur', () => this.pressed.clear());
  }

  held(action: Action): boolean {
    return this.bindings[action].some((code) => this.pressed.has(code));
  }

  is(event: KeyboardEvent, action: Action): boolean {
    return this.bindings[action].includes(event.code);
  }

  /** A key's name on this keyboard: Z on AZERTY where QWERTY has W. */
  name(code: string): string {
    if (NAMES[code]) return NAMES[code]!;
    const learned = this.names.get(code);
    if (learned) return learned;
    if (code.startsWith('Key')) return code.slice(3);
    if (code.startsWith('Digit')) return code.slice(5);
    return code;
  }

  /** The first key bound to an action, by name. */
  label(action: Action): string {
    return this.bindings[action].length > 0 ? this.name(this.bindings[action][0]!) : '—';
  }

  /** The four movement keys, as one word: WASD, ZQSD… */
  moveKeys(): string {
    return (['forward', 'left', 'back', 'right'] as Action[]).map((a) => this.label(a)).join('');
  }

  /** Makes `code` the first key of `action` (arrow keys and the like stay as second keys). */
  bind(action: Action, code: string): void {
    for (const a of Object.keys(this.bindings) as Action[]) this.bindings[a] = this.bindings[a].filter((c) => c !== code);
    const rest = DEFAULTS[action].filter((c) => !c.startsWith('Key') && c !== code);
    this.bindings[action] = [code, ...rest.filter((c) => !Object.values(this.bindings).some((list) => list.includes(c)))];
    this.save();
  }

  reset(): void {
    this.bindings = { ...DEFAULTS };
    this.save();
    this.changed();
  }

  onChange(listener: () => void): void {
    this.listeners.push(listener);
  }

  private save(): void {
    try {
      localStorage.setItem(STORE, JSON.stringify(this.bindings));
    } catch {
      // Not kept, then.
    }
  }

  private changed(): void {
    for (const l of this.listeners) l();
  }
}
