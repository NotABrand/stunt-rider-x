import * as THREE from 'three';
import { FEEL, FX, GHOST, PHYSICS, RENDER, STUNTS, TRACK } from '../config/gameConfig';
import { THEMES, type Theme } from '../config/themes';
import { GapFill } from '../environment/GapFill';
import { loadPropModels } from '../environment/PropModels';
import { LEVELS, levelById, type LevelDef, type LevelId } from '../gameplay/Levels';
import { Progress, targetsFor } from '../gameplay/Progress';
import { decodeGhost, encodeGhost, GhostError, GhostRecorder, GhostStore, GhostTrack, ghostLink, newFrame, type Ghost, type GhostSource } from '../gameplay/Ghost';
import { GhostView } from '../motorcycle/GhostView';
import { AudioManager } from '../audio/AudioManager';
import { Effects } from '../effects/Particles';
import { Combo, type ComboResult } from '../gameplay/Combo';
import { AdaptiveResolution } from './AdaptiveResolution';
import { FlowMeter } from '../gameplay/FlowMeter';
import { BODY_KINDS, StuntTracker, type TrickPart } from '../gameplay/StuntTracker';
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
import { MotorcyclePhysics, type BikeEvents, type BikePose, type CrashReason } from '../motorcycle/MotorcyclePhysics';
import { Rider } from '../motorcycle/Rider';
import { RiderRagdoll } from '../motorcycle/RiderRagdoll';
import { initRapier, PhysicsWorld } from '../physics/PhysicsWorld';
import { buildTrackColliders } from '../physics/TrackColliders';
import { GameHUD } from '../ui/GameHUD';
import { Screens, type GhostChoice, type GhostOption } from '../ui/Screens';
import { formatTime } from '../ui/GameHUD';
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
  private readonly combo = new Combo();
  private readonly resolution = new AdaptiveResolution();
  private fx!: Effects;
  private fxScale = 1;
  private audio!: AudioManager;
  /** Slow motion: remaining real seconds and the time scale while it lasts. */
  private slowmoLeft = 0;
  private slowmoScale = 1;
  private slowmoTotal = 0;
  private slowmoEase: { easeIn: number; easeOut: number } = { easeIn: 0, easeOut: 0 };
  /** Tricks lost in the crash this step (for the crash message). */
  private lostTricks: TrickPart[] | null = null;
  readonly progress = new Progress();
  /** Level chosen on the level select (shown on the intro screen). */
  private selected: LevelId = 'canyon';

  // Ghosts (Phase 4)
  private readonly ghosts = new GhostStore(Progress.defaultStore());
  private readonly recorder = new GhostRecorder(1 / PHYSICS.timestep);
  private ghostView?: GhostView;
  /** Ghost being raced this run, and its tag ("YOUR BEST", a friend's name). */
  private ghostTrack: GhostTrack | null = null;
  private ghostWho = '';
  /** Ghost clock: level time while riding; keeps running after you finish so you see it come in. */
  private ghostClock = 0;
  private readonly ghostFrame = newFrame();
  private readonly ghostProj = new THREE.Vector3();
  /** A friend's ghost opened from a link / code (this session). */
  private friend: Ghost | null = null;
  /** Decoded best-time ghosts per level. */
  private readonly bestGhosts = new Map<LevelId, Ghost>();
  private ghostChoice: GhostChoice = 'best';
  /** The intro on screen is a friend's challenge (a locked level may be ridden for it). */
  private challenge = false;
  /** The run just finished (for CHALLENGE A FRIEND). */
  private lastRun: Ghost | null = null;
  private shareSeq = 0;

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
      onGhostChoice: (c) => this.setGhostChoice(c),
      onChallenge: () => this.openShare(),
      onShare: (name, copyOnly) => void this.share(name, copyOnly),
      onGhostCode: () => this.screens.showGhostCode(),
      onGhostCodeSubmit: (text) => void this.openGhostCode(text, 'paste'),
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
    this.ghostView = await GhostView.create();
    this.scene.scene.add(this.ghostView.root);

    // Pre-compile shaders so the first frame of riding doesn't hitch.
    this.syncVisuals(0, 1 / 60);
    this.scene.renderer.compile(this.scene.scene, this.camera.camera);

    this.loop = new GameLoop(
      () => this.fixedUpdate(),
      (alpha, dt, realDt) => this.frame(alpha, dt, realDt),
    );
    this.loop.start();
    this.screens.show('title');

    // A ghost link (…/#g=CODE) opens straight into that challenge.
    const onHash = () => {
      if (location.hash.length > 3) void this.openGhostCode(location.hash, 'link');
    };
    window.addEventListener('hashchange', onHash);
    this.cleanup.push(() => window.removeEventListener('hashchange', onHash));
    onHash();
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
    await this.ensureBestGhost(def.id);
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
  pickLevel(id: LevelId, challenge = false) {
    const def = levelById(id);
    this.challenge = challenge && this.friend?.level === id;
    if (!def || (!this.progress.isUnlocked(id) && !this.challenge)) return;
    this.selected = id;
    const t = targetsFor(id);
    this.screens.setIntro({ index: def.index, name: def.name, blurb: def.blurb, targetTime: t.targetTime, targetScore: t.targetScore, stars: this.progress.record(id).stars });
    this.ghostChoice = this.defaultGhostChoice(id);
    this.refreshIntroGhost();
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
    const cur = this.screens.current;
    if (cur === 'intro') this.challenge ? this.screens.show('title') : this.showLevels();
    else if (cur === 'levels' || cur === 'ghostcode') this.screens.show('title');
    else if (cur === 'share') this.screens.show('finish');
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
    this.combo.reset();
    this.fx.clear();
    this.hud.clearTricks();
    this.audio.setPaused(false);
    this.resetBikeAt(this.layout.startX - 6);
    this.recorder.reset(0, this.ghostSource());
    this.activateGhost();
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
    this.recorder.cut(this.level.time, this.ghostSource());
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
    this.combo.reset();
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

  /** Time scale right now: eases down to slowmoScale, holds, eases back to 1. */
  private slowmoNow() {
    const smooth = (t: number) => t * t * (3 - 2 * t);
    const { easeIn, easeOut } = this.slowmoEase;
    const elapsed = this.slowmoTotal - this.slowmoLeft;
    const k = Math.min(easeIn > 0 ? smooth(Math.min(1, elapsed / easeIn)) : 1, easeOut > 0 ? smooth(Math.min(1, this.slowmoLeft / easeOut)) : 1);
    return 1 - (1 - this.slowmoScale) * k;
  }

  private startSlowmo(s: { scale: number; seconds: number; easeIn: number; easeOut: number }) {
    if (this.slowmoLeft > 0 && this.slowmoScale <= s.scale) {
      // Already slower: just make it last at least as long.
      this.slowmoTotal += Math.max(0, s.seconds - this.slowmoLeft);
      this.slowmoLeft = Math.max(this.slowmoLeft, s.seconds);
      return;
    }
    this.slowmoScale = s.scale;
    this.slowmoEase = s;
    this.slowmoLeft = this.slowmoTotal = s.seconds;
    this.loop.timeScale = this.slowmoNow();
  }

  // ---------------------------------------------------------------- simulation

  private fixedUpdate() {
    if (this.state === 'title' || this.state === 'paused') return;
    const playing = this.state === 'playing';
    const controls = playing ? this.controller.forStep() : { throttle: 0, brake: this.state === 'finished' ? 0.6 : 0, pitch: 0, jump: false, boost: 0 };
    // Flow is stepped at the physics rate so nitro use stays deterministic.
    controls.boost = playing ? this.flow.step(this.physicsDt, this.controller.nitroHeld) : 0;
    if (!playing) this.flow.boosting = false;
    controls.airControl = playing ? this.stunts.airControl : 1;
    const pre = this.bike.step(controls);
    this.physics.step();
    const post = this.bike.postStep();
    const ev = { ...pre, ...post };
    if (playing) this.updateStunts(ev);
    this.handleEvents(ev);

    if (this.state === 'playing') {
      this.level.time += this.physicsDt;
      this.ghostClock = this.level.time;
      if (this.bike.airborne) this.level.totalAir += this.physicsDt;
      this.recorder.step(this.level.time, this.ghostSource());
      const hit = this.level.track(this.bike.pose.x);
      if (hit === 'checkpoint') {
        this.hud.flash('CHECKPOINT');
        this.ghostSplit(this.level.lastCheckpoint!);
      } else if (hit === 'finish') this.onFinish();
    } else if (this.state === 'finished') this.ghostClock += this.physicsDt;
  }

  private get physicsDt() {
    return this.physics.world.timestep;
  }

  /** Trick detection → Flow / score / HUD / sound. Runs once per physics step while playing. */
  private updateStunts(ev: BikeEvents) {
    const ctl = this.controller;
    const res = this.stunts.step(this.bike, ev, this.physicsDt, { trickHeld: ctl.trickHeld, lean: ctl.controls.pitch });
    for (const tr of res.banked) {
      const s = this.flow.addTrick(tr);
      if (tr.grade === 'sketchy') this.endCombo(this.combo.break(), 'broken');
      else this.combo.add(s.points, tr.links);
      const title = tr.parts.map((p) => p.name).join(' + ');
      const bits = [tr.grade ? tr.grade.toUpperCase() : '', `+${s.points.toLocaleString('en-US')}`];
      if (s.multiplier > 1) bits.push(`×${s.multiplier}`);
      if (tr.grade === 'sketchy') bits.push('· FLOW LOST');
      if (s.multiplierUp) bits.push(`· MULTIPLIER ×${this.flow.multiplier}!`);
      this.hud.trick(title, bits.filter(Boolean).join('  '), tr.grade ?? 'ground');
      this.audio.trick(tr.grade, s.multiplierUp);
    }
    if (res.sketchy) {
      this.endCombo(this.combo.break(), 'broken');
      this.flow.sketchy();
      this.hud.trick('SKETCHY LANDING', 'FLOW LOST · MULTIPLIER RESET', 'sketchy');
      this.audio.trick('sketchy', false);
    }
    this.lostTricks = res.lost;
    if (res.bail) {
      this.bike.crash('bail');
      this.onCrash('bail');
      return;
    }
    this.endCombo(this.combo.step(this.physicsDt, this.stunts.busy), 'done');
  }

  /** A combo ended: pay its bonus ('done') or report it lost. */
  private endCombo(r: ComboResult | null, how: 'done' | 'broken' | 'lost') {
    if (!r || r.links < 2) return;
    if (how === 'done') {
      this.flow.addBonus(r.bonus);
      this.hud.trick(`COMBO ×${r.links}`, `BONUS +${r.bonus.toLocaleString('en-US')}`, 'combo');
      this.audio.trick('perfect', true);
    } else {
      this.hud.trick(`COMBO ×${r.links}`, how === 'broken' ? 'BROKEN · NO BONUS' : 'LOST IN THE CRASH', 'lost');
    }
  }

  private handleEvents(ev: BikeEvents) {
    if (ev.landed && this.state === 'playing' && !this.bike.crashed) {
      const { impact, airTime, angleError } = ev.landed;
      this.camera.shake(Math.min(0.6, impact * 0.045));
      this.audio.land(impact);
      this.landingDust(impact);
      // Perfect touchdown after a real jump: a beat of slow motion and a FOV kick.
      if (airTime >= STUNTS.minAirTime && Math.abs(angleError) <= STUNTS.perfectLandingAngle) {
        if (airTime >= FEEL.perfectSlowmo.minAir) this.startSlowmo(FEEL.perfectSlowmo);
        this.camera.kick(FEEL.landingKick);
      }
    }
    if (ev.crashed && this.state === 'playing') this.onCrash(ev.crashed);
  }

  private onCrash(reason: CrashReason) {
    this.state = 'crashed';
    this.recorder.cut(this.level.time, this.ghostSource());
    this.level.crashes++;
    const hadFlow = this.flow.flow > 1;
    const comboLost = this.combo.break();
    this.flow.crash();
    this.startSlowmo(FEEL.crashSlowmo);
    this.audio.crash();
    this.crashFx();
    const lost = this.lostTricks;
    if (lost?.length) {
      const combo = comboLost && comboLost.links >= 2 ? ` · COMBO ×${comboLost.links}` : '';
      this.hud.trick(`${lost.map((p) => p.name).join(' + ')}`, `LOST IN THE CRASH${combo}`, 'lost');
      this.audio.lost();
    } else if (comboLost && comboLost.links >= 2) {
      this.endCombo(comboLost, 'lost');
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
    else if (reason === 'bail') msg = 'Bailed! Let go of JUMP sooner so the rider is back on the bike before landing.';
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
    this.endCombo(this.combo.cashOut(), 'done');
    const out = this.progress.finish(id, this.level.time, this.flow.score);
    this.finishGhost(id);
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
    // Only riding frames say anything about the cost of the scene.
    if (this.state === 'playing') {
      const scale = this.resolution.sample(realDt * 1000);
      if (scale !== null) {
        this.scene.setQuality(scale);
        this.fx.setViewportHeight(this.scene.renderer.domElement.height);
      }
    } else this.resolution.resetWindow();
    if (this.slowmoLeft > 0) {
      this.slowmoLeft -= realDt;
      this.loop.timeScale = this.slowmoLeft > 0 && this.state !== 'paused' ? this.slowmoNow() : 1;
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
      else if (this.state === 'title' || this.screens.current === 'share') this.back();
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
      const st = this.stunts;
      const trick = this.state === 'playing' && st.body ? BODY_KINDS.indexOf(st.body) + 1 : 0;
      this.rider.updateRiding(this.controller.controls.pitch, comp, b.airborne, vdt || 1 / 60, trick, trick ? st.bodyAmount : 0);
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
    this.syncGhost(a, vdt, rp);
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
      const c = this.combo;
      this.hud.updateCombo(this.state === 'playing' && c.links >= 2 ? c.links : 0, c.points + c.bonus, c.windowFraction);
      this.hud.updateTargets(this.level.time, f.score);
      if (this.touch.isVisible) this.touch.setNitro(f.fraction, f.ready, f.boosting);
    }
  }

  // ---------------------------------------------------------------- ghosts

  private ghostSource(): GhostSource {
    const b = this.bike;
    return { x: b.pose.x, y: b.pose.y, angle: b.pose.angle, rear: b.wheels[0].length, front: b.wheels[1].length, lean: this.controller.controls.pitch, ...this.trickPose() };
  }

  /** Body trick for ghosts and the rider: 0 = riding, else BODY_KINDS index + 1, with how far into it. */
  private trickPose() {
    const st = this.stunts;
    return st.body ? { trick: BODY_KINDS.indexOf(st.body) + 1, trickAmount: st.bodyAmount } : { trick: 0, trickAmount: 0 };
  }

  /** Ghost to race on this level: a friend's (if one came for it), else your best, unless switched off. */
  private defaultGhostChoice(id: LevelId): GhostChoice {
    if (this.friend?.level === id) return 'friend';
    return this.ghosts.enabled ? 'best' : 'off';
  }

  private setGhostChoice(c: GhostChoice) {
    this.ghostChoice = c;
    if (c !== 'friend') this.ghosts.enabled = c === 'best';
    this.refreshIntroGhost();
  }

  private refreshIntroGhost() {
    const id = this.selected;
    const opts: GhostOption[] = [];
    const f = this.friend?.level === id ? this.friend : null;
    if (f) opts.push({ choice: 'friend', label: `${f.name} ${formatTime(f.time)}` });
    const best = this.ghosts.best(id);
    opts.push({ choice: 'best', label: best ? `YOUR BEST ${formatTime(best.time)}` : 'YOUR BEST' });
    opts.push({ choice: 'off', label: 'OFF' });
    const hint = this.ghostChoice === 'best' && !best ? 'Finish the level once to make your ghost.' : '';
    this.screens.setIntroGhost(this.challenge && f ? { name: f.name, time: f.time, score: f.score } : null, opts, this.ghostChoice, hint);
  }

  private async ensureBestGhost(id: LevelId) {
    if (this.bestGhosts.has(id)) return;
    const saved = this.ghosts.best(id);
    if (!saved) return;
    try {
      this.bestGhosts.set(id, await decodeGhost(saved.code, LEVELS.map((l) => l.id)));
    } catch {
      /* unreadable save (e.g. a future version): race without it */
    }
  }

  /** Pick the ghost for a new run (restart keeps the choice; a new best is raced on the next run). */
  private activateGhost() {
    const id = this.levelDef.id;
    let g: Ghost | null = null;
    if (this.ghostChoice === 'friend' && this.friend?.level === id) {
      g = this.friend;
      this.ghostWho = this.friend.name;
    } else if (this.ghostChoice === 'best') {
      g = this.bestGhosts.get(id) ?? null;
      this.ghostWho = 'YOUR BEST';
    }
    this.ghostTrack = g ? new GhostTrack(g) : null;
    this.ghostClock = 0;
    this.hud.clearSplit();
    if (!g) {
      this.ghostView?.hide();
      this.hud.ghostLabel(null);
    }
  }

  private ghostSplit(x: number) {
    const tr = this.ghostTrack;
    if (!tr) return;
    const gt = tr.timeAtX(x);
    if (gt !== null) this.hud.split(this.level.time - gt, this.ghostWho, GHOST.splitSeconds);
  }

  /** Finish: split vs the ghost, keep the run (best ghost, shareable). */
  private finishGhost(id: LevelId) {
    const name = this.ghosts.name;
    const run = this.recorder.finish(this.level.time, this.ghostSource(), id, name, this.flow.score);
    this.lastRun = run;
    const tr = this.ghostTrack;
    let text = '';
    let tone: 'ahead' | 'behind' | '' = '';
    if (tr) {
      const raw = this.level.time - tr.ghost.time;
      const d = Math.abs(raw) < 0.005 ? 0 : raw; // same to the hundredth: a dead heat
      this.hud.split(d, this.ghostWho, GHOST.splitSeconds);
      const who = this.ghostChoice === 'friend' ? tr.ghost.name : 'your best';
      if (d < 0) text = this.ghostChoice === 'friend' ? `You beat ${who} by ${(-d).toFixed(2)} s!` : `${(-d).toFixed(2)} s faster than your best!`;
      else if (d === 0) text = this.ghostChoice === 'friend' ? `Dead heat with ${who}!` : 'Exactly your best time.';
      else text = this.ghostChoice === 'friend' ? `${who} wins by ${d.toFixed(2)} s. Send them yours anyway!` : `${d.toFixed(2)} s behind your best.`;
      tone = d <= 0 ? 'ahead' : 'behind';
    }
    this.screens.setFinishGhost(text, tone, !!run);
    if (!run) return;
    // Save as the best ghost if it's the fastest run on this level (async: encoding is ~ms).
    const best = this.ghosts.best(id);
    if (!best || run.time < best.time) {
      void encodeGhost(run)
        .then((code) => {
          if (this.ghosts.offer(id, run.time, code)) this.bestGhosts.set(id, run);
        })
        .catch(() => {});
    }
  }

  private syncGhost(alpha: number, dt: number, rp: BikePose) {
    const tr = this.ghostTrack;
    const show = tr && this.ghostView && (this.state === 'playing' || this.state === 'crashed' || this.state === 'finished');
    if (!show) {
      this.ghostView?.hide();
      this.hud.ghostLabel(null);
      return;
    }
    const moving = this.state === 'playing' || this.state === 'finished';
    const t = Math.max(0, this.ghostClock - (moving ? (1 - alpha) * this.physicsDt : 0));
    const f = tr.sample(t, this.ghostFrame);
    let a = 1;
    if (t > tr.duration) a = Math.max(0, 1 - (t - tr.duration) / GHOST.fadeAfterFinish);
    // Fade out when it overlaps you, so the two bikes don't fight on screen.
    const d = Math.hypot(f.x - rp.x, f.y - rp.y);
    a *= clamp((d - GHOST.hideWithin) / 1.2, 0, 1);
    this.ghostView!.update(f, a, dt);
    // Name tag above the ghost.
    const cam = this.camera.camera;
    cam.updateMatrixWorld(); // camera moved this frame; render() would refresh it only later
    const p = this.ghostProj.set(f.x, f.y + 1.45, 0).project(cam);
    if (a > 0.02 && p.z < 1 && Math.abs(p.x) < 1.1 && Math.abs(p.y) < 1.1) {
      const w = this.container.clientWidth;
      const h = this.container.clientHeight;
      this.hud.ghostLabel(this.ghostWho, (p.x * 0.5 + 0.5) * w, (-p.y * 0.5 + 0.5) * h, a);
    } else this.hud.ghostLabel(null);
  }

  /** Open a ghost from a link (#g=…) or pasted text, then show that level's challenge intro. */
  private async openGhostCode(text: string, from: 'link' | 'paste') {
    try {
      const g = await decodeGhost(text, LEVELS.map((l) => l.id));
      this.friend = g;
      if (from === 'link') history.replaceState(null, '', location.pathname + location.search);
      this.screens.setTitleNotice('');
      if (this.state === 'playing') this.setPaused(true);
      this.pickLevel(g.level as LevelId, true);
    } catch (e) {
      const why = e instanceof GhostError ? e.message : 'unreadable';
      if (from === 'paste') this.screens.setGhostCodeError(`That ghost can't be raced (${why}).`);
      else {
        history.replaceState(null, '', location.pathname + location.search);
        this.screens.setTitleNotice(`That ghost link couldn't be opened (${why}).`);
        if (this.screens.current !== 'title') this.hud.flash('GHOST LINK UNREADABLE', 2.2);
      }
    }
  }

  private openShare() {
    const run = this.lastRun;
    if (!run) return;
    const local = location.protocol === 'file:' || /^(localhost|127\.0\.0\.1|\[::1\]|.*\.local)$/.test(location.hostname);
    const nativeShare = typeof navigator.share === 'function' && TouchControls.isTouchDevice();
    this.screens.setShare({
      name: this.ghosts.name === GHOST.defaultName ? '' : this.ghosts.name,
      link: '…',
      sub: `${this.levelDef.name} · ${formatTime(run.time)} · ${run.score.toLocaleString('en-US')} pts`,
      note: local
        ? 'This copy of the game runs on your computer, so the link only opens here. Put the game online to share it with friends; they can also paste the link into RACE A GHOST CODE in their copy.'
        : '',
      canNativeShare: nativeShare,
    });
    this.screens.show('share');
    void this.updateShareLink(this.ghosts.name);
  }

  private async updateShareLink(name: string) {
    const run = this.lastRun;
    if (!run) return null;
    const seq = ++this.shareSeq;
    const code = await encodeGhost({ ...run, name });
    const link = ghostLink(location.href, code);
    if (seq === this.shareSeq) this.screens.setShareLink(link);
    return link;
  }

  private async share(rawName: string, copyOnly: boolean) {
    if (rawName.trim()) this.ghosts.name = rawName;
    const name = this.ghosts.name;
    const link = await this.updateShareLink(name);
    if (!link || !this.lastRun) return;
    const text = `Beat my ${formatTime(this.lastRun.time)} on ${this.levelDef.name} in STUNT RIDER X!`;
    if (!copyOnly && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: 'STUNT RIDER X', text, url: link });
        this.screens.setShareStatus('Sent!');
        return;
      } catch (e) {
        if ((e as Error).name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(link);
      this.screens.setShareStatus('Link copied! Paste it to a friend.');
    } catch {
      this.screens.setShareStatus('Copy the link above (it is selected).', true);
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
        Object.assign(e, { life: 0.7, lifeJitter: 0.7, size0: FX.rollingDustSize[0], size1: FX.rollingDustSize[1], r, g, b: bl, alpha: 0.3, gravity: -0.5, drag: 1.4 });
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
      Object.assign(e, { life: FX.landingDustLife, lifeJitter: 0.8, size0: FX.landingDustSize[0], size1: FX.landingDustSize[1], r, g, b: bl, alpha: 0.42, gravity: -0.8, drag: 2.2 });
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
  debugStep(frames: number, frameMs = 1000 / 60, held: Partial<Record<'accelerate' | 'brake' | 'leanBack' | 'leanForward' | 'nitro' | 'jump', boolean>> = {}) {
    const ctl = this.controller.controls;
    for (let f = 0; f < frames; f++) {
      if (this.state === 'playing') {
        this.controller.nitroHeld = !!held.nitro;
        this.controller.trickHeld = !!held.jump;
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
    return { flow: this.flow.flow, multiplier: this.flow.multiplier, score: this.flow.score, boosting: this.flow.boosting, tricks: this.stunts.tricksLanded, pixelRatio: this.scene.pixelRatio, renderScale: this.resolution.scale, body: this.stunts.body, bodyAmount: this.stunts.bodyAmount, combo: this.combo.links, live: this.stunts.live, fx: this.fx.dust.live + this.fx.glow.live, state: this.state, x: this.bike.pose.x, y: this.bike.pose.y, angle: this.bike.pose.angle, speed: this.bike.speed, airborne: this.bike.airborne, crashed: this.bike.crashed, info: this.scene.renderer.info.render, ghost: this.ghostTrack ? { who: this.ghostWho, x: this.ghostFrame.x, t: this.ghostClock, visible: !!this.ghostView?.root.visible } : null };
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
    this.ghostView?.dispose();
    this.disposeLevel();
    this.physics.dispose();
    this.scene.dispose();
  }
}
