import { describe, expect, it } from 'vitest';
import { SkyBot } from '../src/sky/bot';
import { SKY, SKY_MOVES, sky } from '../src/sky/moves';
import { createSkyMatch, dashCurve, defaultSkyConfig, hashSky, stepSky } from '../src/sky/sim';
import { NO_SKY, SACT, SPH, SST, type SkyEvent, type SkyInput, type SkyMatch } from '../src/sky/types';
import { POWER, SK, encodeStrike } from '../src/sim/types';

const tap = encodeStrike({ kind: SK.TAP, band: 1, dir: 1, speed: 0 });
const swipe = (kind: number) => encodeStrike({ kind, band: 1, dir: 1, speed: 0 });
const power = (which: number) => encodeStrike({ kind: SK.SUPER, band: 1, dir: 1, speed: which });
const inp = (o: Partial<SkyInput> = {}): SkyInput => ({ ...NO_SKY, ...o });

function fight(chars: [number, number] = [1, 0]): SkyMatch {
  const m = createSkyMatch(defaultSkyConfig(5, chars));
  for (let i = 0; i < 200 && m.phase !== SPH.FIGHT; i++) stepSky(m, NO_SKY, NO_SKY);
  return m;
}
/** step until a predicate, collecting events; inputs per frame from fns */
function run(m: SkyMatch, n: number, a: (i: number) => SkyInput = () => NO_SKY, b: (i: number) => SkyInput = () => NO_SKY): SkyEvent[] {
  const evs: SkyEvent[] = [];
  for (let i = 0; i < n; i++) { stepSky(m, a(i), b(i)); evs.push(...m.events); }
  return evs;
}
function botMatch(seed: number, levels: [number, number], frames: number, chars: [number, number] = [1, 0]) {
  const m = createSkyMatch(defaultSkyConfig(seed, chars));
  const bots = [new SkyBot(0, levels[0], seed), new SkyBot(1, levels[1], seed + 1)];
  const evs: SkyEvent[] = [];
  const hashes: number[] = [];
  for (let i = 0; i < frames && m.phase !== SPH.MATCH_END; i++) {
    stepSky(m, bots[0].think(m), bots[1].think(m));
    evs.push(...m.events);
    hashes.push(hashSky(m));
  }
  return { m, evs, hashes };
}

