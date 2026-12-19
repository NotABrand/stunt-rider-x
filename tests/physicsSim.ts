/**
 * Headless physics test (no browser, no rendering): proves the simulation is independent of
 * Three.js and checks the core gameplay promises (Phase 1 physics, Phase 2 stunts / Flow / nitro).
 *   npm run test:sim
 */
import { PHYSICS } from '../src/config/gameConfig';
import { buildCanyonRun, surfaceAt } from '../src/environment/TrackLayout';
import { MotorcyclePhysics, type BikeControls } from '../src/motorcycle/MotorcyclePhysics';
import { initRapier, PhysicsWorld } from '../src/physics/PhysicsWorld';
import { buildTrackColliders } from '../src/physics/TrackColliders';
import { angleDiff } from '../src/utils/math';
import { StuntTracker, type TrickResult } from '../src/gameplay/StuntTracker';
import { FlowMeter } from '../src/gameplay/FlowMeter';
import { FLOW, NITRO } from '../src/config/gameConfig';

let failures = 0;
const check = (name: string, ok: boolean, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
  if (!ok) failures++;
};

await initRapier();
const layout = buildCanyonRun();

function setup(x = -10) {
  const physics = new PhysicsWorld();
  buildTrackColliders(physics, layout);
  const y = (surfaceAt(layout, x) ?? 0) + MotorcyclePhysics.standingHeight();
  const bike = new MotorcyclePhysics(physics, { x, y });
  bike.fallY = layout.minY - 14;
  return { physics, bike };
}

function run(
  ctx: ReturnType<typeof setup>,
  seconds: number,
  policy: (t: number, bike: MotorcyclePhysics) => BikeControls,
  onStep?: (t: number) => boolean | void,
) {
  const steps = Math.round(seconds / PHYSICS.timestep);
  for (let i = 0; i < steps; i++) {
    const t = i * PHYSICS.timestep;
    ctx.bike.step(policy(t, ctx.bike));
    ctx.physics.step();
    ctx.bike.postStep();
    if (onStep?.(t)) break;
  }
}

const idle: BikeControls = { throttle: 0, brake: 0, pitch: 0, jump: false };

// 1. Standing still: settles on its suspension, stays upright, no jitter.
{
  const ctx = setup();
  let maxJitter = 0;
  let lastY = 0;
  run(ctx, 3, () => idle, (t) => {
    if (t > 2) maxJitter = Math.max(maxJitter, Math.abs(ctx.bike.pose.y - lastY));
    lastY = ctx.bike.pose.y;
  });
  const sag = [ctx.bike.rear.compression, ctx.bike.front.compression].map((v) => v.toFixed(3)).join(' / ');
  check('rests on both wheels', ctx.bike.rear.grounded && ctx.bike.front.grounded, `sag rear/front ${sag} m`);
  check('stays level at rest', Math.abs(ctx.bike.pose.angle) < 0.05, `angle ${ctx.bike.pose.angle.toFixed(3)} rad`);
  check('no suspension jitter at rest', maxJitter < 1e-3, `max dy/step ${maxJitter.toExponential(2)}`);
  check('no crash at rest', !ctx.bike.crashed);
}

// 2. Acceleration and braking.
{
  const ctx = setup(-28);
  run(ctx, 3, () => ({ ...idle, throttle: 1 }));
  const v3 = ctx.bike.speed;
  check('accelerates (0→3 s)', v3 > 14, `${(v3 * 3.6).toFixed(0)} km/h after 3 s`);
}
{
  // Braking on the flat start straight from ~60 km/h.
  const ctx = setup(-28);
  run(ctx, 1.6, () => ({ ...idle, throttle: 1 }));
  const v0 = ctx.bike.speed;
  let stopT = -1;
  run(ctx, 6, () => ({ ...idle, brake: 1 }), (t) => {
    if (Math.abs(ctx.bike.speed) < 0.3) {
      stopT = t;
      return true;
    }
  });
  check('brakes to a stop', stopT > 0 && stopT < 3 && !ctx.bike.crashed, `${(v0 * 3.6).toFixed(0)}→0 km/h in ${stopT.toFixed(2)} s`);
}

// 3. Wheelie: throttle + lean back lifts the front wheel.
{
  const ctx = setup(-28);
  let frontUp = 0;
  run(ctx, 2.2, (t) => ({ ...idle, throttle: 1, pitch: t > 0.6 ? 1 : 0 }), () => {
    if (!ctx.bike.front.grounded && ctx.bike.rear.grounded) frontUp += PHYSICS.timestep;
    // Riders let go of lean before looping out.
    return ctx.bike.pose.angle > 0.9;
  });
  check('wheelie possible', frontUp > 0.3, `front wheel up ${frontUp.toFixed(2)} s`);
}

// 4. Bunny hop.
{
  const ctx = setup();
  run(ctx, 1, () => idle);
  let maxLift = 0;
  const y0 = ctx.bike.pose.y;
  run(ctx, 1.5, (t) => ({ ...idle, jump: t < 0.02 }), () => {
    maxLift = Math.max(maxLift, ctx.bike.pose.y - y0);
  });
  check('jump lifts the bike', maxLift > 0.4, `peak ${maxLift.toFixed(2)} m`);
  check('lands jump safely', !ctx.bike.crashed);
}

