# STUNT RIDER X

A browser-based 3D motorcycle stunt game built with **Three.js**, **Rapier**, **TypeScript** and **Vite**.

> **Status: Phase 4 – Beat my ghost.** Race your best run's ghost, or send a friend a link to race yours.
> **Phase 3 – Levels & progression.** Five levels across five landscapes (desert canyon, pine
> forest, snowy ridge, lava quarry, sea cliffs), each with 3 stars to earn and star gates to unlock the next.
> Real suspension physics, ramps, gaps, jumps, air control, crashes and checkpoints, plus
> **"Every trick is fuel"**: flips, wheelies and clean landings fill a **Flow** meter that powers **nitro**
> and a score multiplier. Landing grades, particles, camera stunt moves, slow motion and synthesised sound.

## How scoring works

- **Tricks:** backflip, front flip (multi-flips stack), AIR, BIG AIR, WHEELIE, STOPPIE.
- **Body tricks:** in the air, hold **JUMP** (Space). Your lean when you press picks it: none = NO-HANDER,
  back = SUPERMAN, forward = HEEL CLICKER. The longer you hold, the more it scores, but let go in time: land
  before the rider is back on the bike and you bail. Combine with a flip for a "SUPERMAN BACKFLIP".
- **Combos:** link real tricks (flips, body tricks, wheelies, stoppies) within 1.5 s of each other (the timer waits
  while you're in the air or holding a wheelie). When the chain ends you get +25% of its points per extra link.
  A sketchy landing or a crash ends it with no bonus.
- **Landing grade** (bike angle vs the slope you land on): PERFECT ×1.5, GOOD ×1, SKETCHY ×0.5.
  Air tricks only count once you've ridden away from the landing; crash and they're lost.
- **Flow** fills from tricks. Hold **nitro** to burn it for speed. Every 2 clean landings in a row raise the
  **multiplier** (up to ×4). A sketchy landing drains Flow and resets the multiplier; a crash wipes both.
- Best time stays the main record; your best score is saved alongside it.

## Levels and stars

| # | Level | Landscape | Teaches | Unlock |
|---|---|---|---|---|
| 1 | Canyon Run | desert canyon | the basics | open |
| 2 | Pine Valley | pine forest, creek | wheelies, rollers | 2 ★ |
| 3 | Frostbite Ridge | snow, crevasses | step-downs, downhill landings | 4 ★ |
| 4 | Lava Quarry | volcanic, lava | big air, flips | 6 ★ |
| 5 | Coastal Cliffs | sea cliffs | everything, longest gap | 8 ★ |

Each level has three stars: **finish**, **beat the target time**, and **reach the target score**. Stars are
kept once earned. The finish and time stars never need flips, so two stars per level unlock everything;
the score star is where flips and nitro come in. Targets and gates are in `PROGRESSION` in
`src/config/gameConfig.ts`. Progress is saved in the browser (`srx.progress.v1`).

## Ghosts: beat my ghost

- Your **fastest run on each level becomes a ghost**: a see-through rider you race next time. Splits at each
  checkpoint and the finish show if you're ahead (green) or behind (red). Pick or switch off the ghost on the
  level intro.
- **Challenge a friend:** after a run, CHALLENGE A FRIEND gives you a link (share sheet on phones, copy on desktop).
  The whole ghost (~3 KB) is inside the link after `#g=`, so no server is involved. Opening it goes straight to that
  level with your ghost. Friends can also paste the link into **RACE A GHOST CODE** on the title screen.
- Links only open for friends when the game is hosted online. A `localhost` or local-file link opens only on your
  own machine.

## Run it

```bash
npm install
npm run dev            # http://localhost:5173
```

| Script | What it does |
|---|---|
| `npm run dev` | Vite dev server with hot reload |
| `npm run build` | Type-check + production build into `dist/` |
| `npm run build:single` | One self-contained `index.html` in `dist-single/` (easy to share) |
| `npm run preview` | Serve the production build |
| `npm run typecheck` | TypeScript only |
| `npm run test:sim` | Headless physics tests (Node, no browser) |

Requires Node 18+ and a WebGL2-capable browser.

## Controls

| Key | Action |
|---|---|
| W / ↑ | Accelerate |
| S / ↓ | Brake |
| A / ← | Lean back (nose up; wheelies, backflips) |
| D / → | Lean forward (nose down; front flips, landing a nose-high jump) |
| Space | Jump (bunny hop) |
| Shift / N | Nitro (hold; spends Flow) |
| M | Mute / unmute |
| R | Restart level |
| Esc / P | Pause |
| Enter | Start / continue from checkpoint |

On touch devices, two large thumb zones appear:

- **Left thumb:** lean back | lean forward. Where your thumb is in the zone picks the action, and you can slide between the two without lifting.
- **Right thumb:** brake | gas, also slideable.
- **Jump:** tap JUMP (left side, above the lean pads), or swipe up quickly on the right zone.
- **AUTO GAS** (top centre): keeps the throttle open so your right thumb only brakes. The setting is remembered.
- **NITRO** (right side, above the gas zone): hold to boost. Its ring shows how much Flow you have.

Phones also get a lighter render setting (1.5× pixel ratio, 1024 px shadows), and the camera frames the bike above the pads.
Key bindings live in one table (`DEFAULT_BINDINGS` in `src/input/InputManager.ts`), ready for remapping.

## How the motorcycle physics works

The track is a 2D profile along +X, extruded across Z (a "2.5D" stunt track, like Trials). The bike's
rigid body is constrained to that plane: it moves in X/Y and rotates only around Z (pitch).

- **Chassis:** one dynamic Rapier rigid body carrying the mass and pitch inertia of bike and rider.
- **Suspension:** each wheel is a **shape-cast suspension**. Every physics step (120 Hz) a sphere the size of the
  tyre is swept from the suspension mount along the suspension axis (vertical at the rear, raked fork at the
  front). The hit distance gives spring compression. A progressive spring + damper gives the load, which is
  applied **along the ground normal at the contact patch**. Because forces act at real points, weight transfer,
  pitching on landings, wheelies and nose-dives all come out of the physics.
- **Tyres:** drive (rear) and braking (both wheels) act along the ground tangent, capped by
  `grip × normal load`. So there's no traction in the air, and the bike can spin out when the wheel is unloaded.
- **Bump stops:** small ball colliders sit where the wheels are at full compression, so very hard landings and
  vertical faces are still caught by Rapier's solver.
- **Rider input:** on the ground, leaning applies weight-shift torque. In the air, it drives the pitch rate
  towards a target spin speed, which gives responsive, readable flips. Space adds a bunny-hop impulse.
- **Crashes:** probes at the helmet and chest end the run when they touch the ground, and falling into a canyon
  gap also counts. The rider then becomes a free tumbling rigid body.
- **Determinism:** fixed 120 Hz physics step with render interpolation, independent of display refresh rate.

All tuning values (mass, springs, engine, grip, air spin, camera, shadows…) are in `src/config/gameConfig.ts`.

## Architecture

```
src/
  config/gameConfig.ts        all tuning parameters
  core/Game.ts                orchestrator: state machine, wiring between systems
  core/GameLoop.ts            fixed-timestep loop + interpolation
  core/SceneManager.ts        renderer, sky, image-based lighting, sun & shadows
  physics/PhysicsWorld.ts     Rapier world, collision groups, ground queries
  physics/TrackColliders.ts   convex-prism colliders generated from the track profile
  motorcycle/MotorcyclePhysics.ts   suspension / tyre / air-control simulation (no rendering)
  motorcycle/MotorcycleController.ts input → smoothed bike controls
  motorcycle/Motorcycle.ts    procedural dirt-bike model (wheels, fork, swingarm, shock animate)
  motorcycle/Rider.ts         procedural rider with 2-bone IK and lean poses
  motorcycle/RiderRagdoll.ts  thrown-rider rigid body
  motorcycle/parts.ts         modelling helpers (tubes, rounded boxes, IK)
  config/themes.ts            landscapes as data: sky, light, fog, terrain shape, colours, props, gap fill
  environment/TrackLayout.ts  pure-data level description + builder (Canyon Run)
  environment/tracks.ts       levels 2–5
  environment/Track.ts        road / ramp / cliff meshes
  environment/Terrain.ts      height field per landscape + terrain mesh (ground/rock shader blend)
  environment/GapFill.ts      water / lava / sea under the gaps
  environment/Props.ts        instanced scenery per landscape, tyre stacks, gates, flags
  environment/textures.ts     procedural canvas textures + normal maps
  camera/FollowCamera.ts      chase camera (speed pull-back, FOV, air lift, shake)
  gameplay/Levels.ts          level list (order, names, landscapes, tracks)
  gameplay/Progress.ts        stars, bests, unlocks, saved progress
  gameplay/LevelManager.ts    timer, checkpoints, finish
  input/InputManager.ts       keyboard + pointer input, rebindable
  ui/                         HUD, screens (title/level select/intro/pause/crash/finish), touch pads
  styles/main.css
tests/physicsSim.ts           headless test suite (physics, stunts, every level, progress)
tests/pilots.ts               automatic riders used by the tests (plain and flipping)
tests/levelReport.ts          prints each level's pilot times/scores (to set star targets)
```

Physics and level data have no dependency on Three.js scene objects. `tests/physicsSim.ts` runs the real
simulation in Node to prove it.

## Assets

Phase 1 uses **no external asset files**. The bike, rider and props are built procedurally, and textures
(sand, dirt road, wood, sandstone, banners) are generated on a canvas at load time. That keeps the download small
and avoids unverified third-party URLs. Models and textures are isolated in their own modules, so they can be
swapped for GLB/GLTF assets in Phase 3.

## Known limitations

- Single 2.5D riding line, so there's no left/right steering (the control scheme has none). "Balance" means pitch control.
- Sound is simple synthesis (no recorded samples).
- Landscapes only change the look; grip and physics are the same everywhere. The score multiplier is generous (any clean jump counts); tuning lives in `src/config/gameConfig.ts`.
- The thrown rider is a single tumbling body, not a jointed ragdoll.
- Bundle is ~5 MB (1.8 MB gzipped), mostly Rapier's inlined WASM. Phase 6 will split it and lazy-load.
