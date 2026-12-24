// Two thumbs on the glass. The left 40% of the screen is the body (a trackpad), the right 60% draws strikes. Every
// touch belongs to the zone it started in for its whole life, so a strike that sweeps across the middle stays a
// strike. The overlay answers each thumb at once: the body's anchor and travel, and the stroke itself, drawn as it
// goes and coloured by what it became (cyan high, magenta mid, amber low, white overhead), thicker once it's heavy.
//
// The phone pass (docs/research/ui.md): every touch-down is answered the same frame with a contact ring; the power
// buttons are hit-tested here, with a target of at least 52 CSS px however small they're drawn (WCAG 2.5.5, Material's
// 48 dp, Apple's 44 pt), and they fire as the thumb lifts (or after a short still hold), so a swipe that happens to start
// on one is still a strike and a thumb that slides off cancels it (Apple: "help people recover from mistakes"); the
// hints sit inside the safe area; vibration is shaped into short clear pulses (Android's haptics principles) and never
// lets a small tick cut off a bigger one; a demonstration thumb can play a gesture for the first-steps drill.
import { BodyStick, bodyConfig } from '../input/body';
import { StrikeStroke, strokeConfig, type Pt } from '../input/strike';
import type { GestureEvent } from '../input/frame';

const LEVEL_CSS: Record<string, string> = {
  high: '56,228,255', mid: '255,79,216', low: '255,181,52', overhead: '255,255,255', throw: '140,255,90', jab: '220,230,255',
  super: '255,244,200',
};

interface Ghost { pts: Pt[]; col: string; heavy: boolean; t: number; commit: number }

/** a button drawn by the HUD whose touches the touch layer takes (so it can tell a tap on it from a swipe across it) */
export interface TouchButton {
  el: HTMLElement;
  /** shown and usable right now */
  live: () => boolean;
  fire: () => void;
}

/** a gesture the overlay plays as a ghost thumb (the first-steps drill): points across its zone, 0..1 each way */
export interface DemoGesture { zone: 'body' | 'strike'; path: [number, number][]; ms: number; hold?: number }

/** Vibration shaped the way Android's haptics principles ask: clear, short pulses (a keyclick is 10-20 ms; long
 *  one-shots ring and feel buzzy), a few beats at most, never ending on a pause. With reduced motion asked for, softer and
 *  shorter still. Pure: tested in tests/ui.test.ts. */
export function shapeHaptic(p: number | number[], reduced: boolean): number[] {
  const arr = typeof p === 'number' ? [p] : p;
  const maxOn = reduced ? 30 : 50, beats = reduced ? 3 : 5, k = reduced ? 0.7 : 1;
  const out: number[] = [];
  for (let i = 0; i < arr.length && i < beats; i++) {
    const v = Math.max(0, Math.round(arr[i]));
    out.push(i % 2 === 0 ? Math.min(maxOn, Math.round(v * k)) : Math.min(120, v));
  }
  if (out.length % 2 === 0) out.pop();
  return out.filter((v, i) => i % 2 === 1 || v > 0).length ? out : [];
}
/** how much a shaped pattern buzzes (ms on) and how long it runs (ms) */
export function hapticSpan(p: number[]): { on: number; ms: number } {
  let on = 0, ms = 0;
  p.forEach((v, i) => { ms += v; if (i % 2 === 0) on += v; });
  return { on, ms };
}

/** the safe area's insets in CSS px (notches, rounded corners, the home bar), read through a probe element */
export function readInsets(): { l: number; r: number; t: number; b: number } {
  if (typeof document === 'undefined') return { l: 0, r: 0, t: 0, b: 0 };
  const d = document.createElement('div');
  d.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)';
  document.body.append(d);
  const cs = getComputedStyle(d);
  const r = { l: parseFloat(cs.paddingLeft) || 0, r: parseFloat(cs.paddingRight) || 0, t: parseFloat(cs.paddingTop) || 0, b: parseFloat(cs.paddingBottom) || 0 };
  d.remove();
  return r;
}

