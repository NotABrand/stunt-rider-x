import { formatTime } from './GameHUD';

/**
 * Full-screen overlays: title, pause, crash and level-complete.
 * Every button here is wired to a real action via the callbacks.
 */
export interface ScreenCallbacks {
  onStart(): void;
  onResume(): void;
  onRestart(): void;
  onCheckpoint(): void;
}

export interface FinishStats {
  time: number;
  bestTime: number;
  newBestTime: boolean;
  score: number;
  bestScore: number;
  newBestScore: boolean;
  tricks: number;
  perfect: number;
  crashes: number;
}

type ScreenId = 'title' | 'pause' | 'crash' | 'finish' | 'loading' | 'error' | null;

export class Screens {
  private readonly root: HTMLElement;
  private readonly screens = new Map<Exclude<ScreenId, null>, HTMLElement>();
  current: ScreenId = null;

  constructor(parent: HTMLElement, cb: ScreenCallbacks) {
    this.root = document.createElement('div');
    this.root.className = 'screens';
    parent.appendChild(this.root);

    const isTouch = window.matchMedia('(pointer: coarse)').matches;
    const controls = isTouch
      ? `<div class="controls-grid">
          <span>Left thumb</span><b>Lean back · lean forward (slide to switch)</b>
          <span>Right thumb</span><b>Brake · gas</b>
          <span>JUMP (left)</span><b>Bunny hop, or swipe up on the right</b>
          <span>AUTO GAS</span><b>Throttle stays open, right thumb only brakes</b>
          <span>NITRO (right)</span><b>Hold to spend Flow on a speed boost</b>
        </div>`
      : `<div class="controls-grid">
          <span><kbd>W</kbd><kbd>↑</kbd></span><b>Accelerate</b>
          <span><kbd>S</kbd><kbd>↓</kbd></span><b>Brake</b>
          <span><kbd>A</kbd><kbd>←</kbd></span><b>Lean back</b>
          <span><kbd>D</kbd><kbd>→</kbd></span><b>Lean forward</b>
          <span><kbd>Space</kbd></span><b>Jump</b>
          <span><kbd>Shift</kbd></span><b>Nitro (spends Flow)</b>
          <span><kbd>R</kbd></span><b>Restart</b>
          <span><kbd>Esc</kbd></span><b>Pause</b>
          <span><kbd>M</kbd></span><b>Mute</b>
        </div>`;

    this.add('loading', `<div class="panel center"><div class="logo small">STUNT RIDER <em>X</em></div><div class="loader"><div></div></div><p class="muted loading-text">Loading…</p></div>`);
    this.add('error', `<div class="panel center"><div class="logo small">STUNT RIDER <em>X</em></div><p class="error-text"></p></div>`);
    this.add(
      'title',
      `<div class="panel title-panel">
        <div class="logo">STUNT RIDER <em>X</em></div>
        <div class="tagline">Desert Canyon · Level 1</div>
        ${controls}
        <p class="muted tip"><b>Every trick is fuel.</b> Flips, wheelies and clean landings fill <b class="flow-word">FLOW</b> — burn it on <b class="nitro-word">NITRO</b>.<br>Land matching the slope for a PERFECT. A crash wipes your Flow.</p>
        <button class="btn primary" data-act="start">RIDE <span class="key-hint">${isTouch ? '' : 'Enter'}</span></button>
      </div>`,
    );
    this.add(
      'pause',
      `<div class="panel center">
        <h2>PAUSED</h2>
        <button class="btn primary" data-act="resume">RESUME</button>
        <button class="btn" data-act="restart">RESTART LEVEL</button>
      </div>`,
    );
    this.add(
      'crash',
      `<div class="panel center crash">
        <h2 class="crash-title">CRASHED!</h2>
        <p class="crash-reason muted"></p>
        <button class="btn primary" data-act="checkpoint">CONTINUE FROM CHECKPOINT <span class="key-hint">Enter</span></button>
        <button class="btn" data-act="restart">RESTART LEVEL <span class="key-hint">R</span></button>
      </div>`,
    );
    this.add(
      'finish',
      `<div class="panel center finish">
        <div class="finish-kicker">LEVEL COMPLETE</div>
        <h2>CANYON RUN</h2>
        <div class="finish-new"></div>
        <div class="stats">
          <div><span class="hud-label">TIME</span><b class="stat-time mono"></b></div>
          <div><span class="hud-label">BEST</span><b class="stat-best mono"></b></div>
          <div><span class="hud-label">SCORE</span><b class="stat-score mono"></b></div>
          <div><span class="hud-label">BEST SCORE</span><b class="stat-best-score mono"></b></div>
          <div><span class="hud-label">TRICKS</span><b class="stat-tricks mono"></b></div>
          <div><span class="hud-label">CRASHES</span><b class="stat-crashes mono"></b></div>
        </div>
        <button class="btn primary" data-act="restart">RIDE AGAIN <span class="key-hint">R</span></button>
      </div>`,
    );

    this.root.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('[data-act]') as HTMLElement | null;
      if (!btn) return;
      const act = btn.dataset.act;
      if (act === 'start') cb.onStart();
      else if (act === 'resume') cb.onResume();
      else if (act === 'restart') cb.onRestart();
      else if (act === 'checkpoint') cb.onCheckpoint();
    });
  }

  private add(id: Exclude<ScreenId, null>, html: string) {
    const el = document.createElement('div');
    el.className = `screen screen-${id}`;
    el.innerHTML = html;
    this.root.appendChild(el);
    this.screens.set(id, el);
  }

  show(id: ScreenId) {
    this.current = id;
    for (const [k, el] of this.screens) el.classList.toggle('visible', k === id);
  }

  setCrash(reason: string, hasCheckpoint: boolean) {
    const el = this.screens.get('crash')!;
    (el.querySelector('.crash-reason') as HTMLElement).textContent = reason;
    (el.querySelector('[data-act="checkpoint"]') as HTMLElement).style.display = hasCheckpoint ? '' : 'none';
  }

  setFinish(r: FinishStats) {
    const el = this.screens.get('finish')!;
    const set = (sel: string, v: string) => ((el.querySelector(sel) as HTMLElement).textContent = v);
    set('.stat-time', formatTime(r.time));
    set('.stat-best', formatTime(r.bestTime));
    set('.stat-score', r.score.toLocaleString('en-US'));
    set('.stat-best-score', r.bestScore.toLocaleString('en-US'));
    set('.stat-tricks', r.perfect ? `${r.tricks} (${r.perfect} perfect)` : String(r.tricks));
    set('.stat-crashes', String(r.crashes));
    const news = [r.newBestTime ? 'NEW BEST TIME' : '', r.newBestScore ? 'NEW BEST SCORE' : ''].filter(Boolean);
    set('.finish-new', news.join(' · '));
  }

  setLoading(levelName: string) {
    (this.screens.get('loading')!.querySelector('.loading-text') as HTMLElement).textContent = `Loading ${levelName}…`;
  }

  setError(msg: string) {
    (this.screens.get('error')!.querySelector('.error-text') as HTMLElement).textContent = msg;
    this.show('error');
  }
}
