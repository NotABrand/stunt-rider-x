import type { ThemeId } from '../config/themes';
import { buildCanyonRun, type TrackLayout } from '../environment/TrackLayout';
import { buildCoastalCliffs, buildFrostbiteRidge, buildLavaQuarry, buildPineValley } from '../environment/tracks';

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
  { id: 'forest', index: 2, name: 'Pine Valley', theme: 'forest', blurb: 'Long straights and rollers: hold wheelies and keep your Flow topped up.', build: buildPineValley },
  { id: 'snow', index: 3, name: 'Frostbite Ridge', theme: 'snow', blurb: 'A descent of step-downs. Land on the down-slope or lose your Flow.', build: buildFrostbiteRidge },
  { id: 'volcano', index: 4, name: 'Lava Quarry', theme: 'volcano', blurb: 'Big kickers over lava. Plenty of air: time to flip.', build: buildLavaQuarry },
  { id: 'coast', index: 5, name: 'Coastal Cliffs', theme: 'coast', blurb: 'Everything at once, ending with the longest gap. Save some nitro.', build: buildCoastalCliffs },
];

export function levelById(id: string): LevelDef | undefined {
  return LEVELS.find((l) => l.id === id);
}
