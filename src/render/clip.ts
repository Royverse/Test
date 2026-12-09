// Strikes from motion capture. A clip is a real fighter's punch or kick (CMU mocap, tools/mocap/build_clips.py),
// already turned into Vela's model space (+Z toward the opponent, +X her lead side, +Y up) and scaled to her legs.
//
// The sim still owns timing and reach, so a clip is fitted to the move, the way games warp motion onto gameplay:
// - time warp: the clip up to its moment of contact plays over the move's startup, contact over the active frames, the
//   rest over the recovery;
// - travel: the clip's own step forward is scaled to the move's `advance`, so planted feet stay where they are planted;
// - offsets: the pose she is in when the move starts blends out over the first half of the startup, and her stance blends
//   back in over the end of the recovery, so a strike starts and ends exactly where she is;
// - contact: the striking hand or foot is bent onto the hitbox, exactly on the active frames, and the body leans in when
//   the hitbox is further away than the arm or leg can reach.
import * as THREE from 'three';
import type { MoveDef } from '../fighters/types';
import type { Euler3 } from './rig';
import DATA from './clips.gen.json';

export interface ClipData {
  limb: string; n: number; contact: number; source: string;
  root: number[]; hips: number[]; spine: number[]; chest: number[];
  wristL: number[]; wristR: number[]; elbowL: number[]; elbowR: number[]; shoulderL: number[]; shoulderR: number[];
  ankleL: number[]; ankleR: number[]; kneeL: number[]; kneeR: number[]; footL: number[]; footR: number[];
}
export const CLIPS = (DATA as unknown as { clips: Record<string, ClipData> }).clips;

/** the pose a clip strike puts her in (model space) */
export interface ClipPose {
  root: THREE.Vector3; hips: Euler3; spine: Euler3; chest: Euler3;
  wristL: THREE.Vector3; wristR: THREE.Vector3; elbowL: THREE.Vector3; elbowR: THREE.Vector3;
  ankleL: THREE.Vector3; ankleR: THREE.Vector3; kneeL: THREE.Vector3; kneeR: THREE.Vector3;
  footL: [number, number]; footR: [number, number];
  tip: THREE.Vector3; // the striking wrist or ankle
  phase: 'startup' | 'active' | 'recovery';
  glow: number; smear: number; stretch: number;
}

/** where she is when the strike starts, and where she settles after it */
export interface ClipEnds {
  root: THREE.Vector3; hips: Euler3; spine: Euler3; chest: Euler3;
  wristL: THREE.Vector3; wristR: THREE.Vector3; elbowL: THREE.Vector3; elbowR: THREE.Vector3;
  ankleL: THREE.Vector3; ankleR: THREE.Vector3; kneeL: THREE.Vector3; kneeR: THREE.Vector3;
  footL: [number, number]; footR: [number, number];
}

export function newClipEnds(): ClipEnds {
  const v = () => new THREE.Vector3();
  return {
    root: v(), hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], wristL: v(), wristR: v(), elbowL: v(), elbowR: v(),
    ankleL: v(), ankleR: v(), kneeL: v(), kneeR: v(), footL: [0, 0], footR: [0, 0],
  };
}
export function newClipPose(): ClipPose {
  return { ...newClipEnds(), tip: new THREE.Vector3(), phase: 'startup', glow: 0, smear: 0, stretch: 1 };
}

const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t);
const smooth = (t: number) => t * t * (3 - 2 * t);
const ARM = 0.528; // Vela's shoulder to wrist (vela_rig.json)
const LEGR = 0.86; // hip to ankle, with the hip's offset from the root
export const ANKLE_FLOOR = 0.085;

