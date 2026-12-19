import { BIKE, NITRO, PHYSICS, type WheelConfig } from '../config/gameConfig';
import { GROUPS, RAPIER, type PhysicsWorld } from '../physics/PhysicsWorld';
import { angleDiff, clamp, rotate2, type Vec2 } from '../utils/math';

/**
 * Motorcycle simulation.
 *
 * Model: one dynamic rigid body (frame + engine + rider mass) constrained to the track plane
 * (translation in X/Y, rotation about Z only). Each wheel is a *shape-cast suspension*:
 * every physics step a sphere the size of the tyre is swept from the suspension mount along
 * the suspension axis. Where it touches ground we get the spring compression, and apply
 *   - a progressive spring + damper force along the suspension axis at the mount, and
 *   - tyre forces (drive, braking, rolling resistance) along the ground tangent at the contact
 *     patch, limited by grip × normal load.
 * Because forces are applied at real points, weight transfer, wheelies, nose-dives and pitch on
 * landings all emerge from the physics instead of being faked.
 * Small "bump-stop" ball colliders sit where the wheels are at full compression, so hard
 * landings and walls are still caught by Rapier's solver.
 */

export interface BikeControls {
  throttle: number; // 0..1
  brake: number; // 0..1
  /** +1 = lean back (nose up), -1 = lean forward (nose down). */
  pitch: number;
  jump: boolean; // edge-triggered by the controller
  /** 0..1 nitro thrust (Flow is spent by gameplay code; physics only applies the force). */
  boost?: number;
  /** 0..1 air spin authority (a rider busy with a body trick has less); default 1. */
  airControl?: number;
}

export interface WheelState {
  cfg: WheelConfig;
  /** Current mount→wheel-centre distance (rest length when unloaded). */
  length: number;
  compression: number;
  grounded: boolean;
  contact: Vec2;
  normal: Vec2;
  /** Accumulated wheel rotation (radians) for rendering. */
  spin: number;
  spinRate: number;
  load: number;
}

export interface BikePose {
  x: number;
  y: number;
  angle: number;
}

export type CrashReason = 'head' | 'fell' | 'bail';

export interface BikeEvents {
  landed?: {
    impact: number;
    airTime: number;
    /** Bike angle minus the slope it landed on (radians, + = nose too high). */
    angleError: number;
    /** Slope angle of the ground under the wheel(s) that touched down. */
    groundAngle: number;
    /** How many wheels touched down on the landing step. */
    wheelsDown: number;
  };
  jumped?: boolean;
  crashed?: CrashReason;
}

const tmp: Vec2 = { x: 0, y: 0 };
const tmp2: Vec2 = { x: 0, y: 0 };

export class MotorcyclePhysics {
  readonly body: RAPIER.RigidBody;
  readonly wheels: [WheelState, WheelState];
  readonly prevPose: BikePose = { x: 0, y: 0, angle: 0 };
  readonly pose: BikePose = { x: 0, y: 0, angle: 0 };

  airborne = false;
  airTime = 0;
  crashed: CrashReason | null = null;
  /** Lowest y before a fall counts as a crash. */
  fallY = -100;

  private readonly physics: PhysicsWorld;
  private readonly wheelShape: RAPIER.Ball;
  private jumpCooldown = 0;
  private groundedTimer = 0;
  private lastVerticalSpeed = 0;
  private events: BikeEvents = {};

  constructor(physics: PhysicsWorld, spawn: Vec2) {
    this.physics = physics;
    const R = physics.R;
    const world = physics.world;

    const bodyDesc = R.RigidBodyDesc.dynamic()
      .setTranslation(spawn.x, spawn.y, 0)
      .enabledTranslations(true, true, false)
      .enabledRotations(false, false, true)
      .setCcdEnabled(true)
      .setCanSleep(false)
      .setAdditionalMassProperties(
        BIKE.mass,
        { x: BIKE.centerOfMass.x, y: BIKE.centerOfMass.y, z: 0 },
        { x: BIKE.pitchInertia, y: BIKE.pitchInertia, z: BIKE.pitchInertia },
        { x: 0, y: 0, z: 0, w: 1 },
      );
    this.body = world.createRigidBody(bodyDesc);

    // Frame / engine block. Mass comes from additional mass properties, so colliders are density 0.
    const frame = R.ColliderDesc.cuboid(0.55, 0.2, 0.18)
      .setTranslation(0.0, 0.12, 0)
      .setDensity(0)
      .setFriction(0.6)
      .setRestitution(0.05)
      .setCollisionGroups(GROUPS.bike)
      .setSolverGroups(GROUPS.bike);
    world.createCollider(frame, this.body);

    // Bump stops at full suspension compression.
    for (const cfg of [BIKE.rear, BIKE.front]) {
      const d = cfg.restLength - cfg.travel;
      const stop = R.ColliderDesc.ball(cfg.radius * 0.88)
        .setTranslation(cfg.mount.x + cfg.axis.x * d, cfg.mount.y + cfg.axis.y * d, 0)
        .setDensity(0)
        .setFriction(0.35)
        .setRestitution(0)
        .setCollisionGroups(GROUPS.bike)
        .setSolverGroups(GROUPS.bike);
      world.createCollider(stop, this.body);
    }

    this.wheelShape = new R.Ball(BIKE.rear.radius);
    const mk = (cfg: WheelConfig): WheelState => ({
      cfg,
      length: cfg.restLength,
      compression: 0,
      grounded: false,
      contact: { x: 0, y: 0 },
      normal: { x: 0, y: 1 },
      spin: 0,
      spinRate: 0,
      load: 0,
    });
    this.wheels = [mk(BIKE.rear), mk(BIKE.front)];
    this.readPose(this.pose);
    this.readPose(this.prevPose);
  }

