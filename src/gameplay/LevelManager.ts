import type { TrackLayout } from '../environment/TrackLayout';

/**
 * Run bookkeeping for one level: timer, checkpoints, finish, crash count, best time.
 * No rendering or physics here.
 */
export class LevelManager {
  time = 0;
  crashes = 0;
  totalAir = 0;
  lastCheckpoint: number | null = null;
  finished = false;
  private readonly storageKey: string;
  private readonly scoreKey: string;

  constructor(readonly layout: TrackLayout, readonly index: number) {
    this.storageKey = `srx.best.${layout.name}`;
    this.scoreKey = `srx.bestScore.${layout.name}`;
  }

  get length() {
    return this.layout.finishX - this.layout.startX;
  }

  remaining(x: number) {
    return Math.max(0, this.layout.finishX - x);
  }

  progress(x: number) {
    return (x - this.layout.startX) / this.length;
  }

  reset() {
    this.time = 0;
    this.crashes = 0;
    this.totalAir = 0;
    this.lastCheckpoint = null;
    this.finished = false;
  }

  /** Returns 'checkpoint' | 'finish' when the rider crosses one this step. */
  track(x: number): 'checkpoint' | 'finish' | null {
    if (this.finished) return null;
    if (x >= this.layout.finishX) {
      this.finished = true;
      return 'finish';
    }
    for (const cp of this.layout.checkpoints) {
      if (x >= cp && (this.lastCheckpoint === null || cp > this.lastCheckpoint)) {
        this.lastCheckpoint = cp;
        return 'checkpoint';
      }
    }
    return null;
  }

  /** Saves and returns the best time (the main record), and whether this run beat it. */
  commitBest(): { best: number; isNew: boolean } {
    let best = this.time;
    let isNew = true;
    try {
      const prev = Number(localStorage.getItem(this.storageKey));
      if (prev > 0) {
        isNew = this.time < prev;
        best = Math.min(prev, this.time);
      }
      localStorage.setItem(this.storageKey, String(best));
    } catch {
      /* storage unavailable (private mode / sandbox) */
    }
    return { best, isNew };
  }

  /** Saves and returns the best stunt score (kept alongside the best time). */
  commitBestScore(score: number): { best: number; isNew: boolean } {
    let best = score;
    let isNew = score > 0;
    try {
      const prev = Number(localStorage.getItem(this.scoreKey)) || 0;
      isNew = score > prev;
      best = Math.max(prev, score);
      localStorage.setItem(this.scoreKey, String(best));
    } catch {
      /* storage unavailable */
    }
    return { best, isNew };
  }
}
