// Light powers: Flashstep, Fade and the STRIKELIGHT super do what the move list says.
import { describe, expect, it } from 'vitest';
import { ROSTER } from '../src/fighters';
import { createMatch, defaultConfig, step, TUNE } from '../src/sim/match';
import { ACT, BAND, NO_INPUT, PH, REFINE, SK, ST, encodeStrike, type FrameInput, type Match } from '../src/sim/types';

function fightReady(gap: number, meter = 300): Match {
  const m = createMatch({ ...defaultConfig(1), introFrames: 1, roundFrames: 99999 });
  step(m, NO_INPUT, NO_INPUT);
  expect(m.phase).toBe(PH.FIGHT);
  m.f[0].px = -gap / 2; m.f[1].px = gap / 2;
  m.f[0].meter = meter; m.f[1].meter = 0;
  return m;
}

/** P1 (on the left, facing right) flicks the same way twice. */
function doubleFlick(m: Match, act: number, gapFrames = 5, def: FrameInput = NO_INPUT) {
  const ev: string[] = [];
  for (let i = 0; i < 60; i++) {
    const a = { ...NO_INPUT, act: i === 0 || i === gapFrames ? act : 0 };
    step(m, a, def);
    for (const e of m.events) ev.push(e.t);
  }
  return ev;
}

const strike = (kind: number, band: number = BAND.MID, dir = 1) => encodeStrike({ kind, band, dir, speed: 0 });

describe('Flashstep and Fade', () => {
  it('a double flick forward with a cell of Light vanishes and lands behind them', () => {
    const m = fightReady(2.4);
    const ev = doubleFlick(m, ACT.DASH_R);
    expect(ev).toContain('flash');
    expect(ev).toContain('appear');
    expect(m.f[0].px).toBeGreaterThan(m.f[1].px); // crossed over
    expect(m.f[0].facing).toBe(-1); // and turned to face them
    // (spent, and a few points back from the Light's own trickle since)
    expect(Math.abs(m.f[0].meter - (300 - TUNE.flashCost))).toBeLessThan(8);
  });

  it('without Light it is just a dash', () => {
    const m = fightReady(2.4, 40);
    const ev = doubleFlick(m, ACT.DASH_R);
    expect(ev).not.toContain('flash');
    expect(m.f[0].px).toBeLessThan(m.f[1].px);
  });

  it('cannot be hit while gone', () => {
    // P2 throws a heavy straight that would land during the vanish
    const m = fightReady(1.0);
    let hit = false;
    for (let i = 0; i < 70; i++) {
      const a = { ...NO_INPUT, act: i === 0 || i === 3 ? ACT.DASH_R : 0 };
      const d = { ...NO_INPUT, strike: i === 2 ? strike(SK.HORIZ, BAND.MID, -1) : 0, refine: i === 3 ? REFINE.HEAVY : 0 };
      step(m, a, d);
      if (m.events.some((e) => e.t === 'hit' && e.a === 1)) hit = true;
    }
    expect(hit).toBe(false);
    expect(m.f[0].hp).toBe(ROSTER[0].hp);
  });

  it('Fade: a double flick back takes her well out of reach', () => {
    const m = fightReady(1.4);
    const x0 = m.f[0].px;
    const ev = doubleFlick(m, ACT.DASH_L);
    expect(ev).toContain('flash');
    expect(x0 - m.f[0].px).toBeGreaterThan(TUNE.fadeDist - 0.1);
    expect(m.f[0].facing).toBe(1);
  });

  it('with their back to the wall there is no behind: she arrives in front', () => {
    const m = fightReady(2.0);
    m.f[1].px = TUNE.arenaX - 0.2; m.f[0].px = m.f[1].px - 2.0;
    doubleFlick(m, ACT.DASH_R);
    expect(m.f[0].px).toBeLessThan(m.f[1].px);
    expect(Math.abs(m.f[0].px - m.f[1].px)).toBeLessThan(1.3);
  });

  it('Flashstep through a heavy, then strike their back: it lands harder', () => {
    const m = fightReady(1.3);
    const jab = ROSTER[0].moves.find((x) => x.id === 'jab')!;
    let appeared = -1, hit: { dmg: number; back: boolean } | null = null;
    for (let i = 0; i < 90; i++) {
      const a = { ...NO_INPUT, act: i === 2 || i === 5 ? ACT.DASH_R : 0, strike: appeared >= 0 && i === appeared + 1 ? strike(SK.TAP) : 0 };
      const d = { ...NO_INPUT, strike: i === 0 ? strike(SK.HORIZ, BAND.MID, -1) : 0, refine: i === 1 ? REFINE.HEAVY : 0 };
      step(m, a, d);
      for (const e of m.events) {
        if (e.t === 'appear' && appeared < 0) appeared = i;
        if (e.t === 'hit' && e.a === 0 && !hit) hit = { dmg: e.dmg, back: e.back };
      }
    }
    expect(appeared).toBeGreaterThan(0);
    expect(hit).not.toBeNull();
    expect(hit!.back).toBe(true);
    expect(hit!.dmg).toBeGreaterThan(jab.damage);
  });
});

