import { TrackBuilder, type TrackLayout } from './TrackLayout';

/**
 * Levels 2-5. Each is built from the same TrackBuilder features as Canyon Run and teaches one idea.
 * Gap/kicker sizes stay within what Canyon Run proved rideable; the sim autopilot rides every level.
 */

/** Level 2: "Pine Valley" — rollers and long flats for wheelies/stoppies, small doubles, a creek gap. */
export function buildPineValley(): TrackLayout {
  const b = new TrackBuilder(-30, 0);
  b.flat(55)
    .rollers(40, 0.6, 4)
    .flat(34) // wheelie straight
    .kicker(5, 1.2)
    .gap(6, 0.8)
    .landing(10, 0)
    .flat(22)
    .checkpoint()
    .rollers(30, 0.9, 3)
    .slope(22, -3)
    .flat(24);
  const c = b.cursor.y;
  b.kicker(6.5, 2.2) // creek gap
    .gap(12, c + 1.6)
    .landing(15, c - 1)
    .flat(34) // stoppie / wheelie straight
    .checkpoint()
    .rollers(36, 0.7, 4)
    .flat(10);
  const d = b.cursor.y;
  b.kicker(5.5, 1.6) // table top
    .deck(11, d)
    .landing(11, d)
    .flat(20)
    .slope(24, 2.5)
    .flat(16)
    .checkpoint();
  const f = b.cursor.y;
  b.kicker(7, 2.6)
    .gap(16, f + 1.6)
    .landing(18, f - 1)
    .flat(64);
  return b.build('Pine Valley', 0, b.cursor.x - 40);
}

/** Level 3: "Frostbite Ridge" — a descent of step-downs: land on the down-slope or pay for it. */
export function buildFrostbiteRidge(): TrackLayout {
  const b = new TrackBuilder(-30, 20);
  b.flat(55)
    .rollers(24, 0.5, 2)
    .flat(14)
    .kicker(5, 1.2) // small step-down
    .gap(9, 18.5)
    .landing(16, 15)
    .flat(22)
    .checkpoint()
    .slope(30, -5)
    .flat(14)
    .kicker(6, 2) // big step-down
    .gap(13, 9.5)
    .landing(20, 4)
    .flat(22)
    .checkpoint()
    .slope(14, 2)
    .flat(12)
    .kicker(4, 1) // quick step-down
    .gap(8, 5)
    .landing(14, 2)
    .flat(18)
    .kicker(7, 2.6) // the big drop
    .gap(18, 3)
    .landing(22, -4)
    .flat(24)
    .checkpoint()
    .slope(28, -4)
    .flat(16)
    .kicker(7.5, 2.8) // final step-down
    .gap(20, -6.5)
    .landing(22, -10)
    .flat(64);
  return b.build('Frostbite Ridge', 0, b.cursor.x - 40);
}

/** Level 4: "Lava Quarry" — big kickers with long air over lava channels: room to flip. */
export function buildLavaQuarry(): TrackLayout {
  const b = new TrackBuilder(-30, 0);
  b.flat(55)
    .kicker(6, 2) // warm-up hop
    .gap(10, 1.2)
    .landing(14, -1)
    .flat(26)
    .checkpoint()
    .slope(30, -4)
    .flat(16)
    .kicker(8.5, 3.4) // first flip jump
    .gap(19, -2.4)
    .landing(22, -7)
    .flat(28)
    .checkpoint()
    .kicker(6.5, 2.3) // table top
    .deck(14, -7)
    .landing(14, -7)
    .flat(18)
    .slope(28, -4)
    .flat(16)
    .kicker(9, 3.8) // the big one
    .gap(22, -7.6)
    .landing(24, -13)
    .flat(28)
    .checkpoint()
    .rollers(24, 0.6, 2)
    .flat(14)
    .kicker(8, 3.2) // flip finale
    .gap(18, -10.6)
    .landing(20, -14)
    .flat(64);
  return b.build('Lava Quarry', 0, b.cursor.x - 40);
}

/** Level 5: "Coastal Cliffs" — everything combined, ending with the longest gap (nitro helps). */
export function buildCoastalCliffs(): TrackLayout {
  const b = new TrackBuilder(-30, 0);
  b.flat(55)
    .rollers(30, 0.8, 3)
    .flat(16)
    .kicker(5.5, 1.4)
    .gap(8, 0.9)
    .landing(12, 0)
    .flat(20)
    .checkpoint()
    .kicker(6.5, 2.3) // table top
    .deck(16, 0)
    .landing(13, 0)
    .flat(14)
    .slope(30, -5)
    .flat(14)
    .kicker(8, 3.1) // sea inlet
    .gap(17, -2.6)
    .landing(20, -7)
    .flat(22)
    .checkpoint()
    .slope(14, 3) // step-up
    .flat(18)
    .kicker(4, 0.9)
    .gap(9, -2.8)
    .landing(16, -7)
    .flat(16)
    .checkpoint()
    .slope(36, -6)
    .flat(18)
    .kicker(9, 3.6) // the long one
    .gap(24, -10.2)
    .landing(26, -15)
    .flat(64);
  return b.build('Coastal Cliffs', 0, b.cursor.x - 40);
}