// 5. Air rotation: a backflip off the big kicker is achievable.
{
  const ctx = setup(60);
  let rotated = 0;
  let prevA = ctx.bike.pose.angle;
  let leftGround = false;
  run(ctx, 12, (_t, b) => {
    const takeoff = layout.gaps[1][0];
    const airborne = b.airborne;
    if (airborne) leftGround = true;
    // Ride hard to the big kicker, then hold lean back in the air for ~one rotation.
    if (!leftGround || b.pose.x < takeoff - 2) return { ...idle, throttle: 1 };
    if (airborne && rotated < Math.PI * 2 - 0.6) return { ...idle, pitch: 1 };
    return { ...idle, throttle: 0.4 };
  }, () => {
    rotated += angleDiff(ctx.bike.pose.angle, prevA);
    prevA = ctx.bike.pose.angle;
    return ctx.bike.pose.x > layout.gaps[1][1] + 30;
  });
  check('backflip rotation in the air', rotated > 5, `rotated ${((rotated * 180) / Math.PI).toFixed(0)}°`);
}

// 6. Full run with a simple "skilled rider" autopilot: levels the bike to the landing in the air.
{
  const ctx = setup(-10);
  let maxAir = 0;
  let maxSpeed = 0;
  let landings = 0;
  let finished = false;
  let finishTime = 0;
  const T = 120;
  run(
    ctx,
    T,
    (_t, b) => {
      if (!b.airborne) return { ...idle, throttle: 1 };
      // Look ahead to where we'll land and match its slope.
      const ahead = b.pose.x + Math.max(3, b.velocity.x * 0.5);
      const g0 = surfaceAt(layout, ahead - 1);
      const g1 = surfaceAt(layout, ahead + 1);
      const target = g0 !== null && g1 !== null ? Math.atan2(g1 - g0, 2) : 0;
      const err = angleDiff(target, b.pose.angle);
      const pitch = Math.max(-1, Math.min(1, err * 2.5 - b.angularVelocity * 0.25));
      return { ...idle, throttle: 0.6, pitch: Math.abs(pitch) < 0.1 ? 0 : pitch };
    },
    (t) => {
      const b = ctx.bike;
      maxSpeed = Math.max(maxSpeed, b.speed);
      maxAir = Math.max(maxAir, b.airTime);
      if (b.airborne === false && b.airTime === 0 && t > 0) landings += 0;
      if (b.pose.x > layout.finishX) {
        finished = true;
        finishTime = t;
        return true;
      }
      if (b.crashed) {
        console.log(`      crashed (${b.crashed}) at x=${b.pose.x.toFixed(1)} t=${t.toFixed(1)}s angle=${b.pose.angle.toFixed(2)}`);
        return true;
      }
    },
  );
  void landings;
  check('autopilot completes Canyon Run', finished, finished ? `time ${finishTime.toFixed(1)} s, top ${(maxSpeed * 3.6).toFixed(0)} km/h, longest air ${maxAir.toFixed(2)} s` : `reached x=${ctx.bike.pose.x.toFixed(1)} of ${layout.finishX.toFixed(0)}`);
}

// 7. Crash detection: nosing in hard ends the run.
{
  const ctx = setup(60);
  let crashedAt: string | null = null;
  run(ctx, 12, (_t, b) => (b.airborne ? { ...idle, pitch: -1 } : { ...idle, throttle: 1 }), () => {
    if (ctx.bike.crashed) {
      crashedAt = ctx.bike.crashed;
      return true;
    }
  });
  check('crash detected when diving nose-first', crashedAt !== null, `reason ${crashedAt}`);
}

// 8. Falling into a gap counts as a crash.
{
  const ctx = setup(layout.gaps[1][0] + 4);
  ctx.bike.reset({ x: layout.gaps[1][0] + 6, y: layout.minY + 6 });
  let reason: string | null = null;
  run(ctx, 6, () => idle, () => {
    if (ctx.bike.crashed) {
      reason = ctx.bike.crashed;
      return true;
    }
  });
  check('falling into a gap = crash', reason !== null, `reason ${reason}`);
}

// ---------------------------------------------------------------- Phase 2: stunts, Flow, nitro

/** Like run(), but also steps the StuntTracker + FlowMeter exactly as Game.fixedUpdate does. */
function runStunts(
  ctx: ReturnType<typeof setup>,
  seconds: number,
  policy: (t: number, bike: MotorcyclePhysics, flow: FlowMeter) => BikeControls & { nitro?: boolean },
  stop?: (t: number) => boolean | void,
) {
  const tracker = new StuntTracker();
  const flow = new FlowMeter();
  const banked: TrickResult[] = [];
  let sketchy = 0;
  let lost = 0;
  tracker.clearCurrent(ctx.bike.pose.angle);
  const steps = Math.round(seconds / PHYSICS.timestep);
  for (let i = 0; i < steps; i++) {
    const t = i * PHYSICS.timestep;
    const c = policy(t, ctx.bike, flow);
    const boost = flow.step(PHYSICS.timestep, !!c.nitro);
    const pre = ctx.bike.step({ ...c, boost });
    ctx.physics.step();
    const post = ctx.bike.postStep();
    const res = tracker.step(ctx.bike, { ...pre, ...post }, PHYSICS.timestep);
    for (const tr of res.banked) {
      banked.push(tr);
      flow.addTrick(tr);
    }
    if (res.sketchy) {
      sketchy++;
      flow.sketchy();
    }
    if (res.lost) lost++;
    if (post.crashed) flow.crash();
    if (stop?.(t)) break;
  }
  return { tracker, flow, banked, sketchy, lost };
}

/** Air policy that levels the bike to the slope it is about to land on (from the autopilot). */
function levelToLanding(b: MotorcyclePhysics, gain = 2.5): number {
  const ahead = b.pose.x + Math.max(3, b.velocity.x * 0.5);
  const g0 = surfaceAt(layout, ahead - 1);
  const g1 = surfaceAt(layout, ahead + 1);
  const target = g0 !== null && g1 !== null ? Math.atan2(g1 - g0, 2) : 0;
  const err = angleDiff(target, b.pose.angle);
  const p = Math.max(-1, Math.min(1, err * gain - b.angularVelocity * 0.25));
  return Math.abs(p) < 0.1 ? 0 : p;
}

