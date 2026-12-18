import { GROUPS, type PhysicsWorld, type RAPIER } from '../physics/PhysicsWorld';

/**
 * When the rider is thrown, they become a single free rigid body (a "tumble dummy").
 * Cheap, robust, and reads well from the chase camera. A jointed ragdoll can replace this later.
 */
export class RiderRagdoll {
  body: RAPIER.RigidBody | null = null;
  private readonly physics: PhysicsWorld;

  constructor(physics: PhysicsWorld) {
    this.physics = physics;
  }

  spawn(
    pos: { x: number; y: number; z: number },
    rot: { x: number; y: number; z: number; w: number },
    vel: { x: number; y: number },
    spin: number,
  ) {
    this.despawn();
    const R = this.physics.R;
    const desc = R.RigidBodyDesc.dynamic()
      .setTranslation(pos.x, pos.y, pos.z)
      // Stay in the track plane (the ground only exists under the riding line); tumble freely.
      .enabledTranslations(true, true, false)
      .setRotation(rot)
      .setLinvel(vel.x * 0.9, vel.y * 0.9 + 2.5, 0)
      .setAngvel({ x: (Math.random() - 0.5) * 4, y: (Math.random() - 0.5) * 3, z: spin - 3 })
      .setLinearDamping(0.05)
      .setAngularDamping(0.6)
      .setCcdEnabled(true);
    this.body = this.physics.world.createRigidBody(desc);
    const col = R.ColliderDesc.capsule(0.42, 0.22)
      .setDensity(380)
      .setFriction(0.9)
      .setRestitution(0.25)
      .setCollisionGroups(GROUPS.rider)
      .setSolverGroups(GROUPS.rider);
    this.physics.world.createCollider(col, this.body);
  }

  despawn() {
    if (this.body) {
      this.physics.world.removeRigidBody(this.body);
      this.body = null;
    }
  }
}
