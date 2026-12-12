// npm run sky:feel: SKYBREAK's feel in numbers, no browser. Bot matches Vela against Roy (both sides, levels 3 and 5)
// through the real sim, bots and camera (src/sky/camera.ts, three.js only, no GPU), and what they come to:
//  - balance: Vela's win rate, the match length, hits a match
//  - spacing: how much of the fight is spent within close range, the mean distance in neutral, the nearest two chests
//    ever came (clipping), and how often a body passed through the other's personal space
//  - motion: how hard velocity changes frame to frame (jerk, m/s^3, while flying), the share of time at speed
//  - the camera: how fast its view turns (deg/s: mean, 95th percentile, max, share of frames over 120 deg/s, "whips"),
//    how sharply that turn starts and stops (angular acceleration: a whip is a turn that starts in a frame),
//    the cuts it makes (a vanish to the far side is cut to, not swung round), and the share of fight frames with both fighters inside the frame
// The camera's turn is measured on where it looks before the hit shake (SHAKE=1 to include it).
// Usage: npx tsx tools/sky_feel.ts [matches per level, default 30] [levels, default 3,5]
import * as THREE from 'three';
import { SkyBot } from '../src/sky/bot';
import { SkyCam } from '../src/sky/camera';
import { SKY_MOVES } from '../src/sky/moves';
import { createSkyMatch, defaultSkyConfig, stepSky } from '../src/sky/sim';
import { SPH, SST, SST_NAME } from '../src/sky/types';

const N = Number(process.argv[2] ?? 30);
const LEVELS = (process.argv[3] ?? '3,5').split(',').map(Number);
const DT = 1 / 60;
const CLOSE = 3; // m, chest to chest: inside this you're in each other's reach
const NEUTRAL = new Set<number>([SST.FLY, SST.DASH, SST.CHARGE]);

const pct = (a: number[], q: number) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);

