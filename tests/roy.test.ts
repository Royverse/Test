// Roy, the Technomancer: his move list is complete, and his three powers do what the move list says. The Arc Bolt
// is a faster shot, Grid Lock comes up out of the floor (a low), and STORMBOW's arrow crosses the roof in a few frames
// and goes straight through a Spark.
import { describe, expect, it } from 'vitest';
import { ROSTER, moveIndex } from '../src/fighters';
import { ROY } from '../src/fighters/roy';
import { createMatch, defaultConfig, resolveStrike, shotOf, step, TUNE } from '../src/sim/match';
import { selfPlay } from '../src/ai/selfplay';
import { playReplay, encodeReplay, decodeReplay } from '../src/sim/replay';
import { ACT, BAND, NO_INPUT, PH, POWER, SK, SPEED, encodeStrike, type FrameInput, type Match } from '../src/sim/types';

const ROY_I = ROSTER.indexOf(ROY);
const power = (which: number) => encodeStrike({ kind: SK.SUPER, band: BAND.MID, dir: 1, speed: which });

function ready(gap: number, chars: [number, number] = [ROY_I, 0], meter = 300): Match {
  const m = createMatch({ ...defaultConfig(1, chars), introFrames: 1, roundFrames: 99999 });
  step(m, NO_INPUT, NO_INPUT);
  expect(m.phase).toBe(PH.FIGHT);
  m.f[0].px = -gap / 2; m.f[1].px = gap / 2;
  m.f[0].meter = meter; m.f[1].meter = meter;
  return m;
}

function run(m: Match, p1: (i: number) => FrameInput, p2: (i: number) => FrameInput = () => NO_INPUT, n = 120) {
  const ev: { t: string; i: number; e: (typeof m.events)[number] }[] = [];
  for (let i = 0; i < n; i++) { step(m, p1(i), p2(i)); for (const e of m.events) ev.push({ t: e.t, i, e }); }
  return ev;
}

