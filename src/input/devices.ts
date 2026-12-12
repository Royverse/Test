// Keyboard and gamepad, as DOM-free mappers: the platform layer feeds them key codes and stick values, and they send
// the same GestureEvents the thumbs do. Every action is possible without touch.
//
// Keyboard (left hand moves, right hand strikes):
//   A / D        walk (holding back guards)        S        crouch (crouch guard)
//   W            jump (with A or D: diagonal)       A A / D D  dash / backdash (double tap)
//   D D D        Flashstep (a third tap, mid-dash, with a cell of Light)   A A A   Fade
//   F or O       STRIKELIGHT (full Light)
//   Q / E        slip left / right (the way the view turns); hold it to keep circling (each slip runs into the next)
//   Space or H   jab (tap)
//   J            straight toward the opponent       L        grab (pull back toward you)
//   I            rising strike                       K        overhead
//   U            hook (homing)
//   Shift        high band   (S held: low band; neither: mid)
//   Hold a strike key past ~110 ms for the heavy version; keep holding to charge it.
//   Arrow keys   strike directions on the screen, like swipes: right/left, up, down
import { ACT, BAND, POWER, REFINE, SK, SPEED, type StrikeCmd } from '../sim/types';
import type { GestureEvent } from './frame';

const STRIKE_KEYS: Record<string, string> = {
  KeyJ: 'fwd', KeyL: 'back', KeyI: 'up', KeyK: 'down', KeyU: 'hook', Space: 'tap', KeyH: 'tap', KeyF: 'super', KeyO: 'super', KeyG: 'spark', KeyR: 'storm',
  ArrowRight: 'right', ArrowLeft: 'left', ArrowUp: 'up', ArrowDown: 'down',
};

export class KeyboardMapper {
  private keys = new Set<string>();
  private lastTap: Record<string, number> = {};
  private held: { code: string; t: number; heavy: boolean; charge: boolean } | null = null;
  facing = 1; // a hint from the last rendered frame, so "toward" means toward
  heavyMs = 110;
  /** a held slip key steps again this often: each slip runs on into the next (TUNE.slipChainFrom, at either pace) */
  circleMs = 180;
  private slipT = -1e9;
  chargeMs = 260;

  handles(code: string): boolean {
    return code in STRIKE_KEYS || ['KeyA', 'KeyD', 'KeyS', 'KeyW', 'KeyE', 'KeyQ', 'ShiftLeft', 'ShiftRight'].includes(code);
  }

  keydown(code: string, t: number, repeat = false): GestureEvent[] {
    if (repeat) return [];
    this.keys.add(code);
    const out: GestureEvent[] = [];
    if (code === 'KeyW') {
      const a = this.keys.has('KeyA'), d = this.keys.has('KeyD');
      out.push({ k: 'act', act: a && !d ? ACT.JUMP_L : d && !a ? ACT.JUMP_R : ACT.JUMP_UP, t });
    }
    if (code === 'KeyA' || code === 'KeyD') {
      const last = this.lastTap[code] ?? -1e9;
      if (t - last < 230) out.push({ k: 'act', act: code === 'KeyD' ? ACT.DASH_R : ACT.DASH_L, t });
      this.lastTap[code] = t;
    }
    if (code === 'KeyE') { out.push({ k: 'act', act: ACT.SLIP_R, t }); this.slipT = t; }
    if (code === 'KeyQ') { out.push({ k: 'act', act: ACT.SLIP_L, t }); this.slipT = t; }
    const s = STRIKE_KEYS[code];
    if (s) {
      const cmd = this.cmdFor(s);
      out.push({ k: 'strike', cmd, t });
      this.held = { code, t, heavy: false, charge: false };
    }
    return out;
  }

  keyup(code: string, t: number): GestureEvent[] {
    this.keys.delete(code);
    const out: GestureEvent[] = [];
    if (this.held && this.held.code === code) {
      if (this.held.charge) out.push({ k: 'charge', on: false });
      this.held = null;
    }
    void t;
    return out;
  }

