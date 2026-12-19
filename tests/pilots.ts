/**
 * Headless "riders" for the sim tests: they drive MotorcyclePhysics with the same StuntTracker +
 * FlowMeter stepping as Game.fixedUpdate, so they prove levels are finishable and star targets reachable.
 *  - plainPilot: full gas, levels the bike to the landing slope in the air. No flips, no nitro.
 *  - flipPilot:  predicts each jump's air time; backflips when there's room, then levels out.
 */
import { BIKE, PHYSICS, TRACK } from '../src/config/gameConfig';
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

export type Pilot = (b: MotorcyclePhysics, layout: TrackLayout) => BikeControls & { nitro?: boolean };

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

export interface RunResult {
  finished: boolean;
  time: number;
  crashed: string | null;
  x: number;
  score: number;
  tricks: TrickResult[];
  maxAir: number;
  flow: FlowMeter;
}

/** Ride a level until the finish, a crash or the time limit. */
export function rideLevel(layout: TrackLayout, pilot: Pilot, limit = 150): RunResult {
  const ctx = setupLevel(layout);
  const tracker = new StuntTracker();
  const flow = new FlowMeter();
  tracker.clearCurrent(ctx.bike.pose.angle);
  const tricks: TrickResult[] = [];
  let maxAir = 0;
  const dt = PHYSICS.timestep;
  const steps = Math.round(limit / dt);
  for (let i = 0; i < steps; i++) {
    const c = pilot(ctx.bike, layout);
    const boost = flow.step(dt, !!c.nitro);
    const pre = ctx.bike.step({ ...c, boost });
    ctx.physics.step();
    const post = ctx.bike.postStep();
    const res = tracker.step(ctx.bike, { ...pre, ...post }, dt);
    for (const t of res.banked) {
      tricks.push(t);
      flow.addTrick(t);
    }
    if (res.sketchy) flow.sketchy();
    maxAir = Math.max(maxAir, ctx.bike.airTime);
    if (ctx.bike.pose.x >= layout.finishX) {
      // Let a pending landing settle into the score, as it would in game before the finish screen.
      return { finished: true, time: i * dt, crashed: null, x: ctx.bike.pose.x, score: flow.score, tricks, maxAir, flow };
    }
    if (ctx.bike.crashed) return { finished: false, time: i * dt, crashed: ctx.bike.crashed, x: ctx.bike.pose.x, score: flow.score, tricks, maxAir, flow };
  }
  return { finished: false, time: limit, crashed: null, x: ctx.bike.pose.x, score: flow.score, tricks, maxAir, flow };
}
