import { GHOST } from '../config/gameConfig';
import type { KeyValueStore } from './Progress';
import { angleDiff } from '../utils/math';

/**
 * Ghosts (Phase 4): a run recorded as the bike's pose track, packed into a short URL-safe code.
 * Pure logic (no Three.js, no DOM) so the sim tests can run it in Node.
 *
 * Why poses and not inputs: the physics is deterministic on one machine, but Safari and Chrome compute
 * sin/cos/atan2 slightly differently, so replaying inputs on a friend's phone could drift. Poses can't.
 *
 * Time base = level time (the HUD clock): it stops while crashed, so a crash + respawn shows up as two
 * frames with the same time (the ghost "teleports" back to the checkpoint).
 */

export interface GhostFrame {
  /** Level time (s). */
  t: number;
  x: number;
  y: number;
  /** Unwrapped bike angle (rad): flips keep counting, so interpolation never spins the wrong way. */
  angle: number;
  /** Suspension lengths (m), rear and front. */
  rear: number;
  front: number;
  /** Rider lean input −1..1 (+1 = back). */
  lean: number;
  /** Body trick: 0 = riding, else BODY_KINDS index + 1 (v2+). */
  trick: number;
  /** How far into the body trick, 0..1. */
  trickAmount: number;
}

export interface Ghost {
  level: string;
  name: string;
  /** Finish time and score the run claims (s, points). */
  time: number;
  score: number;
  frames: GhostFrame[];
}

/** What the recorder reads each physics step. */
export interface GhostSource {
  x: number;
  y: number;
  angle: number;
  rear: number;
  front: number;
  lean: number;
  trick?: number;
  trickAmount?: number;
}

// ------------------------------------------------------------------ recording

export class GhostRecorder {
  frames: GhostFrame[] = [];
  /** False once the run is longer than GHOST.maxSeconds (then no ghost is kept). */
  ok = true;
  private every: number;
  private steps = 0;
  private lastAngle = 0;

  constructor(physicsRate = 120) {
    this.every = Math.max(1, Math.round(physicsRate / GHOST.sampleRate));
  }

  reset(t: number, s: GhostSource) {
    this.frames = [];
    this.ok = true;
    this.steps = 0;
    this.lastAngle = s.angle;
    this.push(t, s);
  }

  /** Call once per physics step while riding (after the level clock advanced). */
  step(t: number, s: GhostSource) {
    if (!this.ok) return;
    if (++this.steps % this.every === 0) this.push(t, s);
  }

  /** A discontinuity: crash pose, then the respawn pose (same clock time). */
  cut(t: number, s: GhostSource) {
    if (!this.ok) return;
    this.push(t, s);
  }

  /** Final frame at the finish line. Returns the finished ghost, or null if the run was too long. */
  finish(t: number, s: GhostSource, level: string, name: string, score: number): Ghost | null {
    if (!this.ok) return null;
    this.push(t, s);
    return { level, name: cleanName(name), time: t, score, frames: this.frames };
  }

  private push(t: number, s: GhostSource) {
    if (t > GHOST.maxSeconds) {
      this.ok = false;
      return;
    }
    // Unwrap: accumulate the shortest step from the last sample so a backflip reads 0 → 2π, not 0 → 0.
    const unwrapped = this.frames.length ? this.frames[this.frames.length - 1].angle + angleDiff(s.angle, this.lastAngle) : s.angle;
    this.lastAngle = s.angle;
    const trick = s.trick ?? 0;
    this.frames.push({ t, x: s.x, y: s.y, angle: unwrapped, rear: s.rear, front: s.front, lean: s.lean, trick, trickAmount: trick ? (s.trickAmount ?? 0) : 0 });
  }
}

// ------------------------------------------------------------------ playback

export class GhostTrack {
  readonly duration: number;
  private i = 0;

  constructor(readonly ghost: Ghost) {
    const f = ghost.frames;
    this.duration = f.length ? f[f.length - 1].t : 0;
  }

  /** Pose at level time `t` (clamped to the run). Linear between samples; same-time frames = teleport. */
  sample(t: number, out: GhostFrame): GhostFrame {
    const f = this.ghost.frames;
    if (!f.length) return out;
    if (t <= f[0].t) return Object.assign(out, f[0]);
    if (t >= this.duration) return Object.assign(out, f[f.length - 1]);
    // Cursor: playback mostly moves forward a little each frame.
    if (this.i >= f.length - 1 || f[this.i].t > t) this.i = 0;
    while (this.i < f.length - 2 && f[this.i + 1].t <= t) this.i++;
    const a = f[this.i];
    const b = f[this.i + 1];
    const span = b.t - a.t;
    const k = span > 0 ? (t - a.t) / span : 1;
    out.t = t;
    out.x = a.x + (b.x - a.x) * k;
    out.y = a.y + (b.y - a.y) * k;
    out.angle = a.angle + (b.angle - a.angle) * k;
    out.rear = a.rear + (b.rear - a.rear) * k;
    out.front = a.front + (b.front - a.front) * k;
    out.lean = a.lean + (b.lean - a.lean) * k;
    // Body trick: one kind at a time, its amount eases in/out between samples.
    const trick = a.trick || b.trick;
    out.trick = trick;
    out.trickAmount = trick ? (a.trick === trick ? a.trickAmount : 0) * (1 - k) + (b.trick === trick ? b.trickAmount : 0) * k : 0;
    return out;
  }

