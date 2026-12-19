import * as THREE from 'three';
import { FEEL, FX, RENDER, STUNTS, TRACK } from '../config/gameConfig';
import { THEMES, type Theme } from '../config/themes';
import { GapFill } from '../environment/GapFill';
import { loadPropModels } from '../environment/PropModels';
import { LEVELS, levelById, type LevelDef, type LevelId } from '../gameplay/Levels';
import { Progress, targetsFor } from '../gameplay/Progress';
import { AudioManager } from '../audio/AudioManager';
import { Effects } from '../effects/Particles';
import { FlowMeter } from '../gameplay/FlowMeter';
import { StuntTracker, type TrickPart } from '../gameplay/StuntTracker';
import { FollowCamera } from '../camera/FollowCamera';
import { Props } from '../environment/Props';
import { createTerrainMesh, TerrainField, type TerrainMesh } from '../environment/Terrain';
import { TrackMeshes } from '../environment/Track';
import { surfaceAt, type TrackLayout } from '../environment/TrackLayout';
import { LevelManager } from '../gameplay/LevelManager';
import { InputManager } from '../input/InputManager';
import { Motorcycle } from '../motorcycle/Motorcycle';
import { loadModelBike, type BikeView } from '../motorcycle/ModelBike';
import { MotorcycleController } from '../motorcycle/MotorcycleController';
import { MotorcyclePhysics, type BikeEvents, type BikePose } from '../motorcycle/MotorcyclePhysics';
import { Rider } from '../motorcycle/Rider';
import { RiderRagdoll } from '../motorcycle/RiderRagdoll';
import { initRapier, PhysicsWorld } from '../physics/PhysicsWorld';
import { buildTrackColliders } from '../physics/TrackColliders';
import { GameHUD } from '../ui/GameHUD';
import { Screens } from '../ui/Screens';
import { TouchControls } from '../ui/TouchControls';
import { angleDiff, clamp } from '../utils/math';
import { GameLoop } from './GameLoop';
import { SceneManager } from './SceneManager';

type State = 'title' | 'playing' | 'paused' | 'crashed' | 'finished';

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

/**
 * Top-level orchestrator: wires physics, rendering, input, UI and level logic together.
 * Systems don't talk to each other directly; Game moves data between them each frame.
 */
export class Game {
  state: State = 'title';

  private scene!: SceneManager;
  private physics!: PhysicsWorld;
  private layout!: TrackLayout;
  private level!: LevelManager;
  private bike!: MotorcyclePhysics;
  private bikeView!: BikeView;
  private rider!: Rider;
  private ragdoll!: RiderRagdoll;
  private camera!: FollowCamera;
  private track?: TrackMeshes;
  private props?: Props;
  private terrain?: TerrainMesh;
  private gapFill?: GapFill;
  private levelDef!: LevelDef;
  private theme!: Theme;
  private input!: InputManager;
  private controller!: MotorcycleController;
  private hud!: GameHUD;
  private screens!: Screens;
  private touch!: TouchControls;
  private loop!: GameLoop;
  private stunts!: StuntTracker;
  private flow!: FlowMeter;
  private fx!: Effects;
  private fxScale = 1;
  private audio!: AudioManager;
  /** Slow motion: remaining real seconds and the time scale while it lasts. */
  private slowmoLeft = 0;
  private slowmoScale = 1;
  /** Tricks lost in the crash this step (for the crash message). */
  private lostTricks: TrickPart[] | null = null;
  readonly progress = new Progress();
  /** Level chosen on the level select (shown on the intro screen). */
  private selected: LevelId = 'canyon';

  private readonly renderPose: BikePose = { x: 0, y: 0, angle: 0 };
  private crashTimer = 0;
  private finishTimer = 0;
  private ragdollTime = 0;
  private readonly cleanup: Array<() => void> = [];

  constructor(private readonly container: HTMLElement) {}

