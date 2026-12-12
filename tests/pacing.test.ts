// Frame pacing and dynamic resolution (src/render/pacing.ts): what a frame says has passed is the display's beat,
// not rAF's jitter; game time keeps wall time; a stall resyncs instead of bursting; a 120 Hz phone draws an even 60;
// the render scale drops when frames miss, rises only after a calm, and never thrashes.
import { describe, expect, it } from 'vitest';
import { FramePacer, DynRes } from '../src/render/pacing';

/** a run of rAF callbacks at `hz`, each timestamp off by up to ±jitter ms (seeded) */
function callbacks(hz: number, n: number, jitter: number, seed = 3): number[] {
  let s = seed;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(1000 + (i * 1000) / hz + (rnd() - 0.5) * 2 * jitter);
  return out;
}

/** drive a pacer through callbacks; the dts of the frames it drew */
function run(p: FramePacer, ts: number[]): number[] {
  const dts: number[] = [];
  for (const t of ts) if (p.shouldDraw(t)) dts.push(p.frame(t));
  return dts;
}

describe('FramePacer', () => {
  it('turns jittery 60 Hz callbacks into an even 1/60 s and keeps game time on the wall clock', () => {
    const p = new FramePacer();
    const ts = callbacks(60, 600, 1.5);
    const dts = run(p, ts).slice(1);
    const even = dts.filter((d) => Math.abs(d - 1 / 60) < 1e-9).length;
    expect(even / dts.length).toBeGreaterThan(0.95);
    const game = dts.reduce((a, b) => a + b, 0), wall = (ts[ts.length - 1] - ts[0]) / 1000;
    expect(Math.abs(game - wall)).toBeLessThan(1 / 60);
  });

  it('finds a 120 Hz panel and, capped at 60, draws on every other refresh', () => {
    const p = new FramePacer(60);
    const dts = run(p, callbacks(120, 1200, 0.6)).slice(200);
    expect(Math.round(1 / p.refresh)).toBe(120);
    expect(p.interval).toBe(2);
    for (const d of dts) expect(d).toBeCloseTo(1 / 60, 6);
  });

  it('keeps 90 Hz at 90 (45 would be too few), and an uncapped 144 Hz at 144', () => {
    const p90 = new FramePacer(60);
    run(p90, callbacks(90, 600, 0.5));
    expect(Math.round(1 / p90.refresh)).toBe(90);
    expect(p90.interval).toBe(1);
    const p144 = new FramePacer();
    run(p144, callbacks(144, 600, 0.4));
    expect(Math.round(1 / p144.refresh)).toBe(144);
    expect(p144.interval).toBe(1);
  });

  it('on a 59.94 Hz panel game time still tracks wall time over a minute', () => {
    const p = new FramePacer();
    const ts = callbacks(59.94, 3600, 1);
    const dts = run(p, ts).slice(1);
    const game = dts.reduce((a, b) => a + b, 0), wall = (ts[ts.length - 1] - ts[0]) / 1000;
    expect(Math.abs(game - wall)).toBeLessThan(1 / 60);
  });

  it('a hidden tab or a stall resyncs: one frame on, not a burst of catch-up', () => {
    const p = new FramePacer();
    run(p, callbacks(60, 120, 0.5));
    expect(p.frame(1000 + 120 * 1000 / 60 + 3000)).toBeCloseTo(1 / 60, 6);
    // a 100 ms hitch is time that passed (clamped), a missed frame is two refreshes
    const p2 = new FramePacer();
    const ts = callbacks(60, 120, 0);
    run(p2, ts);
    const t = ts[ts.length - 1];
    expect(p2.frame(t + 2000 / 60)).toBeCloseTo(2 / 60, 6);
    expect(p2.frame(t + 2000 / 60 + 120)).toBeLessThanOrEqual(4 / 60 + 1e-9);
  });

  it('a 120 Hz display that keeps missing frames settles on every other refresh', () => {
    const p = new FramePacer();
    // callbacks every refresh, but every third frame is a refresh late (the GPU can't keep 120)
    const ts: number[] = [];
    let t = 1000;
    for (let i = 0; i < 1500; i++) { t += i % 3 === 2 ? 2000 / 120 : 1000 / 120; ts.push(t); }
    run(p, ts);
    expect(p.interval).toBe(2);
  });
});

describe('DynRes', () => {
  const T = 1 / 60;
  it('holds full resolution while frames are on time', () => {
    const d = new DynRes();
    for (let i = 0; i < 1200; i++) expect(d.update(T, 0.004, T)).toBeNull();
    expect(d.scale).toBe(1);
  });

  it('drops the scale when frames miss, with a cooldown between steps, down to its floor', () => {
    const d = new DynRes({ min: 0.6 });
    const changes: number[] = [];
    let time = 0;
    for (let i = 0; i < 600; i++) {
      const a = d.update(2 * T, 0.004, T); // every frame a refresh late (30 fps)
      time += 2 * T;
      if (a && a.kind === 'scale') changes.push(time);
    }
    expect(d.scale).toBeCloseTo(0.6, 2);
    for (let i = 1; i < changes.length; i++) expect(changes[i] - changes[i - 1]).toBeGreaterThanOrEqual(1.2 - 1e-9);
  });

  it('one late frame is not a reason to change anything', () => {
    const d = new DynRes();
    for (let i = 0; i < 600; i++) expect(d.update(i % 60 === 30 ? 3 * T : T, 0.004, T)).toBeNull();
  });

  it('rises again only after a calm, and backs off when the rise does not hold', () => {
    const d = new DynRes({ min: 0.6 });
    for (let i = 0; i < 200; i++) d.update(2 * T, 0.004, T);
    const low = d.scale;
    expect(low).toBeLessThan(1);
    // on time again: nothing for a few seconds, then one step up
    let rose = -1;
    for (let i = 0; i < 60 * 10 && rose < 0; i++) { const a = d.update(T, 0.004, T); if (a && a.kind === 'scale' && a.scale > low) rose = i; }
    expect(rose).toBeGreaterThan(60 * 5);
    // that step makes frames miss: straight back down
    let back = false;
    for (let i = 0; i < 90; i++) { const a = d.update(2 * T, 0.004, T); if (a && a.kind === 'scale' && a.scale <= low + 1e-6) back = true; }
    expect(back).toBe(true);
  });

  it('CPU-bound frames keep their pixels (fewer would not help)', () => {
    const d = new DynRes();
    for (let i = 0; i < 600; i++) d.update(2 * T, 1.9 * T, T);
    expect(d.scale).toBe(1);
  });

  it('pinned at the floor and still missing (a hot phone), it asks for a notch of quality down, a few at most', () => {
    const d = new DynRes({ min: 0.6 });
    let steps = 0;
    for (let i = 0; i < 60 * 120; i++) { const a = d.update(2 * T, 0.004, T); if (a && a.kind === 'stepDown') steps++; }
    expect(steps).toBeGreaterThanOrEqual(1);
    expect(steps).toBeLessThanOrEqual(d.maxStepsDown);
  });
});
