// npx tsx tools/cam_metrics.ts: how the ground camera frames a fight, measured with no GPU. Plays bot matches through
// the real sim and the real FightCam (with the impacts main.ts gives it on hits, blocks and KOs), and at each drawn
// frame projects both bodies (a 0.42 m-radius capsule, feet to 1.9 m over their height off the floor) to the screen at
// a phone's landscape aspect and a 16:9 one. Reports:
//   off     frames where some part of a body is off the screen's sides, under its bottom, or above 0.84 (under the HUD)
//   tight   frames where a body's outer edge is within 6% of the screen's side (no room to move that way)
//   margin  the mean room left between the outer body edges and the screen's sides, as a share of the half-width
//   span    how much of the screen's width the pair takes, mean
//   near    frames where the camera is inside 0.7 m of a body's capsule (it would clip into it, or nearly)
//   jerk    the camera rig's (before shake) mean and 99th-percentile second difference of position, mm per frame², outside hitstop
//   shake   during shake, the mean change of the shake offset frame to frame vs its size (a smooth noise is < 1;
//           white noise is ~1.4): how smooth the shake is
import * as THREE from 'three';
import { FightCam } from '../src/render/camera';
import { createMatch, defaultConfig, step } from '../src/sim/match';
import { Bot } from '../src/ai/bot';
import { PH, ST } from '../src/sim/types';

const RADIUS = 0.42, HEIGHT = 1.9, HUD_TOP = 0.84;
const aspects: [string, number][] = [['phone 844x390', 844 / 390], ['16:9', 16 / 9]];
const SECONDS = Number(process.env.SECS ?? 60);

