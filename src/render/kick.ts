// Kicks, thrown the way a body throws them: the weight goes onto the standing leg, the knee comes up into the chamber,
// the shin snaps out from the knee, comes back through the chamber and sets down. The standing foot pivots on its
// ball, the hips turn over, the torso leans away to balance the leg, and the arms counter it.
//
// The kicking leg is posed in angles rather than by dragging the foot along a path: a thigh frame (thigh direction and
// kneecap), a knee flex and a foot point. Keys are blended in those terms, so the foot travels in the arcs a real
// knee and hip make. The ankle comes out relative to the kicking hip, in the model's space (+Z forward, +X the lead
// side, +Y up). The hitbox still decides where the strike lands: the extended key is solved to put the ball of the
// foot on the move's tip.
import * as THREE from 'three';
import type { MoveDef } from '../fighters/types';
import { LV } from '../sim/types';

/** Vela's leg, from vela_rig.json: hip to knee, knee to ankle, ankle to the ball of the foot */
export const LEG = { thigh: 0.42, shin: 0.417, ball: 0.13 };
const HIP_W = 0.092, HIP_DY = -0.03; // hip joints from the hips joint (rest)
const STANCE_HIP_YAW = -0.55;
const TAU = Math.PI * 2;

export type KickStyle = 'snap' | 'push' | 'round' | 'axe' | 'sweep' | 'spin' | 'air' | 'airAxe';

export function kickStyle(mv: MoveDef): KickStyle {
  if (mv.air || mv.kind === 'air') return mv.level === LV.OVERHEAD ? 'airAxe' : 'air';
  if (mv.kind === 'overhead') return 'axe';
  if (mv.spin && mv.to[1] < 0.4) return 'sweep';
  if (mv.spin) return 'spin';
  if (mv.kind === 'hook') return 'round';
  if (mv.weight === 'heavy') return 'push';
  return 'snap';
}

export interface KickOut {
  style: KickStyle;
  ankle: THREE.Vector3; // the kicking ankle, from its hip joint
  pole: THREE.Vector3; // the kneecap's direction (IK pole and the thigh's twist)
  foot: THREE.Vector3; // ankle to the ball of the foot
  hipYaw: number; // added to the hips' yaw
  twist: number; // the shoulders against the hips (added to spine and chest yaw)
  leanF: number; leanS: number; // torso lean toward +Z (forward) and +X (the lead side), radians, model space
  spin: number; // whole-body turn (spinning kicks)
  shift: THREE.Vector3; // the hips joint's offset (model space): y dips and drops
  pivot: number; // the standing foot's added yaw
  heel: number; // 0..1 the standing heel off the floor
  slide: THREE.Vector3; // the standing foot slides with the body (model space)
  handL: THREE.Vector3; handR: THREE.Vector3; // hand targets (model space)
  elbowSame: THREE.Vector3 | null; // the kicking side's elbow pole, when its arm swings
  elbowOther: THREE.Vector3 | null; // the other elbow's pole, when that arm is placed too (a sweep's hands on the floor)
  elbowW: number; // how far those poles take over from the guard's (0..1): eased in and out, never switched
  stretch: number;
  restW: number; // 1 while the kicking foot is still (or again) on the floor: it keeps its planted yaw
  tip: THREE.Vector3; // the ankle in model space (predicted)
  phase: 'startup' | 'active' | 'recovery';
  glow: number; smear: number;
  /** leanF/leanS are in the body's own frame (forward over its own knee as it turns), not the model's */
  local: boolean;
}

// ------------------------------------------------------------------ the leg in angles
interface LegKey { q: THREE.Quaternion; phi: number; beta: number }
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0);
const _m = new THREE.Matrix4(), _t = new THREE.Vector3(), _k = new THREE.Vector3(), _s = new THREE.Vector3(), _n = new THREE.Vector3();