// 9. A landed backflip off the big kicker is detected, graded and fills Flow.
{
  const ctx = setup(60);
  let leftGround = false;
  let rotated = 0;
  let prevA = ctx.bike.pose.angle;
  const r = runStunts(
    ctx,
    14,
    (_t, b) => {
      const takeoff = layout.gaps[1][0];
      if (b.airborne) leftGround = true;
      if (!leftGround || b.pose.x < takeoff - 2) return { ...idle, throttle: 1 };
      if (b.airborne && rotated < Math.PI * 2 - 1.1) return { ...idle, pitch: 1 };
      if (b.airborne) return { ...idle, throttle: 0.6, pitch: levelToLanding(b, 3) };
      return { ...idle, throttle: 0.5 };
    },
    () => {
      rotated += angleDiff(ctx.bike.pose.angle, prevA);
      prevA = ctx.bike.pose.angle;
      // Stop once the jump has landed and been banked (or lost).
      return ctx.bike.crashed !== null || ctx.bike.pose.x > layout.gaps[1][1] + 60;
    },
  );
  const flip = r.banked.find((t) => t.parts.some((p) => p.name.includes('BACKFLIP')));
  check(
    'landed backflip detected + graded',
    !!flip && !ctx.bike.crashed,
    flip ? `${flip.parts.map((p) => p.name).join(' + ')} · ${flip.grade} · ${(flip.rotation * 180 / Math.PI).toFixed(0)}°` : `crashed=${ctx.bike.crashed} banked=${JSON.stringify(r.banked.map((t) => [t.parts.map((p) => p.name), t.grade, +(t.rotation * 57.3).toFixed(0), +t.airTime.toFixed(2)]))} rotated=${((rotated * 180) / Math.PI).toFixed(0)}°`,
  );
  check('backflip fills Flow', r.flow.flow > 15, `flow ${r.flow.flow.toFixed(0)} / ${FLOW.max}, score ${r.flow.score}`);
}

// 10. Wheelie held on the flat is detected.
{
  const ctx = setup(-28);
  const r = runStunts(ctx, 3.2, (t, b) => {
    if (t < 0.6) return { ...idle, throttle: 1 };
    if (t > 2.8) return { ...idle, throttle: 0.4, pitch: -1 };
    // Balance around ~0.45 rad nose-up.
    const err = 0.45 - b.pose.angle;
    return { ...idle, throttle: 0.7, pitch: Math.max(-1, Math.min(1, err * 4 - b.angularVelocity * 0.6)) };
  });
  const w = r.banked.find((t) => t.parts[0]?.name.startsWith('WHEELIE'));
  check('wheelie detected', !!w && !ctx.bike.crashed, w ? `${w.parts[0].name} = ${w.base} pts` : `banked ${r.banked.length}, crashed ${ctx.bike.crashed}`);
}

// 11. Flow rules: sketchy drains + resets multiplier; crash wipes; nitro spends Flow.
{
  const f = new FlowMeter();
  const clean = (grade: 'perfect' | 'good' | 'sketchy'): TrickResult => ({ kind: 'air', parts: [{ name: 'BACKFLIP', points: 500 }], base: 500, grade, airTime: 1.5, rotation: 6.3, links: true });
  f.addTrick(clean('good'));
  f.addTrick(clean('perfect'));
  const multAfterTwo = f.multiplier;
  const flowBefore = f.flow;
  f.addTrick(clean('sketchy'));
  check('clean landings raise multiplier', multAfterTwo === 2, `×${multAfterTwo}`);
  check('sketchy landing drains Flow + resets multiplier', f.flow < flowBefore && f.multiplier === 1, `flow ${flowBefore.toFixed(0)}→${f.flow.toFixed(0)}, ×${f.multiplier}`);
  f.flow = 60;
  let boosted = 0;
  for (let i = 0; i < 120; i++) boosted += f.step(PHYSICS.timestep, true);
  check('nitro spends Flow', f.flow < 60 - NITRO.drainPerSecond * 0.9 && boosted === 120, `flow 60→${f.flow.toFixed(1)} over 1 s`);
  f.crash();
  check('crash wipes Flow', f.flow === 0 && f.multiplier === 1);
  const empty = new FlowMeter();
  check('no nitro without Flow', empty.step(PHYSICS.timestep, true) === 0);
}

// 12. Nitro makes the bike faster.
{
  const speedAfter = (nitro: boolean) => {
    const ctx = setup(-28);
    const r = runStunts(ctx, 2.5, (_t, _b, flow) => {
      flow.flow = 100; // full tank for the comparison
      return { ...idle, throttle: 1, nitro };
    });
    void r;
    return ctx.bike.speed;
  };
  const plain = speedAfter(false);
  const boosted = speedAfter(true);
  check('nitro raises speed', boosted > plain + 2, `${(plain * 3.6).toFixed(0)} → ${(boosted * 3.6).toFixed(0)} km/h after 2.5 s`);
}

// 14. Crashing out of a flip loses the pending tricks (they are never banked).
{
  const ctx = setup(200);
  const r = runStunts(ctx, 10, (_t, b) => (b.airborne ? { ...idle, pitch: 1 } : { ...idle, throttle: 1 }), () => ctx.bike.crashed !== null);
  const flipBanked = r.banked.some((t) => t.parts.some((p) => p.name.includes('FLIP')));
  check('crash mid-trick loses it', ctx.bike.crashed !== null && r.lost === 1 && !flipBanked && r.flow.flow === 0, `crash ${ctx.bike.crashed}, lost events ${r.lost}`);
}

