/**
 * Landscape themes (Phase 3). One per level. Pure data: colours, lighting, terrain style and props.
 * Lives next to gameConfig.ts; all look-and-feel numbers for a landscape are here, not in the
 * systems that use them. Colours are hex numbers (three.js) or 0-255 RGB triples (canvas textures).
 */

export type ThemeId = 'desert' | 'forest' | 'snow' | 'volcano' | 'coast';
type RGB = [number, number, number];

/** How the land beside the track is shaped (environment/Terrain.ts). */
export type TerrainShape = 'canyon' | 'hills' | 'mountains' | 'volcanic' | 'cliffs';
/** What fills the space under the gaps. */
export type GapFill = 'none' | 'water' | 'lava';

export type PropKind = 'rock' | 'cactus' | 'shrub' | 'pine' | 'log' | 'mound' | 'basalt' | 'ember' | 'tuft' | 'seastack' | 'model';

export interface PropSpec {
  kind: PropKind;
  /** Instances (per shape for rocks). Phones get RENDER.mobilePropScale of this. */
  count: number;
  color: number;
  /** Distance from the track centre line (metres). */
  zMin: number;
  zMax: number;
  /** Only on the far (-z) or near (+z) side; default both. */
  side?: -1 | 1;
  /** Size multiplier range. */
  size?: [number, number];
  /** kind 'model': GLB files under public/ (count is per file). Licences: public/models/CREDITS.md. */
  models?: string[];
  /** kind 'model': procedural kind used when the files can't load (count × files). */
  fallback?: Exclude<PropKind, 'model'>;
  /** kind 'model': cast shadows (trees yes, small stuff no). */
  shadow?: boolean;
}

const MEGAKIT = 'models/megakit/';
const kit = (...names: string[]) => names.map((n) => `${MEGAKIT}${n}.glb`);

export interface Theme {
  id: ThemeId;
  /** Shown on level cards. */
  label: string;
  /** Level card accent colour (CSS). */
  cardColor: string;
  sky: {
    /** Sun elevation (degrees) and horizontal direction (x along track, z towards the camera side). */
    elevation: number;
    dirX: number;
    dirZ: number;
    turbidity: number;
    rayleigh: number;
    mieCoefficient: number;
    mieDirectionalG: number;
    cloudCoverage: number;
    cloudDensity: number;
  };
  exposure: number;
  fog: { color: number; density: number };
  hemi: { sky: number; ground: number; intensity: number };
  sun: { color: number; intensity: number };
  /** Ground colour seen by the environment map (reflections, ambient bounce). */
  envGround: number;
  envIntensity: number;
  terrain: {
    shape: TerrainShape;
    /** Depth of the dip under each gap. */
    gapDepth: number;
    /** How quickly the gap dip closes across the track (metres from the centre line). */
    gapWidth: [number, number];
    fill: GapFill;
    /** Water/lava surface: this far below the lowest track point. */
    fillBelow: number;
    fillColor: number;
    /** Flat ground texture (sand, grass, snow, ash) and steep-slope texture (rock). */
    ground: RGB;
    rock: RGB;
    /** Brightness added to alternating rock strata (0 = no banding). */
    rockBand: RGB;
    /** Per-vertex tint multiplier (subtle colour variation). */
    tint: RGB;
    /** Slope range over which the ground texture turns to rock (higher = snow/grass on steeper ground). */
    rockSlope?: [number, number];
  };
  road: { base: RGB; edge: RGB; pebble: RGB };
  ramp: { style: 'wood' | 'metal'; side: number };
  props: PropSpec[];
  /** Particle colours (0..1). */
  dust: RGB;
  /** Ambient embers drifting up (volcano). */
  embers: boolean;
  /** Crash message: "You fell into the …". */
  fall: string;
}