  async init() {
    const ui = document.createElement('div');
    ui.className = 'ui';
    this.container.appendChild(ui);
    this.screens = new Screens(ui, {
      onStart: () => this.start(),
      onResume: () => this.setPaused(false),
      onRestart: () => this.restart(),
      onCheckpoint: () => this.respawnAtCheckpoint(),
      onPickLevel: (id) => this.pickLevel(id as LevelId),
      onRide: () => void this.loadLevel(this.selected),
      onBack: () => this.back(),
      onLevelSelect: () => this.showLevels(),
      onNext: () => this.nextLevel(),
    });
    this.screens.show('loading');
    await nextFrame();

    try {
      await initRapier();
    } catch (e) {
      this.screens.setError('Physics engine failed to load. Please reload the page.');
      throw e;
    }
    try {
      this.scene = new SceneManager(this.container);
    } catch (e) {
      this.screens.setError('WebGL is not available on this device or browser.');
      throw e;
    }
    await nextFrame();

    // Physics (the track's colliders are added per level in buildLevel)
    this.physics = new PhysicsWorld();
    this.bike = new MotorcyclePhysics(this.physics, { x: 0, y: 5 });
    this.ragdoll = new RiderRagdoll(this.physics);
    this.stunts = new StuntTracker();
    this.flow = new FlowMeter();

    // Bike + rider
    this.bikeView = (await loadModelBike()) ?? new Motorcycle();
    this.rider = new Rider();
    this.bikeView.riderMount.add(this.rider.root);
    if (this.bikeView.riderFit) this.rider.fit = this.bikeView.riderFit;
    this.scene.scene.add(this.bikeView.root);

    this.camera = new FollowCamera(this.container.clientWidth / this.container.clientHeight);

    // Input + UI
    this.input = new InputManager();
    this.controller = new MotorcycleController(this.input);
    this.hud = new GameHUD(ui);
    this.hud.pauseBtn.addEventListener('click', () => this.setPaused(this.state !== 'paused'));
    this.touch = new TouchControls(ui, this.input);
    if (TouchControls.isTouchDevice()) this.camera.frameLift = 1.1;

    // Effects + sound
    this.fxScale = TouchControls.isTouchDevice() ? FX.mobileScale : 1;
    this.fx = new Effects(Math.round(FX.maxDust * this.fxScale), Math.round(FX.maxGlow * this.fxScale));
    this.scene.scene.add(this.fx.group);
    this.fx.setViewportHeight(this.scene.renderer.domElement.height);
    this.audio = new AudioManager();
    this.hud.setMuted(this.audio.muted);
    this.hud.muteBtn.addEventListener('click', () => this.toggleMute());
    // Browsers only allow audio after a user gesture.
    const unlock = () => this.audio.unlock();
    window.addEventListener('pointerdown', unlock, true);
    window.addEventListener('keydown', unlock, true);
    this.cleanup.push(
      () => window.removeEventListener('pointerdown', unlock, true),
      () => window.removeEventListener('keydown', unlock, true),
    );

    const onResize = () => {
      const w = this.container.clientWidth;
      const h = this.container.clientHeight;
      this.scene.resize(w, h);
      this.camera.resize(w / h);
      this.fx.setViewportHeight(this.scene.renderer.domElement.height);
    };
    window.addEventListener('resize', onResize);
    this.cleanup.push(() => window.removeEventListener('resize', onResize));
    const onVisibility = () => {
      if (document.hidden && this.state === 'playing') this.setPaused(true);
    };
    document.addEventListener('visibilitychange', onVisibility);
    this.cleanup.push(() => document.removeEventListener('visibilitychange', onVisibility));

    await this.buildLevel(LEVELS[0]);

    // Pre-compile shaders so the first frame of riding doesn't hitch.
    this.syncVisuals(0, 1 / 60);
    this.scene.renderer.compile(this.scene.scene, this.camera.camera);

    this.loop = new GameLoop(
      () => this.fixedUpdate(),
      (alpha, dt, realDt) => this.frame(alpha, dt, realDt),
    );
    this.loop.start();
    this.screens.show('title');
  }

  // ---------------------------------------------------------------- levels

