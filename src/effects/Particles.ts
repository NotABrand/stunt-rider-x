import * as THREE from 'three';
import { FX } from '../config/gameConfig';

/**
 * Pooled CPU particles drawn as one THREE.Points per pool (one draw call each).
 * Live particles are packed at the front of the buffers (swap-remove on death), so the draw
 * range only covers live ones. Visual only: never read by gameplay or physics.
 */
export interface Emit {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Random velocity added per particle (±). */
  spread: number;
  life: number;
  /** Random extra life (0..lifeJitter). */
  lifeJitter: number;
  size0: number;
  size1: number;
  r: number;
  g: number;
  b: number;
  alpha: number;
  gravity: number;
  /** Velocity damping per second (0 = none). */
  drag: number;
}

const VERT = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  attribute vec3 aColor;
  uniform float uHalfHeight;
  uniform float uMaxSize;
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = min(aSize * projectionMatrix[1][1] * uHalfHeight / max(0.1, -mv.z), uMaxSize);
    vAlpha = aAlpha;
    vColor = aColor;
  }`;

const FRAG = /* glsl */ `
  uniform float uAdditive;
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float a = vAlpha * (1.0 - smoothstep(0.25, 1.0, d));
    if (a < 0.004) discard;
    gl_FragColor = uAdditive > 0.5 ? vec4(vColor * a, a) : vec4(vColor, a);
  }`;

export class ParticlePool {
  readonly points: THREE.Points;
  private readonly geo: THREE.BufferGeometry;
  private readonly mat: THREE.ShaderMaterial;
  private readonly pos: Float32Array;
  private readonly col: Float32Array;
  private readonly size: Float32Array;
  private readonly alpha: Float32Array;
  // Simulation state (not uploaded).
  private readonly vel: Float32Array;
  private readonly life: Float32Array;
  private readonly maxLife: Float32Array;
  private readonly sizes: Float32Array; // size0, size1 pairs
  private readonly alpha0: Float32Array;
  private readonly grav: Float32Array;
  private readonly drag: Float32Array;
  private count = 0;

  constructor(
    readonly capacity: number,
    additive: boolean,
  ) {
    this.pos = new Float32Array(capacity * 3);
    this.col = new Float32Array(capacity * 3);
    this.size = new Float32Array(capacity);
    this.alpha = new Float32Array(capacity);
    this.vel = new Float32Array(capacity * 3);
    this.life = new Float32Array(capacity);
    this.maxLife = new Float32Array(capacity);
    this.sizes = new Float32Array(capacity * 2);
    this.alpha0 = new Float32Array(capacity);
    this.grav = new Float32Array(capacity);
    this.drag = new Float32Array(capacity);

    this.geo = new THREE.BufferGeometry();
    const attr = (a: Float32Array, n: number) => new THREE.BufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', attr(this.pos, 3));
    this.geo.setAttribute('aColor', attr(this.col, 3));
    this.geo.setAttribute('aSize', attr(this.size, 1));
    this.geo.setAttribute('aAlpha', attr(this.alpha, 1));
    this.geo.setDrawRange(0, 0);

    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { uHalfHeight: { value: 400 }, uMaxSize: { value: 800 * FX.maxSpriteScreen }, uAdditive: { value: additive ? 1 : 0 } },
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 3 : 2;
  }

  /** Drawing-buffer height / 2, so sizes are in world metres. */
  setViewportHeight(px: number) {
    this.mat.uniforms.uHalfHeight.value = px / 2;
    this.mat.uniforms.uMaxSize.value = px * FX.maxSpriteScreen;
  }

  emit(e: Emit, n: number) {
    for (let k = 0; k < n; k++) {
      if (this.count >= this.capacity) return;
      const i = this.count++;
      const i3 = i * 3;
      const s = e.spread;
      this.pos[i3] = e.x;
      this.pos[i3 + 1] = e.y;
      this.pos[i3 + 2] = e.z;
      this.vel[i3] = e.vx + (Math.random() * 2 - 1) * s;
      this.vel[i3 + 1] = e.vy + (Math.random() * 2 - 1) * s;
      this.vel[i3 + 2] = e.vz + (Math.random() * 2 - 1) * s;
      const shade = 0.88 + Math.random() * 0.24;
      this.col[i3] = Math.min(1, e.r * shade);
      this.col[i3 + 1] = Math.min(1, e.g * shade);
      this.col[i3 + 2] = Math.min(1, e.b * shade);
      const l = e.life + Math.random() * e.lifeJitter;
      this.life[i] = l;
      this.maxLife[i] = l;
      this.sizes[i * 2] = e.size0;
      this.sizes[i * 2 + 1] = e.size1;
      this.alpha0[i] = e.alpha;
      this.grav[i] = e.gravity;
      this.drag[i] = e.drag;
      this.size[i] = e.size0;
      this.alpha[i] = e.alpha;
    }
  }

  update(dt: number) {
    if (dt <= 0) return;
    let i = 0;
    while (i < this.count) {
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        this.kill(i);
        continue;
      }
      const i3 = i * 3;
      const d = Math.max(0, 1 - this.drag[i] * dt);
      this.vel[i3] *= d;
      this.vel[i3 + 1] = this.vel[i3 + 1] * d + this.grav[i] * dt;
      this.vel[i3 + 2] *= d;
      this.pos[i3] += this.vel[i3] * dt;
      this.pos[i3 + 1] += this.vel[i3 + 1] * dt;
      this.pos[i3 + 2] += this.vel[i3 + 2] * dt;
      const t = 1 - this.life[i] / this.maxLife[i]; // 0 → 1 over the lifetime
      this.size[i] = this.sizes[i * 2] + (this.sizes[i * 2 + 1] - this.sizes[i * 2]) * t;
      // Quick fade-in, long fade-out.
      this.alpha[i] = this.alpha0[i] * Math.min(1, t * 8) * (1 - t * t);
      i++;
    }
    this.geo.setDrawRange(0, this.count);
    for (const name of ['position', 'aColor', 'aSize', 'aAlpha']) {
      const a = this.geo.getAttribute(name) as THREE.BufferAttribute;
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.count * a.itemSize);
      a.needsUpdate = true;
    }
  }

  clear() {
    this.count = 0;
    this.geo.setDrawRange(0, 0);
  }

  get live() {
    return this.count;
  }

  /** Move the last live particle into slot i. */
  private kill(i: number) {
    const j = --this.count;
    if (i === j) return;
    const i3 = i * 3;
    const j3 = j * 3;
    for (let k = 0; k < 3; k++) {
      this.pos[i3 + k] = this.pos[j3 + k];
      this.vel[i3 + k] = this.vel[j3 + k];
      this.col[i3 + k] = this.col[j3 + k];
    }
    this.life[i] = this.life[j];
    this.maxLife[i] = this.maxLife[j];
    this.sizes[i * 2] = this.sizes[j * 2];
    this.sizes[i * 2 + 1] = this.sizes[j * 2 + 1];
    this.alpha0[i] = this.alpha0[j];
    this.grav[i] = this.grav[j];
    this.drag[i] = this.drag[j];
    this.size[i] = this.size[j];
    this.alpha[i] = this.alpha[j];
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}

/**
 * The game's effects: dust + glow (nitro flame, sparks). Both use normal blending: additive
 * particles wash out to white against the bright desert sand.
 */
export class Effects {
  readonly group = new THREE.Group();
  readonly dust: ParticlePool;
  readonly glow: ParticlePool;
  /** Scratch emit description, reused to avoid allocations. */
  readonly e: Emit = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, spread: 0, life: 1, lifeJitter: 0, size0: 0.3, size1: 0.3, r: 1, g: 1, b: 1, alpha: 1, gravity: 0, drag: 0 };
  private dustCarry = 0;
  private glowCarry = 0;

  constructor(maxDust: number, maxGlow: number) {
    this.dust = new ParticlePool(maxDust, false);
    this.glow = new ParticlePool(maxGlow, false);
    this.group.add(this.dust.points, this.glow.points);
  }

  setViewportHeight(px: number) {
    this.dust.setViewportHeight(px);
    this.glow.setViewportHeight(px);
  }

  /** Continuous emission: returns how many to spawn this frame for `rate` per second. */
  dustCount(rate: number, dt: number) {
    this.dustCarry += rate * dt;
    const n = Math.floor(this.dustCarry);
    this.dustCarry -= n;
    return n;
  }

  glowCount(rate: number, dt: number) {
    this.glowCarry += rate * dt;
    const n = Math.floor(this.glowCarry);
    this.glowCarry -= n;
    return n;
  }

  update(dt: number) {
    this.dust.update(dt);
    this.glow.update(dt);
  }

  clear() {
    this.dust.clear();
    this.glow.clear();
  }

  dispose() {
    this.dust.dispose();
    this.glow.dispose();
  }
}
