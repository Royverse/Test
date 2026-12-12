// Gesture recognition on synthetic thumb strokes: the brief's bar is >= 98% correct, with strikes firing mid-swipe.
import { describe, expect, it } from 'vitest';
import { StrikeStroke, strokeConfig } from '../src/input/strike';
import { BodyStick, bodyConfig } from '../src/input/body';
import type { GestureEvent } from '../src/input/frame';
import { ACT, BAND, REFINE, SK } from '../src/sim/types';
import { KeyboardMapper } from '../src/input/devices';

const W = 844, H = 390; // phone landscape (CSS px)
let seed = 12345;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const between = (a: number, b: number) => a + (b - a) * rnd();

interface Spec { kind: number; dir: number; band: number; heavy: boolean; hook: boolean; charge: boolean; tap: boolean }

/** A thumb stroke: minimum-jerk speed, a natural arc (or a deliberate curve), tremor, 120 Hz samples with jitter. */
function stroke(x0: number, y0: number, angDeg: number, len: number, ms: number, arcDeg: number, holdMs = 0) {
  const pts: { x: number; y: number; t: number }[] = [];
  const n = Math.max(3, Math.round(ms / 8.33));
  let t = 0;
  const a0 = angDeg * Math.PI / 180, arc = arcDeg * Math.PI / 180;
  let x = x0, y = y0, prevS = 0;
  pts.push({ x, y, t });
  for (let i = 1; i <= n; i++) {
    const u = i / n;
    const s = len * (10 * u ** 3 - 15 * u ** 4 + 6 * u ** 5); // minimum jerk
    const ds = s - prevS; prevS = s;
    const heading = a0 + arc * (u - 0.5) + (arc === 0 ? 0 : 0);
    x += Math.cos(heading) * ds + between(-0.6, 0.6);
    y -= Math.sin(heading) * ds + between(-0.6, 0.6);
    t += 8.33 + between(-1.2, 1.2);
    pts.push({ x, y, t });
  }
  // the start heading for a curved stroke should be the intended direction: rotate the whole arc so it starts there
  for (let h = 0; h < holdMs; h += 8.33) { t += 8.33; pts.push({ x: x + between(-0.8, 0.8), y: y + between(-0.8, 0.8), t }); }
  return pts;
}

function run(pts: { x: number; y: number; t: number }[], withTicks = true) {
  const s = new StrikeStroke(strokeConfig(H));
  const evs: { ev: GestureEvent; i: number; d: number }[] = [];
  const p0 = pts[0];
  const push = (list: GestureEvent[], i: number) => { for (const ev of list) evs.push({ ev, i, d: Math.hypot(pts[i].x - p0.x, pts[i].y - p0.y) }); };
  push(s.down(p0.x, p0.y, p0.t), 0);
  for (let i = 1; i < pts.length - 1; i++) {
    push(s.move(pts[i].x, pts[i].y, pts[i].t), i);
    if (withTicks) push(s.tick(pts[i].t), i);
  }
  const L = pts.length - 1;
  push(s.up(pts[L].x, pts[L].y, pts[L].t), L);
  return { evs, last: L };
}