  /** per frame: body state, and heavy/charge for a held strike key */
  frame(t: number): GestureEvent[] {
    const out: GestureEvent[] = [];
    const a = this.keys.has('KeyA'), d = this.keys.has('KeyD'), s = this.keys.has('KeyS');
    const walk = a === d ? 0 : d ? 100 : -100;
    out.push({ k: 'body', walk, hold: a || d || s, crouch: s });
    const q = this.keys.has('KeyQ'), e = this.keys.has('KeyE');
    if (q !== e && t - this.slipT >= this.circleMs) { out.push({ k: 'act', act: q ? ACT.SLIP_L : ACT.SLIP_R, t }); this.slipT = t; }
    const h = this.held;
    if (h && STRIKE_KEYS[h.code] !== 'tap' && STRIKE_KEYS[h.code] !== 'super') {
      if (!h.heavy && t - h.t >= this.heavyMs) { h.heavy = true; out.push({ k: 'refine', how: REFINE.HEAVY, t }); }
      if (!h.charge && t - h.t >= this.chargeMs) { h.charge = true; out.push({ k: 'charge', on: true }); }
    }
    return out;
  }

  private cmdFor(s: string): StrikeCmd {
    const band = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? BAND.HIGH : this.keys.has('KeyS') ? BAND.LOW : BAND.MID;
    const f = this.facing;
    switch (s) {
      case 'fwd': return { kind: SK.HORIZ, band, dir: f, speed: SPEED.NORMAL };
      case 'back': return { kind: SK.HORIZ, band, dir: -f, speed: SPEED.NORMAL };
      case 'right': return { kind: SK.HORIZ, band, dir: 1, speed: SPEED.NORMAL };
      case 'left': return { kind: SK.HORIZ, band, dir: -1, speed: SPEED.NORMAL };
      case 'up': return { kind: SK.UP, band: BAND.MID, dir: 1, speed: SPEED.NORMAL };
      case 'down': return { kind: SK.DOWN, band: BAND.MID, dir: 1, speed: SPEED.NORMAL };
      case 'hook': return { kind: SK.HOOK, band, dir: f, speed: SPEED.NORMAL };
      case 'super': return { kind: SK.SUPER, band: BAND.MID, dir: 1, speed: POWER.STRIKELIGHT };
      case 'spark': return { kind: SK.SUPER, band: BAND.MID, dir: 1, speed: POWER.SPARK };
      case 'storm': return { kind: SK.SUPER, band: BAND.MID, dir: 1, speed: POWER.STORM };
      default: return { kind: SK.TAP, band: BAND.MID, dir: 1, speed: SPEED.NORMAL };
    }
  }

  clear(): void { this.keys.clear(); this.held = null; }
}

// ---------------------------------------------------------------- gamepad
// Left stick moves (back guards, down crouches, a quick push up jumps). Right stick flicks are swipes: flick toward the
// opponent for a straight, up for rising, down for an overhead, back to grab; push it all the way and hold it for the
// heavy, keep holding to charge; roll it round while it's out for a hook. LB = high band, LT = low band.
// A jump, B dash (stick direction, forward by default; B again mid-dash for Flashstep or Fade), X jab, Y slip (left;
// with the stick right, right; held, it circles),
// RB STRIKELIGHT.
export interface PadState {
  lx: number; ly: number; rx: number; ry: number; // -1..1, y down positive (browser convention)
  a: boolean; b: boolean; x: boolean; y: boolean; lb: boolean; lt: boolean; rb: boolean; rt: boolean;
  up: boolean; down: boolean; left: boolean; right: boolean;
}

export class GamepadMapper {
  private prev: PadState | null = null;
  private rOut = false;
  private rFrames = 0;
  private rAng = 0;
  private rTurn = 0;
  private sentHeavy = false; private sentCharge = false; private sentHook = false;
  private slipT = -1e9;
  facing = 1;

