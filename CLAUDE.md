# STUNT RIDER X — project context for Claude Code

Browser 3D motorcycle stunt game. TypeScript + Three.js (0.187) + Rapier (`@dimforge/rapier3d-compat` 0.21) + Vite 8.
Built **phase by phase** following `docs/MASTER_PROMPT.md` (the original brief — read it before starting a new phase).
History, decisions and the agreed USP: `PROGRESS.md` (repo root). Note: `docs/MASTER_PROMPT.md` is not currently in the project folder.

## Current status
- **Phase 1 (core prototype): done and tested.** One level, *Canyon Run* (desert canyon).
- Mobile touch controls were reworked after user feedback (see PROGRESS.md).
- **Phase 2 (stunts & game feel, "Every trick is fuel"): built and tested** — trick detection, landing grades, Flow meter + multiplier + nitro, score, particles, camera stunt moves, slow-mo, Web Audio sound. Awaiting the user's own play-test (esp. on a real phone, and the sound).
- **Phase 3 (levels & progression): built and tested on branch `phase-3`** — 5 levels / 5 landscapes, 3 stars each (finish, target time, target score), star gates 0/2/4/6/8, saved progress, level select + intro + finish screens. Awaiting user play-test.
- **Phase 4 ("beat my ghost"): built and tested on branch `phase-4`** — best-run ghost per level, checkpoint/finish splits, CHALLENGE A FRIEND links (`#g=CODE`, no server), friend's ghost from a link or pasted code. Awaiting user play-test. Links only reach friends once the game is hosted online.
- **Body tricks + combos: built and tested on branch `stunts`** — hold JUMP in the air for NO-HANDER / SUPERMAN / HEEL CLICKER (lean at the press picks), bail if not back on before touchdown, combo chains with a bonus, ghost codec v2 shows tricks, score targets raised. Awaiting user play-test.
- **Next: Phase 5** = "Canyon of the Day" (seeded daily track, streak, modifiers). Replays/crash-cam from the ghost recording are an optional extra.

## Commands
```bash
npm run dev           # dev server
npm run typecheck     # tsc --noEmit (TypeScript 7)
npm run test:sim      # headless physics test suite (Node, tsx) — must stay all-PASS
npm run build         # typecheck + build to dist/
npm run build:single  # single self-contained HTML in dist-single/ (shareable build)
```
Definition of done for any change: `typecheck` clean, `test:sim` all PASS, `build` succeeds, and the game actually played/checked in a browser (desktop keyboard AND mobile touch emulation, e.g. 844×390 landscape with touch).

## Hard rules (from the brief)
- Gameplay first, visuals second, performance always.
- Work one phase at a time; don't start the next until the current one works. Explain the plan first, then implement, test, summarise, list limitations.
- No fake buttons/placeholder interactions. No unverified external asset URLs. Keep dependencies minimal.
- Don't replace working code unnecessarily. Physics stays independent of rendering.
- All tuning numbers go in `src/config/gameConfig.ts`, not inline.

