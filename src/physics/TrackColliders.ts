import { TRACK } from '../config/gameConfig';
import type { TrackLayout } from '../environment/TrackLayout';
import type { PhysicsWorld } from './PhysicsWorld';

/**
 * Builds static Rapier colliders for a track layout: one convex prism per profile segment.
 * Convex prisms (instead of one big trimesh) avoid internal-edge snagging and keep
 * shape-casts for the wheels smooth across segment joints.
 */
export function buildTrackColliders(physics: PhysicsWorld, layout: TrackLayout) {
  const hw = TRACK.width / 2;
  let count = 0;
  for (const piece of layout.pieces) {
    const pts = piece.points;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const top = Math.min(a.y, b.y);
      const bottom = piece.kind === 'ramp' ? Math.min(piece.base - 0.2, top - 0.4) : top - 3;
      const v = new Float32Array([
        a.x, a.y, -hw, a.x, a.y, hw, b.x, b.y, -hw, b.x, b.y, hw,
        a.x, bottom, -hw, a.x, bottom, hw, b.x, bottom, -hw, b.x, bottom, hw,
      ]);
      if (physics.addGroundConvex(v)) count++;
    }
  }
  return count;
}