describe('STRIKELIGHT', () => {
  const superStrike = strike(SK.SUPER);

  it('needs full Light', () => {
    // (well short of full: the Light trickles in on its own, so 299 would fill within the test)
    const m = fightReady(1.2, 250);
    const ev: string[] = [];
    for (let i = 0; i < 80; i++) { step(m, { ...NO_INPUT, strike: i === 0 ? superStrike : 0 }, NO_INPUT); for (const e of m.events) ev.push(e.t); }
    expect(ev).not.toContain('super');
    expect(m.f[0].meter).toBeGreaterThan(245);
  });

  it('freezes the screen, strikes through, spends the Light and throws them back the way she came', () => {
    const m = fightReady(1.4);
    const ev: string[] = [];
    let freezeFrames = 0;
    for (let i = 0; i < 160; i++) {
      step(m, { ...NO_INPUT, strike: i === 0 ? superStrike : 0 }, NO_INPUT);
      for (const e of m.events) ev.push(e.t);
      if (ev.includes('super') && !ev.includes('hit') && m.hitstop > 0) freezeFrames++;
    }
    expect(ev).toContain('super');
    expect(ev).toContain('hit');
    expect(freezeFrames).toBeGreaterThanOrEqual(25);
    expect(m.f[0].meter).toBeLessThan(15); // spent (and the trickle since)
    expect(m.f[1].hp).toBeLessThan(ROSTER[0].hp - 200);
    // she went through: now on the far side, and they went the other way
    expect(m.f[0].px).toBeGreaterThan(m.f[1].px);
  });

  it('connects point blank, sweeping through them', () => {
    for (const gap of [0.55, 0.9, 1.6, 2.4]) {
      const m = fightReady(gap);
      let hit = false;
      for (let i = 0; i < 120; i++) { step(m, { ...NO_INPUT, strike: i === 0 ? superStrike : 0 }, NO_INPUT); if (m.events.some((e) => e.t === 'hit')) hit = true; }
      expect(hit, `gap ${gap}`).toBe(true);
      expect(m.f[0].px, `gap ${gap}`).toBeGreaterThan(m.f[1].px);
    }
  });

  it('is invulnerable until it lands', () => {
    const m = fightReady(1.2);
    let p1Hit = false;
    for (let i = 0; i < 80; i++) {
      // P2 jabs the moment the freeze ends
      step(m, { ...NO_INPUT, strike: i === 0 ? superStrike : 0 }, { ...NO_INPUT, strike: i >= 1 && i <= 40 ? strike(SK.TAP) : 0 });
      if (m.events.some((e) => e.t === 'hit' && e.a === 1)) p1Hit = true;
      if (m.events.some((e) => e.t === 'hit' && e.a === 0)) break;
    }
    expect(p1Hit).toBe(false);
  });

  it('cancels out of a whiffed strike, even in its recovery', () => {
    const m = fightReady(3.0);
    const ev: string[] = [];
    for (let i = 0; i < 40; i++) {
      step(m, { ...NO_INPUT, strike: i === 0 ? strike(SK.HORIZ) : i === 1 ? 0 : 0, refine: i === 1 ? REFINE.HEAVY : 0 }, NO_INPUT);
      for (const e of m.events) ev.push(e.t);
    }
    expect(m.f[0].st).toBe(ST.ATTACK);
    step(m, { ...NO_INPUT, strike: superStrike }, NO_INPUT);
    for (const e of m.events) ev.push(e.t);
    expect(ev).toContain('super');
  });

  it('cancels out of a strike that connected', () => {
    const m = fightReady(0.62);
    const ev: string[] = [];
    let landed = -1;
    for (let i = 0; i < 160; i++) {
      // a jab, then the bolt drawn the moment the jab lands
      const s = i === 0 ? strike(SK.TAP) : i === landed + 1 ? superStrike : 0;
      step(m, { ...NO_INPUT, strike: s }, NO_INPUT);
      for (const e of m.events) { ev.push(e.t); if (e.t === 'hit' && landed < 0) landed = i; }
    }
    expect(ev.filter((t) => t === 'hit').length).toBe(2);
    expect(ev).toContain('super');
  });
});