  frame(p: PadState, t: number): GestureEvent[] {
    const out: GestureEvent[] = [];
    const q = this.prev;
    const pressed = (k: keyof PadState) => !!p[k] && !(q && q[k]);
    let lx = p.lx, ly = p.ly;
    if (p.left) lx = -1; if (p.right) lx = 1; if (p.up) ly = -1; if (p.down) ly = 1;
    const mag = Math.hypot(lx, ly);
    const crouch = ly > 0.55;
    const walk = Math.abs(lx) > 0.22 && !crouch ? Math.sign(lx) * Math.min(1, (Math.abs(lx) - 0.22) / 0.6) * 100 : 0;
    out.push({ k: 'body', walk, hold: mag > 0.22 || p.lb, crouch });
    // jump: the stick pushed up quickly, or A
    const wasUp = q ? Math.min(q.ly, q.up ? -1 : 0) < -0.6 : false;
    if ((ly < -0.6 && !wasUp) || pressed('a')) {
      out.push({ k: 'act', act: lx > 0.35 ? ACT.JUMP_R : lx < -0.35 ? ACT.JUMP_L : ACT.JUMP_UP, t });
    }
    if (pressed('b')) out.push({ k: 'act', act: (Math.abs(lx) > 0.3 ? Math.sign(lx) : this.facing) > 0 ? ACT.DASH_R : ACT.DASH_L, t });
    // Y slips; held, it keeps slipping round them, each step running on into the next
    if (pressed('y') || (p.y && t - this.slipT >= 180)) { out.push({ k: 'act', act: lx > 0.35 ? ACT.SLIP_R : ACT.SLIP_L, t }); this.slipT = t; }
    if (pressed('x')) out.push({ k: 'strike', cmd: { kind: SK.TAP, band: BAND.MID, dir: 1, speed: SPEED.NORMAL }, t });
    if (pressed('rb')) out.push({ k: 'strike', cmd: { kind: SK.SUPER, band: BAND.MID, dir: 1, speed: POWER.STRIKELIGHT }, t });
    if (pressed('lt')) out.push({ k: 'strike', cmd: { kind: SK.SUPER, band: BAND.MID, dir: 1, speed: POWER.SPARK }, t });
    if (pressed('rt')) out.push({ k: 'strike', cmd: { kind: SK.SUPER, band: BAND.MID, dir: 1, speed: POWER.STORM }, t });
    // right stick
    const rm = Math.hypot(p.rx, p.ry);
    if (!this.rOut && rm > 0.6) {
      this.rOut = true; this.rFrames = 0; this.rTurn = 0; this.sentHeavy = false; this.sentCharge = false; this.sentHook = false;
      this.rAng = Math.atan2(-p.ry, p.rx);
      const deg = this.rAng * 180 / Math.PI;
      const band = p.lb ? BAND.HIGH : p.lt ? BAND.LOW : BAND.MID;
      let cmd: StrikeCmd;
      if (deg >= 55 && deg <= 125) cmd = { kind: SK.UP, band: BAND.MID, dir: 1, speed: SPEED.NORMAL };
      else if (deg <= -55 && deg >= -125) cmd = { kind: SK.DOWN, band: BAND.MID, dir: 1, speed: SPEED.NORMAL };
      else cmd = { kind: SK.HORIZ, band, dir: p.rx >= 0 ? 1 : -1, speed: SPEED.NORMAL };
      out.push({ k: 'strike', cmd, t });
    } else if (this.rOut) {
      if (rm < 0.3) {
        if (this.sentCharge) out.push({ k: 'charge', on: false });
        this.rOut = false;
      } else {
        this.rFrames++;
        const a = Math.atan2(-p.ry, p.rx);
        let d = a - this.rAng;
        while (d > Math.PI) d -= 2 * Math.PI;
        while (d < -Math.PI) d += 2 * Math.PI;
        this.rTurn += d; this.rAng = a;
        if (!this.sentHook && Math.abs(this.rTurn) > 1.1) { this.sentHook = true; out.push({ k: 'refine', how: REFINE.HOOK, t }); }
        if (!this.sentHeavy && rm > 0.93 && this.rFrames >= 5) { this.sentHeavy = true; out.push({ k: 'refine', how: REFINE.HEAVY, t }); }
        if (!this.sentCharge && this.sentHeavy && this.rFrames >= 16) { this.sentCharge = true; out.push({ k: 'charge', on: true }); }
      }
    }
    this.prev = { ...p };
    return out;
  }
}