  /** Build everything level-specific: track colliders, landscape, lighting. Bike, rider, camera, UI stay. */
  private async buildLevel(def: LevelDef) {
    this.disposeLevel();
    this.levelDef = def;
    this.theme = THEMES[def.theme];
    this.layout = def.build();
    this.level = new LevelManager(this.layout, def.index);

    this.physics.clearGround();
    buildTrackColliders(this.physics, this.layout);
    this.ragdoll.despawn();
    this.bike.fallY = this.layout.minY - TRACK.fallLimit;

    this.scene.applyTheme(this.theme);
    const aniso = this.scene.maxAnisotropy;
    const field = new TerrainField(this.layout, this.theme);
    this.terrain = createTerrainMesh(field, this.layout, this.theme, aniso);
    this.scene.scene.add(this.terrain.mesh);
    await nextFrame();
    this.track = new TrackMeshes(this.layout, this.theme, aniso);
    const models = await loadPropModels(this.theme).catch(() => undefined);
    this.props = new Props(this.layout, field, this.theme, TouchControls.isTouchDevice() ? RENDER.mobilePropScale : 1, models);
    this.gapFill = new GapFill(this.layout, field, this.theme);
    this.scene.scene.add(this.track.group, this.props.group, this.gapFill.group);
    this.camera.groundAt = (x, z) => field.height(x, z);
    this.hud.setLevel(def.name, def.index);
    const t = targetsFor(def.id);
    this.hud.setTargets(t.targetTime, t.targetScore);
    this.fx.clear();
    this.resetBikeAt(this.layout.startX - 6);
  }

  private disposeLevel() {
    if (this.terrain) {
      this.scene.scene.remove(this.terrain.mesh);
      this.terrain.dispose();
    }
    for (const part of [this.track, this.props, this.gapFill]) {
      if (!part) continue;
      this.scene.scene.remove(part.group);
      part.dispose();
    }
    this.terrain = this.track = this.props = this.gapFill = undefined;
  }

  /** Switch to a level (if it isn't loaded) and start riding it. */
  async loadLevel(id: LevelId) {
    const def = levelById(id);
    if (!def) return;
    if (def.id !== this.levelDef.id) {
      this.state = 'title';
      this.hud.show(false);
      this.touch.show(false);
      this.screens.setLoading(def.name);
      this.screens.show('loading');
      await nextFrame();
      await this.buildLevel(def);
      this.syncVisuals(0, 1 / 60);
      this.scene.renderer.compile(this.scene.scene, this.camera.camera);
    }
    this.restart();
  }

  get currentLevel(): LevelId {
    return this.levelDef.id;
  }

  // ---------------------------------------------------------------- state changes

  private spawnPoint(x: number) {
    const y = (surfaceAt(this.layout, x) ?? 0) + MotorcyclePhysics.standingHeight() + 0.05;
    return { x, y };
  }

  private start() {
    if (this.state !== 'title') return;
    this.showLevels();
  }

  /** Level select. Freezes the ride behind it (state 'title'). */
  showLevels() {
    this.state = 'title';
    this.audio.setPaused(true);
    this.hud.show(false);
    this.touch.show(false);
    const p = this.progress;
    this.screens.setLevels(
      LEVELS.map((l) => {
        const r = p.record(l.id);
        return {
          id: l.id,
          index: l.index,
          name: l.name,
          blurb: l.blurb,
          color: THEMES[l.theme].cardColor,
          stars: r.stars,
          bestTime: r.bestTime,
          bestScore: r.bestScore,
          unlocked: p.isUnlocked(l.id),
          needed: p.starsNeeded(l.id),
        };
      }),
      p.totalStars,
      LEVELS.length * 3,
    );
    this.screens.show('levels');
  }

  /** Intro card for a level: name, what it teaches, its three star goals. */
  pickLevel(id: LevelId) {
    const def = levelById(id);
    if (!def || !this.progress.isUnlocked(id)) return;
    this.selected = id;
    const t = targetsFor(id);
    this.screens.setIntro({ index: def.index, name: def.name, blurb: def.blurb, targetTime: t.targetTime, targetScore: t.targetScore, stars: this.progress.record(id).stars });
    this.state = 'title';
    this.hud.show(false);
    this.touch.show(false);
    this.screens.show('intro');
  }

  private nextLevel() {
    const next = this.progress.next(this.levelDef.id);
    if (next && this.progress.isUnlocked(next)) this.pickLevel(next);
  }

  private back() {
    if (this.screens.current === 'intro') this.showLevels();
    else if (this.screens.current === 'levels') this.screens.show('title');
  }