describe('Lantern Spark and Stormcall', () => {
  const power = (which: number) => encodeStrike({ kind: SK.SUPER, band: BAND.MID, dir: 1, speed: which });
  const run = (m: Match, p1: (i: number) => FrameInput, p2: (i: number) => FrameInput = () => NO_INPUT, n = 120) => {
    const ev: string[] = [];
    for (let i = 0; i < n; i++) { step(m, p1(i), p2(i)); for (const e of m.events) ev.push(e.t); }
    return ev;
  };

  it('a Spark costs a cell, flies along the roof and hits them from across the stage', () => {
    const m = fightReady(3.0, 100);
    const ev = run(m, (i) => ({ ...NO_INPUT, strike: i === 0 ? power(1) : 0 }));
    expect(ev).toContain('spark');
    expect(ev).toContain('hit');
    expect(m.f[0].meter).toBeLessThan(100); // spent (the hit gives a little back)
    expect(m.f[1].hp).toBeLessThan(1000);
  });

  it('a guard stops a Spark, and a jump clears it', () => {
    const g = fightReady(3.0, 100);
    const evG = run(g, (i) => ({ ...NO_INPUT, strike: i === 0 ? power(1) : 0 }), () => ({ ...NO_INPUT, hold: true }));
    expect(evG).toContain('block');
    expect(evG).not.toContain('hit');
    const j = fightReady(3.0, 100);
    // P2 jumps as the Spark arrives (P2 faces left: jumping straight up)
    const evJ = run(j, (i) => ({ ...NO_INPUT, strike: i === 0 ? power(1) : 0 }), (i) => ({ ...NO_INPUT, act: i === 22 ? ACT.JUMP_UP : 0 }));
    expect(evJ).toContain('spark');
    expect(evJ).not.toContain('hit');
  });

  it('without the Light there is no Spark', () => {
    const m = fightReady(3.0, 60);
    const ev = run(m, (i) => ({ ...NO_INPUT, strike: i === 0 ? power(1) : 0 }));
    expect(ev).not.toContain('spark');
  });

  it('Stormcall: the ring lands under them; stay and the lightning throws them up, walk out and it misses', () => {
    const stay = fightReady(2.0, 200);
    const evS = run(stay, (i) => ({ ...NO_INPUT, strike: i === 0 ? power(2) : 0 }));
    expect(evS).toContain('storm');
    expect(evS).toContain('stormStrike');
    expect(evS).toContain('hit');
    expect(stay.f[0].meter).toBeLessThan(200);
    const walk = fightReady(2.0, 200);
    // P2 walks away (screen right) as the ring appears. (From frame 19 it cleared the ring by 4 mm with an instant
    // walk; a walk now takes a few frames to reach full speed, so the step out starts three frames sooner)
    const evW = run(walk, (i) => ({ ...NO_INPUT, strike: i === 0 ? power(2) : 0 }), (i) => ({ ...NO_INPUT, walk: i > 15 ? 100 : 0 }));
    expect(evW).toContain('stormStrike');
    expect(evW).not.toContain('hit');
  });

  it('a standing guard holds the storm off', () => {
    const m = fightReady(2.0, 200);
    const ev = run(m, (i) => ({ ...NO_INPUT, strike: i === 0 ? power(2) : 0 }), () => ({ ...NO_INPUT, hold: true }));
    expect(ev).toContain('block');
    expect(ev).not.toContain('hit');
  });
});
