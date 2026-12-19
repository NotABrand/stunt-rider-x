import { RENDER } from '../config/gameConfig';

/**
 * Automatic render resolution. Watches frame intervals in windows of frames: when too many frames
 * miss the display's refresh, the render scale steps down; after a run of clean windows it creeps
 * back up, but never straight back to a scale that just proved too slow (that ceiling relaxes
 * slowly, since the expensive moment may have passed). The display refresh is learnt from the
 * fastest frames seen, so it works on 60, 90, 120 and 144 Hz screens.
 * Pure logic: feed it frame intervals, apply the scale it returns.
 */
export class AdaptiveResolution {
  /** Current render scale (fraction of the base pixel ratio), RENDER.adaptive.minScale … 1. */
  scale = 1;
  /** Estimated refresh interval (ms). */
  refresh = 1000 / 60;
  private readonly frames: number[] = [];
  private refreshSeen = Infinity;
  private goodWindows = 0;
  private ceiling = 1;
  private sinceDrop = 0;
  private lateWindows = 0;
  private grace = RENDER.adaptive.graceFrames;

  /** Forget the current window (pauses, menus, level loads: those intervals say nothing). */
  resetWindow() {
    this.frames.length = 0;
    this.grace = RENDER.adaptive.graceFrames;
  }

  /**
   * Add one frame interval (ms). Returns the new scale when it changes, else null.
   */
  sample(ms: number): number | null {
    const a = RENDER.adaptive;
    if (!(ms > 0) || ms > 250) return null; // a hitch or a tab switch, not a frame
    if (this.grace > 0) {
      this.grace--;
      return null;
    }
    this.frames.push(ms);
    if (this.frames.length < a.windowFrames) return null;

    const sorted = [...this.frames].sort((x, y) => x - y);
    this.frames.length = 0;
    // Refresh: the fastest typical (median) frame interval seen so far; timestamps jitter, so not the minimum.
    const fast = sorted[sorted.length >> 1];
    this.refreshSeen = Math.min(this.refreshSeen, Math.max(4, Math.min(40, fast)));
    this.refresh = this.refreshSeen;
    const late = sorted.filter((x) => x > this.refresh * a.lateFactor).length / sorted.length;

    const windowSeconds = (sorted.reduce((s, x) => s + x, 0) || 1) / 1000;
    this.sinceDrop += windowSeconds;
    if (this.sinceDrop > a.ceilingRelaxSeconds && this.ceiling < 1) {
      this.ceiling = Math.min(1, round2(this.ceiling + a.stepUp));
      this.sinceDrop = 0;
    }

    this.lateWindows = late > a.maxLate ? this.lateWindows + 1 : 0;
    if ((late > a.veryLate || this.lateWindows >= 2) && this.scale > a.minScale) {
      this.lateWindows = 0;
      this.ceiling = Math.max(a.minScale, round2(this.scale - a.stepUp));
      this.scale = Math.max(a.minScale, round2(this.scale - a.stepDown));
      this.goodWindows = 0;
      this.sinceDrop = 0;
      return this.scale;
    }
    if (late <= a.goodLate) {
      this.goodWindows++;
      if (this.goodWindows >= a.goodWindowsToRise && this.scale < this.ceiling) {
        this.goodWindows = 0;
        this.scale = Math.min(this.ceiling, round2(this.scale + a.stepUp));
        return this.scale;
      }
    } else this.goodWindows = 0;
    return null;
  }
}

const round2 = (x: number) => Math.round(x * 100) / 100;
