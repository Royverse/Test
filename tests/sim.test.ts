import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { selfPlay } from '../src/ai/selfplay';
import { playReplay, encodeReplay, decodeReplay } from '../src/sim/replay';
import { icos, isin, TURN } from '../src/sim/fmath';
import { createMatch, defaultConfig, step } from '../src/sim/match';
import { hashMatch, cloneMatch } from '../src/sim/hash';
import { ACT, NO_INPUT, packInput, unpackInput, PH } from '../src/sim/types';

describe('determinism', () => {
  it('a recorded 2-minute bot match replays to identical hashes, twice', () => {
    const rec = selfPlay(20261205, [4, 4], { maxFrames: 60 * 120, hashes: true, cfg: { roundFrames: 60 * 99, roundsToWin: 9 } });
    const json = encodeReplay(rec.replay);
    const a = playReplay(decodeReplay(json));
    const b = playReplay(decodeReplay(json));
    expect(a.length).toBe(60 * 120);
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i] || a[i] !== rec.hashes[i]) throw new Error(`hash diverged at frame ${i}`);
    }
    // the match actually happened: someone got hit
    expect(rec.m.f[0].hp + rec.m.f[1].hp).toBeLessThan(2000 * 9);
  });

  it('cloning mid-match and stepping both copies stays in lockstep (rollback-ready)', () => {
    const rec = selfPlay(7, [3, 3], { maxFrames: 900 });
    const m = createMatch(rec.replay.cfg);
    for (let i = 0; i < 600; i++) step(m, unpackInput(rec.replay.inputs[0][i]), unpackInput(rec.replay.inputs[1][i]));
    const c = cloneMatch(m);
    for (let i = 600; i < 900; i++) {
      const a = unpackInput(rec.replay.inputs[0][i]), b = unpackInput(rec.replay.inputs[1][i]);
      step(m, a, b); step(c, a, b);
      expect(hashMatch(c)).toBe(hashMatch(m));
    }
  });

  it('inputs pack into 32 bits and back', () => {
    const i = { walk: -37, hold: true, crouch: false, act: 5, strike: 0b10101011, refine: 2, charge: true };
    expect(unpackInput(packInput(i))).toEqual(i);
    expect(unpackInput(packInput(NO_INPUT))).toEqual({ ...NO_INPUT });
  });

  it('a match plays out to a winner', () => {
    const r = selfPlay(3, [3, 3]);
    expect(r.m.phase).toBe(PH.MATCH_END);
    expect([0, 1, 2]).toContain(r.m.winner);
  });
});

describe('sim purity', () => {
  it('src/sim uses no wall clock, no Math.random, no engine-dependent maths, no DOM, no three.js', () => {
    const dir = join(__dirname, '../src/sim');
    const banned = [/Math\.random/, /Date\.now|new Date|performance\.now/, /Math\.(sin|cos|tan|atan2?|asin|acos|pow|exp|log\w*|hypot|cbrt|sinh|cosh|tanh)\b/, /\bwindow\b|\bdocument\b|navigator/, /from 'three'/];
    for (const file of readdirSync(dir)) {
      const src = readFileSync(join(dir, file), 'utf8').replace(/\/\/.*$/gm, '');
      for (const re of banned) expect(re.test(src), `${file} uses ${re}`).toBe(false);
    }
  });

  it('table trig is accurate and symmetric', () => {
    for (let a = 0; a < TURN; a += 37) {
      const ref = (a / TURN) * 2 * 3.141592653589793;
      expect(Math.abs(isin(a) - Math.sin(ref))).toBeLessThan(1e-12);
      expect(Math.abs(icos(a) - Math.cos(ref))).toBeLessThan(1e-12);
    }
    expect(isin(0)).toBe(0);
    expect(isin(TURN / 4)).toBe(1);
  });

  it('hashing sees a one-bit difference', () => {
    const m = createMatch(defaultConfig(1));
    const c = cloneMatch(m);
    c.f[1].px += 1e-15;
    expect(hashMatch(c)).not.toBe(hashMatch(m));
  });
});

describe('slips', () => {
  // the camera stands on the -n side of the axis, n = (az, -ax): a slip that steps toward it has a negative w
  const slipW = (act: number, who: 0 | 1) => {
    const m = createMatch(defaultConfig(3));
    while (m.phase !== PH.FIGHT) step(m, NO_INPUT, NO_INPUT);
    const f = m.f[who];
    const nx = m.az, nz = -m.ax;
    const w0 = f.px * nx + f.pz * nz;
    const inp = { ...NO_INPUT, act };
    if (who === 0) step(m, inp, NO_INPUT); else step(m, NO_INPUT, inp);
    for (let i = 0; i < 12; i++) step(m, NO_INPUT, NO_INPUT);
    return f.px * nx + f.pz * nz - w0;
  };
  it('go both ways, left and right on the screen, for either side', () => {
    // P1 (on the left) turns the view left by stepping toward the camera; P2 (on the right) by stepping away
    expect(slipW(ACT.SLIP_L, 0)).toBeLessThan(-0.1);
    expect(slipW(ACT.SLIP_R, 0)).toBeGreaterThan(0.1);
    expect(slipW(ACT.SLIP_L, 1)).toBeGreaterThan(0.1);
    expect(slipW(ACT.SLIP_R, 1)).toBeLessThan(-0.1);
  });
});
