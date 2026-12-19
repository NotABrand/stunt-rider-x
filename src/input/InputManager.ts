/**
 * Device-agnostic input. Keyboard bindings live in one table (ready for remapping later);
 * on-screen touch buttons feed the same action states.
 */
export type Action = 'accelerate' | 'brake' | 'leanBack' | 'leanForward' | 'jump' | 'nitro' | 'restart' | 'pause' | 'confirm' | 'mute';

export const DEFAULT_BINDINGS: Record<Action, string[]> = {
  accelerate: ['KeyW', 'ArrowUp'],
  brake: ['KeyS', 'ArrowDown'],
  leanBack: ['KeyA', 'ArrowLeft'],
  leanForward: ['KeyD', 'ArrowRight'],
  jump: ['Space'],
  nitro: ['ShiftLeft', 'ShiftRight', 'KeyN'],
  restart: ['KeyR'],
  pause: ['Escape', 'KeyP'],
  confirm: ['Enter', 'NumpadEnter'],
  mute: ['KeyM'],
};

export class InputManager {
  private readonly held = new Set<Action>();
  private readonly pressed = new Set<Action>();
  /** Touch/pointer holds per action (several fingers can hold the same action). */
  private readonly touchCount = new Map<Action, number>();
  /** When on, the bike accelerates by itself unless braking (popular mobile scheme). */
  autoAccelerate = false;
  private codeToAction = new Map<string, Action>();
  private readonly cleanup: Array<() => void> = [];

  constructor(bindings: Record<Action, string[]> = DEFAULT_BINDINGS) {
    this.setBindings(bindings);
    const down = (e: KeyboardEvent) => {
      const a = this.codeToAction.get(e.code);
      if (!a) return;
      // Typing in a text field (ghost name / code): leave keys to the field, except Esc.
      if (isEditable(e.target) && e.code !== 'Escape') return;
      e.preventDefault();
      if (!e.repeat) this.pressed.add(a);
      this.held.add(a);
    };
    const up = (e: KeyboardEvent) => {
      const a = this.codeToAction.get(e.code);
      if (a) this.held.delete(a);
    };
    const blur = () => {
      this.held.clear();
      this.touchCount.clear();
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    this.cleanup.push(
      () => window.removeEventListener('keydown', down),
      () => window.removeEventListener('keyup', up),
      () => window.removeEventListener('blur', blur),
    );
  }

  setBindings(bindings: Record<Action, string[]>) {
    this.codeToAction.clear();
    for (const [action, codes] of Object.entries(bindings) as Array<[Action, string[]]>) for (const c of codes) this.codeToAction.set(c, action);
  }

  /** Start holding an action from a touch / on-screen control. */
  pressVirtual(a: Action) {
    const n = this.touchCount.get(a) ?? 0;
    this.touchCount.set(a, n + 1);
    if (n === 0) this.pressed.add(a);
  }

  /** Release one hold of an action started with pressVirtual. */
  releaseVirtual(a: Action) {
    const n = (this.touchCount.get(a) ?? 0) - 1;
    if (n <= 0) this.touchCount.delete(a);
    else this.touchCount.set(a, n);
  }

  /** Wire an on-screen button to an action (pointer events: works for touch and mouse). */
  bindButton(el: HTMLElement, action: Action) {
    let down = false;
    const on = (e: PointerEvent) => {
      e.preventDefault();
      if (down) return;
      down = true;
      this.pressVirtual(action);
      el.classList.add('active');
    };
    const off = () => {
      if (!down) return;
      down = false;
      this.releaseVirtual(action);
      el.classList.remove('active');
    };
    el.addEventListener('pointerdown', on);
    el.addEventListener('pointerup', off);
    el.addEventListener('pointercancel', off);
    el.addEventListener('pointerleave', off);
    this.cleanup.push(() => {
      el.removeEventListener('pointerdown', on);
      el.removeEventListener('pointerup', off);
      el.removeEventListener('pointercancel', off);
      el.removeEventListener('pointerleave', off);
    });
  }

  isHeld(a: Action): boolean {
    if (a === 'accelerate' && this.autoAccelerate && !this.isHeld('brake')) return true;
    return this.held.has(a) || (this.touchCount.get(a) ?? 0) > 0;
  }

  /** Drop all touch holds (e.g. when the touch UI hides). */
  releaseAllVirtual() {
    this.touchCount.clear();
  }

  /** True once per key press (consumed). */
  consume(a: Action) {
    const p = this.pressed.has(a);
    this.pressed.delete(a);
    return p;
  }

  /** Forget queued presses (e.g. when changing screens). */
  flush() {
    this.pressed.clear();
  }

  dispose() {
    this.cleanup.forEach((f) => f());
  }
}

function isEditable(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable === true);
}
