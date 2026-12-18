import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { BIKE, BIKE_MODEL } from '../config/gameConfig';
import { lerp } from '../utils/math';
import type { BikePose, MotorcyclePhysics } from './MotorcyclePhysics';
import type { RiderFit } from './Rider';

/** What Game needs from a bike view (procedural Motorcycle or this GLB bike). */
export interface BikeView {
  readonly root: THREE.Group;
  readonly riderMount: THREE.Group;
  update(physics: MotorcyclePhysics, pose: BikePose, dt: number): void;
  dispose(): void;
  /** Rider hip/grip/peg points for this bike (default: the procedural dirt bike's). */
  readonly riderFit?: RiderFit;
}

const V = (x: number, y: number, z = 0) => new THREE.Vector3(x, y, z);

const rearAxle = (len: number) => V(BIKE.rear.mount.x + BIKE.rear.axis.x * len, BIKE.rear.mount.y + BIKE.rear.axis.y * len);
const frontAxle = (len: number) => V(BIKE.front.mount.x + BIKE.front.axis.x * len, BIKE.front.mount.y + BIKE.front.axis.y * len);

/**
 * GLB motorcycle fitted to the physics at load time: the model is scaled and rotated so its axle
 * centres sit where the suspension puts them (at BIKE_MODEL.refLength), then
 *  - the swingarm turns about its pivot and carries the rear wheel,
 *  - the fork lowers (+ mudguard) and front wheel slide along the model's fork axis,
 *  - both wheels spin with the physics.
 * Expects the part names of "Low-Poly Motorcycle #2" (see public/models/CREDITS.md).
 * Bike-local axes as the procedural bike: +x forward, +y up, +z towards the camera.
 */
export class ModelBike implements BikeView {
  readonly root = new THREE.Group();
  readonly riderMount = new THREE.Group();
  readonly riderFit: RiderFit = BIKE_MODEL.rider;
  private readonly swing = new THREE.Group();
  private readonly rearWheel = new THREE.Group();
  private readonly forkLower = new THREE.Group();
  private readonly frontWheel = new THREE.Group();
  private readonly pivot: THREE.Vector3;
  private readonly swingLen: number;
  private readonly swingRest: number;
  private readonly rearRest: THREE.Vector3;
  private readonly frontRest: THREE.Vector3;
  private readonly forkDir: THREE.Vector3;
  private readonly owned: Array<{ dispose(): void }> = [];
  private visLen = [BIKE_MODEL.refLength.rear, BIKE_MODEL.refLength.front];