function v3(a: number[], f: number, out: THREE.Vector3): THREE.Vector3 {
  const i = Math.floor(f), k = f - i, n = a.length / 3 - 1;
  const i0 = Math.min(Math.max(i, 0), n) * 3, i1 = Math.min(Math.max(i + 1, 0), n) * 3;
  return out.set(a[i0] + (a[i1] - a[i0]) * k, a[i0 + 1] + (a[i1 + 1] - a[i0 + 1]) * k, a[i0 + 2] + (a[i1 + 2] - a[i0 + 2]) * k);
}
function e3(a: number[], f: number, out: Euler3): Euler3 {
  const v = v3(a, f, _t);
  out[0] = v.x; out[1] = v.y; out[2] = v.z;
  return out;
}
function f2(a: number[], f: number, out: [number, number]): [number, number] {
  const i = Math.floor(f), k = f - i, n = a.length / 2 - 1;
  const i0 = Math.min(Math.max(i, 0), n) * 2, i1 = Math.min(Math.max(i + 1, 0), n) * 2;
  out[0] = a[i0] + (a[i1] - a[i0]) * k; out[1] = a[i0 + 1] + (a[i1 + 1] - a[i0 + 1]) * k;
  return out;
}
const _t = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _relL = new THREE.Vector3(), _relR = new THREE.Vector3();

/** the clip frame (60 fps, fractional) for a time in the move (frames since it began) */
export function clipFrame(c: ClipData, mv: MoveDef, t: number): number {
  const tS = mv.startup - 1, A = mv.active, R = mv.recovery, hold = 1.5;
  if (t < tS) return c.contact * clamp01(t / Math.max(1, tS));
  if (t < tS + A) return c.contact + hold * clamp01((t - tS) / Math.max(1, A));
  return c.contact + hold + (c.n - 1 - c.contact - hold) * clamp01((t - tS - A) / Math.max(1, R));
}

/** the move's hitbox for its striking wrist or ankle, at a time within the active frames (model space) */
export function hitboxLimb(mv: MoveDef, t: number, out: THREE.Vector3): THREE.Vector3 {
  const tS = mv.startup - 1, k = clamp01((t - tS) / Math.max(1, mv.active - 1));
  const u = mv.from[0] + (mv.to[0] - mv.from[0]) * k, y = mv.from[1] + (mv.to[1] - mv.from[1]) * k;
  const kickLimb = mv.limb === 'footL' || mv.limb === 'footR';
  // the fist's tip is the hitbox and the wrist a hand's length behind it; the ankle sits behind the ball of the foot
  return kickLimb ? out.set(0, y + 0.04, u - 0.1) : out.set(0, y + 0.01, u - 0.08);
}

/** the root's and the limbs' forward travel through the clip, scaled to the sim's step (see the header) */
function travel(c: ClipData, mv: MoveDef) {
  const z0 = c.root[2], zc = c.root[c.contact * 3 + 2];
  const steps = Math.max(1, mv.startup + mv.active - 1);
  const advAtContact = mv.advance * clamp01(mv.startup / steps);
  const clipTravel = zc - z0;
  const g = Math.abs(clipTravel) < 0.05 ? 1 : Math.min(2, Math.max(0.3, advAtContact / clipTravel));
  return { z0, g, steps };
}

/** `legK`: the body's legs against hers (Roy's are about two thirds as long). A shorter body doesn't stand in her
 *  stride: its planted feet start where they are and step the clip's step, scaled to its legs. */
