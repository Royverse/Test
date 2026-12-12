// Retarget: one fighter's pose onto another body. The animator thinks in Vela's body (her stance height, her leg and
// arm lengths: anim.ts, clip.ts and kick.ts all do); a fighter built differently (Roy: legs two thirds as long, a
// longer torso, broader shoulders) wears the same motion through this.
//
// - The torso's bends, the joints' poles, the feet's and hands' angles carry over as they are.
// - The hips' height: how far her knees have dropped them (or how far up a jump has thrown her) is scaled by the ratio
//   of the legs, so his knees bend just as much; the jump itself (the sim's py) carries over whole, the hurtboxes go
//   with it.
// - The hands: where her hand is from her own shoulder, scaled by the ratio of the arms, from his shoulder. A striking
//   hand blends onto her exact model-space target over its startup, so on the active frames his fist is on the hitbox.
// - The feet: planted feet stay where they are planted (the animator plants his own stance, anim.ts takes his feet);
//   a kick's foot is measured from the hip, scaled, and blended onto her exact target the same way as a striking hand.
import * as THREE from 'three';
import type { Pose, RigData, Euler3 } from './rig';

export interface RetargetIn {
  /** the sim's jump height (carried over whole) */
  py: number;
  /** how far each limb is locked to its absolute (hitbox) target, 0..1 */
  lock: { handL: number; handR: number; footL: number; footR: number };
  /** where his guard sits from where hers would (model space, added to the hands that aren't striking) */
  guardL: THREE.Vector3; guardR: THREE.Vector3;
  /** how much of her knee drop this body takes (after the leg ratio): a heavy body sinks less into a lunge */
  drop?: number;
}

const _q = new THREE.Quaternion(), _e = new THREE.Euler();
function qE(e: Euler3, out: THREE.Quaternion): THREE.Quaternion { _e.set(e[0], e[1], e[2], 'YXZ'); return out.setFromEuler(_e); }

/** a body's rest joints, and the posed positions of the joints the limbs hang from */
export class Body {
  J: Record<string, THREE.Vector3> = {};
  P = { shoulderL: new THREE.Vector3(), shoulderR: new THREE.Vector3(), hipL: new THREE.Vector3(), hipR: new THREE.Vector3(), head: new THREE.Vector3() };
  arm: number; leg: number; ankleY: number; rootY: number;
  private qh = new THREE.Quaternion(); private qs = new THREE.Quaternion(); private qc = new THREE.Quaternion();
  private qn = new THREE.Quaternion(); private ql = new THREE.Quaternion(); private qr = new THREE.Quaternion();
  constructor(rig: RigData) {
    for (const [k, v] of Object.entries(rig.joints)) this.J[k] = new THREE.Vector3(v[0], v[1], v[2]);
    const J = this.J;
    this.arm = J['shoulder.L'].distanceTo(J['elbow.L']) + J['elbow.L'].distanceTo(J['wrist.L']);
    this.leg = J['hip.L'].distanceTo(J['knee.L']) + J['knee.L'].distanceTo(J['ankle.L']);
    this.ankleY = (J['ankle.L'].y + J['ankle.R'].y) / 2;
    this.rootY = J.root.y;
  }
  /** forward kinematics down the torso (the same chain rig.ts solves), for the shoulders, the hips and the head */
  fk(p: Pose): void {
    const J = this.J, P = this.P, t = new THREE.Vector3();
    qE(p.hips, this.qh); qE(p.spine, this.qs).premultiply(this.qh); qE(p.chest, this.qc).premultiply(this.qs);
    qE(p.neck, this.qn).premultiply(this.qc);
    qE(p.clavL, this.ql).premultiply(this.qc); qE(p.clavR, this.qr).premultiply(this.qc);
    const spine = t.copy(J.spine).sub(J.root).applyQuaternion(this.qh).add(p.root).clone();
    const chest = t.copy(J.chest).sub(J.spine).applyQuaternion(this.qs).add(spine).clone();
    for (const s of ['L', 'R'] as const) {
      const clav = t.copy(J[`clav.${s}`]).sub(J.chest).applyQuaternion(this.qc).add(chest).clone();
      P[s === 'L' ? 'shoulderL' : 'shoulderR'].copy(J[`shoulder.${s}`]).sub(J[`clav.${s}`]).applyQuaternion(s === 'L' ? this.ql : this.qr).add(clav);
      P[s === 'L' ? 'hipL' : 'hipR'].copy(J[`hip.${s}`]).sub(J.root).applyQuaternion(this.qh).add(p.root);
    }
    const neck = t.copy(J.neck).sub(J.chest).applyQuaternion(this.qc).add(chest).clone();
    P.head.copy(J.head).sub(J.neck).applyQuaternion(this.qn).add(neck);
  }
}

