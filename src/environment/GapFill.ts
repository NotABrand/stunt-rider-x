import * as THREE from 'three';
import type { Theme } from '../config/themes';
import type { TerrainField } from './Terrain';
import { groundBaseAt, type TrackLayout } from './TrackLayout';
import { createLiquidTextures } from './textures';

/**
 * Water or lava in the dips under the gaps (or the open sea on the coast).
 * Visual only. The surface texture scrolls slowly so it reads as moving.
 */
export class GapFill {
  readonly group = new THREE.Group();
  private readonly disposables: Array<{ dispose(): void }> = [];
  private readonly scroll: THREE.Texture[] = [];
  private t = 0;

  constructor(layout: TrackLayout, field: TerrainField, theme: Theme) {
    this.group.name = 'gap-fill';
    const t = theme.terrain;
    if (t.fill === 'none') return;
    const tex = createLiquidTextures(t.fill);
    this.disposables.push(tex.map, tex.normalMap);
    this.scroll.push(tex.map, tex.normalMap);

    const mat =
      t.fill === 'lava'
        ? new THREE.MeshStandardMaterial({ color: 0x241008, emissive: t.fillColor, emissiveMap: tex.map, emissiveIntensity: 1.6, roughness: 0.9, normalMap: tex.normalMap })
        : new THREE.MeshStandardMaterial({ color: t.fillColor, roughness: 0.12, metalness: 0.25, normalMap: tex.normalMap, normalScale: new THREE.Vector2(0.5, 0.5), transparent: true, opacity: 0.92 });
    this.disposables.push(mat);

    if (t.shape === 'cliffs') {
      // Open sea filling the whole far side and every gap inlet.
      const geo = plane(6000, 6000);
      this.disposables.push(geo);
      const sea = new THREE.Mesh(geo, mat);
      sea.position.set((layout.startX + layout.endX) / 2, field.seaLevel, 0);
      sea.receiveShadow = true;
      this.group.add(sea);
      return;
    }
    // One pool per gap, sitting below the ground on either side.
    for (const [a, b] of layout.gaps) {
      const y0 = groundBaseAt(layout, a - 0.01) ?? layout.minY;
      const y1 = groundBaseAt(layout, b + 0.01) ?? layout.minY;
      const y = Math.min(y0, y1) - t.fillBelow;
      const len = b - a + 30;
      const geo = plane(len, t.gapWidth[1] * 2 + 20);
      this.disposables.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set((a + b) / 2, y, 0);
      m.receiveShadow = t.fill === 'water';
      this.group.add(m);
    }
  }

  update(dt: number) {
    this.t += dt;
    for (let i = 0; i < this.scroll.length; i++) this.scroll[i].offset.set(this.t * 0.004 * (i + 1), this.t * 0.0025);
  }

  dispose() {
    for (const d of this.disposables) d.dispose();
  }
}

/** Horizontal plane with UVs in metres / TILE so the texture keeps its scale at any size. */
const TILE = 14;
function plane(w: number, d: number) {
  const geo = new THREE.PlaneGeometry(w, d);
  geo.rotateX(-Math.PI / 2);
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * w) / TILE, (uv.getY(i) * d) / TILE);
  return geo;
}