describe('skybreak: the sim', () => {
  it('every move is well formed', () => {
    for (const k of SKY_MOVES) {
      expect(k.startup).toBeGreaterThan(0);
      expect(k.active).toBeGreaterThan(0);
      expect(k.recovery).toBeGreaterThan(0);
      if (k.launch) expect(k.launchV).toBeGreaterThan(0);
      if (k.next) expect(() => sky(k.next!)).not.toThrow();
    }
  });

  it('bot matches replay to the same hashes, and end with a winner', () => {
    const a = botMatch(42, [4, 4], 60 * 60 * 6);
    const b = botMatch(42, [4, 4], 60 * 60 * 6);
    expect(a.hashes.length).toBe(b.hashes.length);
    for (let i = 0; i < a.hashes.length; i++) if (a.hashes[i] !== b.hashes[i]) throw new Error(`diverged at ${i}`);
    expect(a.m.phase).toBe(SPH.MATCH_END);
    expect([0, 1, 2]).toContain(a.m.winner);
  });

  it('nothing goes NaN or leaves the sky over many bot matches', () => {
    const kinds = new Set<string>();
    for (let seed = 1; seed <= 12; seed++) {
      const { m, evs } = botMatch(seed * 977, [((seed % 5) + 1), (((seed + 2) % 5) + 1)], 60 * 60 * 4, seed % 2 ? [0, 1] : [1, 0]);
      for (const e of evs) kinds.add(e.t);
      for (const f of m.f) {
        for (const v of [f.x, f.y, f.z, f.vx, f.vy, f.vz, f.hp, f.light, f.edge]) expect(Number.isFinite(v)).toBe(true);
        expect(f.y).toBeGreaterThanOrEqual(SKY.waterY - 1e-9);
        expect(Math.hypot(f.x, f.z)).toBeLessThanOrEqual(SKY.arenaR + 1e-6);
      }
    }
    // the bots find the whole game
    for (const k of ['hit', 'block', 'tumble', 'chase', 'vanish', 'shot', 'beamFire', 'crash', 'recover', 'ko', 'matchEnd']) expect(kinds, k).toContain(k);
  });

  it('a tap flies in from 11 m and lands the rush; five taps string, the fifth knocks them off', () => {
    const m = fight();
    const [a, b] = m.f;
    b.x = a.x + 11; b.y = a.y; b.z = a.z;
    let hits = 0;
    const evs = run(m, 160, (i) => inp({ strike: i % 6 === 0 ? tap : 0 }));
    for (const e of evs) { if (e.t === 'tumble') break; if (e.t === 'hit' && e.a === 0) hits++; }
    expect(evs.some((e) => e.t === 'close')).toBe(true);
    expect(hits).toBe(5);
    expect(evs.some((e) => e.t === 'tumble' && e.p === 1)).toBe(true);
  });

  it('a blastaway sends them flying, and a tap chases them (twice), the second spiking them into the water', () => {
    const m = fight();
    const [a, b] = m.f;
    b.x = a.x + 2; b.y = a.y + 12; b.z = a.z; a.y += 12;
    const evs = run(m, 240, (i) => inp({ strike: i === 0 ? swipe(SK.HORIZ) : i > 30 && i % 4 === 0 ? tap : 0 }));
    expect(evs.some((e) => e.t === 'tumble' && e.p === 1)).toBe(true);
    // two chases in the combo (taps after it ends may start a fresh one, which can chase again)
    const chases = evs.filter((e) => e.t === 'chase') as { n: number }[];
    expect(chases.slice(0, 2).map((e) => e.n)).toEqual([1, 2]);
    expect(chases.every((e) => e.n <= 2)).toBe(true);
    expect(evs.filter((e) => e.t === 'hit' && e.a === 0).length).toBeGreaterThanOrEqual(3);
  });

  it('a spike at low altitude crashes them into the water for more damage', () => {
    const m = fight();
    const [a, b] = m.f;
    a.y = 3; b.y = 3; b.x = a.x + 2;
    const evs = run(m, 90, (i) => inp({ strike: i === 0 ? swipe(SK.DOWN) : 0 }));
    expect(evs.some((e) => e.t === 'crash' && e.p === 1 && e.water)).toBe(true);
  });

  it('a guard that goes up just in time is perfect: the attacker is thrown off and the guard gains Light', () => {
    const m = fight();
    const [a, b] = m.f;
    b.x = a.x + 1.6;
    const k = SKY_MOVES[sky('rush1')];
    const light0 = b.light;
    const evs = run(m, 40, (i) => inp({ strike: i === 0 ? tap : 0 }), (i) => inp({ guard: i >= k.startup - 4 }));
    const blk = evs.find((e) => e.t === 'block');
    expect(blk && blk.t === 'block' && blk.perfect).toBe(true);
    expect(a.st === SST.RECOIL || a.stF > 0).toBe(true);
    expect(b.light).toBeGreaterThan(light0);
  });

  it('a vanish timed into a blow reappears behind the one who swung (an Afterimage)', () => {
    const m = fight();
    const [a, b] = m.f;
    b.x = a.x + 2;
    const k = SKY_MOVES[sky('blastaway')];
    const evs = run(m, 60, (i) => inp({ strike: i === 0 ? swipe(SK.HORIZ) : 0 }), (i) => inp({ act: i === k.startup - 4 ? SACT.VANISH : 0 }));
    const ap = evs.find((e) => e.t === 'appear' && e.p === 1);
    expect(ap && ap.t === 'appear' && ap.after).toBe(true);
    expect(evs.some((e) => e.t === 'hit' && e.a === 0)).toBe(false);
  });

  it('a Burst breaks out of a combo and throws the attacker off', () => {
    const m = fight();
    const [a, b] = m.f;
    b.x = a.x + 2; b.light = 300;
    const evs = run(m, 80, (i) => inp({ strike: i % 6 === 0 ? tap : 0 }), (i) => inp({ burst: i === 20 }));
    expect(evs.some((e) => e.t === 'burst' && e.p === 1 && !e.rush)).toBe(true);
    expect(evs.some((e) => e.t === 'burstWave' && e.p === 1 && e.hit)).toBe(true);
    expect(b.light).toBeLessThan(300);
  });

  it('a beam that finds them pours in and blows them away; two beams clash and the faster taps win', () => {
    let m = fight();
    m.f[0].light = 300;
    m.f[1].x = m.f[0].x + 15;
    let evs = run(m, 160, (i) => inp({ strike: i === 0 ? power(POWER.STRIKELIGHT) : 0 }));
    expect(evs.some((e) => e.t === 'beamFire' && e.p === 0)).toBe(true);
    expect(evs.filter((e) => e.t === 'hit' && e.a === 0).length).toBeGreaterThanOrEqual(SKY.beamTicks);
    expect(evs.some((e) => e.t === 'tumble' && e.p === 1)).toBe(true);

    m = fight();
    m.f[0].light = 300; m.f[1].light = 300;
    m.f[1].x = m.f[0].x + 30;
    evs = run(m, 400, (i) => inp({ strike: i === 0 ? power(POWER.STRIKELIGHT) : i > 40 && i % 2 === 0 ? tap : 0 }), (i) => inp({ strike: i === 0 ? power(POWER.STRIKELIGHT) : i > 40 && i % 9 === 0 ? tap : 0 }));
    expect(evs.some((e) => e.t === 'clash')).toBe(true);
    const end = evs.find((e) => e.t === 'clashEnd');
    expect(end && end.t === 'clashEnd' && end.winner).toBe(0);
  });

  it('Roy’s Grid Cage traps them; Light blasts home in', () => {
    const m = fight([1, 0]);
    m.f[0].light = 200;
    m.f[1].x = m.f[0].x + 10;
    const evs = run(m, 120, (i) => inp({ strike: i === 0 ? power(POWER.STORM) : 0 }));
    expect(evs.some((e) => e.t === 'trap' && e.p === 1)).toBe(true);
    const m2 = fight([0, 1]);
    m2.f[0].light = 100;
    m2.f[1].x = m2.f[0].x + 12; m2.f[1].y += 4;
    const ev2 = run(m2, 80, (i) => inp({ strike: i === 0 ? power(POWER.SPARK) : 0 }));
    expect(ev2.some((e) => e.t === 'shotEnd' && e.how === 'hit')).toBe(true);
  });

  it('Vela’s Comet Dive homes in from far off and hits four times, then launches', () => {
    const m = fight([0, 1]);
    m.f[0].light = 100;
    m.f[1].x = m.f[0].x + 25;
    const evs = run(m, 140, (i) => inp({ strike: i === 0 ? power(POWER.STORM) : 0 }));
    const hits = evs.filter((e) => e.t === 'hit' && e.a === 0);
    expect(hits.length).toBe(5);
    expect(evs.some((e) => e.t === 'tumble' && e.p === 1)).toBe(true);
  });

  it('flight has weight: quick to answer the stick, slow to let go, and a strafe circles them at the range you chose', () => {
    const m = fight();
    const [a, b] = m.f;
    b.x = a.x + 9; b.y = a.y; b.z = a.z;
    const top = SKY.fly * 0.97; // Roy (fighter 0 here) flies a little slower
    // from a hover, most of the speed inside a fifth of a second
    run(m, 12, () => inp({ mx: 100 }));
    expect(Math.hypot(a.vx, a.vz)).toBeGreaterThan(top * 0.7);
    // let go: a glide, not a stop
    run(m, 10);
    expect(Math.hypot(a.vx, a.vz)).toBeGreaterThan(top * 0.25);
    // hold the strafe two seconds: round them, not away
    const m2 = fight();
    const [c, e] = m2.f;
    e.x = c.x + 6; e.y = c.y; e.z = c.z;
    let lo = 99, hi = 0;
    run(m2, 120, (i) => { const d = Math.hypot(e.x - c.x, e.z - c.z); if (i > 20) { lo = Math.min(lo, d); hi = Math.max(hi, d); } return inp({ mx: 100 }); });
    expect(lo).toBeGreaterThan(5.6); expect(hi).toBeLessThan(6.4);
  });

  it('circling up close is an arc you can follow, and two chests left close drift apart', () => {
    const m = fight();
    const [a, b] = m.f;
    b.x = a.x + 3; b.y = a.y; b.z = a.z;
    const ang = () => Math.atan2(a.z - b.z, a.x - b.x);
    run(m, 30, () => inp({ mx: 100 }));
    const a0 = ang();
    run(m, 30, () => inp({ mx: 100 }));
    let da = ang() - a0; da = Math.atan2(Math.sin(da), Math.cos(da));
    expect(Math.abs(da) / 30).toBeLessThanOrEqual(SKY.orbitMax * 1.05);
    const m2 = fight();
    m2.f[1].x = m2.f[0].x + SKY.minRange + 0.05;
    run(m2, 120);
    const d = Math.hypot(m2.f[1].x - m2.f[0].x, m2.f[1].y - m2.f[0].y, m2.f[1].z - m2.f[0].z);
    expect(d).toBeGreaterThan(SKY.space - 0.35);
  });

  it('a dash launches at once, holds, and eases out into flight speed', () => {
    expect(dashCurve(1)).toBeGreaterThan(0.5);
    expect(dashCurve(Math.round(SKY.dashF * 0.3))).toBe(1);
    const end = dashCurve(SKY.dashF) * SKY.dash;
    expect(end).toBeGreaterThan(SKY.fly * 0.7); expect(end).toBeLessThan(SKY.fly * 1.3);
    for (let i = 1; i < SKY.dashF; i++) if (i > SKY.dashF / 2) expect(dashCurve(i + 1)).toBeLessThanOrEqual(dashCurve(i));
  });

  it('a throw holds them at arm’s length, not inside you', () => {
    const m = fight();
    const [a, b] = m.f;
    b.x = a.x + 1.7;
    let near = 99;
    run(m, 60, (i) => { if (b.st === SST.THROWN) near = Math.min(near, Math.hypot(b.x - a.x, b.z - a.z)); return inp({ strike: i === 0 ? swipe(SK.GRAB) : 0 }); });
    expect(near).toBeLessThan(99);
    expect(near).toBeGreaterThanOrEqual(SKY.minRange - 0.05);
  });

  it('a dash closes in, but never through them', () => {
    const m = fight();
    m.f[1].x = m.f[0].x + 12;
    run(m, 30, (i) => inp({ act: i === 0 ? SACT.DASH_IN : 0 }));
    const d = Math.hypot(m.f[1].x - m.f[0].x, m.f[1].y - m.f[0].y, m.f[1].z - m.f[0].z);
    expect(d).toBeLessThan(6);
    expect(d).toBeGreaterThanOrEqual(SKY.minRange - 1e-6);
  });
});

