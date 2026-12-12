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

// (scratch for the solver: it runs for every fighter every frame, so nothing in it allocates)
const _z0 = new THREE.Vector3(), _z1 = new THREE.Vector3(), _m0 = new THREE.Matrix4(), _m1 = new THREE.Matrix4(), _rc = new THREE.Vector3();
const _dir0 = new THREE.Vector3(), _fd = new THREE.Vector3(), _ax = new THREE.Vector3(), _UP = new THREE.Vector3(0, 1, 0);

function qEuler(e: Euler3, out: THREE.Quaternion): THREE.Quaternion {
  _e.set(e[0], e[1], e[2], 'YXZ');
  return out.setFromEuler(_e);
}

/** the rotation taking (dir0, ref0) to (dir1, ref1): dirs map exactly, refs as near as they can */
function alignFrame(dir0: V3, ref0: V3, dir1: V3, ref1: V3, out: THREE.Quaternion): THREE.Quaternion {
  const x0 = _a.copy(dir0).normalize();
  const y0 = _b.copy(ref0).addScaledVector(x0, -ref0.dot(x0)).normalize();
  const z0 = _z0.crossVectors(x0, y0);
  const x1 = _c.copy(dir1).normalize();
  const y1 = _d.copy(ref1).addScaledVector(x1, -ref1.dot(x1));
  if (y1.lengthSq() < 1e-8) y1.copy(y0).addScaledVector(x1, -y0.dot(x1));
  y1.normalize();
  const z1 = _z1.crossVectors(x1, y1);
  const m0 = _m0.makeBasis(x0, y0, z0);
  const m1 = _m1.makeBasis(x1, y1, z1);
  _m.copy(m1).multiply(m0.transpose());
  return out.setFromRotationMatrix(_m);
}

const _REF_ARM = new THREE.Vector3(0, 0, -1), _REF_LEG = new THREE.Vector3(0, 0, 1), _wd = new THREE.Vector3();
const _sw = new THREE.Quaternion(), _r0 = new THREE.Vector3(), _r1 = new THREE.Vector3(), _bd = new THREE.Vector3(), _pp = new THREE.Vector3();

/** the first bone of a limb: its rest direction onto the posed one, turned about itself so the rest hinge reference
 *  (the way the joint bends from) faces the way the middle joint now points. With the limb straight that is the pole;
 *  with the pole along the limb (a punch straight out with its pole behind) there is no answer, so the turn fades to
 *  the shortest swing, which never flips. */
function limbFrame(dir0: V3, ref0: V3, a: V3, mid: V3, end: V3, pole: V3, out: THREE.Quaternion): THREE.Quaternion {
  const d1 = _bd.subVectors(mid, a).normalize();
  // the shortest swing, and where it takes the reference
  _sw.setFromUnitVectors(_a.copy(dir0).normalize(), d1);
  _r0.copy(ref0).applyQuaternion(_sw).addScaledVector(d1, -_rc.copy(ref0).applyQuaternion(_sw).dot(d1)).normalize();
  // the bend's own direction: the middle joint off the line from the root to the end
  const line = _pp.subVectors(end, a);
  const ll = line.length();
  _r1.subVectors(mid, a);
  if (ll > 1e-5) { line.multiplyScalar(1 / ll); _r1.addScaledVector(line, -_r1.dot(line)); }
  _r1.addScaledVector(d1, -_r1.dot(d1));
  let bendW = THREE.MathUtils.smoothstep(_r1.length(), 0.004, 0.03);
  if (bendW < 1) {
    // nearly straight: the pole says which way it would bend
    const pr = _c.copy(pole).addScaledVector(d1, -pole.dot(d1));
    const pw = THREE.MathUtils.smoothstep(pr.length() / Math.max(1e-6, pole.length()), 0.08, 0.4);
    if (_r1.lengthSq() > 1e-12) _r1.normalize(); else _r1.set(0, 0, 0);
    if (pr.lengthSq() > 1e-12) pr.normalize();
    _r1.multiplyScalar(bendW).addScaledVector(pr, (1 - bendW) * pw).addScaledVector(_r0, (1 - bendW) * (1 - pw));
    _r1.addScaledVector(d1, -_r1.dot(d1));
    if (_r1.lengthSq() < 1e-10) _r1.copy(_r0);
  }
  bendW = 1;
  void bendW;
  return alignFrame(dir0, ref0, d1, _r1.normalize(), out);
}