  /** Level select opens on the first unlocked level still missing a star (else the last one). */
  private suggestedLevel(): LevelId {
    const open = LEVELS.filter((l) => this.progress.isUnlocked(l.id));
    return (open.find((l) => this.progress.starCount(l.id) < 3) ?? open[open.length - 1]).id;
  }

  restart() {
    this.level.reset();
    this.stunts.reset();
    this.flow.reset();
    this.fx.clear();
    this.hud.clearTricks();
    this.audio.setPaused(false);
    this.resetBikeAt(this.layout.startX - 6);
    this.state = 'playing';
    this.screens.show(null);
    this.hud.show(true);
    this.touch.show(true);
    this.input.flush();
  }

  private respawnAtCheckpoint() {
    if (this.state !== 'crashed') return;
    const cp = this.level.lastCheckpoint;
    if (cp === null) return this.restart();
    this.resetBikeAt(cp + 1);
    this.audio.setPaused(false);
    this.state = 'playing';
    this.screens.show(null);
    this.hud.show(true);
    this.touch.show(true);
    this.input.flush();
  }

  private resetBikeAt(x: number) {
    this.bike.reset(this.spawnPoint(x));
    this.bike.body.setAngularDamping(0);
    this.ragdoll.despawn();
    if (this.rider.isRagdoll) {
      this.rider.setRagdoll(false);
      this.bikeView.riderMount.add(this.rider.root);
      this.rider.root.position.set(0, 0, 0);
      this.rider.root.quaternion.identity();
    }
    this.controller.reset();
    this.crashTimer = this.finishTimer = 0;
    this.stunts.clearCurrent(this.bike.pose.angle);
    this.flow.boosting = false;
    this.lostTricks = null;
    this.slowmoLeft = 0;
    if (this.loop) this.loop.timeScale = 1;
    this.camera.snap();
  }

  setPaused(paused: boolean) {
    if (paused && this.state === 'playing') {
      this.state = 'paused';
      this.audio.setPaused(true);
      this.screens.show('pause');
      this.touch.show(false);
    } else if (!paused && this.state === 'paused') {
      this.state = 'playing';
      this.audio.setPaused(false);
      this.screens.show(null);
      this.touch.show(true);
      this.input.flush();
    }
  }

  private toggleMute() {
    this.audio.unlock();
    this.audio.setMuted(!this.audio.muted);
    this.hud.setMuted(this.audio.muted);
  }

  private startSlowmo(s: { scale: number; seconds: number }) {
    this.slowmoScale = s.scale;
    this.slowmoLeft = Math.max(this.slowmoLeft, s.seconds);
    this.loop.timeScale = s.scale;
  }

  // ---------------------------------------------------------------- simulation

  private fixedUpdate() {
    if (this.state === 'title' || this.state === 'paused') return;
    const playing = this.state === 'playing';
    const controls = playing ? this.controller.forStep() : { throttle: 0, brake: this.state === 'finished' ? 0.6 : 0, pitch: 0, jump: false, boost: 0 };
    // Flow is stepped at the physics rate so nitro use stays deterministic.
    controls.boost = playing ? this.flow.step(this.physicsDt, this.controller.nitroHeld) : 0;
    if (!playing) this.flow.boosting = false;
    const pre = this.bike.step(controls);
    this.physics.step();
    const post = this.bike.postStep();
    const ev = { ...pre, ...post };
    if (playing) this.updateStunts(ev);
    this.handleEvents(ev);

    if (this.state === 'playing') {
      this.level.time += this.physicsDt;
      if (this.bike.airborne) this.level.totalAir += this.physicsDt;
      const hit = this.level.track(this.bike.pose.x);
      if (hit === 'checkpoint') this.hud.flash('CHECKPOINT');
      else if (hit === 'finish') this.onFinish();
    }
  }

  private get physicsDt() {
    return this.physics.world.timestep;
  }

