/** Dev tool: ride every level with both pilots and print times/scores (used to set star targets). npx tsx tests/levelReport.ts */
import { initRapier } from '../src/physics/PhysicsWorld';
import { buildCanyonRun } from '../src/environment/TrackLayout';
import { buildCoastalCliffs, buildFrostbiteRidge, buildLavaQuarry, buildPineValley } from '../src/environment/tracks';
import { makeFlipPilot, makeTrickPilot, plainPilot, rideLevel } from './pilots';

await initRapier();
for (const build of [buildCanyonRun, buildPineValley, buildFrostbiteRidge, buildLavaQuarry, buildCoastalCliffs]) {
  const layout = build();
  const p = rideLevel(layout, plainPilot);
  const f = rideLevel(layout, makeFlipPilot());
  const k = rideLevel(layout, makeTrickPilot(0));
  const s = rideLevel(layout, makeTrickPilot(1));
  const fmt = (r: typeof p) =>
    r.finished ? `${r.time.toFixed(1)}s score ${r.score} air ${r.maxAir.toFixed(2)}s [${r.tricks.map((t) => t.parts.map((x) => x.name).join('+') + ':' + (t.grade ?? '-')).join(', ')}]` : `CRASH ${r.crashed} at x=${r.x.toFixed(0)}/${layout.finishX.toFixed(0)} t=${r.time.toFixed(1)}`;
  console.log(`${layout.name.padEnd(16)} len ${(layout.finishX - layout.startX).toFixed(0)}m\n   plain: ${fmt(p)}\n   flip:  ${fmt(f)}\n   trick: ${fmt(k)} combos ${JSON.stringify(k.combos)}\n   super: ${fmt(s)}`);
}
