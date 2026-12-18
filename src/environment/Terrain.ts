import * as THREE from 'three';
import { TRACK } from '../config/gameConfig';
import { clamp, lerp, smoothstep } from '../utils/math';
import { createNoise2D } from '../utils/noise';
import { groundBaseAt, type TrackLayout } from './TrackLayout';
import type { Theme } from '../config/themes';
import { createGroundTextures, createRockTextures } from './textures';

const SAMPLE = 0.5; // metres between corridor samples

/**
 * Height field for the land around the track. Purely visual (the physics only uses the track
 * colliders): a flat corridor that hugs the riding line, a dip under every gap, and land shaped by
 * the level's theme — terraced canyon walls, forested hills, jagged mountains, volcanic ridges or
 * sea cliffs — plus distant mountains.
 */
export class TerrainField {
  readonly x0: number;
  readonly x1: number;
  private readonly corridor: Float32Array;
  private readonly baseSmooth: Float32Array;
  private readonly chasm: Float32Array;
  private readonly noise = createNoise2D(7);
  private readonly noise2 = createNoise2D(19);
  private readonly t: Theme['terrain'];
  /** Coast only: sea surface height. */
  readonly seaLevel: number;

  constructor(layout: TrackLayout, theme: Theme) {
    this.t = theme.terrain;
    this.seaLevel = layout.minY - theme.terrain.fillBelow;
    this.x0 = layout.pieces[0].points[0].x - 400;
    this.x1 = layout.endX + 800;
    const n = Math.ceil((this.x1 - this.x0) / SAMPLE) + 1;
    const raw = new Float32Array(n);
    const isGap = new Uint8Array(n);
    const first = layout.pieces[0].points[0];
    const lastPiece = layout.pieces[layout.pieces.length - 1];
    const last = lastPiece.points[lastPiece.points.length - 1];

    for (let i = 0; i < n; i++) {
      const x = this.x0 + i * SAMPLE;
      let h: number | null;
      if (x < first.x) h = first.y;
      else if (x > last.x) h = last.y;
      else h = groundBaseAt(layout, x);
      if (h === null) {
        isGap[i] = 1;
        raw[i] = NaN;
      } else raw[i] = h;
    }
    // Fill gaps by linear interpolation for the "natural" baseline.
    const filled = Float32Array.from(raw);
    for (let i = 0; i < n; i++) {
      if (!isGap[i]) continue;
      let j = i;
      while (j < n && isGap[j]) j++;
      const a = filled[i - 1] ?? filled[j];
      const b = filled[j] ?? a;
      for (let k = i; k < j; k++) filled[k] = lerp(a, b, (k - i + 1) / (j - i + 1));
      i = j;
    }
    // Smooth baseline (box blur ~24 m) for the land away from the track.
    this.baseSmooth = boxBlur(filled, Math.round(12 / SAMPLE));
    // Chasm mask, slightly widened so ravine walls sit just outside the take-off and landing.
    const chasmRaw = new Float32Array(n);
    for (let i = 0; i < n; i++) chasmRaw[i] = isGap[i];
    this.chasm = boxBlur(dilate(chasmRaw, 2), 3);
    this.corridor = new Float32Array(n);
    for (let i = 0; i < n; i++) this.corridor[i] = isGap[i] ? filled[i] - this.t.gapDepth : raw[i];
  }

  private sample(arr: Float32Array, x: number) {
    const f = clamp((x - this.x0) / SAMPLE, 0, arr.length - 1.001);
    const i = Math.floor(f);
    return lerp(arr[i], arr[i + 1], f - i);
  }

