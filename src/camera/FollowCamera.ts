import * as THREE from 'three';
import { BIKE, CAMERA, FEEL } from '../config/gameConfig';
import { clamp, damp, lerp } from '../utils/math';

export interface CameraTarget {
  x: number;
  y: number;
  angle: number;
  vx: number;
  vy: number;
  airborne: boolean;
  /** Pitch rate (rad/s): the camera widens while the bike is flipping. */
  spin?: number;
  /** Nitro firing: wider FOV, slight pull-back. */
  nitro?: boolean;
}

/**
 * Third-person chase camera (3/4 rear view so flips read clearly):
 * speed-based pull-back and FOV, lift in the air, look-ahead, and trauma-based shake.
 * Stunt moves: widens out while flipping, FOV push on nitro, FOV kick on a perfect landing.
 */
export class FollowCamera {
  readonly camera: THREE.PerspectiveCamera;
  private readonly pos = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private trauma = 0;
  private time = 0;
  private airBlend = 0;
  private spinBlend = 0;
  private nitroBlend = 0;
  private fovKick = 0;
  private initialized = false;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(CAMERA.fov, aspect, CAMERA.near, CAMERA.far);
  }

  /** Add screen shake (0..1). */
  shake(amount: number) {
    this.trauma = clamp(this.trauma + amount, 0, 1);
  }

  /** Brief FOV punch (degrees), e.g. on a perfect landing. */
  kick(deg: number) {
    this.fovKick = Math.max(this.fovKick, deg);
  }

  snap() {
    this.initialized = false;
  }

  /** Optional terrain query so the camera never dips below the ground. */
  groundAt: ((x: number, z: number) => number) | null = null;
  /** Metres to aim below the bike, raising it in the frame (used when touch pads cover the bottom). */
  frameLift = 0;

  update(t: CameraTarget, dt: number) {
    this.time += dt;
    const speed = Math.hypot(t.vx, t.vy);
    this.airBlend = lerp(this.airBlend, t.airborne ? 1 : 0, damp(2.5, dt));

    const spinning = t.airborne ? clamp(Math.abs(t.spin ?? 0) / BIKE.airSpinRate, 0, 1) : 0;
    this.spinBlend = lerp(this.spinBlend, spinning, damp(spinning > this.spinBlend ? 4 : 1.5, dt));
    this.nitroBlend = lerp(this.nitroBlend, t.nitro ? 1 : 0, damp(t.nitro ? 5 : 2, dt));
    this.fovKick = Math.max(0, this.fovKick - dt * 14);

    const pull = speed * CAMERA.speedPullBack + this.spinBlend * FEEL.spinPullBack + this.nitroBlend * FEEL.nitroPullBack;
    // Narrow (portrait) screens see less of the track ahead: pull back to compensate.
    const narrow = clamp(1.35 / Math.max(0.3, this.camera.aspect), 1, 1.8);
    const desired = new THREE.Vector3(
      t.x + (CAMERA.offset.x - pull) * narrow,
      t.y + CAMERA.offset.y * narrow + this.airBlend * CAMERA.airLift + this.spinBlend * FEEL.spinLift + pull * 0.15,
      (CAMERA.offset.z + pull * 0.9 + this.airBlend * 1.2) * narrow,
    );
    const lookTarget = new THREE.Vector3(t.x + clamp(t.vx, -8, 40) * CAMERA.lookAhead, t.y + 0.7 - this.frameLift + clamp(t.vy, -15, 15) * 0.05, 0);

    if (!this.initialized) {
      this.pos.copy(desired);
      this.look.copy(lookTarget);
      this.initialized = true;
    } else {
      // Faster tracking along the track axis so the bike never escapes the frame.
      const f = damp(CAMERA.followSharpness, dt);
      this.pos.x = lerp(this.pos.x, desired.x, damp(CAMERA.followSharpness * 1.6, dt));
      this.pos.y = lerp(this.pos.y, desired.y, f);
      this.pos.z = lerp(this.pos.z, desired.z, f * 0.6);
      this.look.lerp(lookTarget, damp(CAMERA.lookSharpness, dt));
    }

    if (this.groundAt) {
      const minY = this.groundAt(this.pos.x, this.pos.z) + 0.9;
      if (this.pos.y < minY) this.pos.y = minY;
    }
    this.camera.position.copy(this.pos);
    // Shake: smooth pseudo-noise scaled by trauma².
    if (this.trauma > 0) {
      const s = this.trauma * this.trauma * CAMERA.maxShake;
      const tt = this.time * 28;
      this.camera.position.x += (Math.sin(tt * 1.1) + Math.sin(tt * 2.3) * 0.5) * s * 0.5;
      this.camera.position.y += (Math.sin(tt * 1.7 + 1) + Math.sin(tt * 3.1) * 0.5) * s * 0.5;
      this.trauma = Math.max(0, this.trauma - dt * 1.6);
    }
    this.camera.lookAt(this.look);

    const fov = lerp(CAMERA.fov, CAMERA.fovAtTopSpeed, clamp(speed / 30, 0, 1)) + this.nitroBlend * FEEL.nitroFov;
    const target = fov + this.fovKick;
    if (Math.abs(target - this.camera.fov) > 0.01) {
      this.camera.fov = this.fovKick > 0 ? target : lerp(this.camera.fov, fov, damp(3, dt));
      this.camera.updateProjectionMatrix();
    }
  }

  resize(aspect: number) {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }
}