function keyOf(thigh: THREE.Vector3, cap: THREE.Vector3, phi: number, beta: number): LegKey {
  const t = thigh.clone().normalize();
  const k = cap.clone().addScaledVector(t, -cap.dot(t)).normalize();
  const n = new THREE.Vector3().crossVectors(t, k);
  _m.makeBasis(t, k, n);
  return { q: new THREE.Quaternion().setFromRotationMatrix(_m), phi, beta };
}

/** the leg that puts the ankle at A (from the hip), knee bending toward the pole */
function solve(A: THREE.Vector3, pole: THREE.Vector3, beta: number): LegKey {
  const L1 = LEG.thigh, L2 = LEG.shin;
  const d = Math.min(Math.max(A.length(), Math.abs(L1 - L2) + 0.02), (L1 + L2) * 0.999);
  const a = A.clone().normalize();
  const phi = Math.PI - Math.acos(THREE.MathUtils.clamp((L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2), -1, 1));
  const g = Math.acos(THREE.MathUtils.clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1));
  const p = pole.clone().addScaledVector(a, -pole.dot(a));
  if (p.lengthSq() < 1e-6) p.set(0, 1, 0).addScaledVector(a, -a.y);
  p.normalize();
  const t = a.clone().multiplyScalar(Math.cos(g)).addScaledVector(p, Math.sin(g));
  const k = a.clone().multiplyScalar(-Math.sin(g)).addScaledVector(p, Math.cos(g));
  return keyOf(t, k, phi, beta);
}

/** a key from where the knee points and how folded the leg is */
function chamber(thigh: THREE.Vector3, cap: THREE.Vector3, phi: number, beta: number): LegKey { return keyOf(thigh, cap, phi, beta); }

function mix(a: LegKey, b: LegKey, k: number): LegKey {
  return { q: a.q.clone().slerp(b.q, k), phi: a.phi + (b.phi - a.phi) * k, beta: a.beta + (b.beta - a.beta) * k };
}

function legOut(key: LegKey, o: KickOut): void {
  _t.copy(X).applyQuaternion(key.q);
  _k.copy(Y).applyQuaternion(key.q);
  const c = Math.cos(key.phi), s = Math.sin(key.phi);
  _s.copy(_t).multiplyScalar(c).addScaledVector(_k, -s); // the shin folds back from the thigh, away from the kneecap
  o.ankle.copy(_t).multiplyScalar(LEG.thigh).addScaledVector(_s, LEG.shin);
  o.pole.copy(_k);
  _n.copy(_t).multiplyScalar(s).addScaledVector(_k, c); // the front of the shin
  o.foot.copy(_n).multiplyScalar(Math.cos(key.beta)).addScaledVector(_s, Math.sin(key.beta)).normalize();
}

// ------------------------------------------------------------------ timing
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const smooth = (t: number) => t * t * (3 - 2 * t);
const easeIn = (t: number) => t * t;
const easeOut = (t: number) => 1 - (1 - t) * (1 - t);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** a value through the kick's eight beats, smoothed between them */
function track(T: number[], v: number[], t: number): number {
  if (t <= T[0]) return v[0];
  for (let i = 1; i < T.length; i++) {
    if (t <= T[i]) return lerp(v[i - 1], v[i], smooth(clamp01((t - T[i - 1]) / Math.max(1e-3, T[i] - T[i - 1]))));
  }
  return v[v.length - 1];
}
const RISE = [0, 0.15, 0.6, 0.9, 1, 1, 0.5, 0]; // a quantity that peaks with the leg
const scaled = (k: number, shape = RISE) => shape.map((x) => x * k);

function rotY(v: THREE.Vector3, a: number): THREE.Vector3 {
  const c = Math.cos(a), s = Math.sin(a);
  return v.set(v.x * c + v.z * s, v.y, -v.x * s + v.z * c);
}

// ------------------------------------------------------------------ the kick
export interface KickIn {
  mv: MoveDef;
  t: number; // frames since the move began (continuous)
  charging: boolean;
  crouch: boolean;
  rootY: number; // the stance's hips height
  py: number; // airborne height
  guardL: THREE.Vector3; guardR: THREE.Vector3; // the stance's guard (model space)
  restAnkle: THREE.Vector3; // the kicking foot's stance ankle (model space)
  supportAnkle: THREE.Vector3; // the standing foot (model space)
}