## Architecture (src/)
| Path | Role |
|---|---|
| `config/gameConfig.ts` | ALL tuning: PHYSICS, BIKE, CAMERA, RENDER (incl. mobile settings), TRACK, STUNTS, FLOW, NITRO, FEEL, FX, AUDIO |
| `core/Game.ts` | Orchestrator + state machine (`title/playing/paused/crashed/finished`; level select + intro run in `title`); `buildLevel`/`disposeLevel`/`loadLevel(id)` swap levels without reload. Exposes `window.__srx` for tests (`debugStep`, `debugInfo`, `stopLoop`, `resetBikeAt`, `loadLevel`, `progress`) |
| `core/GameLoop.ts` | Fixed 120 Hz physics step + render interpolation (max 8 steps/frame); `timeScale` for slow-mo (still fixed steps → deterministic) |
| `core/SceneManager.ts` | Renderer, Sky + PMREM env map, sun with bike-following shadow camera, fog; pixel ratio = device ratio capped (`RENDER.maxPixels` on desktop) × render scale (`setQuality`) |
| `core/AdaptiveResolution.ts` | Pure: watches frame intervals while riding (60-frame windows, learns the display refresh); lowers the render scale when frames miss it, creeps back up below the last too-slow scale. Tuning in `RENDER.adaptive` |
| `physics/PhysicsWorld.ts` | Rapier world, collision groups (`GROUPS`), `pointTouchesGround` |
| `physics/TrackColliders.ts` | One convex prism collider per track-profile segment |
| `motorcycle/MotorcyclePhysics.ts` | **The bike sim** (see below). No Three.js imports |
| `motorcycle/MotorcycleController.ts` | Input → smoothed `BikeControls {throttle, brake, pitch, jump}` |
| `motorcycle/Motorcycle.ts` | Procedural dirt-bike mesh (fallback bike); wheels/fork/swingarm/shock follow physics |
| `motorcycle/ModelBike.ts` | GLB naked bike (`BIKE_MODEL` in gameConfig), fitted at load so its axles sit on the physics axles; swingarm, fork lowers, wheels animate. `BikeView` interface + `riderFit` (rider hip/grips/pegs). Falls back to `Motorcycle` if it can't load |
| `motorcycle/Rider.ts` | Procedural rider, 2-bone IK (hands on grips, feet on pegs), lean pose, ragdoll pose |
| `motorcycle/RiderRagdoll.ts` | Thrown rider = one capsule rigid body (z-locked) |
| `environment/TrackLayout.ts` | Pure-data level + fluent `TrackBuilder` (`flat/slope/rollers/kicker/deck/landing/gap/checkpoint`); `surfaceAt`, `groundBaseAt` |
| `environment/Terrain.ts` | Visual-only height field (corridor, dunes, ravines under gaps, terraced canyon walls, mountains) + sand/rock shader blend |
| `environment/Track.ts`, `Props.ts`, `textures.ts` | Road/ramp/cliff meshes; instanced rocks/cacti/shrubs/tyres, gates, flags; procedural canvas textures + normal maps |
| `camera/FollowCamera.ts` | 3/4 rear chase cam: speed pull-back & FOV, air lift, shake (trauma), terrain clamp, `frameLift` (raises bike in frame on touch), portrait pull-back; stunt moves: widens while flipping, nitro FOV push, `kick()` on perfect landing |
| `config/themes.ts` | Landscapes as data (`THEMES`): sky/sun/fog/lights, terrain shape, colours, ramp style, props, gap fill, dust, embers |
| `gameplay/Levels.ts` | `LEVELS` registry: id, order, name, theme, blurb, track builder (`environment/tracks.ts` for levels 2–5) |
| `gameplay/Progress.ts` | Stars/bests/unlocks, one key `srx.progress.v1` (migrates old `srx.best.*` keys), injectable store for tests. Targets + gates in `PROGRESSION` (gameConfig) |
| `gameplay/LevelManager.ts` | Timer, checkpoints, finish, crash count (records live in Progress) |
| `input/InputManager.ts` | Rebindable keyboard (`DEFAULT_BINDINGS`), virtual presses with per-action counts (`pressVirtual/releaseVirtual`), `autoAccelerate` |
| `ui/GameHUD.ts`, `ui/Screens.ts`, `ui/TouchControls.ts` | HUD, overlays (loading/title/pause/crash/finish/error), touch UI |
| `gameplay/StuntTracker.ts` | Pure trick detection, stepped per physics step: air rotation → flips, air/big air, wheelie/stoppie; landing grade (perfect/good/sketchy) from `landed.angleError`; air tricks held pending until `landingSettleTime`, lost on crash |
| `gameplay/FlowMeter.ts` | Pure Flow/score: tricks fill Flow, clean landings in a row raise the ×multiplier (max ×4), sketchy drains + resets, crash wipes; `step(dt, nitroHeld)` → boost 0..1; `addBonus` for combo bonuses |
| `gameplay/Combo.ts` | Pure combo chain (`COMBO` config): real tricks (`TrickResult.links`: flips, body tricks, wheelies, stoppies) add links, plain AIR doesn't; window frozen while `StuntTracker.busy`; bonus paid when it runs out or at the finish; sketchy landing / crash end it unpaid |
| `effects/Particles.ts` | Pooled CPU particles (`THREE.Points`, one draw call per pool): dust + glow (nitro flame, sparks). Visual only |
| `audio/AudioManager.ts` | Synthesised Web Audio (no files): engine (gear pitch), wind, nitro hiss, landing thud, crash, trick chimes. Unlocks on first gesture; mute in localStorage `srx.muted` |
| `gameplay/Ghost.ts` | Pure ghost logic: `GhostRecorder` (pose every 1/20 s of level time + crash/respawn cuts), `GhostTrack` playback (interpolated; same-time frames = teleport; `timeAtX` for splits), codec (zigzag-varint deltas → deflate-raw → base64url, strict validation, `GhostError`), `GhostStore` (best-time ghost per level `srx.ghost.v1.<id>`, name `srx.name`, on/off `srx.ghostOn`) |
| `motorcycle/GhostView.ts` | See-through bike + rider (one translucent material, no shadows) driven by a ghost frame; fades near the player and after its finish |
| `tests/physicsSim.ts` | 52 headless checks: Phase 1 physics, Phase 2 stunts/Flow/nitro/determinism, Phase 3 (every level finished without flips inside the time target, score target needs flips and is reachable, gates, progress rules), Phase 4 (ghost codec round trip on every level, playback matches the ride, crash/respawn teleport + splits, bad codes rejected, saved ghosts), stunts (body tricks pick/hold/points, bail, combos, determinism, ghost trick poses + v1 codes), automatic resolution |
| `tests/pilots.ts`, `tests/levelReport.ts` | Automatic riders (plain / flip) shared by tests; report script prints per-level times + scores for tuning targets |

