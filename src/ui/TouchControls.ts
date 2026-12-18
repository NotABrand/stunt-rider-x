import type { Action, InputManager } from '../input/InputManager';

/**
 * Touch controls designed for thumbs, not fingertips:
 *
 *  - Two big zones covering the lower part of each half of the screen. You don't have to hit a
 *    small button: wherever the thumb lands inside a zone, its horizontal position picks the
 *    action (left zone: lean back | lean forward, right zone: brake | gas).
 *  - Slide your thumb to switch actions without lifting it (rocking between lean back/forward is
 *    how flips are controlled).
 *  - Multi-touch: both thumbs work independently.
 *  - Swipe up on the right zone (or tap JUMP) to bunny-hop.
 *  - "Auto gas" keeps the throttle open so the right thumb is only needed to brake.
 *  - NITRO (right, above the gas zone, mirroring JUMP on the left): hold to spend Flow. Its ring
 *    shows how much Flow is in the tank.
 */

const AUTO_GAS_KEY = 'srx.autoGas';
const SWIPE_UP_PX = 46;
const SWIPE_MS = 450;

interface Zone {
  el: HTMLElement;
  /** Actions for the inner half / outer half of the zone, by screen side. */
  left: Action;
  right: Action;
  pads: Record<string, HTMLElement>;
}

interface Finger {
  zone: Zone;
  action: Action;
  startY: number;
  startT: number;
  jumped: boolean;
}

const ICONS = {
  fwd: `<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M33 14a14 14 0 1 0 4 15" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round"/><path d="M27 6l7 8-9 4" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  back: `<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M15 14a14 14 0 1 1-4 15" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round"/><path d="M21 6l-7 8 9 4" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  brake: `<svg viewBox="0 0 48 48" aria-hidden="true"><rect x="12" y="12" width="24" height="24" rx="5" fill="none" stroke="currentColor" stroke-width="4"/></svg>`,
  gas: `<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M14 10l22 14-22 14z" fill="currentColor"/></svg>`,
};

export class TouchControls {
  readonly el: HTMLElement;
  private readonly zones: Zone[];
  private readonly fingers = new Map<number, Finger>();
  private readonly autoBtn: HTMLButtonElement;
  private readonly nitroBtn: HTMLElement;
  private lastNitro = '';
  private visible = false;
  /** Count of swipe-up jumps (handy for debugging / tests). */
  swipeJumps = 0;

