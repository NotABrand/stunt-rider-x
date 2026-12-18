# STUNT RIDER X — progress log & decisions

## Phase 1 — Core prototype (done, 2026-12-18)
Built: Vite/TS project, Three.js scene (sky, PMREM lighting, fog, following sun shadows), desert canyon terrain,
Canyon Run track (rollers, small gap, table top, downhill, big canyon gap, step-up + drop, final double, finish),
procedural bike + rider, Rapier shape-cast suspension physics, chase camera, jumping, air control, crashes with
thrown rider, checkpoints + continue, restart, pause, HUD, title/pause/crash/finish screens, best time.

Testing done: typecheck/build clean; `npm run test:sim` 13/13 PASS (autopilot finishes the level in ~23 s, top
~100 km/h, longest air ~2.3 s); headless Chrome with real key presses through every flow (start, ride, pause by key and
button, restart, crash → continue from checkpoint, finish → ride again).

Bugs found and fixed:
1. Raked front fork pushed the bike backwards → load now applied along the ground normal.
2. Full throttle looped the bike → drive force through the axle.
3. Upside-down wheel casts caused force explosions → wheel only pushes when its axis points into the ground; load capped.
4. Camera followed the thrown rider into a ravine → rider z-locked; camera clamped above terrain; only frames the rider when near the bike.

## Mobile controls rework (user feedback: "not easy to play")
Old: small round buttons clustered in corners. New (see CLAUDE.md → Controls):
- Large thumb zones; position picks the action; slide to switch without lifting; multi-touch.
- Swipe-up jump on the right zone (uses `event.timeStamp`, 46 px / 450 ms; slow drags don't jump).
- AUTO GAS toggle. Haptic tick on Android. Slimmer translucent pads; camera `frameLift` keeps the bike above them.
- Speedometer moved to top-left on touch; lean icons fixed (back = counter-clockwise).
- Phones: pixel ratio ≤ 1.5, 1024 px shadow map. Portrait: camera pulls back + "turn sideways" hint.
- Follow-up request: **JUMP button moved to the left side** (above lean pads) — done.

## Agreed USP direction (#1 built in Phase 2; #2–#4 for later phases)
1. **"Every trick is fuel"** (core hook): clean flips/wheelies/air and perfect landings fill a **Flow meter** → powers
   **nitro** and a multiplier. Bad landing drains it, crash wipes it. Stunting = fastest way to finish (risk vs reward
   on every jump). This should define Phase 2 scoring/HUD instead of points-only.
2. **"Beat my ghost" links** (viral, Phase 4): physics is fixed-step and deterministic for the same inputs, so a run can
   be stored as an input log (a few KB) → shareable link, friend races your ghost in the browser, no server needed.
   Same data gives replays and a crash-cam highlight.
3. **"Canyon of the Day"** (habit, Phase 5): seeded procedural track via `TrackBuilder`, same for everyone, daily
   leaderboard + streak + daily modifier (low gravity, night, flips-only).
4. Feel extras: brief bullet-time on near-miss landings, upgrades that change handling, 30–60 s levels with instant restart.

## Phase 2 — Stunts & game feel, "Every trick is fuel" (built 2026-12-18, awaiting user play-test)
User picked the defaults: nitro = hold a button; touch NITRO on the right above gas; best time stays the main record
with best score saved alongside; sound on by default with mute.

Built:
- **Trick detection** (`StuntTracker`, pure, per physics step): back/front flips (≥320°, multi-flips), AIR (≥0.6 s),
  BIG AIR (≥1.4 s), WHEELIE / STOPPIE (≥0.6 s above 3 m/s, live HUD counter). Air tricks are pending until 0.3 s after
  touchdown; a crash before that loses them.
- **Landing grades** from the bike angle vs the slope under the touching wheel(s): PERFECT ≤9° (×1.5), GOOD ≤22° (×1),
  SKETCHY (×0.5, drains 25 Flow, resets multiplier).
- **Flow / multiplier / nitro / score** (`FlowMeter`, pure): tricks fill Flow; every 2 clean landings in a row → +1
  multiplier (max ×4); idle drain after 5 s; crash wipes Flow + multiplier. Nitro (Shift/N or touch button) needs ≥15
  Flow to start, burns 30/s, thrust through the centre of mass up to top speed + 9 m/s.
- **HUD**: Flow bar (min-to-start marker, turns blue when nitro is ready), ×multiplier, score, stacked trick pop-ups,
  live wheelie counter, mute button. Finish screen: time, best time, score, best score, tricks (perfect count),
  crashes, "NEW BEST" tags. Crash messages say what went wrong (looped out / nose-dived / lost trick / fell) and
  that Flow was wiped. Title screen explains the loop.
- **Feel**: pooled particles (rear-wheel dust, landing dust burst, blue nitro flame, crash sparks + dust; half count on
  phones); camera widens while flipping, FOV push on nitro, FOV kick + 0.35 s slow-mo on a perfect touchdown, slow-mo
  on crash (GameLoop `timeScale`; physics still fixed-step).
- **Sound** (Web Audio, synthesised): engine with gear-shift pitch (free-revs in the air), wind, nitro hiss, landing
  thud by impact, crash, trick chimes (perfect = higher arpeggio, multiplier-up flourish). M / button mutes; pause
  suspends audio.

Testing done: typecheck clean; `test:sim` 24/24 PASS (new: landed backflip graded PERFECT at 332°, Flow fill, wheelie
2.1 s, Flow rules, nitro 91→109 km/h, crash mid-trick loses it, bit-identical determinism); `build` + `build:single` OK.
Browser (built-in pane, real key presses + `debugStep`): desktop title → ride → backflip + BIG AIR PERFECT ×3 pop-up →
nitro flame → over-rotation crash ("Looped out… Flow was wiped") → continue from checkpoint → finish screen with scores;
mute (M) persists; pause suspends audio. Touch emulation at 740×360 landscape: NITRO button hold fires nitro and its ring
shows Flow, Flow meter fits under AUTO GAS, no console errors.

Bugs found and fixed during Phase 2:
1. Additive flame/sparks washed out to white on bright sand → normal blending, stronger colours.
2. Crashing on the touchdown step didn't report the lost AIR trick (bike had reset its air time) → use the event's air time.
3. Flow meter collided with the TIME chip on narrow touch screens → LEVEL chip hidden on coarse pointers < 900 px;
   pop-up stack capped at 2 on short screens.

Not verified / limitations:
- Sound was checked as a running audio graph only (context running, engine pitch tracking) — nobody has listened yet.
- 60 FPS on a real phone still unverified (pane measured ~41 fps under emulation, not representative).
- Multiplier is generous: plain AIR jumps count as clean landings. Tune `FLOW.landingsPerStep` / `STUNTS.minAirTime`.
- Still one level; single-body ragdoll; no ghosts/replays yet (Phase 4 — determinism test already in place).

## Next steps
User play-test of Phase 2 (desktop + real phone, with sound), tuning from feedback, then Phase 3 per the brief.
