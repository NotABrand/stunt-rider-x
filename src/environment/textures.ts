import * as THREE from 'three';
import { createNoise2D } from '../utils/noise';
import { createRng } from '../utils/random';

/**
 * Procedural textures generated on a canvas at load time: zero download size,
 * tileable, with matching normal maps for surface detail under the low desert sun.
 */

type Painter = (ctx: CanvasRenderingContext2D, size: number, height: Float32Array) => void;

function makeCanvas(size: number) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return c;
}

/** Normal map from a tileable height field. */
function normalFromHeight(height: Float32Array, size: number, strength: number): THREE.CanvasTexture {
  const c = makeCanvas(size);
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const at = (x: number, y: number) => height[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      img.data[i] = ((-dx / len) * 0.5 + 0.5) * 255;
      img.data[i + 1] = ((dy / len) * 0.5 + 0.5) * 255;
      img.data[i + 2] = ((1 / len) * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

function finish(canvas: HTMLCanvasElement, anisotropy: number) {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = anisotropy;
  return t;
}

function build(size: number, seed: number, heightFn: (u: number, v: number, n: ReturnType<typeof createNoise2D>) => number, colorFn: (h: number, u: number, v: number, n: ReturnType<typeof createNoise2D>) => [number, number, number], extra?: Painter) {
  const n = createNoise2D(seed);
  const height = new Float32Array(size * size);
  const c = makeCanvas(size);
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const h = heightFn(u, v, n);
      height[y * size + x] = h;
      const [r, g, b] = colorFn(h, u, v, n);
      const i = (y * size + x) * 4;
      img.data[i] = r;
      img.data[i + 1] = g;
      img.data[i + 2] = b;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  extra?.(ctx, size, height);
  return { canvas: c, height };
}

/** Tileable noise: sample a torus-mapped 2D domain by blending 4 offsets. */
const tile = (n: ReturnType<typeof createNoise2D>, u: number, v: number, freq: number, oct = 4) => {
  const a = n.fbm(u * freq, v * freq, oct);
  const b = n.fbm((u - 1) * freq, v * freq, oct);
  const c = n.fbm(u * freq, (v - 1) * freq, oct);
  const d = n.fbm((u - 1) * freq, (v - 1) * freq, oct);
  return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
};

export interface SurfaceTextures {
  map: THREE.Texture;
  normalMap: THREE.Texture;
}

type RGB = readonly [number, number, number];

/** Flat-ground texture (sand, grass, snow, ash) in the given colour. */
export function createGroundTextures(anisotropy = 4, color: RGB = [206, 150, 98]): SurfaceTextures {
  const size = 256;
  const { canvas, height } = build(
    size,
    11,
    (u, v, n) => tile(n, u, v, 6, 5) * 0.6 + tile(n, u, v, 40, 2) * 0.4,
    (h) => {
      const k = 0.88 + h * 0.12;
      return [color[0] * k, color[1] * k, color[2] * k];
    },
  );
  return { map: finish(canvas, anisotropy), normalMap: normalFromHeight(height, size, 2.2) };
}

export interface RoadColors {
  base: RGB;
  /** Added towards the loose edges. */
  edge: RGB;
  /** Pebble colour offset from grey. */
  pebble: RGB;
}

export function createDirtRoadTextures(anisotropy = 8, c: RoadColors = { base: [150, 106, 72], edge: [40, 30, 22], pebble: [30, 0, -20] }): SurfaceTextures {
  const size = 512;
  const rng = createRng(5);
  const { canvas, height } = build(
    size,
    23,
    (u, v, n) => {
      // u runs along the track, v across it. Packed-dirt base with ruts and loose pebbles.
      const rut = Math.exp(-((v - 0.42) ** 2) / 0.0012) * 0.5 + Math.exp(-((v - 0.58) ** 2) / 0.0012) * 0.5;
      return tile(n, u, v, 10, 4) * 0.5 + tile(n, u, v, 64, 2) * 0.35 - rut * 0.6;
    },
    (h, _u, v) => {
      const edge = Math.min(1, Math.min(v, 1 - v) * 6);
      const k = 0.78 + h * 0.16;
      // darker, compacted centre; lighter loose edges
      const r = (c.base[0] + (1 - edge) * c.edge[0]) * k;
      const g = (c.base[1] + (1 - edge) * c.edge[1]) * k;
      const b = (c.base[2] + (1 - edge) * c.edge[2]) * k;
      return [r, g, b];
    },
    (ctx, s) => {
      for (let i = 0; i < 900; i++) {
        const x = rng.next() * s;
        const y = rng.next() * s;
        const r = rng.range(0.6, 2.2);
        const shade = rng.range(60, 140);
        ctx.fillStyle = `rgba(${shade + c.pebble[0]},${shade + c.pebble[1]},${shade + c.pebble[2]},0.55)`;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    },
  );
  return { map: finish(canvas, anisotropy), normalMap: normalFromHeight(height, size, 3) };
}

export function createWoodTextures(anisotropy = 8): SurfaceTextures {
  const size = 512;
  const planks = 8;
  const { canvas, height } = build(
    size,
    37,
    (u, v, n) => {
      const plank = Math.floor(v * planks);
      const inPlank = v * planks - plank;
      const gap = inPlank < 0.05 || inPlank > 0.95 ? -1 : 0;
      const grain = Math.sin((u * 60 + n.noise(u * 4, plank * 3.1) * 3) * Math.PI) * 0.15;
      return gap + grain + n.noise(u * 20, v * 20) * 0.1;
    },
    (h, u, v, n) => {
      const plank = Math.floor(v * planks);
      const tone = 0.8 + ((plank * 37) % 7) / 30 + n.noise(u * 3, plank) * 0.06;
      if (h < -0.5) return [40, 26, 16];
      const k = tone * (0.9 + h * 0.4);
      return [168 * k, 118 * k, 72 * k];
    },
    (ctx, s) => {
      // nail heads
      ctx.fillStyle = 'rgba(60,60,64,0.9)';
      for (let p = 0; p < planks; p++) {
        for (const ux of [0.06, 0.94]) {
          for (const off of [0.3, 0.7]) {
            ctx.beginPath();
            ctx.arc(ux * s, ((p + off) / planks) * s, 2.2, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    },
  );
  return { map: finish(canvas, anisotropy), normalMap: normalFromHeight(height, size, 4) };
}

export function createRockTextures(anisotropy = 4, rock: RGB = [176, 102, 70], band: RGB = [30, 22, 14]): SurfaceTextures {
  const size = 256;
  const { canvas, height } = build(
    size,
    51,
    (u, v, n) => {
      // horizontal strata typical of canyon sandstone
      const strata = Math.sin((v * 14 + tile(n, u, v, 3, 2) * 1.5) * Math.PI) * 0.35;
      return strata + tile(n, u, v, 12, 4) * 0.5;
    },
    (h, _u, v) => {
      const b = 0.5 + 0.5 * Math.sin(v * 9 * Math.PI);
      const k = 0.75 + h * 0.2;
      return [(rock[0] + b * band[0]) * k, (rock[1] + b * band[1]) * k, (rock[2] + b * band[2]) * k];
    },
  );
  return { map: finish(canvas, anisotropy), normalMap: normalFromHeight(height, size, 3.5) };
}

/** Steel diamond-plate ramp deck (volcanic quarry). */
export function createMetalPlateTextures(anisotropy = 8): SurfaceTextures {
  const size = 256;
  const { canvas, height } = build(
    size,
    61,
    (u, v, n) => {
      // Raised diamond lugs on a 8×8 grid, alternating direction.
      const cx = u * 8;
      const cy = v * 8;
      const fx = cx - Math.floor(cx) - 0.5;
      const fy = cy - Math.floor(cy) - 0.5;
      const flip = (Math.floor(cx) + Math.floor(cy)) % 2 === 0 ? 1 : -1;
      const a = (fx + flip * fy) * 0.707;
      const b = (fx - flip * fy) * 0.707;
      const lug = Math.abs(a) < 0.28 && Math.abs(b) < 0.06 ? 1 : 0;
      return lug * 0.8 + tile(n, u, v, 16, 3) * 0.15;
    },
    (h, u, v, n) => {
      const k = 0.62 + h * 0.25 + tile(n, u, v, 3, 2) * 0.08;
      return [118 * k, 116 * k, 112 * k];
    },
  );
  return { map: finish(canvas, anisotropy), normalMap: normalFromHeight(height, size, 3) };
}

/** Tileable ripple normal map for water and the crust pattern for lava. */
export function createLiquidTextures(kind: 'water' | 'lava'): SurfaceTextures {
  const size = 256;
  const { canvas, height } = build(
    size,
    kind === 'water' ? 71 : 83,
    (u, v, n) => (kind === 'water' ? tile(n, u, v, 8, 3) * 0.7 + tile(n, u, v, 22, 2) * 0.3 : Math.abs(tile(n, u, v, 5, 4))),
    (h) => {
      if (kind === 'water') {
        const k = 0.85 + h * 0.2;
        return [255 * k, 255 * k, 255 * k];
      }
      // Bright molten veins between dark crust plates.
      const vein = Math.max(0, 1 - h * 5);
      return [60 + 195 * vein, 22 + 150 * vein * vein, 10 + 40 * vein * vein * vein];
    },
  );
  return { map: finish(canvas, 1), normalMap: normalFromHeight(height, size, kind === 'water' ? 2.5 : 3) };
}

/** Text banner texture (finish line, start gate, sponsor boards). */
export function createBannerTexture(text: string, bg: string, fg: string, w = 1024, h = 192): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, bg);
  grad.addColorStop(1, '#111');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
  // checker stripes
  const sq = h / 4;
  for (let x = 0; x < w; x += sq) {
    for (const row of [0, 3]) {
      if (((x / sq) | 0) % 2 === row % 2) {
        ctx.fillStyle = '#f5f5f5';
        ctx.fillRect(x, row * sq, sq, sq);
      } else {
        ctx.fillStyle = '#141414';
        ctx.fillRect(x, row * sq, sq, sq);
      }
    }
  }
  ctx.fillStyle = fg;
  ctx.font = `italic 900 ${Math.round(h * 0.42)}px "Arial Black", Impact, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, h / 2 + 2);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Yellow/black hazard stripes for ramp edges. */
export function createHazardTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 32;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#f2b705';
  ctx.fillRect(0, 0, 256, 32);
  ctx.fillStyle = '#151515';
  for (let x = -32; x < 288; x += 32) {
    ctx.beginPath();
    ctx.moveTo(x, 32);
    ctx.lineTo(x + 16, 32);
    ctx.lineTo(x + 32, 0);
    ctx.lineTo(x + 16, 0);
    ctx.closePath();
    ctx.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
