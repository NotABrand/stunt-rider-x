import * as THREE from 'three';
import { TRACK } from '../config/gameConfig';
import type { Vec2 } from '../utils/math';
import type { TrackLayout, TrackPiece } from './TrackLayout';
import type { Theme } from '../config/themes';
import { createDirtRoadTextures, createHazardTexture, createMetalPlateTextures, createRockTextures, createWoodTextures } from './textures';

/**
 * Visual meshes for the riding line: road surface (dirt / mud / packed snow / ash by theme),
 * wooden or steel ramps with hazard-striped edges, and rock faces where the track drops into a gap. Colliders are built separately
 * (physics/TrackColliders.ts) from the same layout so they always match.
 */

interface GeoBuilder {
  pos: number[];
  uv: number[];
  idx: number[];
}
const newGeo = (): GeoBuilder => ({ pos: [], uv: [], idx: [] });

function toGeometry(g: GeoBuilder) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(g.pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(g.uv, 2));
  geo.setIndex(g.idx);
  geo.computeVertexNormals();
  return geo;
}

/** Quad strip between two polylines (same length). */
function strip(g: GeoBuilder, a: THREE.Vector3[], b: THREE.Vector3[], uvA: Vec2[], uvB: Vec2[], flip = false) {
  const start = g.pos.length / 3;
  for (let i = 0; i < a.length; i++) {
    g.pos.push(a[i].x, a[i].y, a[i].z, b[i].x, b[i].y, b[i].z);
    g.uv.push(uvA[i].x, uvA[i].y, uvB[i].x, uvB[i].y);
  }
  for (let i = 0; i < a.length - 1; i++) {
    const p = start + i * 2;
    if (flip) g.idx.push(p, p + 2, p + 1, p + 1, p + 2, p + 3);
    else g.idx.push(p, p + 1, p + 2, p + 1, p + 3, p + 2);
  }
}

function quad(g: GeoBuilder, p0: THREE.Vector3, p1: THREE.Vector3, p2: THREE.Vector3, p3: THREE.Vector3, uScale: number, vScale: number) {
  // p0-p1 bottom edge, p3-p2 top edge (counter-clockwise when viewed from the front)
  const s = g.pos.length / 3;
  g.pos.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z, p3.x, p3.y, p3.z);
  const w = p0.distanceTo(p1) * uScale;
  const h = p1.distanceTo(p2) * vScale;
  g.uv.push(0, 0, w, 0, w, h, 0, h);
  g.idx.push(s, s + 1, s + 2, s, s + 2, s + 3);
}