  /** Level time at which the ghost first reached `x` (interpolated), or null if it never did. */
  timeAtX(x: number): number | null {
    const f = this.ghost.frames;
    for (let i = 1; i < f.length; i++) {
      const a = f[i - 1];
      const b = f[i];
      if (a.x < x && b.x >= x) return b.t === a.t ? b.t : a.t + ((x - a.x) / (b.x - a.x)) * (b.t - a.t);
      if (i === 1 && a.x >= x) return a.t;
    }
    return null;
  }
}

export const newFrame = (): GhostFrame => ({ t: 0, x: 0, y: 0, angle: 0, rear: 0, front: 0, lean: 0, trick: 0, trickAmount: 0 });

// ------------------------------------------------------------------ names

export function cleanName(name: string): string {
  const s = Array.from(String(name ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().toUpperCase())
    .slice(0, GHOST.maxNameLength)
    .join('');
  return s || GHOST.defaultName;
}

// ------------------------------------------------------------------ codec
//
// Bytes: "SG" version | level (len + ascii) | time ms | score | name (len + utf8) | frame count |
//        per frame: Δt ms, Δx cm, Δy cm, Δangle mrad, Δrear mm, Δfront mm, Δlean %  (zigzag varints),
//        v2 adds Δtrick (0..3), Δtrick amount %. Version 1 codes still decode (no body tricks).
// Values are quantised first and deltas taken between quantised values, so nothing drifts.
// Then deflate-raw when the platform has CompressionStream, base64url. First byte of the payload:
// 0 = raw, 1 = deflated.

export class GhostError extends Error {}

const LIMITS = {
  maxFrames: GHOST.maxSeconds * GHOST.sampleRate * 2 + 64,
  maxAbsPos: 100_000, // m
  maxAbsAngle: 100_000, // rad (many flips)
  maxLen: 5, // m suspension
  maxBytes: 400_000,
};

class Writer {
  private buf = new Uint8Array(1024);
  n = 0;
  byte(v: number) {
    if (this.n >= this.buf.length) {
      const b = new Uint8Array(this.buf.length * 2);
      b.set(this.buf);
      this.buf = b;
    }
    this.buf[this.n++] = v & 0xff;
  }
  uvar(v: number) {
    v = Math.floor(v);
    if (v < 0) throw new GhostError('negative uvar');
    while (v >= 0x80) {
      this.byte((v % 0x80) | 0x80);
      v = Math.floor(v / 0x80);
    }
    this.byte(v);
  }
  svar(v: number) {
    this.uvar(v >= 0 ? v * 2 : -v * 2 - 1);
  }
  str(s: string) {
    const b = new TextEncoder().encode(s);
    this.uvar(b.length);
    for (const x of b) this.byte(x);
  }
  bytes() {
    return this.buf.slice(0, this.n);
  }
}

class Reader {
  i = 0;
  constructor(private readonly b: Uint8Array) {}
  byte() {
    if (this.i >= this.b.length) throw new GhostError('truncated');
    return this.b[this.i++];
  }
  uvar() {
    let v = 0;
    let mul = 1;
    for (let k = 0; k < 8; k++) {
      const x = this.byte();
      v += (x & 0x7f) * mul;
      if (!(x & 0x80)) return v;
      mul *= 0x80;
    }
    throw new GhostError('bad varint');
  }
  svar() {
    const u = this.uvar();
    return u % 2 ? -(u + 1) / 2 : u / 2;
  }
  str(max: number) {
    const n = this.uvar();
    if (n > max) throw new GhostError('string too long');
    const out = new Uint8Array(n);
    for (let k = 0; k < n; k++) out[k] = this.byte();
    return new TextDecoder('utf-8', { fatal: true }).decode(out);
  }
  get done() {
    return this.i === this.b.length;
  }
}

const Q = { t: 1000, pos: 100, angle: 1000, len: 1000, lean: 100, amount: 100 };
/** Fields per frame by codec version. */
const FIELDS: Record<number, number> = { 1: 7, 2: 9 };
const MAX_TRICK = 3;

export function packGhost(g: Ghost): Uint8Array {
  if (g.frames.length > LIMITS.maxFrames) throw new GhostError('too many frames');
  const w = new Writer();
  w.byte(0x53); // S
  w.byte(0x47); // G
  w.byte(GHOST.version);
  w.str(g.level);
  w.uvar(Math.round(g.time * Q.t));
  w.uvar(Math.max(0, Math.round(g.score)));
  w.str(cleanName(g.name));
  w.uvar(g.frames.length);
  const nf = FIELDS[GHOST.version];
  const prev = new Array(nf).fill(0);
  for (const f of g.frames) {
    const trick = f.trick ?? 0;
    const q = [Math.round(f.t * Q.t), Math.round(f.x * Q.pos), Math.round(f.y * Q.pos), Math.round(f.angle * Q.angle), Math.round(f.rear * Q.len), Math.round(f.front * Q.len), Math.round(f.lean * Q.lean), trick, trick ? Math.round((f.trickAmount ?? 0) * Q.amount) : 0];
    const dt = q[0] - prev[0];
    if (dt < 0) throw new GhostError('time goes backwards');
    w.uvar(dt);
    for (let k = 1; k < nf; k++) w.svar(q[k] - prev[k]);
    for (let k = 0; k < nf; k++) prev[k] = q[k];
  }
  return w.bytes();
}

export function unpackGhost(bytes: Uint8Array, knownLevels?: readonly string[]): Ghost {
  if (bytes.length > LIMITS.maxBytes) throw new GhostError('too big');
  const r = new Reader(bytes);
  if (r.byte() !== 0x53 || r.byte() !== 0x47) throw new GhostError('not a ghost');
  const v = r.byte();
  const nf = FIELDS[v];
  if (!nf || v > GHOST.version) throw new GhostError(`ghost version ${v} not supported`);
  const level = r.str(32);
  if (knownLevels && !knownLevels.includes(level)) throw new GhostError('unknown level');
  const time = r.uvar() / Q.t;
  const score = r.uvar();
  const name = cleanName(r.str(64));
  const n = r.uvar();
  if (n < 2 || n > LIMITS.maxFrames) throw new GhostError('bad frame count');
  if (!(time > 0 && time <= GHOST.maxSeconds)) throw new GhostError('bad time');
  const frames: GhostFrame[] = [];
  const q = new Array(9).fill(0);
  for (let i = 0; i < n; i++) {
    q[0] += r.uvar();
    for (let k = 1; k < nf; k++) q[k] += r.svar();
    const f: GhostFrame = { t: q[0] / Q.t, x: q[1] / Q.pos, y: q[2] / Q.pos, angle: q[3] / Q.angle, rear: q[4] / Q.len, front: q[5] / Q.len, lean: q[6] / Q.lean, trick: q[7], trickAmount: q[8] / Q.amount };
    if (f.trick < 0 || f.trick > MAX_TRICK || f.trickAmount < 0 || f.trickAmount > 1.001 || (!f.trick && f.trickAmount)) throw new GhostError('pose out of range');
    if (Math.abs(f.x) > LIMITS.maxAbsPos || Math.abs(f.y) > LIMITS.maxAbsPos || Math.abs(f.angle) > LIMITS.maxAbsAngle) throw new GhostError('pose out of range');
    if (f.rear < 0 || f.front < 0 || f.rear > LIMITS.maxLen || f.front > LIMITS.maxLen || Math.abs(f.lean) > 1.01) throw new GhostError('pose out of range');
    if (f.t > GHOST.maxSeconds + 1) throw new GhostError('frame time out of range');
    frames.push(f);
  }
  if (!r.done) throw new GhostError('trailing bytes');
  if (Math.abs(frames[n - 1].t - time) > 0.05) throw new GhostError('time does not match frames');
  return { level, name, time, score, frames };
}

// --- compression (CompressionStream: all current browsers and Node 18+) ---

const canCompress = () => typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined';

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream, max: number): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  void writer.write(bytes as unknown as BufferSource).catch(() => {});
  void writer.close().catch(() => {});
  const reader = stream.readable.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) {
      void reader.cancel().catch(() => {});
      throw new GhostError('too big');
    }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export async function encodeGhost(g: Ghost): Promise<string> {
  const raw = packGhost(g);
  let body = raw;
  let mode = 0;
  if (canCompress()) {
    try {
      const z = await pipe(raw, new CompressionStream('deflate-raw'), LIMITS.maxBytes);
      if (z.length < raw.length) ((body = z), (mode = 1));
    } catch {
      /* keep raw */
    }
  }
  const out = new Uint8Array(body.length + 1);
  out[0] = mode;
  out.set(body, 1);
  return toBase64Url(out);
}

