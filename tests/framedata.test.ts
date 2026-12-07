// The frame data in the move files must be what the simulation actually does.
import { describe, expect, it } from 'vitest';
import { ROSTER, moveIndex } from '../src/fighters';
import { frameData, lintMove } from '../src/sim/framedata';
import { createMatch, defaultConfig, step, resolveStrike } from '../src/sim/match';
import { BAND, NO_INPUT, PH, REFINE, SK, ST, encodeStrike, type FrameInput, type Match } from '../src/sim/types';
import type { MoveDef } from '../src/fighters/types';

function fightReady(gap: number): Match {
  const m = createMatch({ ...defaultConfig(1), introFrames: 1, roundFrames: 99999 });
  step(m, NO_INPUT, NO_INPUT); // intro ends
  expect(m.phase).toBe(PH.FIGHT);
  m.f[0].px = -gap / 2; m.f[1].px = gap / 2;
  return m;
}

/** The strike command (and refines) that produce a move. */
function commandFor(mv: MoveDef): { strike: number; refines: number[]; crouch: boolean } | null {
  const band = mv.level === 0 ? BAND.HIGH : mv.level === 2 ? BAND.LOW : BAND.MID;
  const s = (kind: number, b: number = BAND.MID, dir = 1) => encodeStrike({ kind, band: b, dir, speed: 0 });
  switch (mv.id) {
    case 'jab': return { strike: s(SK.TAP), refines: [], crouch: false };
    case 'crouch_jab': return { strike: s(SK.TAP), refines: [], crouch: true };
    case 'grab': return null;
  }
  if (mv.link) return null; // reached by tapping on through a string (tests/strings.test.ts)
  if (mv.air) return null;
  const heavy = mv.weight === 'heavy' ? [REFINE.HEAVY] : [];
  if (mv.kind === 'straight') return { strike: s(SK.HORIZ, band), refines: heavy, crouch: false };
  if (mv.kind === 'rising') return { strike: s(SK.UP), refines: heavy, crouch: false };
  if (mv.kind === 'overhead') return { strike: s(SK.DOWN), refines: heavy, crouch: false };
  if (mv.kind === 'hook') return { strike: s(SK.HOOK, band), refines: heavy, crouch: false };
  return null;
}

function measure(mv: MoveDef, block: boolean) {
  const m = fightReady(0.62);
  const cmd = commandFor(mv)!;
  const lowGuard = mv.level === 2;
  const def: FrameInput = { ...NO_INPUT, hold: block, crouch: block && lowGuard };
  if (cmd.crouch) {
    step(m, { ...NO_INPUT, crouch: true }, def);
  }
  let impact = -1, startF = -1, aFree = -1, dFree = -1, outcome = '';
  const refines = [...cmd.refines];
  for (let i = 0; i < 200; i++) {
    const a: FrameInput = { ...NO_INPUT, crouch: cmd.crouch, strike: i === 0 ? cmd.strike : 0, refine: i === 1 && refines.length ? refines.shift()! : 0 };
    step(m, a, def);
    if (i === 0) startF = m.frame;
    for (const e of m.events) if ((e.t === 'hit' || e.t === 'block') && impact < 0) { impact = m.frame; outcome = e.t; }
    if (m.hitstop > 0) continue;
    const A = m.f[0], D = m.f[1];
    if (impact > 0 && aFree < 0 && (A.st === ST.IDLE || A.st === ST.CROUCH)) aFree = m.frame;
    if (impact > 0 && dFree < 0 && (D.st === ST.IDLE || D.st === ST.CROUCH || D.st === ST.WALK)) dFree = m.frame;
    if (aFree > 0 && dFree > 0) break;
  }
  return { impact, startF, aFree, dFree, outcome, m };
}