// 13. Determinism: same inputs → identical run (needed for ghosts / replays later).
{
  const trace = () => {
    const ctx = setup(-10);
    runStunts(ctx, 8, (t, b) => (b.airborne ? { ...idle, throttle: 0.6, pitch: levelToLanding(b) } : { ...idle, throttle: 1, jump: Math.abs(t - 3) < 0.004, nitro: t > 4 && t < 5 }));
    return `${ctx.bike.pose.x},${ctx.bike.pose.y},${ctx.bike.pose.angle}`;
  };
  const a = trace();
  const b = trace();
  check('deterministic for the same inputs', a === b, a === b ? 'bit-identical end pose' : `${a} vs ${b}`);
}

// ---------------------------------------------------------------- Phase 3: levels & progression
{
  const { LEVELS } = await import('../src/gameplay/Levels');
  const { Progress, targetsFor } = await import('../src/gameplay/Progress');
  const { makeTrickPilot, plainPilot, rideLevel } = await import('./pilots');
  const { PROGRESSION } = await import('../src/config/gameConfig');

  // 15-17. Every level: finishable and time star reachable WITHOUT flips; score star needs tricks
  // (a plain rider can't reach it) and is reachable with flips, body tricks and combos.
  for (const l of LEVELS) {
    const layout = l.build();
    const t = targetsFor(l.id);
    const plain = rideLevel(layout, plainPilot);
    check(`${l.name}: finished without flips`, plain.finished, plain.finished ? `${plain.time.toFixed(1)} s` : `crash ${plain.crashed} at x=${plain.x.toFixed(0)}`);
    check(`${l.name}: time star without flips`, plain.finished && plain.time <= t.targetTime, `${plain.time.toFixed(1)} s ≤ ${t.targetTime} s`);
    // Best of: heel clickers only, heel clickers + backflips (a pilot can be unlucky on one level).
    const runs = [rideLevel(layout, makeTrickPilot(-1, false)), rideLevel(layout, makeTrickPilot(-1))].filter((r) => r.finished);
    const best = runs.reduce((a, r) => (r.score > a ? r.score : a), 0);
    check(`${l.name}: score star needs tricks, reachable with them`, best >= t.targetScore && plain.score < t.targetScore, `no tricks ${plain.score}, best trick rider ${best}, target ${t.targetScore}`);
  }

  // 18. Gates never need the score star: 2 stars per earlier level unlocks every level, in order.
  {
    const ok = LEVELS.every((l, i) => PROGRESSION.levels[l.id].starsToUnlock <= 2 * i) && PROGRESSION.levels[LEVELS[0].id].starsToUnlock === 0;
    check('gates passable with finish + time stars', ok, LEVELS.map((l) => PROGRESSION.levels[l.id].starsToUnlock).join(' / '));
  }

  // 19. Progress: stars persist once earned, bests kept, unlocks, survives reload / corrupt data / legacy keys.
  {
    const mem = () => {
      const m = new Map<string, string>();
      return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
    };
    const st = mem();
    const p = new Progress(st);
    const errs: string[] = [];
    if (p.isUnlocked('forest')) errs.push('forest unlocked at start');
    const c = targetsFor('canyon');
    const r1 = p.finish('canyon', c.targetTime - 1, c.targetScore - 1); // finish + time
    if (p.starCount('canyon') !== 2 || !r1.unlocked.includes('forest')) errs.push('2 stars should unlock forest');
    p.finish('canyon', c.targetTime + 5, c.targetScore + 1); // slow, high score
    const rec = p.record('canyon');
    if (p.starCount('canyon') !== 3) errs.push('stars not kept across runs');
    if (rec.bestTime !== c.targetTime - 1 || rec.bestScore !== c.targetScore + 1) errs.push('bests wrong');
    const reloaded = new Progress(st);
    if (reloaded.totalStars !== 3 || reloaded.record('canyon').bestTime !== c.targetTime - 1) errs.push('not persisted');
    const bad = mem();
    bad.m.set(PROGRESSION.storageKey, '{not json');
    if (new Progress(bad).totalStars !== 0) errs.push('corrupt save not handled');
    bad.m.set(PROGRESSION.storageKey, JSON.stringify({ v: 1, levels: { canyon: { stars: 'x', bestTime: -4, bestScore: 'NaN' } } }));
    if (new Progress(bad).record('canyon').bestTime !== null) errs.push('bad fields not rejected');
    const legacy = mem();
    legacy.m.set('srx.best.Canyon Run', String(c.targetTime - 2));
    legacy.m.set('srx.bestScore.Canyon Run', '500');
    const lp = new Progress(legacy);
    if (lp.starCount('canyon') !== 2 || lp.record('canyon').bestScore !== 500 || legacy.m.has('srx.best.Canyon Run')) errs.push('legacy migration');
    check('progress rules + saving', errs.length === 0, errs.join('; ') || 'stars kept, bests, unlock, reload, corrupt, legacy keys');
  }
}