/** Decode a code (or a whole link containing #g=…). Throws GhostError with a short reason. */
export async function decodeGhost(text: string, knownLevels?: readonly string[]): Promise<Ghost> {
  const code = extractCode(text);
  if (!code) throw new GhostError('no ghost code found');
  if (code.length > GHOST.maxCodeLength) throw new GhostError('code too long');
  const bytes = fromBase64Url(code);
  if (bytes.length < 2) throw new GhostError('code too short');
  const body = bytes.subarray(1);
  let raw: Uint8Array;
  if (bytes[0] === 0) raw = body;
  else if (bytes[0] === 1) {
    if (!canCompress()) throw new GhostError('this browser cannot read compressed ghosts');
    try {
      raw = await pipe(body, new DecompressionStream('deflate-raw'), LIMITS.maxBytes);
    } catch (e) {
      throw e instanceof GhostError ? e : new GhostError('damaged code');
    }
  } else throw new GhostError('unknown code format');
  return unpackGhost(raw, knownLevels);
}

/** "https://…/#g=CODE", "#g=CODE", "g=CODE" or a bare CODE → CODE (base64url chars only). */
export function extractCode(text: string): string {
  const s = String(text ?? '').trim();
  const m = s.match(new RegExp(`(?:^|[#&?])${GHOST.hashKey}=([A-Za-z0-9_-]+)`));
  if (m) return m[1];
  return /^[A-Za-z0-9_-]+$/.test(s) ? s : '';
}

