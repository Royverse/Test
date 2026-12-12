// Frame pacing and dynamic resolution: how often a frame is drawn, how much time each frame says has passed, and how
// many pixels it draws. Pure logic (no DOM, no WebGL), so it is unit-tested in Node (tests/pacing.test.ts).
//
// - The time a frame advances by is the display's own interval, not the jittery gap between two rAF callbacks:
//   animation made for a varying frame time and shown at a fixed refresh is what reads as stutter at a steady frame
//   rate (Ladavac, "The Elusive Frame Timing", 2018). Measured gaps within 25% of a whole number of refreshes are
//   snapped to it (Glaiel, "How to make your game run at 60fps"), the error is kept and paid back so the game clock
//   never drifts from the wall clock (a 59.94 Hz panel), and a long gap (a tab switch, a load) resyncs instead of
//   making the fixed-step loop catch up in a burst (Fiedler, "Fix Your Timestep!").
// - A phone with a 90/120 Hz panel draws on every second vsync when the panel is a clean multiple of 60, the way the
//   Android Frame Pacing library picks a swap interval: an even 60 rather than an uneven 70 to 120, and half the GPU's
//   heat. A desktop draws at the panel's rate. A display that can't keep its rate gets a longer interval.
// - Dynamic resolution: the scene's render scale follows a smoothed frame time with hysteresis (drop fast, rise only
//   after a long calm, and back off if a rise didn't hold), with a floor, a cooldown between changes (a resize
//   reallocates the targets) and a panic drop, as Unreal's dynamic resolution does (budget, min/max screen percentage,
//   change threshold, minimum change period, a history, an over-budget frame count). When the scale has sat on its
//   floor and frames still miss, the quality steps down one notch at a time (thermal throttling: a phone a few
//   minutes into a session is slower than it was at the title screen; Android's ADPF guidance is to step settings down
//   one at a time, gently).

/** refresh rates panels actually have; an estimate within 5% of one is taken as it */
const RATES = [30, 48, 50, 60, 72, 75, 90, 100, 120, 144, 165, 240];

export class FramePacer {
  /** the display's refresh interval, seconds (an estimate, from the gaps between callbacks) */
  refresh = 1 / 60;
  /** draw on every n-th refresh */
  interval = 1;
  /** a cap on frames per second (0: none); a phone keeps 60 on a 120 Hz panel */
  cap: number;
  private hist = new Float64Array(48);
  private sorted = new Float64Array(48);
  private hn = 0;
  private hi = 0;
  private debt = 0;
  private lastDraw = -1;
  private sinceEstimate = 0;
  /** frames lately that came later than the interval asked for (a running share, 0..1) */
  late = 0;
  private lateHold = 0;
  private base = 1;
  private onTime = 0;

  constructor(cap = 0) { this.cap = cap; }

  /** the time (seconds) between drawn frames this pacer aims for */
  get target(): number { return this.refresh * this.interval; }

  /** forget the last frame (after a pause, a hidden tab, a load): the next frame advances one interval */
  resync(): void { this.lastDraw = -1; this.debt = 0; }

  /** rAF's callback at `nowMs`: whether to draw this one. Call every callback; draw only when it says so. */
  shouldDraw(nowMs: number): boolean {
    if (this.lastDraw < 0 || this.interval <= 1) return true;
    // a little early is still this frame's vsync (the callbacks jitter): half a refresh of slack
    return (nowMs - this.lastDraw) / 1000 >= this.target - this.refresh * 0.5;
  }

  /** how much time this drawn frame advances the game by, seconds; `rawMs` is the callback's timestamp */
  frame(nowMs: number): number {
    if (this.lastDraw < 0) { this.lastDraw = nowMs; return this.target; }
    const raw = (nowMs - this.lastDraw) / 1000;
    this.lastDraw = nowMs;
    if (raw <= 0) return 0;
    // a long gap is a hidden tab or a stall: start again from here, one frame on (no burst of catch-up steps)
    if (raw > 0.25) { this.debt = 0; return this.target; }
    this.observe(raw);
    // snap to a whole number of refreshes when close: the display shows frames on its own beat, not the CPU's
    const r = this.refresh;
    const k = Math.round(raw / r);
    let dt = raw;
    if (k >= 1 && k <= 8 && Math.abs(raw - k * r) < r * 0.25) dt = k * r;
    // keep what the snap took or gave, and pay it back when it adds to half a refresh, so game time keeps wall time
    this.debt += raw - dt;
    if (Math.abs(this.debt) > r * 0.5) { dt += this.debt; this.debt = 0; }
    // never more than four of the frames it aims for in one go: the rest is lost rather than replayed in a burst
    return Math.min(dt, this.target * 4, 0.1);
  }

  private observe(raw: number): void {
    const want = this.target;
    // late: the frame came a whole refresh or more after it should have
    const isLate = raw > want + this.refresh * 0.6 ? 1 : 0;
    this.late += (isLate - this.late) * 0.05; // about a second's memory at 60
    // the refresh estimate: from gaps that look like one refresh (a drawn frame every n refreshes counts as n)
    const one = raw / this.interval;
    if (one > 1 / 260 && one < 1 / 25) {
      this.hist[this.hi] = one; this.hi = (this.hi + 1) % this.hist.length; this.hn = Math.min(this.hn + 1, this.hist.length);
    }
    if (++this.sinceEstimate >= 24 && this.hn >= 16) { this.sinceEstimate = 0; this.estimate(); }
    // a display that can't keep its rate: draw on every other refresh rather than miss one in three (only above 50 fps)
    if (this.lateHold > 0) this.lateHold--;
    else if (this.late > 0.3 && this.refresh * (this.interval + 1) <= 1 / 50) { this.interval++; this.late = 0; this.lateHold = 240; this.onTime = 0; }
    // and back up after a long calm (the load that slowed it may have been a moment's)
    this.onTime = this.late < 0.02 ? this.onTime + raw : 0;
    if (this.interval > this.base && this.onTime > 20) { this.interval--; this.onTime = 0; this.lateHold = 240; }
  }