// ---------------------------------------------------------------- Phase 4: ghosts
{
  const { LEVELS } = await import('../src/gameplay/Levels');
  const G = await import('../src/gameplay/Ghost');
  const { GHOST } = await import('../src/config/gameConfig');
  const { makeFlipPilot, setupLevel } = await import('./pilots');
  const ids = LEVELS.map((l) => l.id);

  /** Ride a level with the flip pilot while recording, exactly as Game does (sample per physics step). */
  const recordRun = (id: string) => {
    const def = LEVELS.find((l) => l.id === id)!;
    const layout = def.build();
    const ctx = setupLevel(layout);
    const pilot = makeFlipPilot();
    const rec = new G.GhostRecorder(1 / PHYSICS.timestep);
    const src = () => ({ x: ctx.bike.pose.x, y: ctx.bike.pose.y, angle: ctx.bike.pose.angle, rear: ctx.bike.wheels[0].length, front: ctx.bike.wheels[1].length, lean: 0 });
    const truth: Array<{ t: number; x: number; y: number }> = [];
    let t = 0;
    rec.reset(0, src());
    for (let i = 0; i < 150 / PHYSICS.timestep; i++) {
      const c = pilot(ctx.bike, layout);
      ctx.bike.step({ ...c, boost: 0 });
      ctx.physics.step();
      ctx.bike.postStep();
      t += PHYSICS.timestep;
      rec.step(t, src());
      if (i % 7 === 0) truth.push({ t, x: ctx.bike.pose.x, y: ctx.bike.pose.y });
      if (ctx.bike.pose.x >= layout.finishX || ctx.bike.crashed) break;
    }
    return { ghost: rec.finish(t, src(), id, 'Ana <b>', 12345), truth, layout };
  };

  // 42. Round trip: encode → decode gives the same run (within quantisation) on every level; codes stay small.
  {
    const errs: string[] = [];
    const sizes: string[] = [];
    let worst = 0;
    for (const id of ids) {
      const { ghost } = recordRun(id);
      if (!ghost) {
        errs.push(`${id}: no ghost`);
        continue;
      }
      const code = await G.encodeGhost(ghost);
      const back = await G.decodeGhost(G.ghostLink('https://example.test/play/?x=1#old', code), ids);
      sizes.push(`${id} ${(code.length / 1024).toFixed(1)}K`);
      if (code.length > 6000) errs.push(`${id} code ${code.length} chars`);
      if (back.frames.length !== ghost.frames.length || back.level !== id || back.score !== 12345 || Math.abs(back.time - ghost.time) > 0.001) errs.push(`${id} header/frames`);
      if (back.name !== 'ANA B') errs.push(`name "${back.name}"`);
      for (let i = 0; i < back.frames.length; i++) {
        const a = ghost.frames[i];
        const b = back.frames[i];
        worst = Math.max(worst, Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.angle - b.angle) / 10, Math.abs(a.rear - b.rear));
      }
    }
    if (worst > 0.006) errs.push(`max error ${worst.toFixed(4)}`);
    check('ghost codec round trip, all levels', errs.length === 0, errs.join('; ') || `${sizes.join(', ')}; max error ${(worst * 1000).toFixed(1)} mm`);
  }

  // 43. Playback follows the real ride: between samples the ghost stays within a few cm of the true path.
  {
    const { ghost, truth } = recordRun('canyon');
    const track = new G.GhostTrack(ghost!);
    const f = G.newFrame();
    let worst = 0;
    for (const p of truth) {
      track.sample(p.t, f);
      worst = Math.max(worst, Math.hypot(f.x - p.x, f.y - p.y));
    }
    const flips = Math.abs(ghost!.frames[ghost!.frames.length - 1].angle - ghost!.frames[0].angle) / (Math.PI * 2);
    // 20 Hz samples: worst case is the instant of a landing kink (a few ms of travel).
    check('ghost playback matches the ride', worst < 0.12 && flips > 0.8, `max ${(worst * 100).toFixed(1)} cm off the true path at ${truth.length} points; angle unwrapped through ${flips.toFixed(1)} turns`);
  }

  // 44. Crash + respawn: same-time frames teleport; splits read the first crossing.
  {
    const s = (x: number) => ({ x, y: 0, angle: 0, rear: 0.5, front: 0.9, lean: 0 });
    const rec = new G.GhostRecorder(120);
    rec.reset(0, s(0));
    let t = 0;
    let x = 0;
    for (let i = 0; i < 240; i++) ((t += 1 / 120), (x += 0.1), rec.step(t, s(x))); // 2 s, 24 m
    rec.cut(t, s(x)); // crash at x=24
    rec.cut(t, s(10)); // respawn at checkpoint x=10, clock stopped
    for (let i = 0; i < 240; i++) ((t += 1 / 120), (x = 10 + (i + 1) * 0.1), rec.step(t, s(x)));
    const g = rec.finish(t, s(x), 'canyon', 'x', 0)!;
    const tr = new G.GhostTrack(g);
    const f = G.newFrame();
    const before = tr.sample(2 - 1e-6, f).x;
    const after = tr.sample(2 + 1e-6, f).x;
    const split = tr.timeAtX(12);
    const errs: string[] = [];
    if (Math.abs(before - 24) > 0.05) errs.push(`before ${before}`);
    if (Math.abs(after - 10) > 0.05) errs.push(`after ${after}`);
    if (split === null || Math.abs(split - 1.0) > 0.01) errs.push(`split ${split}`);
    if (tr.timeAtX(1000) !== null) errs.push('never-reached x should be null');
    check('crash + respawn teleport, splits', errs.length === 0, errs.join('; ') || `ghost jumps 24 m → 10 m at t=2 s; reaches 12 m at ${split!.toFixed(2)} s`);
  }

  // 45. Damaged, foreign or hostile codes are rejected cleanly (never throw anything but GhostError).
  {
    const { ghost } = recordRun('canyon');
    const good = await G.encodeGhost(ghost!);
    const raw = G.packGhost(ghost!);
    const rawCode = G.toBase64Url(new Uint8Array([0, ...raw]));
    const wrongVer = raw.slice();
    wrongVer[2] = 99;
    const bad: Array<[string, string]> = [
      ['empty', ''],
      ['garbage', 'hello world!'],
      ['truncated', good.slice(0, good.length >> 1)],
      ['flipped chars', good.slice(0, 40) + (good[40] === 'A' ? 'B' : 'A') + good.slice(41)],
      ['wrong version', G.toBase64Url(new Uint8Array([0, ...wrongVer]))],
      ['unknown level', await G.encodeGhost({ ...ghost!, level: 'moon' })],
      ['bad mode byte', G.toBase64Url(new Uint8Array([7, ...raw]))],
      ['too long', 'A'.repeat(GHOST.maxCodeLength + 1)],
      ['trailing bytes', G.toBase64Url(new Uint8Array([0, ...raw, 0]))],
    ];
    const errs: string[] = [];
    for (const [label, code] of bad) {
      try {
        await G.decodeGhost(code, ids);
        errs.push(`${label} accepted`);
      } catch (e) {
        if (!(e instanceof G.GhostError)) errs.push(`${label}: ${(e as Error).message}`);
      }
    }
    // Random bytes: must never crash the decoder with anything but a GhostError.
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (let k = 0; k < 300; k++) {
      const len = 1 + Math.floor(rnd() * 200);
      const b = new Uint8Array(len).map(() => Math.floor(rnd() * 256));
      if (k % 3 === 0) b[0] = 0;
      try {
        await G.decodeGhost(G.toBase64Url(b), ids);
      } catch (e) {
        if (!(e instanceof G.GhostError)) errs.push(`random #${k}: ${(e as Error).message}`);
      }
    }
    const rawOk = (await G.decodeGhost(rawCode, ids)).frames.length === ghost!.frames.length;
    if (!rawOk) errs.push('uncompressed code not readable');
    check('bad ghost codes rejected', errs.length === 0, errs.slice(0, 4).join('; ') || `${bad.length} bad codes + 300 random rejected; uncompressed codes still read`);
  }

  // 46. Saved ghosts: only a faster run replaces the best; name/on-off persist; broken storage is harmless.
  {
    const m = new Map<string, string>();
    const st = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
    const gs = new G.GhostStore(st);
    const errs: string[] = [];
    if (!gs.offer('canyon', 30, 'A') || gs.offer('canyon', 31, 'B') || !gs.offer('canyon', 29, 'C') || gs.best('canyon')?.code !== 'C') errs.push('best rule');
    gs.name = '  zoë the <great> rider ';
    if (new G.GhostStore(st).name !== 'ZOË THE GREA') errs.push(`name ${new G.GhostStore(st).name}`);
    gs.enabled = false;
    if (new G.GhostStore(st).enabled) errs.push('enabled not saved');
    m.set(GHOST.storagePrefix + 'forest', '{oops');
    if (gs.best('forest') !== null) errs.push('corrupt entry');
    const broken = new G.GhostStore({ getItem: () => { throw new Error('x'); }, setItem: () => { throw new Error('quota'); }, removeItem: () => {} });
    if (broken.offer('canyon', 1, 'A') || broken.best('canyon') !== null || broken.name !== GHOST.defaultName || !broken.enabled) errs.push('broken storage');
    check('saved ghosts', errs.length === 0, errs.join('; ') || 'faster replaces, slower kept out, name cleaned, corrupt/blocked storage ignored');
  }
}