  height(x: number, z: number): number {
    const az = Math.abs(z);
    const hw = TRACK.width / 2;
    const base = this.sample(this.baseSmooth, x);
    const chasm = this.sample(this.chasm, x);
    const n = this.noise;
    const n2 = this.noise2;
    const mask = smoothstep(hw + 2, 28, az);
    let h = base;

    switch (this.t.shape) {
      case 'canyon': {
        // Dunes and undulation
        h += n.fbm(x * 0.018, z * 0.022, 4) * 2.2 * mask + Math.max(0, n.noise(x * 0.05, z * 0.05)) * 0.6 * mask;
        h += berm(az, hw);
        // Canyon walls: terraced sandstone rising from ~36-50 m out
        const wallStart = 38 + n.noise(x * 0.006, z > 0 ? 3 : -3) * 10;
        const wallT = smoothstep(wallStart, wallStart + 22, az);
        if (wallT > 0) {
          const top = 34 + n2.fbm(x * 0.008, z * 0.01, 3) * 18;
          let wall = Math.pow(wallT, 1.6) * top;
          // terracing
          const step = 7;
          const q = Math.floor(wall / step) * step;
          wall = lerp(wall, q + smoothstep(0.55, 1, (wall - q) / step) * step, 0.7);
          h += wall;
        }
        const far = smoothstep(140, 420, az);
        if (far > 0) h += far * (60 + n2.fbm(x * 0.003, z * 0.004, 4) * 90);
        break;
      }
      case 'hills': {
        // Rolling meadow rising into forested hills.
        h += n.fbm(x * 0.012, z * 0.016, 4) * 2.4 * mask + berm(az, hw);
        h += smoothstep(14, 90, az) * (9 + n2.fbm(x * 0.007, z * 0.009, 3) * 12);
        const far = smoothstep(160, 450, az);
        if (far > 0) h += far * (45 + n2.fbm(x * 0.003, z * 0.004, 4) * 70);
        break;
      }
      case 'mountains': {
        // Snow drifts, then steep ridged peaks close to the track.
        h += n.fbm(x * 0.02, z * 0.025, 3) * 1.3 * mask + berm(az, hw) * 0.6;
        const wall = smoothstep(30 + n.noise(x * 0.008, z > 0 ? 5 : -5) * 8, 80, az);
        if (wall > 0) h += Math.pow(wall, 1.3) * (32 + ridged(n2, x * 0.012, z * 0.012) * 48);
        const far = smoothstep(120, 380, az);
        if (far > 0) h += far * (110 + ridged(n2, x * 0.0035, z * 0.004) * 160);
        break;
      }
      case 'volcanic': {
        // Rough lava-rock ground, lumpy quarry walls, distant volcanic cones.
        h += n.fbm(x * 0.03, z * 0.03, 4) * 1.7 * mask + berm(az, hw);
        const wall = smoothstep(34, 64, az);
        if (wall > 0) {
          let w = wall * (20 + n2.fbm(x * 0.01, z * 0.012, 3) * 14);
          w = Math.floor(w / 5) * 5 + smoothstep(0.4, 1, w / 5 - Math.floor(w / 5)) * 5; // benches cut by quarrying
          h += w;
        }
        const far = smoothstep(150, 420, az);
        if (far > 0) {
          const cone = Math.max(0, 1 - Math.abs(((x * 0.0022 + 1000) % 1) - 0.5) * 4);
          h += far * (55 + n2.fbm(x * 0.003, z * 0.004, 4) * 60 + cone * cone * 140);
        }
        break;
      }
      case 'cliffs': {
        // Near side: grassy downs. Far side: clifftop meadow that drops into the sea.
        h += n.fbm(x * 0.015, z * 0.02, 4) * 1.6 * mask + berm(az, hw);
        if (z > 0) h += smoothstep(16, 100, az) * (7 + n2.fbm(x * 0.006, z * 0.008, 3) * 9);
        else {
          const edge = 24 + n.noise(x * 0.02, 7) * 5;
          h = lerp(h, this.seaLevel - 9 + n2.noise(x * 0.05, z * 0.05) * 2, smoothstep(edge, edge + 5, az));
        }
        break;
      }
    }

    // A dip under every gap (ravine / creek / crevasse / lava channel / sea inlet), closing off away from the track.
    if (chasm > 0) {
      const [w0, w1] = this.t.gapWidth;
      const k = chasm * (1 - smoothstep(w0, w1, az));
      if (this.t.shape === 'cliffs') h = lerp(h, Math.min(h, this.seaLevel - 7), k);
      else h -= k * this.t.gapDepth * (0.85 + n.noise(x * 0.2, z * 0.1) * 0.15);
    }

    // Snap to the corridor directly under the riding line
    const w = smoothstep(hw + 0.4, hw + 5, az);
    const corr = this.sample(this.corridor, x) - 0.08;
    return lerp(corr, h, w);
  }
}

/** Gentle berms either side of the track. */
const berm = (az: number, hw: number) => smoothstep(hw + 0.5, hw + 3, az) * (1 - smoothstep(hw + 4, hw + 12, az)) * 0.5;

/** Ridged noise in 0..1 (sharp crests). */
const ridged = (n: ReturnType<typeof createNoise2D>, x: number, y: number) => {
  const v = 1 - Math.abs(n.fbm(x, y, 4));
  return v * v;
};

function boxBlur(src: Float32Array, radius: number) {
  const n = src.length;
  const out = new Float32Array(n);
  let sum = 0;
  let count = 0;
  for (let i = -radius; i < n + radius; i++) {
    const add = i + radius;
    if (add < n && add >= 0) {
      sum += src[add];
      count++;
    }
    const rem = i - radius - 1;
    if (rem >= 0 && rem < n) {
      sum -= src[rem];
      count--;
    }
    if (i >= 0 && i < n) out[i] = sum / Math.max(1, count);
  }
  return out;
}

function dilate(src: Float32Array, radius: number) {
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i++) {
    let m = 0;
    for (let k = -radius; k <= radius; k++) m = Math.max(m, src[i + k] ?? 0);
    out[i] = m;
  }
  return out;
}