/** a child bone that only hinges on its parent: the parent's turn, then the shortest swing from where that turn
 *  leaves the child's rest direction to where the child points now */
function hingeFrom(parent: THREE.Quaternion, dir0: V3, d1: V3, out: THREE.Quaternion): THREE.Quaternion {
  const carried = _r0.copy(dir0).normalize().applyQuaternion(parent);
  _sw.setFromUnitVectors(carried, _r1.copy(d1).normalize());
  return out.copy(_sw).multiply(parent);
}

/** two-bone IK: from a toward t with lengths l1, l2, bending toward the pole. Writes the middle joint and the end. */
export function ik2(a: V3, t: V3, l1: number, l2: number, pole: V3, mid: V3, end: V3, prev?: V3): void {
  const d = _a.subVectors(t, a);
  let dist = d.length();
  const dir = dist > 1e-6 ? d.multiplyScalar(1 / dist) : d.set(0, -1, 0);
  dist = Math.min(Math.max(dist, Math.abs(l1 - l2) + 0.01), (l1 + l2) * 0.9995);
  end.copy(a).addScaledVector(dir, dist);
  const x = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  const pl = pole.length() || 1;
  const perp = _b.copy(pole).addScaledVector(dir, -pole.dot(dir));
  // The side the joint bends to. With the pole nearly along the limb (a fist drawn in past the shoulder) its
  // projection is tiny and swings right round as the limb sweeps past it: the elbow would flip across in a frame.
  // There, the last frame's bend side (brought onto this frame's plane) holds the joint until the pole speaks clearly.
  // And wherever the side does change, it turns there round the limb at a bounded rate (MAX_BEND_STEP a frame)
  // instead of jumping: a held side meeting a pole that has spoken again would otherwise snap.
  if (prev && prev.lengthSq() > 0.5) {
    const w = THREE.MathUtils.smoothstep(perp.length() / pl, 0.12, 0.45);
    const keep = _pp2.copy(prev).addScaledVector(dir, -prev.dot(dir));
    if (keep.lengthSq() > 1e-8) {
      keep.normalize();
      if (perp.lengthSq() > 1e-12) perp.normalize();
      perp.multiplyScalar(w).addScaledVector(keep, 1 - w);
      if (perp.lengthSq() > 1e-8) {
        perp.normalize();
        const ang = Math.acos(THREE.MathUtils.clamp(keep.dot(perp), -1, 1));
        if (ang > MAX_BEND_STEP) {
          // rotate `keep` toward `perp` about the limb's axis by the step
          const sgn = Math.sign(_pp3.crossVectors(keep, perp).dot(dir)) || 1;
          perp.copy(keep).applyAxisAngle(dir, sgn * MAX_BEND_STEP);
        }
      }
    }
  }
  if (perp.lengthSq() < 1e-8) perp.set(0, 0, 1).addScaledVector(dir, -dir.z);
  perp.normalize();
  if (prev) prev.copy(perp);
  mid.copy(a).addScaledVector(dir, x).addScaledVector(perp, h);
}
const _pp2 = new THREE.Vector3(), _pp3 = new THREE.Vector3();
/** the most a limb's bend side may turn round it in one drawn frame (radians) */
const MAX_BEND_STEP = 0.3;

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

