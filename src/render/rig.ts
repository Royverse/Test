// The pose solver: from a pose (where the hips are, how the torso bends, where the hands and feet should be) to bone
// rotations on the skinned mesh. Everything is in the model's own space: it faces +Z, its left is +X, up is +Y
// (Blender's -Y forward / Z up, exported Y-up). The rest skeleton comes from the same numbers the Blender script built
// the body around (vela_rig.json), so the solver and the mesh agree to the millimetre.
//
// Each bone's model-space rotation is  delta * rest,  where delta turns the bone's rest direction (and a reference
// axis across it) onto the posed one. Arms and legs are two-bone IK chains with a pole for the elbow or knee.
import * as THREE from 'three';

export type V3 = THREE.Vector3;
export type Euler3 = [number, number, number]; // pitch (about +X), yaw (about +Y), roll (about +Z): radians

export interface RigData {
  joints: Record<string, [number, number, number]>;
  bones: [string, string, string, string | null][];
}

export interface Pose {
  root: V3; // the hips joint (model space)
  hips: Euler3; spine: Euler3; chest: Euler3; neck: Euler3; head: Euler3;
  clavL: Euler3; clavR: Euler3;
  wristL: V3; wristR: V3; elbowL: V3; elbowR: V3; // IK targets and pole directions
  ankleL: V3; ankleR: V3; kneeL: V3; kneeR: V3;
  /** the ankle target is measured from the posed hip joint instead of the model's origin (kicks) */
  ankleHipL: boolean; ankleHipR: boolean;
  footL: [number, number]; footR: [number, number]; // yaw (from +Z toward +X), pitch (toes down +)
  handL: number; handR: number; // wrist bend (radians, + = knuckles up)
  /** how far a limb may stretch to reach its target (1 = not at all): the smear of a strike's active frames */
  stretch: { armL: number; armR: number; legL: number; legR: number };
  /** the furthest the wrist may be from the shoulder, as a share of the arm's length (1 = straight): a hook or an
   *  uppercut keeps its elbow bent, and the fist stops short along the line to its target */
  reach: { armL: number; armR: number };
}

export function newPose(): Pose {
  const v = () => new THREE.Vector3();
  return {
    root: v(), hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], neck: [0, 0, 0], head: [0, 0, 0], clavL: [0, 0, 0], clavR: [0, 0, 0],
    wristL: v(), wristR: v(), elbowL: v(), elbowR: v(), ankleL: v(), ankleR: v(), kneeL: v(), kneeR: v(),
    ankleHipL: false, ankleHipR: false, footL: [0, 0.4], footR: [0, 0.4], handL: 0, handR: 0, stretch: { armL: 1, armR: 1, legL: 1, legR: 1 }, reach: { armL: 1, armR: 1 },
  };
}

const sanitize = (n: string) => THREE.PropertyBinding.sanitizeNodeName(n);
const _q = new THREE.Quaternion(), _e = new THREE.Euler(), _m = new THREE.Matrix4();
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3(), _e3 = new THREE.Vector3(), _w3 = new THREE.Vector3();

function qEuler(e: Euler3, out: THREE.Quaternion): THREE.Quaternion {
  _e.set(e[0], e[1], e[2], 'YXZ');
  return out.setFromEuler(_e);
}

/** the rotation taking (dir0, ref0) to (dir1, ref1): dirs map exactly, refs as near as they can */
function alignFrame(dir0: V3, ref0: V3, dir1: V3, ref1: V3, out: THREE.Quaternion): THREE.Quaternion {
  const x0 = _a.copy(dir0).normalize();
  const y0 = _b.copy(ref0).addScaledVector(x0, -ref0.dot(x0)).normalize();
  const z0 = new THREE.Vector3().crossVectors(x0, y0);
  const x1 = _c.copy(dir1).normalize();
  const y1 = _d.copy(ref1).addScaledVector(x1, -ref1.dot(x1));
  if (y1.lengthSq() < 1e-8) y1.copy(y0).addScaledVector(x1, -y0.dot(x1));
  y1.normalize();
  const z1 = new THREE.Vector3().crossVectors(x1, y1);
  const m0 = new THREE.Matrix4().makeBasis(x0, y0, z0);
  const m1 = new THREE.Matrix4().makeBasis(x1, y1, z1);
  _m.copy(m1).multiply(m0.transpose());
  return out.setFromRotationMatrix(_m);
}

