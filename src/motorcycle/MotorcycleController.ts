import type { InputManager } from '../input/InputManager';
import type { BikeControls } from './MotorcyclePhysics';

/** Translates player input into bike controls, with light smoothing so keyboard input feels analog. */
export class MotorcycleController {
  readonly controls: BikeControls = { throttle: 0, brake: 0, pitch: 0, jump: false, boost: 0 };
  /** Nitro button held (Flow decides whether it actually fires). */
  nitroHeld = false;
  /** JUMP held (in the air it is the body-trick button). */
  trickHeld = false;
  private jumpQueued = false;

  constructor(private readonly input: InputManager) {}

  /** Once per rendered frame. */
  update(dt: number) {
    const i = this.input;
    const rise = (cur: number, target: number, up: number, down: number) => {
      const rate = target > cur ? up : down;
      const d = target - cur;
      return Math.abs(d) <= rate * dt ? target : cur + Math.sign(d) * rate * dt;
    };
    this.controls.throttle = rise(this.controls.throttle, i.isHeld('accelerate') ? 1 : 0, 6, 10);
    this.controls.brake = rise(this.controls.brake, i.isHeld('brake') ? 1 : 0, 8, 12);
    const pitchTarget = (i.isHeld('leanBack') ? 1 : 0) - (i.isHeld('leanForward') ? 1 : 0);
    this.controls.pitch = rise(this.controls.pitch, pitchTarget, 9, 12);
    this.nitroHeld = i.isHeld('nitro');
    this.trickHeld = i.isHeld('jump');
    if (i.consume('jump')) this.jumpQueued = true;
  }

  /** Called before each physics step; the jump request is delivered to exactly one step. */
  forStep(): BikeControls {
    this.controls.jump = this.jumpQueued;
    this.jumpQueued = false;
    return this.controls;
  }

  reset() {
    this.controls.throttle = this.controls.brake = this.controls.pitch = 0;
    this.controls.jump = this.jumpQueued = false;
    this.controls.boost = 0;
    this.nitroHeld = false;
    this.trickHeld = false;
  }
}
