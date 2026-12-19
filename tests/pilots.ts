/**
 * Headless "riders" for the sim tests: they drive MotorcyclePhysics with the same StuntTracker +
 * FlowMeter stepping as Game.fixedUpdate, so they prove levels are finishable and star targets reachable.
 *  - plainPilot: full gas, levels the bike to the landing slope in the air. No flips, no nitro.
 *  - flipPilot:  predicts each jump's air time; backflips when there's room, then levels out.
 *  - trickPilot: flip pilot that also does a body trick (hold JUMP) on jumps with room for one.
 */
import { BIKE, PHYSICS, STUNTS, TRACK } from '../src/config/gameConfig';
import { Combo } from '../src/gameplay/Combo';
import { surfaceAt, type TrackLayout } from '../src/environment/TrackLayout';
import { FlowMeter } from '../src/gameplay/FlowMeter';
import { StuntTracker, type TrickResult } from '../src/gameplay/StuntTracker';
import { MotorcyclePhysics, type BikeControls } from '../src/motorcycle/MotorcyclePhysics';
import { PhysicsWorld } from '../src/physics/PhysicsWorld';
import { buildTrackColliders } from '../src/physics/TrackColliders';
import { angleDiff } from '../src/utils/math';

export const idle: BikeControls = { throttle: 0, brake: 0, pitch: 0, jump: false };

export function setupLevel(layout: TrackLayout, x = layout.startX - 6) {
  const physics = new PhysicsWorld();
  buildTrackColliders(physics, layout);
  const y = (surfaceAt(layout, x) ?? 0) + MotorcyclePhysics.standingHeight();
  const bike = new MotorcyclePhysics(physics, { x, y });
  bike.fallY = layout.minY - TRACK.fallLimit;
  return { physics, bike, layout };
}

/** Pitch input that turns the bike towards the slope it's about to land on. */
export function levelToLanding(layout: TrackLayout, b: MotorcyclePhysics, gain = 2.5): number {
  const ahead = b.pose.x + Math.max(3, b.velocity.x * 0.5);
  const g0 = surfaceAt(layout, ahead - 1);
  const g1 = surfaceAt(layout, ahead + 1);
  const target = g0 !== null && g1 !== null ? Math.atan2(g1 - g0, 2) : 0;
  const err = angleDiff(target, b.pose.angle);
  const p = Math.max(-1, Math.min(1, err * gain - b.angularVelocity * 0.25));
  return Math.abs(p) < 0.1 ? 0 : p;
}

/** Ballistic estimate of the remaining air time from the current state. */
export function predictAirTime(layout: TrackLayout, b: MotorcyclePhysics): number {
  const v = b.velocity;
  const clearance = 0.55; // body origin above the contact patch, roughly
  for (let t = 0.02; t < 4; t += 0.02) {
    const x = b.pose.x + v.x * t;
    const y = b.pose.y + v.y * t + 0.5 * PHYSICS.gravity * t * t;
    const s = surfaceAt(layout, x);
    if (s !== null && y - clearance <= s) return t;
  }
  return 4;
}

export type Pilot = (b: MotorcyclePhysics, layout: TrackLayout) => BikeControls & { nitro?: boolean; trick?: boolean; lean?: number };

export const plainPilot: Pilot = (b, layout) => (b.airborne ? { ...idle, throttle: 0.6, pitch: levelToLanding(layout, b) } : { ...idle, throttle: 1 });

/** A flip needs ~a full rotation at airSpinRate plus time to level out. */
const FLIP_AIR = (Math.PI * 2) / BIKE.airSpinRate + 0.3;

export function makeFlipPilot(): Pilot {
  let wasOff = false;
  let flipping = false;
  let rotated = 0;
  let prevA = 0;
  return (b, layout) => {
    const off = !b.rear.grounded && !b.front.grounded;
    if (off && !wasOff) {
      // Takeoff: commit to a backflip only if the jump is long enough.
      flipping = predictAirTime(layout, b) >= FLIP_AIR;
      rotated = 0;
      prevA = b.pose.angle;
    }
    wasOff = off;
    if (off) {
      rotated += angleDiff(b.pose.angle, prevA);
      prevA = b.pose.angle;
      if (flipping && rotated < Math.PI * 2 - 1.1) return { ...idle, pitch: 1 };
      return { ...idle, throttle: 0.6, pitch: levelToLanding(layout, b, 3) };
    }
    flipping = false;
    return { ...idle, throttle: 1 };
  };
}

/** Time a body trick needs from the press until the rider is safely back on (plus a margin). */
const TRICK_AIR = STUNTS.bodyOutTime + STUNTS.bodyMinHold + STUNTS.bodyReturnTime * (1 - STUNTS.bailAmount) + 0.2;

