import { formatTime } from './GameHUD';

/**
 * Full-screen overlays: title, level select, level intro, pause, crash and level-complete.
 * Every button here is wired to a real action via the callbacks.
 */
export interface ScreenCallbacks {
  onStart(): void;
  onResume(): void;
  onRestart(): void;
  onCheckpoint(): void;
  onPickLevel(id: string): void;
  onRide(): void;
  onBack(): void;
  onLevelSelect(): void;
  onNext(): void;
  /** Ghosts (Phase 4). */
  onGhostChoice(choice: GhostChoice): void;
  onChallenge(): void;
  onShare(name: string, copyOnly: boolean): void;
  onGhostCode(): void;
  onGhostCodeSubmit(text: string): void;
}

export type GhostChoice = 'friend' | 'best' | 'off';

export interface GhostOption {
  choice: GhostChoice;
  label: string;
}

export interface ChallengeInfo {
  name: string;
  time: number;
  score: number;
}

export type Stars = [boolean, boolean, boolean];

export interface LevelCard {
  id: string;
  index: number;
  name: string;
  blurb: string;
  color: string;
  stars: Stars;
  bestTime: number | null;
  bestScore: number | null;
  unlocked: boolean;
  /** Total stars needed to unlock (shown on locked cards). */
  needed: number;
}

export interface IntroInfo {
  index: number;
  name: string;
  blurb: string;
  targetTime: number;
  targetScore: number;
  stars: Stars;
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
  levelName: string;
  stars: Stars;
  newStars: Stars;
  targetTime: number;
  targetScore: number;
  /** The next level, if any, and whether it's open. */
  next: { name: string; unlocked: boolean; needed: number; have: number } | null;
  /** Names of levels this run unlocked. */
  unlocked: string[];
}

export type ScreenId = 'title' | 'levels' | 'intro' | 'pause' | 'crash' | 'finish' | 'share' | 'ghostcode' | 'loading' | 'error' | null;