describe('Roy', () => {
  it('is in the roster with every move the input layer can ask for', () => {
    expect(ROY_I).toBeGreaterThan(0);
    for (const id of ['jab', 'crouch_jab', 'grab', 'air_kick', 'air_axe', 'rising_l', 'overhead_l', 'spark', 'storm', 'strikelight'])
      expect(() => moveIndex(ROY, id), id).not.toThrow();
    for (const band of ['high', 'mid', 'low']) for (const k of ['straight', 'hook']) expect(() => moveIndex(ROY, `${k}_${band}_l`)).not.toThrow();
    // every link, heavy and hook a move names is one of his own
    for (const mv of ROY.moves) for (const id of [mv.chain, mv.heavy, mv.hook]) if (id) expect(() => moveIndex(ROY, id), `${mv.id} -> ${id}`).not.toThrow();
    // ids are unique, names are his own
    expect(new Set(ROY.moves.map((x) => x.id)).size).toBe(ROY.moves.length);
    expect(ROY.moves.find((x) => x.kind === 'super')!.name).toBe('STORMBOW');
  });

  it('every stroke resolves to one of his moves, on the ground and in the air', () => {
    const m = ready(2);
    const f = m.f[0];
    for (const kind of [SK.TAP, SK.HORIZ, SK.UP, SK.DOWN, SK.HOOK, SK.GRAB, SK.SUPER])
      for (const band of [BAND.HIGH, BAND.MID, BAND.LOW])
        for (const speed of [SPEED.NORMAL, SPEED.FAST, POWER.SPARK, POWER.STORM]) {
          const mv = resolveStrike(f, encodeStrike({ kind, band, dir: 1, speed }));
          if (mv) expect(ROY.moves).toContain(mv);
        }
  });

  it('the Arc Bolt costs a cell and gets there much sooner than a Lantern Spark', () => {
    const arrival = (chars: [number, number]) => {
      const m = ready(4.0, chars, 100);
      const ev = run(m, (i) => ({ ...NO_INPUT, strike: i === 0 ? power(POWER.SPARK) : 0 }));
      const hit = ev.find((x) => x.t === 'hit');
      expect(hit, `chars ${chars}`).toBeDefined();
      expect(m.f[0].meter).toBeLessThan(100);
      return hit!.i;
    };
    const roy = arrival([ROY_I, 0]), vela = arrival([0, 0]);
    expect(roy).toBeLessThan(vela - 8);
  });

  it('Grid Lock is a low: a crouch guard stops it, a standing guard does not', () => {
    const go = (crouch: boolean) => {
      const m = ready(3.0, [ROY_I, 0], 200);
      const ev = run(m, (i) => ({ ...NO_INPUT, strike: i === 0 ? power(POWER.STORM) : 0 }), () => ({ ...NO_INPUT, hold: true, crouch }));
      expect(ev.some((x) => x.t === 'storm')).toBe(true);
      return ev;
    };
    const crouched = go(true);
    expect(crouched.some((x) => x.t === 'block')).toBe(true);
    expect(crouched.some((x) => x.t === 'hit')).toBe(false);
    const standing = go(false);
    expect(standing.some((x) => x.t === 'hit')).toBe(true);
  });

  it('Grid Lock lands where they stood: a dash out of the grid avoids it', () => {
    const m = ready(3.0, [ROY_I, 0], 0);
    m.f[0].meter = 200;
    // P2 (on the right, facing left) dashes back, away from the grid, once it is down
    const ev = run(m, (i) => ({ ...NO_INPUT, strike: i === 0 ? power(POWER.STORM) : 0 }), (i) => ({ ...NO_INPUT, act: i === 20 ? ACT.DASH_R : 0 }));
    const strike = ev.find((x) => x.t === 'stormStrike');
    expect(strike).toBeDefined();
    expect(ev.some((x) => x.t === 'hit')).toBe(false);
  });

  it('STORMBOW: the freeze, then an arrow that crosses the roof and floors them', () => {
    const m = ready(4.5);
    let freeze = 0;
    const ev: string[] = [];
    for (let i = 0; i < 160; i++) {
      step(m, { ...NO_INPUT, strike: i === 0 ? power(POWER.STRIKELIGHT) : 0 }, NO_INPUT);
      for (const e of m.events) ev.push(e.t);
      if (ev.includes('super') && !ev.includes('spark') && m.hitstop > 0) freeze++;
    }
    expect(ev).toContain('super');
    expect(ev).toContain('spark');
    expect(ev).toContain('hit');
    expect(ev).toContain('knockdown');
    expect(freeze).toBeGreaterThanOrEqual(30);
    expect(m.f[0].meter).toBeLessThan(15); // spent (and the trickle since)
    expect(m.f[1].hp).toBeLessThan(ROSTER[0].hp - 200);
    // he stays where he stood: it is the arrow that travels
    expect(m.f[0].px).toBeLessThan(-2.0);
  });

  it('STORMBOW goes straight through a Spark coming the other way, and a guard still stops it', () => {
    const m = ready(5.0);
    const ev = run(m, (i) => ({ ...NO_INPUT, strike: i === 4 ? power(POWER.STRIKELIGHT) : 0 }), (i) => ({ ...NO_INPUT, strike: i === 0 ? power(POWER.SPARK) : 0 }), 160);
    const ends = ev.filter((x) => x.t === 'sparkEnd').map((x) => x.e as { p: number; how: string });
    expect(ends.some((e) => e.p === 1 && e.how === 'clash')).toBe(true); // her Spark went out
    expect(ends.some((e) => e.p === 0 && e.how === 'clash')).toBe(false); // his arrow didn't
    expect(ev.some((x) => x.t === 'hit' && (x.e as { a: number }).a === 0)).toBe(true);

    const g = ready(4.0);
    const evG = run(g, (i) => ({ ...NO_INPUT, strike: i === 0 ? power(POWER.STRIKELIGHT) : 0 }), () => ({ ...NO_INPUT, hold: true }), 160);
    expect(evG.some((x) => x.t === 'block' || x.t === 'guardbreak')).toBe(true);
    expect(evG.some((x) => x.t === 'hit')).toBe(false);
    expect(g.f[1].hp).toBeLessThan(ROSTER[0].hp); // chip
  });

  it('the arrow is too fast to tunnel through anyone, and too low to jump on reaction', () => {
    const s = shotOf(ROY.moves.find((x) => x.kind === 'super'));
    expect(s.v).toBeLessThan(2 * (s.r + 0.18)); // a step never jumps clean over a body
    const apex = TUNE.jumpVy ** 2 / (2 * TUNE.gravity);
    expect(s.clear).toBeGreaterThan(apex * 0.9);
  });

  it('a Roy vs Vela bot match replays exactly', () => {
    const rec = selfPlay(20261208, [4, 4], { maxFrames: 60 * 60, hashes: true, cfg: { chars: [ROY_I, 0], roundFrames: 60 * 99, roundsToWin: 9 } });
    const a = playReplay(decodeReplay(encodeReplay(rec.replay)));
    for (let i = 0; i < a.length; i++) if (a[i] !== rec.hashes[i]) throw new Error(`hash diverged at frame ${i}`);
    expect(rec.m.f[0].hp + rec.m.f[1].hp).toBeLessThan((ROY.hp + ROSTER[0].hp) * 9);
  });
});
