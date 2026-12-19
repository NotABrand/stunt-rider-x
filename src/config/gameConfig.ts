/**
 * Central tuning values for STUNT RIDER X.
 * Gameplay feel lives here so it can be tuned without touching system code.
 * Units: metres, seconds, kilograms, newtons. World axes: +X = track forward, +Y = up, Z = across track.
 */

export const PHYSICS = {
  /** Fixed physics step. 120 Hz keeps the suspension springs stable at high speed. */
  timestep: 1 / 120,
  /** Max physics steps per rendered frame (prevents the "spiral of death" after a stall). */
  maxStepsPerFrame: 8,
  /** Slightly stronger than Earth gravity for a snappier, arcade jump arc. */
  gravity: -13.5,
};

export interface WheelConfig {
  /** Suspension mount point in bike-local space (x forward, y up). */
  mount: { x: number; y: number };
  /** Unit direction the suspension extends along, bike-local (points down/away from the frame). */
  axis: { x: number; y: number };
  /** Distance from mount to wheel centre when the spring is fully extended. */
  restLength: number;
  /** Usable suspension travel before the bump stop. */
  travel: number;
  radius: number;
  stiffness: number;
  /** Progressive spring term (N/m^3) so big landings firm up. */
  progressive: number;
  damping: number;
}

const FORK_RAKE = (24 * Math.PI) / 180;

export const BIKE = {
  mass: 185, // bike + rider
  /** Pitch inertia (kg·m²). Lower = flips faster. */
  pitchInertia: 42,
  centerOfMass: { x: 0.02, y: 0.05 },

  rear: {
    mount: { x: -0.7, y: 0.1 },
    axis: { x: 0, y: -1 },
    restLength: 0.62,
    travel: 0.32,
    radius: 0.34,
    stiffness: 15000,
    progressive: 260000,
    damping: 1700,
  } as WheelConfig,

  front: {
    mount: { x: 0.45, y: 0.42 },
    axis: { x: Math.sin(FORK_RAKE), y: -Math.cos(FORK_RAKE) },
    restLength: 1.0,
    travel: 0.32,
    radius: 0.34,
    stiffness: 13000,
    progressive: 240000,
    damping: 1500,
  } as WheelConfig,

  forkRake: FORK_RAKE,

  /** Peak drive force at the rear contact patch. */
  engineForce: 3000,
  topSpeed: 31, // m/s (~112 km/h)
  brakeForce: 4600,
  /** Tyre grip coefficient (traction limit = grip * normal load). */
  grip: 1.15,
  rollingResistance: 0.012,
  airDrag: 0.32,

  /** Rider weight-shift torque while on the ground (wheelies / stoppies). */
  groundLeanTorque: 820,
  /** Target pitch rate in the air when holding lean (rad/s). */
  airSpinRate: 5.2,
  /** How quickly the air pitch rate approaches the target (1/s). */
  airSpinResponse: 7,
  /** Passive pitch damping in the air (keeps rotation readable). */
  airAngularDamping: 0.25,

  /** Bunny-hop impulse along the bike's up axis (N·s). */
  jumpImpulse: 820,
  jumpCooldown: 0.55,

  /** Bike-local points that end the run if they touch the ground (helmet, chest). */
  crashProbes: [
    { x: -0.12, y: 1.42 },
    { x: -0.02, y: 1.05 },
  ],
  crashProbeRadius: 0.12,
};

export const CAMERA = {
  fov: 55,
  fovAtTopSpeed: 67,
  near: 0.1,
  far: 2200,
  /** Offset from the bike: behind (-x), above, and to the viewer's side (+z) for a 3/4 chase view. */
  offset: { x: -3.7, y: 1.45, z: 5.1 },
  /** Extra pull-back per m/s of speed. */
  speedPullBack: 0.06,
  airLift: 1.2,
  lookAhead: 0.2,
  followSharpness: 6.5,
  lookSharpness: 9,
  maxShake: 0.45,
};

