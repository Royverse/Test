// The right thumb: strokes become strikes. DOM-free (tests feed it synthetic and recorded strokes).
//
// Commit, then refine:
//   1. As soon as the stroke has gone COMMIT px in a stable direction, the strike fires: direction (toward / away /
//      up / down), band (which third of the screen it is crossing) and speed (how fast it got there).
//   2. The rest of the stroke shapes the strike during its startup: going on past HEAVY px upgrades it to the heavy
//      version, bending more than HOOK degrees turns it into a hook, and holding still at the end charges it.
//   3. A tap (short and quick) is a jab, and so is a press held still before any swipe.
//   4. A bolt (a zigzag: two sharp corners in one stroke) calls STRIKELIGHT. The sim only answers it with full Light,
//      and it cancels whatever the first part of the stroke started.
// Every one of those is its own event on its own frame, so a replay or a rollback re-runs exactly what was drawn.
import { BAND, REFINE, SK, SPEED, type StrikeCmd } from '../sim/types';
import type { GestureEvent } from './frame';

export interface StrokeCfg {
  commitPx: number;
  tapPx: number;
  tapMs: number;
  pressMs: number;
  heavyPx: number;
  hookDeg: number;
  reverseDeg: number;
  boltDeg: number;
  boltSpanPx: number;
  stableDeg: number;
  fastPxMs: number;
  slowPxMs: number;
  chargeStillMs: number;
  chargeStillPx: number;
  screenH: number;
}

/** Thresholds for a screen. Phone landscape is about 390 CSS px tall: that is the 1.0 of the scale. */
export function strokeConfig(screenH: number): StrokeCfg {
  const u = Math.max(0.75, Math.min(2.2, screenH / 390));
  return {
    commitPx: 16 * u,
    tapPx: 11 * u,
    tapMs: 260,
    pressMs: 150,
    heavyPx: 74 * u,
    hookDeg: 48,
    reverseDeg: 115,
    boltDeg: 95,
    boltSpanPx: 34 * u,
    stableDeg: 32,
    fastPxMs: 1.15 * u,
    slowPxMs: 0.3 * u,
    chargeStillMs: 110,
    chargeStillPx: 6 * u,
    screenH,
  };
}

export interface Pt { x: number; y: number; t: number }

/** What the overlay needs to draw the stroke and colour it by what it became. */
export interface StrokeInfo {
  pts: Pt[];
  cmd: StrikeCmd | null;
  heavy: boolean;
  hook: boolean;
  charging: boolean;
  committedAt: number; // index into pts where it fired
  level: 'high' | 'mid' | 'low' | 'overhead' | 'throw' | 'jab' | 'super' | null;
}

const DEG = 180 / Math.PI;

export class StrikeStroke {
  cfg: StrokeCfg;
  info: StrokeInfo = { pts: [], cmd: null, heavy: false, hook: false, charging: false, committedAt: -1, level: null };
  private state: 'idle' | 'pending' | 'committed' = 'idle';
  private turn = 0; // accumulated signed turning since commit (degrees)
  private segX = 0; private segY = 0; private segFrom = 0;
  private commitDirX = 0; private commitDirY = 0;
  private reversed = false;
  /** recent turns along the path, for corners; corners found so far */
  private bend: { a: number; l: number }[] = [];
  private corners = 0;
  private stillSince = 0; private stillX = 0; private stillY = 0;
  /** where the stroke is now, for clients that need it */
  constructor(cfg: StrokeCfg) { this.cfg = cfg; }

  get active(): boolean { return this.state !== 'idle'; }

  down(x: number, y: number, t: number): GestureEvent[] {
    this.state = 'pending';
    this.info = { pts: [{ x, y, t }], cmd: null, heavy: false, hook: false, charging: false, committedAt: -1, level: null };
    this.turn = 0; this.segFrom = 0; this.segX = 0; this.segY = 0; this.reversed = false;
    this.bend = []; this.corners = 0;
    this.stillSince = t; this.stillX = x; this.stillY = y;
    return [];
  }

