import { PROGRESSION } from '../config/gameConfig';
import { LEVELS, type LevelId } from './Levels';

/**
 * Campaign progress: stars, best time and best score per level, saved under one versioned key.
 * Stars are kept once earned (the best of each star across runs). Pure logic + an injectable store,
 * so the sim tests can run it without a browser.
 */
export interface LevelRecord {
  /** Star 1: finished. Star 2: beat the target time. Star 3: reached the target score. */
  stars: [boolean, boolean, boolean];
  bestTime: number | null;
  bestScore: number | null;
}

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface RunOutcome {
  /** Stars this run earned. */
  stars: [boolean, boolean, boolean];
  /** Stars newly earned (not held before). */
  newStars: [boolean, boolean, boolean];
  newBestTime: boolean;
  newBestScore: boolean;
  record: LevelRecord;
  /** Levels this run unlocked. */
  unlocked: LevelId[];
}

const emptyRecord = (): LevelRecord => ({ stars: [false, false, false], bestTime: null, bestScore: null });
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

export function targetsFor(id: LevelId) {
  return PROGRESSION.levels[id];
}

/** Which stars a finished run earns. */
export function starsFor(id: LevelId, time: number, score: number): [boolean, boolean, boolean] {
  const t = targetsFor(id);
  return [true, time <= t.targetTime, score >= t.targetScore];
}

export class Progress {
  private records = new Map<LevelId, LevelRecord>();

  constructor(private readonly store: KeyValueStore | null = Progress.defaultStore()) {
    this.load();
  }

  static defaultStore(): KeyValueStore | null {
    try {
      return typeof localStorage !== 'undefined' ? localStorage : null;
    } catch {
      return null; // storage blocked (privacy mode): progress lasts for this session only
    }
  }

  record(id: LevelId): LevelRecord {
    return this.records.get(id) ?? emptyRecord();
  }

  starCount(id: LevelId): number {
    return this.record(id).stars.filter(Boolean).length;
  }

  get totalStars(): number {
    return LEVELS.reduce((n, l) => n + this.starCount(l.id), 0);
  }

  starsNeeded(id: LevelId): number {
    return targetsFor(id).starsToUnlock;
  }

  isUnlocked(id: LevelId): boolean {
    return this.totalStars >= this.starsNeeded(id);
  }

  /** The level after this one, if there is one. */
  next(id: LevelId): LevelId | null {
    const i = LEVELS.findIndex((l) => l.id === id);
    return LEVELS[i + 1]?.id ?? null;
  }

  /** Record a finished run; returns what changed. */
  finish(id: LevelId, time: number, score: number): RunOutcome {
    const before = LEVELS.filter((l) => this.isUnlocked(l.id)).map((l) => l.id);
    const old = this.record(id);
    const stars = starsFor(id, time, score);
    const newStars = stars.map((s, i) => s && !old.stars[i]) as [boolean, boolean, boolean];
    const newBestTime = old.bestTime === null || time < old.bestTime;
    const newBestScore = old.bestScore === null || score > old.bestScore;
    const record: LevelRecord = {
      stars: old.stars.map((s, i) => s || stars[i]) as [boolean, boolean, boolean],
      bestTime: newBestTime ? time : old.bestTime,
      bestScore: newBestScore ? score : old.bestScore,
    };
    this.records.set(id, record);
    this.save();
    const unlocked = LEVELS.filter((l) => this.isUnlocked(l.id) && !before.includes(l.id)).map((l) => l.id);
    return { stars, newStars, newBestTime, newBestScore, record, unlocked };
  }

  /** Wipe everything (used by tests and a future "reset progress" option). */
  reset() {
    this.records.clear();
    this.store?.removeItem(PROGRESSION.storageKey);
  }

  private save() {
    if (!this.store) return;
    const levels: Record<string, LevelRecord> = {};
    for (const [id, r] of this.records) levels[id] = r;
    try {
      this.store.setItem(PROGRESSION.storageKey, JSON.stringify({ v: 1, levels }));
    } catch {
      /* quota / blocked: keep the in-memory copy */
    }
  }

  private load() {
    if (!this.store) return;
    let raw: string | null = null;
    try {
      raw = this.store.getItem(PROGRESSION.storageKey);
    } catch {
      return;
    }
    if (raw) {
      try {
        const data = JSON.parse(raw);
        const levels = data && typeof data === 'object' ? data.levels : null;
        if (levels && typeof levels === 'object') {
          for (const l of LEVELS) {
            const r = levels[l.id];
            if (!r || typeof r !== 'object') continue;
            const s = Array.isArray(r.stars) ? r.stars : [];
            this.records.set(l.id, { stars: [s[0] === true, s[1] === true, s[2] === true], bestTime: num(r.bestTime), bestScore: num(r.bestScore) });
          }
        }
      } catch {
        // Corrupt save: start fresh rather than crash.
      }
    }
    this.migrateLegacy();
  }

  /** Phase 1/2 saved Canyon Run's best time/score under per-level keys: fold them in once. */
  private migrateLegacy() {
    const store = this.store!;
    const timeKey = 'srx.best.Canyon Run';
    const scoreKey = 'srx.bestScore.Canyon Run';
    let t: number | null = null;
    let s: number | null = null;
    try {
      t = num(parseFloat(store.getItem(timeKey) ?? ''));
      s = num(parseFloat(store.getItem(scoreKey) ?? ''));
    } catch {
      return;
    }
    if (t === null && s === null) return;
    const r = this.record('canyon');
    const merged: LevelRecord = {
      stars: [...r.stars],
      bestTime: t !== null && (r.bestTime === null || t < r.bestTime) ? t : r.bestTime,
      bestScore: s !== null && (r.bestScore === null || s > r.bestScore) ? s : r.bestScore,
    };
    // A saved best time means the level was finished; the time/score stars follow from the records.
    if (merged.bestTime !== null) {
      merged.stars[0] = true;
      if (merged.bestTime <= targetsFor('canyon').targetTime) merged.stars[1] = true;
    }
    if (merged.bestScore !== null && merged.bestScore >= targetsFor('canyon').targetScore) merged.stars[2] = true;
    this.records.set('canyon', merged);
    this.save();
    try {
      store.removeItem(timeKey);
      store.removeItem(scoreKey);
    } catch {
      /* ignore */
    }
  }
}