export const RENDER = {
  maxPixelRatio: 2,
  shadowMapSize: 2048,
  /** Phones/tablets: fewer pixels and a smaller shadow map keep the frame rate (and controls) responsive. */
  mobileMaxPixelRatio: 1.5,
  mobileShadowMapSize: 1024,
  /** Phones get this share of the scenery props. */
  mobilePropScale: 0.6,
  shadowExtent: 26,
  /** Render-pixel cap (desktop): a full-screen 2× display is ~7.5 M pixels, which costs more than it shows. */
  maxPixels: 5_000_000,
  /**
   * Automatic resolution: frames are judged in windows; too many late frames (interval > refresh ×
   * lateFactor) lowers the render scale, a run of clean windows raises it again (never above the last
   * scale that was too slow, a ceiling that relaxes every ceilingRelaxSeconds).
   */
  adaptive: {
    minScale: 0.55,
    windowFrames: 60,
    lateFactor: 1.4,
    maxLate: 0.08,
    /** One window this bad drops at once; otherwise it takes two late windows in a row (one-off hiccups don't count). */
    veryLate: 0.25,
    goodLate: 0.01,
    goodWindowsToRise: 4,
    stepDown: 0.12,
    stepUp: 0.05,
    ceilingRelaxSeconds: 8,
    /** Frames ignored after a (re)start or menu: the first second always stutters while things warm up. */
    graceFrames: 60,
  },
  fogDensity: 0.0019,
  exposure: 0.8,
};

export const TRACK = {
  /** Visual / collider width of the riding surface. */
  width: 6.5,
  /** Points per metre when sampling curved ramps. */
  rampSampleStep: 0.5,
  dirtSampleStep: 1,
  /** How far below the lowest track point you can fall before it counts as a crash. */
  fallLimit: 14,
};

const DEG = Math.PI / 180;

/** Trick detection and scoring (Phase 2: "Every trick is fuel"). */
export const STUNTS = {
  /** Air rotation needed to count a flip (a full 360° is hard to hit exactly). */
  flipThreshold: 320 * DEG,
  /** Positive bike angle = nose up. Air rotation > 0 = backflip. */
  points: {
    backflip: 500,
    frontflip: 650,
    /** Extra per flip after the first in the same jump. */
    extraFlip: 250,
    airPerSecond: 80,
    bigAir: 200,
    wheeliePerSecond: 120,
    stoppiePerSecond: 180,
  },
  /** Air time before a jump earns anything (bumps don't count). */
  minAirTime: 0.6,
  bigAirTime: 1.4,
  /** Wheelie / stoppie must last this long, above this speed, to count. */
  minBalanceTime: 0.6,
  minBalanceSpeed: 3,
  /** Landing grade by angle between the bike and the ground it lands on. */
  perfectLandingAngle: 9 * DEG,
  goodLandingAngle: 22 * DEG,
  /** Points factor by landing grade. */
  gradeFactor: { perfect: 1.5, good: 1, sketchy: 0.5 },
  /** A landing is only banked after surviving this long (a crash right after wipes it). */
  landingSettleTime: 0.3,
  /**
   * Body tricks: hold JUMP in the air. Lean at the press picks the trick (none / back / forward).
   * Points = base + perSecond × time held fully out. Land before the rider is back on → bail (crash).
   */
  body: {
    nohander: { name: 'NO-HANDER', base: 100, perSecond: 150 },
    superman: { name: 'SUPERMAN', base: 150, perSecond: 200 },
    heelclicker: { name: 'HEEL CLICKER', base: 200, perSecond: 250 },
  },
  /** Lean beyond this at the press picks SUPERMAN (back) / HEEL CLICKER (forward). */
  bodyLeanPick: 0.3,
  /** Seconds for the rider to get fully into the trick / back on the bike. */
  bodyOutTime: 0.22,
  bodyReturnTime: 0.25,
  /** A body trick must be held fully out this long to score. */
  bodyMinHold: 0.15,
  /** Touching down while the rider is further out than this (0 = on the bike, 1 = full trick) is a bail. */
  bailAmount: 0.35,
  /** Air spin rate while fully in a body trick (fraction of normal). */
  bodyAirControl: 0.5,
};