const reduceMQ = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
/** the player asked their phone for less motion */
export const reducedMotion = (): boolean => !!reduceMQ?.matches;

export class TouchControls {
  canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  body: BodyStick;
  stroke: StrikeStroke;
  private zone = new Map<number, 'body' | 'strike'>();
  private ghosts: Ghost[] = [];
  private bodyFade = 0;
  private dpr = 1;
  enabled = false;
  /** shown until the player has used both thumbs a few times */
  hints = 1;
  /** SKYBREAK: the left thumb is a stick, so its hint (and its overlay) says so */
  skyHints = false;
  /** playing on a keyboard (a desktop, or keys pressed): the hints name the keys instead of the thumbs */
  keyHints = false;
  private keyUses = 0;
  /** a key pressed in a fight: after a few dozen the key hints have done their job */
  keyUsed(): void { if (++this.keyUses > 40) this.hints = Math.max(0, this.hints - 0.02); }
  /** the stick's reach (SKYBREAK), CSS px */
  stickR = 52;
  private uses = 0;
  onEvents: (ev: GestureEvent[]) => void = () => {};
  onFirstTouch: () => void = () => {};
  split = 0.4;
  /** the HUD's buttons (Spark, Storm, STRIKELIGHT): see TouchButton */
  buttons: TouchButton[] = [];
  /** the drill's demonstration, or nothing; a new one starts from its beginning */
  private demoG: DemoGesture | null = null;
  get demo(): DemoGesture | null { return this.demoG; }
  set demo(d: DemoGesture | null) { if (d !== this.demoG) this.demoT = 0; this.demoG = d; }
  private demoT = 0;
  private held = new Map<number, { b: TouchButton; x: number; y: number; t: number; t0: number; fired: boolean }>();
  /** touch-downs answered at once: a ring that opens where the thumb landed */
  private contacts: { x: number; y: number; age: number; col: string }[] = [];
  private inset = { l: 0, r: 0, t: 0, b: 0 };

