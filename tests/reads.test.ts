// Reads that pay: a Perfect Guard (the guard put up just before the hit), a PUNISH (a hit on a strike's recovery), and
// the crumple a heavy counter or punish causes.
import { describe, expect, it } from 'vitest';
import { ROSTER } from '../src/fighters';
import { createMatch, defaultConfig, step, TUNE } from '../src/sim/match';
import { BAND, NO_INPUT, PH, REFINE, SK, ST, encodeStrike, type FrameInput, type Match, type SimEvent } from '../src/sim/types';
import { selfPlay } from '../src/ai/selfplay';
import { frameData } from '../src/sim/framedata';

const vela = ROSTER[0];
const mv = (id: string) => vela.moves.find((x) => x.id === id)!;
const tap = encodeStrike({ kind: SK.TAP, band: BAND.MID, dir: 1, speed: 0 });
const tapL = encodeStrike({ kind: SK.TAP, band: BAND.MID, dir: -1, speed: 0 });
/** a straight toward the other fighter: P1 faces screen-right, P2 screen-left */
const straight = (band: number, dir: number) => encodeStrike({ kind: SK.HORIZ, band, dir, speed: 0 });

function ready(gap: number): Match {
  const m = createMatch({ ...defaultConfig(1), introFrames: 1, roundFrames: 99999 });
  step(m, NO_INPUT, NO_INPUT);
  expect(m.phase).toBe(PH.FIGHT);
  m.f[0].px = -gap / 2; m.f[1].px = gap / 2;
  return m;
}

/** step until either input function says stop; collect events */
function run(m: Match, n: number, p1: (i: number) => FrameInput, p2: (i: number) => FrameInput): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < n; i++) { step(m, p1(i), p2(i)); out.push(...m.events); }
  return out;
}

const guard = { ...NO_INPUT, hold: true };

/** the loop index on which P1's jab, thrown at index 0 from 1 m, meets a held guard */
function jabContact(): number {
  const m = ready(1.0);
  for (let i = 0; i < 30; i++) {
    step(m, i === 0 ? { ...NO_INPUT, strike: tap } : NO_INPUT, guard);
    if (m.events.some((e) => e.t === 'block')) return i;
  }
  throw new Error('the jab never connected');
}

/** P1 jabs at frame 0; P2 puts the guard up `before` frames ahead of the contact (or holds it all along) */
function jabInto(before: number | 'held') {
  const m = ready(1.0);
  const hitAt = jabContact();
  const evs = run(m, 30, (i) => (i === 0 ? { ...NO_INPUT, strike: tap } : NO_INPUT),
    (i) => (before === 'held' || i >= hitAt - before ? guard : NO_INPUT));
  return { m, evs, block: evs.find((e) => e.t === 'block') as Extract<SimEvent, { t: 'block' }> | undefined };
}

