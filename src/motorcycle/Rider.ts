import * as THREE from 'three';
import { BIKE } from '../config/gameConfig';
import { lerp } from '../utils/math';
import { disposeHierarchy, placeBetween, roundedBox, solveTwoBone, unitCylinder } from './parts';

/**
 * Procedural rider with simple IK: feet stay on the pegs, hands on the grips, and the hips/torso
 * shift with the player's lean input (attack position forward, sitting back for wheelies/backflips).
 * When thrown off, the rider switches to a limp tumble pose and follows a ragdoll body.
 */

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

const THIGH = 0.44;
const SHIN = 0.45;
const UPPER_ARM = 0.3;
const FOREARM = 0.31;

interface Limb {
  upper: THREE.Mesh;
  lower: THREE.Mesh;
  joint: THREE.Mesh;
  end: THREE.Object3D;
}

export class Rider {
  readonly root = new THREE.Group();
  private readonly pelvis: THREE.Mesh;
  private readonly torso: THREE.Mesh;
  private readonly chest: THREE.Mesh;
  private readonly head = new THREE.Group();
  private readonly arms: Limb[] = [];
  private readonly legs: Limb[] = [];
  private lean = 0;
  private bounce = 0;
  private ragdoll = false;

  constructor() {
    this.root.name = 'rider';
    const suit = new THREE.MeshStandardMaterial({ color: 0x1c2540, roughness: 0.75 });
    const accent = new THREE.MeshStandardMaterial({ color: 0xff6a00, roughness: 0.55 });
    const armor = new THREE.MeshStandardMaterial({ color: 0x111114, roughness: 0.45, metalness: 0.2 });
    const boots = new THREE.MeshStandardMaterial({ color: 0xe8e8e8, roughness: 0.5 });
    const helmetMat = new THREE.MeshPhysicalMaterial({ color: 0xf4f4f4, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.1 });
    const visor = new THREE.MeshStandardMaterial({ color: 0x111111, metalness: 0.9, roughness: 0.08, envMapIntensity: 1.5 });
    const goggleStrap = new THREE.MeshStandardMaterial({ color: 0xff6a00, roughness: 0.6 });

    this.pelvis = new THREE.Mesh(new THREE.SphereGeometry(0.15, 14, 10), suit);
    this.pelvis.scale.set(1, 0.8, 1.25);
    this.torso = new THREE.Mesh(unitCylinder(0.13, 0.12, 14), suit);
    this.chest = roundedBox(0.25, 0.34, 0.34, 0.1, accent);
    const chestPlate = roundedBox(0.05, 0.22, 0.24, 0.03, armor);
    chestPlate.position.set(0.115, 0.03, 0);
    this.chest.add(chestPlate);

    // Helmet: shell, chin bar, peak, goggles.
    const shell = new THREE.Mesh(new THREE.SphereGeometry(0.155, 20, 16), helmetMat);
    shell.scale.set(1.08, 1, 0.95);
    const chin = new THREE.Mesh(new THREE.SphereGeometry(0.1, 14, 10), helmetMat);
    chin.scale.set(1, 0.7, 1.05);
    chin.position.set(0.1, -0.08, 0);
    const peak = roundedBox(0.2, 0.02, 0.22, 0.01, accent);
    peak.position.set(0.12, 0.1, 0);
    peak.rotation.z = -0.25;
    const goggles = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.06, 0.2), visor);
    goggles.position.set(0.145, 0.02, 0);
    const strap = new THREE.Mesh(new THREE.TorusGeometry(0.152, 0.018, 6, 24), goggleStrap);
    strap.rotation.x = Math.PI / 2;
    strap.position.y = 0.02;
    strap.scale.set(1.08, 0.95, 1);
    // Racing stripe over the crown, front to back.
    const stripe = new THREE.Mesh(new THREE.TorusGeometry(0.157, 0.014, 6, 24, Math.PI), accent);
    stripe.scale.set(1.08, 1, 1);
    this.head.add(shell, chin, peak, goggles, strap, stripe);

    this.root.add(this.pelvis, this.torso, this.chest, this.head);

    const makeLimb = (r1: number, r2: number, mat: THREE.Material, endMesh: THREE.Object3D): Limb => {
      const upper = new THREE.Mesh(unitCylinder(r1, r1 * 0.85, 10), mat);
      const lower = new THREE.Mesh(unitCylinder(r2, r2 * 0.85, 10), mat);
      const joint = new THREE.Mesh(new THREE.SphereGeometry(r1 * 1.08, 10, 8), mat);
      this.root.add(upper, lower, joint, endMesh);
      return { upper, lower, joint, end: endMesh };
    };
    for (let i = 0; i < 2; i++) {
      const glove = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), armor);
      glove.scale.set(1.2, 1, 1);
      this.arms.push(makeLimb(0.055, 0.047, suit, glove));
      const boot = roundedBox(0.27, 0.12, 0.11, 0.04, boots);
      this.legs.push(makeLimb(0.08, 0.065, suit, boot));
    }
    this.root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = true;
    });
  }

  get isRagdoll() {
    return this.ragdoll;
  }

  setRagdoll(on: boolean) {
    this.ragdoll = on;
  }

  /**
   * Riding pose in bike-local space.
   * @param lean +1 = leaning back, -1 = forward
   * @param compression average suspension compression (for a subtle knees-absorb bounce)
   */
  /**
   * Where the rider sits on the bike (bike-local): hip rest point, grips and pegs (z = half width).
   * Defaults fit the procedural dirt bike; a GLB bike supplies its own (BikeView.riderFit).
   */
  fit: RiderFit = {
    hip: { x: -0.24, y: 0.66 },
    grip: { x: BIKE.front.mount.x - 0.08, y: BIKE.front.mount.y + 0.31, z: 0.33 },
    peg: { x: -0.12, y: -0.15, z: 0.22 },
  };

  /**
   * @param trick body trick: 0 = riding, 1 no-hander, 2 superman, 3 heel clicker (BODY_KINDS index + 1)
   * @param trickAmount 0 = on the bike … 1 = fully into the trick
   */
  updateRiding(lean: number, compression: number, airborne: boolean, dt: number, trick = 0, trickAmount = 0) {
    this.lean = lerp(this.lean, lean, Math.min(1, dt * 8));
    this.bounce = lerp(this.bounce, compression, Math.min(1, dt * 12));
    const l = this.lean;
    // Hips move back when leaning back, forward and higher in attack position.
    const f = this.fit;
    const hip = V(f.hip.x - l * 0.17, f.hip.y - this.bounce * 0.5 + (airborne ? 0.04 : 0) - Math.max(0, l) * 0.06, 0);
    const torsoAng = 0.62 - l * 0.5; // radians from vertical, forward positive
    const { grip, peg } = f;

    const p: PoseTargets = {
      hip,
      torsoAng,
      hands: [V(grip.x, grip.y, -grip.z), V(grip.x, grip.y, grip.z)],
      feet: [V(peg.x, peg.y, -peg.z), V(peg.x, peg.y, peg.z)],
      kneePole: V(1, 0.15, 0),
      elbowPole: V(-0.4, -0.6, 0),
      headPitch: -0.25,
    };
    const k = smooth(Math.min(1, Math.max(0, trickAmount)));
    if (trick > 0 && k > 0) blendPose(p, this.trickPose(trick), k);
    const sh = p.hip.clone().add(V(Math.sin(p.torsoAng) * 0.52, Math.cos(p.torsoAng) * 0.52, 0));
    const hd = sh.clone().add(V(Math.sin(p.torsoAng - 0.35) * 0.27, Math.cos(p.torsoAng - 0.35) * 0.27, 0));
    this.pose(p.hip, sh, hd, p.torsoAng, p.hands, p.feet, p.kneePole, p.elbowPole, p.headPitch);
  }

  /** Full body-trick pose (bike-local), built from where this bike's grips, pegs and seat are. */
  private trickPose(trick: number): PoseTargets {
    const { hip: h, grip, peg } = this.fit;
    if (trick === 2) {
      // SUPERMAN: body stretched out flat behind the bike, hands on the bars, legs trailing.
      const torsoAng = 1.42;
      const hip = V(grip.x - 0.5 - Math.sin(torsoAng) * 0.52, grip.y + 0.12 - Math.cos(torsoAng) * 0.52, 0);
      return {
        hip,
        torsoAng,
        hands: [V(grip.x, grip.y, -grip.z), V(grip.x, grip.y, grip.z)],
        feet: [hip.clone().add(V(-0.86, 0.12, -0.16)), hip.clone().add(V(-0.84, 0.2, 0.16))],
        kneePole: V(0, -1, 0),
        elbowPole: V(0, -1, 0),
        headPitch: 0.35,
      };
    }
    if (trick === 3) {
      // HEEL CLICKER: sitting up and back, both feet swung forward over the bars, heels together.
      const hip = V(h.x - 0.02, h.y + 0.12, 0);
      return {
        hip,
        torsoAng: -0.05,
        hands: [V(grip.x, grip.y, -grip.z), V(grip.x, grip.y, grip.z)],
        feet: [V(grip.x + 0.3, grip.y + 0.42, -0.06), V(grip.x + 0.3, grip.y + 0.42, 0.06)],
        kneePole: V(0.2, 1, 0),
        elbowPole: V(-0.6, -0.4, 0),
        headPitch: 0.1,
      };
    }
    // NO-HANDER: upright, arms thrown out wide and up, feet on the pegs.
    const hip = V(h.x + 0.02, h.y + 0.1, 0);
    const sh = hip.clone().add(V(Math.sin(0.15) * 0.52, Math.cos(0.15) * 0.52, 0));
    return {
      hip,
      torsoAng: 0.15,
      hands: [sh.clone().add(V(0.05, 0.3, -0.62)), sh.clone().add(V(0.05, 0.3, 0.62))],
      feet: [V(peg.x, peg.y, -peg.z), V(peg.x, peg.y, peg.z)],
      kneePole: V(1, 0.15, 0),
      elbowPole: V(0, -1, 0),
      headPitch: -0.1,
    };
  }

  /** Limp, sprawled pose around the ragdoll body's centre (capsule along local Y). */
  updateRagdoll(time: number) {
    const flail = Math.sin(time * 9) * 0.15;
    const hip = V(0, -0.25, 0);
    const shoulder = V(0, 0.3, 0);
    const headPos = V(0.03, 0.57, 0);
    this.pose(
      hip,
      shoulder,
      headPos,
      0,
      [V(0.25, 0.45 + flail, -0.5), V(-0.2, 0.55 - flail, 0.45)],
      [V(0.35, -0.85, -0.25), V(-0.25, -0.9, 0.3)],
      V(1, 0, 0),
      V(0, -1, 0),
      0,
    );
  }

  private pose(
    hip: THREE.Vector3,
    shoulder: THREE.Vector3,
    headPos: THREE.Vector3,
    torsoAng: number,
    hands: THREE.Vector3[],
    feet: THREE.Vector3[],
    kneePole: THREE.Vector3,
    elbowPole: THREE.Vector3,
    headPitch: number,
  ) {
    this.pelvis.position.copy(hip);
    this.pelvis.rotation.z = -torsoAng * 0.5;
    placeBetween(this.torso, hip, shoulder);
    this.chest.position.copy(hip).lerp(shoulder, 0.62);
    this.chest.rotation.set(0, 0, -torsoAng);
    this.head.position.copy(headPos);
    this.head.rotation.set(0, 0, headPitch + (torsoAng > 0.3 ? -0.1 : 0));

    const mid = V();
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      // Arms
      const sh = shoulder.clone().add(V(-0.02, -0.04, side * 0.2));
      const pole = elbowPole.clone().add(V(0, 0, side * 0.9));
      solveTwoBone(sh, hands[i], UPPER_ARM, FOREARM, pole, mid);
      const arm = this.arms[i];
      placeBetween(arm.upper, sh, mid);
      placeBetween(arm.lower, mid, hands[i]);
      arm.joint.position.copy(mid);
      arm.end.position.copy(hands[i]);
      // Legs
      const hp = hip.clone().add(V(0, -0.02, side * 0.12));
      const kp = kneePole.clone().add(V(0, 0, side * 0.35));
      solveTwoBone(hp, feet[i], THIGH, SHIN, kp, mid);
      const leg = this.legs[i];
      placeBetween(leg.upper, hp, mid);
      placeBetween(leg.lower, mid, feet[i]);
      leg.joint.position.copy(mid);
      leg.end.position.copy(feet[i]).add(V(0.05, -0.03, 0));
    }
  }

  dispose() {
    disposeHierarchy(this.root);
  }
}

interface PoseTargets {
  hip: THREE.Vector3;
  torsoAng: number;
  hands: THREE.Vector3[];
  feet: THREE.Vector3[];
  kneePole: THREE.Vector3;
  elbowPole: THREE.Vector3;
  headPitch: number;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

/** Move `a` toward `b` by k (in place). */
function blendPose(a: PoseTargets, b: PoseTargets, k: number) {
  a.hip.lerp(b.hip, k);
  a.torsoAng += (b.torsoAng - a.torsoAng) * k;
  for (let i = 0; i < 2; i++) {
    a.hands[i].lerp(b.hands[i], k);
    a.feet[i].lerp(b.feet[i], k);
  }
  a.kneePole.lerp(b.kneePole, k);
  a.elbowPole.lerp(b.elbowPole, k);
  a.headPitch += (b.headPitch - a.headPitch) * k;
}

export interface RiderFit {
  hip: { x: number; y: number };
  grip: { x: number; y: number; z: number };
  peg: { x: number; y: number; z: number };
}