export function clipStrike(mv: MoveDef, t: number, start: ClipEnds, end: ClipEnds, out: ClipPose, legK = 1): ClipPose {
  const c = CLIPS[mv.clip!];
  const f = clipFrame(c, mv, t);
  const tS = mv.startup - 1, A = mv.active, R = mv.recovery;
  const tr = travel(c, mv);
  const adv = mv.advance * clamp01((t + 1) / tr.steps);
  const wIn = smooth(clamp01(t / Math.max(1, tS * 0.5)));
  const wOut = smooth(clamp01((t - tS - A - R * 0.4) / Math.max(1, R * 0.6)));
  const lead = mv.limb === 'handL' || mv.limb === 'footL';
  const kickLimb = mv.limb === 'footL' || mv.limb === 'footR';

  // ---------------------------------------------------------------- the clip, its travel fitted to the sim's step
  v3(c.root, f, out.root);
  const shiftZ = (tr.z0 + (out.root.z - tr.z0) * tr.g) - out.root.z - adv; // what the root moves by: arms ride along
  out.root.z += shiftZ;
  e3(c.hips, f, out.hips); e3(c.spine, f, out.spine); e3(c.chest, f, out.chest);
  v3(c.wristL, f, out.wristL).z += shiftZ; v3(c.wristR, f, out.wristR).z += shiftZ;
  v3(c.elbowL, f, out.elbowL); v3(c.elbowR, f, out.elbowR);
  v3(c.kneeL, f, out.kneeL); v3(c.kneeR, f, out.kneeR);
  f2(c.footL, f, out.footL); f2(c.footR, f, out.footR);
  for (const s of ['L', 'R'] as const) {
    const a = v3(s === 'L' ? c.ankleL : c.ankleR, f, s === 'L' ? out.ankleL : out.ankleR);
    const striking = kickLimb && (mv.limb === 'footL') === (s === 'L');
    if (striking) a.z += shiftZ; // the kicking foot rides with the body
    else { const z0 = (s === 'L' ? c.ankleL : c.ankleR)[2]; a.z = z0 + (a.z - z0) * tr.g - adv; } // a planted foot stays planted
  }

  // each foot's place under the hips, in the clip (fitted): a shorter body keeps its feet there, scaled to its legs
  _relL.subVectors(out.ankleL, out.root); _relR.subVectors(out.ankleR, out.root);

  // ---------------------------------------------------------------- blend from where she was and back to her stance
  const blend = (v: THREE.Vector3, s0: THREE.Vector3, c0: THREE.Vector3, e1: THREE.Vector3, c1: THREE.Vector3) => {
    v.addScaledVector(_a.subVectors(s0, c0), 1 - wIn).addScaledVector(_b.subVectors(e1, c1), wOut);
  };
  const first = newClipPoseAt(c, mv, 0), last = newClipPoseAt(c, mv, c.n - 1);
  blend(out.root, start.root, first.root, end.root, last.root);
  blend(out.wristL, start.wristL, first.wristL, end.wristL, last.wristL);
  blend(out.wristR, start.wristR, first.wristR, end.wristR, last.wristR);
  for (const k of ['hips', 'spine', 'chest'] as const) {
    for (let i = 0; i < 3; i++) {
      let d0 = start[k][i] - first[k][i];
      let d1 = end[k][i] - last[k][i];
      if (i === 1) { d0 = Math.atan2(Math.sin(d0), Math.cos(d0)); d1 = Math.atan2(Math.sin(d1), Math.cos(d1)); }
      out[k][i] += d0 * (1 - wIn) + d1 * wOut;
    }
  }
  const lerpDir = (v: THREE.Vector3, s0: THREE.Vector3, e1: THREE.Vector3) => {
    v.lerp(s0, 1 - wIn).lerp(e1, wOut).normalize();
  };
  lerpDir(out.elbowL, start.elbowL, end.elbowL); lerpDir(out.elbowR, start.elbowR, end.elbowR);
  lerpDir(out.kneeL, start.kneeL, end.kneeL); lerpDir(out.kneeR, start.kneeR, end.kneeR);
  for (const s of ['L', 'R'] as const) {
    const a = s === 'L' ? out.ankleL : out.ankleR;
    const a0 = s === 'L' ? first.ankleL : first.ankleR, a1 = s === 'L' ? last.ankleL : last.ankleR;
    const s0 = s === 'L' ? start.ankleL : start.ankleR, e1 = s === 'L' ? end.ankleL : end.ankleR;
    // from where the foot was; at the end it comes down (the steps take it from there)
    a.addScaledVector(_a.subVectors(s0, a0), 1 - wIn);
    a.y += (e1.y - a1.y) * wOut;
    if (a.y < ANKLE_FLOOR - 0.005) a.y = ANKLE_FLOOR - 0.005;
    const ft = s === 'L' ? out.footL : out.footR, f0 = s === 'L' ? first.footL : first.footR, f1 = s === 'L' ? last.footL : last.footR;
    const st = s === 'L' ? start.footL : start.footR, en = s === 'L' ? end.footL : end.footR;
    ft[0] += (st[0] - f0[0]) * (1 - wIn) + (en[0] - f1[0]) * wOut;
    ft[1] += (st[1] - f0[1]) * (1 - wIn) + (en[1] - f1[1]) * wOut;
  }
  if (mv.clipDip) {
    // a body blow: down on the legs as it lands
    const d = mv.clipDip * smooth(clamp01(t / Math.max(1, tS))) * (1 - wOut);
    out.root.y -= d; out.wristL.y -= d * 0.7; out.wristR.y -= d * 0.7;
  }

  // ---------------------------------------------------------------- contact: the striking limb onto the hitbox
  const limbV = kickLimb ? (mv.limb === 'footL' ? out.ankleL : out.ankleR) : (mv.limb === 'handL' ? out.wristL : out.wristR);
  let w = 0;
  const target = _t;
  if (t < tS) {
    hitboxLimb(mv, tS, target);
    w = smooth(clamp01((t - tS * 0.35) / Math.max(1, tS * 0.65)));
    out.phase = 'startup';
    out.glow = 0.35 + 0.65 * smooth(clamp01(t / Math.max(1, tS)));
  } else if (t < tS + A) {
    hitboxLimb(mv, t, target);
    w = 1;
    out.phase = 'active';
    out.glow = 1;
  } else {
    hitboxLimb(mv, tS + A - 1, target);
    const r = (t - tS - A) / Math.max(1, R);
    w = 1 - smooth(clamp01(r / 0.5));
    out.phase = 'recovery';
    out.glow = Math.max(0, 1 - r * 2.5);
  }
  if (w > 0) {
    // the body leans in when the hitbox is past the limb's reach from where the clip has her (her shoulder or hip)
    const base = kickLimb ? _b.copy(out.root) : v3(lead ? c.shoulderL : c.shoulderR, f, _b);
    if (!kickLimb) { base.z += shiftZ; base.y += out.root.y - c.root[Math.round(f) * 3 + 1]; }
    const reach = (kickLimb ? LEGR * 1.04 : ARM * 1.1);
    const need = target.distanceTo(base) - reach;
    if (need > 0) {
      const push = need * w;
      out.root.z += push; out.wristL.z += push; out.wristR.z += push;
      if (!kickLimb) { out.hips[0] += push * 0.5; out.chest[0] += push * 0.6; }
    }
    limbV.lerp(target, w);
  }
  if (!kickLimb) {
    // the hands guard the chin: the capture's other hand drops, a fighter's doesn't, and the striking one comes back
    // to the chin as it lets go of the target. Each guard rides the torso's turn, drop and lean from where it sits in
    // her stance
    const yaw = (out.hips[1] + out.spine[1] + out.chest[1]) - (end.hips[1] + end.spine[1] + end.chest[1]);
    const pitch = (out.hips[0] + out.spine[0] + out.chest[0]) - (end.hips[0] + end.spine[0] + end.chest[0]);
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    for (const s of ['L', 'R'] as const) {
      const g = s === 'L' ? end.wristL : end.wristR, hw = s === 'L' ? out.wristL : out.wristR;
      const x = g.x - end.root.x, z = g.z - end.root.z;
      _a.set(x * cy + z * sy, g.y - end.root.y, -x * sy + z * cy).add(out.root);
      _a.z += Math.sin(pitch) * 0.5 * cy; _a.x += Math.sin(pitch) * 0.5 * sy;
      const striking = (mv.limb === 'handL') === (s === 'L');
      hw.lerp(_a, striking ? (t >= tS + A ? (1 - w) * 0.8 : 0) : 0.8);
    }
  }
  if (legK < 0.999) {
    // A shorter body doesn't stand in her stride. Its planted feet stay where the clip has them under the hips, nearer
    // in by the ratio of the legs, and follow the hips wherever they go (the step in, the lean for reach); at the start
    // they come from where its feet were.
    const first0 = newClipPoseAt(c, mv, 0);
    for (const s of ['L', 'R'] as const) {
      if (kickLimb && (mv.limb === 'footL') === (s === 'L')) continue;
      const a = s === 'L' ? out.ankleL : out.ankleR, rel = s === 'L' ? _relL : _relR;
      const s0 = s === 'L' ? start.ankleL : start.ankleR, a0 = s === 'L' ? first0.ankleL : first0.ankleR;
      const y = a.y;
      _a.subVectors(a0, first0.root).multiplyScalar(legK).add(start.root); // where the scaled clip would start the foot
      a.copy(out.root).addScaledVector(rel, legK).addScaledVector(_b.subVectors(s0, _a), 1 - wIn);
      a.y = y;
    }
  }
  // the smear: how fast the striking limb is moving (trails and stretch)
  const fa = clipFrame(c, mv, Math.max(0, t - 1));
  const k = kickLimb ? (mv.limb === 'footL' ? c.ankleL : c.ankleR) : (mv.limb === 'handL' ? c.wristL : c.wristR);
  const speed = v3(k, f, _a).distanceTo(v3(k, fa, _b));
  out.smear = out.phase === 'active' ? 1 : clamp01(speed / 0.06);
  out.stretch = out.phase === 'active' || (out.phase === 'startup' && w > 0.6) ? (kickLimb ? 1.05 : 1.1) : 1;
  out.tip.copy(limbV);
  return out;
}