  /** Trick detection → Flow / score / HUD / sound. Runs once per physics step while playing. */
  private updateStunts(ev: BikeEvents) {
    const res = this.stunts.step(this.bike, ev, this.physicsDt);
    for (const tr of res.banked) {
      const s = this.flow.addTrick(tr);
      const title = tr.parts.map((p) => p.name).join(' + ');
      const bits = [tr.grade ? tr.grade.toUpperCase() : '', `+${s.points.toLocaleString('en-US')}`];
      if (s.multiplier > 1) bits.push(`×${s.multiplier}`);
      if (tr.grade === 'sketchy') bits.push('· FLOW LOST');
      if (s.multiplierUp) bits.push(`· MULTIPLIER ×${this.flow.multiplier}!`);
      this.hud.trick(title, bits.filter(Boolean).join('  '), tr.grade ?? 'ground');
      this.audio.trick(tr.grade, s.multiplierUp);
    }
    if (res.sketchy) {
      this.flow.sketchy();
      this.hud.trick('SKETCHY LANDING', 'FLOW LOST · MULTIPLIER RESET', 'sketchy');
      this.audio.trick('sketchy', false);
    }
    this.lostTricks = res.lost;
  }

  private handleEvents(ev: BikeEvents) {
    if (ev.landed && this.state === 'playing') {
      const { impact, airTime, angleError } = ev.landed;
      this.camera.shake(Math.min(0.6, impact * 0.045));
      this.audio.land(impact);
      this.landingDust(impact);
      // Perfect touchdown after a real jump: a beat of slow motion and a FOV kick.
      if (airTime >= STUNTS.minAirTime && Math.abs(angleError) <= STUNTS.perfectLandingAngle) {
        this.startSlowmo(FEEL.perfectSlowmo);
        this.camera.kick(FEEL.landingKick);
      }
    }
    if (ev.crashed && this.state === 'playing') this.onCrash(ev.crashed);
  }

