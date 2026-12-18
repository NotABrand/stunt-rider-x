import type { ThemeId } from '../config/themes';
import { buildCanyonRun, type TrackLayout } from '../environment/TrackLayout';

/**
 * The campaign: level order, names, landscapes and tracks. Star targets and unlock gates are
 * tuning, so they live in gameConfig.ts (PROGRESSION), keyed by level id.
 */
export type LevelId = 'canyon' | 'forest' | 'snow' | 'volcano' | 'coast';

export interface LevelDef {
  id: LevelId;
  /** 1-based position in the campaign. */
  index: number;
  name: string;
  theme: ThemeId;
  /** One line shown on the level card and the intro. */
  blurb: string;
  build(): TrackLayout;
}

export const LEVELS: LevelDef[] = [
  { id: 'canyon', index: 1, name: 'Canyon Run', theme: 'desert', blurb: 'Learn the basics: rollers, a table top and canyon gaps.', build: buildCanyonRun },
];

export function levelById(id: string): LevelDef | undefined {
  return LEVELS.find((l) => l.id === id);
}
