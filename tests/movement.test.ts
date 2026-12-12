// Ground movement: a walk with weight, a dash that stops short on a guard, a backdash that commits, flicks that wait
// for their moment, and slips that step round the opponent and run on into each other.
import { describe, expect, it } from 'vitest';
import { createMatch, defaultConfig, step, TUNE, walkSpeed } from '../src/sim/match';
import { ACT, NO_INPUT, PH, SK, BAND, ST, encodeStrike, type FrameInput, type Match } from '../src/sim/types';
import { ROSTER } from '../src/fighters';
import { BodyStick, bodyConfig } from '../src/input/body';
import { KeyboardMapper } from '../src/input/devices';

const inp = (o: Partial<FrameInput>): FrameInput => ({ ...NO_INPUT, ...o });
function ready(gap = 3): Match {
  const m = createMatch({ ...defaultConfig(1), introFrames: 1, roundFrames: 99999 });
  step(m, NO_INPUT, NO_INPUT);
  expect(m.phase).toBe(PH.FIGHT);
  m.f[0].px = -gap / 2; m.f[1].px = gap / 2;
  return m;
}
const gapOf = (m: Match) => Math.sqrt((m.f[1].px - m.f[0].px) ** 2 + (m.f[1].pz - m.f[0].pz) ** 2);

describe('walking', () => {
  const top = ROSTER[0].walkFwd;
  it('speeds up over walkRamp frames and stops over walkBrake, never in one frame', () => {
    const m = ready();
    const v: number[] = [];
    let x = m.f[0].px;
    for (let i = 0; i < 12; i++) { step(m, inp({ walk: 100 }), NO_INPUT); v.push(m.f[0].px - x); x = m.f[0].px; }
    expect(v[0]).toBeLessThan(top * 0.3);
    expect(v[TUNE.walkRamp - 1]).toBeCloseTo(top, 6);
    const stop: number[] = [];
    for (let i = 0; i < 8; i++) { step(m, NO_INPUT, NO_INPUT); stop.push(m.f[0].px - x); x = m.f[0].px; }
    expect(stop[0]).toBeGreaterThan(0);
    expect(stop[TUNE.walkBrake - 1]).toBe(0);
    expect(m.f[0].st).toBe(ST.IDLE);
  });
  it('a quick nudge of the thumb is a short step, finer than a walk at full speed', () => {
    const m = ready();
    const x0 = m.f[0].px;
    for (let i = 0; i < 4; i++) step(m, inp({ walk: 100 }), NO_INPUT);
    for (let i = 0; i < 10; i++) step(m, NO_INPUT, NO_INPUT);
    const nudge = m.f[0].px - x0;
    expect(nudge).toBeGreaterThan(0.04);
    expect(nudge).toBeLessThan(top * 4);
  });
  it('turning round brakes through zero first', () => {
    expect(walkSpeed(top, -top, top)).toBeCloseTo(top - top / TUNE.walkBrake, 9);
    expect(walkSpeed(0.001, -top, top)).toBe(0);
    expect(walkSpeed(0, -top, top)).toBeCloseTo(-top / TUNE.walkRamp, 9);
  });
  it('guards the moment the thumb is held still, even while the step slows', () => {
    const m = ready();
    for (let i = 0; i < 8; i++) step(m, inp({ walk: -100 }), NO_INPUT);
    step(m, inp({ hold: true }), NO_INPUT);
    expect(m.f[0].guarding).toBe(1);
  });
});

describe('dash and backdash', () => {
  it('a dash goes about 0.6-0.7 m; a held guard stops it short at dashGuardFrom, not before', () => {
    const run = (hold: boolean) => {
      const m = ready(4);
      const x0 = m.f[0].px;
      let free = -1;
      for (let i = 0; i < 40; i++) {
        step(m, inp({ act: i === 0 ? ACT.DASH_R : 0, hold }), NO_INPUT);
        if (free < 0 && i > 0 && m.f[0].st !== ST.DASH) free = i;
      }
      return { d: m.f[0].px - x0, free };
    };
    const full = run(false), short = run(true);
    expect(full.d).toBeGreaterThan(0.6); expect(full.d).toBeLessThan(0.75);
    expect(full.free).toBe(TUNE.dashFrames);
    expect(short.free).toBe(TUNE.dashGuardFrom);
    expect(short.d).toBeGreaterThan(0.6);
  });
  it('a backdash commits: a held guard does not stop it, a second flick takes it on', () => {
    const m = ready(4);
    for (let i = 0; i < TUNE.backdashGuardFrom + 1; i++) step(m, inp({ act: i === 0 ? ACT.DASH_L : 0, hold: true }), NO_INPUT);
    expect(m.f[0].st).toBe(ST.BACKDASH);
    const m2 = ready(4);
    m2.f[0].meter = 0; // (with a cell of Light, a second flick back this soon is a Fade)
    for (let i = 0; i <= TUNE.backdashGuardFrom; i++) step(m2, inp({ act: i === 0 || i === TUNE.backdashGuardFrom - 3 ? ACT.DASH_L : 0 }), NO_INPUT);
    // the second flick, a few frames early, waited for the cancel frame and started a fresh backdash
    expect(m2.f[0].st).toBe(ST.BACKDASH);
    expect(m2.f[0].stF).toBeLessThan(3);
  });
});

