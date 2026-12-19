import * as THREE from 'three';
import { BIKE } from '../config/gameConfig';
import { lerp } from '../utils/math';
import type { BikePose } from './MotorcyclePhysics';
import type { BikeVisualState } from './ModelBike';
import { disposeHierarchy, makeCanvasTexture, placeBetween, roundedBox, tube, unitCylinder } from './parts';

/**
 * Procedural dirt-bike model. Proportions come from the same config as the physics,
 * so the wheels sit exactly where the suspension simulation puts them.
 * Bike-local axes: +x forward, +y up, +z towards the camera side.
 */

const V = (x: number, y: number, z = 0) => new THREE.Vector3(x, y, z);

export class Motorcycle {
  readonly root = new THREE.Group();
  /** Attachment point for the rider (bike-local space). */
  readonly riderMount = new THREE.Group();

  private readonly rearWheel: THREE.Group;
  private readonly frontWheel: THREE.Group;
  private readonly swingarm = new THREE.Group();
  private readonly swingarmRestLen: number;
  private readonly forkLowers: THREE.Mesh[] = [];
  private readonly shock: THREE.Mesh;
  private readonly shockSpring: THREE.Mesh;
  private readonly pivot = V(-0.1, -0.1);
  private readonly shockTop = V(-0.2, 0.3);
  private visLen = [BIKE.rear.restLength, BIKE.front.restLength];