/** every name the solver looks up for one side, made once (a template string per lookup is a string per frame) */
function sideKeys(s: 'L' | 'R') {
  return {
    s, clav: `clav${s}`, clavJ: `clav.${s}`, shoulder: `shoulder.${s}`, hip: `hip.${s}`, elbow: `elbow.${s}`, wrist: `wrist.${s}`,
    knee: `knee.${s}`, ankle: `ankle.${s}`, toe: `toe.${s}`, toeTip: `toeTip.${s}`, handTip: `handTip.${s}`, forearm: `forearm.${s}`,
    hand: `hand.${s}`, shin: `shin.${s}`, foot: `foot.${s}`, upperLen: `upper${s}`, foreLen: `fore${s}`, thighLen: `thigh${s}`, shinLen: `shin${s}`,
    upper: `upper${s}` as DQ, fore: `fore${s}` as DQ, handQ: `hand${s}` as DQ, thigh: `thigh${s}` as DQ, shinQ: `shin${s}` as DQ, footQ: `foot${s}` as DQ, clavQ: `clav${s}` as DQ,
  };
}
const SIDES = [sideKeys('L'), sideKeys('R')];
const DQ_KEYS = ['hips', 'spine', 'chest', 'neck', 'head', 'clavL', 'clavR', 'upperL', 'upperR', 'foreL', 'foreR', 'handL', 'handR', 'thighL', 'thighR', 'shinL', 'shinR', 'footL', 'footR'] as const;
type DQ = typeof DQ_KEYS[number];
/** which of the solver's turns drives each bone (the rest follow the chest) */
const BONE_DQ: Record<string, DQ> = {
  hips: 'hips', spine: 'spine', chest: 'chest', neck: 'neck', head: 'head',
  'shoulder.L': 'clavL', 'shoulder.R': 'clavR', 'upperarm.L': 'upperL', 'upperarm.R': 'upperR',
  'forearm.L': 'foreL', 'forearm.R': 'foreR', 'hand.L': 'handL', 'hand.R': 'handR',
  'thigh.L': 'thighL', 'thigh.R': 'thighR', 'shin.L': 'shinL', 'shin.R': 'shinR',
  'foot.L': 'footL', 'foot.R': 'footR', 'toe.L': 'footL', 'toe.R': 'footR',
};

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
  /** the solver's turns, one quaternion each, kept between frames */
  private dq = Object.fromEntries(DQ_KEYS.map((k) => [k, new THREE.Quaternion()])) as Record<DQ, THREE.Quaternion>;
  /** the bones in parent-first order, with what each needs, looked up once */
  private boneList: { b: THREE.Bone; q: THREE.Quaternion; rest: THREE.Quaternion; parentQ: THREE.Quaternion | null; dq: THREE.Quaternion }[] = [];

  /** each limb's bend side last frame (elbows L, R, knees L, R): ik2 holds it where the pole can't decide */
  bend = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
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
    for (const [name, b] of this.bones) {
      const parent = this.parent.get(name);
      this.boneList.push({ b, q: this.Q.get(name)!, rest: this.restQ.get(name)!, parentQ: parent ? this.Q.get(parent)! : null, dq: this.dq[BONE_DQ[name] ?? 'chest'] });
    }
  }

  private off(child: string, parentJ: string, delta: THREE.Quaternion, out: V3): V3 { return out.copy(this.J[child]).sub(this.J[parentJ]).applyQuaternion(delta); }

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
    const P = this.P, dq = this.dq;
    // torso: each bone's delta is its parent's times its own bend
    qEuler(p.hips, dq.hips);
    qEuler(p.spine, dq.spine).premultiply(dq.hips);
    qEuler(p.chest, dq.chest).premultiply(dq.spine);
    qEuler(p.neck, dq.neck).premultiply(dq.chest);
    qEuler(p.head, dq.head).premultiply(dq.neck);
    P.root.copy(p.root);
    P.spine.copy(P.root).add(this.off('spine', 'root', dq.hips, _c));
    P.chest.copy(P.spine).add(this.off('chest', 'spine', dq.spine, _c));
    P.neck.copy(P.chest).add(this.off('neck', 'chest', dq.chest, _c));
    P.head.copy(P.neck).add(this.off('head', 'neck', dq.neck, _c));
    P.headTop.copy(P.head).add(this.off('headTop', 'head', dq.head, _c));
    for (let si = 0; si < 2; si++) {
      const k = SIDES[si], left = si === 0;
      qEuler(left ? p.clavL : p.clavR, dq[k.clavQ]).premultiply(dq.chest);
      P[k.clavJ].copy(P.chest).add(this.off(k.clavJ, 'chest', dq.chest, _c));
      P[k.shoulder].copy(P[k.clavJ]).add(this.off(k.shoulder, k.clavJ, dq[k.clavQ], _c));
      P[k.hip].copy(P.root).add(this.off(k.hip, 'root', dq.hips, _c));
      // arm
      let wT = left ? p.wristL : p.wristR;
      if (this.torso) wT = this.clearTorso(wT, left ? 1 : -1, dq, _wc[si]);
      const eP = left ? p.elbowL : p.elbowR;
      const rch = left ? p.reach.armL : p.reach.armR;
      if (rch < 0.999) {
        const maxD = (this.len[k.upperLen] + this.len[k.foreLen]) * rch, sh = P[k.shoulder];
        const d = sh.distanceTo(wT);
        if (d > maxD) wT = _w3.subVectors(wT, sh).multiplyScalar(maxD / d).add(sh);
      }
      const sa = this.stretchFor(P[k.shoulder], wT, this.len[k.upperLen] + this.len[k.foreLen], left ? p.stretch.armL : p.stretch.armR);
      this.setStretch(k.forearm, k.hand, sa);
      ik2(P[k.shoulder], wT, this.len[k.upperLen] * sa, this.len[k.foreLen] * sa, eP, P[k.elbow], P[k.wrist], this.bend[si]);
      // the upper arm turns so its rest hinge (the elbow's back, -Z) faces the way the elbow now points; the forearm is
      // the upper arm's turn and then a pure hinge at the elbow, so the two never twist against each other (a twist
      // between two bones that share skinned vertices pinches the joint to a neck: the "candy wrapper")
      limbFrame(this.dir(k.shoulder, k.elbow, _dir0), _REF_ARM, P[k.shoulder], P[k.elbow], P[k.wrist], eP, dq[k.upper]);
      hingeFrom(dq[k.upper], this.dir(k.elbow, k.wrist, _dir0), _wd.subVectors(P[k.wrist], P[k.elbow]), dq[k.fore]);
      const hb = left ? p.handL : p.handR;
      const axis = _ax.set(1, 0, 0).applyQuaternion(dq[k.fore]);
      dq[k.handQ].setFromAxisAngle(axis, hb).multiply(dq[k.fore]);
      P[k.handTip].copy(P[k.wrist]).add(this.off(k.handTip, k.wrist, dq[k.handQ], _c));
      // leg
      const aT = _e3.copy(left ? p.ankleL : p.ankleR), kP = left ? p.kneeL : p.kneeR;
      if (left ? p.ankleHipL : p.ankleHipR) aT.add(P[k.hip]);
      const sl = this.stretchFor(P[k.hip], aT, this.len[k.thighLen] + this.len[k.shinLen], left ? p.stretch.legL : p.stretch.legR);
      this.setStretch(k.shin, k.foot, sl);
      ik2(P[k.hip], aT, this.len[k.thighLen] * sl, this.len[k.shinLen] * sl, kP, P[k.knee], P[k.ankle], this.bend[si + 2]);
      limbFrame(this.dir(k.hip, k.knee, _dir0), _REF_LEG, P[k.hip], P[k.knee], P[k.ankle], kP, dq[k.thigh]);
      hingeFrom(dq[k.thigh], this.dir(k.knee, k.ankle, _dir0), _wd.subVectors(P[k.ankle], P[k.knee]), dq[k.shinQ]);
      const foot = left ? p.footL : p.footR, fy = foot[0], fp = foot[1];
      const fd = _fd.set(Math.sin(fy) * Math.cos(fp), -Math.sin(fp), Math.cos(fy) * Math.cos(fp));
      alignFrame(this.dir(k.ankle, k.toe, _dir0), _UP, fd, _UP, dq[k.footQ]);
      P[k.toe].copy(P[k.ankle]).add(this.off(k.toe, k.ankle, dq[k.footQ], _c));
      P[k.toeTip].copy(P[k.toe]).add(this.off(k.toeTip, k.toe, dq[k.footQ], _c));
    }
    for (const e of this.boneList) {
      e.q.copy(e.dq).multiply(e.rest);
      if (e.parentQ) e.b.quaternion.copy(_q.copy(e.parentQ).invert().multiply(e.q));
      else e.b.quaternion.copy(e.q);
    }
    this.bones.get('hips')!.position.copy(this.hipsRestLocal).add(_c.subVectors(p.root, this.J.root));
  }
}