import { SkyControls, stickCurve } from '../src/sky/input';
import { animIds, mapFrames } from '../src/sky/body';
import { ROSTER, moveIndex } from '../src/fighters';
import { ACT } from '../src/sim/types';

describe('skybreak: the controls and the bodies', () => {
  it('the left thumb is a stick from where it landed; still, it guards; two flicks down vanish', () => {
    const c = new SkyControls();
    c.stickR = 50;
    const body = { down_: true, ox: 100, oy: 200, trail: [{ x: 150, y: 150, t: 0 }] } as unknown as Parameters<SkyControls['take']>[0];
    let i = c.take(body);
    expect(i.mx).toBe(100); expect(i.my).toBe(100); expect(i.guard).toBe(false);
    (body as unknown as { trail: { x: number; y: number }[] }).trail = [{ x: 103, y: 202 }];
    i = c.take(body);
    expect(i.mx).toBe(0); expect(i.guard).toBe(true);
    c.gestures([{ k: 'act', act: ACT.SLIP_L, t: 1000 }]);
    c.gestures([{ k: 'act', act: ACT.SLIP_R, t: 1200 }]);
    expect(c.take(null).act).toBe(SACT.DASH_OUT);
    expect(c.take(null).act).toBe(SACT.VANISH);
    c.gestures([{ k: 'act', act: ACT.JUMP_UP, t: 3000 }]);
    expect(c.take(null).act).toBe(SACT.DASH_IN);
  });

  it('the stick’s still zone is a circle: no snapping to an axis, no step at its edge, full speed at full throw', () => {
    expect(stickCurve(0.1, 0.1)).toEqual([0, 0]);
    const [x, y] = stickCurve(0.6, 0.15);
    expect(y).toBeGreaterThan(0); // a cross-shaped zone would have zeroed it
    expect(x / y).toBeCloseTo(4, 5); // the direction is kept
    const [ex] = stickCurve(0.17, 0);
    expect(ex).toBeGreaterThan(0); expect(ex).toBeLessThan(0.02);
    expect(stickCurve(1, -1)).toEqual([1, -1]);
    expect(stickCurve(0.5, 0)[0]).toBeLessThan(0.5); // the first half of the throw is for fine steering
  });

  it('keys: double-tap W dashes in, Q vanishes, Space rushes, C charges', () => {
    const c = new SkyControls();
    c.keydown('KeyW', 0, false); c.keyup('KeyW'); c.keydown('KeyW', 100, false);
    expect(c.take(null).act).toBe(SACT.DASH_IN);
    c.keydown('Space', 500, false);
    expect(c.take(null).strike).toBe(tap);
    c.keydown('KeyC', 600, false);
    expect(c.take(null).charge).toBe(true);
  });

  it('every sky move plays a real ground move of each fighter, and frames map phase to phase', () => {
    for (let ch = 0; ch < ROSTER.length; ch++) {
      for (const [, id] of Object.entries(animIds(ch))) expect(() => moveIndex(ROSTER[ch], id)).not.toThrow();
    }
    expect(mapFrames(1, 10, 3, 12, 20, 2, 30)).toBe(1);
    expect(mapFrames(10, 10, 3, 12, 20, 2, 30)).toBe(20);
    expect(mapFrames(13, 10, 3, 12, 20, 2, 30)).toBe(22);
  });
});