  private onCrash(reason: 'head' | 'fell') {
    this.state = 'crashed';
    this.level.crashes++;
    const hadFlow = this.flow.flow > 1;
    this.flow.crash();
    this.startSlowmo(FEEL.crashSlowmo);
    this.audio.crash();
    this.crashFx();
    const lost = this.lostTricks;
    if (lost?.length) {
      this.hud.trick(`${lost.map((p) => p.name).join(' + ')}`, 'LOST IN THE CRASH', 'lost');
      this.audio.lost();
    }
    this.crashTimer = reason === 'fell' ? 0.9 : 1.6;
    this.camera.shake(0.85);
    this.touch.show(false);
    // Throw the rider.
    const p = this.bike.pose;
    const chest = this.bike.localToWorld({ x: -0.12, y: 0.95 }, p);
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), p.angle);
    const v = this.bike.velocity;
    this.ragdoll.spawn({ x: chest.x, y: chest.y, z: 0 }, { x: q.x, y: q.y, z: q.z, w: q.w }, v, this.bike.angularVelocity);
    this.rider.setRagdoll(true);
    this.scene.scene.add(this.rider.root);
    this.ragdollTime = 0;
    const a = angleDiff(p.angle, 0);
    let msg: string;
    if (reason === 'fell') msg = `You fell into the ${this.theme.fall}.`;
    else if (lost?.length) msg = `So close: ${lost.map((t) => t.name.toLowerCase()).join(' + ')} lost. Level out to match the landing slope.`;
    else if (a > 1.2) msg = 'Looped out. Ease off the lean back sooner.';
    else if (a < -0.7) msg = 'Nose-dived. Lean back to level the bike before you land.';
    else msg = 'Head-first into the dirt. Match the landing slope!';
    if (hadFlow) msg += ' Your Flow was wiped.';
    this.screens.setCrash(msg, this.level.lastCheckpoint !== null);
  }

  private onFinish() {
    this.state = 'finished';
    this.finishTimer = 1.5;
    this.touch.show(false);
    this.hud.flash('FINISH!', 1.5);
    const id = this.levelDef.id;
    const out = this.progress.finish(id, this.level.time, this.flow.score);
    const t = targetsFor(id);
    const nextId = this.progress.next(id);
    const nextDef = nextId ? levelById(nextId)! : null;
    this.screens.setFinish({
      time: this.level.time,
      bestTime: out.record.bestTime ?? this.level.time,
      newBestTime: out.newBestTime,
      score: this.flow.score,
      bestScore: out.record.bestScore ?? this.flow.score,
      newBestScore: out.newBestScore,
      tricks: this.stunts.tricksLanded,
      perfect: this.stunts.perfectLandings,
      crashes: this.level.crashes,
      levelName: this.levelDef.name,
      stars: out.stars,
      newStars: out.newStars,
      targetTime: t.targetTime,
      targetScore: t.targetScore,
      next: nextDef ? { name: nextDef.name, unlocked: this.progress.isUnlocked(nextDef.id), needed: this.progress.starsNeeded(nextDef.id), have: this.progress.totalStars } : null,
      unlocked: out.unlocked.map((u) => levelById(u)!.name),
    });
  }

  // ---------------------------------------------------------------- per-frame

  private frame(alpha: number, dt: number, realDt = dt) {
    if (this.slowmoLeft > 0) {
      this.slowmoLeft -= realDt;
      this.loop.timeScale = this.slowmoLeft > 0 && this.state !== 'paused' ? this.slowmoScale : 1;
    }
    this.handleMenuInput();
    if (this.state === 'playing') this.controller.update(dt);

    if (this.crashTimer > 0) {
      this.crashTimer -= dt;
      if (this.crashTimer <= 0 && this.state === 'crashed') this.showOverlay('crash');
    }
    if (this.finishTimer > 0) {
      this.finishTimer -= dt;
      if (this.finishTimer <= 0 && this.state === 'finished') this.showOverlay('finish');
    }

    this.syncVisuals(alpha, dt);
    this.scene.render(this.camera.camera);
  }

  /** Crash / finish panels carry their own numbers: hide the HUD so it can't cover them (small screens). */
  private showOverlay(id: 'crash' | 'finish') {
    this.hud.clearTricks();
    this.hud.show(false);
    this.screens.show(id);
  }

  private handleMenuInput() {
    const i = this.input;
    if (i.consume('pause')) {
      if (this.state === 'playing') this.setPaused(true);
      else if (this.state === 'paused') this.setPaused(false);
      else if (this.state === 'title') this.back();
    }
    if (i.consume('restart') && this.state !== 'title') this.restart();
    if (i.consume('mute')) this.toggleMute();
    if (i.consume('confirm')) {
      const cur = this.screens.current;
      if (this.state === 'title') {
        if (cur === 'title') this.start();
        else if (cur === 'levels') this.pickLevel(this.suggestedLevel());
        else if (cur === 'intro') void this.loadLevel(this.selected);
      } else if (this.state === 'crashed' && cur === 'crash') this.respawnAtCheckpoint();
      else if (this.state === 'finished' && cur === 'finish') {
        const next = this.progress.next(this.levelDef.id);
        if (next && this.progress.isUnlocked(next)) this.pickLevel(next);
        else this.restart();
      }
      else if (this.state === 'paused') this.setPaused(false);
    }
  }

  private syncVisuals(alpha: number, dt: number) {
    const b = this.bike;
    const paused = this.state === 'paused' || this.state === 'title';
    const a = paused ? 1 : alpha;
    const rp = this.renderPose;
    rp.x = b.prevPose.x + (b.pose.x - b.prevPose.x) * a;
    rp.y = b.prevPose.y + (b.pose.y - b.prevPose.y) * a;
    rp.angle = b.prevPose.angle + angleDiff(b.pose.angle, b.prevPose.angle) * a;

    const vdt = paused ? 0 : dt;
    this.bikeView.update(b, rp, vdt || 1 / 60);

    if (this.rider.isRagdoll && this.ragdoll.body) {
      this.ragdollTime += vdt;
      const t = this.ragdoll.body.translation();
      const r = this.ragdoll.body.rotation();
      this.rider.root.position.set(t.x, t.y, t.z);
      this.rider.root.quaternion.set(r.x, r.y, r.z, r.w);
      this.rider.updateRagdoll(this.ragdollTime);
    } else {
      const comp = (b.rear.compression + b.front.compression) * 0.5;
      this.rider.updateRiding(this.controller.controls.pitch, comp, b.airborne, vdt || 1 / 60);
    }

    // Camera follows the rider when thrown off (it's more dramatic), otherwise the bike.
    let tx = rp.x;
    let ty = rp.y;
    if (this.rider.isRagdoll && this.ragdoll.body && this.state === 'crashed') {
      const t = this.ragdoll.body.translation();
      // Frame both bike and rider, unless the rider has dropped into a ravine.
      if (t.y > ty - 4 && Math.abs(t.x - tx) < 25) {
        tx = (tx + t.x) / 2;
        ty = (ty + t.y) / 2;
      }
    }
    const v = b.velocity;
    const flipping = this.state === 'playing' && !b.crashed;
    this.camera.update({ x: tx, y: ty, angle: rp.angle, vx: v.x, vy: v.y, airborne: b.airborne, spin: flipping ? b.angularVelocity : 0, nitro: this.flow.boosting }, vdt);
    this.scene.followShadow(rp.x, rp.y);
    this.props?.update(vdt);
    this.gapFill?.update(vdt);

    if (vdt > 0) {
      this.emitFx(vdt, rp);
      if (this.theme.embers) this.emitEmbers(vdt, rp);
    }
    this.fx.update(vdt);
    const ctl = this.controller.controls;
    this.audio.update(
      {
        throttle: this.state === 'playing' ? ctl.throttle : 0,
        speed: b.speed,
        wheelSpin: b.rear.spinRate,
        airborne: b.airborne,
        nitro: this.flow.boosting,
        running: this.state === 'playing' || this.state === 'finished',
      },
      vdt || 1 / 60,
    );

    if (this.state !== 'title') {
      const speedKmh = b.speed * 3.6;
      this.hud.update(speedKmh, this.level.remaining(b.pose.x), this.level.progress(b.pose.x), this.level.time, vdt);
      const f = this.flow;
      this.hud.updateFlow(f.fraction, f.multiplier, f.score, f.ready, f.boosting, this.state === 'playing' ? this.stunts.live : '');
      this.hud.updateTargets(this.level.time, f.score);
      if (this.touch.isVisible) this.touch.setNitro(f.fraction, f.ready, f.boosting);
    }
  }

  // ---------------------------------------------------------------- effects

  /** Continuous effects: rear-wheel dust and the nitro flame. */
  private emitFx(dt: number, rp: BikePose) {
    const b = this.bike;
    const e = this.fx.e;
    const sp = Math.abs(b.speed);
    if (b.rear.grounded && !b.crashed && sp > 1) {
      const th = this.state === 'playing' ? this.controller.controls.throttle : 0;
      const n = this.fx.dustCount(FX.dustPerSecond * this.fxScale * clamp(sp / 18, 0, 1.2) * (0.3 + 0.7 * th), dt);
      if (n > 0) {
        Object.assign(e, { x: b.rear.contact.x - 0.15, y: b.rear.contact.y + 0.12, z: (Math.random() - 0.5) * 0.4, vx: b.velocity.x * 0.2 - 1.2, vy: 1 + th, vz: 0.4, spread: 1.1 });
        const [r, g, bl] = this.theme.dust;
        Object.assign(e, { life: 0.7, lifeJitter: 0.7, size0: 0.3, size1: 1.4, r, g, b: bl, alpha: 0.3, gravity: -0.5, drag: 1.4 });
        this.fx.dust.emit(e, n);
      }
    }
    if (this.flow.boosting && !b.crashed) {
      const n = this.fx.glowCount(FX.nitroPerSecond * this.fxScale, dt);
      if (n > 0) {
        const ex = b.localToWorld({ x: -0.98, y: 0.48 }, rp);
        const hx = Math.cos(rp.angle);
        const hy = Math.sin(rp.angle);
        const v = b.velocity;
        Object.assign(e, { x: ex.x, y: ex.y, z: 0.17, vx: v.x * 0.7 - hx * 7, vy: v.y * 0.7 - hy * 7, vz: 0, spread: 0.7 });
        Object.assign(e, { life: 0.16, lifeJitter: 0.12, size0: 0.5, size1: 0.12, r: 0.12, g: 0.62, b: 1, alpha: 0.95, gravity: 0, drag: 3 });
        this.fx.glow.emit(e, Math.ceil(n * 0.6));
        Object.assign(e, { r: 1, g: 0.55, b: 0.1, size0: 0.32, life: 0.1, lifeJitter: 0.06 });
        this.fx.glow.emit(e, Math.max(1, Math.floor(n * 0.4)));
      }
    }
  }

  /** Volcano: embers drifting up around the bike. */
  private emitEmbers(dt: number, rp: BikePose) {
    const n = this.fx.glowCount(FX.embersPerSecond * this.fxScale, dt);
    const e = this.fx.e;
    for (let i = 0; i < n; i++) {
      const x = rp.x + (Math.random() * 40 - 8);
      const z = Math.random() * 16 - 10;
      const y = (this.camera.groundAt?.(x, z) ?? rp.y) + Math.random() * 1.5;
      Object.assign(e, { x, y, z, vx: 0.4, vy: 1.4, vz: 0, spread: 0.5, life: 1.6, lifeJitter: 1.4, size0: 0.09, size1: 0.03, r: 1, g: 0.45, b: 0.08, alpha: 1, gravity: 0.2, drag: 0.3 });
      this.fx.glow.emit(e, 1);
    }
  }

  private landingDust(impact: number) {
    const b = this.bike;
    const e = this.fx.e;
    const n = Math.round(FX.landingDust * this.fxScale * clamp(impact / 10, 0.3, 1.5));
    for (const w of b.wheels) {
      if (!w.grounded) continue;
      Object.assign(e, { x: w.contact.x, y: w.contact.y + 0.1, z: 0, vx: b.velocity.x * 0.25, vy: 1.6, vz: 0, spread: 2.4 });
      const [r, g, bl] = this.theme.dust;
      Object.assign(e, { life: 0.6, lifeJitter: 0.8, size0: 0.35, size1: 1.8, r, g, b: bl, alpha: 0.42, gravity: -0.8, drag: 2.2 });
      this.fx.dust.emit(e, n);
    }
  }

  private crashFx() {
    const b = this.bike;
    const e = this.fx.e;
    const p = b.pose;
    const v = b.velocity;
    Object.assign(e, { x: p.x, y: p.y + 0.3, z: 0.1, vx: v.x * 0.3, vy: 3, vz: 0, spread: 5 });
    Object.assign(e, { life: 0.35, lifeJitter: 0.5, size0: 0.14, size1: 0.05, r: 1, g: 0.6, b: 0.12, alpha: 1, gravity: -13, drag: 0.6 });
    this.fx.glow.emit(e, Math.round(FX.crashSparks * this.fxScale));
    const [r, g, bl] = this.theme.dust;
    Object.assign(e, { vy: 1.4, spread: 3, life: 0.8, lifeJitter: 1, size0: 0.5, size1: 2.4, r, g, b: bl, alpha: 0.45, gravity: -0.6, drag: 1.8 });
    this.fx.dust.emit(e, Math.round(FX.crashDust * this.fxScale));
  }

  /** For automated tests: advance the game deterministically without rAF. */
  debugStep(frames: number, frameMs = 1000 / 60, held: Partial<Record<'accelerate' | 'brake' | 'leanBack' | 'leanForward' | 'nitro', boolean>> = {}) {
    const ctl = this.controller.controls;
    for (let f = 0; f < frames; f++) {
      if (this.state === 'playing') {
        this.controller.nitroHeld = !!held.nitro;
        ctl.throttle = held.accelerate ? 1 : 0;
        ctl.brake = held.brake ? 1 : 0;
        ctl.pitch = (held.leanBack ? 1 : 0) - (held.leanForward ? 1 : 0);
      }
      const steps = Math.round(frameMs / 1000 / this.physicsDt);
      for (let s = 0; s < steps; s++) this.fixedUpdate();
      this.syncVisuals(1, frameMs / 1000);
    }
    this.scene.render(this.camera.camera);
  }

  debugInfo() {
    return { flow: this.flow.flow, multiplier: this.flow.multiplier, score: this.flow.score, boosting: this.flow.boosting, tricks: this.stunts.tricksLanded, fx: this.fx.dust.live + this.fx.glow.live, state: this.state, x: this.bike.pose.x, y: this.bike.pose.y, angle: this.bike.pose.angle, speed: this.bike.speed, airborne: this.bike.airborne, crashed: this.bike.crashed, info: this.scene.renderer.info.render };
  }

  stopLoop() {
    this.loop.stop();
  }

  dispose() {
    this.loop.stop();
    this.cleanup.forEach((f) => f());
    this.input.dispose();
    this.audio.dispose();
    this.fx.dispose();
    this.bikeView.dispose();
    this.rider.dispose();
    this.disposeLevel();
    this.physics.dispose();
    this.scene.dispose();
  }
}
