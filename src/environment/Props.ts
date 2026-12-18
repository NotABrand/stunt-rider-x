import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { TRACK } from '../config/gameConfig';
import type { PropSpec, Theme } from '../config/themes';
import type { PropModels } from './PropModels';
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

  constructor(layout: TrackLayout, field: TerrainField, theme: Theme, scale = 1, models?: PropModels) {
    this.group.name = 'props';
    const rng = createRng(1234);
    const hw = TRACK.width / 2;
    const dummy = new THREE.Object3D();
    const xMin = layout.pieces[0].points[0].x - 40;
    const xMax = layout.endX + 120;
    const snowy = theme.id === 'snow';

    if (models) this.disposables.push(models);
    for (const s of theme.props) {
      let spec: PropSpec = s;
      if (s.kind === 'model') {
        const files = (s.models ?? []).filter((u) => models?.parts.has(u));
        if (files.length) {
          this.placeModels(s, files, models!, Math.max(1, Math.round(s.count * scale)), layout, field, rng, xMin, xMax);
          continue;
        }
        if (!s.fallback) continue;
        spec = { ...s, kind: s.fallback, count: s.count * (s.models?.length ?? 1) };
      }
      const count = Math.max(1, Math.round(spec.count * scale));
      const side = () => spec.side ?? rng.sign();
      switch (spec.kind) {
        case 'rock': {
          // 3 shapes; more rocks out by the walls, a few scattered near the track.
          const rockMat = new THREE.MeshStandardMaterial({ color: spec.color, roughness: 0.93, flatShading: true });
          this.disposables.push(rockMat);
          const rockGeos = [0, 1, 2].map((sd) => this.rockGeometry(sd));
          const near = Math.min(18, spec.zMax);
          for (const g of rockGeos) {
            const m = this.inst(g, rockMat, count, true);
            let placed = 0;
            for (let tries = 0; placed < count && tries < count * 20; tries++) {
              const x = rng.range(xMin, xMax);
              const sd = side();
              const z = sd * (rng.next() < 0.3 ? rng.range(hw + 4, near) : rng.range(near, spec.zMax));
              if (Math.abs(z) < 16 && gapInfo(layout, x).inGap) continue;
              const big = Math.abs(z) > 30 ? rng.range(1.5, 4.5) : rng.range(0.25, 1.3);
              const y = field.height(x, z);
              dummy.position.set(x, y - big * 0.25, z);
              dummy.rotation.set(rng.range(0, 0.4), rng.range(0, Math.PI * 2), rng.range(0, 0.4));
              dummy.scale.set(big * rng.range(0.8, 1.4), big * rng.range(0.6, 1.0), big * rng.range(0.8, 1.3));
              dummy.updateMatrix();
              m.setMatrixAt(placed++, dummy.matrix);
            }
            m.count = placed;
            m.instanceMatrix.needsUpdate = true;
          }
          break;
        }
        case 'cactus': {
          const m = this.inst(this.own(this.cactusGeometry()), this.mat(spec.color, 0.8), count, true);
          let nc = 0;
          for (let tries = 0; nc < count && tries < count * 15; tries++) {
            const x = rng.range(xMin, xMax);
            const z = side() * rng.range(hw + spec.zMin, spec.zMax);
            if (gapInfo(layout, x).inGap) continue;
            const sc = rng.range(0.7, 1.4);
            dummy.position.set(x, field.height(x, z) - 0.1, z);
            dummy.rotation.set(0, rng.range(0, Math.PI * 2), 0);
            dummy.scale.set(sc, sc * rng.range(0.85, 1.2), sc);
            dummy.updateMatrix();
            m.setMatrixAt(nc++, dummy.matrix);
          }
          m.count = nc;
          break;
        }
        case 'shrub':
        case 'mound':
        case 'tuft': {
          // Ground cover: dry shrubs / ferns, snow mounds, grass tufts.
          const geo =
            spec.kind === 'tuft' ? this.tuftGeometry() : spec.kind === 'mound' ? this.own(new THREE.IcosahedronGeometry(1, 1)) : this.own(new THREE.IcosahedronGeometry(0.5, 0));
          const m = this.inst(geo, new THREE.MeshStandardMaterial({ color: spec.color, roughness: spec.kind === 'mound' ? 0.7 : 1, flatShading: spec.kind !== 'mound' }), count, false);
          this.disposables.push(m.material as THREE.Material);
          let ns = 0;
          for (let tries = 0; ns < count && tries < count * 12; tries++) {
            const x = rng.range(xMin, xMax);
            const z = side() * rng.range(hw + spec.zMin, spec.zMax);
            if (spec.kind === 'mound') {
              const sc = rng.range(0.6, 2.4);
              dummy.position.set(x, field.height(x, z) - sc * 0.15, z);
              dummy.rotation.set(0, rng.range(0, 6), 0);
              dummy.scale.set(sc * rng.range(1, 1.8), sc * 0.32, sc);
            } else {
              const sc = rng.range(0.35, 1.1);
              dummy.position.set(x, field.height(x, z) + (spec.kind === 'tuft' ? 0 : sc * 0.15), z);
              dummy.rotation.set(0, rng.range(0, 6), 0);
              dummy.scale.set(sc, sc * (spec.kind === 'tuft' ? 1 : 0.6), sc);
            }
            dummy.updateMatrix();
            m.setMatrixAt(ns++, dummy.matrix);
          }
          m.count = ns;
          break;
        }
        case 'pine': {
          const m = this.inst(this.pineGeometry(spec.color, snowy), this.vcMat(), count, true);
          let n = 0;
          for (let tries = 0; n < count && tries < count * 15; tries++) {
            const x = rng.range(xMin, xMax);
            const z = side() * rng.range(hw + spec.zMin, spec.zMax);
            if (Math.abs(z) < 30 && gapInfo(layout, x).inGap) continue;
            const sc = rng.range(0.75, 1.7) * (Math.abs(z) > 40 ? 1.3 : 1);
            dummy.position.set(x, field.height(x, z) - 0.2, z);
            dummy.rotation.set(0, rng.range(0, 6), 0);
            dummy.scale.set(sc, sc * rng.range(0.9, 1.25), sc);
            dummy.updateMatrix();
            m.setMatrixAt(n++, dummy.matrix);
          }
          m.count = n;
          break;
        }
        case 'log': {
          const geo = this.own(new THREE.CylinderGeometry(0.24, 0.28, 3.2, 9));
          geo.rotateZ(Math.PI / 2);
          const m = this.inst(geo, this.mat(spec.color, 0.9), count, true);
          let n = 0;
          for (let tries = 0; n < count && tries < count * 15; tries++) {
            const x = rng.range(xMin, xMax);
            const z = side() * rng.range(hw + spec.zMin, spec.zMax);
            if (gapInfo(layout, x).inGap) continue;
            dummy.position.set(x, field.height(x, z) + 0.15, z);
            dummy.rotation.set(0, rng.range(0, Math.PI), rng.range(-0.08, 0.08));
            dummy.scale.setScalar(rng.range(0.7, 1.3));
            dummy.updateMatrix();
            m.setMatrixAt(n++, dummy.matrix);
          }
          m.count = n;
          break;
        }
        case 'basalt':
        case 'ember': {
          const ember = spec.kind === 'ember';
          const geo = ember ? this.own(new THREE.IcosahedronGeometry(0.35, 0)) : this.basaltGeometry();
          const mat = ember
            ? new THREE.MeshStandardMaterial({ color: 0x1a0c08, emissive: spec.color, emissiveIntensity: 2.2, roughness: 0.8, flatShading: true })
            : new THREE.MeshStandardMaterial({ color: spec.color, roughness: 0.85, flatShading: true });
          this.disposables.push(mat);
          const m = this.inst(geo, mat, count, !ember);
          let n = 0;
          for (let tries = 0; n < count && tries < count * 15; tries++) {
            const x = rng.range(xMin, xMax);
            const z = side() * rng.range(hw + spec.zMin, spec.zMax);
            if (Math.abs(z) < 20 && gapInfo(layout, x).inGap) continue;
            const sc = ember ? rng.range(0.6, 1.6) : rng.range(0.8, 2.2);
            dummy.position.set(x, field.height(x, z) - (ember ? 0.1 : 0.4), z);
            dummy.rotation.set(0, rng.range(0, 6), 0);
            dummy.scale.set(sc, sc * (ember ? 0.7 : rng.range(0.8, 1.5)), sc);
            dummy.updateMatrix();
            m.setMatrixAt(n++, dummy.matrix);
          }
          m.count = n;
          break;
        }
        case 'seastack': {
          const rockMat = this.mat(spec.color, 0.95, true);
          const m = this.inst(this.rockGeometry(3), rockMat, count, false);
          const [s0, s1] = spec.size ?? [5, 12];
          for (let i = 0; i < count; i++) {
            const x = rng.range(xMin, xMax);
            const z = side() * rng.range(spec.zMin, spec.zMax);
            const sc = rng.range(s0, s1);
            dummy.position.set(x, field.seaLevel - 2, z);
            dummy.rotation.set(0, rng.range(0, 6), 0);
            dummy.scale.set(sc * rng.range(0.5, 0.8), sc * rng.range(1.4, 2.2), sc * rng.range(0.5, 0.8));
            dummy.updateMatrix();
            m.setMatrixAt(i, dummy.matrix);
          }
          break;
        }
      }
    }

    // ---------- Tyre stacks beside every take-off & landing ----------
    const tyreGeo = new THREE.TorusGeometry(0.36, 0.14, 8, 16);
    tyreGeo.rotateX(Math.PI / 2);
    const tyreMat = new THREE.MeshStandardMaterial({ color: 0x1b1b1d, roughness: 0.85 });
    const tyreRng = rng;
    this.disposables.push(tyreGeo, tyreMat);
    const tyrePositions: THREE.Vector3[] = [];
    for (const [a, b] of layout.gaps) {
      for (const gx of [a - 1.2, b + 1.6]) {
        for (const side of [-1, 1]) {
          const z = side * (hw + 1.1);
          const baseY = field.height(gx, z);
          const stack = 3 + Math.floor(tyreRng.next() * 2);
          for (let i = 0; i < stack; i++) tyrePositions.push(new THREE.Vector3(gx + tyreRng.range(-0.05, 0.05), baseY + 0.14 + i * 0.27, z));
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

  /** GLB props: one InstancedMesh per file part, placed like the procedural scenery. */
  private placeModels(spec: PropSpec, files: string[], models: PropModels, count: number, layout: TrackLayout, field: TerrainField, rng: ReturnType<typeof createRng>, xMin: number, xMax: number) {
    const hw = TRACK.width / 2;
    const [s0, s1] = spec.size ?? [0.8, 1.2];
    const dummy = new THREE.Object3D();
    for (const url of files) {
      const parts = models.parts.get(url)!;
      const meshes = parts.map((p) => this.inst(p.geometry, p.material, count, !!spec.shadow));
      let n = 0;
      for (let tries = 0; n < count && tries < count * 15; tries++) {
        const x = rng.range(xMin, xMax);
        const z = (spec.side ?? rng.sign()) * rng.range(hw + spec.zMin, spec.zMax);
        if (Math.abs(z) < 30 && gapInfo(layout, x).inGap) continue;
        const sc = rng.range(s0, s1);
        dummy.position.set(x, field.height(x, z) - 0.1 * sc, z);
        dummy.rotation.set(0, rng.range(0, Math.PI * 2), 0);
        dummy.scale.setScalar(sc);
        dummy.updateMatrix();
        for (const m of meshes) m.setMatrixAt(n, dummy.matrix);
        n++;
      }
      for (const m of meshes) {
        m.count = n;
        m.instanceMatrix.needsUpdate = true;
        m.computeBoundingSphere();
      }
    }
  }

  /** Instanced mesh added to the group. */
  private inst(geo: THREE.BufferGeometry, mat: THREE.Material, count: number, cast: boolean) {
    const m = new THREE.InstancedMesh(geo, mat, count);
    m.castShadow = cast;
    m.receiveShadow = true;
    this.group.add(m);
    return m;
  }

  private own<T extends { dispose(): void }>(x: T): T {
    this.disposables.push(x);
    return x;
  }

  private mat(color: number, roughness: number, flat = false) {
    return this.own(new THREE.MeshStandardMaterial({ color, roughness, flatShading: flat }));
  }

  private vcMat() {
    return this.own(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, flatShading: true }));
  }

  /** Pine: trunk + three stacked cones, coloured per vertex (optional snow on the tiers). */
  private pineGeometry(foliage: number, snow: boolean) {
    const parts: THREE.BufferGeometry[] = [];
    const paint = (g: THREE.BufferGeometry, c: THREE.Color, top?: THREE.Color, topFrom = 1) => {
      const ng = g.toNonIndexed();
      g.dispose();
      const pos = ng.attributes.position;
      const col = new Float32Array(pos.count * 3);
      let ymax = -Infinity;
      let ymin = Infinity;
      for (let i = 0; i < pos.count; i++) {
        ymax = Math.max(ymax, pos.getY(i));
        ymin = Math.min(ymin, pos.getY(i));
      }
      for (let i = 0; i < pos.count; i++) {
        const t = (pos.getY(i) - ymin) / Math.max(1e-6, ymax - ymin);
        const cc = top && t >= topFrom ? top : c;
        col.set([cc.r, cc.g, cc.b], i * 3);
      }
      ng.setAttribute('color', new THREE.BufferAttribute(col, 3));
      return ng;
    };
    const bark = new THREE.Color(0x4a3222);
    const green = new THREE.Color(foliage);
    const white = new THREE.Color(0xf4f7fb);
    const trunk = new THREE.CylinderGeometry(0.14, 0.22, 1.6, 6);
    trunk.translate(0, 0.8, 0);
    parts.push(paint(trunk, bark));
    const tiers: Array<[number, number, number]> = [
      [1.5, 2.4, 1.3],
      [1.15, 2.0, 2.5],
      [0.8, 1.7, 3.5],
    ];
    for (const [r, h, y] of tiers) {
      const cone = new THREE.ConeGeometry(r, h, 7);
      cone.translate(0, y + h / 2 - 0.3, 0);
      parts.push(paint(cone, green, snow ? white : undefined, 0.45));
    }
    const merged = mergeGeometries(parts)!;
    parts.forEach((p) => p.dispose());
    merged.computeVertexNormals();
    return this.own(merged);
  }

  /** Cluster of hexagonal basalt columns. */
  private basaltGeometry() {
    const parts: THREE.BufferGeometry[] = [];
    const cols: Array<[number, number, number]> = [
      [0, 0, 2.4],
      [0.62, 0.2, 1.8],
      [-0.55, 0.3, 2.0],
      [0.15, -0.6, 1.4],
      [-0.3, -0.5, 2.8],
    ];
    for (const [x, z, h] of cols) {
      const c = new THREE.CylinderGeometry(0.34, 0.36, h, 6);
      c.translate(x, h / 2, z);
      parts.push(c.toNonIndexed());
      c.dispose();
    }
    const merged = mergeGeometries(parts)!;
    parts.forEach((p) => p.dispose());
    merged.computeVertexNormals();
    return this.own(merged);
  }

  /** Grass tuft: a few thin blades. */
  private tuftGeometry() {
    const parts: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 4; i++) {
      const c = new THREE.ConeGeometry(0.06, 0.55 + i * 0.08, 4);
      c.rotateZ((i - 1.5) * 0.25);
      c.translate((i - 1.5) * 0.07, 0.27, (i % 2) * 0.06);
      parts.push(c.toNonIndexed());
      c.dispose();
    }
    const merged = mergeGeometries(parts)!;
    parts.forEach((p) => p.dispose());
    merged.computeVertexNormals();
    return this.own(merged);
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