describe('Perfect Guard', () => {
  it('the guard put up within the window of the hit is a Perfect Guard: no chip, shield and Light back', () => {
    for (let before = 0; before < TUNE.perfectWindow; before++) {
      const { m, block } = jabInto(before);
      expect(block, `guard ${before} frames ahead`).toBeDefined();
      expect(block!.perfect, `guard ${before} frames ahead`).toBe(true);
      expect(m.f[1].hp).toBe(vela.hp);
      expect(m.f[1].meter).toBeGreaterThanOrEqual(TUNE.perfectMeter);
      expect(m.f[0].meter).toBeLessThan(TUNE.meterStart + 10); // the attacker earns nothing from it (the round's opening cell and the trickle only)
    }
  });

  it('a guard held all along, or put up too early, is an ordinary block', () => {
    for (const before of ['held', TUNE.perfectWindow, TUNE.perfectWindow + 4] as const) {
      const { block } = jabInto(before);
      expect(block, `guard ${before}`).toBeDefined();
      expect(block!.perfect, `guard ${before}`).toBe(false);
    }
  });

  it('cuts the attacker\'s advantage: a heavy that is -10 on block becomes a punish of 18', () => {
    // P1's Comet Cross (heavy straight), blocked ordinarily and perfectly: compare the frames until each is free
    const freeGap = (before: number | 'held') => {
      const m = ready(1.1);
      const h = mv('straight_high_h');
      const strike = straight(BAND.HIGH, 1);
      const hitAt = h.startup; // (from 1.1 m it lands on its second active frame)
      let p1Free = -1, p2Free = -1;
      for (let i = 0; i < 80; i++) {
        const a = i === 0 ? { ...NO_INPUT, strike, refine: REFINE.HEAVY } : NO_INPUT;
        const b = before === 'held' || i >= hitAt - before ? guard : NO_INPUT;
        step(m, a, b);
        if (i > hitAt + 1 && p1Free < 0 && m.f[0].st === ST.IDLE) p1Free = m.frame;
        if (i > hitAt + 1 && p2Free < 0 && m.f[1].st === ST.IDLE) p2Free = m.frame;
      }
      return p1Free - p2Free;
    };
    const plain = freeGap('held'), perfect = freeGap(0);
    // (it connects on its second active frame from here, so a frame better than the table's -10)
    expect(Math.abs(plain + (frameData(mv('straight_high_h')).onBlock as number))).toBeLessThanOrEqual(1);
    expect(perfect - plain).toBe(TUNE.perfectStun);
  });

  it('a string can be perfect-guarded hit by hit, by lifting and pressing again in blockstun', () => {
    const m = ready(1.0);
    // P1 taps the string on the beat; P2 presses guard a frame before each link's first active frame
    let tapped = -1, pressNext = -1;
    const perfects: boolean[] = [];
    for (let i = 0; i < 150; i++) {
      const f = m.f[0];
      let strike = 0;
      if (i === 0) strike = tap;
      else if (f.st === ST.ATTACK && f.move !== tapped) {
        const cur = vela.moves[f.move];
        if (f.moveF >= cur.startup + cur.active - 1 && cur.chain && cur.chain !== 'comet_spin') { strike = tap; tapped = f.move; }
      }
      // the link about to land: press one frame before its first active frame (startup-2 on the frame it'll be stepped)
      let hold = false;
      if (f.st === ST.ATTACK) {
        const cur = vela.moves[f.move];
        hold = f.moveHit === 0 && f.moveF >= cur.startup - 2;
        if (hold) pressNext = i;
      }
      step(m, { ...NO_INPUT, strike }, { ...NO_INPUT, hold: hold || (pressNext >= 0 && i - pressNext < 2) });
      for (const e of m.events) if (e.t === 'block') perfects.push(e.perfect);
    }
    expect(perfects.length).toBeGreaterThanOrEqual(3);
    expect(perfects.every(Boolean)).toBe(true);
  });
});