/** two-bone IK: from a toward t with lengths l1, l2, bending toward the pole. Writes the middle joint and the end. */
export function ik2(a: V3, t: V3, l1: number, l2: number, pole: V3, mid: V3, end: V3): void {
  const d = _a.subVectors(t, a);
  let dist = d.length();
  const dir = dist > 1e-6 ? d.multiplyScalar(1 / dist) : d.set(0, -1, 0);
  dist = Math.min(Math.max(dist, Math.abs(l1 - l2) + 0.01), (l1 + l2) * 0.9995);
  end.copy(a).addScaledVector(dir, dist);
  const x = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  const perp = _b.copy(pole).addScaledVector(dir, -pole.dot(dir));
  if (perp.lengthSq() < 1e-8) perp.set(0, 0, 1).addScaledVector(dir, -dir.z);
  perp.normalize();
  mid.copy(a).addScaledVector(dir, x).addScaledVector(perp, h);
}

/** The torso's girth, band by band up the body (rest model space): each band's height, its half width, and how far its
 *  front and its back are (z). Measured off the mesh, so a broad body keeps its hands out of a broad chest. */
export interface Torso { y: number[]; w: number[]; f: number[]; b: number[] }

/** measure a skinned body's torso: the vertices the hips, spine and chest carry (most of their weight), in bands from
 *  `lo` to `hi`; a band's edge is a high percentile of its vertices, so a stray vertex doesn't widen it */
export function measureTorso(mesh: THREE.SkinnedMesh, toModel: THREE.Matrix4, lo: number, hi: number, n = 8): Torso {
  // (toModel: the mesh's frame to the model's; the bones' world matrices must be current, in the same world)
  const pos = mesh.geometry.getAttribute('position'), si = mesh.geometry.getAttribute('skinIndex'), sw = mesh.geometry.getAttribute('skinWeight');
  const torsoBone = mesh.skeleton.bones.map((b) => /^(hips|spine|chest)$/.test(b.name));
  const xs: number[][] = [], fs: number[][] = [], bs: number[][] = [];
  for (let i = 0; i < n; i++) { xs.push([]); fs.push([]); bs.push([]); }
  // the bind pose: the hips' bone times its inverse bind matrix (a quantized mesh keeps its scale and offset there)
  const hi0 = Math.max(0, mesh.skeleton.bones.findIndex((b) => b.name === 'hips'));
  const D = new THREE.Matrix4().multiplyMatrices(mesh.skeleton.bones[hi0].matrixWorld, mesh.skeleton.boneInverses[hi0]);
  const M = new THREE.Matrix4().multiplyMatrices(toModel, mesh.bindMatrixInverse).multiply(D).multiply(mesh.bindMatrix);
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    let w = 0;
    for (let j = 0; j < 4; j++) if (torsoBone[si.getComponent(i, j)]) w += sw.getComponent(i, j);
    if (w < 0.6) continue;
    v.fromBufferAttribute(pos, i).applyMatrix4(M);
    const k = Math.floor((v.y - lo) / (hi - lo) * n);
    if (k < 0 || k >= n) continue;
    xs[k].push(Math.abs(v.x)); fs[k].push(v.z); bs[k].push(-v.z);
  }
  const pct = (a: number[], q: number) => { a.sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.floor(a.length * q))]; };
  const T: Torso = { y: [], w: [], f: [], b: [] };
  for (let k = 0; k < n; k++) {
    if (xs[k].length < 8) continue;
    T.y.push(lo + (k + 0.5) / n * (hi - lo)); T.w.push(pct(xs[k], 0.97)); T.f.push(pct(fs[k], 0.97)); T.b.push(-pct(bs[k], 0.97));
  }
  return T;
}

const TORSO_MARGIN = 0.05; // the wrist joint to the skin of a fist or a forearm, and a little air
const _iq = new THREE.Quaternion(), _l = new THREE.Vector3(), _wc = [new THREE.Vector3(), new THREE.Vector3()];

export class Rig {
  bones = new Map<string, THREE.Bone>();
  restQ = new Map<string, THREE.Quaternion>(); // model space
  J: Record<string, THREE.Vector3> = {};
  parent = new Map<string, string | null>();
  len: Record<string, number> = {};
  hipsRestLocal = new THREE.Vector3();
  restPos = new Map<string, THREE.Vector3>();
  /** posed joint positions (model space), for effects that need them (trails, ribbon, tells) */
  P: Record<string, THREE.Vector3> = {};
  private Q = new Map<string, THREE.Quaternion>();