  constructor(gltfScene: THREE.Object3D) {
    this.root.name = 'motorcycle-glb';
    gltfScene.updateMatrixWorld(true);
    const bike = gltfScene.getObjectByName(BIKE_MODEL.variant);
    const find = (n: string) => {
      const o = bike?.getObjectByName(n);
      if (!o) throw new Error(`bike model: part "${n}" not found`);
      return o;
    };
    const frame = find('Body_1');
    const swingNode = find('Body_2');
    const rearNode = find('Wheel_B');
    const steerNode = find('Steer');
    const frontNode = find('Wheel_F');
    const jack = find('Jack');

    // --- Model space → bike-local transform, from the two axle centres.
    const box = (o: THREE.Object3D) => new THREE.Box3().setFromObject(o);
    const cr = box(rearNode).getCenter(V(0, 0));
    const cf = box(frontNode).getCenter(V(0, 0));
    const ra0 = rearAxle(BIKE_MODEL.refLength.rear);
    const fa0 = frontAxle(BIKE_MODEL.refLength.front);
    const xh = cf.clone().sub(cr).normalize();
    const up = V(0, 1, 0);
    const yh = up.clone().addScaledVector(xh, -up.dot(xh)).normalize();
    const zh = xh.clone().cross(yh);
    const basisInv = new THREE.Matrix4().makeBasis(xh, yh, zh).transpose();
    const s = (fa0.distanceTo(ra0) / cf.distanceTo(cr)) * BIKE_MODEL.scale;
    const theta = Math.atan2(fa0.y - ra0.y, fa0.x - ra0.x);
    const M = new THREE.Matrix4()
      .makeTranslation(ra0.x, ra0.y, 0)
      .multiply(new THREE.Matrix4().makeRotationZ(theta))
      .multiply(new THREE.Matrix4().makeScale(s, s, s))
      .multiply(basisInv)
      .multiply(new THREE.Matrix4().makeTranslation(-cr.x, -cr.y, -cr.z));
    const toLocal = (p: THREE.Vector3) => p.clone().applyMatrix4(M);

    // --- Body colour (the kit's recolourable panel material).
    const recolour = new Set<THREE.Material>();
    gltfScene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (m && m.name === BIKE_MODEL.bodyMaterial && !recolour.has(m)) {
        m.color.setHex(BIKE_MODEL.bodyColor);
        recolour.add(m);
      }
    });

    // Meshes under `node`, not descending into `stop` subtrees, baked to bike-local space.
    const bake = (node: THREE.Object3D, stop: THREE.Object3D[], offset: THREE.Vector3) => {
      const out: THREE.Mesh[] = [];
      const visit = (o: THREE.Object3D) => {
        if (stop.includes(o)) return;
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) {
          const g = toFloat(mesh.geometry);
          g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(M, mesh.matrixWorld));
          g.translate(-offset.x, -offset.y, -offset.z);
          this.owned.push(g);
          const m = new THREE.Mesh(g, mesh.material);
          m.castShadow = true;
          out.push(m);
        }
        o.children.forEach(visit);
      };
      visit(node);
      return out;
    };

    // Frame: everything on Body 1 except the moving parts (and the kickstand).
    this.root.add(...bake(frame, [swingNode, steerNode, jack], V(0, 0)));

    // Rear wheel + swingarm. Pivot = the front end of the swingarm.
    this.rearRest = toLocal(cr);
    this.rearWheel.add(...bake(rearNode, [], this.rearRest));
    const armMeshes = bake(swingNode, [rearNode], V(0, 0));
    const armBox = new THREE.Box3();
    armMeshes.forEach((m) => armBox.expandByObject(m));
    this.pivot = pivotOf(armMeshes, armBox);
    armMeshes.forEach((m) => m.geometry.translate(-this.pivot.x, -this.pivot.y, 0));
    this.swing.position.copy(this.pivot);
    this.swing.add(...armMeshes);
    this.swingLen = Math.hypot(this.rearRest.x - this.pivot.x, this.rearRest.y - this.pivot.y);
    this.swingRest = Math.atan2(this.rearRest.y - this.pivot.y, this.rearRest.x - this.pivot.x);

    // Front: fork axis = steering pivot → axle. Steer triangles near the axle (lowers, mudguard) slide.
    this.frontRest = toLocal(cf);
    const head = toLocal(steerNode.getWorldPosition(V(0, 0)));
    this.forkDir = this.frontRest.clone().sub(head).setZ(0).normalize();
    this.frontWheel.add(...bake(frontNode, [], this.frontRest));
    for (const m of bake(steerNode, [frontNode], V(0, 0))) {
      const [upper, lower] = splitAlong(m.geometry as THREE.BufferGeometry, this.frontRest, this.forkDir, BIKE_MODEL.forkCut);
      this.owned.push(upper, lower);
      const um = new THREE.Mesh(upper, m.material);
      const lm = new THREE.Mesh(lower, m.material);
      um.castShadow = lm.castShadow = true;
      this.root.add(um);
      this.forkLower.add(lm);
    }

    this.root.add(this.swing, this.rearWheel, this.forkLower, this.frontWheel, this.riderMount);

    // Materials/textures are shared with the loaded scene: we own them now; the scene's geometry goes.
    const mats = new Set<THREE.Material>();
    gltfScene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.dispose();
      (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((m) => mats.add(m));
    });
    for (const m of mats) {
      const sm = m as THREE.MeshStandardMaterial;
      if (sm.map) this.owned.push(sm.map);
      this.owned.push(m);
    }
  }

  update(physics: MotorcyclePhysics, pose: BikePose, dt: number) {
    this.root.position.set(pose.x, pose.y, 0);
    this.root.rotation.set(0, 0, pose.angle);
    const k = Math.min(1, dt * 30);
    for (let i = 0; i < 2; i++) this.visLen[i] = lerp(this.visLen[i], physics.wheels[i].length, k);

    // Rear: the axle moves along the physics suspension axis; the arm swings to it (keeping its length).
    const ra = rearAxle(this.visLen[0]).sub(rearAxle(BIKE_MODEL.refLength.rear)).add(this.rearRest);
    const ang = Math.atan2(ra.y - this.pivot.y, ra.x - this.pivot.x);
    this.swing.rotation.z = ang - this.swingRest;
    this.rearWheel.position.set(this.pivot.x + Math.cos(ang) * this.swingLen, this.pivot.y + Math.sin(ang) * this.swingLen, this.rearRest.z);
    this.rearWheel.rotation.z = -physics.rear.spin;

    // Front: lowers + wheel slide along the model's fork.
    const d = this.visLen[1] - BIKE_MODEL.refLength.front;
    this.forkLower.position.copy(this.forkDir).multiplyScalar(d);
    this.frontWheel.position.copy(this.frontRest).addScaledVector(this.forkDir, d);
    this.frontWheel.rotation.z = -physics.front.spin;
  }

  dispose() {
    this.owned.forEach((o) => o.dispose());
    this.owned.length = 0;
  }
}