// ---------------------------------------------------------------- Stunts: body tricks + combos
{
  const { StuntTracker, BODY_KINDS } = await import('../src/gameplay/StuntTracker');
  const { Combo, comboBonus } = await import('../src/gameplay/Combo');
  const { COMBO, STUNTS, GHOST } = await import('../src/config/gameConfig');
  const { LEVELS } = await import('../src/gameplay/Levels');
  const G = await import('../src/gameplay/Ghost');
  const { makeTrickPilot, rideLevel, setupLevel, idle } = await import('./pilots');
  const dt = PHYSICS.timestep;

  /**
   * A scripted jump on a fake bike: `air` s in the air, JUMP held from `pressAt` for `holdFor` s with
   * `lean`, then a clean landing and `after` s on the ground. Returns what the tracker reported.
   */
  const jump = (o: { air: number; pressAt?: number; holdFor?: number; lean?: number; rotation?: number; after?: number }) => {
    const tr = new StuntTracker();
    tr.clearCurrent(0);
    const bike = { airborne: false, airTime: 0, crashed: null as unknown, speed: 15, pose: { angle: 0 }, rear: { grounded: true }, front: { grounded: true } };
    const banked: any[] = [];
    let bail = false;
    let lost: any = null;
    let minControl = 1;
    const n = Math.round(o.air / dt);
    const press = o.pressAt ?? 0.05;
    for (let i = 0; i <= n + Math.round((o.after ?? 0.5) / dt); i++) {
      const t = i * dt;
      const inAir = i < n;
      bike.rear.grounded = bike.front.grounded = !inAir;
      bike.airborne = inAir && t > 0.02;
      bike.airTime = inAir ? t : 0;
      bike.pose.angle = inAir ? ((o.rotation ?? 0) * t) / o.air : 0;
      const ev = i === n ? { landed: { impact: 2, airTime: o.air, angleError: 0, groundAngle: 0, wheelsDown: 2 } } : {};
      const held = o.holdFor !== undefined && t >= press && t < press + o.holdFor;
      const r = tr.step(bike as any, ev as any, dt, { trickHeld: held, lean: o.lean ?? 0 });
      minControl = Math.min(minControl, tr.airControl);
      banked.push(...r.banked);
      if (r.bail) {
        bail = true;
        lost = r.lost;
        break;
      }
    }
    return { banked, bail, lost, minControl, names: banked.flatMap((b) => b.parts.map((p: any) => p.name)) };
  };

  // 47. Body tricks: lean at the press picks the trick, points grow with the hold, a quick tap scores nothing.
  {
    const errs: string[] = [];
    const kinds: Array<[number, string]> = [[0, 'NO-HANDER'], [1, 'SUPERMAN'], [-1, 'HEEL CLICKER']];
    for (const [lean, name] of kinds) {
      const r = jump({ air: 1.4, holdFor: 0.6, lean });
      if (r.bail || !r.names.includes(name)) errs.push(`${name}: got ${r.names.join('+') || 'nothing'}${r.bail ? ' (bail)' : ''}`);
    }
    const short = jump({ air: 1.4, holdFor: 0.4 });
    const long = jump({ air: 1.6, holdFor: 0.8 });
    const pts = (r: ReturnType<typeof jump>) => r.banked.flatMap((b) => b.parts).find((p: any) => p.name === 'NO-HANDER')?.points ?? 0;
    if (!(pts(long) > pts(short) && pts(short) > 0)) errs.push(`hold scaling ${pts(short)} → ${pts(long)}`);
    const tap = jump({ air: 1.2, holdFor: 0.05 });
    if (tap.names.some((x: string) => x.includes('NO-HANDER')) || tap.bail) errs.push('a tap scored or bailed');
    if (Math.abs(long.minControl - STUNTS.bodyAirControl) > 1e-9) errs.push(`air control ${long.minControl}`);
    const ground = jump({ air: 0.01, pressAt: 0, holdFor: 1 });
    if (ground.names.length || ground.bail) errs.push('trick started on the ground');
    check('body tricks: pick, hold, points', errs.length === 0, errs.join('; ') || `no-hander ${pts(short)} → ${pts(long)} pts with a longer hold; air spin ×${STUNTS.bodyAirControl} mid-trick`);
  }

  // 48. Landing mid-trick is a bail (tricks lost); letting go in time lands it; one trick + a flip = one name.
  {
    const errs: string[] = [];
    const late = jump({ air: 1.0, holdFor: 2, rotation: 2 * Math.PI });
    if (!late.bail || !late.lost?.some((p: any) => p.name.includes('NO-HANDER'))) errs.push(`still held at touchdown: bail ${late.bail}, lost ${late.lost?.map((p: any) => p.name)}`);
    // Released just early enough: rider is mostly back on (≤ bailAmount) at touchdown.
    const close = jump({ air: 1.0, pressAt: 0.05, holdFor: 1.0 - 0.05 - STUNTS.bodyReturnTime * (1 - STUNTS.bailAmount) - 0.02 });
    if (close.bail || !close.names.includes('NO-HANDER')) errs.push(`late release should land: ${close.names.join('+')} bail ${close.bail}`);
    const combo = jump({ air: 1.5, holdFor: 0.5, lean: 1, rotation: 2 * Math.PI });
    if (!combo.names.includes('SUPERMAN BACKFLIP')) errs.push(`named ${combo.names.join(' + ')}`);
    // In the real physics: a rider who never lets go bails on the first real jump.
    const layout = LEVELS[0].build();
    const ctx = setupLevel(layout);
    const tr = new StuntTracker();
    tr.clearCurrent(ctx.bike.pose.angle);
    let wasOff = false;
    let held = false;
    let bailed = false;
    for (let i = 0; i < 20 / dt && !ctx.bike.crashed; i++) {
      const off = ctx.bike.airborne;
      if (off && !wasOff) held = false; // release, then press again in the air
      else if (off) held = true;
      wasOff = off;
      const pre = ctx.bike.step({ ...idle, throttle: off ? 0.6 : 1, airControl: tr.airControl });
      ctx.physics.step();
      const post = ctx.bike.postStep();
      const r = tr.step(ctx.bike, { ...pre, ...post }, dt, { trickHeld: held, lean: 0 });
      if (r.bail) {
        ctx.bike.crash('bail');
        bailed = true;
      }
    }
    if (!bailed || ctx.bike.crashed !== 'bail') errs.push(`never-let-go rider: crashed ${ctx.bike.crashed}`);
    check('bail when landing mid-trick', errs.length === 0, errs.join('; ') || `held → bail (tricks lost); released in time → landed; "SUPERMAN BACKFLIP"; real bike bails at x=${ctx.bike.pose.x.toFixed(0)}`);
  }

  // 49. Combos: real tricks link, plain AIR doesn't, window waits while busy, bonus math, sketchy/crash end it.
  {
    const errs: string[] = [];
    const c = new Combo();
    c.add(500);
    c.add(100, false); // plain AIR: no link, window untouched
    if (c.links !== 1 || c.points !== 500) errs.push('plain AIR linked');
    for (let i = 0; i < 10 / dt; i++) if (c.step(dt, true)) errs.push('expired while busy');
    if (c.links !== 1) errs.push('busy window ran');
    c.add(700);
    let paid = null;
    let t = 0;
    while (!paid && t < 5) {
      paid = c.step(dt, false);
      t += dt;
    }
    if (!paid || paid.links !== 2 || paid.bonus !== Math.round(1200 * COMBO.bonusPerLink) || Math.abs(t - COMBO.window) > 2 * dt) errs.push(`payout ${JSON.stringify(paid)} after ${t.toFixed(2)} s`);
    if (comboBonus(1, 999) !== 0 || comboBonus(50, 1000) !== Math.round(1000 * COMBO.maxBonus)) errs.push('bonus limits');
    c.add(100);
    c.add(100);
    if (!c.break() || c.active) errs.push('break');
    // A real ride: the trick rider chains tricks on Pine Valley and the bonus is in its score.
    const r = rideLevel(LEVELS[1].build(), makeTrickPilot(0));
    const best = r.combos.reduce((a, x) => Math.max(a, x.links), 0);
    if (!r.finished || best < 3 || !r.combos.every((x) => x.bonus > 0)) errs.push(`ride: finished ${r.finished}, combos ${JSON.stringify(r.combos)}`);
    check('combo chains', errs.length === 0, errs.join('; ') || `×2 pays ${COMBO.bonusPerLink * 100}% after ${COMBO.window} s idle; ${LEVELS[1].name} ride: combos ${r.combos.map((x) => `×${x.links} +${x.bonus}`).join(', ')}`);
  }

  // 50. Determinism with body tricks + combos: two identical rides score identically.
  {
    const a = rideLevel(LEVELS[1].build(), makeTrickPilot(1));
    const b = rideLevel(LEVELS[1].build(), makeTrickPilot(1));
    check('deterministic with body tricks', a.score === b.score && a.time === b.time && a.x === b.x, `${a.score} / ${b.score} pts, ${a.time.toFixed(3)} / ${b.time.toFixed(3)} s`);
  }

  // 51. Ghosts carry the trick pose (codec v2); version-1 codes still play; unknown versions rejected.
  {
    const errs: string[] = [];
    const frames = Array.from({ length: 40 }, (_, i) => ({ t: i * 0.05, x: i, y: 0, angle: 0, rear: 0.3, front: 0.3, lean: 0, trick: i >= 10 && i < 20 ? 2 : 0, trickAmount: i >= 10 && i < 20 ? Math.min(1, (i - 9) / 4) : 0 }));
    const ghost = { level: 'canyon', name: 'ANA', time: frames[39].t, score: 1, frames };
    const back = await G.decodeGhost(await G.encodeGhost(ghost), LEVELS.map((l) => l.id));
    const worst = back.frames.reduce((m, f, i) => Math.max(m, f.trick !== frames[i].trick ? 9 : Math.abs(f.trickAmount - frames[i].trickAmount)), 0);
    if (worst > 0.006) errs.push(`trick pose error ${worst}`);
    const mid = G.newFrame();
    new G.GhostTrack(back).sample(0.5 + 0.025, mid); // between frames 10 and 11
    if (mid.trick !== BODY_KINDS.indexOf('superman') + 1 || !(mid.trickAmount > 0.25 && mid.trickAmount < 0.5)) errs.push(`interpolated ${mid.trick} ${mid.trickAmount}`);
    const v = GHOST.version;
    (GHOST as { version: number }).version = 1;
    const v1 = await G.encodeGhost(ghost);
    (GHOST as { version: number }).version = 3;
    let v3: string | null = null;
    try {
      v3 = await G.encodeGhost(ghost);
    } catch {
      v3 = null; // can't even write it: fine
    }
    (GHOST as { version: number }).version = v;
    const old = await G.decodeGhost(v1);
    if (old.frames.length !== 40 || old.frames.some((f) => f.trick !== 0)) errs.push('v1 code not read as plain riding');
    if (v3) {
      try {
        await G.decodeGhost(v3);
        errs.push('version 3 accepted');
      } catch (e) {
        if (!(e instanceof G.GhostError)) errs.push('version 3: wrong error');
      }
    }
    check('ghosts show body tricks', errs.length === 0, errs.join('; ') || `trick pose round trip ≤ 0.6%, interpolates, v1 codes still play, unknown versions rejected`);
  }
}

