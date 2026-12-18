import { PHYSICS } from '../config/gameConfig';

/**
 * Fixed-timestep simulation with a variable render rate.
 * `fixed` runs at exactly PHYSICS.timestep; `render` gets the interpolation alpha
 * between the last two physics states so motion is smooth on any refresh rate.
 */
export class GameLoop {
  private acc = 0;
  private last = 0;
  private raf = 0;
  private running = false;
  /** Slow motion: < 1 slows the simulation down. Physics still runs in fixed steps, so runs stay deterministic. */
  timeScale = 1;

  constructor(
    private readonly fixed: () => void,
    private readonly render: (alpha: number, frameDt: number, realDt: number) => void,
  ) {}

  start() {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    const tick = (now: number) => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(tick);
      this.frame(now);
    };
    this.raf = requestAnimationFrame(tick);
  }

  /** Advance one rendered frame (also used by tests to drive the loop manually). */
  frame(now: number) {
    const realDt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    const frameDt = realDt * this.timeScale;
    this.acc += frameDt;
    let steps = 0;
    while (this.acc >= PHYSICS.timestep && steps < PHYSICS.maxStepsPerFrame) {
      this.fixed();
      this.acc -= PHYSICS.timestep;
      steps++;
    }
    if (steps === PHYSICS.maxStepsPerFrame) this.acc = 0;
    this.render(this.acc / PHYSICS.timestep, frameDt, realDt);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }
}