describe('the flick buffer', () => {
  const stunned = (stun: number) => {
    const m = ready(2);
    m.f[0].st = ST.BLOCKSTUN; m.f[0].stF = 0; m.f[0].stun = stun;
    return m;
  };
  it('a backdash flicked in the last frames of blockstun comes out on the first free frame', () => {
    const m = stunned(5);
    let at = -1;
    for (let i = 0; i < 12; i++) {
      step(m, inp({ act: i === 0 ? ACT.DASH_L : 0 }), NO_INPUT);
      if (at < 0 && m.f[0].st === ST.BACKDASH) at = i;
    }
    expect(at).toBe(5); // stun 5: free on the sixth frame (index 5)
  });
  it('one flicked too early is gone by then', () => {
    const m = stunned(TUNE.actBuffer + 4);
    for (let i = 0; i < 20; i++) step(m, inp({ act: i === 0 ? ACT.DASH_L : 0 }), NO_INPUT);
    expect(m.f[0].st).not.toBe(ST.BACKDASH);
  });
  it('a strike drawn after the flick replaces it', () => {
    const m = stunned(4);
    const jab = encodeStrike({ kind: SK.TAP, band: BAND.MID, dir: 1, speed: 0 });
    let dashed = false, struck = false;
    for (let i = 0; i < 12; i++) {
      step(m, inp({ act: i === 0 ? ACT.DASH_L : 0, strike: i === 1 ? jab : 0 }), NO_INPUT);
      dashed ||= m.f[0].st === ST.BACKDASH; struck ||= m.f[0].st === ST.ATTACK;
    }
    expect(struck).toBe(true); expect(dashed).toBe(false);
  });
  it('a flick during a hit freeze is kept for when it thaws', () => {
    const m = stunned(2);
    m.hitstop = 4;
    for (let i = 0; i < 12; i++) step(m, inp({ act: i === 1 ? ACT.SLIP_R : 0 }), NO_INPUT);
    expect(m.f[0].st).toBe(ST.SLIP);
  });
});

describe('slips step round them', () => {
  it('a slip keeps the gap it started from, and turns the axis', () => {
    const m = ready(1.6);
    for (let i = 0; i < 20; i++) step(m, inp({ act: i === 0 ? ACT.SLIP_L : 0 }), NO_INPUT);
    expect(gapOf(m)).toBeCloseTo(1.6, 2);
    expect(Math.abs(Math.atan2(m.az, m.ax))).toBeGreaterThan(0.3);
  });
  it('flick, flick, flick: the slips run on into each other, most of a quarter of the way round', () => {
    const m = ready(1.6);
    let left = false;
    for (let i = 0; i < 4 * 10 + 10; i++) {
      step(m, inp({ act: i % 10 === 0 && i < 40 ? ACT.SLIP_L : 0 }), NO_INPUT);
      if (i > 0 && i < 40 && m.f[0].st !== ST.SLIP) left = true;
    }
    expect(left).toBe(false);
    expect(Math.abs(Math.atan2(m.az, m.ax))).toBeGreaterThan(1.2);
    expect(gapOf(m)).toBeCloseTo(1.6, 1);
  });
});

describe('the body thumb and keys', () => {
  const H = 390;
  // a straight flick: 12 samples over ~60 ms, then held still
  const flick = (b: BodyStick, x: number, y: number, ang: number, t0: number) => {
    const acts: number[] = [];
    const a = ang * Math.PI / 180;
    for (let i = 1; i <= 8; i++) for (const e of b.move(x + Math.cos(a) * 7 * i, y - Math.sin(a) * 7 * i, t0 + i * 8)) if (e.k === 'act') acts.push(e.act);
    // the thumb settles
    for (let i = 1; i <= 4; i++) b.move(x + Math.cos(a) * 56, y - Math.sin(a) * 56, t0 + 64 + i * 8);
    return { acts, x: x + Math.cos(a) * 56, y: y - Math.sin(a) * 56, t: t0 + 100 };
  };
  it('a flick down and straight back up is one slip, not a slip and a jump', () => {
    const b = new BodyStick(bodyConfig(H));
    b.down(200, 150, 0);
    const d = flick(b, 200, 150, -60, 0);
    const u = flick(b, d.x, d.y, 120, d.t);
    expect(d.acts).toEqual([ACT.SLIP_R]);
    expect(u.acts).toEqual([]);
    // and the next flick down after that slips again
    const d2 = flick(b, u.x, u.y, -60, u.t);
    expect(d2.acts).toEqual([ACT.SLIP_R]);
  });
  it('a flick the other way after a pause is a new action', () => {
    const b = new BodyStick(bodyConfig(H));
    b.down(200, 150, 0);
    const r = flick(b, 200, 150, 0, 0);
    const l = flick(b, r.x, r.y, 180, r.t + 250);
    expect(r.acts).toEqual([ACT.DASH_R]);
    expect(l.acts).toEqual([ACT.DASH_L]);
  });
  it('holding Q keeps slipping round', () => {
    const k = new KeyboardMapper();
    const acts: number[] = [];
    for (const e of k.keydown('KeyQ', 0)) if (e.k === 'act') acts.push(e.act);
    for (let t = 16; t <= 600; t += 16) for (const e of k.frame(t)) if (e.k === 'act') acts.push(e.act);
    expect(acts.length).toBeGreaterThanOrEqual(3);
    expect(acts.every((a) => a === ACT.SLIP_L)).toBe(true);
    k.keyup('KeyQ', 610);
    expect(k.frame(900).some((e) => e.k === 'act')).toBe(false);
  });
});