/** Non-uniform grid coordinates: fine near the track, coarser far away. */
function axisSamples(lo: number, hi: number, fineLo: number, fineHi: number, fine: number, growth: number) {
  const pts: number[] = [];
  for (let x = fineLo; x <= fineHi; x += fine) pts.push(x);
  let step = fine;
  let x = fineLo;
  const before: number[] = [];
  while (x > lo) {
    step *= growth;
    x -= step;
    before.push(Math.max(lo, x));
  }
  step = fine;
  x = pts[pts.length - 1];
  while (x < hi) {
    step *= growth;
    x += step;
    pts.push(Math.min(hi, x));
  }
  return [...before.reverse(), ...pts];
}

export interface TerrainMesh {
  mesh: THREE.Mesh;
  dispose(): void;
}

export function createTerrainMesh(field: TerrainField, layout: TrackLayout, theme: Theme, anisotropy: number): TerrainMesh {
  const tc = theme.terrain.tint;
  const rs = theme.terrain.rockSlope ?? [0.55, 1.2];
  const xs = axisSamples(field.x0, field.x1, layout.pieces[0].points[0].x - 60, layout.endX + 60, 1.25, 1.12);
  const zHalf: number[] = [0];
  for (let z = 0.75, s = 0.75; z < 900; z += s) {
    zHalf.push(z);
    if (z > TRACK.width / 2 + 2) s = Math.min(s * 1.09, 60);
  }
  const zs = [...zHalf.slice(1).reverse().map((z) => -z), ...zHalf];
  const nx = xs.length;
  const nz = zs.length;
  const pos = new Float32Array(nx * nz * 3);
  const rock = new Float32Array(nx * nz);
  const col = new Float32Array(nx * nz * 3);
  const h = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) h[j * nx + i] = field.height(xs[i], zs[j]);

  const tint = createNoise2D(3);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      pos[k * 3] = xs[i];
      pos[k * 3 + 1] = h[k];
      pos[k * 3 + 2] = zs[j];
      const i0 = Math.max(0, i - 1);
      const i1 = Math.min(nx - 1, i + 1);
      const j0 = Math.max(0, j - 1);
      const j1 = Math.min(nz - 1, j + 1);
      const sx = (h[j * nx + i1] - h[j * nx + i0]) / Math.max(0.01, xs[i1] - xs[i0]);
      const sz = (h[j1 * nx + i] - h[j0 * nx + i]) / Math.max(0.01, zs[j1] - zs[j0]);
      const slope = Math.hypot(sx, sz);
      rock[k] = smoothstep(rs[0], rs[1], slope);
      const t = 0.9 + tint.fbm(xs[i] * 0.01, zs[j] * 0.01, 3) * 0.12;
      col[k * 3] = t * tc[0];
      col[k * 3 + 1] = t * tc[1];
      col[k * 3 + 2] = t * tc[2];
    }
  }
  const idx = new Uint32Array((nx - 1) * (nz - 1) * 6);
  let p = 0;
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i;
      const b = a + 1;
      const c = a + nx;
      const d = c + 1;
      idx[p++] = a;
      idx[p++] = c;
      idx[p++] = b;
      idx[p++] = b;
      idx[p++] = c;
      idx[p++] = d;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('rockiness', new THREE.BufferAttribute(rock, 1));
  // Dummy UVs so three.js enables the map shader chunks; real UVs are world-projected below.
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(nx * nz * 2), 2));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();

  const sand = createGroundTextures(anisotropy, theme.terrain.ground);
  const rockTex = createRockTextures(anisotropy, theme.terrain.rock, theme.terrain.rockBand);
  const mat = new THREE.MeshStandardMaterial({
    map: sand.map,
    vertexColors: true,
    roughness: 0.95,
    metalness: 0,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.rockMap = { value: rockTex.map };
    shader.uniforms.sandNormal = { value: sand.normalMap };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float rockiness;\nvarying float vRock;\nvarying vec3 vWPos;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvRock = rockiness;\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D rockMap;\nvarying float vRock;\nvarying vec3 vWPos;')
      .replace(
        '#include <map_fragment>',
        `vec4 sandA = texture2D(map, vWPos.xz * 0.11);
         vec4 sandB = texture2D(map, vWPos.xz * 0.013 + 0.37);
         vec4 sandC = mix(sandA, sandB, 0.45);
         vec2 rockUv = vec2(vWPos.x * 0.6 + vWPos.z * 0.8, vWPos.y) * 0.045;
         vec4 rockC = texture2D(rockMap, rockUv);
         float r = smoothstep(0.15, 0.85, vRock + (sandA.r - 0.5) * 0.6);
         diffuseColor *= mix(sandC, rockC, r);`,
      );
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.name = 'terrain';
  return {
    mesh,
    dispose() {
      geo.dispose();
      mat.dispose();
      sand.map.dispose();
      sand.normalMap.dispose();
      rockTex.map.dispose();
      rockTex.normalMap.dispose();
    },
  };
}