function genCase(): { spec: Spec; pts: ReturnType<typeof stroke> } {
  const r = rnd();
  const x0 = between(W * 0.5, W * 0.8);
  const bandOf = (b: number) => b === BAND.HIGH ? between(0.06, 0.27) : b === BAND.MID ? between(0.4, 0.6) : between(0.73, 0.92);
  if (r < 0.1) {
    const t = between(45, 170);
    const n = Math.round(t / 8.33);
    const pts = [];
    for (let i = 0; i <= n; i++) pts.push({ x: x0 + between(-2.5, 2.5), y: H * 0.5 + between(-2.5, 2.5), t: i * 8.33 });
    return { spec: { kind: SK.TAP, dir: 1, band: BAND.MID, heavy: false, hook: false, charge: false, tap: true }, pts };
  }
  const heavy = rnd() < 0.45;
  const len = heavy ? between(100, 190) : between(28, 58);
  const ms = heavy ? between(70, 190) : between(35, 110);
  const natural = between(-20, 20); // real straight strokes bow a little
  const charge = !heavy && rnd() < 0.12 ? false : heavy && rnd() < 0.25;
  if (r < 0.55) {
    const band = [BAND.HIGH, BAND.MID, BAND.LOW][Math.floor(rnd() * 3)];
    const dir = rnd() < 0.5 ? 1 : -1;
    const ang = (dir > 0 ? 0 : 180) + between(-20, 20);
    return { spec: { kind: SK.HORIZ, dir, band, heavy, hook: false, charge, tap: false }, pts: stroke(x0, H * bandOf(band), ang, len, ms, natural, charge ? 260 : 0) };
  }
  if (r < 0.7) {
    return { spec: { kind: SK.UP, dir: 1, band: BAND.MID, heavy, hook: false, charge, tap: false }, pts: stroke(x0, H * between(0.55, 0.85), 90 + between(-20, 20), Math.min(len, H * 0.45), ms, natural, charge ? 260 : 0) };
  }
  if (r < 0.82) {
    return { spec: { kind: SK.DOWN, dir: 1, band: BAND.MID, heavy, hook: false, charge, tap: false }, pts: stroke(x0, H * between(0.12, 0.42), -90 + between(-20, 20), Math.min(len, H * 0.45), ms, natural, charge ? 260 : 0) };
  }
  // hook: a deliberate curve. It starts heading toward the target and swings round.
  const band = [BAND.HIGH, BAND.MID, BAND.LOW][Math.floor(rnd() * 3)];
  const dir = rnd() < 0.5 ? 1 : -1;
  const arc = between(95, 170) * (rnd() < 0.5 ? 1 : -1);
  const ang = (dir > 0 ? 0 : 180) + arc / 2 + between(-10, 10); // the stroke's first heading is ang - arc/2 = roughly horizontal
  return { spec: { kind: SK.HORIZ, dir, band, heavy: false, hook: true, charge: false, tap: false }, pts: stroke(x0, H * bandOf(band), ang, between(80, 140), between(90, 200), arc) };
}

describe('strike strokes', () => {
  it('classifies >= 98% of 2,000 randomised human-like strokes correctly, firing mid-swipe', () => {
    const N = 2000;
    let ok = 0;
    const fails: string[] = [];
    for (let i = 0; i < N; i++) {
      const { spec, pts } = genCase();
      const { evs, last } = run(pts);
      const strikes = evs.filter((e) => e.ev.k === 'strike');
      const refines = evs.filter((e) => e.ev.k === 'refine').map((e) => (e.ev as { how: number }).how);
      const charges = evs.filter((e) => e.ev.k === 'charge' && (e.ev as { on: boolean }).on);
      let good = strikes.length === 1;
      let why = '';
      if (good) {
        const s = strikes[0].ev as Extract<GestureEvent, { k: 'strike' }>;
        good = s.cmd.kind === spec.kind && (spec.kind !== SK.HORIZ || (s.cmd.dir === spec.dir && s.cmd.band === spec.band));
        if (!good) why = `kind ${s.cmd.kind}/${spec.kind} dir ${s.cmd.dir}/${spec.dir} band ${s.cmd.band}/${spec.band}`;
        if (good && !spec.tap) {
          // mid-swipe: fired well before the finger lifted
          if (strikes[0].i >= last) { good = false; why = 'fired on lift'; }
        }
        if (good && spec.hook !== refines.includes(REFINE.HOOK)) { good = false; why = `hook ${spec.hook}`; }
        if (good && !spec.hook && spec.heavy !== refines.includes(REFINE.HEAVY)) { good = false; why = `heavy ${spec.heavy}`; }
        if (good && !spec.hook && spec.charge && charges.length === 0) { good = false; why = 'no charge'; }
        if (good && !spec.charge && charges.length > 0 && !spec.heavy) { good = false; why = 'stray charge'; }
      } else why = `${strikes.length} strikes`;
      if (good) ok++; else if (fails.length < 12) fails.push(`${JSON.stringify(spec)}: ${why}`);
    }
    const acc = ok / N;
    if (acc < 0.98) console.log(fails.join('\n'));
    expect(acc).toBeGreaterThanOrEqual(0.98);
  });

  it('fires about 16 px into the swipe, not at the end', () => {
    const pts = stroke(600, 195, 180, 160, 160, 0);
    const { evs } = run(pts);
    const s = evs.find((e) => e.ev.k === 'strike')!;
    expect(s.d).toBeGreaterThanOrEqual(16);
    expect(s.d).toBeLessThan(26);
    expect(evs.some((e) => e.ev.k === 'refine' && (e.ev as { how: number }).how === REFINE.HEAVY)).toBe(true);
  });

  it('a press held still is a jab; a reversed stroke is a feint, not a hook', () => {
    const press = [];
    for (let i = 0; i <= 30; i++) press.push({ x: 600 + between(-1, 1), y: 200 + between(-1, 1), t: i * 8.33 });
    const r = run(press);
    expect(r.evs.filter((e) => e.ev.k === 'strike').length).toBe(1);
    // a V: out and straight back
    const out = stroke(600, 195, 0, 60, 60, 0);
    const back = stroke(out[out.length - 1].x, out[out.length - 1].y, 180, 60, 60, 0).slice(1).map((p) => ({ ...p, t: p.t + out[out.length - 1].t }));
    const v = run([...out, ...back]);
    const refs = v.evs.filter((e) => e.ev.k === 'refine').map((e) => (e.ev as { how: number }).how);
    expect(refs).toContain(REFINE.FEINT);
    expect(refs).not.toContain(REFINE.HOOK);
  });
});