  move(x: number, y: number, t: number): GestureEvent[] {
    if (this.state === 'idle') return [];
    const pts = this.info.pts;
    pts.push({ x, y, t });
    if (pts.length > 400) pts.splice(1, 1);
    const out: GestureEvent[] = [];
    const c = this.cfg;
    const p0 = pts[0];
    if (Math.hypot(x - this.stillX, y - this.stillY) > c.chargeStillPx) {
      this.stillSince = t; this.stillX = x; this.stillY = y;
      if (this.info.charging) { this.info.charging = false; out.push({ k: 'charge', on: false }); }
    }
    if (this.state === 'pending') {
      const dx = x - p0.x, dy = y - p0.y, d = Math.hypot(dx, dy);
      if (d >= c.commitPx && this.stable()) out.push(...this.commit(dx, dy, t));
      return out;
    }
    // committed: watch length, bend and reversal
    const dx = x - p0.x, dy = y - p0.y;
    const d = Math.hypot(dx, dy);
    if (!this.info.heavy && d >= c.heavyPx && !this.reversed) {
      this.info.heavy = true;
      out.push({ k: 'refine', how: REFINE.HEAVY, t });
    }
    this.trackTurn(out, t);
    return out;
  }

  /** Called every frame while the finger is down: a still finger sends no events, but can still charge or press. */
  tick(t: number): GestureEvent[] {
    if (this.state === 'idle') return [];
    const c = this.cfg;
    const out: GestureEvent[] = [];
    if (this.state === 'pending') {
      const p0 = this.info.pts[0], p = this.info.pts[this.info.pts.length - 1];
      if (t - p0.t >= c.pressMs && Math.hypot(p.x - p0.x, p.y - p0.y) < c.tapPx * 0.7) {
        out.push(...this.fireTap(t));
      }
      return out;
    }
    if (this.state === 'committed' && !this.info.charging && this.info.cmd && this.info.cmd.kind !== SK.TAP &&
      t - this.stillSince >= c.chargeStillMs) {
      this.info.charging = true;
      out.push({ k: 'charge', on: true });
    }
    return out;
  }

  up(x: number, y: number, t: number): GestureEvent[] {
    if (this.state === 'idle') return [];
    const out = this.move(x, y, t);
    if (this.state === 'committed') this.trackTurn(out, t, true);
    const c = this.cfg;
    if (this.state === 'pending') {
      const p0 = this.info.pts[0];
      const dx = x - p0.x, dy = y - p0.y, d = Math.hypot(dx, dy);
      if (d < c.tapPx && t - p0.t <= c.tapMs) out.push(...this.fireTap(t));
      else if (d >= c.commitPx * 0.7) out.push(...this.commit(dx, dy, t));
    }
    if (this.info.charging) { this.info.charging = false; out.push({ k: 'charge', on: false }); }
    this.state = 'idle';
    return out;
  }

  cancel(): GestureEvent[] {
    const out: GestureEvent[] = [];
    if (this.info.charging) out.push({ k: 'charge', on: false });
    this.state = 'idle';
    return out;
  }

  // -------------------------------------------------------------- internals
  /** the direction is stable: the latest few px point the same way as the whole stroke so far */
  private stable(): boolean {
    const pts = this.info.pts, n = pts.length;
    if (n < 3) return true; // two samples: nothing to disagree with
    const p0 = pts[0], p = pts[n - 1];
    const back = this.cfg.commitPx * 0.45;
    let j = n - 2;
    while (j > 0 && Math.hypot(p.x - pts[j].x, p.y - pts[j].y) < back) j--;
    const ax = p.x - p0.x, ay = p.y - p0.y, bx = p.x - pts[j].x, by = p.y - pts[j].y;
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    if (lb < 1e-6) return true;
    const cos = (ax * bx + ay * by) / (la * lb);
    return cos >= Math.cos(this.cfg.stableDeg / DEG);
  }

  private fireTap(t: number): GestureEvent[] {
    const cmd: StrikeCmd = { kind: SK.TAP, band: BAND.MID, dir: 1, speed: SPEED.NORMAL };
    this.info.cmd = cmd; this.info.level = 'jab'; this.info.committedAt = this.info.pts.length - 1;
    this.state = 'committed';
    return [{ k: 'strike', cmd, t }];
  }