const arcLengths = (pts: Vec2[]) => {
  const out = [0];
  for (let i = 1; i < pts.length; i++) out.push(out[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  return out;
};

export class TrackMeshes {
  readonly group = new THREE.Group();
  private readonly disposables: Array<{ dispose(): void }> = [];

  constructor(layout: TrackLayout, theme: Theme, anisotropy: number) {
    this.group.name = 'track';
    const hw = TRACK.width / 2;
    const road = createDirtRoadTextures(anisotropy, theme.road);
    const wood = theme.ramp.style === 'metal' ? createMetalPlateTextures(anisotropy) : createWoodTextures(anisotropy);
    const rock = createRockTextures(anisotropy, theme.terrain.rock, theme.terrain.rockBand);
    const hazard = createHazardTexture();

    const roadMat = new THREE.MeshStandardMaterial({ map: road.map, normalMap: road.normalMap, roughness: 0.92, normalScale: new THREE.Vector2(0.9, 0.9) });
    const metal = theme.ramp.style === 'metal';
    const deckMat = new THREE.MeshStandardMaterial({ map: wood.map, normalMap: wood.normalMap, roughness: metal ? 0.45 : 0.78, metalness: metal ? 0.6 : 0, normalScale: new THREE.Vector2(0.8, 0.8) });
    const sideWood = wood.map.clone();
    sideWood.needsUpdate = true;
    const sideMat = new THREE.MeshStandardMaterial({ map: sideWood, color: theme.ramp.side, roughness: metal ? 0.55 : 0.85, metalness: metal ? 0.5 : 0, side: THREE.DoubleSide });
    const trimMat = new THREE.MeshStandardMaterial({ map: hazard, roughness: 0.5, metalness: 0.2 });
    const rockMat = new THREE.MeshStandardMaterial({ map: rock.map, normalMap: rock.normalMap, roughness: 0.95, side: THREE.DoubleSide });
    this.disposables.push(road.map, road.normalMap, wood.map, wood.normalMap, sideWood, rock.map, rock.normalMap, hazard, roadMat, deckMat, sideMat, trimMat, rockMat);

    const roadG = newGeo();
    const deckG = newGeo();
    const sideG = newGeo();
    const trimG = newGeo();
    const rockG = newGeo();

    const gapEdges = new Set<number>();
    for (const [a, b] of layout.gaps) {
      gapEdges.add(Math.round(a * 100));
      gapEdges.add(Math.round(b * 100));
    }

    for (const piece of layout.pieces) {
      const pts = piece.points;
      const s = arcLengths(pts);
      const isRamp = piece.kind === 'ramp';
      const lift = isRamp ? 0.0 : 0.02;
      const left = pts.map((p) => new THREE.Vector3(p.x, p.y + lift, -hw));
      const right = pts.map((p) => new THREE.Vector3(p.x, p.y + lift, hw));

      if (isRamp) {
        // Planks run across the track; texture v advances along the ramp.
        strip(deckG, left, right, s.map((d) => ({ x: 0, y: d / 2.6 })), s.map((d) => ({ x: 1, y: d / 2.6 })), false);
      } else {
        strip(roadG, left, right, s.map((d) => ({ x: d / 14, y: 0 })), s.map((d) => ({ x: d / 14, y: 1 })), false);
      }

      // Side skirts: down to the ramp's base, or a short lip for dirt.
      for (const side of [-1, 1]) {
        const z = side * hw;
        const top = pts.map((p) => new THREE.Vector3(p.x, p.y + lift, z));
        const bottom = pts.map((p) => new THREE.Vector3(p.x, isRamp ? piece.base - 0.3 : p.y - 0.6, z));
        const uvTop = pts.map((p) => ({ x: p.x / 4, y: (p.y - piece.base) / 4 }));
        const uvBot = pts.map((p) => ({ x: p.x / 4, y: -0.1 + 0 * p.y }));
        strip(isRamp ? sideG : roadG, top, bottom, uvTop, uvBot, side < 0);

        if (isRamp) {
          // Hazard trim along the top edge.
          const tA = pts.map((p) => new THREE.Vector3(p.x, p.y + 0.015, z - side * 0.001));
          const tB = pts.map((p) => new THREE.Vector3(p.x, p.y - 0.16, z + side * 0.02));
          strip(trimG, tA, tB, s.map((d) => ({ x: d / 1.5, y: 1 })), s.map((d) => ({ x: d / 1.5, y: 0 })), side < 0);
        }
      }

      if (isRamp) this.addRampEnds(piece, sideG, hw);
      this.addCliffFaces(piece, gapEdges, rockG, hw);
    }

    const add = (g: GeoBuilder, mat: THREE.Material, cast: boolean) => {
      if (!g.idx.length) return;
      const geo = toGeometry(g);
      this.disposables.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = cast;
      m.receiveShadow = true;
      this.group.add(m);
    };
    add(roadG, roadMat, false);
    add(deckG, deckMat, true);
    add(sideG, sideMat, true);
    add(trimG, trimMat, false);
    add(rockG, rockMat, false);
  }

  private addRampEnds(piece: TrackPiece, g: GeoBuilder, hw: number) {
    const pts = piece.points;
    for (const p of [pts[0], pts[pts.length - 1]]) {
      const h = p.y - piece.base;
      if (h < 0.05) continue;
      const b = piece.base - 0.3;
      quad(
        g,
        new THREE.Vector3(p.x, b, -hw),
        new THREE.Vector3(p.x, b, hw),
        new THREE.Vector3(p.x, p.y, hw),
        new THREE.Vector3(p.x, p.y, -hw),
        0.25,
        0.25,
      );
    }
  }

  private addCliffFaces(piece: TrackPiece, gapEdges: Set<number>, g: GeoBuilder, hw: number) {
    const pts = piece.points;
    for (const p of [pts[0], pts[pts.length - 1]]) {
      if (!gapEdges.has(Math.round(p.x * 100))) continue;
      const top = (piece.kind === 'ramp' ? piece.base : p.y) - 0.5;
      const bottom = top - 34;
      const w = hw + 2.5;
      quad(g, new THREE.Vector3(p.x, bottom, -w), new THREE.Vector3(p.x, bottom, w), new THREE.Vector3(p.x, top, w), new THREE.Vector3(p.x, top, -w), 0.06, 0.06);
    }
  }

  dispose() {
    for (const d of this.disposables) d.dispose();
  }
}
