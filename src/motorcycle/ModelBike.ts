import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { BIKE, BIKE_MODEL } from '../config/gameConfig';
import { lerp } from '../utils/math';
import type { BikePose } from './MotorcyclePhysics';
import type { RiderFit } from './Rider';

/** The simulation state a bike view reads (MotorcyclePhysics, or a ghost's recorded pose). */
export interface BikeVisualState {
  readonly wheels: ReadonlyArray<{ readonly length: number }>;
  readonly rear: { readonly spin: number };
  readonly front: { readonly spin: number };
}

/** What Game needs from a bike view (procedural Motorcycle or this GLB bike). */
export interface BikeView {
  readonly root: THREE.Group;
  readonly riderMount: THREE.Group;
  update(physics: BikeVisualState, pose: BikePose, dt: number): void;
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
  private visSpin = [0, 0];
  private lastSpin: number[] | null = null;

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

    // --- Model space → bike-local transform, from the two wheels' true hubs and axles
    // (fitted to the tyre vertices: bounding boxes are off-centre and the wheels sit slightly tilted).
    const wr = wheelFit(rearNode);
    const wf = wheelFit(frontNode);
    const cr = wr.centre;
    const cf = wf.centre;
    const ra0 = rearAxle(BIKE_MODEL.refLength.rear);
    const fa0 = frontAxle(BIKE_MODEL.refLength.front);
    const xh = cf.clone().sub(cr).normalize();
    // Lateral axis: mean of the two axles, sign chosen to match x × up (camera side).
    const side = xh.clone().cross(V(0, 1, 0));
    const ar = wr.axis.clone().multiplyScalar(Math.sign(wr.axis.dot(side)) || 1);
    const af = wf.axis.clone().multiplyScalar(Math.sign(wf.axis.dot(side)) || 1);
    const zh = ar.clone().add(af);
    zh.addScaledVector(xh, -zh.dot(xh)).normalize();
    const yh = zh.clone().cross(xh);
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
    // A wheel's meshes, centred on its hub, spin axis turned onto z, tyre scaled to the physics radius.
    const bakeWheel = (node: THREE.Object3D, w: WheelFit, radius: number) => {
      const axis = w.axis.clone().transformDirection(M);
      if (axis.z < 0) axis.negate();
      const fix = new THREE.Matrix4()
        .makeScale(radius / (w.radius * s), radius / (w.radius * s), 1)
        .multiply(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(axis, V(0, 0, 1))));
      const meshes = bake(node, [], toLocal(w.centre));
      meshes.forEach((m) => m.geometry.applyMatrix4(fix));
      // The model's tyre is a 16-sided ring: it rolls with flat spots. Swap it for a round lathe.
      for (const m of [...meshes]) {
        const g = m.geometry as THREE.BufferGeometry;
        if (!g.attributes.uv) continue;
        const [tyre, rest] = splitBy(g, (c) => Math.hypot(c.x, c.y) > BIKE_MODEL.tyreInner);
        if (!tyre.attributes.position.count) {
          tyre.dispose();
          rest.dispose();
          continue;
        }
        g.dispose();
        m.geometry = rest;
        const round = roundTyre(tyre, radius, BIKE_MODEL.tyreSegments);
        tyre.dispose();
        this.owned.push(rest, round);
        const tm = new THREE.Mesh(round, m.material);
        tm.castShadow = true;
        meshes.push(tm);
      }
      return meshes;
    };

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
    this.rearWheel.add(...bakeWheel(rearNode, wr, BIKE.rear.radius));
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
    this.frontWheel.add(...bakeWheel(frontNode, wf, BIKE.front.radius));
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

  update(physics: BikeVisualState, pose: BikePose, dt: number) {
    this.root.position.set(pose.x, pose.y, 0);
    this.root.rotation.set(0, 0, pose.angle);
    const k = Math.min(1, dt * 30);
    for (let i = 0; i < 2; i++) this.visLen[i] = lerp(this.visLen[i], physics.wheels[i].length, k);

    // Rear: the axle moves along the physics suspension axis; the arm swings to it (keeping its length).
    const ra = rearAxle(this.visLen[0]).sub(rearAxle(BIKE_MODEL.refLength.rear)).add(this.rearRest);
    const ang = Math.atan2(ra.y - this.pivot.y, ra.x - this.pivot.x);
    this.swing.rotation.z = ang - this.swingRest;
    this.rearWheel.position.set(this.pivot.x + Math.cos(ang) * this.swingLen, this.pivot.y + Math.sin(ang) * this.swingLen, this.rearRest.z);
    // Visual spin follows the physics but turns at most `maxSpinStep` per frame: faster, the
    // 14-spoke rims strobe (wagon-wheel effect) and look like they shudder or roll backwards.
    const spins = [physics.rear.spin, physics.front.spin];
    if (!this.lastSpin) this.lastSpin = spins.slice();
    for (let i = 0; i < 2; i++) {
      const d = spins[i] - this.lastSpin[i];
      this.visSpin[i] += Math.max(-BIKE_MODEL.maxSpinStep, Math.min(BIKE_MODEL.maxSpinStep, d));
      this.lastSpin[i] = spins[i];
    }
    this.rearWheel.rotation.z = -this.visSpin[0];

    // Front: lowers + wheel slide along the model's fork.
    const d = this.visLen[1] - BIKE_MODEL.refLength.front;
    this.forkLower.position.copy(this.forkDir).multiplyScalar(d);
    this.frontWheel.position.copy(this.frontRest).addScaledVector(this.forkDir, d);
    this.frontWheel.rotation.z = -this.visSpin[1];
  }

  dispose() {
    this.owned.forEach((o) => o.dispose());
    this.owned.length = 0;
  }
}