export class Retarget {
  src: Body; dst: Body;
  kArm: number; kLeg: number;
  constructor(src: RigData, dst: RigData) {
    this.src = new Body(src); this.dst = new Body(dst);
    this.kArm = this.dst.arm / this.src.arm;
    this.kLeg = this.dst.leg / this.src.leg;
  }

  /** the dst body's posed head joint (after apply), for props held at the face */
  get head(): THREE.Vector3 { return this.dst.P.head; }
  get shoulderL(): THREE.Vector3 { return this.dst.P.shoulderL; }
  get shoulderR(): THREE.Vector3 { return this.dst.P.shoulderR; }

  /** write `out` (the dst body's pose) from `p` (a pose for the src body) */
  apply(p: Pose, o: RetargetIn, out: Pose): Pose {
    const S = this.src, D = this.dst;
    // angles, poles and flags as they are
    for (const k of ['hips', 'spine', 'chest', 'neck', 'head', 'clavL', 'clavR'] as const) { const a = p[k], b = out[k]; b[0] = a[0]; b[1] = a[1]; b[2] = a[2]; }
    out.elbowL.copy(p.elbowL); out.elbowR.copy(p.elbowR); out.kneeL.copy(p.kneeL); out.kneeR.copy(p.kneeR);
    out.footL[0] = p.footL[0]; out.footL[1] = p.footL[1]; out.footR[0] = p.footR[0]; out.footR[1] = p.footR[1];
    out.handL = p.handL; out.handR = p.handR;
    out.ankleHipL = p.ankleHipL; out.ankleHipR = p.ankleHipR;
    out.stretch.armL = p.stretch.armL; out.stretch.armR = p.stretch.armR; out.stretch.legL = p.stretch.legL; out.stretch.legR = p.stretch.legR;
    out.reach.armL = p.reach.armL; out.reach.armR = p.reach.armR;
    // the hips: her knee-drop scaled to his legs, the jump whole
    const drop = S.rootY + o.py - p.root.y;
    out.root.set(p.root.x, D.rootY + o.py - drop * this.kLeg * (drop > 0 ? o.drop ?? 1 : 1), p.root.z);
    S.fk(p); D.fk(out);
    // hands: from the shoulder, scaled; a striking hand onto its target
    const rel = new THREE.Vector3();
    for (const s of ['L', 'R'] as const) {
      const w = s === 'L' ? o.lock.handL : o.lock.handR;
      const sw = s === 'L' ? p.wristL : p.wristR, dw = s === 'L' ? out.wristL : out.wristR;
      const ss = s === 'L' ? S.P.shoulderL : S.P.shoulderR, ds = s === 'L' ? D.P.shoulderL : D.P.shoulderR;
      rel.subVectors(sw, ss).multiplyScalar(this.kArm);
      dw.copy(ds).add(rel).addScaledVector(s === 'L' ? o.guardL : o.guardR, 1 - w).lerp(sw, w);
    }
    // feet: planted ones where they are (a little higher: his ankle bone sits higher); a kick's from the hip, scaled
    for (const s of ['L', 'R'] as const) {
      const w = s === 'L' ? o.lock.footL : o.lock.footR;
      const sa = s === 'L' ? p.ankleL : p.ankleR, da = s === 'L' ? out.ankleL : out.ankleR;
      const sh = s === 'L' ? S.P.hipL : S.P.hipR, dh = s === 'L' ? D.P.hipL : D.P.hipR;
      if (s === 'L' ? p.ankleHipL : p.ankleHipR) {
        // the target is measured from the hip: scaled, or (locked) the same point in the model, from his hip
        rel.copy(sa).multiplyScalar(this.kLeg);
        const abs = _v.copy(sh).add(sa).sub(dh);
        da.copy(rel).lerp(abs, w);
      } else {
        da.copy(sa);
        const air = Math.max(0, sa.y - S.ankleY);
        // off the floor: as high above it in proportion to the legs (a tucked knee in a jump), unless locked to a target
        da.y = D.ankleY + air * (1 - w) * (o.py > 0.01 ? 1 : this.kLeg) + air * w;
        if (o.py > 0.01 && w < 1) {
          // in the air, his feet hang from his hips as hers do from hers
          rel.subVectors(sa, sh).multiplyScalar(this.kLeg);
          da.lerp(_v.copy(dh).add(rel), 1 - w);
        }
      }
    }
    void _q;
    return out;
  }
}
const _v = new THREE.Vector3();
