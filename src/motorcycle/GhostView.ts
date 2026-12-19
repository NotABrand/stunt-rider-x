import * as THREE from 'three';
import { BIKE, GHOST } from '../config/gameConfig';
import type { GhostFrame } from '../gameplay/Ghost';
import { clamp } from '../utils/math';
import { Motorcycle } from './Motorcycle';
import { loadModelBike, type BikeView } from './ModelBike';
import type { BikePose } from './MotorcyclePhysics';
import { Rider } from './Rider';

/**
 * The ghost: a see-through copy of the bike + rider driven by a recorded pose track. Visual only.
 * One shared translucent material (its own geometry, the originals' materials are disposed), no shadows.
 */
export class GhostView {
  readonly root = new THREE.Group();
  private readonly material: THREE.MeshStandardMaterial;
  private readonly pose: BikePose = { x: 0, y: 0, angle: 0 };
  private readonly state = { wheels: [{ length: BIKE.rear.restLength }, { length: BIKE.front.restLength }], rear: { spin: 0 }, front: { spin: 0 } };
  private lastX: number | null = null;
  private lastY = 0;

  private constructor(
    private readonly bike: BikeView,
    private readonly rider: Rider,
  ) {
    this.root.name = 'ghost';
    this.material = new THREE.MeshStandardMaterial({
      color: GHOST.color,
      emissive: GHOST.color,
      emissiveIntensity: 0.45,
      roughness: 0.5,
      transparent: true,
      opacity: GHOST.opacity,
      depthWrite: true,
    });
    bike.riderMount.add(rider.root);
    if (bike.riderFit) rider.fit = bike.riderFit;
    const old = new Set<THREE.Material>();
    bike.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => old.add(x));
      m.material = this.material;
      m.castShadow = m.receiveShadow = false;
    });
    old.forEach((m) => {
      const map = (m as THREE.MeshStandardMaterial).map;
      map?.dispose();
      m.dispose();
    });
    this.root.add(bike.root);
    this.root.visible = false;
  }

  /** Same bike as the player (GLB, or the procedural one if the file can't load). */
  static async create(): Promise<GhostView> {
    const bike = (await loadModelBike()) ?? new Motorcycle();
    return new GhostView(bike, new Rider());
  }

  /** Place the ghost at a recorded frame. `alpha` 0..1 fades it (near the player, after its finish). */
  update(f: GhostFrame, alpha: number, dt: number) {
    this.root.visible = alpha > 0.01;
    this.material.opacity = GHOST.opacity * clamp(alpha, 0, 1);
    if (!this.root.visible) {
      this.lastX = null;
      return;
    }
    const p = this.pose;
    p.x = f.x;
    p.y = f.y;
    p.angle = f.angle;
    // Wheels roll with the distance travelled along the bike's heading (teleports don't spin them).
    if (this.lastX !== null) {
      const d = (f.x - this.lastX) * Math.cos(f.angle) + (f.y - this.lastY) * Math.sin(f.angle);
      if (Math.abs(d) < 3) {
        this.state.rear.spin += d / BIKE.rear.radius;
        this.state.front.spin += d / BIKE.front.radius;
      }
    }
    this.lastX = f.x;
    this.lastY = f.y;
    this.state.wheels[0].length = f.rear;
    this.state.wheels[1].length = f.front;
    const step = dt || 1 / 60;
    this.bike.update(this.state, p, step);
    const comp = (BIKE.rear.restLength - f.rear + (BIKE.front.restLength - f.front)) * 0.5;
    const airborne = f.rear >= BIKE.rear.restLength - 1e-3 && f.front >= BIKE.front.restLength - 1e-3;
    this.rider.updateRiding(f.lean, Math.max(0, comp), airborne, step, f.trick, f.trickAmount);
  }

  hide() {
    this.root.visible = false;
    this.lastX = null;
  }

  dispose() {
    this.bike.dispose();
    this.rider.dispose();
    this.material.dispose();
  }
}