/** Load and fit the GLB bike; null (procedural bike is used) if disabled or anything fails. */
export async function loadModelBike(): Promise<ModelBike | null> {
  if (!BIKE_MODEL.url) return null;
  try {
    const gltf = await new GLTFLoader().loadAsync((import.meta.env?.BASE_URL ?? '/') + BIKE_MODEL.url);
    return new ModelBike(gltf.scene);
  } catch (e) {
    console.warn('[bike] GLB bike not loaded, using the procedural bike', e);
    return null;
  }
}

/** Copy a geometry with plain float attributes (quantized GLBs store int16/int8). */
function toFloat(src: THREE.BufferGeometry) {
  const g = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(src.attributes)) {
    const attr = a as THREE.BufferAttribute;
    const arr = new Float32Array(attr.count * attr.itemSize);
    for (let i = 0; i < attr.count; i++) for (let c = 0; c < attr.itemSize; c++) arr[i * attr.itemSize + c] = attr.getComponent(i, c);
    g.setAttribute(name, new THREE.BufferAttribute(arr, attr.itemSize));
  }
  if (src.index) g.setIndex(Array.from(src.index.array as ArrayLike<number>));
  return g;
}

/** Swingarm pivot: centre of the arm's forward-most vertices (bike-local). */
function pivotOf(meshes: THREE.Mesh[], box: THREE.Box3) {
  const front = box.max.x - BIKE_MODEL.pivotBand;
  const sum = V(0, 0);
  let n = 0;
  const p = V(0, 0);
  for (const m of meshes) {
    const pos = (m.geometry as THREE.BufferGeometry).attributes.position;
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i);
      if (p.x >= front) {
        sum.add(p);
        n++;
      }
    }
  }
  return n ? sum.divideScalar(n).setZ(0) : V(box.max.x, (box.min.y + box.max.y) / 2);
}

/** Split triangles by height above `axle` along -dir: below `cut` → lower part. Both non-indexed. */
function splitAlong(g: THREE.BufferGeometry, axle: THREE.Vector3, dir: THREE.Vector3, cut: number): [THREE.BufferGeometry, THREE.BufferGeometry] {
  const src = g.index ? g.toNonIndexed() : g;
  const names = Object.keys(src.attributes);
  const upper: Record<string, number[]> = {};
  const lower: Record<string, number[]> = {};
  names.forEach((n) => ((upper[n] = []), (lower[n] = [])));
  const pos = src.attributes.position;
  const c = V(0, 0);
  const t = V(0, 0);
  for (let i = 0; i < pos.count; i += 3) {
    c.set(0, 0, 0);
    for (let k = 0; k < 3; k++) c.add(t.fromBufferAttribute(pos, i + k));
    c.divideScalar(3);
    const h = -c.sub(axle).dot(dir); // height above the axle along the fork
    const out = h < cut ? lower : upper;
    for (const n of names) {
      const a = src.attributes[n];
      for (let k = 0; k < 3; k++) for (let j = 0; j < a.itemSize; j++) out[n].push(a.getComponent(i + k, j));
    }
  }
  const make = (d: Record<string, number[]>) => {
    const r = new THREE.BufferGeometry();
    for (const n of names) r.setAttribute(n, new THREE.Float32BufferAttribute(d[n], src.attributes[n].itemSize));
    return r;
  };
  if (src !== g) src.dispose();
  return [make(upper), make(lower)];
}
