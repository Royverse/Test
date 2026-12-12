// SKYBREAK's controls: every device into one SkyInput a frame (the sim's), like the ground fight's funnel.
//
// Touch (the same two zones as the ground fight):
//   left thumb      a stick from where it came down: across strafes round them, up and down climbs and sinks;
//                   held still, it guards; lifted, you hover
//                   flick up: dash in · flick down: dash out · flick left / right: dash that way · flick down twice: vanish
//   right thumb     the ground fight's swipes, read for the sky: tap rush · toward or away blastaway · up launch ·
//                   down spike · bent crush · back toward you up close throw · a zigzag the beam
//   buttons         blast, special, beam; charge (hold) and burst
// Keys: A D strafe, W S climb and sink, double-tap W or S to dash in or out, double-tap A or D to dash sideways,
//   Shift guard (hold), Q vanish; Space rush, J blastaway, I launch, K spike, U crush, L throw; G blast, R special,
//   F beam, C charge (hold), B burst.
// Pad: left stick moves; A rush, X blastaway, Y launch, B vanish; dpad down spike, dpad up charge (hold), dpad left /
//   right dash that way, left stick click dash in; LB guard; LT blast, RT special, RB beam, right stick click burst.
import { ACT, BAND, POWER, SK, SPEED, encodeStrike, type StrikeCmd } from '../sim/types';
import type { GestureEvent } from '../input/frame';
import type { BodyStick } from '../input/body';
import { NO_SKY, SACT, type SkyInput } from './types';

const KEYS: Record<string, StrikeCmd> = {
  Space: { kind: SK.TAP, band: BAND.MID, dir: 1, speed: SPEED.NORMAL },
  KeyJ: { kind: SK.HORIZ, band: BAND.MID, dir: 1, speed: SPEED.NORMAL },
  KeyI: { kind: SK.UP, band: BAND.MID, dir: 1, speed: SPEED.NORMAL },
  KeyK: { kind: SK.DOWN, band: BAND.MID, dir: 1, speed: SPEED.NORMAL },
  KeyU: { kind: SK.HOOK, band: BAND.MID, dir: 1, speed: SPEED.NORMAL },
  KeyL: { kind: SK.GRAB, band: BAND.MID, dir: 1, speed: SPEED.NORMAL },
  KeyG: { kind: SK.SUPER, band: BAND.MID, dir: 1, speed: POWER.SPARK },
  KeyR: { kind: SK.SUPER, band: BAND.MID, dir: 1, speed: POWER.STORM },
  KeyF: { kind: SK.SUPER, band: BAND.MID, dir: 1, speed: POWER.STRIKELIGHT },
};

/** a thumb's offset (in stick radii) to the stick's axes, -1..1. A scaled radial dead zone (Sutphin, "Doing
 * Thumbstick Dead Zones Right"): the still zone is a circle, not a cross, so a diagonal doesn't snap to an axis and
 * speed starts from zero at its edge with no step. Past it, a gentle curve (power 1.4) gives the first half of the
 * throw for fine steering round them and the rest for speed; each axis then clamps, so a full diagonal is full
 * strafe and full climb together. */
export function stickCurve(dx: number, dy: number, dead = 0.16): [number, number] {
  const r = Math.hypot(dx, dy);
  if (r <= dead) return [0, 0];
  const t = (r - dead) / (1 - dead);
  const mag = t >= 1 ? t : Math.pow(t, 1.4);
  const k = mag / r;
  return [Math.max(-1, Math.min(1, dx * k)), Math.max(-1, Math.min(1, dy * k))];
}

export class SkyControls {
  private strikes: number[] = [];
  private acts: number[] = [];
  private burst = false;
  /** the charge button (held) */
  chargeHeld = false;
  private keys = new Set<string>();
  private lastTap: Record<string, number> = {};
  private lastDown = -1e9;
  private padPrev: Record<string, boolean> = {};
  device: 'touch' | 'keys' | 'pad' = 'touch';
  /** how far a thumb goes for full speed, in CSS px */
  stickR = 52;

  /** the touch layer's gestures (strokes and flicks) */
  gestures(evs: GestureEvent[]): void {
    for (const e of evs) {
      if (e.k === 'strike') this.push(encodeStrike(e.cmd));
      else if (e.k === 'act') this.flick(e.act, e.t ?? performance.now());
    }
  }
  private flick(act: number, t: number): void {
    this.device = 'touch';
    if (act === ACT.SLIP_L || act === ACT.SLIP_R) {
      // a second flick down hard on the first is a vanish
      if (t - this.lastDown < 330) { this.acts.push(SACT.VANISH); this.lastDown = -1e9; return; }
      this.lastDown = t;
      this.acts.push(SACT.DASH_OUT);
      return;
    }
    if (act === ACT.JUMP_UP || act === ACT.JUMP_L || act === ACT.JUMP_R) this.acts.push(SACT.DASH_IN);
    else if (act === ACT.DASH_R) this.acts.push(SACT.DASH_R);
    else if (act === ACT.DASH_L) this.acts.push(SACT.DASH_L);
  }
  push(strike: number): void { if (this.strikes.length < 3) this.strikes.push(strike); }
  power(which: number): void { this.push(encodeStrike({ kind: SK.SUPER, band: BAND.MID, dir: 1, speed: which })); }
  doBurst(): void { this.burst = true; }

