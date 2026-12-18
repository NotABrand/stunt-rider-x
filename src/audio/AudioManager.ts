import { AUDIO } from '../config/gameConfig';
import { clamp } from '../utils/math';

/**
 * All sound is synthesised with Web Audio (no audio files): engine, wind, nitro, landings,
 * crashes and trick chimes. The AudioContext is created on the first user gesture (browsers
 * block audio before that). Mute is remembered in localStorage.
 */

const MUTE_KEY = 'srx.muted';

export interface EngineState {
  /** 0..1 throttle. */
  throttle: number;
  /** m/s. */
  speed: number;
  /** Rear wheel spin rate (rad/s): revs up when the wheel is free in the air. */
  wheelSpin: number;
  airborne: boolean;
  nitro: boolean;
  /** Engine running (false on title / after a crash). */
  running: boolean;
}

export class AudioManager {
  muted = false;
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private engineGain!: GainNode;
  private engineFilter!: BiquadFilterNode;
  private osc1!: OscillatorNode;
  private osc2!: OscillatorNode;
  private windGain!: GainNode;
  private windFilter!: BiquadFilterNode;
  private nitroGain!: GainNode;
  private noise!: AudioBuffer;
  private rev = 0;
  private paused = false;

  constructor() {
    try {
      this.muted = localStorage.getItem(MUTE_KEY) === '1';
    } catch {
      /* storage unavailable */
    }
  }

