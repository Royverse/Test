// The Lantern String: tapping on through the jab throws the cross, the lead hook and the spinning backfist, on hit,
// on block and on a whiff.
import { describe, expect, it } from 'vitest';
import { ROSTER } from '../src/fighters';
import { createMatch, defaultConfig, step } from '../src/sim/match';
import { BAND, NO_INPUT, PH, SK, ST, encodeStrike, type FrameInput, type Match } from '../src/sim/types';

const vela = ROSTER[0];
const tap = encodeStrike({ kind: SK.TAP, band: BAND.MID, dir: 1, speed: 0 });

function ready(gap: number): Match {
  const m = createMatch({ ...defaultConfig(1), introFrames: 1, roundFrames: 99999 });
  step(m, NO_INPUT, NO_INPUT);
  expect(m.phase).toBe(PH.FIGHT);
  m.f[0].px = -gap / 2; m.f[1].px = gap / 2;
  return m;
}

/**
 * P1 taps `n` times: the first at once, each next one on the beat a player taps to, as the link before it lands (its
 * last active frame); `every` instead taps blindly every so many frames. Returns the moves P1 started and the events.
 */
function tapString(m: Match, n: number, every = 0, def: FrameInput = NO_INPUT) {
  const started: string[] = [];
  const ev: string[] = [];
  let taps = 0, tappedFor = -1;
  for (let i = 0; i < 240; i++) {
    const f = m.f[0];
    let now = false;
    if (every) now = i % every === 0;
    else if (i === 0) now = true;
    else if (f.st === ST.ATTACK && f.move !== tappedFor) {
      const mv = vela.moves[f.move];
      if (f.moveF >= mv.startup + mv.active - 1) { now = true; tappedFor = f.move; }
    }
    if (i === 0) tappedFor = -2;
    const a = { ...NO_INPUT, strike: now && taps < n ? tap : 0 };
    if (now && taps < n) taps++;
    step(m, a, def);
    for (const e of m.events) {
      ev.push(e.t);
      if (e.t === 'start' && e.p === 0) started.push(vela.moves[e.move].id);
    }
  }
  return { started, ev };
}

describe('the Lantern String', () => {
  it('four taps on a standing target: jab, cross, hook, spinning backfist, all landing, and down they go', () => {
    const m = ready(1.0);
    const { started, ev } = tapString(m, 4);
    expect(started).toEqual(['jab', 'one_two', 'lantern_hook', 'comet_spin']);
    expect(ev.filter((e) => e === 'hit').length).toBe(4);
    expect([ST.KNOCKDOWN, ST.GETUP, ST.IDLE]).toContain(m.f[1].st);
    expect(m.f[1].hp).toBeLessThan(1000 - 180);
  });

  it('the string flows on a whiff too (but the backfist still ends wide open)', () => {
    const m = ready(3.2);
    const { started, ev } = tapString(m, 4);
    expect(started).toEqual(['jab', 'one_two', 'lantern_hook', 'comet_spin']);
    expect(ev).not.toContain('hit');
  });

  it('a lone tap is just the jab, and the next tap after it has finished is a jab again', () => {
    const m = ready(3.2);
    const { started } = tapString(m, 2, 45);
    expect(started).toEqual(['jab', 'jab']);
  });

  it('every link of the string combos into the next on hit', () => {
    for (const id of ['jab', 'one_two', 'lantern_hook']) {
      const mv = vela.moves.find((x) => x.id === id)!;
      const next = vela.moves.find((x) => x.id === mv.chain)!;
      // the defender is still in hitstun when the next link's first active frame arrives
      const firstHitFrame = mv.startup;
      expect(mv.hitstun - (mv.cancel![0] - firstHitFrame), `${id} -> ${next.id}`).toBeGreaterThanOrEqual(next.startup - 1);
    }
  });
});
