import { STUNTS } from '../config/gameConfig';
import type { BikeEvents } from '../motorcycle/MotorcyclePhysics';
import { angleDiff } from '../utils/math';

/**
 * Trick detection. Pure logic (no rendering, no Rapier calls): fed the bike state once per
 * fixed physics step, so it runs identically in the game and in the headless tests.
 *
 *  - Air tricks (flips, air time, big air) are held as *pending* until the landing, then graded
 *    by how well the bike matched the slope. They are only banked once the rider survives
 *    `landingSettleTime` after touching down; a crash in between wipes them.
 *  - Ground tricks (wheelie, stoppie) are banked when the balance ends.
 */

export type LandingGrade = 'perfect' | 'good' | 'sketchy';

export interface TrickPart {
  name: string;
  points: number;
}

export interface TrickResult {
  kind: 'air' | 'ground';
  parts: TrickPart[];
  /** Sum of part points before grade factor / multiplier. */
  base: number;
  grade: LandingGrade | null;
  airTime: number;
  /** Signed air rotation in radians (+ = backflip direction). */
  rotation: number;
}

/** The minimum the tracker needs to know about the bike. */
export interface StuntBikeState {
  airborne: boolean;
  airTime: number;
  crashed: unknown;
  speed: number;
  pose: { angle: number };
  rear: { grounded: boolean };
  front: { grounded: boolean };
}

export interface StuntStepResult {
  /** Tricks banked this step (normally zero or one). */
  banked: TrickResult[];
  /** A landing that was too far off the slope (survived, but drains Flow). */
  sketchy: boolean;
  /** Tricks lost to a crash this step. */
  lost: TrickPart[] | null;
}

const TAU = Math.PI * 2;

export class StuntTracker {
  /** Net air rotation of the current jump (radians). */
  rotation = 0;
  /** Live ground-trick readout for the HUD ("WHEELIE 1.2 s"), or ''. */
  live = '';
  /** Totals for the finish screen. */
  flips = 0;
  tricksLanded = 0;
  perfectLandings = 0;

  private inAir = false;
  private prevAngle = 0;
  private balance: 'wheelie' | 'stoppie' | null = null;
  private balanceTime = 0;
  private pendingLanding: { trick: TrickResult; t: number } | null = null;

  reset() {
    this.rotation = 0;
    this.live = '';
    this.flips = this.tricksLanded = this.perfectLandings = 0;
    this.inAir = false;
    this.balance = null;
    this.balanceTime = 0;
    this.pendingLanding = null;
  }

  /** Forget the current jump/balance without touching run totals (e.g. after a respawn). */
  clearCurrent(angle = 0) {
    this.rotation = 0;
    this.live = '';
    this.inAir = false;
    this.balance = null;
    this.balanceTime = 0;
    this.pendingLanding = null;
    this.prevAngle = angle;
  }

  /** Air tricks the rider would land right now (for a live HUD hint). */
  get pendingAir(): TrickPart[] {
    return this.inAir ? airParts(this.rotation, 0) : [];
  }

