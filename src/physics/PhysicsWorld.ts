import RAPIER from '@dimforge/rapier3d-compat';
import { PHYSICS } from '../config/gameConfig';

export type Rapier = typeof RAPIER;
export { RAPIER };

/** Builds a Rapier interaction-group bitmask: 16 bits of membership, 16 bits of filter. */
const group = (membership: number, filter: number) => ((membership & 0xffff) << 16) | (filter & 0xffff);

export const LAYER = {
  GROUND: 0x0001,
  BIKE: 0x0002,
  RIDER: 0x0004,
};

export const GROUPS = {
  ground: group(LAYER.GROUND, 0xffff),
  bike: group(LAYER.BIKE, LAYER.GROUND),
  rider: group(LAYER.RIDER, LAYER.GROUND),
  /** Use for scene queries that should only see the ground. */
  queryGround: group(0xffff, LAYER.GROUND),
};

let initPromise: Promise<void> | null = null;

/** Loads the Rapier WASM module once. */
export function initRapier(): Promise<void> {
  if (!initPromise) initPromise = RAPIER.init();
  return initPromise;
}

/**
 * Thin wrapper around the Rapier world. Owns all rigid bodies and colliders,
 * and exposes the few queries gameplay needs. Knows nothing about rendering.
 */
export class PhysicsWorld {
  readonly world: RAPIER.World;
  readonly R = RAPIER;
  private readonly groundBody: RAPIER.RigidBody;
  private readonly groundColliders: RAPIER.Collider[] = [];

  constructor() {
    this.world = new RAPIER.World({ x: 0, y: PHYSICS.gravity, z: 0 });
    this.world.timestep = PHYSICS.timestep;
    this.groundBody = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  }

  step() {
    this.world.step();
  }

  /** Static convex ground piece from a flat list of xyz points. */
  addGroundConvex(points: Float32Array, friction = 0.9) {
    const desc = RAPIER.ColliderDesc.convexHull(points);
    if (!desc) return null;
    desc.setFriction(friction).setRestitution(0).setCollisionGroups(GROUPS.ground).setSolverGroups(GROUPS.ground);
    const c = this.world.createCollider(desc, this.groundBody);
    this.groundColliders.push(c);
    return c;
  }

  /** Remove every ground collider (level change). Bodies and their colliders are kept. */
  clearGround() {
    for (const c of this.groundColliders) this.world.removeCollider(c, false);
    this.groundColliders.length = 0;
  }

  get groundCount() {
    return this.groundColliders.length;
  }

  /** True if a sphere at `p` overlaps ground (or is within `radius` of it). */
  pointTouchesGround(x: number, y: number, z: number, radius: number): boolean {
    const proj = this.world.projectPoint({ x, y, z }, true, undefined, GROUPS.queryGround);
    if (!proj) return false;
    if (proj.isInside) return true;
    const dx = proj.point.x - x;
    const dy = proj.point.y - y;
    const dz = proj.point.z - z;
    return dx * dx + dy * dy + dz * dz < radius * radius;
  }

  dispose() {
    this.world.free();
  }
}