export function newKickOut(): KickOut {
  const v = () => new THREE.Vector3();
  return {
    style: 'snap', ankle: v(), pole: v(), foot: v(), hipYaw: 0, twist: 0, leanF: 0, leanS: 0, spin: 0, shift: v(), pivot: 0, heel: 0,
    slide: v(), handL: v(), handR: v(), elbowSame: null, elbowOther: null, elbowW: 0, stretch: 1, restW: 1, tip: v(), phase: 'startup', glow: 0, smear: 0, local: false,
  };
}

export function kick(k: KickIn, o: KickOut): KickOut {
  const { mv, t } = k;
  const style = kickStyle(mv);
  o.style = style;
  o.local = false;
  if (style === 'sweep') return sweep(k, o);
  const lead = mv.limb === 'footL';
  const side = lead ? 1 : -1; // +X is the lead side
  const heavy = mv.weight === 'heavy';
  const S = mv.startup, A = mv.active, R = mv.recovery;
  const tS = S - 1;
  // the eight beats: rest, weight on the standing leg, chamber, first active frame, full extension, hold, re-chamber, down
  const chamberAt = style === 'axe' ? 0.62 : heavy ? 0.6 : 0.62;
  const loadAt = style === 'spin' ? 0.12 : 0.22;
  const T = [0, tS * loadAt, tS * chamberAt, tS, tS + Math.max(1, A * 0.7), tS + A + R * (heavy ? 0.2 : 0.14), tS + A + R * 0.55, tS + A + R];
  const air = style === 'air' || style === 'airAxe';

  // where the hips will be at full extension (the body travels to give the leg its reach)
  const tipU = mv.to[0], tipY = mv.to[1] + k.py, tipW = side * (style === 'round' ? 0.02 : 0.04);
  const target = new THREE.Vector3(tipW, tipY, tipU);
  const hipYawExt = { snap: lead ? -0.12 : 0.55, push: lead ? -0.1 : 0.7, round: lead ? -0.6 : 1.45, axe: lead ? 0 : 0.5, sweep: 0, spin: 0, air: 0.2, airAxe: 0.2 }[style];
  const dropExt = { snap: -0.03, push: -0.02, round: -0.02, axe: 0.02, sweep: -0.34, spin: -0.02, air: 0, airAxe: 0 }[style] + (k.crouch ? -0.02 : 0);
  // the spin: contact a little before the turn completes, the rest of the turn after
  const turns = mv.spin ?? 0;
  let spin = 0, spinAtExt = 0;
  if (turns) {
    const total = Math.ceil(turns); // a half turn finishes the circle in the recovery
    const atContact = 0.8;
    const sp = (tt: number) => {
      const a = tt <= T[3] ? atContact * smooth(clamp01((tt - T[1] * 0.5) / (T[3] - T[1] * 0.5))) : lerp(atContact, 1, easeOut(clamp01((tt - T[3]) / (T[6] - T[3]))));
      return -total * TAU * a;
    };
    spin = sp(t); spinAtExt = sp(T[4]);
  }
  const hipAt = (yaw: number, sp: number, sh: THREE.Vector3) =>
    rotY(new THREE.Vector3(side * HIP_W, HIP_DY, 0), STANCE_HIP_YAW + yaw + sp).add(new THREE.Vector3(sh.x, k.rootY + sh.y + k.py, sh.z));
  // how far forward the hips must travel for the ball of the foot to reach the tip
  const reach = (LEG.thigh + LEG.shin) * 0.97 + LEG.ball;
  const hip0 = hipAt(hipYawExt, spinAtExt, new THREE.Vector3(0, dropExt, 0));
  const dy = target.y - hip0.y, dh = Math.hypot(target.x - hip0.x, target.z - hip0.z);
  const room = Math.sqrt(Math.max(0.05, reach * reach - dy * dy));
  const travel = Math.min(air ? 0.25 : style === 'push' ? 0.36 : 0.3, Math.max(0, dh - room + 0.02));
  const shiftExt = new THREE.Vector3(0, dropExt, travel);
  const hipE = hipAt(hipYawExt, spinAtExt, shiftExt);
  const toTip = target.clone().sub(hipE);
  const dirE = toTip.clone().normalize();
  const flat = new THREE.Vector3(dirE.x, 0, dirE.z).normalize(); // toward the tip, level
  const outward = new THREE.Vector3(side, 0, 0); // the kicking side
  const up = new THREE.Vector3(0, 1, 0);

  // ---------------------------------------------------------------- the leg's keys
  const rest = solve(k.restAnkle.clone().sub(hipAt(0, 0, new THREE.Vector3())), new THREE.Vector3(side * 0.15, 0, 1), 0.43);
  const pointed = style === 'push' || style === 'axe' || style === 'airAxe' ? 0.12 : 1.35; // flexed: ball or heel leads
  const ballBack = style === 'push' || style === 'axe' || style === 'airAxe' ? 0.06 : LEG.ball;
  let ext: LegKey, ch: LegKey, rech: LegKey;
  // the extended leg: nearly straight, the ball of the foot on the tip
  const ankleE = toTip.clone().addScaledVector(dirE, -ballBack);
  if (style === 'round') {
    // turned over: the kneecap faces across, the shin whips round from the kicking side
    const capE = new THREE.Vector3().crossVectors(up, dirE).multiplyScalar(-side).addScaledVector(up, 0.25).normalize();
    ext = solve(ankleE, capE, pointed);
    const kneeDir = flat.clone().multiplyScalar(0.75).addScaledVector(outward, 0.45).addScaledVector(up, 0.25 + 0.5 * clamp01((tipY - 0.3) / 0.8)).normalize();
    ch = chamber(kneeDir, capE.clone().addScaledVector(up, 0.3), 2.25, 1.2);
    rech = chamber(kneeDir.clone().addScaledVector(up, -0.15), capE, 2.1, 1.0);
  } else if (style === 'axe' || style === 'airAxe') {
    // the leg swings up nearly straight, a little outside, then the heel comes down
    ext = solve(ankleE, up.clone().addScaledVector(flat, 0.4), pointed);
    const high = flat.clone().multiplyScalar(0.35).addScaledVector(up, 1).addScaledVector(outward, 0.25).normalize();
    ch = chamber(high, flat.clone().multiplyScalar(-1).addScaledVector(up, 0.2), 0.3, 0.7);
    rech = chamber(flat.clone().addScaledVector(up, -0.6), flat.clone().addScaledVector(up, 0.6), 1.6, 0.9);
  } else if (style === 'spin') {
    // spinning: the leg rides the turn, straight out at the body for the heel (sweeps have their own solver, below)
    const cap = up.clone().addScaledVector(flat, 0.2);
    ext = solve(ankleE, cap, 0.25);
    ch = chamber(flat.clone().addScaledVector(up, 0.3).addScaledVector(outward, 0.3), up, 2.0, 1.0);
    rech = chamber(flat.clone().addScaledVector(up, -0.4), flat, 1.7, 0.9);
  } else {
    // snap and push: the knee rises toward the tip, the shin hangs folded under it
    const cap = up.clone().addScaledVector(flat, 0.35).addScaledVector(outward, 0.12);
    ext = solve(ankleE, cap, pointed);
    const lift = style === 'push' ? 0.95 : 0.35 + 0.55 * clamp01((tipY - 0.1) / 0.9) + (air ? 0.2 : 0);
    const kneeDir = flat.clone().multiplyScalar(Math.cos(lift)).addScaledVector(up, Math.sin(lift) - 0.15).addScaledVector(outward, 0.1).normalize();
    ch = chamber(kneeDir, up.clone().addScaledVector(flat, 0.2), style === 'push' ? 2.35 : 2.05, style === 'push' ? 0.5 : 1.0);
    rech = chamber(kneeDir.clone().addScaledVector(up, -0.2), up, style === 'push' ? 2.0 : 1.85, 0.9);
  }
  // the spinning legs: before contact the leg is behind the turn
  const spinLag = turns ? spin - spinAtExt : 0;

  // ---------------------------------------------------------------- phase and the leg through the beats
  let key: LegKey;
  let glow: number, smear = 0;
  if (t < T[3]) {
    o.phase = 'startup';
    const s = clamp01(t / Math.max(1, tS));
    glow = 0.35 + 0.65 * smooth(s);
    if (t < T[1]) key = mix(rest, rest, 0);
    else if (t < T[2]) key = mix(rest, ch, smooth(clamp01((t - T[1]) / (T[2] - T[1]))));
    else {
      // the snap starts: the knee leads, the shin follows, fast
      const u = clamp01((t - T[2]) / (T[3] - T[2]));
      key = mix(ch, ext, 0.55 * easeIn(u));
      smear = u;
    }
    // a heavy's chamber trembles while it gathers (harder when charged)
    if (heavy && t > T[2] * 0.8) key.phi += Math.sin(t * 2.3) * (k.charging ? 0.05 : 0.015);
  } else if (t < T[5]) {
    o.phase = t < tS + A ? 'active' : 'recovery';
    const u = clamp01((t - T[3]) / (T[4] - T[3]));
    key = mix(ch, ext, lerp(0.55, 1, easeOut(u)));
    glow = o.phase === 'active' ? 1 : Math.max(0, 1 - (t - tS - A) / Math.max(1, R) * 2.5);
    smear = o.phase === 'active' ? 1 : 1 - clamp01((t - tS - A) / Math.max(1, T[5] - tS - A));
  } else {
    o.phase = 'recovery';
    glow = Math.max(0, 1 - (t - tS - A) / Math.max(1, R) * 2.5);
    if (t < T[6]) key = mix(ext, rech, smooth(clamp01((t - T[5]) / (T[6] - T[5]))));
    else key = mix(rech, rest, smooth(clamp01((t - T[6]) / (T[7] - T[6]))));
  }
  legOut(key, o);
  // the spinning legs ride the turn once they leave the floor
  const restW = t < T[2] ? 1 - smooth(clamp01((t - T[1]) / (T[2] - T[1]))) : t > T[6] ? smooth(clamp01((t - T[6]) / (T[7] - T[6]))) : 0;
  if (spinLag) { const a = spinLag * (1 - restW); rotY(o.ankle, a); rotY(o.pole, a); rotY(o.foot, a); }
  o.glow = glow; o.smear = smear;

  // ---------------------------------------------------------------- the body around the leg
  const rise = (peak: number) => track(T, scaled(peak), t);
  const yawShape = style === 'round' ? [0, 0.12, 0.7, 0.95, 1, 1, 0.55, 0] : RISE;
  o.hipYaw = track(T, scaled(hipYawExt, yawShape), t);
  // the shoulders lag the hips on the way in and stay square to the opponent so the guard holds
  o.twist = -o.hipYaw * (style === 'round' ? 0.45 : 0.3);
  o.spin = spin;
  // lean away from the leg: back from a front kick, back and over the standing leg from a round kick
  const high = clamp01((tipY - k.py - 0.3) / 0.9);
  const leanBack = { snap: 0.1 + 0.22 * high, push: 0.32, round: 0.12 + 0.2 * high, axe: 0.3, sweep: -0.35, spin: 0.15, air: 0.2, airAxe: 0.1 }[style];
  const leanSide = { snap: 0.04, push: 0.02, round: 0.22 + 0.15 * high, axe: 0.05, sweep: 0.1, spin: 0.12, air: 0.04, airAxe: 0.04 }[style];
  o.leanF = -rise(leanBack);
  o.leanS = -side * rise(leanSide); // toward the standing leg
  if (style === 'axe') o.leanF = track(T, [0, 0.04, -0.34, -0.3, 0.22, 0.24, 0.08, 0], t); // back as the leg rises, over it as the heel drops
  // the weight: a small dip, onto the standing leg, then the hips travel with the kick
  o.shift.set(
    -side * track(T, [0, 0.07, 0.07, 0.05, 0.04, 0.04, 0.05, 0], t),
    track(T, [0, -0.035, dropExt * 0.5 + 0.01, dropExt, dropExt, dropExt, dropExt * 0.5, 0], t),
    track(T, [0, 0.01, travel * 0.25, travel * 0.8, travel, travel, travel * 0.45, 0], t),
  );
  // the standing foot turns on its ball as the hips go over, the heel lifts for anything above the waist
  const pivotPeak = { snap: lead ? -0.25 : 0.55, push: lead ? -0.2 : 0.45, round: lead ? -1.2 : 1.45, axe: 0.3, sweep: 0, spin: 0, air: 0, airAxe: 0 }[style];
  o.pivot = track(T, scaled(pivotPeak, style === 'round' ? [0, 0.25, 0.8, 1, 1, 1, 0.6, 0] : RISE), t);
  o.heel = rise(Math.min(1, 0.25 + high * 0.9 + (style === 'round' ? 0.3 : 0)));
  o.slide.set(0, 0, track(T, [0, 0, travel * 0.15, travel * 0.45, travel * 0.55, travel * 0.55, travel * 0.3, 0], t));
  o.stretch = o.phase === 'active' ? 1.04 : 1;
  o.restW = restW;

  // ---------------------------------------------------------------- the arms: one guards, one balances
  const torso = o.hipYaw + o.twist + spin; // how far the torso has turned from the stance
  const sameG = lead ? k.guardL : k.guardR, otherG = lead ? k.guardR : k.guardL;
  const swing = track(T, style === 'round' ? [0, 0.15, 0.75, 1, 1, 0.9, 0.45, 0] : RISE, t);
  // the kicking side's arm: down and back past the hip for round kicks, a short drop for front kicks, tucked in a spin
  const swingTo = {
    snap: new THREE.Vector3(side * 0.24, 1.12, 0.02), push: new THREE.Vector3(side * 0.28, 1.0, -0.12),
    round: new THREE.Vector3(side * 0.34, 0.92, -0.22), axe: new THREE.Vector3(side * 0.35, 1.3, -0.05),
    sweep: new THREE.Vector3(side * 0.1, 0.85, 0.32), spin: new THREE.Vector3(side * 0.12, 1.3, 0.12),
    air: new THREE.Vector3(side * 0.3, 1.35, -0.1), airAxe: new THREE.Vector3(side * 0.25, 1.5, 0.05),
  }[style];
  const same = lead ? o.handL : o.handR, other = lead ? o.handR : o.handL;
  same.copy(sameG).lerp(swingTo, swing);
  // the guarding hand tightens to the chin as the leg goes up
  const chin = new THREE.Vector3(-side * 0.05, 1.42, 0.2);
  other.copy(otherG).lerp(chin, rise(0.6));
  if (style === 'spin') other.lerp(new THREE.Vector3(-side * 0.08, 1.3, 0.15), rise(1));
  // both ride the torso's turn
  rotY(same, torso * 0.85);
  rotY(other, torso * 0.85);
  same.add(new THREE.Vector3(o.shift.x, o.shift.y, o.shift.z));
  other.add(new THREE.Vector3(o.shift.x, o.shift.y, o.shift.z));
  o.elbowSame = rotY(new THREE.Vector3(side * 0.7, -0.4, -0.6).normalize(), torso * 0.85);
  o.elbowOther = null;
  o.elbowW = smooth(clamp01((swing - 0.05) / 0.35));

  o.tip.copy(hipAt(o.hipYaw, spin, o.shift)).add(o.ankle);
  return o;
}

