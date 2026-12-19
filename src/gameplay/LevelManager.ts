import type { TrackLayout } from '../environment/TrackLayout';

/**
 * Run bookkeeping for one level: timer, checkpoints, finish, crash count.
 * Records (stars, bests) are kept by Progress. No rendering or physics here.
 */
export class LevelManager {
  time = 0;
  crashes = 0;
  totalAir = 0;
  lastCheckpoint: number | null = null;
  finished = false;
  constructor(readonly layout: TrackLayout, readonly index: number) {}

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
}