  step(bike: StuntBikeState, ev: BikeEvents, dt: number): StuntStepResult {
    const out: StuntStepResult = { banked: [], sketchy: false, lost: null };
    const angle = bike.pose.angle;

    if (bike.crashed || ev.crashed) {
      const lost: TrickPart[] = [];
      if (this.pendingLanding) lost.push(...this.pendingLanding.trick.parts);
      else if (this.inAir) {
        // Crashing on the touchdown step: the bike has already reset its air time, the event has it.
        const rot = this.rotation + angleDiff(angle, this.prevAngle);
        lost.push(...airParts(rot, ev.landed?.airTime ?? bike.airTime));
      }
      if (lost.length) out.lost = lost;
      this.clearCurrent(angle);
      return out;
    }

    // A landing waits a moment before it is banked: crashing right after touchdown loses it.
    if (this.pendingLanding) {
      this.pendingLanding.t += dt;
      if (this.pendingLanding.t >= STUNTS.landingSettleTime) {
        this.bank(this.pendingLanding.trick, out);
        this.pendingLanding = null;
      }
    }

    const bothOff = !bike.rear.grounded && !bike.front.grounded;
    if (bothOff) {
      if (!this.inAir) {
        this.inAir = true;
        this.rotation = 0;
        this.endBalance(out);
      } else {
        this.rotation += angleDiff(angle, this.prevAngle);
      }
    }

    if (ev.landed) {
      const { airTime, angleError } = ev.landed;
      const parts = airParts(this.rotation, airTime);
      const err = Math.abs(angleError);
      const grade: LandingGrade = err <= STUNTS.perfectLandingAngle ? 'perfect' : err <= STUNTS.goodLandingAngle ? 'good' : 'sketchy';
      if (parts.length) {
        const trick: TrickResult = { kind: 'air', parts, base: sum(parts), grade, airTime, rotation: this.rotation };
        this.pendingLanding = { trick, t: 0 };
      } else if (grade === 'sketchy' && airTime >= STUNTS.minAirTime) {
        // No trick, but a real jump landed badly still costs Flow.
        this.pendingLanding = { trick: { kind: 'air', parts: [], base: 0, grade, airTime, rotation: this.rotation }, t: 0 };
      }
      this.inAir = false;
      this.rotation = 0;
    } else if (!bothOff && this.inAir && !bike.airborne) {
      // Touched down from a tiny hop (never counted as airborne): not a jump.
      this.inAir = false;
      this.rotation = 0;
    }

    // Ground balance tricks.
    if (!bothOff && !bike.airborne) {
      const fast = Math.abs(bike.speed) >= STUNTS.minBalanceSpeed;
      const kind = !fast ? null : bike.rear.grounded && !bike.front.grounded ? 'wheelie' : bike.front.grounded && !bike.rear.grounded ? 'stoppie' : null;
      if (kind !== this.balance) {
        this.endBalance(out);
        this.balance = kind;
        this.balanceTime = 0;
      }
      if (this.balance) this.balanceTime += dt;
    }
    this.live = this.balance && this.balanceTime >= STUNTS.minBalanceTime ? `${this.balance.toUpperCase()} ${this.balanceTime.toFixed(1)} s` : '';

    this.prevAngle = angle;
    return out;
  }

  private endBalance(out: StuntStepResult) {
    if (this.balance && this.balanceTime >= STUNTS.minBalanceTime) {
      const perSec = this.balance === 'wheelie' ? STUNTS.points.wheeliePerSecond : STUNTS.points.stoppiePerSecond;
      const name = `${this.balance.toUpperCase()} ${this.balanceTime.toFixed(1)}s`;
      const parts = [{ name, points: Math.round(perSec * this.balanceTime) }];
      this.bank({ kind: 'ground', parts, base: sum(parts), grade: null, airTime: 0, rotation: 0 }, out);
    }
    this.balance = null;
    this.balanceTime = 0;
    this.live = '';
  }

  private bank(trick: TrickResult, out: StuntStepResult) {
    // A sketchy landing with no tricks is reported on its own; one with tricks drains Flow when banked.
    if (!trick.parts.length) {
      if (trick.grade === 'sketchy') out.sketchy = true;
      return;
    }
    out.banked.push(trick);
    this.tricksLanded++;
    if (trick.grade === 'perfect') this.perfectLandings++;
    this.flips += countFlips(trick.rotation);
  }
}

/** Whole flips in a net rotation, allowing for the flip threshold. */
export function countFlips(rotation: number) {
  const r = Math.abs(rotation);
  if (r < STUNTS.flipThreshold) return 0;
  return Math.floor((r - STUNTS.flipThreshold) / TAU) + 1;
}

/** The air tricks for a jump with this rotation and air time. */
export function airParts(rotation: number, airTime: number): TrickPart[] {
  const parts: TrickPart[] = [];
  const flips = countFlips(rotation);
  if (flips > 0) {
    const back = rotation > 0;
    const name = back ? 'BACKFLIP' : 'FRONT FLIP';
    const first = back ? STUNTS.points.backflip : STUNTS.points.frontflip;
    parts.push({ name: flips > 1 ? `${flips}× ${name}` : name, points: first + (flips - 1) * (first + STUNTS.points.extraFlip) });
  }
  if (airTime >= STUNTS.bigAirTime) parts.push({ name: 'BIG AIR', points: STUNTS.points.bigAir + Math.round(airTime * STUNTS.points.airPerSecond) });
  else if (airTime >= STUNTS.minAirTime) parts.push({ name: 'AIR', points: Math.round(airTime * STUNTS.points.airPerSecond) });
  return parts;
}

const sum = (parts: TrickPart[]) => parts.reduce((a, p) => a + p.points, 0);