describe('body thumb (trackpad)', () => {
  const runBody = (pts: { x: number; y: number; t: number }[]) => {
    const b = new BodyStick(bodyConfig(H));
    const acts: number[] = [];
    b.down(pts[0].x, pts[0].y, pts[0].t);
    const states: { walk: number; crouch: boolean; hold: boolean }[] = [];
    for (let i = 1; i < pts.length; i++) {
      for (const e of b.move(pts[i].x, pts[i].y, pts[i].t)) if (e.k === 'act') acts.push(e.act);
      const s = b.state(pts[i].t); if (s.k === 'body') states.push(s);
    }
    return { acts, states };
  };
  it('flicks in all eight directions map to the right action (>= 98% of 800)', () => {
    const dirs: [number, number][] = [[90, ACT.JUMP_UP], [45, ACT.JUMP_R], [135, ACT.JUMP_L], [0, ACT.DASH_R], [180, ACT.DASH_L], [-90, ACT.SLIP_L], [-135, ACT.SLIP_L], [-45, ACT.SLIP_R], [-70, ACT.SLIP_R], [-100, ACT.SLIP_L]];
    let ok = 0;
    for (let i = 0; i < 800; i++) {
      const [ang, act] = dirs[i % dirs.length];
      const pts = stroke(200, 220, ang + between(-12, 12), between(38, 80), between(30, 70), between(-10, 10));
      const r = runBody(pts);
      if (r.acts.length === 1 && r.acts[0] === act) ok++;
    }
    expect(ok / 800).toBeGreaterThanOrEqual(0.98);
  });
  it('a slow slide walks 1:1 and never flicks; stopping stops', () => {
    for (let i = 0; i < 200; i++) {
      const dir = rnd() < 0.5 ? 0 : 180;
      // walking slides: full walk speed is about 145 px/s, so slides run at most about twice that at their peak
      const ms = between(600, 1200);
      const pts = stroke(200, 220, dir + between(-8, 8), between(60, 130), ms, 0, 200);
      const r = runBody(pts);
      expect(r.acts).toEqual([]);
      const mid = r.states[Math.floor(r.states.length * 0.3)];
      expect(Math.sign(mid.walk)).toBe(dir === 0 ? 1 : -1);
      expect(r.states[r.states.length - 1].walk).toBe(0);
      expect(r.states.every((s) => s.hold)).toBe(true);
    }
  });
  it('sliding down crouches; sliding back up stands', () => {
    const down = stroke(200, 200, -90, 45, 400, 0, 100);
    const up = stroke(down[down.length - 1].x, down[down.length - 1].y, 90, 40, 400, 0, 100).slice(1).map((p) => ({ ...p, t: p.t + down[down.length - 1].t }));
    const r = runBody([...down, ...up]);
    expect(r.acts).toEqual([]);
    expect(r.states[down.length - 2].crouch).toBe(true);
    expect(r.states[r.states.length - 1].crouch).toBe(false);
  });
});