/** Combos: link tricks without a break; a bonus is paid when the chain ends. */
export const COMBO = {
  /** Seconds after a trick to start the next one (frozen while in the air or balancing). */
  window: 1.5,
  /** Bonus per link after the first, as a fraction of the chain's points. */
  bonusPerLink: 0.25,
  maxBonus: 1.5,
  /** Flow gained per bonus point. */
  flowPerPoint: 0.02,
};

/** Flow meter: filled by tricks, spent on nitro, multiplier from clean landings in a row. */
export const FLOW = {
  max: 100,
  /** Flow gained per trick point (after the grade factor, before the multiplier). */
  perPoint: 0.05,
  cleanLandingBonus: 6,
  perfectLandingBonus: 12,
  /** Lost on a sketchy landing (also resets the multiplier). */
  sketchyDrain: 25,
  /** Idle drain kicks in after this long without a trick. */
  idleDrainDelay: 5,
  idleDrainPerSecond: 3,
  maxMultiplier: 4,
  /** Clean landings in a row needed for each multiplier step. */
  landingsPerStep: 2,
};

export const NITRO = {
  /** Flow spent per second while boosting. */
  drainPerSecond: 30,
  /** Minimum Flow to start a boost (once started it runs until empty or released). */
  minToStart: 15,
  /** Thrust along the bike's heading, applied at the centre of mass (no pitch torque). */
  thrust: 1500,
  /** Thrust fades out towards topSpeed + this (m/s). */
  extraTopSpeed: 9,
};

/** Game-feel extras: slow motion and camera moves. */
export const FEEL = {
  /**
   * Slow-motion beats, eased in and out (seconds of real time) so the game never lurches. The landing
   * beat is only for big perfect landings (air ≥ minAir), so it stays special.
   */
  perfectSlowmo: { scale: 0.55, seconds: 0.32, easeIn: 0.06, easeOut: 0.18, minAir: 1.4 },
  crashSlowmo: { scale: 0.35, seconds: 0.55, easeIn: 0.04, easeOut: 0.25, minAir: 0 },
  /** Extra camera distance / lift while flipping (scaled by spin rate). */
  spinPullBack: 1.6,
  spinLift: 0.6,
  nitroFov: 9,
  nitroPullBack: 0.9,
  /** FOV punch on a perfect landing (degrees). */
  landingKick: 5,
};

/** Pooled particles (visual only). */
export const FX = {
  maxDust: 600,
  maxGlow: 300,
  /** Phones get half. */
  mobileScale: 0.5,
  dustPerSecond: 55,
  landingDust: 24,
  /** Landing dust puff: grows from size0 to size1 (m) over its life (s). Kept small: big see-through sprites are the costliest pixels. */
  landingDustSize: [0.3, 1.25],
  landingDustLife: 0.45,
  rollingDustSize: [0.28, 1.1],
  /** No particle sprite is drawn larger than this share of the screen height (stops close-up dust filling the screen). */
  maxSpriteScreen: 0.16,
  nitroPerSecond: 90,
  crashSparks: 45,
  crashDust: 50,
  /** Volcano landscape only. */
  embersPerSecond: 14,
};

export const AUDIO = {
  master: 0.55,
  engineIdleHz: 48,
  engineMaxHz: 175,
  /** Number of "gears" the engine pitch cycles through over the speed range. */
  gears: 4,
};

/**
 * Phase 3 campaign tuning: 3 stars per level (finish · beat targetTime · reach targetScore) and the
 * total stars needed to unlock each level. Targets come from the sim pilots (tests/levelReport.ts):
 * time ≈ plain-pilot time × 1.2 (no flips needed), score ≈ flip-pilot score × 0.8 (flips needed).
 * Gates need at most 2 stars per earlier level, so flips are never required to progress.
 */
