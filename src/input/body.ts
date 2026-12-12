// The left thumb: the body. A trackpad, not a joystick. DOM-free.
//
//   finger down, still           guard (standing)
//   slide (any speed)            walk 1:1 with the thumb's own speed; stops the moment the thumb stops
//   slide down below the anchor  crouch (crouch guard while the finger is down)
//   flick up / up-fwd / up-back  jump that way
//   flick forward / back         dash / backdash
//   flick down-left / down-right slip left / right (the way the view turns); straight down slips left
//   lift                         neutral: no guard
//   flick, flick, flick down-L/R the slips run on into each other: a circle round them
// A flick that comes straight back the other way within returnMs of the last one is the thumb going home, not a new
// action: flicking down to slip and back up would otherwise jump, and a dash's return stroke would backdash.
// A flick is fast AND far over a short window; after one the anchor moves to where the thumb landed, so the flick's own
// travel never reads as a crouch or a walk.
import { ACT } from '../sim/types';
import type { GestureEvent } from './frame';

export interface BodyCfg {
  flickPx: number;
  flickPxMs: number;
  flickWindowMs: number;
  rearmPxMs: number;
  crouchPx: number;
  walkFullPxPerFrame: number;
  walkWindowMs: number;
  /** a flick back the way the last one came, this soon after it, is the thumb's return stroke */
  returnMs: number;
}

export function bodyConfig(screenH: number): BodyCfg {
  const u = Math.max(0.75, Math.min(2.2, screenH / 390));
  return {
    flickPx: 30 * u,
    flickPxMs: 0.42 * u,
    flickWindowMs: 70,
    rearmPxMs: 0.3 * u,
    crouchPx: 26 * u,
    walkFullPxPerFrame: 2.4 * u,
    walkWindowMs: 66,
    returnMs: 180,
  };
}

interface S { x: number; y: number; t: number }

export class BodyStick {
  cfg: BodyCfg;
  down_ = false;
  private ax = 0; private ay = 0; // anchor
  private s: S[] = [];
  private armed = true;
  private crouching = false;
  /** for the overlay: where the thumb is, and its recent trail */
  trail: S[] = [];
  lastAct = 0; lastActT = -1e9;
  private lastDx = 0; private lastDy = 0;
  /** where the thumb came down (or last landed a flick): SKYBREAK reads the thumb as a stick from here */
  ox = 0; oy = 0;

  constructor(cfg: BodyCfg) { this.cfg = cfg; }

  down(x: number, y: number, t: number): GestureEvent[] {
    this.down_ = true; this.ax = x; this.ay = y; this.ox = x; this.oy = y; this.s = [{ x, y, t }]; this.armed = true; this.crouching = false;
    this.trail = [{ x, y, t }];
    return [];
  }

  move(x: number, y: number, t: number): GestureEvent[] {
    if (!this.down_) return [];
    this.s.push({ x, y, t });
    this.trail.push({ x, y, t });
    while (this.s.length > 2 && t - this.s[0].t > 200) this.s.shift();
    if (this.trail.length > 120) this.trail.shift();
    const c = this.cfg;
    // the window for a flick
    let i = this.s.length - 1;
    while (i > 0 && t - this.s[i - 1].t <= c.flickWindowMs) i--;
    const a = this.s[i];
    const dx = x - a.x, dy = y - a.y, d = Math.hypot(dx, dy), dt = Math.max(1, t - a.t);
    const v = d / dt;
    const out: GestureEvent[] = [];
    if (this.armed && d >= c.flickPx && v >= c.flickPxMs) {
      const back = t - this.lastActT < c.returnMs && dx * this.lastDx + dy * this.lastDy < -0.7 * d * Math.hypot(this.lastDx, this.lastDy);
      this.armed = false;
      this.ax = x; this.ay = y; this.ox = x; this.oy = y; this.crouching = false;
      this.s = [{ x, y, t }];
      if (back) { this.lastActT = -1e9; return out; } // the thumb going home: re-anchored, nothing sent
      const act = flickAct(dx, dy);
      this.lastAct = act; this.lastActT = t; this.lastDx = dx; this.lastDy = dy;
      out.push({ k: 'act', act, t });
      return out;
    }
    if (!this.armed) {
      // re-arm once the thumb has slowed down
      const recent = this.s.length >= 2 ? this.s[this.s.length - 2] : a;
      const rv = Math.hypot(x - recent.x, y - recent.y) / Math.max(1, t - recent.t);
      if (rv < c.rearmPxMs) this.armed = true;
    }
    // the anchor rises with the thumb (so a later slide down from up there still crouches)
    if (y < this.ay) this.ay = y;
    return out;
  }

  up(t: number): GestureEvent[] {
    void t;
    this.down_ = false;
    this.crouching = false;
    this.s = [];
    return [];
  }

  /** The body's state for the frame at time t (call once per simulation frame). */
  state(t: number): GestureEvent {
    if (!this.down_) return { k: 'body', walk: 0, hold: false, crouch: false };
    const c = this.cfg;
    // thumb velocity over the last few tens of ms: the fighter walks at the thumb's speed, and stops when it stops
    const s = this.s;
    let walk = 0;
    if (s.length >= 2) {
      const last = s[s.length - 1];
      let j = s.length - 1;
      while (j > 0 && last.t - s[j - 1].t <= c.walkWindowMs) j--;
      const first = s[j];
      // a thumb that hasn't reported for a while is still
      const span = Math.max(16, t - first.t);
      const vx = (last.x - first.x) / span; // px per ms
      // a resting thumb jitters by a pixel or so: that is not a step
      const raw = vx * (1000 / 60);
      const dead = 0.6 * c.walkFullPxPerFrame / 2.4;
      const perFrame = Math.sign(raw) * Math.max(0, Math.abs(raw) - dead);
      walk = Math.max(-1, Math.min(1, perFrame / c.walkFullPxPerFrame)) * 100;
      if (Math.abs(walk) < 4) walk = 0;
    }
    const last = s.length ? s[s.length - 1] : { x: this.ax, y: this.ay, t };
    const below = last.y - this.ay;
    if (!this.crouching && below > c.crouchPx) this.crouching = true;
    else if (this.crouching && below < c.crouchPx * 0.5) this.crouching = false;
    return { k: 'body', walk: this.crouching ? 0 : walk, hold: true, crouch: this.crouching };
  }

  get anchor(): { x: number; y: number } { return { x: this.ax, y: this.ay }; }
}

/** Eight ways a flick can go, on the screen (y down). */
export function flickAct(dx: number, dy: number): number {
  const a = Math.atan2(-dy, dx) * 180 / Math.PI; // up is +90
  if (a >= 67.5 && a <= 112.5) return ACT.JUMP_UP;
  if (a > 22.5 && a < 67.5) return ACT.JUMP_R;
  if (a > 112.5 && a < 157.5) return ACT.JUMP_L;
  if (a >= -22.5 && a <= 22.5) return ACT.DASH_R;
  if (a >= 157.5 || a <= -157.5) return ACT.DASH_L;
  // anything downward: down-right slips right, the rest (straight down included) left
  return a > -80 ? ACT.SLIP_R : ACT.SLIP_L;
}