const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6L2.5 9.4l6.6-.8z"/></svg>';
const starRow = (s: Stars, cls = '') => `<span class="stars ${cls}">${s.map((on) => `<i class="star${on ? ' on' : ''}">${STAR}</i>`).join('')}</span>`;
const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export class Screens {
  private readonly root: HTMLElement;
  private readonly screens = new Map<Exclude<ScreenId, null>, HTMLElement>();
  current: ScreenId = null;
  private shareName!: HTMLInputElement;
  private shareLink!: HTMLInputElement;
  private ghostInput!: HTMLTextAreaElement;

  constructor(parent: HTMLElement, cb: ScreenCallbacks) {
    this.root = document.createElement('div');
    this.root.className = 'screens';
    parent.appendChild(this.root);

    const isTouch = window.matchMedia('(pointer: coarse)').matches;
    const controls = isTouch
      ? `<div class="controls-grid">
          <span>Left thumb</span><b>Lean back · lean forward (slide to switch)</b>
          <span>Right thumb</span><b>Brake · gas</b>
          <span>JUMP (left)</span><b>Bunny hop · hold in the air for a body trick</b>
          <span>AUTO GAS</span><b>Throttle stays open, right thumb only brakes</b>
          <span>NITRO (right)</span><b>Hold to spend Flow on a speed boost</b>
        </div>`
      : `<div class="controls-grid">
          <span><kbd>W</kbd><kbd>↑</kbd></span><b>Accelerate</b>
          <span><kbd>S</kbd><kbd>↓</kbd></span><b>Brake</b>
          <span><kbd>A</kbd><kbd>←</kbd></span><b>Lean back</b>
          <span><kbd>D</kbd><kbd>→</kbd></span><b>Lean forward</b>
          <span><kbd>Space</kbd></span><b>Jump · hold in the air for a body trick (lean picks it)</b>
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
        <div class="tagline">5 landscapes · 15 stars</div>
        ${controls}
        <p class="muted tip"><b>Every trick is fuel.</b> Tricks and clean landings fill <b class="flow-word">FLOW</b> — burn it on <b class="nitro-word">NITRO</b>.<br>Chain tricks for a <b class="combo-word">COMBO</b> bonus. Land matching the slope, back on the bike.</p>
        <button class="btn primary" data-act="start">PLAY <span class="key-hint">${isTouch ? '' : 'Enter'}</span></button>
        <button class="btn small ghost-btn" data-act="ghostcode">RACE A GHOST CODE</button>
        <p class="title-notice" role="status"></p>
        <p class="credits">Bike: <a href="https://sketchfab.com/3d-models/low-poly-motorcycle-2-9e79295e99654e2a9fa930b5139a7d84" target="_blank" rel="noopener">“Low-Poly Motorcycle #2”</a> by <a href="https://sketchfab.com/Sidramax" target="_blank" rel="noopener">Sidra</a>, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a> (modified) · Trees &amp; rocks: Quaternius, CC0</p>
      </div>`,
    );
    this.add(
      'levels',
      `<div class="panel levels-panel">
        <div class="levels-head"><h2>SELECT LEVEL</h2><span class="levels-total"></span></div>
        <div class="level-grid"></div>
        <button class="btn small" data-act="back">BACK <span class="key-hint">${isTouch ? '' : 'Esc'}</span></button>
      </div>`,
    );
    this.add(
      'intro',
      `<div class="panel center intro">
        <div class="finish-kicker intro-kicker"></div>
        <h2 class="intro-name"></h2>
        <p class="muted intro-blurb"></p>
        <p class="intro-challenge"></p>
        <ul class="goals"></ul>
        <div class="ghost-pick" role="radiogroup" aria-label="Ghost"></div>
        <div class="intro-btns">
          <button class="btn primary" data-act="ride">RIDE <span class="key-hint">${isTouch ? '' : 'Enter'}</span></button>
          <button class="btn small" data-act="back">BACK</button>
        </div>
      </div>`,
    );
    this.add(
      'pause',
      `<div class="panel center">
        <h2>PAUSED</h2>
        <button class="btn primary" data-act="resume">RESUME</button>
        <button class="btn" data-act="restart">RESTART LEVEL</button>
        <button class="btn" data-act="levelselect">LEVEL SELECT</button>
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
        <h2 class="finish-name"></h2>
        <div class="finish-stars"></div>
        <ul class="goals finish-goals"></ul>
        <div class="finish-new"></div>
        <div class="stats">
          <div><span class="hud-label">TIME</span><b class="stat-time mono"></b></div>
          <div><span class="hud-label">BEST</span><b class="stat-best mono"></b></div>
          <div><span class="hud-label">SCORE</span><b class="stat-score mono"></b></div>
          <div><span class="hud-label">BEST SCORE</span><b class="stat-best-score mono"></b></div>
          <div><span class="hud-label">TRICKS</span><b class="stat-tricks mono"></b></div>
          <div><span class="hud-label">CRASHES</span><b class="stat-crashes mono"></b></div>
        </div>
        <p class="finish-ghost"></p>
        <p class="finish-lock muted"></p>
        <div class="btn-row">
          <button class="btn primary" data-act="next">NEXT LEVEL <span class="key-hint">${isTouch ? '' : 'Enter'}</span></button>
          <button class="btn" data-act="restart">RIDE AGAIN <span class="key-hint">${isTouch ? '' : 'R'}</span></button>
          <button class="btn" data-act="levelselect">LEVEL SELECT</button>
          <button class="btn ghost-btn" data-act="challenge">CHALLENGE A FRIEND</button>
        </div>
      </div>`,
    );
    this.add(
      'share',
      `<div class="panel center share">
        <h2>CHALLENGE A FRIEND</h2>
        <p class="muted share-sub"></p>
        <div class="share-fields">
          <label class="field"><span class="hud-label">YOUR NAME</span>
            <input class="share-name" type="text" maxlength="12" autocomplete="nickname" spellcheck="false" enterkeyhint="send" placeholder="RIDER"></label>
          <label class="field"><span class="hud-label">GHOST LINK</span>
            <input class="share-link mono" type="text" readonly></label>
        </div>
        <p class="share-status" role="status"></p>
        <div class="btn-row">
          <button class="btn primary" data-act="share">SHARE LINK</button>
          <button class="btn" data-act="copy">COPY LINK</button>
          <button class="btn small" data-act="back">BACK</button>
        </div>
        <p class="muted share-note"></p>
      </div>`,
    );
    this.add(
      'ghostcode',
      `<div class="panel center ghostcode">
        <h2>RACE A GHOST</h2>
        <p class="muted">Paste a ghost link (or its code) a friend sent you.</p>
        <textarea class="ghost-input mono" rows="3" spellcheck="false" autocomplete="off" placeholder="https://…/#g=…"></textarea>
        <p class="ghostcode-error" role="alert"></p>
        <div class="btn-row">
          <button class="btn primary" data-act="ghostgo">RACE IT</button>
          <button class="btn small" data-act="back">BACK</button>
        </div>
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
      else if (act === 'pick') cb.onPickLevel(btn.dataset.id!);
      else if (act === 'ride') cb.onRide();
      else if (act === 'back') cb.onBack();
      else if (act === 'levelselect') cb.onLevelSelect();
      else if (act === 'next') cb.onNext();
      else if (act === 'ghost') cb.onGhostChoice(btn.dataset.choice as GhostChoice);
      else if (act === 'challenge') cb.onChallenge();
      else if (act === 'share' || act === 'copy') cb.onShare(this.shareName.value, act === 'copy');
      else if (act === 'ghostcode') cb.onGhostCode();
      else if (act === 'ghostgo') cb.onGhostCodeSubmit(this.ghostInput.value);
    });
    this.shareName = this.screens.get('share')!.querySelector('.share-name') as HTMLInputElement;
    this.shareLink = this.screens.get('share')!.querySelector('.share-link') as HTMLInputElement;
    this.ghostInput = this.screens.get('ghostcode')!.querySelector('.ghost-input') as HTMLTextAreaElement;
    this.shareName.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') cb.onShare(this.shareName.value, false);
    });
    this.shareLink.addEventListener('focus', () => this.shareLink.select());
    this.ghostInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        cb.onGhostCodeSubmit(this.ghostInput.value);
      }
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

  setLevels(cards: LevelCard[], totalStars: number, maxStars: number) {
    const el = this.screens.get('levels')!;
    (el.querySelector('.levels-total') as HTMLElement).innerHTML = `${starRow([true, false, false], 'one')} ${totalStars} / ${maxStars}`;
    (el.querySelector('.level-grid') as HTMLElement).innerHTML = cards
      .map((c) => {
        const best = c.bestTime !== null ? `<span>${formatTime(c.bestTime)}</span><span>${(c.bestScore ?? 0).toLocaleString('en-US')} pts</span>` : '<span>Not finished yet</span>';
        const body = c.unlocked
          ? `${starRow(c.stars)}<div class="card-best mono">${best}</div>`
          : `<div class="card-lock">${STAR}<b>${c.needed}</b> needed</div>`;
        return `<button class="level-card${c.unlocked ? '' : ' locked'}" style="--card:${c.color}" ${c.unlocked ? `data-act="pick" data-id="${c.id}"` : 'disabled'} aria-label="Level ${c.index}: ${esc(c.name)}${c.unlocked ? '' : ' (locked)'}">
          <span class="card-num">${c.index}</span>
          <span class="card-name">${esc(c.name)}</span>
          ${body}
        </button>`;
      })
      .join('');
  }

  setIntro(i: IntroInfo) {
    const el = this.screens.get('intro')!;
    (el.querySelector('.intro-kicker') as HTMLElement).textContent = `LEVEL ${i.index}`;
    (el.querySelector('.intro-name') as HTMLElement).textContent = i.name.toUpperCase();
    (el.querySelector('.intro-blurb') as HTMLElement).textContent = i.blurb;
    (el.querySelector('.goals') as HTMLElement).innerHTML = goals(i.stars, i.targetTime, i.targetScore);
  }

  setFinish(r: FinishStats) {
    const el = this.screens.get('finish')!;
    const set = (sel: string, v: string) => ((el.querySelector(sel) as HTMLElement).textContent = v);
    set('.finish-name', r.levelName.toUpperCase());
    (el.querySelector('.finish-stars') as HTMLElement).innerHTML = `<span class="stars big">${r.stars
      .map((on, k) => `<i class="star${on ? ' on' : ''}${r.newStars[k] ? ' new' : ''}" style="--d:${k * 0.18}s">${STAR}</i>`)
      .join('')}</span>`;
    (el.querySelector('.finish-goals') as HTMLElement).innerHTML = goals(r.stars, r.targetTime, r.targetScore);
    const next = el.querySelector('[data-act="next"]') as HTMLElement;
    next.style.display = r.next?.unlocked ? '' : 'none';
    (el.querySelector('[data-act="restart"]') as HTMLElement).classList.toggle('primary', !r.next?.unlocked);
    let lock = '';
    if (r.unlocked.length) lock = `Unlocked: ${r.unlocked.join(', ')}!`;
    else if (r.next && !r.next.unlocked) lock = `${r.next.name} needs ${r.next.needed} stars — you have ${r.next.have}.`;
    else if (!r.next) lock = 'That was the last level. Go back for any stars you missed.';
    set('.finish-lock', lock);
    set('.stat-time', formatTime(r.time));
    set('.stat-best', formatTime(r.bestTime));
    set('.stat-score', r.score.toLocaleString('en-US'));
    set('.stat-best-score', r.bestScore.toLocaleString('en-US'));
    set('.stat-tricks', r.perfect ? `${r.tricks} (${r.perfect} perfect)` : String(r.tricks));
    set('.stat-crashes', String(r.crashes));
    const news = [r.newBestTime ? 'NEW BEST TIME' : '', r.newBestScore ? 'NEW BEST SCORE' : ''].filter(Boolean);
    set('.finish-new', news.join(' · '));
  }

  /** Intro extras: who challenged you (link) and which ghost to race. */
  setIntroGhost(challenge: ChallengeInfo | null, options: GhostOption[], selected: GhostChoice, hint: string) {
    const el = this.screens.get('intro')!;
    const ch = el.querySelector('.intro-challenge') as HTMLElement;
    ch.innerHTML = challenge ? `<b>${esc(challenge.name)}</b> challenges you: <b class="mono">${formatTime(challenge.time)}</b> · ${challenge.score.toLocaleString('en-US')} pts. Beat their ghost!` : '';
    (el.querySelector('.intro-kicker') as HTMLElement).classList.toggle('challenge', !!challenge);
    const pick = el.querySelector('.ghost-pick') as HTMLElement;
    pick.innerHTML =
      `<span class="hud-label">GHOST</span>` +
      options
        .map((o) => `<button class="chip${o.choice === selected ? ' on' : ''}" role="radio" aria-checked="${o.choice === selected}" data-act="ghost" data-choice="${o.choice}">${esc(o.label)}</button>`)
        .join('') +
      (hint ? `<span class="ghost-hint muted">${esc(hint)}</span>` : '');
  }

  /** Finish screen line about the ghost race, and whether the run can be shared. */
  setFinishGhost(text: string, tone: 'ahead' | 'behind' | '', canShare: boolean) {
    const el = this.screens.get('finish')!;
    const line = el.querySelector('.finish-ghost') as HTMLElement;
    line.textContent = text;
    line.className = `finish-ghost ${tone}`;
    (el.querySelector('[data-act="challenge"]') as HTMLElement).style.display = canShare ? '' : 'none';
  }

  setShare(o: { name: string; link: string; sub: string; note: string; canNativeShare: boolean }) {
    const el = this.screens.get('share')!;
    this.shareName.value = o.name;
    this.shareLink.value = o.link;
    (el.querySelector('.share-sub') as HTMLElement).textContent = o.sub;
    (el.querySelector('.share-note') as HTMLElement).textContent = o.note;
    (el.querySelector('[data-act="share"]') as HTMLElement).style.display = o.canNativeShare ? '' : 'none';
    (el.querySelector('[data-act="copy"]') as HTMLElement).classList.toggle('primary', !o.canNativeShare);
    this.setShareStatus('');
  }

  setShareLink(link: string) {
    this.shareLink.value = link;
  }

  setShareStatus(text: string, selectLink = false) {
    (this.screens.get('share')!.querySelector('.share-status') as HTMLElement).textContent = text;
    if (selectLink) {
      this.shareLink.focus();
      this.shareLink.select();
    }
  }

  showGhostCode() {
    this.ghostInput.value = '';
    this.setGhostCodeError('');
    this.show('ghostcode');
    setTimeout(() => this.ghostInput.focus(), 50);
  }

  setGhostCodeError(text: string) {
    (this.screens.get('ghostcode')!.querySelector('.ghostcode-error') as HTMLElement).textContent = text;
  }

  /** One-line message on the title screen (e.g. a ghost link that couldn't be read). */
  setTitleNotice(text: string) {
    (this.screens.get('title')!.querySelector('.title-notice') as HTMLElement).textContent = text;
  }

  setLoading(levelName: string) {
    (this.screens.get('loading')!.querySelector('.loading-text') as HTMLElement).textContent = `Loading ${levelName}…`;
  }

  setError(msg: string) {
    (this.screens.get('error')!.querySelector('.error-text') as HTMLElement).textContent = msg;
    this.show('error');
  }
}

function goals(stars: Stars, targetTime: number, targetScore: number) {
  const row = (on: boolean, text: string) => `<li class="${on ? 'done' : ''}"><i class="star${on ? ' on' : ''}">${STAR}</i>${text}</li>`;
  return [row(stars[0], 'Finish the level'), row(stars[1], `Finish under <b class="mono">${formatTime(targetTime)}</b>`), row(stars[2], `Score <b class="mono">${targetScore.toLocaleString('en-US')}</b>`)].join('');
}
