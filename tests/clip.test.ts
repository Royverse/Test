// Motion-capture strikes (src/render/clip.ts): a clip fitted to a move puts the striking hand or foot exactly on the
// move's hitbox on its active frames, starts from wherever she was and settles back into her stance when it ends.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ROSTER } from '../src/fighters';
import { CLIPS, clipStrike, clipFrame, hitboxLimb, newClipEnds, newClipPose, type ClipEnds } from '../src/render/clip';

const vela = ROSTER[0];
const clipped = vela.moves.filter((m) => m.clip);

function stance(): ClipEnds {
  const e = newClipEnds();
  e.root.set(0, 0.865, 0); e.hips = [0.06, -0.55, 0]; e.spine = [0.04, -0.05, 0]; e.chest = [0.05, -0.06, 0];
  e.wristL.set(0.06, 1.37, 0.28); e.wristR.set(-0.1, 1.41, 0.15);
  e.elbowL.set(0.55, -1, -0.35).normalize(); e.elbowR.set(-0.55, -1, -0.35).normalize();
  e.kneeL.set(0.25, 0, 1).normalize(); e.kneeR.set(-0.15, 0, 1).normalize();
  e.ankleL.set(0.13, 0.085, 0.2); e.ankleR.set(-0.13, 0.085, -0.24);
  e.footL = [0.1, 0.43]; e.footR = [-0.55, 0.43];
  return e;
}

describe('motion-capture strikes', () => {
  it('the moves that use clips have them, with their limb', () => {
    expect(clipped.length).toBeGreaterThanOrEqual(6);
    for (const mv of clipped) {
      const c = CLIPS[mv.clip!];
      expect(c, mv.id).toBeDefined();
      expect(c.limb, mv.id).toBe(mv.limb);
      expect(c.contact).toBeGreaterThan(5);
      expect(c.n).toBeGreaterThan(c.contact + 5);
    }
  });

  it('the time warp: contact on the first active frame, the clip ends with the move', () => {
    for (const mv of clipped) {
      const c = CLIPS[mv.clip!];
      expect(clipFrame(c, mv, 0)).toBe(0);
      expect(clipFrame(c, mv, mv.startup - 1)).toBeCloseTo(c.contact, 6);
      expect(clipFrame(c, mv, mv.startup - 1 + mv.active + mv.recovery)).toBeCloseTo(c.n - 1, 6);
    }
  });

  it('the striking limb is on the hitbox on every active frame', () => {
    for (const mv of clipped) {
      for (let t = mv.startup - 1; t < mv.startup - 1 + mv.active; t += 0.5) {
        const o = clipStrike(mv, t, stance(), stance(), newClipPose());
        const want = hitboxLimb(mv, t, new THREE.Vector3());
        expect(o.tip.distanceTo(want), `${mv.id} t=${t}`).toBeLessThan(1e-6);
        expect(o.phase).toBe('active');
      }
    }
  });

  it('starts where she stands and settles back into her stance', () => {
    for (const mv of clipped) {
      const s = stance();
      const a = clipStrike(mv, 0, s, s, newClipPose());
      expect(a.root.distanceTo(s.root), mv.id).toBeLessThan(0.03);
      expect(a.wristL.distanceTo(s.wristL), mv.id).toBeLessThan(0.05);
      const end = mv.startup - 1 + mv.active + mv.recovery;
      const b = clipStrike(mv, end, s, s, newClipPose());
      expect(b.root.distanceTo(s.root), mv.id).toBeLessThan(1e-3);
      expect(b.wristR.distanceTo(s.wristR), mv.id).toBeLessThan(1e-3);
      for (const k of ['hips', 'chest'] as const) for (let i = 0; i < 3; i++) expect(Math.abs(Math.sin(b[k][i] - s[k][i])), `${mv.id} ${k}`).toBeLessThan(1e-3);
      // both feet are back on the roof
      expect(b.ankleL.y).toBeCloseTo(0.085, 2);
      expect(b.ankleR.y).toBeCloseTo(0.085, 2);
    }
  });

  it('the feet never go through the roof', () => {
    for (const mv of clipped) {
      for (let t = 0; t < mv.startup + mv.active + mv.recovery; t += 1) {
        const o = clipStrike(mv, t, stance(), stance(), newClipPose());
        expect(Math.min(o.ankleL.y, o.ankleR.y), `${mv.id} t=${t}`).toBeGreaterThan(0.075);
      }
    }
  });
});