const desert: Theme = {
  id: 'desert',
  label: 'Desert canyon',
  cardColor: '#d9894a',
  sky: { elevation: 24, dirX: 0.55, dirZ: 0.62, turbidity: 6, rayleigh: 1.6, mieCoefficient: 0.006, mieDirectionalG: 0.86, cloudCoverage: 0.32, cloudDensity: 0.35 },
  exposure: 0.8,
  fog: { color: 0xe3c7a4, density: 0.0019 },
  hemi: { sky: 0xb8d4ff, ground: 0x8a5a32, intensity: 0.45 },
  sun: { color: 0xffdcae, intensity: 3.1 },
  envGround: 0x8a6440,
  envIntensity: 0.55,
  terrain: {
    shape: 'canyon',
    gapDepth: 32,
    gapWidth: [14, 40],
    fill: 'none',
    fillBelow: 0,
    fillColor: 0,
    ground: [206, 150, 98],
    rock: [176, 102, 70],
    rockBand: [30, 22, 14],
    tint: [1, 0.97, 0.94],
  },
  road: { base: [150, 106, 72], edge: [40, 30, 22], pebble: [30, 0, -20] },
  ramp: { style: 'wood', side: 0x8a6a52 },
  props: [
    { kind: 'rock', count: 110, color: 0xa8714f, zMin: 0, zMax: 75 },
    { kind: 'cactus', count: 70, color: 0x4f6b3a, zMin: 6, zMax: 40 },
    { kind: 'shrub', count: 260, color: 0x7d6b3e, zMin: 1.5, zMax: 45 },
  ],
  dust: [0.78, 0.62, 0.45],
  embers: false,
  fall: 'canyon',
};

const forest: Theme = {
  id: 'forest',
  label: 'Pine forest',
  cardColor: '#5f9a4a',
  sky: { elevation: 42, dirX: 0.45, dirZ: 0.7, turbidity: 3, rayleigh: 1.3, mieCoefficient: 0.004, mieDirectionalG: 0.82, cloudCoverage: 0.45, cloudDensity: 0.4 },
  exposure: 0.78,
  fog: { color: 0xbfd2c6, density: 0.0024 },
  hemi: { sky: 0xcfe4ff, ground: 0x4c5c2c, intensity: 0.55 },
  sun: { color: 0xfff1d8, intensity: 2.8 },
  envGround: 0x3f5a2a,
  envIntensity: 0.5,
  terrain: {
    shape: 'hills',
    gapDepth: 13,
    gapWidth: [10, 30],
    fill: 'water',
    fillBelow: 7,
    fillColor: 0x2c5650,
    ground: [92, 126, 56],
    rock: [98, 90, 80],
    rockBand: [0, 0, 0],
    tint: [0.96, 1, 0.92],
  },
  road: { base: [104, 76, 52], edge: [26, 22, 12], pebble: [10, 6, 0] },
  ramp: { style: 'wood', side: 0x6e5038 },
  props: [
    // Quaternius Stylized Nature MegaKit (CC0) near the track; cheap procedural pines further out.
    // GLB pines are ~3k triangles each, so they're kept to the band the camera sees up close.
    { kind: 'model', models: kit('Rock_Medium_1', 'Rock_Medium_2', 'Rock_Medium_3'), fallback: 'rock', count: 10, color: 0x7c766c, zMin: 2, zMax: 14, size: [0.25, 0.6] },
    { kind: 'model', models: kit('Rock_Medium_1', 'Rock_Medium_2', 'Rock_Medium_3'), fallback: 'rock', count: 18, color: 0x7c766c, zMin: 14, zMax: 60, size: [0.9, 2.2] },
    { kind: 'model', models: kit('Pine_1', 'Pine_2', 'Pine_3', 'Pine_4', 'Pine_5'), fallback: 'pine', count: 8, color: 0x2f5a2c, zMin: 7, zMax: 34, size: [0.8, 1.25], shadow: true },
    { kind: 'pine', count: 120, color: 0x2f5a2c, zMin: 34, zMax: 90 },
    { kind: 'model', models: kit('Fern_1'), fallback: 'shrub', count: 70, color: 0x4f7a32, zMin: 1.5, zMax: 26, size: [0.7, 1.3] },
    { kind: 'shrub', count: 160, color: 0x4f7a32, zMin: 1.5, zMax: 40 },
    { kind: 'log', count: 36, color: 0x6a4a30, zMin: 5, zMax: 22 },
  ],
  dust: [0.42, 0.33, 0.23],
  embers: false,
  fall: 'creek',
};