for (const L of LEVELS) {
  let neutralClose = 0, velaWins = 0, decided = 0, frames = 0, fightFrames = 0, closeFrames = 0, hits = 0, melee = 0, minD = 1e9, tooNear = 0;
  const neutralD: number[] = [], camW: number[] = [], camA: number[] = [], jerk: number[] = [], matchLen: number[] = [];
  const outBy: Record<string, number> = {}, nearBy: Record<string, number> = {}, whipBy: Record<string, number> = {};
  let cuts = 0, bothIn = 0, camFrames = 0, whips = 0, fast = 0, flyFrames = 0;
  for (let i = 0; i < N; i++) {
    const seed = 1000 + i * 7919 + L * 31;
    const velaFirst = i % 2 === 0;
    const chars: [number, number] = velaFirst ? [0, 1] : [1, 0];
    const m = createSkyMatch(defaultSkyConfig(seed, chars));
    const bots = [new SkyBot(0, L, seed), new SkyBot(1, L, seed + 1)];
    const cam = new SkyCam(844 / 390);
    const me = new THREE.Vector3(), them = new THREE.Vector3(), prevFwd = new THREE.Vector3(), fwd = new THREE.Vector3(), p = new THREE.Vector3();
    let havePrev = false, prevW = -1;
    const pv = [[0, 0, 0], [0, 0, 0]], pa = [[0, 0, 0], [0, 0, 0]];
    let f = 0;
    for (; f < 60 * 60 * 8 && m.phase !== SPH.MATCH_END; f++) {
      stepSky(m, bots[0].think(m), bots[1].think(m));
      const [a, b] = m.f;
      for (const e of m.events) if (e.t === 'hit') { hits++; if (SKY_MOVES[e.move] && ['rush', 'smash', 'chase', 'throw'].includes(SKY_MOVES[e.move].kind)) melee++; }
      if (m.phase === SPH.FIGHT) {
        fightFrames++;
        const d = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
        if (d < CLOSE) closeFrames++;
        if (a.st !== SST.VANISH && b.st !== SST.VANISH) { minD = Math.min(minD, d); if (d < 1.55) { tooNear++; const key = `${SST_NAME[a.st]}/${SST_NAME[b.st]}`; nearBy[key] = (nearBy[key] ?? 0) + 1; } }
        if (NEUTRAL.has(a.st) && NEUTRAL.has(b.st)) { neutralD.push(d); if (d < CLOSE) neutralClose++; }
        // jerk while flying: the change of acceleration, m/s^3
        for (let k = 0; k < 2; k++) {
          const ff = m.f[k];
          const v = [ff.vx / DT, ff.vy / DT, ff.vz / DT];
          const acc = [(v[0] - pv[k][0]) / DT, (v[1] - pv[k][1]) / DT, (v[2] - pv[k][2]) / DT];
          if (ff.st === SST.FLY && m.hitstop === 0) {
            flyFrames++;
            if (Math.hypot(v[0], v[1], v[2]) > 6) fast++;
            jerk.push(Math.hypot(acc[0] - pa[k][0], acc[1] - pa[k][1], acc[2] - pa[k][2]) / DT);
          }
          pv[k] = v; pa[k] = acc;
        }
      }
      // the camera, as mode.ts drives it (fighter 0 is "you")
      const beamer = [0, 1].find((j) => { const ff = m.f[j]; return ff.st === SST.ATTACK && ff.move >= 0 && SKY_MOVES[ff.move].kind === 'beam' && ff.moveHit === 0 && ff.moveF > 0; }) ?? -1;
      cam.mode = m.phase === SPH.INTRO ? 'intro' : m.phase !== SPH.FIGHT ? 'ko' : a.st === SST.CLASH ? 'clash' : beamer >= 0 && m.f[beamer].moveF < SKY_MOVES[m.f[beamer].move].startup + 30 ? 'beam' : 'fight';
      me.set(a.x, a.y, a.z); them.set(b.x, b.y, b.z);
      const vdt = DT * (m.slowmo > 0 ? 0.45 : 1);
      cam.update(m.hitstop > 0 ? vdt * 0.0001 : vdt, me, them, { beamT: 0, subjectPos: me, subjectFace: p.subVectors(them, me).normalize() });
      cam.cam.updateMatrixWorld(true);
      const bd = (cam as unknown as { baseDir?: (v: THREE.Vector3) => THREE.Vector3 }).baseDir;
      if (process.env.SHAKE || !bd) cam.cam.getWorldDirection(fwd); else bd.call(cam, fwd);
      if (cam.mode === 'fight' && m.phase === SPH.FIGHT) {
        if (cam.cut) cuts++;
        if (havePrev && m.hitstop === 0 && !cam.cut) {
          const w = prevFwd.angleTo(fwd) * 180 / Math.PI / vdt;
          camW.push(w); if (prevW >= 0) camA.push(Math.abs(w - prevW) / vdt); prevW = w; if (w > 120) { whips++; const d = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z); const key = `${d < 3 ? 'close' : d < 8 ? 'mid' : 'far'} ${SST_NAME[a.st]}/${SST_NAME[b.st]}`; whipBy[key] = (whipBy[key] ?? 0) + 1; }
        }
        camFrames++;
        cam.cam.updateProjectionMatrix();
        const inF = (v: THREE.Vector3) => { p.copy(v).project(cam.cam); return p.z < 1 && Math.abs(p.x) < 0.92 && Math.abs(p.y) < 0.92; };
        if (inF(me) && inF(them)) bothIn++; else { const d = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z); const key = `${inF(me) ? '' : 'me'}${inF(them) ? '' : 'them'} ${d < 3 ? 'close' : d < 8 ? 'mid' : 'far'} ${SST_NAME[a.st]}/${SST_NAME[b.st]}`; outBy[key] = (outBy[key] ?? 0) + 1; }
        havePrev = true;
      } else { havePrev = false; prevW = -1; }
      prevFwd.copy(fwd);
    }
    frames += f; matchLen.push(f / 60);
    if (m.winner === 0 || m.winner === 1) { decided++; if (chars[m.winner] === 0) velaWins++; }
  }
  const r = (x: number, n = 1) => x.toFixed(n);
  console.log(`level ${L}, ${N} matches (Vela on both sides):`);
  console.log(`  Vela wins ${velaWins}/${decided} (${r(100 * velaWins / Math.max(1, decided), 0)}%)   match ${r(mean(matchLen))} s of sim (${r(mean(matchLen) / 0.82)} s at steady pace)   hits ${r(hits / N)} a match (${r(melee / N)} melee)`);
  console.log(`  spacing: ${r(100 * closeFrames / Math.max(1, fightFrames), 0)}% of the fight within ${CLOSE} m   neutral: ${r(100 * neutralClose / Math.max(1, neutralD.length), 0)}% of it within ${CLOSE} m, distance mean ${r(mean(neutralD), 2)} m, median ${r(pct(neutralD, 0.5), 2)} m   nearest chests ${r(minD, 2)} m   frames under 1.55 m: ${tooNear}`);
  console.log(`  motion: jerk in flight mean ${r(mean(jerk), 1)} p95 ${r(pct(jerk, 0.95), 1)} m/s^3   time over 6 m/s in flight ${r(100 * fast / Math.max(1, flyFrames), 0)}%`);
  console.log(`  camera: turn mean ${r(mean(camW))} p95 ${r(pct(camW, 0.95))} max ${r(pct(camW, 0.999))} deg/s   over 120 deg/s ${r(100 * whips / Math.max(1, camW.length), 1)}%, over 240 ${r(100 * camW.filter((x) => x > 240).length / Math.max(1, camW.length), 1)}%   turn accel p95 ${r(pct(camA, 0.95) / 1000, 1)}k deg/s^2   both in frame ${r(100 * bothIn / Math.max(1, camFrames), 1)}%   cuts ${r(cuts / N)} a match`);
  if (process.env.DETAIL) {
    const top = (o: Record<string, number>) => Object.entries(o).sort((x, y) => y[1] - x[1]).slice(0, 8).map(([k, v]) => `${k} ${v}`).join(', ');
    console.log(`    under 1.55 m by state: ${top(nearBy)}`);
    console.log(`    camera whips by range and state: ${top(whipBy)}`);
    console.log(`    out of frame by who, range and state: ${top(outBy)}`);
  }
}