  private estimate(): void {
    // the median of recent gaps (each already divided by the frames drawn per gap): a callback's jitter goes both
    // ways and cancels; missed frames would only lengthen it, and they are not most frames
    const a = this.sorted;
    for (let i = 0; i < this.hn; i++) a[i] = this.hist[i];
    const m = a.subarray(0, this.hn).sort()[this.hn >> 1];
    let hz = 1 / m;
    for (const r of RATES) if (Math.abs(hz - r) / r < 0.05) { hz = r; break; }
    const refresh = 1 / hz;
    if (Math.abs(refresh - this.refresh) / this.refresh > 0.02) {
      this.refresh = refresh;
      this.pickInterval();
    }
  }

  /** the swap interval: every refresh, unless a cap asks for fewer and the panel divides evenly into it */
  pickInterval(): void {
    let n = 1;
    if (this.cap > 0) {
      const hz = 1 / this.refresh;
      // 120 -> 60, 144 -> 72, 240 -> 60; 90 stays 90 (45 is too few), 60 stays 60
      while (hz / (n + 1) >= this.cap * 0.95) n++;
    }
    this.interval = this.base = n;
    this.late = 0;
  }
}

export interface DynResOpts {
  /** lowest render scale (a share of the tier's pixel ratio) */
  min: number;
  /** seconds between two changes at least */
  cooldown: number;
  /** each step, as a factor on the scale */
  step: number;
}

/** what the controller asks for: a new scale, or one notch of quality down (once the scale is at its floor) */
export type DynResAction = { kind: 'scale'; scale: number } | { kind: 'stepDown' } | null;

export class DynRes {
  scale = 1;
  /** the smoothed frame time, as a share of the target (1: on time) */
  load = 1;
  /** the smoothed CPU time a frame takes (our own code and the draw calls' submission), as a share of the target */
  cpu = 0;
  private sinceChange = 0;
  private calm = 0;
  private hot = 0;
  private floorHot = 0;
  private probeWait = 6;
  private probing = 0;
  private skip = 0;
  stepsDown = 0;
  maxStepsDown = 3;
  opts: DynResOpts;

  constructor(opts: Partial<DynResOpts> = {}) {
    this.opts = { min: 0.6, cooldown: 1.2, step: 0.88, ...opts };
  }

  /** after a resize or a stall the next few frames say nothing about the steady cost */
  settle(frames = 3): void { this.skip = Math.max(this.skip, frames); }

  /** one drawn frame: `frameS` the time since the last drawn frame, `cpuS` the time our draw took, `targetS` the
   *  frame time aimed for */
  update(frameS: number, cpuS: number, targetS: number): DynResAction {
    this.sinceChange += frameS;
    if (this.skip > 0) { this.skip--; return null; }
    const ratio = Math.min(3, frameS / targetS);
    // a short history: fast enough to catch a slowdown in half a second, slow enough to ignore one late frame
    this.load += (ratio - this.load) * 0.12;
    this.cpu += (Math.min(3, cpuS / targetS) - this.cpu) * 0.12;
    const over = this.load > 1.12;
    this.hot = over ? this.hot + frameS : 0;
    // time spent over budget with the scale already on its floor (it decays when frames are on time again)
    this.floorHot = over && this.scale <= this.opts.min + 1e-3 ? this.floorHot + frameS : Math.max(0, this.floorHot - frameS * 0.5);
    this.calm = this.load < 1.04 ? this.calm + frameS : 0;
    // a rise that didn't hold: back where it was, and wait longer before the next try
    if (this.probing > 0) {
      this.probing -= frameS;
      if (over && this.hot > 0.3) {
        this.probing = 0;
        this.probeWait = Math.min(60, this.probeWait * 2);
        return this.set(this.scale * this.opts.step, true);
      }
    }
    if (this.sinceChange < this.opts.cooldown) return null;
    // panic: half the frames are missing, drop two steps at once
    if (this.load > 1.5 && this.hot > 0.25) return this.down(2);
    if (this.hot > 0.5) return this.down(1);
    if (this.calm > this.probeWait && this.scale < 1) {
      this.probing = 2;
      return this.set(Math.min(1, this.scale / this.opts.step), true);
    }
    return null;
  }

  private down(n: number): DynResAction {
    // CPU-bound (our own work is most of the frame): fewer pixels won't help, so don't spend the picture on it
    if (this.cpu > 0.85) return null;
    const min = this.opts.min;
    if (this.scale > min + 1e-3) return this.set(Math.max(min, this.scale * Math.pow(this.opts.step, n)), true);
    // already at the floor and still missing for seconds: the device is slower than it was (heat), a notch down
    if (this.floorHot > 4 && this.stepsDown < this.maxStepsDown) {
      this.floorHot = 0; this.hot = 0; this.sinceChange = 0; this.stepsDown++;
      this.settle(6);
      return { kind: 'stepDown' };
    }
    return null;
  }

  private set(scale: number, reset: boolean): DynResAction {
    const s = Math.round(Math.min(1, Math.max(this.opts.min, scale)) * 1000) / 1000;
    if (Math.abs(s - this.scale) < 0.02) return null; // too small a change to pay a resize for
    this.scale = s;
    if (reset) { this.sinceChange = 0; this.hot = 0; this.calm = 0; this.load = 1; }
    this.settle(3);
    return { kind: 'scale', scale: s };
  }
}
