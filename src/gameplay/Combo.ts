import { COMBO } from '../config/gameConfig';

/**
 * Combo chain: tricks banked without a break link up. After each trick a short window opens to
 * start the next one; it is frozen while the rider is busy (in the air, balancing a wheelie or
 * stoppie, settling a landing). Only real tricks link; a plain AIR just keeps the chain alive.
 * When the window runs out the chain pays a bonus on top of the tricks' own points. A sketchy landing ends the chain with no bonus; a crash loses it.
 * Pure logic, stepped at the physics rate.
 */
export interface ComboResult {
  links: number;
  /** Points the chain's tricks scored (already in the score). */
  points: number;
  /** Extra points for the chain (0 for a single trick). */
  bonus: number;
}

export class Combo {
  links = 0;
  points = 0;
  /** Seconds left to link the next trick. */
  window = 0;

  get active() {
    return this.links > 0;
  }

  /** Window left as 0..1 (for the HUD bar). */
  get windowFraction() {
    return this.active ? this.window / COMBO.window : 0;
  }

  /** The bonus the chain would pay if it ended now. */
  get bonus() {
    return comboBonus(this.links, this.points);
  }

  reset() {
    this.links = this.points = this.window = 0;
  }

  /**
   * A trick was banked for `points`. A real trick adds a link and reopens the window; a plain jump
   * landed cleanly (`links` false) neither adds nor breaks the chain.
   */
  add(points: number, links = true) {
    if (!links) return;
    this.links++;
    this.points += points;
    this.window = COMBO.window;
  }

  /** Advance one step; returns the finished chain when the window runs out. */
  step(dt: number, busy: boolean): ComboResult | null {
    if (!this.active || busy) return null;
    this.window -= dt;
    return this.window <= 0 ? this.cashOut() : null;
  }

  /** End the chain now and pay its bonus (e.g. at the finish line). */
  cashOut(): ComboResult | null {
    if (!this.active) return null;
    const r = { links: this.links, points: this.points, bonus: this.bonus };
    this.reset();
    return r;
  }

  /** End the chain without a bonus (sketchy landing, crash). Returns what was lost. */
  break(): ComboResult | null {
    if (!this.active) return null;
    const r = { links: this.links, points: this.points, bonus: this.bonus };
    this.reset();
    return r;
  }
}

export function comboBonus(links: number, points: number) {
  if (links < 2) return 0;
  return Math.round(points * Math.min(COMBO.maxBonus, COMBO.bonusPerLink * (links - 1)));
}