  get rear() {
    return this.wheels[0];
  }
  get front() {
    return this.wheels[1];
  }

  /** Forward speed in m/s (signed, along the bike's heading on the ground plane). */
  get speed(): number {
    const v = this.body.linvel();
    return Math.hypot(v.x, v.y) * Math.sign(v.x || 1);
  }

  get velocity(): Vec2 {
    const v = this.body.linvel();
    return { x: v.x, y: v.y };
  }

  get angularVelocity(): number {
    return this.body.angvel().z;
  }

  /** Reset to a standing start at `spawn` (ground contact height already accounted for). */
  reset(spawn: Vec2) {
    this.body.setTranslation({ x: spawn.x, y: spawn.y, z: 0 }, true);
    this.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.body.resetForces(true);
    this.body.resetTorques(true);
    for (const w of this.wheels) {
      w.length = w.cfg.restLength;
      w.compression = 0;
      w.grounded = false;
      w.spinRate = 0;
    }
    this.crashed = null;
    this.airborne = false;
    this.airTime = 0;
    this.jumpCooldown = 0;
    this.groundedTimer = 0;
    this.readPose(this.pose);
    this.readPose(this.prevPose);
  }

  /** Height of the body origin above the ground when standing on level ground (approx. with static sag). */
  static standingHeight(): number {
    return BIKE.rear.radius - (BIKE.rear.mount.y - BIKE.rear.restLength) - 0.04;
  }

