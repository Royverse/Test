// The one funnel every controller pours into: touch gestures, keys, a gamepad and the bots all produce the same
// GestureEvents, and this turns them into exactly one FrameInput per simulation frame. DOM-free.
import { ACT, NO_INPUT, REFINE, encodeStrike, type FrameInput, type StrikeCmd } from '../sim/types';

export type GestureEvent =
  | { k: 'strike'; cmd: StrikeCmd; t?: number }
  | { k: 'refine'; how: number; t?: number }
  | { k: 'charge'; on: boolean }
  | { k: 'act'; act: number; t?: number }
  | { k: 'body'; walk: number; hold: boolean; crouch: boolean };

export class InputFrame {
  private walk = 0;
  private hold = false;
  private crouch = false;
  private charge = false;
  private acts: number[] = [];
  private strikes: number[] = [];
  private refines: number[] = [];
  /** log of what was sent, for tests and the training readout */
  log: { frame: number; ev: GestureEvent }[] = [];
  frame = 0;
  keepLog = false;

  push(ev: GestureEvent): void {
    if (this.keepLog) this.log.push({ frame: this.frame, ev });
    switch (ev.k) {
      case 'body': this.walk = ev.walk; this.hold = ev.hold; this.crouch = ev.crouch; break;
      case 'charge': this.charge = ev.on; break;
      case 'act': if (this.acts.length < 2) this.acts.push(ev.act); break;
      case 'strike': if (this.strikes.length < 3) this.strikes.push(encodeStrike(ev.cmd)); break;
      case 'refine': if (ev.how !== REFINE.NONE && this.refines.length < 2) this.refines.push(ev.how); break;
    }
  }

  /** The input for the next simulation frame. One-shot events come out one per frame, in order. */
  take(): FrameInput {
    this.frame++;
    const strike = this.strikes.shift() ?? 0;
    // a refine belongs to the strike before it: hold it back while another strike is still queued
    const refine = this.strikes.length === 0 ? this.refines.shift() ?? 0 : 0;
    const act = strike ? 0 : this.acts.shift() ?? ACT.NONE;
    const walk = Math.max(-100, Math.min(100, Math.round(this.walk)));
    return { walk, hold: this.hold, crouch: this.crouch, act, strike, refine, charge: this.charge };
  }

  reset(): void {
    this.walk = 0; this.hold = false; this.crouch = false; this.charge = false;
    this.acts.length = 0; this.strikes.length = 0; this.refines.length = 0;
  }
}

export { NO_INPUT };