  keydown(code: string, t: number, repeat: boolean): boolean {
    const known = code in KEYS || ['KeyA', 'KeyD', 'KeyW', 'KeyS', 'KeyQ', 'KeyC', 'KeyB', 'ShiftLeft', 'ShiftRight'].includes(code);
    if (!known) return false;
    this.device = 'keys';
    if (repeat) return true;
    this.keys.add(code);
    if (KEYS[code]) this.push(encodeStrike(KEYS[code]));
    if (code === 'KeyQ') this.acts.push(SACT.VANISH);
    if (code === 'KeyB') this.burst = true;
    if (['KeyW', 'KeyS', 'KeyA', 'KeyD'].includes(code)) {
      const last = this.lastTap[code] ?? -1e9;
      if (t - last < 240) this.acts.push(code === 'KeyW' ? SACT.DASH_IN : code === 'KeyS' ? SACT.DASH_OUT : code === 'KeyD' ? SACT.DASH_R : SACT.DASH_L);
      this.lastTap[code] = t;
    }
    return true;
  }
  keyup(code: string): void { this.keys.delete(code); }
  clear(): void { this.keys.clear(); this.strikes.length = 0; this.acts.length = 0; this.burst = false; this.chargeHeld = false; }

  private pad(): { mx: number; my: number; guard: boolean; charge: boolean } | null {
    const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
    const p = Array.from(pads ?? []).find((g) => g && g.connected);
    if (!p) return null;
    const b = (i: number) => !!p.buttons[i]?.pressed;
    const edge = (k: string, on: boolean) => { const was = this.padPrev[k]; this.padPrev[k] = on; return on && !was; };
    const lx = p.axes[0] ?? 0, ly = p.axes[1] ?? 0;
    const any = Math.abs(lx) > 0.3 || Math.abs(ly) > 0.3 || p.buttons.some((x) => x.pressed);
    if (any) this.device = 'pad';
    const st = (kind: number, speed = 0) => this.push(encodeStrike({ kind, band: BAND.MID, dir: 1, speed }));
    if (edge('a', b(0))) st(SK.TAP);
    if (edge('x', b(2))) st(SK.HORIZ);
    if (edge('y', b(3))) st(SK.UP);
    if (edge('b', b(1))) this.acts.push(SACT.VANISH);
    if (edge('dd', b(13))) st(SK.DOWN);
    if (edge('dl', b(14))) this.acts.push(SACT.DASH_L);
    if (edge('dr', b(15))) this.acts.push(SACT.DASH_R);
    if (edge('ls', b(10))) this.acts.push(SACT.DASH_IN);
    if (edge('lt', b(6))) st(SK.SUPER, POWER.SPARK);
    if (edge('rt', b(7))) st(SK.SUPER, POWER.STORM);
    if (edge('rb', b(5))) st(SK.SUPER, POWER.STRIKELIGHT);
    if (edge('rs', b(11))) this.burst = true;
    const [ax, ay] = stickCurve(lx, ly, 0.18);
    return { mx: ax * 100, my: -ay * 100, guard: b(4), charge: b(12) };
  }

  /** the input for the next sim frame */
  take(body: BodyStick | null): SkyInput {
    const out: SkyInput = { ...NO_SKY };
    // touch: the left thumb as a stick from where it came down
    if (body && body.down_) {
      const last = body.trail[body.trail.length - 1];
      if (last) {
        const R = this.stickR;
        const dx = (last.x - body.ox) / R, dy = (last.y - body.oy) / R;
        const [ax, ay] = stickCurve(dx, dy);
        out.mx = ax * 100; out.my = -ay * 100;
        out.guard = Math.hypot(dx, dy) < 0.22;
      }
    }
    // keys
    const k = this.keys;
    if (k.size) {
      const a = k.has('KeyA'), d = k.has('KeyD'), w = k.has('KeyW'), s = k.has('KeyS');
      if (a !== d) out.mx = d ? 100 : -100;
      if (w !== s) out.my = w ? 100 : -100;
      if (k.has('ShiftLeft') || k.has('ShiftRight')) out.guard = true;
      if (k.has('KeyC')) out.charge = true;
    }
    const p = this.pad();
    if (p) {
      if (p.mx || p.my) { out.mx = p.mx; out.my = p.my; }
      out.guard ||= p.guard; out.charge ||= p.charge;
    }
    out.charge ||= this.chargeHeld;
    out.strike = this.strikes.shift() ?? 0;
    out.act = out.strike ? 0 : this.acts.shift() ?? 0;
    out.burst = this.burst; this.burst = false;
    if (out.charge) out.guard = false;
    return out;
  }
}