  constructor() {
    this.root.name = 'motorcycle';
    const red = new THREE.MeshPhysicalMaterial({ color: 0xd3141c, roughness: 0.32, clearcoat: 0.9, clearcoatRoughness: 0.15 });
    const white = new THREE.MeshPhysicalMaterial({ color: 0xf1f1f1, roughness: 0.38, clearcoat: 0.6 });
    const black = new THREE.MeshStandardMaterial({ color: 0x131315, roughness: 0.55 });
    const frameMat = new THREE.MeshStandardMaterial({ color: 0xbfc2c7, metalness: 0.85, roughness: 0.3 });
    const engineMat = new THREE.MeshStandardMaterial({ color: 0x3b3c42, metalness: 0.65, roughness: 0.42 });
    const chrome = new THREE.MeshStandardMaterial({ color: 0xe4e4e4, metalness: 1, roughness: 0.12 });
    const brushed = new THREE.MeshStandardMaterial({ color: 0xa9adb3, metalness: 0.9, roughness: 0.32 });
    const gold = new THREE.MeshStandardMaterial({ color: 0xd8a326, metalness: 0.95, roughness: 0.22 });
    const orange = new THREE.MeshStandardMaterial({ color: 0xff6a00, metalness: 0.3, roughness: 0.4 });

    // ---------- Wheels ----------
    this.rearWheel = this.buildWheel(BIKE.rear.radius, black, chrome, gold, false);
    this.frontWheel = this.buildWheel(BIKE.front.radius, black, chrome, gold, true);
    this.root.add(this.rearWheel, this.frontWheel);

    // ---------- Frame (twin spar / cradle), both sides ----------
    const H = V(BIKE.front.mount.x, BIKE.front.mount.y);
    for (const z of [-0.09, 0.09]) {
      const pts = [
        [V(H.x - 0.02, H.y - 0.01, z * 0.6), V(-0.12, 0.3, z)],
        [V(H.x + 0.01, H.y - 0.12, z * 0.6), V(0.3, -0.18, z)],
        [V(0.3, -0.18, z), V(0.05, -0.3, z)],
        [V(0.05, -0.3, z), V(-0.16, -0.12, z)],
        [V(-0.16, -0.12, z), V(-0.12, 0.3, z)],
        [V(-0.12, 0.3, z), V(-0.72, 0.45, z * 0.9)],
        [V(-0.15, -0.02, z), V(-0.64, 0.41, z * 0.9)],
      ];
      for (const [a, b] of pts) this.root.add(tube(a, b, 0.022, frameMat));
    }
    // Steering head
    const axisAngle = Math.atan2(BIKE.front.axis.x, -BIKE.front.axis.y); // rake from vertical
    const head = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.2, 12), frameMat);
    head.position.copy(H);
    head.rotation.z = axisAngle;
    this.root.add(head);

    // ---------- Engine ----------
    const cases = roundedBox(0.44, 0.3, 0.24, 0.07, engineMat);
    cases.position.set(0.07, -0.1, 0);
    this.root.add(cases);
    const barrel = roundedBox(0.17, 0.26, 0.19, 0.03, engineMat);
    barrel.position.set(0.22, 0.1, 0);
    barrel.rotation.z = -0.32;
    this.root.add(barrel);
    for (let i = 0; i < 6; i++) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.012, 0.23), brushed);
      fin.position.set(0.22 + i * 0.017, 0.0 + i * 0.04, 0);
      fin.rotation.z = -0.32;
      this.root.add(fin);
    }
    const clutch = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.03, 20), brushed);
    clutch.rotation.x = Math.PI / 2;
    clutch.position.set(0.12, -0.1, 0.13);
    this.root.add(clutch);
    const ign = clutch.clone();
    ign.position.z = -0.13;
    ign.scale.set(0.8, 1, 0.8);
    this.root.add(ign);

    // ---------- Fuel tank, radiator shrouds, seat, side panels ----------
    const tank = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), red);
    tank.scale.set(0.3, 0.14, 0.17);
    tank.position.set(0.16, 0.41, 0);
    tank.rotation.z = -0.12;
    tank.castShadow = true;
    this.root.add(tank);
    for (const side of [-1, 1]) {
      const rad = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.26, 0.05), engineMat);
      rad.position.set(0.33, 0.24, side * 0.15);
      rad.rotation.z = -0.25;
      this.root.add(rad);
      const shroud = roundedBox(0.4, 0.22, 0.03, 0.06, red);
      shroud.position.set(0.3, 0.33, side * 0.185);
      shroud.rotation.set(0, side * 0.08, -0.38);
      this.root.add(shroud);
      const panel = roundedBox(0.36, 0.2, 0.025, 0.05, white);
      panel.position.set(-0.42, 0.34, side * 0.15);
      panel.rotation.z = 0.32;
      this.root.add(panel);
      const peg = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.03, 0.13), brushed);
      peg.position.set(-0.12, -0.22, side * 0.2);
      this.root.add(peg);
    }
    const seat = roundedBox(0.8, 0.08, 0.24, 0.04, black);
    seat.position.set(-0.28, 0.5, 0);
    seat.rotation.z = 0.03;
    this.root.add(seat);
    const rearFender = roundedBox(0.62, 0.035, 0.2, 0.015, white);
    rearFender.position.set(-0.82, 0.555, 0);
    rearFender.rotation.z = 0.2;
    this.root.add(rearFender);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.012, 0.06), red);
    stripe.position.set(-0.82, 0.578, 0);
    stripe.rotation.z = 0.2;
    this.root.add(stripe);

    // ---------- Fork (upper tubes fixed, lowers follow the wheel) ----------
    const a = new THREE.Vector3(BIKE.front.axis.x, BIKE.front.axis.y, 0);
    const top = H.clone().addScaledVector(a, -0.15);
    const bottom = H.clone().addScaledVector(a, 0.1);
    for (const z of [-0.105, 0.105]) {
      this.root.add(tube(V(top.x, top.y, z), V(H.x + a.x * 0.66, H.y + a.y * 0.66, z), 0.026, gold, 12));
      const lower = new THREE.Mesh(unitCylinder(0.038, 0.036, 12), black);
      lower.position.z = z;
      lower.castShadow = true;
      this.forkLowers.push(lower);
      this.root.add(lower);
    }
    for (const p of [top, bottom]) {
      const clamp = roundedBox(0.09, 0.05, 0.3, 0.02, brushed);
      clamp.position.copy(p);
      clamp.rotation.z = axisAngle;
      this.root.add(clamp);
    }
    // Front fender and number plate
    const fFender = roundedBox(0.56, 0.03, 0.17, 0.014, white);
    fFender.position.set(bottom.x + 0.12, bottom.y - 0.06, 0);
    fFender.rotation.z = -0.1;
    this.root.add(fFender);
    const plateTex = makeCanvasTexture(256, 256, (ctx) => {
      ctx.fillStyle = '#f4f4f4';
      ctx.fillRect(0, 0, 256, 256);
      ctx.fillStyle = '#d3141c';
      ctx.font = 'italic 900 170px "Arial Black", Impact, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('X', 128, 138);
    });
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.24, 0.26), [
      new THREE.MeshStandardMaterial({ map: plateTex, roughness: 0.4 }),
      white,
      white,
      white,
      white,
      white,
    ]);
    plate.position.set(top.x + 0.11, top.y + 0.0, 0);
    plate.rotation.z = axisAngle;
    plate.castShadow = true;
    this.root.add(plate);

    // ---------- Handlebar ----------
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.78, 8), black);
    bar.rotation.x = Math.PI / 2;
    bar.position.set(top.x - 0.06, top.y + 0.17, 0);
    bar.castShadow = true;
    this.root.add(bar);
    for (const side of [-1, 1]) {
      const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.12, 10), black);
      grip.rotation.x = Math.PI / 2;
      grip.position.set(top.x - 0.06, top.y + 0.17, side * 0.33);
      this.root.add(grip);
      this.root.add(tube(V(top.x, top.y, side * 0.05), V(top.x - 0.06, top.y + 0.17, side * 0.06), 0.014, brushed));
      const lever = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.012, 0.02), brushed);
      lever.position.set(top.x + 0.0, top.y + 0.16, side * 0.25);
      lever.rotation.y = side * 0.4;
      this.root.add(lever);
    }

    // ---------- Exhaust ----------
    const header = new THREE.CatmullRomCurve3([V(0.3, 0.06, 0.08), V(0.42, -0.08, 0.12), V(0.3, -0.24, 0.16), V(0.02, -0.2, 0.18), V(-0.26, 0.1, 0.18), V(-0.42, 0.3, 0.17)]);
    const headerMesh = new THREE.Mesh(new THREE.TubeGeometry(header, 40, 0.026, 10), chrome);
    headerMesh.castShadow = true;
    this.root.add(headerMesh);
    const muffler = tube(V(-0.38, 0.29, 0.17), V(-0.94, 0.47, 0.17), 0.065, brushed, 16);
    this.root.add(muffler);
    const tip = tube(V(-0.94, 0.47, 0.17), V(-0.99, 0.485, 0.17), 0.03, black, 12);
    this.root.add(tip);

    // ---------- Swingarm (pivot group), shock ----------
    const rearAxleRest = this.rearAxle(BIKE.rear.restLength - 0.08);
    this.swingarmRestLen = rearAxleRest.distanceTo(this.pivot);
    this.swingarm.position.copy(this.pivot);
    for (const z of [-0.12, 0.12]) {
      const arm = roundedBox(this.swingarmRestLen, 0.07, 0.04, 0.02, frameMat);
      arm.position.set(-this.swingarmRestLen / 2, 0, z);
      this.swingarm.add(arm);
    }
    const chain = new THREE.Mesh(new THREE.BoxGeometry(this.swingarmRestLen, 0.012, 0.02), black);
    chain.position.set(-this.swingarmRestLen / 2, 0.04, 0.155);
    this.swingarm.add(chain);
    this.root.add(this.swingarm);
    this.shock = new THREE.Mesh(unitCylinder(0.022, 0.022, 10), brushed);
    this.shockSpring = new THREE.Mesh(unitCylinder(0.045, 0.045, 14), orange);
    this.shock.castShadow = this.shockSpring.castShadow = true;
    this.root.add(this.shock, this.shockSpring);

    // ---------- Rider mount ----------
    this.root.add(this.riderMount);

    this.root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = true;
    });
  }

  private rearAxle(len: number) {
    return V(BIKE.rear.mount.x + BIKE.rear.axis.x * len, BIKE.rear.mount.y + BIKE.rear.axis.y * len);
  }

  private frontAxle(len: number) {
    return V(BIKE.front.mount.x + BIKE.front.axis.x * len, BIKE.front.mount.y + BIKE.front.axis.y * len);
  }

  private buildWheel(r: number, tyreMat: THREE.Material, rimMat: THREE.Material, hubMat: THREE.Material, front: boolean) {
    const g = new THREE.Group();
    const tyreTube = 0.075;
    const tyre = new THREE.Mesh(new THREE.TorusGeometry(r - tyreTube, tyreTube, 12, 40), tyreMat);
    g.add(tyre);
    // knobbly tread
    const knobGeo = new THREE.BoxGeometry(0.045, 0.03, 0.1);
    const knobs = new THREE.InstancedMesh(knobGeo, tyreMat, 36);
    const d = new THREE.Object3D();
    for (let i = 0; i < 36; i++) {
      const ang = (i / 36) * Math.PI * 2;
      d.position.set(Math.cos(ang) * (r - 0.012), Math.sin(ang) * (r - 0.012), i % 2 ? 0.025 : -0.025);
      d.rotation.set(0, 0, ang + Math.PI / 2);
      d.updateMatrix();
      knobs.setMatrixAt(i, d.matrix);
    }
    g.add(knobs);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(r - tyreTube * 2 + 0.004, 0.016, 8, 40), hubMat);
    g.add(rim);
    // spokes
    const spokeGeo = new THREE.CylinderGeometry(0.0035, 0.0035, r - tyreTube * 2 - 0.03, 4);
    spokeGeo.translate(0, (r - tyreTube * 2 - 0.03) / 2 + 0.035, 0);
    const spokes = new THREE.InstancedMesh(spokeGeo, rimMat, 28);
    for (let i = 0; i < 28; i++) {
      d.position.set(0, 0, i % 2 ? 0.03 : -0.03);
      d.rotation.set(i % 2 ? 0.12 : -0.12, 0, (i / 28) * Math.PI * 2);
      d.updateMatrix();
      spokes.setMatrixAt(i, d.matrix);
    }
    g.add(spokes);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.14, 14), rimMat);
    hub.rotation.x = Math.PI / 2;
    g.add(hub);
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(front ? 0.13 : 0.11, front ? 0.13 : 0.11, 0.006, 24), rimMat);
    disc.rotation.x = Math.PI / 2;
    disc.position.z = front ? -0.06 : -0.065;
    g.add(disc);
    return g;
  }

  /**
   * Sync with the simulation. `pose` is already interpolated for smooth rendering.
   */
  update(physics: BikeVisualState, pose: BikePose, dt: number) {
    this.root.position.set(pose.x, pose.y, 0);
    this.root.rotation.set(0, 0, pose.angle);

    // Visual suspension follows physics with a touch of smoothing (removes 120 Hz → display beat).
    const k = Math.min(1, dt * 30);
    for (let i = 0; i < 2; i++) this.visLen[i] = lerp(this.visLen[i], physics.wheels[i].length, k);

    const ra = this.rearAxle(this.visLen[0]);
    const fa = this.frontAxle(this.visLen[1]);
    this.rearWheel.position.copy(ra);
    this.frontWheel.position.copy(fa);
    this.rearWheel.rotation.z = -physics.rear.spin;
    this.frontWheel.rotation.z = -physics.front.spin;

    // Swingarm rotates around its pivot to reach the axle.
    const dx = ra.x - this.pivot.x;
    const dy = ra.y - this.pivot.y;
    this.swingarm.rotation.z = Math.atan2(-dy, -dx);
    this.swingarm.scale.x = Math.hypot(dx, dy) / this.swingarmRestLen;

    // Shock between frame and a point 35% along the swingarm.
    const mount = V(lerp(this.pivot.x, ra.x, 0.35), lerp(this.pivot.y, ra.y, 0.35), 0);
    placeBetween(this.shock, this.shockTop, mount);
    const springTop = this.shockTop.clone().lerp(mount, 0.08);
    const springBot = this.shockTop.clone().lerp(mount, 0.72);
    placeBetween(this.shockSpring, springTop, springBot);

    // Fork lowers slide with the front axle.
    const a = new THREE.Vector3(BIKE.front.axis.x, BIKE.front.axis.y, 0);
    for (const lower of this.forkLowers) {
      const z = lower.position.z;
      const p0 = V(fa.x, fa.y, z);
      const p1 = p0.clone().addScaledVector(a, -0.46);
      placeBetween(lower, p0, p1);
      lower.position.z = z;
    }
  }

  dispose() {
    disposeHierarchy(this.root);
  }
}
