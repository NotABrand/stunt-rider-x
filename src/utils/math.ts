export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Frame-rate independent exponential smoothing factor. */
export const damp = (sharpness: number, dt: number) => 1 - Math.exp(-sharpness * dt);

/** Shortest signed difference between two angles (radians). */
export const angleDiff = (a: number, b: number) => {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};

export interface Vec2 {
  x: number;
  y: number;
}

/** Rotate a 2D vector by angle (radians, counter-clockwise). */
export const rotate2 = (v: Vec2, angle: number, out: Vec2 = { x: 0, y: 0 }): Vec2 => {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const x = v.x * c - v.y * s;
  const y = v.x * s + v.y * c;
  out.x = x;
  out.y = y;
  return out;
};