// the clip's own first and last pose, with its travel fitted (cached per move: per MoveDef, since two fighters can
// both have a 'jab' with different steps)
const cache = new WeakMap<MoveDef, Map<number, ClipEnds>>();
function newClipPoseAt(c: ClipData, mv: MoveDef, frame: number): ClipEnds {
  let byFrame = cache.get(mv);
  if (!byFrame) { byFrame = new Map(); cache.set(mv, byFrame); }
  let e = byFrame.get(frame);
  if (e) return e;
  e = newClipEnds();
  const tr = travel(c, mv);
  const adv = frame === 0 ? 0 : mv.advance;
  v3(c.root, frame, e.root); e.root.z = tr.z0 + (e.root.z - tr.z0) * tr.g - adv;
  const shiftZ = e.root.z - c.root[Math.round(frame) * 3 + 2];
  e3(c.hips, frame, e.hips); e3(c.spine, frame, e.spine); e3(c.chest, frame, e.chest);
  v3(c.wristL, frame, e.wristL).z += shiftZ; v3(c.wristR, frame, e.wristR).z += shiftZ;
  v3(c.elbowL, frame, e.elbowL); v3(c.elbowR, frame, e.elbowR); v3(c.kneeL, frame, e.kneeL); v3(c.kneeR, frame, e.kneeR);
  for (const s of ['L', 'R'] as const) {
    const src = s === 'L' ? c.ankleL : c.ankleR;
    const a = v3(src, frame, s === 'L' ? e.ankleL : e.ankleR);
    const striking = (mv.limb === 'footL' && s === 'L') || (mv.limb === 'footR' && s === 'R');
    if (striking) a.z += shiftZ; else a.z = src[2] + (a.z - src[2]) * tr.g - adv;
  }
  f2(c.footL, frame, e.footL); f2(c.footR, frame, e.footR);
  byFrame.set(frame, e);
  return e;
}