describe('frame data matches the simulation', () => {
  const vela = ROSTER[0];
  for (const mv of vela.moves) {
    const cmd = commandFor(mv);
    if (!cmd) continue;
    it(`${mv.id}: resolves from its gesture`, () => {
      const m = fightReady(1.4);
      const f = m.f[0];
      f.crouch = cmd.crouch ? 1 : 0;
      const base = resolveStrike(f, cmd.strike)!;
      const expectedBase = mv.weight === 'heavy' ? vela.moves.find((x) => x.heavy === mv.id)! : mv;
      expect(base.id).toBe(expectedBase.id);
    });
    const fd = frameData(mv);
    if (fd.onBlock !== null && mv.level !== 3 || mv.level === 3) {
      it(`${mv.id}: impact on frame ${mv.startup} and ${fd.onBlock} on block`, () => {
        const r = measure(mv, true);
        expect(r.outcome).toBe('block');
        const hitstop = 0; void hitstop;
        // frames from the strike's first frame to impact, not counting frozen hitstop frames before impact (none)
        expect(r.impact - r.startF + 1).toBe(mv.startup);
        expect(r.dFree - r.aFree).toBe(fd.onBlock);
      });
    }
    if (typeof fd.onHit === 'number') {
      it(`${mv.id}: ${fd.onHit} on hit`, () => {
        const r = measure(mv, false);
        expect(r.outcome).toBe('hit');
        expect(r.dFree - r.aFree).toBe(fd.onHit);
      });
    }
  }

  it('the grab beats guard, and the same gesture breaks it', () => {
    const grab = encodeStrike({ kind: SK.HORIZ, band: BAND.MID, dir: -1, speed: 0 });
    // no break
    let m = fightReady(0.7);
    let thrown = false;
    for (let i = 0; i < 120; i++) {
      step(m, { ...NO_INPUT, strike: i === 0 ? grab : 0 }, { ...NO_INPUT, hold: true });
      if (m.events.some((e) => e.t === 'throw')) thrown = true;
    }
    expect(thrown).toBe(true);
    expect(m.f[1].hp).toBe(ROSTER[0].hp - ROSTER[0].moves[moveIndex(ROSTER[0], 'grab')].damage);
    // break: the defender (facing -1) swipes back toward themselves = screen right
    m = fightReady(0.7);
    let teched = false, grabbedAt = -1;
    for (let i = 0; i < 120; i++) {
      const breakNow = grabbedAt > 0 && m.frame === grabbedAt + 6;
      step(m, { ...NO_INPUT, strike: i === 0 ? grab : 0 }, { ...NO_INPUT, hold: true, strike: breakNow ? encodeStrike({ kind: SK.HORIZ, band: BAND.MID, dir: 1, speed: 0 }) : 0 });
      if (m.events.some((e) => e.t === 'grab')) grabbedAt = m.frame;
      if (m.events.some((e) => e.t === 'tech')) teched = true;
    }
    expect(teched).toBe(true);
    expect(m.f[1].hp).toBe(ROSTER[0].hp);
  });

  it('highs whiff over a crouching fighter; lows need a crouch guard; overheads beat it', () => {
    const run = (strike: number, def: FrameInput, refine = 0) => {
      const m = fightReady(0.62);
      const out: string[] = [];
      for (let i = 0; i < 60; i++) {
        step(m, { ...NO_INPUT, strike: i === 0 ? strike : 0, refine: i === 1 ? refine : 0 }, def);
        for (const e of m.events) if (e.t === 'hit' || e.t === 'block') out.push(e.t);
      }
      return out[0] ?? 'whiff';
    };
    const S = (kind: number, band: number) => encodeStrike({ kind, band, dir: 1, speed: 0 });
    const crouchGuard = { ...NO_INPUT, hold: true, crouch: true };
    const standGuard = { ...NO_INPUT, hold: true };
    expect(run(S(SK.HORIZ, BAND.HIGH), crouchGuard)).toBe('whiff');
    expect(run(S(SK.HORIZ, BAND.LOW), standGuard)).toBe('hit');
    expect(run(S(SK.HORIZ, BAND.LOW), crouchGuard)).toBe('block');
    expect(run(S(SK.DOWN, BAND.MID), crouchGuard)).toBe('hit');
    expect(run(S(SK.DOWN, BAND.MID), standGuard)).toBe('block');
    expect(run(S(SK.HORIZ, BAND.MID), crouchGuard)).toBe('hit');
  });

  it('a slip makes a straight whiff, but a hook tracks it', () => {
    const run = (kind: number) => {
      const m = fightReady(1.05);
      let res = 'whiff';
      for (let i = 0; i < 70; i++) {
        step(m, { ...NO_INPUT, strike: i === 0 ? encodeStrike({ kind, band: BAND.MID, dir: 1, speed: 0 }) : 0, refine: i === 1 ? REFINE.HEAVY : 0 },
          { ...NO_INPUT, act: i === 2 ? 6 : 0 });
        for (const e of m.events) if (e.t === 'hit') res = 'hit';
      }
      return res;
    };
    expect(run(SK.HORIZ)).toBe('whiff');
    expect(run(SK.HOOK)).toBe('hit');
  });
});

describe('fairness lint', () => {
  it('every tell is on screen long enough; nothing is fast, safe and strong', () => {
    const problems = ROSTER.flatMap((d) => d.moves.flatMap(lintMove));
    expect(problems).toEqual([]);
  });
});