/** Link to race a ghost from the given page URL (keeps path, drops any old hash/query ghost). */
export function ghostLink(pageUrl: string, code: string): string {
  const base = pageUrl.split('#')[0];
  return `${base}#${GHOST.hashKey}=${code}`;
}

// --- base64url (no padding) ---

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64I = new Map([...B64].map((c, i) => [c, i]));

export function toBase64Url(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
    if (i + 1 < b.length) s += B64[(n >> 6) & 63];
    if (i + 2 < b.length) s += B64[n & 63];
  }
  return s;
}

export function fromBase64Url(s: string): Uint8Array {
  if (s.length % 4 === 1) throw new GhostError('damaged code');
  const out = new Uint8Array(Math.floor((s.length * 3) / 4));
  let o = 0;
  for (let i = 0; i < s.length; i += 4) {
    const c = [0, 1, 2, 3].map((k) => (i + k < s.length ? B64I.get(s[i + k]) : 0));
    if (c.some((v) => v === undefined)) throw new GhostError('damaged code');
    const n = (c[0]! << 18) | (c[1]! << 12) | (c[2]! << 6) | c[3]!;
    out[o++] = (n >> 16) & 255;
    if (i + 2 < s.length) out[o++] = (n >> 8) & 255;
    if (i + 3 < s.length) out[o++] = n & 255;
  }
  return out.subarray(0, o);
}

// ------------------------------------------------------------------ saved ghosts

/** Best-time ghost per level, player name, ghosts on/off. Injectable store (tests); storage errors ignored. */
export class GhostStore {
  constructor(private readonly store: KeyValueStore | null) {}

  /** Saved best ghost for a level: its time and code (decode with decodeGhost). */
  best(level: string): { time: number; code: string } | null {
    try {
      const v = JSON.parse(this.store?.getItem(GHOST.storagePrefix + level) ?? 'null');
      return v && typeof v.time === 'number' && Number.isFinite(v.time) && typeof v.code === 'string' ? { time: v.time, code: v.code } : null;
    } catch {
      return null;
    }
  }

  /** Keep `code` if it beats the saved ghost's time. Returns true if saved. */
  offer(level: string, time: number, code: string): boolean {
    const cur = this.best(level);
    if (cur && cur.time <= time) return false;
    try {
      this.store?.setItem(GHOST.storagePrefix + level, JSON.stringify({ time, code }));
      return true;
    } catch {
      return false; // quota / blocked storage: the ghost lasts for this session only
    }
  }

  get name(): string {
    return cleanName(this.read(GHOST.nameKey) ?? '');
  }

  set name(v: string) {
    this.write(GHOST.nameKey, cleanName(v));
  }

  get enabled(): boolean {
    return this.read(GHOST.enabledKey) !== '0';
  }

  set enabled(on: boolean) {
    this.write(GHOST.enabledKey, on ? '1' : '0');
  }

  private read(k: string) {
    try {
      return this.store?.getItem(k) ?? null;
    } catch {
      return null;
    }
  }

  private write(k: string, v: string) {
    try {
      this.store?.setItem(k, v);
    } catch {
      /* ignore */
    }
  }
}
