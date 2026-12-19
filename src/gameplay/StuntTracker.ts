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
 *  - Body tricks (no-hander, superman, heel clicker): a fresh JUMP press in the air, held. Lean at
 *    the press picks the trick. They join the jump's air tricks; touching down before the rider is
 *    back on the bike is a bail (the caller crashes the bike) and the jump's tricks are lost.
 */

export type BodyKind = keyof typeof STUNTS.body;
/** Stable order (ghost codec stores the index + 1; 0 = riding). */
export const BODY_KINDS: readonly BodyKind[] = ['nohander', 'superman', 'heelclicker'];

/** What the rider is doing this step (from the controller). */
export interface RiderInput {
  /** JUMP held. */
  trickHeld: boolean;
  /** Lean input, +1 = back. */
  lean: number;
}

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
  /** A real trick (flip, body trick, wheelie, stoppie) that adds a combo link; plain AIR doesn't. */
  links: boolean;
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
  /** Touched down mid body trick: the caller must crash the bike (reason 'bail'). */
  bail?: boolean;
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
  /** Current body trick (null = riding normally). */
  body: BodyKind | null = null;
  /** 0 = on the bike, 1 = fully into the trick. */
  bodyAmount = 0;
  /** Seconds held fully out. */
  bodyHold = 0;
  private bodyHeld = false;
  private prevTrickHeld = true;
  /** Body tricks finished during the current jump. */
  private airBody: TrickPart[] = [];

  /** Air spin authority to feed the bike next step (less while the rider is off it). */
  get airControl() {
    return 1 - (1 - STUNTS.bodyAirControl) * this.bodyAmount;
  }

  /** In the middle of something (air, a balance, a landing settling): a combo window stays open. */
  get busy() {
    return this.inAir || this.balance !== null || this.pendingLanding !== null || this.body !== null;
  }

  reset() {
    this.rotation = 0;
    this.live = '';
    this.flips = this.tricksLanded = this.perfectLandings = 0;
    this.inAir = false;
    this.balance = null;
    this.balanceTime = 0;
    this.pendingLanding = null;
    this.clearBody();
  }

  private clearBody() {
    this.body = null;
    this.bodyAmount = this.bodyHold = 0;
    this.bodyHeld = false;
    this.prevTrickHeld = true; // a press must start after this
    this.airBody = [];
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
    this.clearBody();
  }

  /** Air tricks the rider would land right now (for a live HUD hint). */
  get pendingAir(): TrickPart[] {
    return this.inAir ? airParts(this.rotation, 0, this.bodyPartsNow()) : [];
  }

  /** Body tricks of this jump, including the one in progress if it would already score. */
  private bodyPartsNow(): TrickPart[] {
    const cur = this.body && this.bodyHold >= STUNTS.bodyMinHold ? [bodyPart(this.body, this.bodyHold)] : [];
    return [...this.airBody, ...cur];
  }

  step(bike: StuntBikeState, ev: BikeEvents, dt: number, rider: RiderInput = { trickHeld: false, lean: 0 }): StuntStepResult {
    const out: StuntStepResult = { banked: [], sketchy: false, lost: null };
    const angle = bike.pose.angle;

    if (bike.crashed || ev.crashed) {
      const lost: TrickPart[] = [];
      if (this.pendingLanding) lost.push(...this.pendingLanding.trick.parts);
      else if (this.inAir) {
        // Crashing on the touchdown step: the bike has already reset its air time, the event has it.
        const rot = this.rotation + angleDiff(angle, this.prevAngle);
        lost.push(...airParts(rot, ev.landed?.airTime ?? bike.airTime, this.bodyPartsNow()));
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

    // Body tricks: start on a fresh press in real air, build while held, rider climbs back on after release.
    const pressed = rider.trickHeld && !this.prevTrickHeld;
    this.prevTrickHeld = rider.trickHeld;
    if (pressed && bothOff && bike.airborne && !this.body) {
      this.body = rider.lean > STUNTS.bodyLeanPick ? 'superman' : rider.lean < -STUNTS.bodyLeanPick ? 'heelclicker' : 'nohander';
      this.bodyHeld = true;
      this.bodyHold = 0;
    }
    if (this.body) {
      if (this.bodyHeld && !rider.trickHeld) this.bodyHeld = false;
      if (this.bodyHeld) {
        if (this.bodyAmount >= 1) this.bodyHold += dt;
        this.bodyAmount = Math.min(1, this.bodyAmount + dt / STUNTS.bodyOutTime);
      } else {
        this.bodyAmount = Math.max(0, this.bodyAmount - dt / STUNTS.bodyReturnTime);
        if (this.bodyAmount === 0) this.endBody();
      }
    }

    // Wheels back on the ground mid body trick: made it if the rider is (nearly) back on, else bail.
    if (this.body && !bothOff) {
      if (this.bodyAmount > STUNTS.bailAmount) {
        out.bail = true;
        const lost = airParts(this.rotation, ev.landed?.airTime ?? bike.airTime, this.bodyPartsNow());
        out.lost = lost.length ? lost : [{ name: STUNTS.body[this.body].name, points: 0 }];
        this.clearCurrent(angle);
        return out;
      }
      this.endBody();
    }

    if (ev.landed) {
      const { airTime, angleError } = ev.landed;
      const parts = airParts(this.rotation, airTime, this.airBody);
      this.airBody = [];
      const err = Math.abs(angleError);
      const grade: LandingGrade = err <= STUNTS.perfectLandingAngle ? 'perfect' : err <= STUNTS.goodLandingAngle ? 'good' : 'sketchy';
      if (parts.length) {
        const links = countFlips(this.rotation) > 0 || parts.length > airOnly(airTime);
        const trick: TrickResult = { kind: 'air', parts, base: sum(parts), grade, airTime, rotation: this.rotation, links };
        this.pendingLanding = { trick, t: 0 };
      } else if (grade === 'sketchy' && airTime >= STUNTS.minAirTime) {
        // No trick, but a real jump landed badly still costs Flow.
        this.pendingLanding = { trick: { kind: 'air', parts: [], base: 0, grade, airTime, rotation: this.rotation, links: false }, t: 0 };
      }
      this.inAir = false;
      this.rotation = 0;
    } else if (!bothOff && this.inAir && !bike.airborne) {
      // Touched down from a tiny hop (never counted as airborne): not a jump.
      this.inAir = false;
      this.rotation = 0;
      this.airBody = [];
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
    this.live = this.body
      ? `${STUNTS.body[this.body].name} ${this.bodyHold.toFixed(1)} s`
      : this.balance && this.balanceTime >= STUNTS.minBalanceTime
        ? `${this.balance.toUpperCase()} ${this.balanceTime.toFixed(1)} s`
        : '';

    this.prevAngle = angle;
    return out;
  }

  /** The rider is back on: the body trick joins this jump's tricks if it was held long enough. */
  private endBody() {
    if (this.body && this.bodyHold >= STUNTS.bodyMinHold) this.airBody.push(bodyPart(this.body, this.bodyHold));
    this.body = null;
    this.bodyAmount = this.bodyHold = 0;
    this.bodyHeld = false;
  }

  private endBalance(out: StuntStepResult) {
    if (this.balance && this.balanceTime >= STUNTS.minBalanceTime) {
      const perSec = this.balance === 'wheelie' ? STUNTS.points.wheeliePerSecond : STUNTS.points.stoppiePerSecond;
      const name = `${this.balance.toUpperCase()} ${this.balanceTime.toFixed(1)}s`;
      const parts = [{ name, points: Math.round(perSec * this.balanceTime) }];
      this.bank({ kind: 'ground', parts, base: sum(parts), grade: null, airTime: 0, rotation: 0, links: true }, out);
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

export function bodyPart(kind: BodyKind, hold: number): TrickPart {
  const b = STUNTS.body[kind];
  return { name: b.name, points: Math.round(b.base + b.perSecond * hold) };
}

/**
 * The air tricks for a jump with this rotation and air time, plus body tricks done in it.
 * One body trick with a flip makes one name ("SUPERMAN BACKFLIP").
 */
export function airParts(rotation: number, airTime: number, body: readonly TrickPart[] = []): TrickPart[] {
  const parts: TrickPart[] = [];
  const flips = countFlips(rotation);
  if (flips > 0) {
    const back = rotation > 0;
    const name = back ? 'BACKFLIP' : 'FRONT FLIP';
    const first = back ? STUNTS.points.backflip : STUNTS.points.frontflip;
    const flip = { name: flips > 1 ? `${flips}× ${name}` : name, points: first + (flips - 1) * (first + STUNTS.points.extraFlip) };
    if (body.length === 1) parts.push({ name: `${body[0].name} ${flip.name}`, points: flip.points + body[0].points });
    else parts.push(...body, flip);
  } else parts.push(...body);
  if (airTime >= STUNTS.bigAirTime) parts.push({ name: 'BIG AIR', points: STUNTS.points.bigAir + Math.round(airTime * STUNTS.points.airPerSecond) });
  else if (airTime >= STUNTS.minAirTime) parts.push({ name: 'AIR', points: Math.round(airTime * STUNTS.points.airPerSecond) });
  return parts;
}

/** How many plain air parts (AIR / BIG AIR) a jump of this length earns. */
const airOnly = (airTime: number) => (airTime >= STUNTS.minAirTime ? 1 : 0);

const sum = (parts: TrickPart[]) => parts.reduce((a, p) => a + p.points, 0);