  /** Advance one fixed step. Returns events that happened during the step. */
  step(controls: BikeControls): BikeEvents {
    const dt = PHYSICS.timestep;
    this.events = {};
    this.copyPose(this.pose, this.prevPose);

    const body = this.body;
    body.resetForces(false);
    body.resetTorques(false);

    const c = this.crashed ? { throttle: 0, brake: 0, pitch: 0, jump: false } : controls;
    const pos = body.translation();
    const rot = body.rotation();
    const angle = 2 * Math.atan2(rot.z, rot.w);
    const lin = body.linvel();
    const omega = body.angvel().z;

    let anyGrounded = false;
    for (let i = 0; i < 2; i++) {
      const grounded = this.updateWheel(this.wheels[i], i === 0, pos, angle, lin, omega, c, dt);
      anyGrounded = anyGrounded || grounded;
    }

    // Rider weight shift / air control.
    if (!this.crashed) {
      if (anyGrounded) {
        body.addTorque({ x: 0, y: 0, z: c.pitch * BIKE.groundLeanTorque }, true);
      } else {
        const target = c.pitch * BIKE.airSpinRate * (controls.airControl ?? 1);
        let delta: number;
        if (c.pitch !== 0) {
          delta = (target - omega) * Math.min(1, BIKE.airSpinResponse * dt);
        } else {
          delta = -omega * Math.min(1, BIKE.airAngularDamping * dt);
        }
        // Convert desired angular-velocity change to a torque impulse.
        body.applyTorqueImpulse({ x: 0, y: 0, z: delta * BIKE.pitchInertia }, true);
      }
    }

    // Nitro: thrust along the bike's heading through the centre of mass (no pitch torque),
    // fading out towards a raised top speed.
    const boost = c.boost ?? 0;
    if (boost > 0 && !this.crashed) {
      const hx = Math.cos(angle);
      const hy = Math.sin(angle);
      const along = lin.x * hx + lin.y * hy;
      const ratio = clamp(along / (BIKE.topSpeed + NITRO.extraTopSpeed), 0, 1);
      const f = boost * NITRO.thrust * (1 - ratio * ratio);
      body.addForce({ x: hx * f, y: hy * f, z: 0 }, true);
    }

    // Aerodynamic drag.
    const sp = Math.hypot(lin.x, lin.y);
    if (sp > 0.01) {
      const f = BIKE.airDrag * sp;
      body.addForce({ x: -lin.x * f, y: -lin.y * f, z: 0 }, true);
    }

    // Bunny hop.
    this.jumpCooldown = Math.max(0, this.jumpCooldown - dt);
    if (c.jump && anyGrounded && this.jumpCooldown === 0 && !this.crashed) {
      const up = rotate2({ x: 0, y: 1 }, angle, tmp);
      const j = BIKE.jumpImpulse;
      body.applyImpulse({ x: up.x * j * 0.35, y: Math.max(0.6, up.y) * j, z: 0 }, true);
      this.jumpCooldown = BIKE.jumpCooldown;
      this.events.jumped = true;
    }

    // Airborne bookkeeping (small grace period so bumps don't count as jumps).
    if (anyGrounded) {
      if (this.airborne && this.airTime > 0.25) {
        // Slope under the wheel(s) that touched: average their ground normals.
        let nx = 0;
        let ny = 0;
        let down = 0;
        for (const w of this.wheels) {
          if (!w.grounded) continue;
          nx += w.normal.x;
          ny += w.normal.y;
          down++;
        }
        const groundAngle = Math.atan2(-nx, ny);
        this.events.landed = {
          impact: Math.max(0, -this.lastVerticalSpeed),
          airTime: this.airTime,
          angleError: angleDiff(angle, groundAngle),
          groundAngle,
          wheelsDown: down,
        };
      }
      this.groundedTimer = 0;
      this.airborne = false;
      this.airTime = 0;
    } else {
      this.groundedTimer += dt;
      if (this.groundedTimer > 0.08) this.airborne = true;
      if (this.airborne) this.airTime += dt;
      this.lastVerticalSpeed = lin.y;
    }
    return this.events;
  }

  /** Call after the world has stepped: updates pose and checks for crashes. */
  postStep(): BikeEvents {
    this.readPose(this.pose);
    if (!this.crashed) {
      const p = this.pose;
      for (const probe of BIKE.crashProbes) {
        rotate2(probe, p.angle, tmp2);
        if (this.physics.pointTouchesGround(p.x + tmp2.x, p.y + tmp2.y, 0, BIKE.crashProbeRadius)) {
          this.crash('head');
          break;
        }
      }
      if (!this.crashed && p.y < this.fallY) this.crash('fell');
    }
    return this.events;
  }

  crash(reason: CrashReason) {
    if (this.crashed) return;
    this.crashed = reason;
    this.events.crashed = reason;
    // Let the bike tumble a little more freely once the rider is off.
    this.body.setAngularDamping(0.3);
  }

  /** World position of a bike-local point at the current (or interpolated) pose. */
  localToWorld(p: Vec2, pose: BikePose, out: Vec2 = { x: 0, y: 0 }): Vec2 {
    rotate2(p, pose.angle, out);
    out.x += pose.x;
    out.y += pose.y;
    return out;
  }