## Physics model (don't break these invariants)
- Track is a 2D profile along +X extruded in Z (2.5D, Trials-style). **No left/right steering by design.**
- Bike = one dynamic body; translations X/Y only, rotation about Z only. Mass/inertia via `setAdditionalMassProperties`; colliders are density 0.
- Wheels = **shape-cast suspension** (ball of tyre radius swept along suspension axis; rear axis vertical, front = raked fork).
- Suspension load is applied **along the ground normal at the contact point** (applying it along the raked fork axis pushed the bike backwards — fixed bug).
- A wheel only pushes if its axis points into the ground (`dir·n < -0.25`) — prevents upside-down force explosions.
- Drive/brake force applied **through the axle** (anti-squat) so full throttle doesn't loop the bike; capped by `grip × load`.
- Air: lean drives pitch rate toward `airSpinRate`; ground: lean = weight-shift torque.
- Nitro (`BikeControls.boost`, optional) = thrust along the bike heading **through the centre of mass** (no pitch torque), fading toward `topSpeed + NITRO.extraTopSpeed`. Physics never decides *whether* nitro fires — FlowMeter does.
- `landed` event carries `angleError` (bike angle − slope under the touching wheel(s)), used for landing grades.
- Crash = helmet/chest probes touch ground, or falling below `layout.minY - fallLimit`.

