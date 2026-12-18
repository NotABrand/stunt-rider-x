import * as THREE from 'three';

/** Shared helpers for building procedural models out of primitives. */

const UP = new THREE.Vector3(0, 1, 0);
const tmpDir = new THREE.Vector3();

/** Unit-height cylinder, scaled and oriented each frame by `placeBetween`. */
export function unitCylinder(radiusTop: number, radiusBottom: number, segments = 10) {
  const g = new THREE.CylinderGeometry(radiusTop, radiusBottom, 1, segments);
  return g;
}

/** Positions a Y-aligned, unit-height mesh so it spans from a to b. */
export function placeBetween(obj: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3) {
  tmpDir.subVectors(b, a);
  const len = tmpDir.length();
  obj.position.addVectors(a, b).multiplyScalar(0.5);
  if (len > 1e-5) obj.quaternion.setFromUnitVectors(UP, tmpDir.divideScalar(len));
  obj.scale.set(1, len, 1);
}

/** Static tube between two points (geometry baked to its length). */
export function tube(a: THREE.Vector3, b: THREE.Vector3, r: number, mat: THREE.Material, segments = 10) {
  const len = a.distanceTo(b);
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, segments), mat);
  m.position.addVectors(a, b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(UP, tmpDir.subVectors(b, a).normalize());
  m.castShadow = true;
  return m;
}

/** Rounded box. */
export function roundedBox(w: number, h: number, d: number, r: number, mat: THREE.Material) {
  const shape = new THREE.Shape();
  const x = -w / 2;
  const y = -h / 2;
  r = Math.min(r, w / 2, h / 2);
  shape.moveTo(x + r, y);
  shape.lineTo(x + w - r, y);
  shape.quadraticCurveTo(x + w, y, x + w, y + r);
  shape.lineTo(x + w, y + h - r);
  shape.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  shape.lineTo(x + r, y + h);
  shape.quadraticCurveTo(x, y + h, x, y + h - r);
  shape.lineTo(x, y + r);
  shape.quadraticCurveTo(x, y, x + r, y);
  const bevel = Math.min(r * 0.6, d * 0.3);
  const g = new THREE.ExtrudeGeometry(shape, { depth: d - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 4 });
  g.translate(0, 0, -(d - bevel * 2) / 2);
  const m = new THREE.Mesh(g, mat);
  m.castShadow = true;
  return m;
}

/**
 * Two-bone IK: returns the middle joint for a limb from `root` to `target`,
 * bending towards `pole`.
 */
export function solveTwoBone(
  root: THREE.Vector3,
  target: THREE.Vector3,
  l1: number,
  l2: number,
  pole: THREE.Vector3,
  out: THREE.Vector3,
) {
  const dir = tmpDir.subVectors(target, root);
  let d = dir.length();
  d = Math.min(Math.max(d, Math.abs(l1 - l2) + 1e-3), l1 + l2 - 1e-3);
  dir.normalize();
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  const perp = pole.clone().sub(dir.clone().multiplyScalar(pole.dot(dir)));
  if (perp.lengthSq() < 1e-8) perp.set(0, 1, 0);
  perp.normalize();
  out.copy(root).addScaledVector(dir, a).addScaledVector(perp, h);
  return out;
}

export function makeCanvasTexture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Collects disposables of a hierarchy. */
export function disposeHierarchy(root: THREE.Object3D) {
  const seen = new Set<unknown>();
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry && !seen.has(m.geometry)) {
      seen.add(m.geometry);
      m.geometry.dispose();
    }
    const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
    for (const mat of mats) {
      if (seen.has(mat)) continue;
      seen.add(mat);
      for (const v of Object.values(mat)) if (v instanceof THREE.Texture && !seen.has(v)) {
        seen.add(v);
        v.dispose();
      }
      mat.dispose();
    }
  });
}
