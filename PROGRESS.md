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

## Phase 4 — "Beat my ghost" (built 2026-12-19, branch `phase-4` off `develop`, awaiting user play-test)
Plan approved as proposed (ghosts + share links + friend race; replays left for later).
- **Recording = poses, not inputs.** The physics is deterministic on one machine (test 13), but Safari and Chrome
  compute sin/cos/atan2 differently, so a friend's phone replaying inputs could drift. The ghost stores the bike
  pose 20×/s of level time (x, y, unwrapped angle, both suspension lengths, rider lean) plus crash/respawn cuts.
- **Codec** (`gameplay/Ghost.ts`): quantised (cm / mrad / mm), zigzag-varint deltas, deflate-raw (CompressionStream),
  base64url. A 21–25 s run ≈ 2.9 K characters; the link is `…/#g=CODE` (hash: never sent to a server). Strict
  decoding: version, level id, ranges, frame count, trailing bytes; 300 random inputs fuzzed in the tests.
- **Your ghost**: the fastest run per level is saved (`srx.ghost.v1.<level>`) and raced next time. HUD split at
  each checkpoint and the finish (green ahead / red behind); the finish screen says by how much.
- **Friends**: CHALLENGE A FRIEND (finish screen) → name + link; phones use the native share sheet, desktop copies
  (falls back to a selected field when the clipboard is blocked). Opening a link (or pasting any text containing
  it into RACE A GHOST CODE) jumps to that level's intro: "ANA challenges you: 0:21.2". Locked levels can be ridden
  for a challenge. Intro lets you pick the ghost (friend / your best / off; off is remembered).
- **Ghost view** (`motorcycle/GhostView.ts`): a second copy of the bike + rider in one translucent cyan material,
  name tag over it, fades when it overlaps you and after it finishes. +~35 draw calls / +30 k triangles while visible.
- **Fixed on the way**: model loads could hang forever in the single-file build when a file was requested twice
  (three's FileLoader keeps a failed file:// URL "in flight"): the ghost's bike hung startup, and re-entering Pine
  Valley hung (an older bug). Failures are now remembered and loads time out. Keys typed in text fields no longer
  drive the game. Touch: the split replaces the star-time line so the time chip doesn't grow onto the speedo.
- **Tests**: 46 checks (5 new): codec round trip on all 5 levels (≤ 5 mm error), playback within 8.3 cm of the true
  path, crash/respawn teleport + splits, bad/damaged/hostile codes rejected, saved-ghost rules.
- **Browser**: desktop + touch (740×360): record → best saved → race with splits → faster run replaces best →
  share → open link fresh → race friend; bad link / bad paste messages; locked-level challenge; memory flat over
  level switches; single-file build loads, switches levels and races ghosts (procedural bikes there).

Not verified / limitations:
- Links only work for friends once the game is hosted online (not set up yet). Native share sheet untested on a real
  phone. Ghost times are trusted (no server). Ghosts are visual only (no collisions, by design).

## Body tricks + combos (built 2026-12-19, branch `stunts` off `develop`, awaiting user play-test)
User asked for more stunts; picked "body tricks + combos" from the suggestions, approved the plan with defaults.
- **Body tricks**: hold JUMP in the air (a fresh press; on the ground it's still a hop). Lean at the press picks:
  none → NO-HANDER (arms out), back → SUPERMAN (stretched out behind the bike), forward → HEEL CLICKER (feet over
  the bars). Points = base + per second held fully out (`STUNTS.body`). Live "SUPERMAN 0.8 s" on the HUD. Air spin
  is halved while the rider is off; one body trick + a flip is one name ("SUPERMAN BACKFLIP").
- **Bail**: touch down while the rider is more than 35% out → crash (reason `bail`, own message), the jump's tricks
  lost. Rider takes 0.25 s to climb back on, so a trick needs ~0.55 s of air minimum (Canyon's first hop is too short).
- **Combos** (`gameplay/Combo.ts`): each real trick (flip, body trick, wheelie, stoppie) adds a link and opens a 1.5 s
  window, frozen while in the air / balancing / settling a landing. Plain AIR keeps a chain alive but doesn't link
  (first version linked every jump, so a no-trick rider chained whole levels). Bonus +25% of the chain's points per
  link after the first (max +150%), paid when the window runs out or at the finish; HUD "COMBO ×3 4,493" with a
  draining bar (on touch it sits on the right, clear of the bike). Sketchy landing or crash ends it unpaid.
- **Balance**: first points made held body tricks worth ~2× a backflip; cut to no-hander 100+150/s, superman
  150+200/s, heel clicker 200+250/s. Score targets raised to ~65% of the best trick pilot: canyon 14 000, forest
  24 000, snow 14 000, volcano 10 500, coast 12 000 (time targets unchanged; plain riders still can't reach them).
- **Ghosts**: codec v2 stores the trick pose per frame, so friends see your superman; v1 links/saved ghosts still play.
- **Tests**: 51 checks (5 new) + a trick pilot (`makeTrickPilot`). Browser: all three poses, bail message, combo
  payout, ghost doing a no-hander, phone layout (title help fits after shortening the tip).

Not verified: real-time feel (the pane ran slowly, so runs were stepped by script), real phone, sound for combos
(reuses the multiplier-up chime).

## Smoothness fix (2026-12-19, branch `stunts`)
User: "the game is a bit sticky or choppy sometimes". Measured in real time (pane shown, 120 Hz Mac):
CPU per frame ~1.6 ms (physics < 0.5 ms), no GC pauses, no shader-compile stalls on first nitro/crash.
At a full-screen 2× canvas (3456×2160) landing dust caused dropped frames (33 of 269 slow during dust
bursts): large overlapping see-through sprites = fill rate. Also every perfect landing snapped into 0.45×
slow-motion for 0.35 s (~9 per run with body tricks), which reads as "sticky".
- Pixel cap `RENDER.maxPixels` 5 M on desktop (full-screen 2× → ~1.64×; 1 slow frame of 260 in the same test).
- Automatic resolution (`core/AdaptiveResolution.ts`): two late windows in a row (or one very bad one) lower the
  render scale by 0.12 (floor 0.55); clean windows raise it by 0.05, capped below the scale that failed (ceiling
  relaxes every 8 s); first second after a (re)start ignored. Checked with a simulated slow device: 1 → 0.55 in
  ~2.5 s, then climbs back while riding with no false drops.
- Dust: 24 landing particles (was 40), smaller (≤1.25 m, was 1.8), shorter-lived; rolling dust ≤1.1 m; sprites capped
  at 16% of screen height (close-up dust can't fill the screen).
- Slow-motion: eased in (0.06 s) and out (0.18 s), 0.55× instead of 0.45×, only on perfect landings with ≥1.4 s air.

## Next steps
User play-test of Phases 2–4 and body tricks (desktop + a real phone). Decide hosting so ghost links can be shared.
Then Phase 5 ("Canyon of the Day"), or replays/crash-cam from the ghost recording.