/** Set once a load has failed: later calls (the ghost's bike) go straight to the procedural bike. */
let modelFailed = false;

/**
 * Load and fit the GLB bike; null (procedural bike is used) if disabled or anything fails.
 * Never hangs: three's FileLoader can leave a failed URL "in flight" (e.g. file:// in the single-file build),
 * so a second load of it would wait forever. Failures are remembered and loads time out.
 */
export async function loadModelBike(): Promise<ModelBike | null> {
  if (!BIKE_MODEL.url || modelFailed) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const url = (import.meta.env?.BASE_URL ?? '/') + BIKE_MODEL.url;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timed out after ${BIKE_MODEL.loadTimeout} s`)), BIKE_MODEL.loadTimeout * 1000);
    });
    const gltf = await Promise.race([new GLTFLoader().loadAsync(url), timeout]);
    return new ModelBike(gltf.scene);
  } catch (e) {
    modelFailed = true;
    console.warn('[bike] GLB bike not loaded, using the procedural bike', e);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

interface WheelFit {
  centre: THREE.Vector3;
  axis: THREE.Vector3;
  radius: number;
}

/**
 * A wheel's hub, spin axis and tyre radius in model (world) space: axis = least-spread direction of
 * its vertices; hub = least-squares circle through the outer tyre vertices, in the wheel plane.
 */
function wheelFit(node: THREE.Object3D): WheelFit {
  const pts: THREE.Vector3[] = [];
  node.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const pos = mesh.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) pts.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld));
  });
  const mean = pts.reduce((a, p) => a.add(p), V(0, 0)).divideScalar(pts.length);
  const C = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const p of pts) {
    const d = [p.x - mean.x, p.y - mean.y, p.z - mean.z];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i * 3 + j] += d[i] * d[j];
  }
  // Smallest-eigenvalue eigenvector via power iteration on (trace·I − C).
  const tr = C[0] + C[4] + C[8];
  let a = V(0.3, 0.2, 1).normalize();
  for (let k = 0; k < 200; k++) {
    const b = V(
      tr * a.x - (C[0] * a.x + C[1] * a.y + C[2] * a.z),
      tr * a.y - (C[3] * a.x + C[4] * a.y + C[5] * a.z),
      tr * a.z - (C[6] * a.x + C[7] * a.y + C[8] * a.z),
    ).normalize();
    a = b;
  }
  const u = Math.abs(a.x) < 0.9 ? V(1, 0, 0) : V(0, 1, 0);
  u.addScaledVector(a, -u.dot(a)).normalize();
  const w = a.clone().cross(u);
  const flat = pts.map((p) => {
    const d = p.clone().sub(mean);
    return [d.dot(u), d.dot(w), d.dot(a)];
  });
  const rmax = Math.max(...flat.map(([x, y]) => Math.hypot(x, y)));
  const outer = flat.filter(([x, y]) => Math.hypot(x, y) > rmax * 0.9);
  // Kasa circle fit: x² + y² + D x + E y + F = 0.
  let sxx = 0, sxy = 0, syy = 0, sx = 0, sy = 0, sxz = 0, syz = 0, sz = 0, saz = 0;
  for (const [x, y, h] of outer) {
    const z = x * x + y * y;
    sxx += x * x; sxy += x * y; syy += y * y; sx += x; sy += y;
    sxz += x * z; syz += y * z; sz += z; saz += h;
  }
  const n = outer.length;
  const [D, E, F] = solve3([sxx, sxy, sx, sxy, syy, sy, sx, sy, n], [-sxz, -syz, -sz]);
  const cx = -D / 2;
  const cy = -E / 2;
  const radius = Math.sqrt(Math.max(1e-9, cx * cx + cy * cy - F));
  const centre = mean.clone().addScaledVector(u, cx).addScaledVector(w, cy).addScaledVector(a, saz / n);
  return { centre, axis: a, radius };
}

function solve3(m: number[], r: number[]) {
  const det = (q: number[]) => q[0] * (q[4] * q[8] - q[5] * q[7]) - q[1] * (q[3] * q[8] - q[5] * q[6]) + q[2] * (q[3] * q[7] - q[4] * q[6]);
  const d = det(m) || 1e-12;
  return [0, 1, 2].map((c) => {
    const q = m.slice();
    for (let i = 0; i < 3; i++) q[i * 3 + c] = r[i];
    return det(q) / d;
  });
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
  const t = V(0, 0);
  // [upper, lower]: "lower" = height above the axle along the fork below `cut`.
  const [lower, upper] = splitBy(g, (c) => -t.copy(c).sub(axle).dot(dir) < cut);
  return [upper, lower];
}

/**
 * Round tyre from a low-poly one (wheel space, spin axis = z): its cross-section is read from the vertices
 * at one corner of the ring and turned into a lathe, scaled so the tread sits at `radius`.
 * UVs all point at the tread's texel (the model's texture is a colour atlas).
 */
function roundTyre(tyre: THREE.BufferGeometry, radius: number, segments: number) {
  const pos = tyre.attributes.position;
  const uv = tyre.attributes.uv;
  const p = V(0, 0);
  let top = 0;
  let topR = -1;
  for (let i = 0; i < pos.count; i++) {
    const r = Math.hypot(pos.getX(i), pos.getY(i));
    if (r > topR) ((topR = r), (top = i));
  }
  const corner = Math.atan2(pos.getY(top), pos.getX(top));
  const seen = new Map<string, THREE.Vector2>();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    const a = Math.atan2(p.y, p.x);
    if (Math.abs(Math.atan2(Math.sin(a - corner), Math.cos(a - corner))) > 0.02) continue;
    const r = Math.hypot(p.x, p.y);
    seen.set(`${r.toFixed(4)}|${p.z.toFixed(4)}`, new THREE.Vector2(r, p.z));
  }
  const prof = [...seen.values()];
  const cen = prof.reduce((a, q) => a.add(q), new THREE.Vector2()).divideScalar(prof.length);
  // Counter-clockwise in (r, z) → outward-facing lathe.
  prof.sort((a, b) => Math.atan2(a.y - cen.y, a.x - cen.x) - Math.atan2(b.y - cen.y, b.x - cen.x));
  const k = radius / topR;
  const pts = prof.map((q) => new THREE.Vector2(q.x * k, q.y));
  pts.push(pts[0].clone());
  const g = new THREE.LatheGeometry(pts, segments);
  g.rotateX(Math.PI / 2); // lathe axis y → wheel axis z
  const u = uv.getX(top);
  const v = uv.getY(top);
  const uvs = g.attributes.uv;
  for (let i = 0; i < uvs.count; i++) uvs.setXY(i, u, v);
  return g;
}

/** Split triangles by a test on their centroid → [matching, rest]. Both non-indexed. */
function splitBy(g: THREE.BufferGeometry, test: (centroid: THREE.Vector3) => boolean): [THREE.BufferGeometry, THREE.BufferGeometry] {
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
    const out = test(c) ? upper : lower;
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