// ---------------------------------------------------------------- Smoothness: automatic resolution
{
  const { AdaptiveResolution } = await import('../src/core/AdaptiveResolution');
  const { RENDER } = await import('../src/config/gameConfig');
  const a = RENDER.adaptive;
  // 52. Steady frames keep full resolution; dropped frames lower it; it climbs back, but not straight
  //     to the scale that was too slow; works on 60 and 120 Hz; hitches/tab switches are ignored.
  {
    const errs: string[] = [];
    const feed = (r: InstanceType<typeof AdaptiveResolution>, n: number, ms: (i: number) => number) => {
      const changes: number[] = [];
      for (let i = 0; i < n; i++) {
        const c = r.sample(ms(i));
        if (c !== null) changes.push(c);
      }
      return changes;
    };
    for (const hz of [60, 120]) {
      const frame = 1000 / hz;
      const r = new AdaptiveResolution();
      if (feed(r, 600, () => frame).length || r.scale !== 1) errs.push(`${hz} Hz: steady frames changed the scale`);
      if (Math.abs(r.refresh - frame) > 0.5) errs.push(`${hz} Hz: refresh ${r.refresh.toFixed(1)} ms`);
      // Every 4th frame misses a refresh (GPU-bound): scale must drop.
      const down = feed(r, a.windowFrames * 6, (i) => (i % 4 === 0 ? frame * 2 : frame));
      if (!down.length || r.scale >= 1 || r.scale < a.minScale) errs.push(`${hz} Hz: no drop (${down.join(',')})`);
      const low = r.scale;
      // Clean again: climbs back, but stays below the scale that was too slow (until the ceiling relaxes).
      feed(r, a.windowFrames * a.goodWindowsToRise * 3, () => frame);
      if (!(r.scale > low)) errs.push(`${hz} Hz: did not recover from ${low}`);
      if (r.scale >= 1) errs.push(`${hz} Hz: jumped straight back to 1`);
    }
    const r = new AdaptiveResolution();
    feed(r, a.windowFrames * 10, (i) => (i % 3 === 0 ? 400 : 1000 / 60)); // tab switches / long hitches only
    if (r.scale !== 1) errs.push('hitches over 250 ms lowered the scale');
    const floor = new AdaptiveResolution();
    feed(floor, a.windowFrames * 60, (i) => (i < 120 ? 1000 / 60 : 50)); // hopeless device
    if (floor.scale !== a.minScale) errs.push(`floor ${floor.scale}`);
    check('automatic resolution', errs.length === 0, errs.join('; ') || `drops on missed frames (60/120 Hz), recovers below the failing scale, floor ×${a.minScale}, ignores tab switches`);
  }
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll physics checks passed');
process.exit(failures ? 1 : 0);