  /** Call from a user gesture (key / pointer). Safe to call repeatedly. */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended' && !this.paused) void this.ctx.resume();
      return;
    }
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    try {
      this.ctx = new Ctx();
    } catch {
      return;
    }
    this.build(this.ctx);
  }

  private build(ctx: AudioContext) {
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : AUDIO.master;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);

    // White noise buffer shared by wind, nitro and impacts.
    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    // Engine: sawtooth + detuned square an octave up, through a low-pass that opens with throttle.
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.Q.value = 3;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.osc1 = ctx.createOscillator();
    this.osc1.type = 'sawtooth';
    this.osc2 = ctx.createOscillator();
    this.osc2.type = 'square';
    this.osc2.detune.value = 9;
    const o2g = ctx.createGain();
    o2g.gain.value = 0.35;
    this.osc1.connect(this.engineFilter);
    this.osc2.connect(o2g).connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain).connect(this.master);
    this.osc1.start();
    this.osc2.start();

    // Wind: looped noise, band-passed, louder with speed.
    const wind = ctx.createBufferSource();
    wind.buffer = this.noise;
    wind.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.Q.value = 0.7;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    wind.connect(this.windFilter).connect(this.windGain).connect(this.master);
    wind.start();

    // Nitro: a brighter hiss + rumble that fades in while boosting.
    const hiss = ctx.createBufferSource();
    hiss.buffer = this.noise;
    hiss.loop = true;
    hiss.playbackRate.value = 0.7;
    const hf = ctx.createBiquadFilter();
    hf.type = 'highpass';
    hf.frequency.value = 900;
    this.nitroGain = ctx.createGain();
    this.nitroGain.gain.value = 0;
    hiss.connect(hf).connect(this.nitroGain).connect(this.master);
    hiss.start();
  }

  setMuted(m: boolean) {
    this.muted = m;
    try {
      localStorage.setItem(MUTE_KEY, m ? '1' : '0');
    } catch {
      /* ignore */
    }
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : AUDIO.master, this.ctx.currentTime, 0.03);
  }

  /** Pause screen / hidden tab: silence everything. */
  setPaused(p: boolean) {
    this.paused = p;
    if (!this.ctx) return;
    if (p) void this.ctx.suspend();
    else void this.ctx.resume();
  }

  /** Once per rendered frame. */
  update(s: EngineState, dt: number) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const sp = Math.abs(s.speed);

    // Engine revs: from wheel speed on the ground, free-revving with throttle in the air.
    const topSpin = 31 / 0.34;
    const wheelRev = clamp(Math.abs(s.wheelSpin) / topSpin, 0, 1.2);
    const target = s.running ? clamp(Math.max(wheelRev, s.throttle * (s.airborne ? 0.95 : 0.35)), 0, 1.15) : 0;
    this.rev += (target - this.rev) * Math.min(1, dt * (target > this.rev ? 6 : 3));
    // Gears: pitch climbs within each gear and drops at the shift.
    const g = Math.min(this.rev, 0.999) * AUDIO.gears;
    const gear = Math.floor(g);
    const inGear = g - gear;
    const rpm = s.airborne ? this.rev : 0.3 + 0.55 * inGear + (0.15 * gear) / (AUDIO.gears - 1) + Math.max(0, this.rev - 1);
    const hz = AUDIO.engineIdleHz + (AUDIO.engineMaxHz - AUDIO.engineIdleHz) * clamp(rpm, 0, 1.15);
    this.osc1.frequency.setTargetAtTime(hz, now, 0.025);
    this.osc2.frequency.setTargetAtTime(hz * 2, now, 0.025);
    this.engineFilter.frequency.setTargetAtTime(300 + 1500 * s.throttle + 600 * rpm, now, 0.05);
    const vol = s.running ? 0.1 + 0.09 * s.throttle + (s.nitro ? 0.05 : 0) : 0;
    this.engineGain.gain.setTargetAtTime(vol, now, 0.06);

    const w = clamp(sp / 32, 0, 1.3);
    this.windGain.gain.setTargetAtTime(0.11 * w * w + (s.airborne ? 0.03 * w : 0), now, 0.15);
    this.windFilter.frequency.setTargetAtTime(350 + 900 * w, now, 0.15);
    this.nitroGain.gain.setTargetAtTime(s.nitro && s.running ? 0.16 : 0, now, s.nitro ? 0.04 : 0.15);
  }

  /** Thump on landing, scaled by impact speed (m/s). */
  land(impact: number) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const k = clamp(impact / 12, 0.15, 1.2);
    this.noiseBurst(220, 0.18 + 0.12 * k, 0.32 * k, 'lowpass');
    this.tone(70, 38, 0.22, 0.32 * k, 'sine');
  }

  crash() {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    this.noiseBurst(700, 0.55, 0.45, 'lowpass');
    this.noiseBurst(2600, 0.25, 0.18, 'bandpass');
    this.tone(90, 30, 0.4, 0.4, 'sine');
    // A couple of metallic clanks.
    this.tone(420, 380, 0.12, 0.08, 'square', 0.05);
    this.tone(610, 560, 0.1, 0.06, 'square', 0.16);
  }

  /** Trick banked: a short rising arpeggio; perfect landings get a higher, longer one. */
  trick(grade: 'perfect' | 'good' | 'sketchy' | null, multiplierUp: boolean) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    if (grade === 'sketchy') {
      this.tone(330, 220, 0.25, 0.09, 'triangle');
      return;
    }
    const notes = grade === 'perfect' ? [523, 659, 784, 1047] : [440, 554, 659];
    notes.forEach((f, i) => this.tone(f, f, 0.16, 0.08, 'triangle', i * 0.06));
    if (multiplierUp) [784, 988, 1175, 1568].forEach((f, i) => this.tone(f, f * 1.01, 0.12, 0.06, 'square', 0.28 + i * 0.05));
  }

  /** Small "lost it" sound when a pending trick is wiped. */
  lost() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    this.tone(260, 130, 0.35, 0.08, 'sawtooth', 0.15);
  }

  private tone(f0: number, f1: number, dur: number, vol: number, type: OscillatorType, delay = 0) {
    const ctx = this.ctx!;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private noiseBurst(freq: number, dur: number, vol: number, type: BiquadFilterType) {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random() * 1.5);
    src.stop(t + dur + 0.02);
  }

  dispose() {
    void this.ctx?.close();
    this.ctx = null;
  }
}