  private commit(dx: number, dy: number, t: number): GestureEvent[] {
    const c = this.cfg;
    const pts = this.info.pts;
    const ang = Math.atan2(-dy, dx) * DEG; // screen up is +
    let kind: number;
    let dir = dx >= 0 ? 1 : -1;
    if (ang >= 55 && ang <= 125) kind = SK.UP;
    else if (ang <= -55 && ang >= -125) kind = SK.DOWN;
    else kind = SK.HORIZ;
    // band: the third of the screen the stroke is crossing (its mean height so far)
    let my = 0;
    for (const p of pts) my += p.y;
    my /= pts.length;
    const f = my / c.screenH;
    const band = f < 1 / 3 ? BAND.HIGH : f < 2 / 3 ? BAND.MID : BAND.LOW;
    const dt = Math.max(1, t - pts[0].t);
    const v = Math.hypot(dx, dy) / dt;
    const speed = v >= c.fastPxMs ? SPEED.FAST : v <= c.slowPxMs ? SPEED.SLOW : SPEED.NORMAL;
    if (kind !== SK.HORIZ) dir = 1;
    const cmd: StrikeCmd = { kind, band: kind === SK.HORIZ ? band : BAND.MID, dir, speed };
    this.info.cmd = cmd;
    this.info.committedAt = pts.length - 1;
    this.info.level = kind === SK.UP ? 'mid' : kind === SK.DOWN ? 'overhead' : band === BAND.HIGH ? 'high' : band === BAND.LOW ? 'low' : 'mid';
    this.state = 'committed';
    const l = Math.hypot(dx, dy);
    this.commitDirX = dx / l; this.commitDirY = dy / l;
    this.segFrom = pts.length - 1;
    this.segX = this.commitDirX; this.segY = this.commitDirY;
    const out: GestureEvent[] = [{ k: 'strike', cmd, t }];
    // a stroke that was already long when it committed (a slow, deliberate sweep released late) is heavy at once
    if (l >= c.heavyPx) { this.info.heavy = true; out.push({ k: 'refine', how: REFINE.HEAVY, t }); }
    return out;
  }

  private trackTurn(out: GestureEvent[], t: number, final = false): void {
    const pts = this.info.pts, n = pts.length;
    const p = pts[n - 1], q = pts[this.segFrom];
    const sx = p.x - q.x, sy = p.y - q.y, sl = Math.hypot(sx, sy);
    if (sl < this.cfg.commitPx * (final ? 0.2 : 0.4)) return;
    const nx = sx / sl, ny = sy / sl;
    const cross = this.segX * ny - this.segY * nx, dot = this.segX * nx + this.segY * ny;
    const a = Math.atan2(cross, dot) * DEG;
    this.segFrom = n - 1; this.segX = nx; this.segY = ny;
    // a corner is a sharp turn over a short stretch of path; the second one makes the stroke a bolt
    this.bend.push({ a, l: sl });
    let len = 0;
    for (const b of this.bend) len += b.l;
    while (this.bend.length > 1 && len - this.bend[0].l >= this.cfg.boltSpanPx) len -= this.bend.shift()!.l;
    let sum = 0;
    for (const b of this.bend) sum += b.a;
    if (Math.abs(sum) >= this.cfg.boltDeg) {
      this.bend = [];
      if (++this.corners === 2 && this.info.level !== 'super') {
        this.info.level = 'super';
        out.push({ k: 'strike', cmd: { kind: SK.SUPER, band: BAND.MID, dir: 1, speed: SPEED.NORMAL }, t });
      }
    }
    if (Math.abs(a) >= this.cfg.reverseDeg) {
      if (!this.reversed) { this.reversed = true; out.push({ k: 'refine', how: REFINE.FEINT, t }); }
      return;
    }
    this.turn += a;
    if (!this.info.hook && !this.reversed && Math.abs(this.turn) >= this.cfg.hookDeg) {
      this.info.hook = true;
      if (this.info.cmd && this.info.cmd.kind !== SK.TAP && this.info.level !== 'super') {
        this.info.level = this.info.cmd.kind === SK.DOWN ? 'high' : this.info.level === 'overhead' ? 'high' : this.info.level;
        out.push({ k: 'refine', how: REFINE.HOOK, t });
      }
    }
  }
}
