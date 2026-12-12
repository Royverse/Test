// Two thumbs on the glass. The left 40% of the screen is the body (a trackpad), the right 60% draws strikes. Every
// touch belongs to the zone it started in for its whole life, so a strike that sweeps across the middle stays a
// strike. The overlay answers each thumb at once: the body's anchor and travel, and the stroke itself, drawn as it
// goes and coloured by what it became (cyan high, magenta mid, amber low, white overhead), thicker once it's heavy.
import { BodyStick, bodyConfig } from '../input/body';
import { StrikeStroke, strokeConfig, type Pt } from '../input/strike';
import type { GestureEvent } from '../input/frame';

const LEVEL_CSS: Record<string, string> = {
  high: '56,228,255', mid: '255,79,216', low: '255,181,52', overhead: '255,255,255', throw: '140,255,90', jab: '220,230,255',
  super: '255,244,200',
};

interface Ghost { pts: Pt[]; col: string; heavy: boolean; t: number; commit: number }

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
  /** the stick's reach (SKYBREAK), CSS px */
  stickR = 52;
  private uses = 0;
  onEvents: (ev: GestureEvent[]) => void = () => {};
  onFirstTouch: () => void = () => {};
  split = 0.4;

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
  }

  private down(e: PointerEvent): void {
    if (!this.enabled) return;
    e.preventDefault();
    this.onFirstTouch();
    try { this.canvas.setPointerCapture(e.pointerId); } catch { /* fine */ }
    const z = e.clientX < innerWidth * this.split ? 'body' : 'strike';
    // one thumb per zone: a second finger in the same zone takes over from the first
    for (const [id, zz] of this.zone) if (zz === z) { this.zone.delete(id); if (z === 'strike') this.onEvents(this.stroke.cancel()); }
    this.zone.set(e.pointerId, z);
    const t = e.timeStamp;
    if (z === 'body') this.onEvents(this.body.down(e.clientX, e.clientY, t));
    else this.onEvents(this.stroke.down(e.clientX, e.clientY, t));
    this.uses++;
    if (this.uses > 8) this.hints = Math.max(0, this.hints - 0.25);
  }

  private move(e: PointerEvent): void {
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
  }

  /** per sim frame: the body's state, and a held stroke's charge or press */
  frame(t: number): GestureEvent[] {
    const out: GestureEvent[] = [this.body.state(t)];
    if (this.stroke.active) {
      const before = this.stroke.info.charging;
      out.push(...this.stroke.tick(t));
      if (!before && this.stroke.info.charging) this.haptic(14);
    }
    return out;
  }

  haptics = true;
  haptic(ms: number | number[]): void {
    if (!this.haptics || !('vibrate' in navigator)) return;
    try { navigator.vibrate(ms); } catch { /* not allowed */ }
  }

  draw(dt: number): void {
    const g = this.g, d = this.dpr, W = this.canvas.width, H = this.canvas.height;
    g.clearRect(0, 0, W, H);
    if (!this.enabled) return;
    g.save();
    g.scale(d, d);
    const w = innerWidth, hh = innerHeight;
    // the seam between the zones: barely there, brighter while the hints are on
    const sx = w * this.split;
    const grad = g.createLinearGradient(0, hh * 0.25, 0, hh);
    grad.addColorStop(0, 'rgba(255,255,255,0)');
    grad.addColorStop(1, `rgba(255,255,255,${0.05 + this.hints * 0.08})`);
    g.fillStyle = grad;
    g.fillRect(sx - 0.5, hh * 0.25, 1, hh * 0.75);
    if (this.hints > 0 && !this.skyHints) {
      g.font = '600 12px "Chakra Petch", system-ui, sans-serif';
      g.textAlign = 'center';
      g.fillStyle = `rgba(230,236,255,${0.45 * this.hints})`;
      g.fillText('SLIDE TO MOVE · FLICK TO JUMP / DASH', sx / 2, hh - 22);
      g.fillText('SWIPE TO STRIKE · TAP TO JAB', sx + (w - sx) / 2, hh - 22);
      // the band guides on the strike side
      g.strokeStyle = `rgba(230,236,255,${0.07 * this.hints})`;
      g.setLineDash([4, 8]);
      for (const k of [1 / 3, 2 / 3]) { g.beginPath(); g.moveTo(sx + 16, hh * k); g.lineTo(w - 16, hh * k); g.stroke(); }
      g.setLineDash([]);
      g.fillStyle = `rgba(56,228,255,${0.35 * this.hints})`; g.textAlign = 'right';
      g.fillText('HIGH', w - 18, hh / 6 + 4);
      g.fillStyle = `rgba(255,79,216,${0.35 * this.hints})`; g.fillText('MID', w - 18, hh / 2 + 4);
      g.fillStyle = `rgba(255,181,52,${0.35 * this.hints})`; g.fillText('LOW', w - 18, hh * 5 / 6 + 4);
    }
    if (this.hints > 0 && this.skyHints) {
      g.font = '600 12px "Chakra Petch", system-ui, sans-serif';
      g.textAlign = 'center';
      g.fillStyle = `rgba(230,236,255,${0.45 * this.hints})`;
      g.fillText('PUSH TO FLY · HOLD STILL TO GUARD · FLICK TO DASH', sx / 2, hh - 22);
      g.fillText('TAP TO RUSH · SWIPE TO SMASH', sx + (w - sx) / 2, hh - 22);
    }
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