describe('PUNISH and the crumple', () => {
  it('a heavy on a whiffed heavy\'s recovery is a PUNISH that crumples them; a jab then lands while they fold', () => {
    const m = ready(2.4);
    const evs: SimEvent[] = [];
    const heavy = straight(BAND.MID, 1), heavyL = straight(BAND.MID, -1);
    const sweep = mv('straight_mid_h');
    let phase = 0;
    for (let i = 0; i < 160; i++) {
      let p1: FrameInput = NO_INPUT, p2: FrameInput = NO_INPUT;
      if (i === 0) p2 = { ...NO_INPUT, strike: heavyL, refine: REFINE.HEAVY }; // P2 whiffs a Spine Kick
      const o = m.f[1];
      if (phase === 0 && o.st === ST.ATTACK && o.moveF === sweep.startup + sweep.active + 1) {
        // P1 is close and answers with its own heavy, which lands well inside P2's 22 frames of recovery
        m.f[0].px = o.px - 1.0;
        p1 = { ...NO_INPUT, strike: heavy, refine: REFINE.HEAVY }; phase = 1;
      }
      // the jab, the moment P1 is free again (the buffer holds it): they're still on their feet
      if (phase === 1 && o.st === ST.CRUMPLE && m.f[0].st === ST.ATTACK && m.f[0].moveF >= sweep.startup + sweep.active + sweep.recovery - 4) { p1 = { ...NO_INPUT, strike: tap }; phase = 2; }
      step(m, p1, p2); evs.push(...m.events);
    }
    const hits = evs.filter((e) => e.t === 'hit' && e.a === 0) as Extract<SimEvent, { t: 'hit' }>[];
    expect(hits.length).toBeGreaterThanOrEqual(2);
    expect(hits[0].punish).toBe(true);
    expect(hits[0].crumple).toBe(true);
    // 1.2x for the punish
    expect(hits[0].dmg).toBe(Math.floor(sweep.damage * TUNE.punishDamage + 0.5));
    // the follow-up is part of the same combo
    expect(hits[1].combo).toBe(2);
    expect(hits[1].crumple).toBe(false);
  });

  it('a crumple left alone ends as a knockdown, and a high passes over them once they are on their knees', () => {
    const m = ready(1.0);
    m.f[1].st = ST.CRUMPLE; m.f[1].stF = 0; m.f[1].stun = TUNE.crumpleFrames;
    let downAt = -1;
    for (let i = 0; i < TUNE.crumpleFrames + 4; i++) {
      step(m, NO_INPUT, NO_INPUT);
      if (downAt < 0 && m.f[1].st === ST.KNOCKDOWN) downAt = i;
    }
    expect(downAt).toBe(TUNE.crumpleFrames - 1);
    // on the knees, a jab (a high) whiffs
    const k = ready(1.0);
    k.f[1].st = ST.CRUMPLE; k.f[1].stF = TUNE.crumpleKneel + 2; k.f[1].stun = 30;
    const evs = run(k, 20, (i) => (i === 0 ? { ...NO_INPUT, strike: tap } : NO_INPUT), () => NO_INPUT);
    expect(evs.some((e) => e.t === 'hit')).toBe(false);
  });

  it('a counter hit with a heavy crumples; a light counter does not', () => {
    for (const [p1Strike, refine, expectCrumple] of [[straight(BAND.HIGH, 1), REFINE.HEAVY, true], [tap, 0, false]] as const) {
      const m = ready(1.15);
      const evs: SimEvent[] = [];
      for (let i = 0; i < 70; i++) {
        // P2 starts a slow overhead; P1 answers into its startup
        const p2 = i === 0 ? { ...NO_INPUT, strike: encodeStrike({ kind: SK.DOWN, band: BAND.MID, dir: -1, speed: 0 }), refine: REFINE.HEAVY } : NO_INPUT;
        const p1 = i === 1 ? { ...NO_INPUT, strike: p1Strike, refine } : NO_INPUT;
        step(m, p1, p2); evs.push(...m.events);
      }
      const hit = evs.find((e) => e.t === 'hit' && e.a === 0) as Extract<SimEvent, { t: 'hit' }> | undefined;
      expect(hit, String(expectCrumple)).toBeDefined();
      expect(hit!.counter).toBe(true);
      expect(hit!.crumple).toBe(expectCrumple);
    }
  });
});

describe('bots and the reads', () => {
  it('higher bots perfect-guard far more often, and punish', () => {
    const count = (lv: number) => {
      const t: Record<string, number> = {};
      for (let s = 0; s < 6; s++) { const r = selfPlay(900 + s, [lv, lv]); for (const k in r.tally) t[k] = (t[k] ?? 0) + r.tally[k]; }
      return t;
    };
    // (a low bot that guards late gets one now and then by accident, as a person would)
    const low = count(2), high = count(5);
    // (with Burst and twice the Light, low bots now get hit into more blockstrings: the margin is smaller than it was)
    expect(high.perfect ?? 0).toBeGreaterThan(1.3 * (low.perfect ?? 0));
    expect(high.punish ?? 0).toBeGreaterThan(0);
  });
});