// ------------------------------------------------------------------ the sweep: down to the floor, and round
// A spinning sweep as the martial arts teach it (wushu's hou sao, karate's ushiro ashi barai): the body drops into a
// deep squat on the standing leg, both hands go down to the floor beside it for balance, and the sweeping leg slides
// out straight, the ankle a hand's width off the floor. The head and shoulders lead the turn; the leg comes round last
// and fastest, so it is at full speed when it reaches their ankles, and slows as it takes them. The turn carries
// through, the leg draws in under the body and the body comes up into its stance. The arms stay out from the body the
// whole way (a hand tucked in against the chest vanishes into it, worst of all on a broad body like Roy's).
const ANK_FLOOR = 0.1; // the sweeping ankle's height off the floor
const SWEEP_HIP = 0.4; // the hips joint at the bottom of the drop

function sweep(k: KickIn, o: KickOut): KickOut {
  const { mv, t } = k;
  const lead = mv.limb === 'footL';
  const side = lead ? 1 : -1;
  const S = mv.startup, A = mv.active, R = mv.recovery, tS = S - 1;
  const D = tS * 0.42; // down: the drop is done, the hands are on the floor
  const T5 = tS + A + R * 0.25; // the leg starts home
  const T6 = tS + A + R * 0.6; // the turn is done
  const T7 = tS + A + R; // back in the stance
  const total = Math.max(1, Math.ceil(mv.spin ?? 1));
  const atContact = 0.62;
  // the turn: it starts as the body drops, speeds up into contact, and slows once the leg has taken them
  const turnAt = (tt: number) => tt <= D * 0.35 ? 0
    : tt <= tS ? atContact * easeIn(clamp01((tt - D * 0.35) / (tS - D * 0.35)))
      : lerp(atContact, 1, easeOut(clamp01((tt - tS) / (T6 - tS))));
  const spin = -total * TAU * turnAt(t);
  const spinC = -total * TAU * atContact;
  const speed = Math.abs(turnAt(t + 0.5) - turnAt(t - 0.5)) * total * TAU; // radians a frame

  // down and back up: the hips to a deep squat, then up again as the leg comes home
  const dropAmt = Math.min(0, SWEEP_HIP - k.rootY);
  const down = t < D ? easeOut(clamp01(t / D)) : t < T5 ? 1 : 1 - smooth(clamp01((t - T5) / (T7 - T5)));
  // how far the hips must travel for the straight leg to reach the tip at contact
  const L = (LEG.thigh + LEG.shin) * 0.97;
  const target = new THREE.Vector3(side * 0.04, mv.to[1], mv.to[0]);
  const hipC = rotY(new THREE.Vector3(side * HIP_W, HIP_DY, 0), STANCE_HIP_YAW + spinC).add(new THREE.Vector3(0, k.rootY + dropAmt, 0));
  const dyC = ANK_FLOOR - hipC.y;
  const rC = Math.sqrt(Math.max(0.04, L * L - dyC * dyC));
  const travel = Math.min(0.34, Math.max(0, Math.hypot(target.x - hipC.x, target.z - hipC.z) - rC - 0.02));
  o.shift.set(0, dropAmt * down, travel * down);
  hipC.z += travel;
  const legYawC = Math.atan2(target.x - hipC.x, target.z - hipC.z);

  // the leg: out along the floor at the turn's angle, slid out from the stance and drawn back in
  const hip = rotY(new THREE.Vector3(side * HIP_W, HIP_DY, 0), STANCE_HIP_YAW + spin).add(new THREE.Vector3(o.shift.x, k.rootY + o.shift.y + k.py, o.shift.z));
  const legYaw = legYawC + (spin - spinC);
  const dy = ANK_FLOOR - hip.y;
  const r = Math.sqrt(Math.max(0.04, L * L - dy * dy));
  const ext = new THREE.Vector3(Math.sin(legYaw) * r, dy, Math.cos(legYaw) * r);
  const home = k.restAnkle.clone().sub(hip);
  const out = t < D ? smooth(clamp01(t / (D * 0.9))) : t < T5 ? 1 : 1 - smooth(clamp01((t - T5) / (T6 - T5)));
  o.ankle.copy(home).lerp(ext, out);
  if (o.ankle.length() < 0.36) o.ankle.setLength(0.36); // never folded flat against the hip
  // the tangent the leg travels along (the turn is negative about +Y)
  const tangent = new THREE.Vector3(-Math.cos(legYaw), 0, Math.sin(legYaw));
  const flat = new THREE.Vector3(Math.sin(legYaw), 0, Math.cos(legYaw));
  // the kneecap up while the leg is bent (it folds like a squat's), turned toward the floor once it is straight
  o.pole.copy(Y).multiplyScalar(1 - out * 0.6).addScaledVector(tangent, 0.35).addScaledVector(flat, 0.1).normalize();
  // the foot: along the floor, toes turned up a little and leading the turn
  o.foot.copy(flat).multiplyScalar(0.55).addScaledVector(tangent, 0.65).addScaledVector(Y, 0.3).normalize();
  o.restW = 1 - out;

  // the body: shoulders and head lead the turn, the torso folds forward over the knee in its own frame
  const lead1 = t < tS ? smooth(clamp01((t - D * 0.3) / (tS - D * 0.3))) : 1 - smooth(clamp01((t - tS) / (T6 - tS)));
  o.hipYaw = 0;
  o.twist = -0.42 * lead1;
  o.spin = spin;
  o.local = true;
  o.leanF = 0.72 * down;
  o.leanS = -side * 0.14 * down; // over the standing leg, away from the sweeping one
  o.pivot = 0;
  o.heel = 0.55 * down; // up on the ball of the standing foot in the squat
  o.slide.set(0, 0, travel * down * 0.55);
  o.stretch = t >= tS && t < tS + A ? 1.04 : 1;

  // the hands: down to the floor beside the standing leg, out from the body, riding the turn; back to the guard after
  const torso = spin + o.twist * 0.7;
  const plant = t < D ? smooth(clamp01((t - D * 0.15) / (D * 0.85))) : t < T5 ? 1 : 1 - smooth(clamp01((t - T5) / ((T7 - T5) * 0.7)));
  const base = new THREE.Vector3(o.shift.x, 0, o.shift.z);
  const floorSame = rotY(new THREE.Vector3(side * 0.3, 0.07, 0.36), torso).add(base); // the sweeping side's hand
  const floorOther = rotY(new THREE.Vector3(-side * 0.12, 0.07, 0.46), torso).add(base);
  const sameG = lead ? k.guardL : k.guardR, otherG = lead ? k.guardR : k.guardL;
  const same = lead ? o.handL : o.handR, other = lead ? o.handR : o.handL;
  same.copy(sameG).add(new THREE.Vector3(0, o.shift.y, 0)).lerp(floorSame, plant);
  other.copy(otherG).add(new THREE.Vector3(0, o.shift.y, 0)).lerp(floorOther, plant);
  // (both elbows out and back, away from the body, while the hands are on the floor: a guard's pole points down the
  // arm there, which leaves the elbow free to flip from one side of the arm to the other)
  o.elbowSame = rotY(new THREE.Vector3(side * 0.85, 0.1, -0.5).normalize(), torso);
  o.elbowOther = rotY(new THREE.Vector3(-side * 0.85, 0.1, -0.5).normalize(), torso);
  o.elbowW = smooth(plant);

  // phase, and the light along the leg
  o.phase = t < tS ? 'startup' : t < tS + A ? 'active' : 'recovery';
  o.glow = o.phase === 'startup' ? 0.35 + 0.65 * smooth(clamp01(t / Math.max(1, tS))) : o.phase === 'active' ? 1 : Math.max(0, 1 - (t - tS - A) / Math.max(1, R) * 2.5);
  o.smear = clamp01(speed / 0.35) * (o.phase === 'recovery' ? Math.max(0, 1 - (t - tS - A) / 8) : 1);
  o.tip.copy(hip).add(o.ankle);
  return o;
}