/**
 * GLB bike (visual only; physics unchanged). Fitted at load so its axles sit on the physics axles.
 * url '' = always use the procedural dirt bike. Credits: public/models/CREDITS.md.
 */
export const BIKE_MODEL = {
  url: 'models/bike/naked-bike.glb',
  /** Give up on the GLB (use the procedural bike) after this many seconds. */
  loadTimeout: 15,
  /** The file holds two bikes: 'Group001' (recolourable panels) or 'Body_003' (lime). */
  variant: 'Group001',
  bodyMaterial: 'Mat_Body',
  bodyColor: 0xc8102e,
  /** Suspension lengths (m) the model's own pose matches: roughly standing sag. */
  refLength: { rear: 0.52, front: 0.88 },
  /** Fork triangles lower than this above the axle (m) slide with the wheel. */
  forkCut: 0.42,
  /** Wheel triangles further than this from the hub (m) are the tyre: replaced by a round one. */
  tyreInner: 0.235,
  /** Segments of the round tyre (the model's own is 16-sided and rolls with flat spots). */
  tyreSegments: 48,
  /** Max visual wheel turn per rendered frame (rad). Rims have ~14 spokes (25.7° apart): keep below half of that. */
  maxSpinStep: 0.19,
  /** Swingarm pivot = centre of the arm's vertices within this distance of its front end (m). */
  pivotBand: 0.06,
  /** Extra size multiplier on top of the axle fit. */
  scale: 1,
  /** Rider on this bike (bike-local m): hip rest point, grips and pegs (z = half width). */
  rider: {
    hip: { x: -0.2, y: 0.3 },
    grip: { x: 0.22, y: 0.45, z: 0.36 },
    peg: { x: -0.2, y: -0.12, z: 0.2 },
  },
};

export const PROGRESSION = {
  levels: {
    canyon: { targetTime: 28.5, targetScore: 14000, starsToUnlock: 0 },
    forest: { targetTime: 30, targetScore: 24000, starsToUnlock: 2 },
    snow: { targetTime: 28, targetScore: 14000, starsToUnlock: 4 },
    volcano: { targetTime: 29.5, targetScore: 10500, starsToUnlock: 6 },
    coast: { targetTime: 29, targetScore: 12000, starsToUnlock: 8 },
  },
  storageKey: 'srx.progress.v1',
};

/**
 * Phase 4 ghosts ("beat my ghost"). A ghost is the bike's recorded pose track (not its inputs): it looks the
 * same on every device even where browsers' maths differ. Visual only; never touches the physics.
 */
export const GHOST = {
  /** Pose samples per second of level time (must divide the 120 Hz physics rate). */
  sampleRate: 20,
  /** Codec version written (2 = with body-trick poses); older versions still decode. */
  version: 2,
  /** Longest run a ghost can hold (s). Longer runs are not recorded as ghosts. */
  maxSeconds: 240,
  /** Longest ghost code accepted from a link or paste (characters). */
  maxCodeLength: 24000,
  /** URL hash key: …/#g=<code>. */
  hashKey: 'g',
  /** localStorage: best-time ghost per level, player name, ghost on/off. */
  storagePrefix: 'srx.ghost.v1.',
  nameKey: 'srx.name',
  enabledKey: 'srx.ghostOn',
  maxNameLength: 12,
  defaultName: 'RIDER',
  /** Look: tint, opacity; fades out this long after the ghost finishes (s). */
  color: 0x6fe0ff,
  opacity: 0.36,
  fadeAfterFinish: 1.2,
  /** Hidden when closer than this to the player (m) so it doesn't sit on top of you. */
  hideWithin: 0.6,
  /** Checkpoint split chip stays up this long (s). */
  splitSeconds: 2.6,
};
