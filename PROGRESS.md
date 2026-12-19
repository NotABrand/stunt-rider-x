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

## Phase 3 — Levels & progression (built 2026-12-19, branch `phase-3`, awaiting user play-test)
Scope chosen by the user: 5 levels, star gates, 3 stars per level, new landscapes.
- **Landscapes as data** (`src/config/themes.ts`): sky, sun, fog, lights, env map, terrain shape (canyon /
  hills / mountains / volcanic / cliffs), ground/rock/road colours, wood or metal ramps, instanced props,
  gap fill (water, lava, sea), dust colour, embers. Canyon Run was ported first and renders identically
  (same draw calls and triangles as before).
- **Level loading without reload**: `Game.loadLevel(id)` swaps colliders (`PhysicsWorld.clearGround`), landscape
  and lighting (`SceneManager.applyTheme`). Two full cycles through all 5 levels: geometries/textures stay flat.
- **Levels**: Canyon Run, Pine Valley, Frostbite Ridge, Lava Quarry, Coastal Cliffs (`environment/tracks.ts`).
  Same features as Canyon Run; same physics everywhere (no grip differences, by decision).
- **Stars & gates** (`PROGRESSION` in gameConfig): finish / target time / target score. Gates 0, 2, 4, 6, 8.
  The plan said 9 for level 5; changed to 8 so two stars per level (no flips needed) always unlock the next.
  Targets set from the sim pilots: time ≈ plain-pilot time × ~1.2, score ≈ flip-pilot score × ~0.8.
- **Progress** (`gameplay/Progress.ts`): one key `srx.progress.v1`, stars kept once earned, survives corrupt
  data, migrates the old `srx.best.Canyon Run` / `srx.bestScore.Canyon Run` keys (then removes them).
- **Screens**: title → level select (cards with stars, bests, "★ N needed") → intro (targets) → ride. HUD shows
  the time target under the timer (struck through once missed) and the score target by the score (lights
  up when reached). Finish: stars (new ones glow), NEXT LEVEL / RIDE AGAIN / LEVEL SELECT. Pause: LEVEL SELECT.
  HUD hides behind the crash/finish panels (it covered them on phones).
- **Tests**: 41 checks. New: every level finished by the plain pilot (no flips) within the time target; the
  score target needs flips and the flip pilot reaches it; gates passable on 2 stars/level; progress rules.
- Browser: desktop flow (title → select → intro → ride → finish → next → pause → select) and touch at
  740×360 / 844×390. Draw calls 243–245 on every level (≤ Canyon Run); triangles ≤ Canyon Run.

Not verified / limitations:
- Targets are tuned on automatic riders; real players may find them easier/harder — tune in `PROGRESSION`.
- Phones get 60 % of scenery props (`RENDER.mobilePropScale`); real-phone FPS still unverified.
- No per-surface grip.

### Art: GLB scenery and bike (2026-12-19, branch `phase-3`)
- **Pine Valley scenery**: Quaternius Stylized Nature MegaKit (CC0) pines, rocks, ferns as instanced GLB props,
  procedural fallback (`environment/PropModels.ts`, prop kind `'model'`). 1.4 MB of WebP-textured GLBs.
- **Bike**: "Low-Poly Motorcycle #2" by Sidra (Sketchfab, **CC BY 4.0**, a streetfighter-style naked bike the user
  picked; generic "Motor Bike" tank text, no brand logo). `motorcycle/ModelBike.ts` fits it to the physics at
  load: scaled/rotated so its wheel centres sit on the physics axles; swingarm pivots to the rear axle, fork
  lowers + front wheel slide along the fork, wheels spin. Body recoloured red (`BIKE_MODEL.bodyColor`), kickstand
  hidden. Rider re-seated for it (`BIKE_MODEL.rider`: lower hips, wider bars). 844 KB GLB (dedup + quantize).
  Credit on the title screen + `public/models/CREDITS.md`. Physics untouched (test:sim unchanged).
- Draw calls dropped ~245 → 114 (Canyon Run): the procedural bike was ~130 small meshes. Triangles +21k.
- Procedural bike stays as the fallback (missing file, `build:single`); checked by pointing the URL at a missing file.

## Next steps
User play-test of Phase 3 (all five levels, desktop + phone), tune targets from feedback, then Phase 4.
Phase 2's sound and phone play-test are still outstanding too.
