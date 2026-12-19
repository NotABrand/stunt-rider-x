import { FLOW, NITRO } from '../config/gameConfig';

/** In-game heads-up display (DOM overlay). Pure view: Game pushes values in. */
export class GameHUD {
  readonly el: HTMLElement;
  private readonly speedVal: HTMLElement;
  private readonly speedArc: SVGPathElement;
  private readonly distVal: HTMLElement;
  private readonly progress: HTMLElement;
  private readonly timeVal: HTMLElement;
  private readonly levelVal: HTMLElement;
  private readonly toast: HTMLElement;
  readonly pauseBtn: HTMLButtonElement;
  readonly muteBtn: HTMLButtonElement;
  private readonly flowEl: HTMLElement;
  private readonly flowFill: HTMLElement;
  private readonly multEl: HTMLElement;
  private readonly scoreEl: HTMLElement;
  private readonly tricksEl: HTMLElement;
  private readonly liveEl: HTMLElement;
  private readonly comboEl: HTMLElement;
  private readonly comboN: HTMLElement;
  private readonly comboPts: HTMLElement;
  private readonly comboFill: HTMLElement;
  private lastCombo = '';
  private toastTimer = 0;
  private lastSpeed = -1;
  private lastFlow = '';
  private lastLive = '';
  private readonly tTime: HTMLElement;
  private readonly tScore: HTMLElement;
  private targetTime = Infinity;
  private targetScore = Infinity;
  private lastTargets = '';
  private readonly splitEl: HTMLElement;
  private splitTimer = 0;
  private readonly ghostTag: HTMLElement;
  private lastTag = '';

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'hud hidden';
    this.el.innerHTML = `
      <div class="hud-top-left">
        <div class="hud-chip"><span class="hud-label">LEVEL</span><span class="hud-level">1</span></div>
        <div class="hud-chip"><span class="hud-label">TIME</span><span class="hud-time mono">0:00.0</span><span class="hud-target t-time mono" title="Time star"></span><span class="hud-split mono" aria-live="polite"></span></div>
      </div>
      <div class="hud-top-right">
        <div class="hud-dist"><span class="hud-label">TO FINISH</span><span class="hud-dist-val mono">0 m</span></div>
        <div class="hud-progress"><div class="hud-progress-fill"></div></div>
      </div>
      <button class="hud-pause" aria-label="Pause"><span></span><span></span></button>
      <button class="hud-mute" aria-label="Mute sound" aria-pressed="false">${SPEAKER}</button>
      <div class="hud-flow">
        <div class="flow-row"><span class="hud-label">FLOW</span><span class="flow-mult mono">×1</span><span class="flow-score mono">0</span><span class="hud-target t-score mono" title="Score star"></span></div>
        <div class="flow-bar"><div class="flow-fill"></div><div class="flow-min"></div></div>
        <div class="flow-hint"><kbd>Shift</kbd> nitro</div>
      </div>
      <div class="hud-tricks"></div>
      <div class="hud-live"></div>
      <div class="hud-combo" aria-live="polite"><span class="combo-n mono"></span><span class="combo-pts mono"></span><div class="combo-bar"><div class="combo-fill"></div></div></div>
      <div class="hud-speedo">
        <svg viewBox="0 0 120 120" aria-hidden="true">
          <path class="speedo-track" d="M 21.7 98.3 A 54 54 0 1 1 98.3 98.3" />
          <path class="speedo-fill" d="M 21.7 98.3 A 54 54 0 1 1 98.3 98.3" />
        </svg>
        <div class="speedo-readout"><span class="speedo-val mono">0</span><span class="hud-label">KM/H</span></div>
      </div>
      <div class="hud-toast"></div>
      <div class="ghost-tag" aria-hidden="true"></div>`;
    parent.appendChild(this.el);
    const q = <T extends Element>(s: string) => this.el.querySelector(s) as T;
    this.speedVal = q('.speedo-val');
    this.speedArc = q('.speedo-fill');
    this.distVal = q('.hud-dist-val');
    this.progress = q('.hud-progress-fill');
    this.timeVal = q('.hud-time');
    this.levelVal = q('.hud-level');
    this.toast = q('.hud-toast');
    this.pauseBtn = q('.hud-pause');
    this.muteBtn = q('.hud-mute');
    this.flowEl = q('.hud-flow');
    this.flowFill = q('.flow-fill');
    this.multEl = q('.flow-mult');
    this.scoreEl = q('.flow-score');
    this.tricksEl = q('.hud-tricks');
    this.liveEl = q('.hud-live');
    this.comboEl = q('.hud-combo');
    this.comboN = q('.combo-n');
    this.comboPts = q('.combo-pts');
    this.comboFill = q('.combo-fill');
    this.tTime = q('.t-time');
    this.tScore = q('.t-score');
    this.splitEl = q('.hud-split');
    this.ghostTag = q('.ghost-tag');
    (q('.flow-min') as HTMLElement).style.left = `${(NITRO.minToStart / FLOW.max) * 100}%`;
    const len = this.speedArc.getTotalLength?.() || 255;
    this.speedArc.style.strokeDasharray = `${len}`;
    this.speedArc.style.strokeDashoffset = `${len}`;
    this.speedArc.dataset.len = String(len);
  }

  show(v: boolean) {
    this.el.classList.toggle('hidden', !v);
  }

  setLevel(name: string, index: number) {
    this.levelVal.textContent = `${index} · ${name.toUpperCase()}`;
  }

  /** The level's star targets, shown under the timer and beside the score. */
  setTargets(time: number, score: number) {
    this.targetTime = time;
    this.targetScore = score;
    this.tTime.textContent = `★ ${formatTime(time)}`;
    this.tScore.textContent = `★ ${score.toLocaleString('en-US')}`;
    this.lastTargets = '';
  }

  /** Grey the time target once it's missed, light the score target once it's reached. */
  updateTargets(time: number, score: number) {
    const missed = time > this.targetTime;
    const reached = score >= this.targetScore;
    const key = `${missed}|${reached}`;
    if (key === this.lastTargets) return;
    this.lastTargets = key;
    this.tTime.classList.toggle('missed', missed);
    this.tScore.classList.toggle('done', reached);
  }

  update(speedKmh: number, remaining: number, progress: number, time: number, dt: number) {
    const s = Math.round(Math.abs(speedKmh));
    if (s !== this.lastSpeed) {
      this.lastSpeed = s;
      this.speedVal.textContent = String(s);
      const len = Number(this.speedArc.dataset.len);
      this.speedArc.style.strokeDashoffset = String(len * (1 - Math.min(1, s / 120)));
    }
    this.distVal.textContent = `${Math.max(0, Math.ceil(remaining))} m`;
    this.progress.style.transform = `scaleX(${Math.min(1, Math.max(0, progress))})`;
    this.timeVal.textContent = formatTime(time);
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toast.classList.remove('show');
    }
    if (this.splitTimer > 0) {
      this.splitTimer -= dt;
      if (this.splitTimer <= 0) this.splitEl.classList.remove('show');
    }
  }

  /** Checkpoint / finish split against the ghost: negative = you're ahead. */
  split(delta: number, who: string, seconds: number) {
    const ahead = delta <= 0;
    const tie = Math.abs(delta) < 0.005;
    this.splitEl.textContent = tie ? `±0.00 vs ${who}` : `${ahead ? '−' : '+'}${Math.abs(delta).toFixed(2)} vs ${who}`;
    this.splitEl.classList.toggle('ahead', ahead);
    this.splitEl.classList.toggle('behind', !ahead);
    this.splitEl.classList.remove('show');
    void this.splitEl.offsetWidth;
    this.splitEl.classList.add('show');
    this.splitTimer = seconds;
  }

  clearSplit() {
    this.splitTimer = 0;
    this.splitEl.classList.remove('show');
  }

  /** Name tag over the ghost, at screen position (px). Pass null to hide. */
  ghostLabel(text: string | null, x = 0, y = 0, alpha = 1) {
    if (text === null || alpha <= 0.02) {
      if (this.lastTag !== '') this.ghostTag.style.opacity = '0';
      this.lastTag = '';
      return;
    }
    if (text !== this.lastTag) this.ghostTag.textContent = text;
    this.lastTag = text;
    this.ghostTag.style.opacity = String(Math.min(1, alpha));
    this.ghostTag.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) translate(-50%, -100%)`;
  }

  /** Flow bar, multiplier, score and the live ground-trick counter. */
  updateFlow(fraction: number, multiplier: number, score: number, ready: boolean, boosting: boolean, live: string) {
    const key = `${(fraction * 200) | 0}|${multiplier}|${score}|${ready}|${boosting}`;
    if (key !== this.lastFlow) {
      this.lastFlow = key;
      this.flowFill.style.transform = `scaleX(${Math.min(1, Math.max(0, fraction))})`;
      this.multEl.textContent = `×${multiplier}`;
      this.multEl.dataset.m = String(multiplier);
      this.scoreEl.textContent = score.toLocaleString('en-US');
      this.flowEl.classList.toggle('ready', ready);
      this.flowEl.classList.toggle('boosting', boosting);
    }
    if (live !== this.lastLive) {
      this.lastLive = live;
      this.liveEl.textContent = live;
      this.liveEl.classList.toggle('show', live !== '');
    }
  }

  /** Live combo: links (0 hides it), chain points incl. the bonus so far, window left 0..1. */
  updateCombo(links: number, points: number, windowLeft: number) {
    const key = `${links}|${points}`;
    if (key !== this.lastCombo) {
      this.lastCombo = key;
      this.comboEl.classList.toggle('show', links > 0);
      if (links > 0) {
        this.comboN.textContent = `COMBO ×${links}`;
        this.comboPts.textContent = points.toLocaleString('en-US');
      }
    }
    if (links > 0) this.comboFill.style.transform = `scaleX(${Math.max(0, Math.min(1, windowLeft))})`;
  }

  /** Stacked trick pop-up: "BACKFLIP + BIG AIR" / "PERFECT  +750  ×2". */
  trick(title: string, detail: string, tone: 'perfect' | 'good' | 'sketchy' | 'ground' | 'lost' | 'combo') {
    const el = document.createElement('div');
    el.className = `trick trick-${tone}`;
    const t = document.createElement('div');
    t.className = 'trick-title';
    t.textContent = title;
    const d = document.createElement('div');
    d.className = 'trick-detail';
    d.textContent = detail;
    el.append(t, d);
    this.tricksEl.prepend(el);
    while (this.tricksEl.children.length > 3) this.tricksEl.lastElementChild!.remove();
    el.addEventListener('animationend', () => el.remove());
  }

  clearTricks() {
    this.tricksEl.replaceChildren();
  }

  setMuted(muted: boolean) {
    this.muteBtn.setAttribute('aria-pressed', String(muted));
    this.muteBtn.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
    this.muteBtn.innerHTML = muted ? SPEAKER_OFF : SPEAKER;
  }

  flash(text: string, seconds = 1.6) {
    this.toast.textContent = text;
    this.toast.classList.remove('show');
    void this.toast.offsetWidth; // restart CSS animation
    this.toast.classList.add('show');
    this.toastTimer = seconds;
  }
}

const SPEAKER = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;
const SPEAKER_OFF = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M16 9l6 6M22 9l-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;

export function formatTime(t: number) {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}
