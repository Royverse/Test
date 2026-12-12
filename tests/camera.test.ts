// The ground camera's shake and framing (tools/cam_metrics.ts measures the same over longer matches).
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { FightCam, noise1 } from '../src/render/camera';
import { createMatch, defaultConfig, step } from '../src/sim/match';
import { Bot } from '../src/ai/bot';
import { PH, ST } from '../src/sim/types';

const peakShake = (power: number): number => {
  const m = createMatch(defaultConfig(5, [0, 1]));
  m.phase = PH.FIGHT;
  const cam = new FightCam(2);
  cam.mode = 'fight';
  const fp = [{ x: -0.8, y: 0, z: 0 }, { x: 0.8, y: 0, z: 0 }];
  for (let i = 0; i < 30; i++) cam.update(1 / 60, m, fp, null);
  cam.impact(new THREE.Vector3(0, 1.2, 0), power, new THREE.Vector3(1, 0, 0));
  let peak = 0;
  for (let i = 0; i < 40; i++) { cam.update(1 / 60, m, fp, null); peak = Math.max(peak, cam.shakeOffset.length()); }
  return peak;
};

describe('fight camera', () => {
  it('shakes through smooth noise, bounded to -1..1', () => {
    let prev = noise1(0), maxStep = 0, lo = 0, hi = 0;
    for (let x = 0.01; x < 50; x += 0.01) { const v = noise1(x); maxStep = Math.max(maxStep, Math.abs(v - prev)); lo = Math.min(lo, v); hi = Math.max(hi, v); prev = v; }
    expect(lo).toBeGreaterThanOrEqual(-1); expect(hi).toBeLessThanOrEqual(1);
    expect(maxStep).toBeLessThan(0.05); // continuous: no jumps between samples
  });

  it('a heavy blow shakes it far more than a light one (trauma squared)', () => {
    const light = peakShake(0.1), heavy = peakShake(1);
    expect(heavy).toBeGreaterThan(light * 2.5);
    expect(heavy).toBeLessThan(0.08); // radians: a jolt, not a spin
  });

  it('never stands inside a body, and keeps both in frame in a bot match', () => {
    const m = createMatch(defaultConfig(3, [0, 1]));
    const bots = [new Bot(0, 5, 22), new Bot(1, 5, 44)];
    const cam = new FightCam(844 / 390);
    cam.setAspect(844 / 390);
    let frames = 0, off = 0, nearest = 99;
    for (let i = 0; i < 60 * 40; i++) {
      step(m, bots[0].think(m), bots[1].think(m));
      for (const ev of m.events) if (ev.t === 'hit') cam.impact(new THREE.Vector3(ev.x, ev.y, ev.z), ev.power);
      const ko = m.f[0].st === ST.KO ? 0 : m.f[1].st === ST.KO ? 1 : -1;
      cam.mode = m.phase === PH.KO && ko >= 0 ? 'ko' : m.phase === PH.INTRO ? 'intro' : 'fight';
      const fp = m.f.map((f) => ({ x: f.px, y: f.py, z: f.pz }));
      cam.update(1 / 60, m, fp, ko >= 0 ? new THREE.Vector3(fp[ko].x, 0.6, fp[ko].z) : null);
      const c = cam.cam; c.updateMatrixWorld(true);
      for (const f of m.f) nearest = Math.min(nearest, Math.hypot(c.position.x - f.px, c.position.z - f.pz));
      if (m.phase !== PH.FIGHT) continue;
      frames++;
      if (m.f.some((f) => [0.1, 1.7].some((y) => { const p = new THREE.Vector3(f.px, y + f.py, f.pz).project(c); return Math.abs(p.x) > 1 || Math.abs(p.y) > 1; }))) off++;
    }
    expect(nearest).toBeGreaterThan(0.9);
    expect(off / frames).toBeLessThan(0.02);
  });
});
