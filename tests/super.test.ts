// STRIKELIGHT is drawn in a moment of need, so it must not be lost: drawn while stunned, knocked down or being hit, it
// waits (half a second) and goes at the first moment it legally can.
import { describe, expect, it } from 'vitest';
import { createMatch, defaultConfig, step, TUNE } from '../src/sim/match';
import { BAND, NO_INPUT, PH, POWER, SK, ST, encodeStrike, type FrameInput, type Match } from '../src/sim/types';
import { moveOf } from '../src/fighters';

const BOLT = encodeStrike({ kind: SK.SUPER, band: BAND.MID, dir: 1, speed: POWER.STRIKELIGHT });
const JAB = encodeStrike({ kind: SK.TAP, band: BAND.MID, dir: 1, speed: 0 });

function fight(): Match {
  const m = createMatch(defaultConfig(7));
  for (let i = 0; i < 400 && m.phase !== PH.FIGHT; i++) step(m, NO_INPUT, NO_INPUT);
  expect(m.phase).toBe(PH.FIGHT);
  m.f[0].meter = TUNE.meterMax;
  return m;
}

/** step until fighter 0 starts its super (or `max` frames pass); the frame it started on, or -1 */
function untilSuper(m: Match, first: FrameInput, max: number, each?: (i: number) => void): number {
  for (let i = 0; i < max; i++) {
    each?.(i);
    step(m, i === 0 ? first : NO_INPUT, NO_INPUT);
    if (m.events.some((e) => e.t === 'super' && e.p === 0)) return i;
  }
  return -1;
}

function stun(m: Match, st: number, frames: number): void {
  const f = m.f[0];
  f.st = st; f.stF = 0; f.stun = frames; f.move = -1;
}

describe('STRIKELIGHT is never lost', () => {
  it('drawn early in blockstun, it goes as a reversal on the first free frame', () => {
    const m = fight();
    stun(m, ST.BLOCKSTUN, 20); // longer than the ordinary 8-frame buffer
    const at = untilSuper(m, { ...NO_INPUT, strike: BOLT }, 40);
    expect(at).toBeGreaterThanOrEqual(20);
    expect(at).toBeLessThanOrEqual(22);
    expect(moveOf(m.f[0].char, m.f[0].move).kind).toBe('super');
  });

  it('stays armed through a hit that clears the buffer', () => {
    const m = fight();
    stun(m, ST.HITSTUN, 16);
    const at = untilSuper(m, { ...NO_INPUT, strike: BOLT }, 40, (i) => {
      if (i === 6) { const f = m.f[0]; f.buf = 0; f.bufF = 0; f.stun = 12; } // hit again: the buffer goes, the stun renews
    });
    expect(at).toBeGreaterThan(6);
    expect(at).toBeLessThan(TUNE.superBuffer);
  });

  it('goes on waking, out of a knockdown', () => {
    const m = fight();
    stun(m, ST.KNOCKDOWN, 4);
    const at = untilSuper(m, { ...NO_INPUT, strike: BOLT }, 60);
    expect(at).toBeGreaterThan(4);
    expect(at).toBeLessThan(TUNE.superBuffer);
  });

  it('waits half a second, no longer', () => {
    const m = fight();
    stun(m, ST.HITSTUN, TUNE.superBuffer + 10);
    expect(untilSuper(m, { ...NO_INPUT, strike: BOLT }, 80)).toBe(-1);
    expect(m.f[0].meter).toBe(TUNE.meterMax);
  });

  it('another strike drawn after it disarms it', () => {
    const m = fight();
    stun(m, ST.BLOCKSTUN, 14);
    const at = untilSuper(m, { ...NO_INPUT, strike: BOLT }, 40, (i) => {
      if (i === 10) step(m, { ...NO_INPUT, strike: JAB }, NO_INPUT);
    });
    expect(at).toBe(-1);
  });

  it('does nothing without full Light, and costs nothing', () => {
    const m = fight();
    m.f[0].meter = 200;
    expect(untilSuper(m, { ...NO_INPUT, strike: BOLT }, 40)).toBe(-1);
    expect(m.f[0].meter).toBeGreaterThanOrEqual(200);
  });
});