  constructor(parent: HTMLElement) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'touch-layer';
    parent.append(this.canvas);
    this.g = this.canvas.getContext('2d')!;
    this.body = new BodyStick(bodyConfig(innerHeight));
    this.stroke = new StrikeStroke(strokeConfig(innerHeight));
    const opts = { passive: false } as AddEventListenerOptions;
    this.canvas.addEventListener('pointerdown', (e) => this.down(e), opts);
    this.canvas.addEventListener('pointermove', (e) => this.move(e), opts);
    this.canvas.addEventListener('pointerup', (e) => this.up(e), opts);
    this.canvas.addEventListener('pointercancel', (e) => this.up(e), opts);
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.resize();
  }

  resize(): void {
    this.dpr = Math.min(2, devicePixelRatio || 1);
    this.canvas.width = Math.round(innerWidth * this.dpr);
    this.canvas.height = Math.round(innerHeight * this.dpr);
    this.body.cfg = bodyConfig(innerHeight);
    this.stroke.cfg = strokeConfig(innerHeight);
    this.inset = readInsets();
  }

  /** a button's hit circle: its drawn circle and 10 px round it, never under 26 px radius (52 px across) */
  static hitRadius(drawnW: number): number { return Math.max(26, drawnW / 2 + 10); }

  private buttonAt(x: number, y: number): TouchButton | null {
    let best: TouchButton | null = null, bd = Infinity;
    for (const b of this.buttons) {
      if (!b.live()) continue;
      const r = b.el.getBoundingClientRect();
      if (!r.width) continue;
      const d = Math.hypot(x - (r.left + r.width / 2), y - (r.top + r.height / 2));
      if (d <= TouchControls.hitRadius(r.width) && d < bd) { best = b; bd = d; }
    }
    return best;
  }

  private down(e: PointerEvent): void {
    if (!this.enabled) return;
    e.preventDefault();
    this.onFirstTouch();
    try { this.canvas.setPointerCapture(e.pointerId); } catch { /* fine */ }
    const b = this.buttonAt(e.clientX, e.clientY);
    if (b) {
      // a power button: it fires as the thumb lifts, or once it has rested on it a moment; a slide becomes a strike
      this.held.set(e.pointerId, { b, x: e.clientX, y: e.clientY, t: e.timeStamp, t0: performance.now(), fired: false });
      b.el.classList.add('press');
      this.haptic(8);
      return;
    }
    this.begin(e.pointerId, e.clientX, e.clientY, e.timeStamp);
  }

  /** a thumb starts in its zone (from a touch-down, or a slide off a power button) */
  private begin(id: number, x: number, y: number, t: number): void {
    const z = x < innerWidth * this.split ? 'body' : 'strike';
    // one thumb per zone: a second finger in the same zone takes over from the first
    for (const [pid, zz] of this.zone) if (zz === z) { this.zone.delete(pid); if (z === 'strike') this.onEvents(this.stroke.cancel()); }
    this.zone.set(id, z);
    if (z === 'body') this.onEvents(this.body.down(x, y, t));
    else this.onEvents(this.stroke.down(x, y, t));
    if (z === 'strike') this.contacts.push({ x, y, age: 0, col: '230,236,255' });
    if (this.contacts.length > 6) this.contacts.shift();
    this.uses++;
    if (this.uses > 8) this.hints = Math.max(0, this.hints - 0.25);
  }

  private release(id: number, fire: boolean): void {
    const h = this.held.get(id);
    if (!h) return;
    this.held.delete(id);
    h.b.el.classList.remove('press');
    if (fire && !h.fired && h.b.live()) { h.fired = true; h.b.fire(); }
  }

  private move(e: PointerEvent): void {
    const h = this.held.get(e.pointerId);
    if (h) {
      e.preventDefault();
      // past a strike's commit distance (and a half) it was never a press: it's a swipe that started on the button
      if (!h.fired && Math.hypot(e.clientX - h.x, e.clientY - h.y) > this.stroke.cfg.commitPx * 1.5) {
        this.release(e.pointerId, false);
        this.begin(e.pointerId, h.x, h.y, h.t);
      } else return;
    }
    const z = this.zone.get(e.pointerId);
    if (!z) return;
    e.preventDefault();
    // coalesced events: every sample the screen took, not just one per frame (strokes are fast)
    const list = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    const evs = list.length ? list : [e];
    for (const c of evs) {
      const t = c.timeStamp || e.timeStamp;
      if (z === 'body') this.onEvents(this.body.move(c.clientX, c.clientY, t));
      else {
        const before = this.stroke.info.cmd, wasBolt = this.stroke.info.level === 'super';
        this.onEvents(this.stroke.move(c.clientX, c.clientY, t));
        if (!before && this.stroke.info.cmd) this.haptic(6);
        if (!wasBolt && this.stroke.info.level === 'super') this.haptic([12, 30, 22]);
      }
    }
  }

  private up(e: PointerEvent): void {
    if (this.held.has(e.pointerId)) { e.preventDefault(); this.release(e.pointerId, e.type === 'pointerup'); return; }
    const z = this.zone.get(e.pointerId);
    if (!z) return;
    e.preventDefault();
    this.zone.delete(e.pointerId);
    const t = e.timeStamp;
    if (z === 'body') this.onEvents(this.body.up(t));
    else {
      const info = this.stroke.info;
      this.onEvents(this.stroke.up(e.clientX, e.clientY, t));
      if (info.pts.length) this.ghosts.push({ pts: info.pts.slice(), col: LEVEL_CSS[info.level ?? 'jab'] ?? LEVEL_CSS.jab, heavy: info.heavy, t: 0, commit: info.committedAt });
      if (this.ghosts.length > 4) this.ghosts.shift();
    }
  }

  /** release everything (pause, blur) */
  reset(): void {
    if (this.stroke.active) this.onEvents(this.stroke.cancel());
    this.body.up(performance.now());
    this.zone.clear();
    for (const id of [...this.held.keys()]) this.release(id, false);
  }

  /** per sim frame: the body's state, and a held stroke's charge or press */
  frame(t: number): GestureEvent[] {
    const out: GestureEvent[] = [this.body.state(t)];
    // a thumb resting on a power button: it goes after 170 ms without waiting for the lift
    for (const h of this.held.values()) if (!h.fired && performance.now() - h.t0 > 170 && h.b.live()) { h.fired = true; h.b.fire(); }
    if (this.stroke.active) {
      const before = this.stroke.info.charging;
      out.push(...this.stroke.tick(t));
      if (!before && this.stroke.info.charging) this.haptic(14);
    }
    return out;
  }

  haptics = true;
  /** a running pattern: until when, and how much it buzzes (a new vibrate() cuts the old one short) */
  private buzz = { until: 0, on: 0 };
  /** the device can vibrate at all (Android Chrome and Firefox; never iOS Safari) */
  static get canVibrate(): boolean { return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function'; }
  haptic(ms: number | number[]): void {
    if (!this.haptics || !TouchControls.canVibrate) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    const p = shapeHaptic(ms, reducedMotion());
    if (!p.length) return;
    const span = hapticSpan(p), now = performance.now();
    // a small tick doesn't cut a bigger pattern that's still running: the bigger news wins
    if (now < this.buzz.until && span.on < this.buzz.on * 0.6) return;
    this.buzz = { until: now + span.ms, on: span.on };
    try { navigator.vibrate(p); } catch { /* not allowed */ }
  }
  /** named feel for the reads and moments the HUD calls out: each its own rhythm, so a COUNTER feels unlike a plain hit */
  cue(kind: string): void {
    const P: Record<string, number[]> = {
      counter: [14, 26, 30], punish: [22, 22, 22, 22, 34], crumple: [30, 30, 40, 40, 50], perfect: [10, 40, 10],
      break: [34, 26, 46], heart: [16, 110, 10], press: [8], tick: [12, 40, 18],
    };
    if (P[kind]) this.haptic(P[kind]);
  }

  draw(dt: number): void {
    const g = this.g, d = this.dpr, W = this.canvas.width, H = this.canvas.height;
    g.clearRect(0, 0, W, H);
    if (!this.enabled) return;
    g.save();
    g.scale(d, d);
    const w = innerWidth, hh = innerHeight;
    const sx = w * this.split;
    const base = hh - Math.max(22, this.inset.b + 16);
    if (this.keyHints) {
      // keys: one quiet line under each half of the fight, nothing drawn across the screen
      if (this.hints > 0) {
        g.font = '600 12px "Chakra Petch", system-ui, sans-serif';
        g.textAlign = 'center';
        g.fillStyle = `rgba(230,236,255,${0.6 * this.hints})`;
        const [l, r] = this.skyHints
          ? ['A D  ROUND THEM  ·  W S  UP / DOWN  ·  SHIFT  GUARD', 'SPACE  RUSH  ·  J I K U L  SMASH  ·  G  BLAST']
          : ['A D  MOVE  ·  W  JUMP  ·  S  CROUCH  ·  TAP TWICE TO DASH', 'SPACE  JAB  ·  J I K U L  STRIKE  ·  HOLD FOR HEAVY'];
        g.fillText(l, w * 0.27, base);
        g.fillText(r, w * 0.73, base);
      }
      g.restore();
      return;
    }
    // the seam between the zones: barely there, brighter while the hints are on
    const grad = g.createLinearGradient(0, hh * 0.25, 0, hh);
    grad.addColorStop(0, 'rgba(255,255,255,0)');
    grad.addColorStop(1, `rgba(255,255,255,${0.05 + this.hints * 0.08})`);
    g.fillStyle = grad;
    g.fillRect(sx - 0.5, hh * 0.25, 1, hh * 0.75);
    // the hints keep clear of the home bar and the notch (the safe area), and the edges where the system takes swipes
    const L = Math.max(this.inset.l, 0), R = w - Math.max(this.inset.r, 0);
    if (this.hints > 0 && !this.skyHints) {
      g.font = '600 12px "Chakra Petch", system-ui, sans-serif';
      g.textAlign = 'center';
      g.fillStyle = `rgba(230,236,255,${0.55 * this.hints})`;
      g.fillText('SLIDE TO MOVE · FLICK TO JUMP / DASH', (L + sx) / 2, base);
      g.fillText('SWIPE TO STRIKE · TAP TO JAB', sx + (R - sx) / 2, base);
      // the band guides on the strike side
      g.strokeStyle = `rgba(230,236,255,${0.07 * this.hints})`;
      g.setLineDash([4, 8]);
      for (const k of [1 / 3, 2 / 3]) { g.beginPath(); g.moveTo(sx + 16, hh * k); g.lineTo(R - 16, hh * k); g.stroke(); }
      g.setLineDash([]);
      // each band's name with the same shape its tell wears (triangle high, dot mid, chevron low), so the bands read
      // without the colours (colour-blind players)
      const band = (txt: string, rgb: string, y: number, shape: 'tri' | 'dot' | 'chev') => {
        g.fillStyle = `rgba(${rgb},${0.45 * this.hints})`; g.textAlign = 'right';
        g.fillText(txt, R - 34, y + 4);
        const cx = R - 22, s6 = 5.5;
        g.beginPath();
        if (shape === 'tri') { g.moveTo(cx, y - s6); g.lineTo(cx + s6, y + s6); g.lineTo(cx - s6, y + s6); g.closePath(); g.fill(); }
        else if (shape === 'dot') { g.arc(cx, y, s6, 0, Math.PI * 2); g.fill(); }
        else { g.lineWidth = 2.5; g.strokeStyle = g.fillStyle; g.moveTo(cx - s6, y - 3); g.lineTo(cx, y + 3); g.lineTo(cx + s6, y - 3); g.stroke(); }
      };
      band('HIGH', '56,228,255', hh / 6, 'tri');
      band('MID', '255,79,216', hh / 2, 'dot');
      band('LOW', '255,181,52', hh * 5 / 6, 'chev');
    }
    if (this.hints > 0 && this.skyHints) {
      g.font = '600 12px "Chakra Petch", system-ui, sans-serif';
      g.textAlign = 'center';
      g.fillStyle = `rgba(230,236,255,${0.55 * this.hints})`;
      g.fillText('PUSH TO FLY · HOLD STILL TO GUARD · FLICK TO DASH', (L + sx) / 2, base);
      g.fillText('TAP TO RUSH · SWIPE TO SMASH', sx + (R - sx) / 2, base);
    }
    // touch-downs: a ring opens where the thumb landed, the same frame (still, and only fading, with reduced motion)
    const still = reducedMotion();
    for (const c of this.contacts) {
      c.age += dt;
      const k = c.age / 0.24;
      if (k >= 1) continue;
      g.strokeStyle = `rgba(${c.col},${0.55 * (1 - k)})`;
      g.lineWidth = 2;
      g.beginPath(); g.arc(c.x, c.y, still ? 20 : 12 + 20 * (1 - (1 - k) ** 3), 0, Math.PI * 2); g.stroke();
    }
    this.contacts = this.contacts.filter((c) => c.age < 0.24);
    if (this.demo) this.drawDemo(dt, w, hh, sx);
    // the body thumb
    const b = this.body;
    this.bodyFade += ((b.down_ ? 1 : 0) - this.bodyFade) * Math.min(1, dt * 14);
    if (this.bodyFade > 0.01) {
      const a = b.anchor;
      const last = b.trail[b.trail.length - 1] ?? a;
      g.globalAlpha = this.bodyFade;
      g.strokeStyle = 'rgba(200,210,255,0.35)';
      g.lineWidth = 1.5;
      if (this.skyHints) {
        // a stick: its base where the thumb came down, the ring it reaches to, and the guard's still zone
        g.beginPath(); g.arc(b.ox, b.oy, this.stickR, 0, Math.PI * 2); g.stroke();
        g.strokeStyle = 'rgba(140,220,255,0.3)';
        g.beginPath(); g.arc(b.ox, b.oy, this.stickR * 0.22, 0, Math.PI * 2); g.stroke();
      } else {
        g.beginPath(); g.arc(a.x, a.y, 30, 0, Math.PI * 2); g.stroke();
        const cr = b.cfg.crouchPx;
        g.strokeStyle = 'rgba(255,181,52,0.25)';
        g.beginPath(); g.moveTo(a.x - 22, a.y + cr); g.lineTo(a.x + 22, a.y + cr); g.stroke();
      }
      // the last 160 ms of travel
      const now = last.t;
      g.lineCap = 'round';
      for (let i = 1; i < b.trail.length; i++) {
        const p = b.trail[i - 1], q = b.trail[i];
        const age = (now - q.t) / 160;
        if (age > 1) continue;
        g.strokeStyle = `rgba(200,215,255,${0.5 * (1 - age)})`;
        g.lineWidth = 10 * (1 - age) + 2;
        g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(q.x, q.y); g.stroke();
      }
      const fresh = performance.now() - b.lastActT < 200 ? 1 - (performance.now() - b.lastActT) / 200 : 0;
      g.fillStyle = `rgba(235,240,255,${0.55 + fresh * 0.45})`;
      g.beginPath(); g.arc(last.x, last.y, 12 + fresh * 10, 0, Math.PI * 2); g.fill();
      g.globalAlpha = 1;
    }
    // strokes: the live one and the fading ghosts of the last few
    const live = this.stroke.active ? this.stroke.info : null;
    if (live && live.pts.length > 1) {
      this.drawStroke(live.pts, LEVEL_CSS[live.level ?? ''] ?? '230,236,255', live.heavy, 1, live.committedAt, live.charging);
    }
    for (const gh of this.ghosts) {
      gh.t += dt;
      const a = 1 - gh.t / 0.4;
      if (a > 0) this.drawStroke(gh.pts, gh.col, gh.heavy, a, gh.commit, false);
    }
    this.ghosts = this.ghosts.filter((gh) => gh.t < 0.4);
    g.restore();
  }

  /** the drill's ghost thumb: it comes down, draws the gesture, lifts, rests, and goes again */
  private drawDemo(dt: number, w: number, hh: number, sx: number): void {
    const d = this.demo!, g = this.g;
    this.demoT += dt * 1000;
    const hold = d.hold ?? 0, period = 260 + d.ms + hold + 900;
    const t = this.demoT % period;
    const zx0 = d.zone === 'body' ? Math.max(this.inset.l, 24) : sx + 24, zx1 = d.zone === 'body' ? sx - 24 : w - Math.max(this.inset.r, 24);
    const zy0 = hh * 0.12, zy1 = hh - Math.max(this.inset.b, 0) - hh * 0.08;
    const at = (u: number): [number, number] => {
      const n = d.path.length - 1;
      if (n <= 0) return [zx0 + d.path[0][0] * (zx1 - zx0), zy0 + d.path[0][1] * (zy1 - zy0)];
      const f = Math.min(n, Math.max(0, u * n)), i = Math.min(n - 1, Math.floor(f)), k = n ? f - i : 0;
      const a = d.path[i], b = d.path[Math.min(n, i + 1)];
      return [zx0 + (a[0] + (b[0] - a[0]) * k) * (zx1 - zx0), zy0 + (a[1] + (b[1] - a[1]) * k) * (zy1 - zy0)];
    };
    let alpha = 0, u = 0;
    if (t < 260) { alpha = t / 260; u = 0; }
    else if (t < 260 + d.ms) { alpha = 1; const v = (t - 260) / Math.max(1, d.ms); u = v * v * (3 - 2 * v); }
    else if (t < 260 + d.ms + hold) { alpha = 1; u = 1; }
    else { alpha = Math.max(0, 1 - (t - 260 - d.ms - hold) / 300); u = 1; }
    if (alpha <= 0) return;
    // the path it draws, faint, then the part already drawn, brighter
    g.lineCap = 'round';
    g.strokeStyle = 'rgba(230,236,255,0.10)'; g.lineWidth = 10;
    g.beginPath(); for (let i = 0; i <= 24; i++) { const [x, y] = at(i / 24); if (i) g.lineTo(x, y); else g.moveTo(x, y); } g.stroke();
    if (u > 0 && d.path.length > 1) {
      g.strokeStyle = `rgba(230,236,255,${0.55 * alpha})`; g.lineWidth = 6;
      g.beginPath(); for (let i = 0; i <= 24; i++) { const [x, y] = at((i / 24) * u); if (i) g.lineTo(x, y); else g.moveTo(x, y); } g.stroke();
    }
    const [x, y] = at(u);
    g.fillStyle = `rgba(235,240,255,${0.28 * alpha})`;
    g.beginPath(); g.ellipse(x, y, 17, 21, -0.4, 0, Math.PI * 2); g.fill();
    g.strokeStyle = `rgba(255,255,255,${0.8 * alpha})`; g.lineWidth = 2;
    g.beginPath(); g.ellipse(x, y, 17, 21, -0.4, 0, Math.PI * 2); g.stroke();
  }

  private drawStroke(pts: Pt[], col: string, heavy: boolean, alpha: number, commit: number, charging: boolean): void {
    const g = this.g;
    g.lineCap = 'round'; g.lineJoin = 'round';
    const n = pts.length;
    const base = heavy ? 16 : 10;
    // glow pass then core pass, tapering toward the tail
    for (const pass of [0, 1]) {
      for (let i = 1; i < n; i++) {
        const k = i / (n - 1);
        const w = (pass === 0 ? base * 2.2 : base * 0.45) * (0.35 + 0.65 * k);
        g.strokeStyle = pass === 0 ? `rgba(${col},${0.16 * alpha * (0.4 + 0.6 * k)})` : `rgba(255,255,255,${0.85 * alpha * (0.3 + 0.7 * k)})`;
        g.lineWidth = w;
        g.beginPath(); g.moveTo(pts[i - 1].x, pts[i - 1].y); g.lineTo(pts[i].x, pts[i].y); g.stroke();
      }
    }
    for (let i = 1; i < n; i++) {
      const k = i / (n - 1);
      g.strokeStyle = `rgba(${col},${0.75 * alpha * (0.3 + 0.7 * k)})`;
      g.lineWidth = base * (0.35 + 0.65 * k);
      g.beginPath(); g.moveTo(pts[i - 1].x, pts[i - 1].y); g.lineTo(pts[i].x, pts[i].y); g.stroke();
    }
    if (commit >= 0 && commit < n) {
      const p = pts[commit];
      g.strokeStyle = `rgba(${col},${0.9 * alpha})`;
      g.lineWidth = 2;
      g.beginPath(); g.arc(p.x, p.y, 9, 0, Math.PI * 2); g.stroke();
    }
    if (charging) {
      const p = pts[n - 1];
      const r = 18 + Math.sin(performance.now() / 60) * 4;
      g.strokeStyle = `rgba(${col},0.9)`;
      g.lineWidth = 3;
      g.beginPath(); g.arc(p.x, p.y, r, 0, Math.PI * 2); g.stroke();
    }
  }
}