/**
 * Flip pilot plus body tricks: on takeoff it flips if the jump is long enough; afterwards (or on a
 * jump too short to flip) it holds a body trick while there's time left to get back on and level out.
 * `kind` picks the trick by the lean at the press (0 = no-hander, +1 = superman, -1 = heel clicker).
 */
export function makeTrickPilot(kind = 0, flips = true): Pilot {
  let wasOff = false;
  let flipping = false;
  let rotated = 0;
  let prevA = 0;
  let landAt = 0;
  let t = 0;
  let holding = false;
  let done = false;
  const dt = PHYSICS.timestep;
  return (b, layout) => {
    const off = !b.rear.grounded && !b.front.grounded;
    if (off && !wasOff) {
      const air = predictAirTime(layout, b);
      flipping = flips && air >= FLIP_AIR;
      landAt = air;
      t = 0;
      rotated = 0;
      prevA = b.pose.angle;
      holding = false;
      done = b.velocity.x < 8; // bounced off something: not a jump to show off on
    }
    wasOff = off;
    if (!off) {
      flipping = holding = false;
      return { ...idle, throttle: 1 };
    }
    t += dt;
    rotated += angleDiff(b.pose.angle, prevA);
    prevA = b.pose.angle;
    if (flipping && rotated < Math.PI * 2 - 1.1) return { ...idle, pitch: 1 };
    flipping = false;
    const left = landAt - t;
    const level = levelToLanding(layout, b, 3);
    if (!done && b.airborne && !holding && b.velocity.x > 8 && left > TRICK_AIR + 0.1) {
      holding = true;
      return { ...idle, throttle: 0.6, pitch: level, trick: true, lean: kind };
    }
    if (holding && left <= TRICK_AIR - STUNTS.bodyOutTime - STUNTS.bodyMinHold + 0.05) {
      holding = false;
      done = true;
    }
    return { ...idle, throttle: 0.6, pitch: level, trick: holding };
  };
}

export interface RunResult {
  finished: boolean;
  time: number;
  crashed: string | null;
  x: number;
  score: number;
  tricks: TrickResult[];
  maxAir: number;
  flow: FlowMeter;
  /** Combo chains paid out (links, bonus). */
  combos: { links: number; bonus: number }[];
}

/** Ride a level until the finish, a crash or the time limit. */
export function rideLevel(layout: TrackLayout, pilot: Pilot, limit = 150): RunResult {
  const ctx = setupLevel(layout);
  const tracker = new StuntTracker();
  const flow = new FlowMeter();
  const combo = new Combo();
  const combos: RunResult['combos'] = [];
  const pay = (r: { links: number; bonus: number } | null) => {
    if (r && r.links >= 2) {
      flow.addBonus(r.bonus);
      combos.push({ links: r.links, bonus: r.bonus });
    }
  };
  tracker.clearCurrent(ctx.bike.pose.angle);
  const tricks: TrickResult[] = [];
  let maxAir = 0;
  const dt = PHYSICS.timestep;
  const steps = Math.round(limit / dt);
  for (let i = 0; i < steps; i++) {
    const c = pilot(ctx.bike, layout);
    const boost = flow.step(dt, !!c.nitro);
    const pre = ctx.bike.step({ ...c, boost, airControl: tracker.airControl });
    ctx.physics.step();
    const post = ctx.bike.postStep();
    // Same as Game.updateStunts: body-trick input, bail → crash, combo chain.
    const res = tracker.step(ctx.bike, { ...pre, ...post }, dt, { trickHeld: !!c.trick, lean: c.lean ?? c.pitch });
    for (const t of res.banked) {
      tricks.push(t);
      const s = flow.addTrick(t);
      if (t.grade === 'sketchy') combo.break();
      else combo.add(s.points, t.links);
    }
    if (res.sketchy) {
      combo.break();
      flow.sketchy();
    }
    if (res.bail) ctx.bike.crash('bail');
    else pay(combo.step(dt, tracker.busy));
    maxAir = Math.max(maxAir, ctx.bike.airTime);
    if (ctx.bike.pose.x >= layout.finishX) {
      pay(combo.cashOut()); // the game pays an open combo at the finish line
      return { finished: true, time: i * dt, crashed: null, x: ctx.bike.pose.x, score: flow.score, tricks, maxAir, flow, combos };
    }
    if (ctx.bike.crashed) return { finished: false, time: i * dt, crashed: ctx.bike.crashed, x: ctx.bike.pose.x, score: flow.score, tricks, maxAir, flow, combos };
  }
  return { finished: false, time: limit, crashed: null, x: ctx.bike.pose.x, score: flow.score, tricks, maxAir, flow, combos };
}