import * as THREE from 'three';
import { SkyCam } from '../src/sky/camera';

describe('skybreak: the camera', () => {
  const view = (cam: SkyCam, v: THREE.Vector3) => { const p = v.clone().project(cam.cam); return p.z < 1 && Math.abs(p.x) < 1 && Math.abs(p.y) < 1; };
  function settle(cam: SkyCam, me: THREE.Vector3, them: THREE.Vector3, n = 120) { for (let i = 0; i < n; i++) cam.update(1 / 60, me, them); }

  it('circling up close turns the view smoothly and keeps both in frame', () => {
    const cam = new SkyCam(844 / 390);
    cam.mode = 'fight';
    const me = new THREE.Vector3(0, 9, 0), them = new THREE.Vector3(2.6, 9, 0);
    settle(cam, me, them);
    const dir = new THREE.Vector3(), prev = cam.baseDir(new THREE.Vector3());
    let maxW = 0, maxA = 0, lastW = 0, out = 0;
    // you circle them as fast as a strafe allows (orbitMax a frame)
    for (let i = 0; i < 240; i++) {
      const a = i * SKY.orbitMax;
      me.set(them.x - Math.cos(a) * 2.6, 9, -Math.sin(a) * 2.6);
      cam.update(1 / 60, me, them);
      cam.cam.updateMatrixWorld(true);
      cam.baseDir(dir);
      const w = prev.angleTo(dir) * 180 / Math.PI * 60;
      if (i > 2) { maxW = Math.max(maxW, w); maxA = Math.max(maxA, Math.abs(w - lastW) * 60); }
      lastW = w; prev.copy(dir);
      if (!view(cam, me) || !view(cam, them)) out++;
    }
    expect(maxW).toBeLessThan(160); // the bearing itself turns at about 82 deg/s
    expect(maxA).toBeLessThan(4000); // deg/s^2: no turn that starts in a frame
    expect(out).toBe(0);
  });

  it('a vanish to the far side is a clean cut, not a swing through them', () => {
    const cam = new SkyCam(844 / 390);
    cam.mode = 'fight';
    const me = new THREE.Vector3(0, 9, 0), them = new THREE.Vector3(0, 9, 3);
    settle(cam, me, them);
    me.set(0, 9, 5.5); // behind them now
    cam.update(1 / 60, me, them);
    expect(cam.cut).toBe(true);
    cam.update(1 / 60, me, them);
    cam.cam.updateMatrixWorld(true);
    expect(view(cam, me) && view(cam, them)).toBe(true);
    expect(cam.cam.position.distanceTo(them)).toBeGreaterThan(cam.cam.position.distanceTo(me));
  });
});