describe('keyboard parity', () => {
  it('every action is reachable from keys', () => {
    const k = new KeyboardMapper();
    k.facing = 1;
    const kinds = new Set<number>();
    const acts = new Set<number>();
    let t = 0;
    for (const code of ['KeyJ', 'KeyL', 'KeyI', 'KeyK', 'KeyU', 'Space', 'KeyW', 'KeyE', 'KeyQ']) {
      for (const e of k.keydown(code, (t += 300))) { if (e.k === 'strike') kinds.add(e.cmd.kind); if (e.k === 'act') acts.add(e.act); }
      k.keyup(code, (t += 50));
    }
    k.keydown('KeyD', (t += 300)); k.keyup('KeyD', (t += 40));
    for (const e of k.keydown('KeyD', (t += 100))) if (e.k === 'act') acts.add(e.act);
    expect([...kinds].sort()).toEqual([SK.TAP, SK.HORIZ, SK.UP, SK.DOWN, SK.HOOK].sort());
    expect(acts.has(ACT.JUMP_UP) && acts.has(ACT.SLIP_L) && acts.has(ACT.SLIP_R) && acts.has(ACT.DASH_R)).toBe(true);
    const held = k.keydown('KeyJ', (t += 300));
    expect(held.some((e) => e.k === 'strike')).toBe(true);
    const later = k.frame(t + 300);
    expect(later.some((e) => e.k === 'refine' && e.how === REFINE.HEAVY)).toBe(true);
    expect(later.some((e) => e.k === 'charge' && e.on)).toBe(true);
  });
});

describe('the bolt', () => {
  const chain = (...legs: [number, number, number][]) => {
    let pts = stroke(560, 120, legs[0][0], legs[0][1], legs[0][2], 0);
    for (const [ang, len, ms] of legs.slice(1)) {
      const e = pts[pts.length - 1];
      pts = [...pts, ...stroke(e.x, e.y, ang, len, ms, 0).slice(1).map((p) => ({ ...p, t: p.t + e.t }))];
    }
    return pts;
  };
  const supers = (pts: ReturnType<typeof stroke>) => run(pts).evs.filter((e) => e.ev.k === 'strike' && (e.ev as { cmd: { kind: number } }).cmd.kind === SK.SUPER).length;

  it('a zigzag drawn quickly calls STRIKELIGHT, once', () => {
    let ok = 0;
    for (let i = 0; i < 50; i++) {
      // a lightning bolt: down-right, sharply back down-left, down-right again
      const a = between(-35, -15), b = between(190, 215), len = between(45, 80), ms = between(50, 110);
      if (supers(chain([a, len, ms], [b, len * between(0.7, 1), ms], [a, len, ms])) === 1) ok++;
    }
    expect(ok).toBeGreaterThanOrEqual(48);
  });

  it('a back-and-forth scribble counts too', () => {
    expect(supers(chain([0, 70, 70], [180, 70, 70], [0, 70, 70]))).toBe(1);
  });

  it('a V (one corner), a hook or a straight is never a bolt', () => {
    expect(supers(chain([0, 60, 60], [180, 60, 60]))).toBe(0);
    expect(supers(chain([-30, 70, 80], [210, 70, 80]))).toBe(0);
    for (let i = 0; i < 200; i++) { const { pts } = genCase(); expect(supers(pts)).toBe(0); }
  });
});