/** Tighten the blend at the elbows and knees. A skin weighted by distance (as Blender's automatic weights are) spreads
 *  a knee's bend down the whole thigh and shin of a low-poly limb, and it bends like a rubber hose. A joint reads as a
 *  joint when its skin changes bone over a short band either side of it: across the plane that halves the bend, over
 *  `band` metres. Only vertices carried by just the two bones of the limb are touched (the hip, the shoulder, the
 *  hands and the feet keep their weights). Rest model space: `toModel` takes the mesh's frame to the model's, the
 *  bones' world matrices must be current. */
export function tightenHinges(mesh: THREE.SkinnedMesh, J: Record<string, THREE.Vector3>, toModel: THREE.Matrix4, band: { knee: number; elbow: number }): number {
  const g = mesh.geometry, pos = g.getAttribute('position'), si = g.getAttribute('skinIndex') as THREE.BufferAttribute, sw = g.getAttribute('skinWeight') as THREE.BufferAttribute;
  const bones = mesh.skeleton.bones, idx = (n: string) => bones.findIndex((b) => b.name === n || b.name === THREE.PropertyBinding.sanitizeNodeName(n));
  const D = new THREE.Matrix4().multiplyMatrices(bones[0].matrixWorld, mesh.skeleton.boneInverses[0]);
  const M = new THREE.Matrix4().multiplyMatrices(toModel, mesh.bindMatrixInverse).multiply(D).multiply(mesh.bindMatrix);
  const hinges: { a: number; b: number; at: V3; n: V3; h: number }[] = [];
  for (const s of ['L', 'R']) {
    for (const [ba, bb, j0, j1, j2, h] of [[`thigh.${s}`, `shin.${s}`, `hip.${s}`, `knee.${s}`, `ankle.${s}`, band.knee], [`upperarm.${s}`, `forearm.${s}`, `shoulder.${s}`, `elbow.${s}`, `wrist.${s}`, band.elbow]] as [string, string, string, string, string, number][]) {
      const a = idx(ba), b = idx(bb);
      if (a < 0 || b < 0 || !J[j0] || !J[j1] || !J[j2]) continue;
      const n = new THREE.Vector3().subVectors(J[j1], J[j0]).normalize().add(new THREE.Vector3().subVectors(J[j2], J[j1]).normalize()).normalize();
      hinges.push({ a, b, at: J[j1].clone(), n, h });
    }
  }
  const v = new THREE.Vector3();
  let changed = 0;
  for (let i = 0; i < pos.count; i++) {
    // the vertex's real influences
    const ids: number[] = [], ws: number[] = [];
    for (let k = 0; k < 4; k++) { const w = sw.getComponent(i, k); if (w > 0.01) { ids.push(si.getComponent(i, k)); ws.push(w); } }
    for (const hg of hinges) {
      if (!ids.every((x) => x === hg.a || x === hg.b)) continue;
      v.fromBufferAttribute(pos, i).applyMatrix4(M);
      const d = v.sub(hg.at).dot(hg.n);
      if (Math.abs(d) > hg.h * 3) break; // far from the joint: already all one bone, or a blend a long way off (leave it)
      const wb = THREE.MathUtils.smoothstep(d, -hg.h, hg.h);
      si.setXYZW(i, hg.a, hg.b, 0, 0);
      sw.setXYZW(i, 1 - wb, wb, 0, 0);
      changed++;
      break;
    }
  }
  si.needsUpdate = true; sw.needsUpdate = true;
  return changed;
}

/** Turn every triangle to face the way its own vertex normals say it faces (a modelling slip leaves a few wound
 *  backwards; with back faces culled each would be a hole). Returns how many it turned. */
export function windOutward(g: THREE.BufferGeometry): number {
  const index = g.getIndex(), pos = g.getAttribute('position'), nor = g.getAttribute('normal');
  if (!index || !nor) return 0;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), t = new THREE.Vector3();
  let flipped = 0;
  for (let i = 0; i < index.count; i += 3) {
    const i0 = index.getX(i), i1 = index.getX(i + 1), i2 = index.getX(i + 2);
    a.fromBufferAttribute(pos, i0); b.fromBufferAttribute(pos, i1); c.fromBufferAttribute(pos, i2);
    t.crossVectors(b.sub(a), c.sub(a));
    n.fromBufferAttribute(nor, i0).add(a.fromBufferAttribute(nor, i1)).add(b.fromBufferAttribute(nor, i2));
    if (t.dot(n) < 0) { index.setX(i + 1, i2); index.setX(i + 2, i1); flipped++; }
  }
  index.needsUpdate = true;
  return flipped;
}