## Controls
Ghosts: intro screen picks the ghost (friend / YOUR BEST / OFF); finish screen CHALLENGE A FRIEND → name + link (native share on phones, else copy); title RACE A GHOST CODE takes a pasted link/code (any text containing `#g=…`). A friend's challenge may be ridden on a locked level (its stars count).
Body tricks: JUMP is a hop on the ground; a fresh press in the air held = body trick, lean at the press picks it (none NO-HANDER, back SUPERMAN, forward HEEL CLICKER). Air spin is halved while fully out (`STUNTS.bodyAirControl`). Touching down with the rider still out past `STUNTS.bailAmount` = crash reason `'bail'` (StuntTracker reports `bail`, Game/pilots call `bike.crash('bail')`). Swipe-up can't hold, so on touch tricks use the JUMP button.
Keyboard: W/↑ gas, S/↓ brake, A/← lean back (nose up), D/→ lean forward, Space jump (hold in the air = body trick), Shift/N nitro (hold), M mute, R restart, Esc/P pause, Enter start/continue.
Touch (user-requested layout — keep it): big bottom thumb zones; **left zone = lean back | lean forward**, **right zone = brake | gas** (finger x-position picks the action, slide to switch, multi-touch); **JUMP button on the LEFT** above the lean pads (user asked for this); swipe up fast on the right zone also jumps; **AUTO GAS** toggle top-centre (localStorage `srx.autoGas`); **NITRO button on the RIGHT** above the gas zone (mirrors JUMP; its ring shows Flow). Flow meter sits under AUTO GAS on touch. Touch UI shows only on coarse-pointer devices or after a real touch.

## Conventions
- Assets are procedural, plus GLB scenery in `public/models/` (Pine Valley: Quaternius MegaKit, CC0) and the GLB bike `public/models/bike/naked-bike.glb` (Sidra, **CC BY 4.0: keep the title-screen credit** `.credits` in `ui/Screens.ts`). A theme prop of kind `'model'` lists GLB files + a procedural `fallback` (used when files can't load, e.g. `build:single`); loaded per level by `environment/PropModels.ts`. Every model file must be listed with source + licence in `public/models/CREDITS.md`. Convert with `npx @gltf-transform/cli` (512 px WebP textures). Watch triangles: GLB trees are ~3k tris each.
- Ghosts record **poses, not inputs**: browsers' Math.sin/cos/atan2 differ (V8 vs JavaScriptCore), so input replays could drift across devices. Ghost codec changes must bump `GHOST.version`. The keyboard handler ignores keys typed into text fields (except Esc).
- Model loads (`loadModelBike`, `loadPropModels`) remember failures and time out: three's FileLoader can leave a failed URL "in flight" (file:// single-file build), so a repeat load would hang.
- Smoothness: measured cause of stutter was fill rate (big see-through dust sprites × a 2× full-screen canvas), not CPU. Keep particle sprites small (`FX.maxSpriteScreen` caps on-screen size), slow-motion eased (`FEEL.*Slowmo` easeIn/easeOut), and measure real-time frames with the Browser pane *shown* (hidden = throttled rAF; `debugStep` timings include harness noise).
- Dispose geometries/materials/textures you create (`disposeHierarchy` in `motorcycle/parts.ts`).
- Instanced meshes for repeated props; few shadow casters.
- Headless browser testing: Playwright + `/usr/bin/google-chrome` with swiftshader works but renders at ~1 fps — stop the loop (`__srx.stopLoop()`) and drive with `__srx.debugStep(frames, ms, held)` (`held` also takes `nitro`). `debugInfo()` includes flow/multiplier/score/tricks/fx.
- `.claude/launch.json` has a dev-server config and an attach-only config for a Vite server already running on :5173 (Vite refuses a second dev server for the same project).

## Known limitations
Ghost links need the game hosted (a localhost/file link only opens on that machine; the share screen says so). Ghost times aren't verified (no server): fine between friends. Sound is simple synthesis (no recorded samples). Single-body ragdoll. Star targets tuned on sim pilots, not humans (score targets: ~65% of the best trick pilot; pilots know their air time exactly, so humans will find body tricks riskier). Every clean jump (even plain AIR) counts toward the multiplier — tune `FLOW.landingsPerStep` if ×4 comes too easily. Bundle ~5 MB (Rapier WASM inlined by the compat build) → Phase 6 should split/lazy-load. 60 FPS not yet verified on real hardware.