  constructor(
    parent: HTMLElement,
    private readonly input: InputManager,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'touch hidden';
    this.el.innerHTML = `
      <div class="tz tz-left">
        <div class="tpad" data-a="leanBack">${ICONS.back}<span>LEAN BACK</span></div>
        <div class="tpad" data-a="leanForward">${ICONS.fwd}<span>LEAN FWD</span></div>
      </div>
      <div class="tz tz-right">
        <div class="tpad" data-a="brake">${ICONS.brake}<span>BRAKE</span></div>
        <div class="tpad gas" data-a="accelerate">${ICONS.gas}<span class="gas-label">GAS</span></div>
      </div>
      <button class="tjump" aria-label="Jump">JUMP</button>
      <button class="tnitro" aria-label="Nitro"><b>NITRO</b></button>
      <button class="tauto" aria-pressed="false">AUTO GAS <b>OFF</b></button>
      <div class="rotate-hint">Turn your phone sideways for the best view</div>`;
    parent.appendChild(this.el);

    const mk = (sel: string, left: Action, right: Action): Zone => {
      const el = this.el.querySelector(sel) as HTMLElement;
      const pads: Record<string, HTMLElement> = {};
      el.querySelectorAll<HTMLElement>('[data-a]').forEach((p) => (pads[p.dataset.a!] = p));
      return { el, left, right, pads };
    };
    this.zones = [mk('.tz-left', 'leanBack', 'leanForward'), mk('.tz-right', 'brake', 'accelerate')];
    for (const z of this.zones) this.bindZone(z);

    input.bindButton(this.el.querySelector('.tjump') as HTMLElement, 'jump');
    this.nitroBtn = this.el.querySelector('.tnitro') as HTMLElement;
    input.bindButton(this.nitroBtn, 'nitro');

    this.autoBtn = this.el.querySelector('.tauto') as HTMLButtonElement;
    let auto = false;
    try {
      auto = localStorage.getItem(AUTO_GAS_KEY) === '1';
    } catch {
      /* storage unavailable */
    }
    this.setAutoGas(auto);
    this.autoBtn.addEventListener('click', () => {
      this.setAutoGas(!this.autoGasPref);
      buzz();
      try {
        localStorage.setItem(AUTO_GAS_KEY, this.autoGasPref ? '1' : '0');
      } catch {
        /* ignore */
      }
    });

    // Stop long-press menus / text selection from stealing touches.
    this.el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** Phones/tablets, or any device the player has actually touched (e.g. touchscreen laptops). */
  static isTouchDevice() {
    return touchSeen || window.matchMedia('(pointer: coarse)').matches;
  }

  private autoGasPref = false;

  private setAutoGas(on: boolean) {
    this.autoGasPref = on;
    // Auto gas only applies while the touch controls are on screen (never for keyboard play).
    this.input.autoAccelerate = on && this.visible;
    this.autoBtn.setAttribute('aria-pressed', String(on));
    this.autoBtn.querySelector('b')!.textContent = on ? 'ON' : 'OFF';
    this.el.classList.toggle('auto-gas', on);
    (this.el.querySelector('.gas-label') as HTMLElement).textContent = on ? 'AUTO' : 'GAS';
  }

  private actionAt(zone: Zone, clientX: number): Action {
    const r = zone.el.getBoundingClientRect();
    return clientX < r.left + r.width / 2 ? zone.left : zone.right;
  }

  private bindZone(zone: Zone) {
    const el = zone.el;
    const down = (e: PointerEvent) => {
      e.preventDefault();
      el.setPointerCapture?.(e.pointerId);
      const action = this.actionAt(zone, e.clientX);
      this.fingers.set(e.pointerId, { zone, action, startY: e.clientY, startT: e.timeStamp, jumped: false });
      this.input.pressVirtual(action);
      this.refresh();
      buzz();
    };
    const move = (e: PointerEvent) => {
      const f = this.fingers.get(e.pointerId);
      if (!f) return;
      e.preventDefault();
      const action = this.actionAt(zone, e.clientX);
      if (action !== f.action) {
        this.input.releaseVirtual(f.action);
        this.input.pressVirtual(action);
        f.action = action;
        this.refresh();
        buzz();
      }
      // Swipe up on the right zone = jump (once per touch).
      if (zone === this.zones[1] && !f.jumped && f.startY - e.clientY > SWIPE_UP_PX && e.timeStamp - f.startT < SWIPE_MS) {
        f.jumped = true;
        this.swipeJumps++;
        this.input.pressVirtual('jump');
        this.input.releaseVirtual('jump');
      }
    };
    const up = (e: PointerEvent) => {
      const f = this.fingers.get(e.pointerId);
      if (!f) return;
      this.input.releaseVirtual(f.action);
      this.fingers.delete(e.pointerId);
      this.refresh();
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('lostpointercapture', up);
  }

  /** Light up the pads currently held. */
  private refresh() {
    const held = new Set<Action>();
    for (const f of this.fingers.values()) held.add(f.action);
    for (const z of this.zones) for (const [a, pad] of Object.entries(z.pads)) pad.classList.toggle('active', held.has(a as Action));
  }

  show(v: boolean) {
    const on = v && TouchControls.isTouchDevice();
    this.visible = on;
    this.input.autoAccelerate = this.autoGasPref && on;
    this.el.classList.toggle('hidden', !on);
    if (!on) {
      for (const f of this.fingers.values()) this.input.releaseVirtual(f.action);
      this.fingers.clear();
      this.refresh();
    }
  }

  /** Show the Flow tank on the NITRO button (fraction 0..1). */
  setNitro(fraction: number, ready: boolean, active: boolean) {
    const key = `${Math.round(fraction * 50)}|${ready}|${active}`;
    if (key === this.lastNitro) return;
    this.lastNitro = key;
    this.nitroBtn.style.setProperty('--flow', `${(fraction * 360).toFixed(0)}deg`);
    this.nitroBtn.classList.toggle('ready', ready);
    this.nitroBtn.classList.toggle('boosting', active);
  }

  get isVisible() {
    return this.visible;
  }
}

let touchSeen = false;
window.addEventListener('touchstart', () => (touchSeen = true), { once: true, passive: true });

function buzz() {
  try {
    navigator.vibrate?.(8);
  } catch {
    /* not supported */
  }
}