  /** the torso's girth (measureTorso): the hands are kept out of it */
  torso: Torso | null = null;
  constructor(root: THREE.Object3D, data: RigData) {
    for (const [k, v] of Object.entries(data.joints)) this.J[k] = new THREE.Vector3(v[0], v[1], v[2]);
    for (const k of Object.keys(this.J)) this.P[k] = this.J[k].clone();
    const byName = new Map<string, THREE.Bone>();
    root.traverse((o) => { if ((o as THREE.Bone).isBone) byName.set(o.name, o as THREE.Bone); });
    for (const [name, , , parent] of data.bones) {
      const b = byName.get(sanitize(name)) || byName.get(name);
      if (!b) throw new Error(`rig: no bone ${name}`);
      this.bones.set(name, b);
      this.parent.set(name, parent);
    }
    // rest rotations in model space, accumulated from the hips down (the armature node itself is identity)
    for (const [name, , , parent] of data.bones) {
      const b = this.bones.get(name)!;
      const q = b.quaternion.clone();
      if (parent) q.premultiply(this.restQ.get(parent)!);
      this.restQ.set(name, q);
      this.Q.set(name, q.clone());
    }
    this.hipsRestLocal.copy(this.bones.get('hips')!.position);
    for (const [name, b] of this.bones) this.restPos.set(name, b.position.clone());
    const L = (a: string, b: string) => this.J[a].distanceTo(this.J[b]);
    this.len = {
      upperL: L('shoulder.L', 'elbow.L'), foreL: L('elbow.L', 'wrist.L'), upperR: L('shoulder.R', 'elbow.R'), foreR: L('elbow.R', 'wrist.R'),
      thighL: L('hip.L', 'knee.L'), shinL: L('knee.L', 'ankle.L'), thighR: L('hip.R', 'knee.R'), shinR: L('knee.R', 'ankle.R'),
    };
  }

  private dir(a: string, b: string, out: V3): V3 { return out.subVectors(this.J[b], this.J[a]).normalize(); }

  private stretchFor(a: V3, t: V3, len: number, max: number): number {
    if (max <= 1) return 1;
    const need = a.distanceTo(t) / (len * 0.995);
    return Math.min(max, Math.max(1, need));
  }

  /** lengthen both segments of a chain by moving the child bones further along their parents */
  private setStretch(mid: string, end: string, s: number): void {
    this.bones.get(mid)!.position.copy(this.restPos.get(mid)!).multiplyScalar(s);
    this.bones.get(end)!.position.copy(this.restPos.get(end)!).multiplyScalar(s);
  }

  /** a hand's target pushed out of the torso, if it is in it: through the chest's frame above the waist, the hips'
   *  below, out along its own direction from the spine to the surface (an ellipse each band), plus the margin. The
   *  poses were written for a slim body; on a broad one a hand drawn back to the hip or tucked at the chest would sink
   *  into it, and the arm vanish. */
  private clearTorso(w: V3, side: number, dq: Record<string, THREE.Quaternion>, out: V3): V3 {
    const T = this.torso!, J = this.J, P = this.P, n = T.y.length;
    if (n < 2) return w;
    let fromJ = J.chest, fromP = P.chest, q = dq.chest;
    _l.copy(w).sub(fromP).applyQuaternion(_iq.copy(q).invert()).add(fromJ);
    if (_l.y < J.spine.y) {
      fromJ = J.root; fromP = P.root; q = dq.hips;
      _l.copy(w).sub(fromP).applyQuaternion(_iq.copy(q).invert()).add(fromJ);
    }
    if (_l.y < T.y[0] - 0.04 || _l.y > T.y[n - 1] + 0.04) return w;
    const t = THREE.MathUtils.clamp((_l.y - T.y[0]) / (T.y[n - 1] - T.y[0]), 0, 1) * (n - 1);
    const i = Math.min(n - 2, Math.floor(t)), u = t - i;
    const hw = T.w[i] + (T.w[i + 1] - T.w[i]) * u + TORSO_MARGIN;
    const f = T.f[i] + (T.f[i + 1] - T.f[i]) * u + TORSO_MARGIN, b = T.b[i] + (T.b[i + 1] - T.b[i]) * u - TORSO_MARGIN;
    const cz = (f + b) / 2, hd = (f - b) / 2;
    let ex = _l.x / hw, ez = (_l.z - cz) / hd;
    let r = Math.hypot(ex, ez);
    if (r >= 1) return w;
    if (r < 1e-4) { ex = side; ez = 0; r = 1; }
    _l.x = ex / r * hw; _l.z = cz + ez / r * hd;
    return out.copy(_l).sub(fromJ).applyQuaternion(q).add(fromP);
  }

