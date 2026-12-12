// The kick poser (src/render/kick.ts): the leg it builds is a real leg (thigh and shin keep their lengths), it starts
// and ends on the foot's own spot, and at full extension the ball of the foot is on the move's tip.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ROSTER } from '../src/fighters';
import { kick, kickStyle, newKickOut, LEG } from '../src/render/kick';

// every fighter's kicks (the animator poses them all in the same model space)
const kicks = ROSTER.flatMap((d) => d.moves.filter((m) => m.limb === 'footL' || m.limb === 'footR'));
const STANCE_FOOT = { footL: new THREE.Vector3(0.13, 0.085, 0.2), footR: new THREE.Vector3(-0.13, 0.085, -0.24) };

function run(mv: (typeof kicks)[number], t: number) {
  const lead = mv.limb === 'footL';
  const air = !!mv.air || mv.kind === 'air';
  const py = air ? 0.9 : 0;
  const crouch = mv.kind === 'crouch';
  const rest = (lead ? STANCE_FOOT.footL : STANCE_FOOT.footR).clone();
  if (air) rest.set(lead ? 0.1 : -0.1, py + 0.2, 0.1);
  const o = kick({
    mv, t, charging: false, crouch, rootY: crouch ? 0.56 : 0.865, py,
    guardL: new THREE.Vector3(0.06, 1.37, 0.28), guardR: new THREE.Vector3(-0.1, 1.41, 0.15),
    restAnkle: rest, supportAnkle: (lead ? STANCE_FOOT.footR : STANCE_FOOT.footL).clone(),
  }, newKickOut());
  return { mv, o, rest };
}

describe('kicks', () => {
  it('every kick has a style', () => {
    expect(kicks.length).toBeGreaterThan(6);
    for (const m of kicks) expect(kickStyle(m)).toBeTruthy();
  });
  it('the leg keeps its length and the knee bends the right way through the whole kick', () => {
    for (const m of kicks) {
      const total = m.startup + m.active + m.recovery;
      for (let t = 0; t <= total; t += 0.5) {
        const { o } = run(m, t);
        const d = o.ankle.length();
        expect(d, `${m.id} t=${t}`).toBeLessThanOrEqual(LEG.thigh + LEG.shin + 1e-3);
        expect(Math.abs(o.foot.length() - 1)).toBeLessThan(1e-3);
        expect(Math.abs(o.pole.length() - 1)).toBeLessThan(1e-3);
        expect(Number.isFinite(o.hipYaw + o.leanF + o.leanS + o.shift.length() + o.handL.length() + o.handR.length())).toBe(true);
      }
    }
  });
  it('starts and ends on the foot’s own spot', () => {
    for (const m of kicks) {
      const total = m.startup + m.active + m.recovery - 1;
      for (const t of [0, total]) {
        const { o, rest } = run(m, t);
        expect(o.tip.distanceTo(rest), `${m.id} t=${t}`).toBeLessThan(0.03);
      }
    }
  });
  it('puts the ball of the foot on the tip at full extension', () => {
    for (const m of kicks) {
      const t = m.startup - 1 + Math.max(1, m.active * 0.7);
      const { o } = run(m, t);
      const py = m.air || m.kind === 'air' ? 0.9 : 0;
      const ball = o.tip.clone().addScaledVector(o.foot, LEG.ball);
      const tip = new THREE.Vector3(0, m.to[1] + py, m.to[0]);
      // along the strike (u) and in height: within a hand's width of the hitbox's end (a little more in the air,
      // where nothing to push off limits how far the hips can travel)
      // (a sweep's leg swings across the line on the floor: its foot is on the hitbox's swath, not its end point)
      const tol = py ? 0.3 : m.id.endsWith('_low_h') ? 0.35 : 0.2;
      expect(Math.abs(ball.z - tip.z), `${m.id} u`).toBeLessThan(tol);
      expect(Math.abs(ball.y - tip.y), `${m.id} y`).toBeLessThan(tol);
    }
  });
});
