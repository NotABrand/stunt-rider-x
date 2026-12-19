import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { Theme } from '../config/themes';

/**
 * GLB scenery models for a landscape (theme props of kind 'model'). Each file becomes a list of
 * parts (geometry in the file's own space + material) that Props instances. Files that fail to load
 * are simply missing from the result: Props then uses the spec's procedural fallback, so a level
 * never breaks (e.g. the single-file build, which ships no model files).
 */
export interface ModelPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
}

export interface PropModels {
  parts: Map<string, ModelPart[]>;
  dispose(): void;
}

const empty = (): PropModels => ({ parts: new Map(), dispose() {} });

/**
 * Files that failed once are not asked for again: three's FileLoader can leave a failed URL "in flight"
 * (file:// in the single-file build), and a second request for it would never settle. Loads also time out.
 */
const failed = new Set<string>();
const LOAD_TIMEOUT_MS = 15000;

function loadWithTimeout(loader: GLTFLoader, url: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timed out')), LOAD_TIMEOUT_MS);
  });
  return Promise.race([loader.loadAsync(url), timeout]).finally(() => clearTimeout(timer));
}

export async function loadPropModels(theme: Theme): Promise<PropModels> {
  const urls = [...new Set(theme.props.flatMap((p) => (p.kind === 'model' ? (p.models ?? []) : [])))];
  if (!urls.length) return empty();
  const loader = new GLTFLoader();
  const base = import.meta.env?.BASE_URL ?? '/';
  // Files of one kit share materials by name (bark, leaves, rock): keep one copy of each.
  const materials = new Map<string, THREE.Material>();
  const geometries: THREE.BufferGeometry[] = [];
  const parts = new Map<string, ModelPart[]>();

  const results = await Promise.allSettled(urls.map((u) => (failed.has(u) ? Promise.reject(new Error('failed before')) : loadWithTimeout(loader, base + u))));
  results.forEach((r, i) => {
    if (r.status !== 'fulfilled') {
      if (!failed.has(urls[i])) console.warn(`[models] ${urls[i]} not loaded, using procedural props`, r.reason);
      failed.add(urls[i]);
      return;
    }
    const scene = r.value.scene;
    scene.updateMatrixWorld(true);
    const list: ModelPart[] = [];
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
      geometries.push(geometry);
      mesh.geometry.dispose();
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      // Multi-material meshes come from the loader already split into one primitive per material.
      const src = mats[0] as THREE.MeshStandardMaterial;
      let material = materials.get(src.name);
      if (!material) {
        material = src;
        materials.set(src.name, src);
      } else if (material !== src) {
        disposeMaterial(src);
      }
      list.push({ geometry, material });
    });
    if (list.length) parts.set(urls[i], list);
  });

  return {
    parts,
    dispose() {
      geometries.forEach((g) => g.dispose());
      materials.forEach(disposeMaterial);
    },
  };
}

function disposeMaterial(m: THREE.Material) {
  const s = m as THREE.MeshStandardMaterial;
  for (const t of [s.map, s.normalMap, s.roughnessMap, s.metalnessMap, s.aoMap, s.emissiveMap, s.alphaMap]) t?.dispose();
  m.dispose();
}
