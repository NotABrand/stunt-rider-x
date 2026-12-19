import { COMBO, FLOW, NITRO, STUNTS } from '../config/gameConfig';
import type { TrickResult } from './StuntTracker';

export interface ScoredTrick {
  trick: TrickResult;
  /** Points added to the score (grade factor × multiplier applied). */
  points: number;
  /** Multiplier that applied to this trick. */
  multiplier: number;
  /** True if this trick raised the multiplier. */
  multiplierUp: boolean;
}

/**
 * "Every trick is fuel": tricks fill Flow, Flow powers nitro, clean landings in a row raise the
 * multiplier. Sketchy landings drain Flow and reset the multiplier; a crash wipes both.
 * Pure logic, stepped at the fixed physics rate so a run stays deterministic.
 */
export class FlowMeter {
  flow = 0;
  multiplier = 1;
  score = 0;
  /** Nitro currently firing. */
  boosting = false;
  private cleanStreak = 0;
  private sinceTrick = 0;

  reset() {
    this.flow = 0;
    this.multiplier = 1;
    this.score = 0;
    this.boosting = false;
    this.cleanStreak = 0;
    this.sinceTrick = 0;
  }

  get ready() {
    return this.boosting || this.flow >= NITRO.minToStart;
  }

  get fraction() {
    return this.flow / FLOW.max;
  }

  /** Bank a trick: returns the points it scored. */
  addTrick(trick: TrickResult): ScoredTrick {
    const factor = trick.grade ? STUNTS.gradeFactor[trick.grade] : 1;
    const multiplier = this.multiplier;
    const earned = trick.base * factor;
    const points = Math.round(earned * multiplier);
    this.score += points;
    this.sinceTrick = 0;

    let gain = earned * FLOW.perPoint;
    let multiplierUp = false;
    if (trick.kind === 'air') {
      if (trick.grade === 'sketchy') {
        this.sketchy();
        return { trick, points, multiplier, multiplierUp };
      }
      gain += trick.grade === 'perfect' ? FLOW.perfectLandingBonus : FLOW.cleanLandingBonus;
      this.cleanStreak++;
      if (this.cleanStreak % FLOW.landingsPerStep === 0 && this.multiplier < FLOW.maxMultiplier) {
        this.multiplier++;
        multiplierUp = true;
      }
    }
    this.flow = Math.min(FLOW.max, this.flow + gain);
    return { trick, points, multiplier, multiplierUp };
  }

  /** A combo's bonus: straight to the score (not multiplied again), and a little Flow. */
  addBonus(points: number) {
    this.score += points;
    this.sinceTrick = 0;
    this.flow = Math.min(FLOW.max, this.flow + points * COMBO.flowPerPoint);
  }

  /** A landing that survived but was way off the slope. */
  sketchy() {
    this.flow = Math.max(0, this.flow - FLOW.sketchyDrain);
    this.multiplier = 1;
    this.cleanStreak = 0;
  }

  crash() {
    this.flow = 0;
    this.multiplier = 1;
    this.cleanStreak = 0;
    this.boosting = false;
  }

  /** Advance one fixed step. Returns the nitro amount (0..1) to feed the bike. */
  step(dt: number, boostHeld: boolean): number {
    if (boostHeld && (this.boosting || this.flow >= NITRO.minToStart) && this.flow > 0) {
      this.boosting = true;
      this.flow = Math.max(0, this.flow - NITRO.drainPerSecond * dt);
      this.sinceTrick = 0; // spending Flow doesn't also bleed it
    } else {
      this.boosting = false;
      this.sinceTrick += dt;
      if (this.sinceTrick > FLOW.idleDrainDelay) this.flow = Math.max(0, this.flow - FLOW.idleDrainPerSecond * dt);
    }
    if (this.flow <= 0) this.boosting = false;
    return this.boosting ? 1 : 0;
  }
}
