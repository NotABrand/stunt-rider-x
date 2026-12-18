import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { TRACK } from '../config/gameConfig';
import { createNoise2D } from '../utils/noise';
import { createRng } from '../utils/random';
import type { TerrainField } from './Terrain';
import { gapInfo, surfaceAt, type TrackLayout } from './TrackLayout';
import { createBannerTexture } from './textures';

/**
 * Environment dressing. Everything repeated is an InstancedMesh (one draw call per kind).
 */
export class Props {
  readonly group = new THREE.Group();
  private readonly disposables: Array<{ dispose(): void }> = [];
  private readonly flags: THREE.Mesh[] = [];
  private time = 0;

  constructor(layout: TrackLayout, field: TerrainField) {
    this.group.name = 'props';
    const rng = createRng(1234);
    const hw = TRACK.width / 2;

    // ---------- Rocks (3 shapes) ----------
    const rockMat = new THREE.MeshStandardMaterial({ color: 0xa8714f, roughness: 0.93, flatShading: true });
    this.disposables.push(rockMat);
    const rockGeos = [0, 1, 2].map((s) => this.rockGeometry(s));
    const perShape = 110;
    const rockMeshes = rockGeos.map((g) => {
      const m = new THREE.InstancedMesh(g, rockMat, perShape);
      m.castShadow = true;
      m.receiveShadow = true;
      this.group.add(m);
      return m;
    });
    const dummy = new THREE.Object3D();
    const xMin = layout.pieces[0].points[0].x - 40;
    const xMax = layout.endX + 120;
    for (let k = 0; k < rockMeshes.length; k++) {
      let placed = 0;
      for (let tries = 0; placed < perShape && tries < perShape * 20; tries++) {
        const x = rng.range(xMin, xMax);
        const side = rng.sign();
        // more rocks near the canyon walls, a few scattered near the track
        const z = side * (rng.next() < 0.3 ? rng.range(hw + 4, 18) : rng.range(18, 75));
        if (Math.abs(z) < 16 && gapInfo(layout, x).inGap) continue;
        const big = Math.abs(z) > 30 ? rng.range(1.5, 4.5) : rng.range(0.25, 1.3);
        const y = field.height(x, z);
        dummy.position.set(x, y - big * 0.25, z);
        dummy.rotation.set(rng.range(0, 0.4), rng.range(0, Math.PI * 2), rng.range(0, 0.4));
        dummy.scale.set(big * rng.range(0.8, 1.4), big * rng.range(0.6, 1.0), big * rng.range(0.8, 1.3));
        dummy.updateMatrix();
        rockMeshes[k].setMatrixAt(placed++, dummy.matrix);
      }
      rockMeshes[k].count = placed;
      rockMeshes[k].instanceMatrix.needsUpdate = true;
    }

    // ---------- Saguaro cacti ----------
    const cactusGeo = this.cactusGeometry();
    const cactusMat = new THREE.MeshStandardMaterial({ color: 0x4f6b3a, roughness: 0.8 });
    this.disposables.push(cactusGeo, cactusMat);
    const cacti = new THREE.InstancedMesh(cactusGeo, cactusMat, 70);
    cacti.castShadow = true;
    let nc = 0;
    for (let tries = 0; nc < 70 && tries < 1000; tries++) {
      const x = rng.range(xMin, xMax);
      const z = rng.sign() * rng.range(hw + 6, 40);
      if (gapInfo(layout, x).inGap) continue;
      const s = rng.range(0.7, 1.4);
      dummy.position.set(x, field.height(x, z) - 0.1, z);
      dummy.rotation.set(0, rng.range(0, Math.PI * 2), 0);
      dummy.scale.set(s, s * rng.range(0.85, 1.2), s);
      dummy.updateMatrix();
      cacti.setMatrixAt(nc++, dummy.matrix);
    }
    cacti.count = nc;
    this.group.add(cacti);

    // ---------- Dry shrubs ----------
    const shrubGeo = new THREE.IcosahedronGeometry(0.5, 0);
    const shrubMat = new THREE.MeshStandardMaterial({ color: 0x7d6b3e, roughness: 1, flatShading: true });
    this.disposables.push(shrubGeo, shrubMat);
    const shrubs = new THREE.InstancedMesh(shrubGeo, shrubMat, 260);
    let ns = 0;
    for (let tries = 0; ns < 260 && tries < 3000; tries++) {
      const x = rng.range(xMin, xMax);
      const z = rng.sign() * rng.range(hw + 1.5, 45);
      const s = rng.range(0.35, 1.1);
      dummy.position.set(x, field.height(x, z) + s * 0.15, z);
      dummy.rotation.set(0, rng.range(0, 6), 0);
      dummy.scale.set(s, s * 0.6, s);
      dummy.updateMatrix();
      shrubs.setMatrixAt(ns++, dummy.matrix);
    }
    shrubs.count = ns;
    this.group.add(shrubs);

    // ---------- Tyre stacks beside every take-off & landing ----------
    const tyreGeo = new THREE.TorusGeometry(0.36, 0.14, 8, 16);
    tyreGeo.rotateX(Math.PI / 2);
    const tyreMat = new THREE.MeshStandardMaterial({ color: 0x1b1b1d, roughness: 0.85 });
    this.disposables.push(tyreGeo, tyreMat);
    const tyrePositions: THREE.Vector3[] = [];
    for (const [a, b] of layout.gaps) {
      for (const gx of [a - 1.2, b + 1.6]) {
        for (const side of [-1, 1]) {
          const z = side * (hw + 1.1);
          const baseY = field.height(gx, z);
          const stack = 3 + Math.floor(rng.next() * 2);
          for (let i = 0; i < stack; i++) tyrePositions.push(new THREE.Vector3(gx + rng.range(-0.05, 0.05), baseY + 0.14 + i * 0.27, z));
        }
      }
    }
    const tyres = new THREE.InstancedMesh(tyreGeo, tyreMat, tyrePositions.length);
    tyrePositions.forEach((p, i) => {
      dummy.position.copy(p);
      dummy.rotation.set(0, rng.range(0, 3), 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      tyres.setMatrixAt(i, dummy.matrix);
    });
    tyres.castShadow = true;
    this.group.add(tyres);

    // ---------- Gates ----------
    this.addGate(layout, field, layout.startX, 'STUNT RIDER X', '#c4161c');
    this.addGate(layout, field, layout.finishX, 'FINISH', '#c4161c');

    // ---------- Checkpoint flags ----------
    const poleGeo = new THREE.CylinderGeometry(0.05, 0.05, 4, 8);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0xdddddd, metalness: 0.6, roughness: 0.3 });
    const flagGeo = new THREE.PlaneGeometry(1.4, 0.9, 8, 1);
    flagGeo.translate(0.7, 0, 0);
    const flagMat = new THREE.MeshStandardMaterial({ color: 0xff6a00, side: THREE.DoubleSide, roughness: 0.7, emissive: 0x401800 });
    this.disposables.push(poleGeo, poleMat, flagGeo, flagMat);
    for (const cx of layout.checkpoints) {
      const y = surfaceAt(layout, cx) ?? 0;
      for (const side of [-1, 1]) {
        const pole = new THREE.Mesh(poleGeo, poleMat);
        pole.position.set(cx, y + 2, side * (hw + 0.6));
        pole.castShadow = true;
        this.group.add(pole);
        const flag = new THREE.Mesh(flagGeo, flagMat);
        flag.position.set(cx, y + 3.5, side * (hw + 0.6));
        flag.rotation.y = Math.PI;
        this.flags.push(flag);
        this.group.add(flag);
      }
    }
  }

  /** Flags flutter. */
  update(dt: number) {
    this.time += dt;
    for (let i = 0; i < this.flags.length; i++) {
      const f = this.flags[i];
      f.rotation.y = Math.PI + Math.sin(this.time * 3 + i) * 0.25;
    }
  }

  private addGate(layout: TrackLayout, field: TerrainField, x: number, text: string, color: string) {
    const hw = TRACK.width / 2;
    const y = surfaceAt(layout, x) ?? 0;
    const g = new THREE.Group();
    const pillarGeo = new THREE.BoxGeometry(0.6, 6, 0.6);
    const pillarMat = new THREE.MeshStandardMaterial({ color: 0x222226, metalness: 0.7, roughness: 0.35 });
    const tex = createBannerTexture(text, color, '#ffffff');
    const bannerMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.25 });
    const bannerGeo = new THREE.BoxGeometry(0.3, 1.5, hw * 2 + 2.4);
    this.disposables.push(pillarGeo, pillarMat, tex, bannerMat, bannerGeo);
    for (const side of [-1, 1]) {
      const p = new THREE.Mesh(pillarGeo, pillarMat);
      const z = side * (hw + 1.2);
      const gy = Math.min(y, field.height(x, z));
      p.position.set(x, gy + 3, z);
      p.castShadow = true;
      g.add(p);
    }
    // Banner: map the text onto the faces seen by the camera (-x and +z sides use the same texture).
    const banner = new THREE.Mesh(bannerGeo, [bannerMat, bannerMat, pillarMat, pillarMat, bannerMat, bannerMat]);
    banner.position.set(x, y + 5.6, 0);
    banner.castShadow = true;
    g.add(banner);
    this.group.add(g);
  }

  private rockGeometry(seed: number) {
    const geo = new THREE.DodecahedronGeometry(1, 1);
    const n = createNoise2D(100 + seed);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const d = 1 + n.noise(v.x * 1.7 + seed, v.y * 1.7 + v.z) * 0.28;
      v.multiplyScalar(d);
      if (v.y < -0.3) v.y = -0.3 + (v.y + 0.3) * 0.3; // flat-ish bottom
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    geo.computeVertexNormals();
    this.disposables.push(geo);
    return geo;
  }

  private cactusGeometry() {
    const parts: THREE.BufferGeometry[] = [];
    const trunk = new THREE.CylinderGeometry(0.28, 0.32, 4.2, 10);
    trunk.translate(0, 2.1, 0);
    parts.push(trunk);
    const top = new THREE.SphereGeometry(0.28, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2);
    top.translate(0, 4.2, 0);
    parts.push(top);
    for (const [side, h, len] of [
      [1, 1.8, 1.3],
      [-1, 2.4, 1.0],
    ] as const) {
      const elbow = new THREE.CylinderGeometry(0.19, 0.19, 0.7, 8);
      elbow.rotateZ(Math.PI / 2);
      elbow.translate(side * 0.45, h, 0);
      parts.push(elbow);
      const arm = new THREE.CylinderGeometry(0.19, 0.2, len, 8);
      arm.translate(side * 0.78, h + len / 2, 0);
      parts.push(arm);
      const cap = new THREE.SphereGeometry(0.19, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2);
      cap.translate(side * 0.78, h + len, 0);
      parts.push(cap);
    }
    const merged = mergeGeometries(parts.map((p) => p.toNonIndexed()))!;
    parts.forEach((p) => p.dispose());
    merged.computeVertexNormals();
    return merged;
  }

  dispose() {
    for (const d of this.disposables) d.dispose();
  }
}