  private updateWheel(
    w: WheelState,
    isRear: boolean,
    pos: { x: number; y: number },
    angle: number,
    lin: { x: number; y: number },
    omega: number,
    c: BikeControls,
    dt: number,
  ): boolean {
    const cfg = w.cfg;
    const mount = rotate2(cfg.mount, angle, { x: 0, y: 0 });
    mount.x += pos.x;
    mount.y += pos.y;
    const dir = rotate2(cfg.axis, angle, { x: 0, y: 0 });

    const hit = this.physics.world.castShape(
      { x: mount.x, y: mount.y, z: 0 },
      { x: 0, y: 0, z: 0, w: 1 },
      { x: dir.x, y: dir.y, z: 0 },
      this.wheelShape,
      0,
      cfg.restLength,
      true,
      undefined,
      GROUPS.queryGround,
      undefined,
      this.body,
    );

    const prevCompression = w.compression;
    if (!hit) {
      w.grounded = false;
      w.compression = 0;
      w.length = cfg.restLength;
      w.load = 0;
      // Free-spinning wheel: rear spins up with throttle, both slowly lose speed.
      if (isRear && c.throttle > 0) w.spinRate += (60 - w.spinRate) * Math.min(1, 2.5 * dt) * c.throttle;
      w.spinRate *= c.brake > 0 ? 0.9 : 0.997;
      w.spin += w.spinRate * dt;
      return false;
    }

    const dist = hit.time_of_impact;
    // Only a wheel whose suspension points *into* the ground can push. When the bike is upside
    // down or sideways the cast still touches ground, but that is the frame's job (colliders).
    const nX = hit.normal1.x;
    const nY = hit.normal1.y;
    if (dir.x * nX + dir.y * nY > -0.25) {
      w.grounded = false;
      w.compression = 0;
      w.length = cfg.restLength;
      w.load = 0;
      return false;
    }
    w.grounded = true;
    w.length = dist;
    w.compression = cfg.restLength - dist;
    w.normal.x = hit.normal1.x;
    w.normal.y = hit.normal1.y;
    const nl = Math.hypot(w.normal.x, w.normal.y) || 1;
    w.normal.x /= nl;
    w.normal.y /= nl;

    // Wheel centre and contact patch.
    const cx = mount.x + dir.x * dist;
    const cy = mount.y + dir.y * dist;
    w.contact.x = cx - w.normal.x * cfg.radius;
    w.contact.y = cy - w.normal.y * cfg.radius;

    // Spring + damper along the suspension axis.
    const comp = w.compression;
    const compVel = (comp - prevCompression) / dt;
    let spring = cfg.stiffness * comp + cfg.progressive * comp * comp * comp + cfg.damping * compVel;
    if (comp > cfg.travel) spring += cfg.stiffness * 8 * (comp - cfg.travel);
    spring = clamp(spring, 0, 60000);
    const body = this.body;

    // The ground can only push along its normal. The (possibly raked) suspension converts that
    // into its axial spring force, so the normal load is spring / cos(angle between axis and normal).
    // Applying it along the normal (line of action through the contact patch and wheel centre)
    // keeps a raked fork from "pushing" the bike backwards.
    const cosA = Math.max(0.35, -(dir.x * w.normal.x + dir.y * w.normal.y));
    const load = Math.min(spring / cosA, 40000);
    w.load = load;
    body.addForceAtPoint({ x: w.normal.x * load, y: w.normal.y * load, z: 0 }, { x: w.contact.x, y: w.contact.y, z: 0 }, true);

    // Tyre forces along the ground tangent (pointing "forward" along +x for flat ground).
    const tx = w.normal.y;
    const ty = -w.normal.x;
    const rx = w.contact.x - pos.x;
    const ry = w.contact.y - pos.y;
    const vx = lin.x - omega * ry;
    const vy = lin.y + omega * rx;
    const vt = vx * tx + vy * ty;
    const budget = BIKE.grip * load;

    let ft = 0;
    if (isRear && c.throttle > 0) {
      const ratio = clamp(vt / BIKE.topSpeed, 0, 1);
      ft += c.throttle * BIKE.engineForce * (1 - ratio * ratio);
    }
    if (c.brake > 0) {
      // Brakes act on both wheels; hold the bike still at very low speed instead of reversing.
      const brakeShare = isRear ? 0.45 : 0.55;
      const maxStop = (Math.abs(vt) * BIKE.mass * 0.5) / dt;
      ft -= Math.sign(vt) * Math.min(BIKE.brakeForce * brakeShare * c.brake, maxStop);
    }
    ft -= Math.sign(vt) * Math.min(BIKE.rollingResistance * load, (Math.abs(vt) * BIKE.mass * 0.25) / dt);
    ft = clamp(ft, -budget, budget);
    // Tyre force is applied through the axle rather than the contact patch: this mimics the
    // anti-squat of a real swingarm, so full throttle doesn't instantly loop the bike.
    // Wheelies still happen when the rider leans back.
    body.addForceAtPoint({ x: tx * ft, y: ty * ft, z: 0 }, { x: cx, y: cy, z: 0 }, true);

    // Rolling wheel visual spin (rear spins a bit faster under hard throttle = wheelspin).
    const slip = isRear && c.throttle > 0 && budget < BIKE.engineForce * c.throttle ? 1.12 : 1;
    w.spinRate = (vt / cfg.radius) * slip;
    w.spin += w.spinRate * dt;
    return true;
  }

  private readPose(out: BikePose) {
    const t = this.body.translation();
    const r = this.body.rotation();
    out.x = t.x;
    out.y = t.y;
    out.angle = 2 * Math.atan2(r.z, r.w);
  }

  private copyPose(from: BikePose, to: BikePose) {
    to.x = from.x;
    to.y = from.y;
    to.angle = from.angle;
  }
}