  /** Solve a pose onto the bones. */
  apply(p: Pose): void {
    const J = this.J, P = this.P, Q = this.Q, R = this.restQ;
    const dq: Record<string, THREE.Quaternion> = {};
    const off = (child: string, parentJ: string, delta: THREE.Quaternion, out: V3) => out.copy(J[child]).sub(J[parentJ]).applyQuaternion(delta);
    // torso: each bone's delta is its parent's times its own bend
    dq.hips = qEuler(p.hips, new THREE.Quaternion());
    dq.spine = qEuler(p.spine, new THREE.Quaternion()).premultiply(dq.hips);
    dq.chest = qEuler(p.chest, new THREE.Quaternion()).premultiply(dq.spine);
    dq.neck = qEuler(p.neck, new THREE.Quaternion()).premultiply(dq.chest);
    dq.head = qEuler(p.head, new THREE.Quaternion()).premultiply(dq.neck);
    P.root.copy(p.root);
    P.spine.copy(P.root).add(off('spine', 'root', dq.hips, _c));
    P.chest.copy(P.spine).add(off('chest', 'spine', dq.spine, _c));
    P.neck.copy(P.chest).add(off('neck', 'chest', dq.chest, _c));
    P.head.copy(P.neck).add(off('head', 'neck', dq.neck, _c));
    P.headTop.copy(P.head).add(off('headTop', 'head', dq.head, _c));
    for (const s of ['L', 'R'] as const) {
      dq[`clav${s}`] = qEuler(s === 'L' ? p.clavL : p.clavR, new THREE.Quaternion()).premultiply(dq.chest);
      P[`clav.${s}`].copy(P.chest).add(off(`clav.${s}`, 'chest', dq.chest, _c));
      P[`shoulder.${s}`].copy(P[`clav.${s}`]).add(off(`shoulder.${s}`, `clav.${s}`, dq[`clav${s}`], _c));
      P[`hip.${s}`].copy(P.root).add(off(`hip.${s}`, 'root', dq.hips, _c));
      // arm
      let wT = s === 'L' ? p.wristL : p.wristR;
      if (this.torso) wT = this.clearTorso(wT, s === 'L' ? 1 : -1, dq, _wc[s === 'L' ? 0 : 1]);
      const eP = s === 'L' ? p.elbowL : p.elbowR;
      const rch = s === 'L' ? p.reach.armL : p.reach.armR;
      if (rch < 0.999) {
        const maxD = (this.len[`upper${s}`] + this.len[`fore${s}`]) * rch, sh = P[`shoulder.${s}`];
        const d = sh.distanceTo(wT);
        if (d > maxD) wT = _w3.subVectors(wT, sh).multiplyScalar(maxD / d).add(sh);
      }
      const sa = this.stretchFor(P[`shoulder.${s}`], wT, this.len[`upper${s}`] + this.len[`fore${s}`], s === 'L' ? p.stretch.armL : p.stretch.armR);
      this.setStretch(`forearm.${s}`, `hand.${s}`, sa);
      ik2(P[`shoulder.${s}`], wT, this.len[`upper${s}`] * sa, this.len[`fore${s}`] * sa, eP, P[`elbow.${s}`], P[`wrist.${s}`]);
      const bendA = new THREE.Vector3().subVectors(P[`elbow.${s}`], P[`shoulder.${s}`]).normalize();
      const bendRef = new THREE.Vector3().copy(eP);
      dq[`upper${s}`] = alignFrame(this.dir(`shoulder.${s}`, `elbow.${s}`, new THREE.Vector3()), new THREE.Vector3(0, 0, -1), bendA, bendRef, new THREE.Quaternion());
      const foreD = new THREE.Vector3().subVectors(P[`wrist.${s}`], P[`elbow.${s}`]).normalize();
      // the forearm's reference: the elbow's own point, so the twist carries down the arm
      const foreRef = new THREE.Vector3().subVectors(P[`elbow.${s}`], P[`shoulder.${s}`]).multiplyScalar(-1).add(eP.clone().multiplyScalar(0.0001));
      dq[`fore${s}`] = alignFrame(this.dir(`elbow.${s}`, `wrist.${s}`, new THREE.Vector3()), new THREE.Vector3(0, 0, -1), foreD,
        foreRef.lengthSq() > 1e-6 ? foreRef : bendRef, new THREE.Quaternion());
      const hb = s === 'L' ? p.handL : p.handR;
      const axis = new THREE.Vector3(1, 0, 0).applyQuaternion(dq[`fore${s}`]);
      dq[`hand${s}`] = new THREE.Quaternion().setFromAxisAngle(axis, hb).multiply(dq[`fore${s}`]);
      P[`handTip.${s}`].copy(P[`wrist.${s}`]).add(off(`handTip.${s}`, `wrist.${s}`, dq[`hand${s}`], _c));
      // leg
      const aT = _e3.copy(s === 'L' ? p.ankleL : p.ankleR), kP = s === 'L' ? p.kneeL : p.kneeR;
      if (s === 'L' ? p.ankleHipL : p.ankleHipR) aT.add(P[`hip.${s}`]);
      const sl = this.stretchFor(P[`hip.${s}`], aT, this.len[`thigh${s}`] + this.len[`shin${s}`], s === 'L' ? p.stretch.legL : p.stretch.legR);
      this.setStretch(`shin.${s}`, `foot.${s}`, sl);
      ik2(P[`hip.${s}`], aT, this.len[`thigh${s}`] * sl, this.len[`shin${s}`] * sl, kP, P[`knee.${s}`], P[`ankle.${s}`]);
      const thD = new THREE.Vector3().subVectors(P[`knee.${s}`], P[`hip.${s}`]).normalize();
      dq[`thigh${s}`] = alignFrame(this.dir(`hip.${s}`, `knee.${s}`, new THREE.Vector3()), new THREE.Vector3(0, 0, 1), thD, kP, new THREE.Quaternion());
      const shD = new THREE.Vector3().subVectors(P[`ankle.${s}`], P[`knee.${s}`]).normalize();
      const shRef = new THREE.Vector3().subVectors(P[`knee.${s}`], P[`hip.${s}`]).add(kP.clone().multiplyScalar(0.0001));
      dq[`shin${s}`] = alignFrame(this.dir(`knee.${s}`, `ankle.${s}`, new THREE.Vector3()), new THREE.Vector3(0, 0, 1), shD, shRef, new THREE.Quaternion());
      const [fy, fp] = s === 'L' ? p.footL : p.footR;
      const fd = new THREE.Vector3(Math.sin(fy) * Math.cos(fp), -Math.sin(fp), Math.cos(fy) * Math.cos(fp));
      dq[`foot${s}`] = alignFrame(this.dir(`ankle.${s}`, `toe.${s}`, new THREE.Vector3()), new THREE.Vector3(0, 1, 0), fd, new THREE.Vector3(0, 1, 0), new THREE.Quaternion());
      P[`toe.${s}`].copy(P[`ankle.${s}`]).add(off(`toe.${s}`, `ankle.${s}`, dq[`foot${s}`], _c));
      P[`toeTip.${s}`].copy(P[`toe.${s}`]).add(off(`toeTip.${s}`, `toe.${s}`, dq[`foot${s}`], _c));
    }
    const map: Record<string, THREE.Quaternion> = {
      hips: dq.hips, spine: dq.spine, chest: dq.chest, neck: dq.neck, head: dq.head,
      'shoulder.L': dq.clavL, 'shoulder.R': dq.clavR, 'upperarm.L': dq.upperL, 'upperarm.R': dq.upperR,
      'forearm.L': dq.foreL, 'forearm.R': dq.foreR, 'hand.L': dq.handL, 'hand.R': dq.handR,
      'thigh.L': dq.thighL, 'thigh.R': dq.thighR, 'shin.L': dq.shinL, 'shin.R': dq.shinR,
      'foot.L': dq.footL, 'foot.R': dq.footR, 'toe.L': dq.footL, 'toe.R': dq.footR,
    };
    for (const [name, b] of this.bones) {
      const q = Q.get(name)!;
      q.copy(map[name] || dq.chest).multiply(R.get(name)!);
      const parent = this.parent.get(name);
      if (parent) b.quaternion.copy(_q.copy(Q.get(parent)!).invert().multiply(q));
      else b.quaternion.copy(q);
    }
    this.bones.get('hips')!.position.copy(this.hipsRestLocal).add(_c.subVectors(p.root, J.root));
  }
}