for (const [name, aspect] of aspects) {
  let koNear = 99, offSide = 0, offTop = 0, offBot = 0;
  let frames = 0, off = 0, tight = 0, near = 0, marginSum = 0, spanSum = 0, nearMin = 99;
  const jerks: number[] = [];
  let shakeN = 0, shakeD = 0, shakeA = 0;
  for (const [chars, seed] of [[[0, 1], 3], [[1, 0], 7], [[0, 0], 11], [[1, 1], 13]] as [[number, number], number][]) {
    const m = createMatch(defaultConfig(seed, chars));
    const bots = [new Bot(0, 5, seed * 7 + 1), new Bot(1, 5, seed * 13 + 5)];
    const cam = new FightCam(aspect);
    cam.setAspect(aspect);
    cam.mode = 'intro';
    const hist: THREE.Vector3[] = [];
    let lastShake: THREE.Vector3 | null = null;
    for (let i = 0; i < 60 * SECONDS; i++) {
      step(m, bots[0].think(m), bots[1].think(m));
      for (const ev of m.events) {
        if (ev.t === 'hit') cam.impact(new THREE.Vector3(ev.x, ev.y, ev.z), Math.min(1, ev.power) + (ev.counter || ev.punish ? 0.2 : 0), new THREE.Vector3(m.f[ev.d].px - m.f[ev.a].px, 0, m.f[ev.d].pz - m.f[ev.a].pz).normalize());
        if (ev.t === 'block') cam.shake(0.08 + ev.power * 0.12);
        if (ev.t === 'ko') { cam.impact(new THREE.Vector3(ev.x, ev.y, ev.z), 1); (cam as unknown as { ko?: () => void }).ko?.(); }
      }
      const koIdx = m.f[0].st === ST.KO ? 0 : m.f[1].st === ST.KO ? 1 : -1;
      if (m.phase === PH.KO && koIdx >= 0) cam.mode = 'ko';
      else if (m.phase === PH.INTRO) cam.mode = 'intro';
      else if (cam.mode !== 'intro' || m.phase === PH.FIGHT) cam.mode = 'fight';
      const fp = m.f.map((f) => ({ x: f.px, y: f.py, z: f.pz }));
      const koAt = koIdx >= 0 ? new THREE.Vector3(m.f[koIdx as 0 | 1].px, 0.6, m.f[koIdx as 0 | 1].pz) : null;
      cam.update(1 / 60, m, fp, koAt);
      const c = cam.cam;
      c.updateMatrixWorld(true);
      const shakeNow = (cam as unknown as { shakeOffset?: THREE.Vector3 }).shakeOffset;
      if (shakeNow && cam.trauma > 0.15) {
        if (lastShake) { shakeD += shakeNow.distanceTo(lastShake); shakeA += shakeNow.length(); shakeN++; }
        lastShake = shakeNow.clone();
      } else lastShake = null;
      if (m.phase === PH.KO || m.phase === PH.ROUND_END) {
        // the KO's orbit: never through the one still standing
        for (const f of m.f) {
          const d = Math.max(0, Math.hypot(c.position.x - f.px, c.position.z - f.pz) - RADIUS);
          koNear = Math.min(koNear, c.position.y > f.py + HEIGHT ? 9 : d);
        }
      }
      if (m.phase !== PH.FIGHT || m.hitstop > 0) { hist.length = 0; continue; }
      hist.push((cam as unknown as { pos: THREE.Vector3 }).pos.clone());
      if (hist.length >= 3) { const a = hist[hist.length - 3], b = hist[hist.length - 2], d = hist[hist.length - 1]; jerks.push(new THREE.Vector3().copy(d).sub(b).sub(b).add(a).length() * 1000); }
      frames++;
      // the screen's right, along the fight's axis
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(c.quaternion).setY(0).normalize();
      let minX = 9, maxX = -9, isOff = false;
      for (const f of m.f) {
        for (const s of [-1, 1]) for (const y of [0.02, HEIGHT + f.py]) {
          const p = new THREE.Vector3(f.px + right.x * RADIUS * s, y + (y < 0.5 ? f.py : 0), f.pz + right.z * RADIUS * s).project(c);
          minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
          if (Math.abs(p.x) > 1 || p.y < -1 || p.y > HUD_TOP || p.z > 1) { if (!isOff) { if (Math.abs(p.x) > 1) offSide++; else if (p.y > HUD_TOP) offTop++; else offBot++; } isOff = true; }
        }
        // the camera against the body's capsule
        const dxz = Math.hypot(c.position.x - f.px, c.position.z - f.pz) - RADIUS;
        const dy = c.position.y < f.py ? f.py - c.position.y : c.position.y > f.py + HEIGHT ? c.position.y - f.py - HEIGHT : 0;
        const d = Math.hypot(Math.max(0, dxz), dy);
        nearMin = Math.min(nearMin, d);
        if (d < 0.7) near++;
      }
      if (isOff) { off++; if (process.env.WHY && name.startsWith("phone")) console.log(`  off f${i} trauma ${cam.trauma.toFixed(2)}`); }
      const margin = Math.min(1 - maxX, minX + 1);
      if (margin < 0.12) tight++;
      marginSum += Math.max(0, margin);
      spanSum += (maxX - minX) / 2;
    }
  }
  jerks.sort((a, b) => a - b);
  const mean = jerks.reduce((a, b) => a + b, 0) / jerks.length;
  const pct = (n: number) => `${(n / frames * 100).toFixed(1)}%`;
  console.log(`${name.padEnd(14)} off ${pct(off)}  tight ${pct(tight)}  margin ${(marginSum / frames).toFixed(3)}  span ${(spanSum / frames).toFixed(3)}  near ${pct(near)} (min ${nearMin.toFixed(2)} m)  jerk ${mean.toFixed(2)} / p99 ${jerks[Math.floor(jerks.length * 0.99)].toFixed(2)} mm/f²${shakeN ? `  shake ${(shakeD / shakeA).toFixed(2)}` : ''}  (${frames} frames)`);
  console.log(`${''.padEnd(14)} off by side ${offSide} top ${offTop} bottom ${offBot}; KO orbit's nearest approach to a body ${koNear.toFixed(2)} m`);
}