const snow: Theme = {
  id: 'snow',
  label: 'Snowy mountain',
  cardColor: '#8fb6dd',
  sky: { elevation: 15, dirX: 0.5, dirZ: 0.66, turbidity: 2, rayleigh: 2.4, mieCoefficient: 0.004, mieDirectionalG: 0.84, cloudCoverage: 0.25, cloudDensity: 0.3 },
  exposure: 0.66,
  fog: { color: 0xd6e2ee, density: 0.0024 },
  hemi: { sky: 0xdde8ff, ground: 0x95a3b6, intensity: 0.6 },
  sun: { color: 0xffe0c2, intensity: 2.6 },
  envGround: 0xc4cfdc,
  envIntensity: 0.6,
  terrain: {
    shape: 'mountains',
    gapDepth: 40,
    gapWidth: [9, 26],
    fill: 'none',
    fillBelow: 0,
    fillColor: 0,
    ground: [232, 238, 247],
    rock: [92, 98, 108],
    rockBand: [8, 8, 10],
    tint: [0.97, 0.99, 1.02],
    rockSlope: [2.2, 4.5],
  },
  road: { base: [190, 198, 210], edge: [30, 28, 24], pebble: [-30, -20, -6] },
  ramp: { style: 'wood', side: 0x5e4a3a },
  props: [
    { kind: 'rock', count: 80, color: 0x868c96, zMin: 0, zMax: 70 },
    { kind: 'pine', count: 140, color: 0x24402c, zMin: 8, zMax: 85 },
    { kind: 'mound', count: 120, color: 0xf2f6fc, zMin: 2, zMax: 40 },
  ],
  dust: [0.93, 0.96, 1],
  embers: false,
  fall: 'crevasse',
};

const volcano: Theme = {
  id: 'volcano',
  label: 'Volcanic quarry',
  cardColor: '#e0522a',
  sky: { elevation: 10, dirX: 0.6, dirZ: 0.6, turbidity: 16, rayleigh: 4, mieCoefficient: 0.035, mieDirectionalG: 0.93, cloudCoverage: 0.7, cloudDensity: 0.7 },
  exposure: 0.95,
  fog: { color: 0x5c3d33, density: 0.0034 },
  hemi: { sky: 0xa58a90, ground: 0x6a2a10, intensity: 0.85 },
  sun: { color: 0xffa060, intensity: 3 },
  envGround: 0x2a1a14,
  envIntensity: 0.45,
  terrain: {
    shape: 'volcanic',
    gapDepth: 16,
    gapWidth: [12, 34],
    fill: 'lava',
    fillBelow: 9,
    fillColor: 0xff5a14,
    ground: [74, 66, 64],
    rock: [46, 43, 48],
    rockBand: [10, 6, 4],
    tint: [1, 0.96, 0.94],
  },
  road: { base: [92, 82, 78], edge: [22, 18, 14], pebble: [-20, -22, -24] },
  ramp: { style: 'metal', side: 0x3a3a40 },
  props: [
    { kind: 'rock', count: 100, color: 0x3a3638, zMin: 0, zMax: 75 },
    { kind: 'basalt', count: 60, color: 0x2e2c30, zMin: 7, zMax: 50 },
    { kind: 'ember', count: 50, color: 0xff6a1a, zMin: 3, zMax: 30 },
  ],
  dust: [0.36, 0.33, 0.32],
  embers: true,
  fall: 'lava',
};

const coast: Theme = {
  id: 'coast',
  label: 'Coastal cliffs',
  cardColor: '#e7a35a',
  sky: { elevation: 5, dirX: 0.62, dirZ: 0.55, turbidity: 5, rayleigh: 2.2, mieCoefficient: 0.01, mieDirectionalG: 0.9, cloudCoverage: 0.4, cloudDensity: 0.45 },
  exposure: 0.85,
  fog: { color: 0xf0c4a6, density: 0.0017 },
  hemi: { sky: 0xffd2b4, ground: 0x56683e, intensity: 0.55 },
  sun: { color: 0xffa868, intensity: 3 },
  envGround: 0x4a6a6a,
  envIntensity: 0.55,
  terrain: {
    shape: 'cliffs',
    gapDepth: 30,
    gapWidth: [12, 34],
    fill: 'water',
    fillBelow: 16,
    fillColor: 0x245a78,
    ground: [116, 138, 70],
    rock: [200, 190, 170],
    rockBand: [14, 12, 10],
    tint: [1, 1, 0.94],
  },
  road: { base: [158, 128, 94], edge: [36, 28, 18], pebble: [24, 12, -6] },
  ramp: { style: 'wood', side: 0x9a8066 },
  props: [
    { kind: 'rock', count: 60, color: 0xb8b0a0, zMin: 0, zMax: 30 },
    { kind: 'tuft', count: 300, color: 0x7a9440, zMin: 1.5, zMax: 30 },
    { kind: 'seastack', count: 14, color: 0xc4baa6, zMin: 60, zMax: 180, side: -1, size: [6, 14] },
  ],
  dust: [0.66, 0.57, 0.43],
  embers: false,
  fall: 'sea',
};

export const THEMES: Record<ThemeId, Theme> = { desert, forest, snow, volcano, coast };
