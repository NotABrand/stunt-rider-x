import { TRACK } from '../config/gameConfig';
import type { Vec2 } from '../utils/math';

/**
 * Pure-data description of a level's riding line (no Three.js, no Rapier).
 * The track is a 2D profile along +X, extruded across Z by the renderer and the physics builder.
 */

export type PieceKind = 'dirt' | 'ramp';

export interface TrackPiece {
  kind: PieceKind;
  /** Surface profile, strictly increasing in x. */
  points: Vec2[];
  /** For ramps: the natural ground level the structure stands on. */
  base: number;
}

export interface TrackLayout {
  name: string;
  pieces: TrackPiece[];
  startX: number;
  finishX: number;
  checkpoints: number[];
  /** Gap regions [x0, x1] with nothing to land on. */
  gaps: Array<[number, number]>;
  minY: number;
  maxY: number;
  endX: number;
}

/** Fluent builder: describe a track as a sequence of features, the builder generates the profile. */
export class TrackBuilder {
  private pieces: TrackPiece[] = [];
  private gaps: Array<[number, number]> = [];
  private checkpoints: number[] = [];
  private x = 0;
  private y = 0;
  private breakNext = true;

  constructor(startX: number, startY: number) {
    this.x = startX;
    this.y = startY;
  }

  get cursor() {
    return { x: this.x, y: this.y };
  }

  private push(kind: PieceKind, len: number, step: number, shape: (t: number) => number, base?: number) {
    const y0 = this.y;
    let piece = this.pieces[this.pieces.length - 1];
    if (this.breakNext || !piece || piece.kind !== kind || kind === 'ramp') {
      piece = { kind, points: [{ x: this.x, y: y0 }], base: base ?? y0 };
      this.pieces.push(piece);
      this.breakNext = false;
    }
    const n = Math.max(1, Math.ceil(len / step));
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      piece.points.push({ x: this.x + len * t, y: y0 + shape(t) });
    }
    this.x += len;
    this.y = y0 + shape(1);
    return this;
  }

  flat(len: number) {
    return this.push('dirt', len, TRACK.dirtSampleStep, () => 0);
  }

  /** Smooth S-curve height change of dirt ground. */
  slope(len: number, dy: number) {
    return this.push('dirt', len, TRACK.dirtSampleStep, (t) => dy * (0.5 - 0.5 * Math.cos(Math.PI * t)));
  }

  /** Rolling whoops. */
  rollers(len: number, amp: number, count: number) {
    return this.push('dirt', len, TRACK.rampSampleStep, (t) => amp * (0.5 - 0.5 * Math.cos(2 * Math.PI * count * t)));
  }

  /** Curved kicker ramp (quarter-pipe profile) ending at `height` above the current level. */
  kicker(len: number, height: number) {
    // Mark the next dirt piece as separate so the ramp structure has its own mesh/material.
    const base = this.y;
    this.push('ramp', len, TRACK.rampSampleStep, (t) => height * (1 - Math.cos((t * Math.PI) / 2)), base);
    this.breakNext = true;
    return this;
  }

  /** Flat elevated deck (table top), standing on `baseY`. */
  deck(len: number, baseY: number) {
    this.push('ramp', len, TRACK.rampSampleStep, () => 0, baseY);
    this.breakNext = true;
    return this;
  }

  /** Landing ramp: starts `height` above ground level `groundY` with a short lip, curves down to it. */
  landing(len: number, groundY: number) {
    const top = this.y;
    const drop = groundY - top;
    this.push('ramp', len, TRACK.rampSampleStep, (t) => drop * (0.5 - 0.5 * Math.cos(Math.PI * t)), groundY);
    this.breakNext = true;
    return this;
  }

  /** Empty air. The next feature starts `len` further on at height `y`. */
  gap(len: number, nextY: number) {
    this.gaps.push([this.x, this.x + len]);
    this.x += len;
    this.y = nextY;
    this.breakNext = true;
    return this;
  }

  checkpoint() {
    this.checkpoints.push(this.x);
    return this;
  }

  build(name: string, startX: number, finishX: number): TrackLayout {
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of this.pieces)
      for (const pt of p.points) {
        minY = Math.min(minY, pt.y);
        maxY = Math.max(maxY, pt.y);
      }
    return {
      name,
      pieces: this.pieces,
      startX,
      finishX,
      checkpoints: this.checkpoints,
      gaps: this.gaps,
      minY,
      maxY,
      endX: this.x,
    };
  }
}

/** Level 1: "Canyon Run" — teaches throttle, bumps, a table top, gaps and a drop. */
export function buildCanyonRun(): TrackLayout {
  const b = new TrackBuilder(-30, 0);
  b.flat(55) // start straight (start line at x = 0)
    .rollers(36, 0.7, 3)
    .flat(18)
    // small gap to learn jumping
    .kicker(5.5, 1.3)
    .gap(7, 0.9)
    .landing(11, 0)
    .flat(22)
    .checkpoint()
    // table top
    .kicker(6.5, 2.3)
    .deck(13, 0)
    .landing(13, 0)
    .flat(16)
    // long downhill run-in to build speed
    .slope(34, -5)
    .flat(14)
    .checkpoint();

  // Big canyon gap
  const g = b.cursor.y;
  b.kicker(8, 3.1)
    .gap(17, g + 2.4)
    .landing(20, g - 2)
    .flat(26)
    .checkpoint();

  // Step-up then a drop-off
  const s = b.cursor.y;
  b.slope(14, 3.2)
    .flat(18)
    .kicker(4, 0.9)
    .gap(9, s + 1.2)
    .landing(16, s - 3)
    .flat(18)
    .checkpoint();

  // Final double: second-biggest gap, then the finish straight
  const f = b.cursor.y;
  b.kicker(7.5, 2.8)
    .gap(21, f + 1.8)
    .landing(22, f)
    .flat(70);

  const finishX = b.cursor.x - 42;
  return b.build('Canyon Run', 0, finishX);
}

/** Track surface height at x, or null over a gap / beyond the ends. */
export function surfaceAt(layout: TrackLayout, x: number): number | null {
  const pieces = layout.pieces;
  // Later pieces win on shared endpoints (ramps sit on top of their joints).
  for (let i = pieces.length - 1; i >= 0; i--) {
    const pts = pieces[i].points;
    if (x < pts[0].x || x > pts[pts.length - 1].x) continue;
    let lo = 0;
    let hi = pts.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (pts[mid].x <= x) lo = mid;
      else hi = mid;
    }
    const a = pts[lo];
    const c = pts[hi];
    const t = c.x === a.x ? 0 : (x - a.x) / (c.x - a.x);
    return a.y + (c.y - a.y) * t;
  }
  return null;
}

/** Natural ground under the riding line: dirt surface, ramp base, or null for a gap. */
export function groundBaseAt(layout: TrackLayout, x: number): number | null {
  const pieces = layout.pieces;
  for (let i = pieces.length - 1; i >= 0; i--) {
    const p = pieces[i];
    const pts = p.points;
    if (x < pts[0].x || x > pts[pts.length - 1].x) continue;
    if (p.kind === 'ramp') return p.base;
    return surfaceAt(layout, x);
  }
  return null;
}

/** Signed distance into the nearest gap (0 when not over a gap). */
export function gapInfo(layout: TrackLayout, x: number): { inGap: boolean; edgeDist: number } {
  for (const [a, b] of layout.gaps) {
    if (x > a && x < b) return { inGap: true, edgeDist: Math.min(x - a, b - x) };
  }
  return { inGap: false, edgeDist: 0 };
}
