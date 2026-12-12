// The animator: from the simulation's state to a pose, every rendered frame.
//
// The sim says WHAT happens (state, move, frame); this decides how a body does it. It never changes timing: the
// striking limb's tip sits exactly where the move's hitbox is on its active frames, and the tell (the coil before a
// strike) fills exactly the move's startup. Everything else breathes: torso, head and the free hand ride on springs,
// impacts kick those springs, and the feet stay planted on the roof and step instead of sliding.
//
// Model space: +Z toward the opponent, +X the lead side (her left; into the screen, the model is mirrored for whoever
// faces screen-left), +Y up. lv(u, y, w) writes fighter-local coordinates (forward, up, lead-side) into it.
import * as THREE from 'three';
import { ST, LV, PH, type Fighter, type Match } from '../sim/types';
import { moveOf } from '../fighters';
import { TUNE } from '../sim/match';
import type { MoveDef, MotionStyle } from '../fighters/types';
import { newPose, type Pose, type Euler3 } from './rig';
import { kick, newKickOut, type KickOut } from './kick';
import { clipStrike, CLIPS, newClipEnds, newClipPose, type ClipPose } from './clip';

const TAU = Math.PI * 2;
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const easeOut = (t: number) => 1 - (1 - t) ** 3;
const easeIn = (t: number) => t * t * t;
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const smooth = (t: number) => t * t * (3 - 2 * t);

function lv(u: number, y: number, w: number, out = new THREE.Vector3()): THREE.Vector3 { return out.set(w, y, u); }

/** critically damped smoothing (Game Programming Gems 4, 1.10): stable at any frame time; impulses go into v */
class Sp {
  v = 0;
  constructor(public x = 0) {}
  to(target: number, dt: number, time: number): number {
    const w = 2 / Math.max(1e-4, time), x = w * dt, e = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
    const c = this.x - target, t = (this.v + w * c) * dt;
    this.v = (this.v - w * t) * e;
    this.x = target + (c + t) * e;
    return this.x;
  }
  /** an angle: take the short way round, so a spin that ends a whole turn on doesn't unwind the long way back */
  toAngle(target: number, dt: number, time: number): number {
    this.x -= Math.PI * 2 * Math.round((this.x - target) / (Math.PI * 2));
    return this.to(target, dt, time);
  }
}
class Sp3 {
  x: Sp; y: Sp; z: Sp;
  constructor(v = new THREE.Vector3()) { this.x = new Sp(v.x); this.y = new Sp(v.y); this.z = new Sp(v.z); }
  to(t: THREE.Vector3, dt: number, time: number, out: THREE.Vector3): THREE.Vector3 {
    return out.set(this.x.to(t.x, dt, time), this.y.to(t.y, dt, time), this.z.to(t.z, dt, time));
  }
  set(v: THREE.Vector3): void { this.x.x = v.x; this.y.x = v.y; this.z.x = v.z; this.x.v = this.y.v = this.z.v = 0; }
  get value(): THREE.Vector3 { return new THREE.Vector3(this.x.x, this.y.x, this.z.x); }
  kick(v: THREE.Vector3): void { this.x.v += v.x; this.y.v += v.y; this.z.v += v.z; }
}

/** Inertialization (D. Bollo, "Inertialization: High-Performance Animation Transitions in Gears of War", GDC 2018).
 *  When the pose's source switches (a strike starts, one is cancelled into the next, a string chains the same fist
 *  again) the new pose is not blended with the old: the difference between them is taken once, at the switch, with the
 *  old pose's velocity, and that offset dies away over a fixed time on a quintic that starts at the old velocity and
 *  ends at rest. The new motion plays from its first frame, so it keeps its timing and lands where it should; the eye
 *  sees one continuous movement. */
class Inertia {
  private sg = 1; private x0 = 0; private v0 = 0; private a0 = 0; private A = 0; private B = 0; private C = 0; private T = 0; private t = 1e9;
  /** start a decay from offset x0 at velocity v0 (per second) over T seconds */
  start(x0: number, v0: number, T: number): void {
    if (Math.abs(x0) < 1e-5) { this.t = 1e9; return; }
    // worked with the offset positive (Bollo's form), the sign put back on the way out
    this.sg = Math.sign(x0); x0 *= this.sg; v0 *= this.sg;
    // a velocity heading away from zero would overshoot: drop it; one fast enough to reach zero early shortens the time
    if (v0 > 0) v0 = 0;
    if (v0 < 0) T = Math.min(T, -5 * x0 / v0);
    T = Math.max(T, 1 / 120);
    const a0 = Math.max(0, (-8 * v0 * T - 20 * x0) / (T * T));
    this.A = -(a0 * T * T + 6 * v0 * T + 12 * x0) / (2 * T ** 5);
    this.B = (3 * a0 * T * T + 16 * v0 * T + 30 * x0) / (2 * T ** 4);
    this.C = -(3 * a0 * T * T + 12 * v0 * T + 20 * x0) / (2 * T ** 3);
    this.x0 = x0; this.v0 = v0; this.a0 = a0; this.T = T; this.t = 0;
  }
  /** the offset now, dt later */
  step(dt: number): number {
    this.t += dt;
    if (this.t >= this.T) return 0;
    const t = this.t;
    return this.sg * ((((this.A * t + this.B) * t + this.C) * t + this.a0 / 2) * t * t + this.v0 * t + this.x0);
  }
}
/** the channels a switch carries over: both wrists, the hips' place, the torso's three bends */
const INERT_N = 18;

interface Foot { pos: THREE.Vector3; yaw: number; from: THREE.Vector3; fromYaw: number; to: THREE.Vector3; toYaw: number; t: number; dur: number; plant: number }

/** body parameters a strike drives (coil before, drive through and after) */
interface Strike {
  tip: THREE.Vector3 | null; // model-space target for the striking limb's end (fist or foot), null when not striking
  limb: 'handL' | 'handR' | 'footL' | 'footR' | null;
  yaw: number; lean: number; roll: number;
  shift: THREE.Vector3; // hips offset (model space)
  spin: number; // extra body yaw (spinning moves)
  other: THREE.Vector3 | null; // the free hand's guard
  stretch: number;
  glow: number; // 0..1 how lit the striking limb is (the tell)
  phase: 'startup' | 'active' | 'recovery' | null;
  level: number;
  smear: number; // 0..1 during the fast part: trails and stretch
  heavy: boolean;
  hook: boolean; // a hook swings with the elbow up
  kind: string | null; // the move's kind (jab, straight, hook, rising, overhead...)
  kick: KickOut | null; // a kick drives the whole body (kick.ts)
  clip: ClipPose | null; // a motion-capture strike drives the whole body (clip.ts)
}

export interface AnimOut {
  pose: Pose;
  strike: Strike;
  rootYaw: number; // extra yaw for the whole model (radians)
  rootOffset: THREE.Vector3; // visual offset of the whole model (model space): throws, hitstop shake
  /** a body's own poses (MotionStyle.poses): wrist targets and elbow poles in ITS model space (after any retarget),
   *  each hand blended in by its weight */
  own: { wL: number; wR: number; L: THREE.Vector3; R: THREE.Vector3; eL: THREE.Vector3; eR: THREE.Vector3 };
}

/** the animator's own way of moving (Vela's); a fighter's art.motion changes what it names */
export const MOTION: MotionStyle = {
  bounceHz: 1.6, bounce: 0.011, breathHz: 0.28, breath: 0.015, rockHz: 0.4, rock: 0,
  stand: 0, crouch: 0, knees: 1, walkRate: 1, walkBob: 0.012, walkSway: 0, stride: 1,
  impact: 1, settle: 1, torque: 1, poses: 'none',
};

// Vela's stance, fighter-local (u forward, y up, w lead-side)
const STANCE = {
  rootY: 0.865,
  hips: [0.06, -0.55, 0] as Euler3, spine: [0.04, -0.05, 0] as Euler3, chest: [0.05, -0.06, 0] as Euler3,
  guardL: [0.28, 1.37, 0.06], guardR: [0.15, 1.41, -0.1],
  footL: [0.2, 0.13], footR: [-0.24, -0.13], // (u, w)
  footYawL: 0.1, footYawR: -0.55,
};
const FOOT_FLAT = 0.43; // the rest skeleton's foot pitch (ankle to ball of the foot)
const ANKLE_Y = 0.085;

export class Animator {
  pose = newPose();
  out: AnimOut;
  private root = new Sp3(lv(0, STANCE.rootY, 0));
  private hips = [new Sp(), new Sp(), new Sp()];
  private chest = [new Sp(), new Sp(), new Sp()];
  private head = [new Sp(), new Sp()];
  private handL = new Sp3(lv(STANCE.guardL[0], STANCE.guardL[1], STANCE.guardL[2]));
  private handR = new Sp3(lv(STANCE.guardR[0], STANCE.guardR[1], STANCE.guardR[2]));
  private freeAnkle = [new Sp3(), new Sp3()];
  feet: Foot[];
  private lastSt = -1;
  private stunMax = 1;
  private airSpin = 0;
  /** swept: the legs were taken (a low knockdown), so the fall is a trip, not a launch; seconds since */
  private tripT = -1;
  /** slammed: a blow from above took them down (an overhead knockdown); seconds since */
  private slamT = -1;
  /** inertialization (Inertia): the pose's channels last frame and the frame before, the offsets, what the pose is
   *  being driven by (a switch of it starts the decays) */
  private inert = Array.from({ length: INERT_N }, () => new Inertia());
  private inPrev = new Float32Array(INERT_N); private inPrev2 = new Float32Array(INERT_N); private inRaw = new Float32Array(INERT_N);
  private inDt = 1 / 60; private inHave = 0;
  private inKey = ''; private inMoveF = 0;
  private lieBlend = new Sp();
  private lastHitDir = 1;
  private shakeT = 0; private shakeAmp = 0.018;
  /** a Perfect Guard: the guard snaps out to meet the blow, then settles (1 → 0 over a quarter second) */
  private deflectT = 0;
  private walkPhase = 0;
  private rootW: THREE.Vector3 | null = null;
  private velW = new THREE.Vector3();
  private koFade = 0;
  private kickOut = newKickOut();
  private kickMove = -1; // the kick in progress (its move), and where its feet were when it began (model space)
  private kickLastF = 0;
  private kickRest = new THREE.Vector3();
  private kickSupport = new THREE.Vector3();
  private clipMove = -1; // the clip strike in progress (its move), where she was when it began, where she settles
  private clipLastF = 0;
  private clipStart = newClipEnds();
  private clipEnd = newClipEnds();
  private clipOut = newClipPose();
  /** where this body's feet stand (u, w): Vela's, or a fighter's own (a shorter leg can't reach as wide a stance) */
  private stance: { footL: number[]; footR: number[] };
  private mo: MotionStyle;
  /** the body's legs against Vela's, when the pose is retargeted onto a body built differently (clip footwork) */
  legK = 1;
  /** SKYBREAK: no floor under them, so the feet always hang from the body (src/sky/body.ts places the whole body) */
  sky = false;
  constructor(stance?: { footL: [number, number]; footR: [number, number] }, motion?: Partial<MotionStyle>) {
    this.stance = { footL: stance?.footL ?? STANCE.footL, footR: stance?.footR ?? STANCE.footR };
    this.mo = { ...MOTION, ...motion };
    const mk = (u: number, w: number, yaw: number): Foot => {
      const p = lv(u, ANKLE_Y, w);
      return { pos: p.clone(), yaw, from: p.clone(), fromYaw: yaw, to: p.clone(), toYaw: yaw, t: 1, dur: 1, plant: 1 };
    };
    this.feet = [mk(this.stance.footL[0], this.stance.footL[1], STANCE.footYawL), mk(this.stance.footR[0], this.stance.footR[1], STANCE.footYawR)];
    this.out = {
      pose: this.pose, strike: this.blankStrike(), rootYaw: 0, rootOffset: new THREE.Vector3(),
      own: { wL: 0, wR: 0, L: new THREE.Vector3(), R: new THREE.Vector3(), eL: new THREE.Vector3(), eR: new THREE.Vector3() },
    };
  }

  private blankStrike(): Strike {
    return { tip: null, limb: null, yaw: 0, lean: 0, roll: 0, shift: new THREE.Vector3(), spin: 0, other: null, stretch: 1, glow: 0, phase: null, level: 0, smear: 0, heavy: false, hook: false, kind: null, kick: null, clip: null };
  }

  /** a hit landed on this fighter: kick the springs (power 0..1, level 0..4); a perfect guard meets it instead */
  impact(power: number, level: number, blocked: boolean, perfect = false, kd = false): void {
    if (perfect) { this.deflectT = 1; this.chest[0].v += 3; this.root.z.v += 0.4; this.shakeT = 0.5; return; }
    if (kd && !blocked && level === LV.LOW) this.tripT = 0;
    if (kd && !blocked && level === LV.OVERHEAD) this.slamT = 0;
    const k = (blocked ? 0.35 : 1) * this.mo.impact;
    this.root.z.v -= (0.6 + power * 1.4) * k;
    if (level === LV.HIGH || level === LV.OVERHEAD) { this.head[0].v -= (6 + power * 10) * k; this.chest[0].v -= (2 + power * 3) * k; }
    else if (level === LV.MID) { this.chest[0].v += (5 + power * 7) * k; this.root.y.v -= 0.4 * k; }
    else { this.root.y.v -= (0.6 + power) * k; this.hips[0].v += 2 * k; }
    this.chest[1].v += (Math.random() - 0.5) * 4 * k;
    // Sakurai's hitstop: the one hit shakes hard, side to side, starting big and dying over the freeze; the harder
    // the blow, the bigger the shake
    this.shakeT = 1; this.shakeAmp = (blocked ? 0.6 : 1) * (0.012 + power * 0.016);
  }

  /** the striker's own share of the hitstop: a small shake of the body behind the blow (Sakurai: the attacker shakes
   *  too, much less than the one hit) */
  struck(power: number): void { if (this.shakeT < 0.5) { this.shakeT = 0.5; this.shakeAmp = 0.004 + power * 0.004; } }

  landed(hard: boolean): void { this.root.y.v -= hard ? 1.6 : 0.8; }

  /**
   * t: continuous frame time within the current sim frame (alpha 0..1); toModel converts world points into this
   * fighter's model space, toWorld back (both include the facing mirror).
   */
  update(dt: number, time: number, m: Match, f: Fighter, o: Fighter, alpha: number, frozen: boolean,
    toModel: (v: THREE.Vector3) => THREE.Vector3, toWorld: (v: THREE.Vector3) => THREE.Vector3): AnimOut {
    const p = this.pose;
    const a = frozen ? 0 : alpha;
    // a teleport (a Flashstep's reappearance, a round's reset): the feet come with the body, instead of stepping
    // metres across the floor after it
    const rw = toWorld(_o.set(0, 0, 0));
    if (this.rootW && Math.hypot(rw.x - this.rootW.x, rw.z - this.rootW.z) > 0.5) {
      const dx = rw.x - this.rootW.x, dz = rw.z - this.rootW.z;
      for (const ft of this.feet) for (const v of [ft.pos, ft.from, ft.to]) { v.x += dx; v.z += dz; }
    }
    else if (this.rootW && dt > 1e-5) {
      // how fast the body travels over the floor (world, m/s), smoothed over a few frames: steps are planned from it
      _v.set((rw.x - this.rootW.x) / dt, 0, (rw.z - this.rootW.z) / dt);
      this.velW.lerp(_v, 1 - Math.exp(-dt / 0.06));
    }
    (this.rootW ??= new THREE.Vector3()).copy(rw);
    if (f.st !== this.lastSt) {
      if (f.st === ST.HITSTUN || f.st === ST.BLOCKSTUN || f.st === ST.GUARDBREAK) this.stunMax = Math.max(1, f.stun);
      if (f.st === ST.AIR) this.airSpin = 0;
      if (f.st !== ST.AIR && f.st !== ST.KNOCKDOWN && f.st !== ST.KO) { this.tripT = -1; this.slamT = -1; }
      this.lastSt = f.st;
    }
    if (f.hitDir) this.lastHitDir = f.hitDir;
    const st = f.st;
    const crouch = f.crouch === 1 || st === ST.CROUCH;
    const guarding = f.guarding > 0;
    const mo = this.mo;
    const bounce = Math.sin(time * TAU * mo.bounceHz + f.id * 1.3);
    const breath = Math.sin(time * TAU * mo.breathHz + f.id);
    const bk = mo.bounce / MOTION.bounce; // the bounce's share of Vela's

    // ---------------------------------------------------------------- base targets
    let rootY = STANCE.rootY + mo.stand + bounce * mo.bounce + breath * 0.004;
    const H: Euler3 = [...STANCE.hips] as Euler3, S: Euler3 = [...STANCE.spine] as Euler3, C: Euler3 = [...STANCE.chest] as Euler3;
    C[0] += breath * mo.breath + bounce * 0.012 * bk;
    const shift = new THREE.Vector3();
    const gL = lv(STANCE.guardL[0], STANCE.guardL[1] + bounce * 0.012 * bk, STANCE.guardL[2]);
    const gR = lv(STANCE.guardR[0], STANCE.guardR[1] + bounce * 0.01 * bk, STANCE.guardR[2]);
    // a heavy body's idle: a slow rock from foot to foot, the hips rolling over each in turn, the shoulders easing back
    if (mo.rock > 0 && (st === ST.IDLE || st === ST.CROUCH || st === ST.BLOCKSTUN)) {
      const r = Math.sin(time * TAU * mo.rockHz + f.id * 2.1) * mo.rock;
      H[2] += r; C[2] -= r * 0.6; shift.x -= r * 0.3;
      gL.y -= Math.max(0, r) * 0.15; gR.y -= Math.max(0, -r) * 0.15;
    }
    // a light body at rest still settles from foot to foot now and then: a slow shift of the hips over one foot and
    // back, much slower than the bounce, the shoulders tilting against it (contrapposto), so standing still never
    // reads as a held frame
    if (mo.rock === 0 && (st === ST.IDLE || st === ST.BLOCKSTUN)) {
      const ws = Math.sin(time * TAU * 0.13 + f.id * 2.7) * 0.6 + Math.sin(time * TAU * 0.07 + f.id) * 0.4;
      shift.x += ws * 0.014; H[2] += ws * 0.03; C[2] -= ws * 0.025;
    }
    let stanceScale = 1;
    let footLift = 0; // 1: feet follow the body (air)
    let lie = 0; // 0 standing .. 1 lying on the back
    let headPitch = -0.05, headYawExtra = 0;
    const eL = new THREE.Vector3(0.55, -1, -0.35).normalize(), eR = new THREE.Vector3(-0.55, -1, -0.35).normalize();
    const kL = new THREE.Vector3(0.25 * mo.knees, 0, 1).normalize(), kR = new THREE.Vector3(-0.15 * mo.knees, 0, 1).normalize();
    let stepSpeed = 1;
    this.out.rootOffset.set(0, 0, 0);
    let rootYaw = 0;

    if (m.phase === PH.INTRO) {
      // standing tall, loose, then dropping into the stance as the round starts
      const k = smooth(clamp01((m.phaseF - m.cfg.introFrames * 0.45) / (m.cfg.introFrames * 0.4)));
      rootY = lerp(0.93 + mo.stand * 0.5, rootY, k);
      H[1] = lerp(-0.2, H[1], k); C[0] = lerp(-0.05, C[0], k);
      gL.lerp(lv(0.08, 1.0, 0.2), 1 - k); gR.lerp(lv(0.05, 1.0, -0.22), 1 - k);
      stanceScale = lerp(0.65, 1, k);
    }
    if (crouch) {
      rootY = 0.56 + mo.crouch + bounce * 0.006 * bk;
      H[0] = 0.32; S[0] = 0.12; C[0] = 0.14; headPitch = -0.35;
      gL.copy(lv(0.3, 1.0, 0.08)); gR.copy(lv(0.18, 1.04, -0.08));
      stanceScale = 1.18;
    }
    if (guarding) {
      if (crouch) { gL.copy(lv(0.26, 1.02, 0.03)); gR.copy(lv(0.18, 1.05, -0.06)); }
      else { gL.copy(lv(0.22, 1.47, 0.05)); gR.copy(lv(0.14, 1.47, -0.06)); C[0] += 0.05; rootY -= 0.015; }
      eL.set(0.2, -1, -0.1).normalize(); eR.set(-0.2, -1, -0.1).normalize();
    }
    // walking: lean into it, a slight bob as the feet pass
    const wv = st === ST.WALK ? f.walk * f.facing : 0;
    if (st === ST.WALK) {
      H[0] += wv * 0.05; C[0] += wv * 0.03;
      this.walkPhase += dt * 9 * mo.walkRate;
      if (mo.walkSway > 0) {
        // a heavy walk keeps time with the feet: up over the standing leg as the other swings past, down as it lands,
        // the body rolling onto whichever foot is down
        const uL = this.feet[0].t < 1 ? Math.sin(this.feet[0].t * Math.PI) : 0, uR = this.feet[1].t < 1 ? Math.sin(this.feet[1].t * Math.PI) : 0;
        rootY -= (1 - Math.max(uL, uR)) * mo.walkBob;
        const onto = uL - uR; // + : the lead foot is up, his weight on the rear (-X) foot
        C[2] += onto * mo.walkSway; H[2] += onto * mo.walkSway * 0.5; shift.x -= onto * mo.walkSway * 0.4;
        C[1] -= onto * mo.walkSway * 0.6; // the shoulders swing against the step
      } else rootY -= Math.abs(Math.sin(this.walkPhase)) * mo.walkBob;
    }

    // ---------------------------------------------------------------- states
    const sk = this.blankStrike();
    switch (st) {
      case ST.PREJUMP: rootY -= 0.12; H[0] += 0.15; C[0] += 0.1; gL.y -= 0.12; gR.y -= 0.12; break;
      case ST.JUMP: case ST.AIR: {
        footLift = 1;
        if (st === ST.AIR && this.tripT >= 0) {
          // swept (docs/RESEARCH_CONTACT.md §2): the feet are taken first, so the body turns over backward about its
          // middle, fast, the legs thrown up past the line of the body; a beat with them hanging at hip height, then
          // the drop, gathering speed (a fall accelerates; it doesn't settle). The chin tucks. The arms fly up and out
          // as the feet go (the startle), then reach out and back, low, to slap the floor as the back lands: a
          // breakfall, the hands and the hips meeting the floor together.
          this.tripT += dt;
          const tt = this.tripT;
          const rot = easeOut(clamp01(tt / 0.15));
          const fall = easeIn(clamp01((tt - 0.06) / 0.16));
          const fling = Math.sin(clamp01(tt / 0.2) * Math.PI);
          H[0] = -1.5 * rot; S[0] = 0.06 * rot; C[0] = 0.1 * rot - 0.12 * fling; headPitch = 0.55 * rot;
          const slap = (u: number, y: number, w: number, u1: number, w1: number) => lv(
            lerp(lerp(u, -0.05, rot), u1, fall), lerp(y + 0.32 * fling, 0.14, fall), lerp(lerp(w, w * 1.6, rot), w1, fall));
          gL.copy(slap(0.08, 1.25, 0.3, -0.4, 0.62));
          gR.copy(slap(0.02, 1.2, -0.3, -0.48, -0.6));
          eL.set(0.6, 0.4, -0.7).normalize(); eR.set(-0.6, 0.4, -0.7).normalize();
          rootY = lerp(STANCE.rootY * 0.94, 0.3, fall) + f.py;
          kL.set(0.3, 1, 0.4).normalize(); kR.set(-0.3, 1, 0.4).normalize(); // knees soft, kneecaps up
          break;
        }
        if (st === ST.AIR && this.slamT >= 0) {
          // hammered down from above: the head and chest are driven down and the knees buckle under the blow, the
          // seat drops to the floor and the body goes over backward onto it, arms loose, then out to slap the floor
          this.slamT += dt;
          const tt = this.slamT;
          const drive = easeOut(clamp01(tt / 0.07)) * (1 - smooth(clamp01((tt - 0.05) / 0.14)));
          const back = smooth(clamp01((tt - 0.06) / 0.2));
          const drop = easeIn(clamp01((tt - 0.01) / 0.16));
          H[0] = 0.25 * drive - 1.25 * back; C[0] = 0.4 * drive + 0.1 * back; S[0] = 0.15 * drive;
          headPitch = 0.6 * drive + 0.4 * back;
          gL.copy(lv(lerp(0.2, -0.35, back), lerp(1.0, 0.18, back), lerp(0.28, 0.58, back)));
          gR.copy(lv(lerp(0.16, -0.42, back), lerp(0.98, 0.16, back), lerp(-0.26, -0.56, back)));
          eL.set(0.7, -0.2, -0.6).normalize(); eR.set(-0.7, -0.2, -0.6).normalize();
          rootY = lerp(STANCE.rootY, 0.3, drop) + f.py * 0.3;
          kL.set(0.4, 0.5, 1).normalize(); kR.set(-0.4, 0.5, 1).normalize(); // the knees give, out over the toes
          break;
        }
        if (st === ST.AIR) {
          // launched: the body arches and turns over as it flies; limbs trail
          this.airSpin = Math.min(this.airSpin + dt * (f.vy > 0 ? 3.2 : 4.5), 1.45);
          H[0] = -this.airSpin; S[0] = -0.15; C[0] = -0.2; headPitch = 0.3;
          gL.copy(lv(-0.15, 1.65, 0.38)); gR.copy(lv(-0.2, 1.6, -0.4));
          eL.set(0.5, 0.3, -1).normalize(); eR.set(-0.5, 0.3, -1).normalize();
        } else {
          // a jump: knees tucked on the way up, legs reaching for the floor on the way down
          const rise = clamp01(f.vy / 0.106);
          H[0] = 0.1 + rise * 0.15; C[0] = 0.1;
          gL.y += 0.06; gR.y += 0.04;
        }
        rootY = STANCE.rootY + f.py + (st === ST.JUMP ? 0.02 : 0);
        break;
      }
      case ST.LAND: rootY -= 0.07 * (1 - f.stF / 5); C[0] += 0.08; break;
      case ST.DASH: {
        // load the back leg for a couple of frames, explode forward low and leaning, then brake into the stance
        const s = clamp01(f.stF / 16);
        const load = 1 - clamp01(s / 0.15);
        const k = Math.sin(s * Math.PI);
        const brake = clamp01((s - 0.72) / 0.28);
        H[0] += 0.32 * k - 0.08 * brake; C[0] += 0.16 * k - 0.04 * brake;
        rootY -= 0.05 * load + 0.09 * k; shift.z += 0.1 * k - 0.02 * load;
        gL.z += 0.05; gL.y -= 0.03 * k; gR.y -= 0.02 * k; // fists tight, chin down
        stepSpeed = 2.6; break;
      }
      case ST.BACKDASH: {
        // a hop back: up off the front foot, leaning away, landing low
        const s = clamp01(f.stF / 20);
        const k = Math.sin(s * Math.PI);
        const land = clamp01((s - 0.7) / 0.3);
        H[0] -= 0.22 * k; C[0] -= 0.12 * k; rootY += 0.03 * Math.sin(clamp01(s / 0.7) * Math.PI) - 0.06 * Math.sin(land * Math.PI);
        shift.z -= 0.07 * k;
        gL.x += 0.06 * k; gR.x -= 0.08 * k; stepSpeed = 2.4; break;
      }
      case ST.SLIP: {
        const k = Math.sin(clamp01(f.stF / 18) * Math.PI);
        const side = f.slipDir; // -1 toward the camera = model -X
        rootY -= 0.15 * k; H[2] -= side * 0.18 * k; C[2] -= side * 0.22 * k; H[0] += 0.12 * k; C[0] += 0.1 * k;
        shift.x += side * 0.08 * k; stepSpeed = 2.4; headYawExtra = -side * 0.2 * k; break;
      }
      case ST.HITSTUN: case ST.BLOCKSTUN: {
        const k = smooth(clamp01(f.stun / Math.max(6, this.stunMax)));
        if (st === ST.BLOCKSTUN) {
          C[0] -= 0.07 * k; shift.z -= 0.04 * k;
          if (!crouch) { gL.copy(lv(0.22, 1.47, 0.05)); gR.copy(lv(0.14, 1.47, -0.06)); }
          if (this.deflectT > 0) {
            // the forearms drive out and apart, turning the blow aside, the chest leaning into it
            const d = smooth(this.deflectT);
            gL.add(lv(0.16 * d, 0.04 * d, 0.14 * d)); gR.add(lv(0.18 * d, 0.06 * d, -0.16 * d));
            C[0] += 0.14 * d; shift.z += 0.05 * d; eL.set(0.9, -0.5, -0.2).normalize(); eR.set(-0.9, -0.5, -0.2).normalize();
          }
        } else {
          const mvh = f.lastHitBy >= 0 ? moveOf(o.char, f.lastHitBy) : null;
          const lvl = mvh ? mvh.level : LV.MID;
          // Which way the blow travelled across the body, in this body's model space (+X its lead side; both bodies'
          // lead sides face the same way, into the screen): a hook or a spinning blow thrown with the attacker's lead
          // limb comes from this body's lead side and drives it toward its rear side (-X), one thrown with the rear
          // limb the other way; a straight blow drives straight back. The reaction goes the way the blow went: the
          // head turns away from a hook to the jaw, a hook to the body folds the trunk round the fist, a low hook
          // buckles the near knee (hit reactions that read by height and by direction).
          const leadLimb = mvh ? mvh.limb === 'handL' || mvh.limb === 'footL' : false;
          const lat = mvh && (mvh.kind === 'hook' || mvh.spin) ? (leadLimb ? -1 : 1) : 0;
          if (lvl === LV.HIGH || lvl === LV.OVERHEAD) {
            headPitch = -0.45 * k - 0.05; C[0] -= 0.22 * k; H[0] -= 0.08 * k; shift.z -= 0.06 * k;
            if (lvl === LV.OVERHEAD) { headPitch = 0.35 * k; C[0] += 0.3 * k; rootY -= 0.08 * k; } // from above: down, not back
            else if (mvh && mvh.kind === 'rising') { headPitch = -0.7 * k; rootY += 0.03 * k; } // from under the chin: up
            headYawExtra = lat * 0.55 * k; C[2] += lat * 0.16 * k; C[1] += lat * 0.18 * k; shift.x += lat * 0.04 * k;
            gL.copy(lv(0.12, 1.22, 0.3)).lerp(gL, 1 - k); gR.copy(lv(0.02, 1.18, -0.32)).lerp(gR, 1 - k);
          } else if (lvl === LV.MID) {
            C[0] += 0.42 * k; S[0] += 0.18 * k; rootY -= 0.07 * k; headPitch = 0.15 * k;
            C[2] -= lat * 0.22 * k; S[2] -= lat * 0.1 * k; C[1] += lat * 0.12 * k; shift.x += lat * 0.03 * k;
            gL.copy(lv(0.22, 1.02, 0.08)).lerp(gL, 1 - k); gR.copy(lv(0.2, 1.0, -0.06)).lerp(gR, 1 - k);
            // the arm on the side that was hit clamps down over the spot
            if (lat > 0) gR.lerp(lv(0.12, 1.05, -0.2), k * 0.6); else if (lat < 0) gL.lerp(lv(0.14, 1.05, 0.2), k * 0.6);
          } else {
            rootY -= 0.1 * k; H[0] += 0.2 * k; C[0] += 0.12 * k; H[2] += (0.1 + lat * 0.08) * k;
            shift.x += lat * 0.04 * k;
            gL.lerp(lv(0.3, 1.15, 0.25), k); gR.lerp(lv(0.1, 1.2, -0.3), k);
          }
          H[1] += 0.15 * k * this.lastHitDir;
        }
        break;
      }
      case ST.GUARDBREAK: {
        const k = smooth(clamp01(f.stun / Math.max(6, this.stunMax)));
        const wob = Math.sin(time * 11) * 0.08 * k;
        C[0] -= 0.32 * k; H[0] -= 0.1 * k; rootY -= 0.05 * k; headPitch = -0.35 * k; C[2] += wob;
        gL.lerp(lv(0.05, 1.78, 0.42), k); gR.lerp(lv(-0.05, 1.72, -0.45), k);
        eL.set(1, 0, -0.4).normalize(); eR.set(-1, 0, -0.4).normalize();
        break;
      }
      case ST.CRUMPLE: {
        // a heavy read: the guard falls away, they stagger and sway, then fold forward onto their knees (from
        // TUNE.crumpleKneel, when the sim's hurtbox drops: a high passes over the head from then on)
        const s = smooth(clamp01(f.stF / 16));
        const kneel = smooth(clamp01((f.stF - TUNE.crumpleKneel + 8) / 10));
        const sway = Math.sin(time * 5.5 + f.id) * 0.07 * (1 - kneel) * s;
        rootY -= 0.07 * s + 0.4 * kneel;
        C[0] += 0.22 * s + 0.3 * kneel; S[0] += 0.1 * s + 0.12 * kneel; H[0] += 0.08 * s + 0.3 * kneel;
        C[2] += sway; H[2] -= sway * 0.5; shift.z -= 0.05 * s * (1 - kneel);
        headPitch = 0.3 * s + 0.25 * kneel;
        gL.lerp(lv(0.28, 1.0 - 0.32 * kneel, 0.18), s); gR.lerp(lv(0.22, 0.96 - 0.32 * kneel, -0.14), s);
        eL.set(0.7, -1, 0).normalize(); eR.set(-0.7, -1, 0).normalize();
        stanceScale = 1 + 0.2 * kneel;
        break;
      }
      case ST.TECH: {
        const k = Math.sin(clamp01(f.stF / 18) * Math.PI);
        gL.copy(lv(0.3, 1.32, -0.05)); gR.copy(lv(0.3, 1.36, 0.06)); C[0] -= 0.1 * k; shift.z -= 0.05 * k; break;
      }
      case ST.KNOCKDOWN: case ST.KO: lie = 1; break;
      case ST.GETUP: {
        // up in two beats rather than one blend from lying to standing: the back comes off the floor and the body
        // turns up onto a knee, a hand down on the floor beside it (the weight over the front foot); then the legs
        // drive up under it into the stance, the hand leaving the floor last. (Williams: the weight has to be over
        // the feet before the body can rise; it settles at the top instead of arriving at full height at once.)
        const s = clamp01(f.stF / TUNE.getupFrames);
        lie = 1 - smooth(clamp01(s / 0.5));
        const rise = smooth(clamp01((s - 0.35) / 0.65));
        const low = 1 - rise;
        rootY = lerp(0.46, rootY, rise);
        H[0] += 0.42 * low; S[0] += 0.12 * low; C[0] += 0.2 * low; headPitch = -0.1 * low - 0.05;
        stanceScale = 1 + 0.25 * low;
        const hand = smooth(clamp01((0.9 - s) / 0.55));
        gR.lerp(lv(0.34, 0.2, -0.28), hand);
        gL.lerp(lv(0.3, 0.95, 0.16), low);
        eR.lerp(_v.set(-0.7, -0.2, -0.6).normalize(), hand).normalize();
        break;
      }
      case ST.WIN: {
        const k = smooth(clamp01(f.stF / 30));
        rootY = lerp(rootY, 0.92, k); C[0] -= 0.12 * k; headPitch = -0.25 * k; H[1] = lerp(H[1], -0.25, k);
        if (mo.poses === 'none') { // (a body with its own win poses its arms itself: ownPoses)
          gR.lerp(lv(0.08, 1.98 + Math.sin(time * 3) * 0.02, -0.12), k); gL.lerp(lv(0.12, 1.05, 0.18), k);
          eR.set(-1, -0.2, 0).normalize();
        }
        break;
      }
      case ST.THROW: case ST.GRABBED: this.throwPose(m, f, o, st, gL, gR, H, C, shift); break;
    }
    if (f.st === ST.KO || (m.phase !== PH.FIGHT && m.phase !== PH.INTRO && f.hp <= 0)) this.koFade = Math.min(1, this.koFade + dt * 0.6);
    else this.koFade = Math.max(0, this.koFade - dt * 2);

    // ---------------------------------------------------------------- the strike
    if (st === ST.ATTACK && f.move >= 0) {
      const mv = moveOf(f.char, f.move);
      if (mv.clip && CLIPS[mv.clip] && !crouch && f.py < 0.01) this.clipStrike(mv, f, a, sk, gL, gR, kL, kR);
      else if (mv.limb === 'footL' || mv.limb === 'footR') this.kickStrike(mv, f, a, sk, crouch, stanceScale, gL, gR, toModel);
      else this.strike(mv, f, a, sk);
    }
    if (!sk.kick) this.kickMove = -1;
    if (!sk.clip) this.clipMove = -1;
    if (sk.kick) {
      const k = sk.kick;
      // the hips turn over under the shoulders; the lean is wanted in model space, so it goes through the hips' turn
      H[1] += k.hipYaw + k.spin; S[1] += k.twist * 0.45; C[1] += k.twist * 0.55;
      const yaw = STANCE.hips[1] + k.hipYaw + k.spin;
      // a lean in the model's frame goes through the hips' turn; a sweep's is already in the body's own
      const pitch = k.local ? k.leanF : k.leanF * Math.cos(yaw) + k.leanS * Math.sin(yaw);
      const roll = k.local ? -k.leanS : -(k.leanS * Math.cos(yaw) - k.leanF * Math.sin(yaw));
      H[0] += pitch * 0.45; S[0] += pitch * 0.25; C[0] += pitch * 0.3;
      H[2] += roll * 0.45; S[2] += roll * 0.25; C[2] += roll * 0.3;
      shift.x += k.shift.x; shift.z += k.shift.z; rootY += k.shift.y;
      gL.copy(k.handL); gR.copy(k.handR);
      if (k.elbowSame && k.elbowW > 0) (sk.limb === 'footL' ? eL : eR).lerp(k.elbowSame, k.elbowW).normalize();
      if (k.elbowOther && k.elbowW > 0) (sk.limb === 'footL' ? eR : eL).lerp(k.elbowOther, k.elbowW).normalize();
    } else if (sk.tip && !sk.clip) {
      H[1] += sk.yaw * 0.55 + sk.spin; S[1] += sk.yaw * 0.2; C[1] += sk.yaw * 0.25;
      H[0] += sk.lean * 0.5; S[0] += sk.lean * 0.25; C[0] += sk.lean * 0.25;
      H[2] += sk.roll; shift.add(sk.shift);
      rootY += sk.shift.y;
      // the free hand's guard goes down and in with the body (a body shot's bent knees, the lean)
      if (sk.other) (sk.limb === 'handL' ? gR : gL).copy(sk.other).add(sk.shift).add(lv(Math.sin(sk.lean) * 0.45, sk.shift.y, 0)); // (the root takes shift.y twice)
    }

    // ---------------------------------------------------------------- springs (the striking limb rides none)
    const ts = 0.075 * mo.settle; // torso smoothing time
    const rT = lv(0, rootY, 0).add(shift);
    this.root.to(rT, dt, sk.tip ? 0.05 : 0.07 * mo.settle, p.root);
    p.hips[0] = this.hips[0].to(H[0], dt, sk.tip ? 0.05 : ts);
    p.hips[1] = this.hips[1].toAngle(H[1], dt, sk.tip ? 0.04 : ts);
    p.hips[2] = this.hips[2].to(H[2], dt, sk.kick ? 0.05 : ts);
    p.spine[0] = S[0]; p.spine[1] = S[1]; p.spine[2] = S[2];
    p.chest[0] = this.chest[0].to(C[0], dt, sk.tip ? 0.05 : ts);
    p.chest[1] = this.chest[1].to(C[1], dt, sk.tip ? 0.04 : ts);
    p.chest[2] = this.chest[2].to(C[2], dt, sk.kick ? 0.05 : ts);
    if (sk.clip) {
      // a motion-capture strike sets the body outright; the springs pick up from wherever it leaves her
      const c = sk.clip;
      p.root.copy(c.root); this.root.set(c.root);
      for (let i = 0; i < 3; i++) {
        p.hips[i] = c.hips[i]; this.hips[i].x = c.hips[i]; this.hips[i].v = 0;
        p.spine[i] = c.spine[i];
        p.chest[i] = c.chest[i]; this.chest[i].x = c.chest[i]; this.chest[i].v = 0;
      }
    }
    // head: look at the opponent whatever the torso does
    const torsoYaw = p.hips[1] + p.spine[1] + p.chest[1];
    const torsoPitch = p.hips[0] + p.spine[0] + p.chest[0];
    // (as far as a neck turns: past that, through a spin, the head whips round to the other shoulder ahead of the body,
    // the way a spinning kick spots its target)
    const torsoW = torsoYaw - Math.PI * 2 * Math.round(torsoYaw / (Math.PI * 2));
    const hy = this.head[1].to(THREE.MathUtils.clamp(-torsoW * 0.9 + headYawExtra, -1.35, 1.35), dt, 0.06);
    const hp = this.head[0].to(headPitch - torsoPitch * 0.6 * (1 - lie), dt, 0.06);
    p.neck = [hp * 0.4, hy * 0.45, 0]; p.head = [hp * 0.6, hy * 0.55, -p.chest[2] * 0.5];
    // breathing lifts the shoulders a little as well as the chest
    const bc = (st === ST.IDLE || st === ST.CROUCH || st === ST.WIN) ? breath * 0.02 * (mo.breath / MOTION.breath) : 0;
    p.clavL = [0, 0, (guarding ? 0.08 : 0.03) + bc]; p.clavR = [0, 0, (guarding ? -0.08 : -0.03) - bc];
    // hands: the striking one goes exactly where the move says; the other rides its spring
    const ht = 0.045 * (1 + (mo.settle - 1) * 0.5);
    p.reach.armL = 1; p.reach.armR = 1;
    if (sk.clip) {
      p.wristL.copy(sk.clip.wristL); p.wristR.copy(sk.clip.wristR); this.handL.set(p.wristL); this.handR.set(p.wristR);
      eL.copy(sk.clip.elbowL); eR.copy(sk.clip.elbowR);
    } else if (sk.tip && (sk.limb === 'handL' || sk.limb === 'handR')) {
      const wristT = sk.tip.clone();
      if (sk.limb === 'handL') { p.wristL.copy(wristT); this.handL.set(wristT); this.handR.to(gR, dt, ht, p.wristR); }
      else { p.wristR.copy(wristT); this.handR.set(wristT); this.handL.to(gL, dt, ht, p.wristL); }
      // a straight drives the elbow down behind the fist; a hook lifts it level with the fist, out to the side, and keeps
      // it bent near a right angle (the hips throw it, not the arm); an uppercut keeps the elbow down under the fist
      const sd = sk.limb === 'handL' ? 1 : -1, e = sk.limb === 'handL' ? eL : eR;
      if (sk.hook && sk.tip.y < 1.22) e.set(0.8 * sd, -0.55, -0.15).normalize(); // a shovel hook: the elbow half down
      else if (sk.hook) e.set(sd, 0.22, -0.25).normalize();
      else if (sk.kind === 'rising') e.set(0.3 * sd, -1, 0.2).normalize();
      else if (sk.kind === 'overhead') e.set(0.55 * sd, -0.45, -0.7).normalize();
      else e.set(0.35 * sd, -1, -0.15).normalize();
      // how straight the arm may get (see rig.ts): a hook about 110 degrees at the elbow, an uppercut a right angle
      const rch = sk.hook ? 0.82 : sk.kind === 'rising' ? 0.74 : sk.kind === 'overhead' ? 0.9 : 1;
      if (sk.limb === 'handL') p.reach.armL = rch; else p.reach.armR = rch;
    } else {
      this.handL.to(gL, dt, ht, p.wristL);
      this.handR.to(gR, dt, ht, p.wristR);
    }
    p.elbowL.copy(eL); p.elbowR.copy(eR);
    p.handL = sk.limb === 'handL' && sk.phase !== 'startup' ? 0.15 : -0.1;
    p.handR = sk.limb === 'handR' && sk.phase !== 'startup' ? 0.15 : -0.1;
    p.stretch.armL = sk.limb === 'handL' ? sk.stretch : 1;
    p.stretch.armR = sk.limb === 'handR' ? sk.stretch : 1;
    p.stretch.legL = sk.limb === 'footL' ? sk.stretch : 1;
    p.stretch.legR = sk.limb === 'footR' ? sk.stretch : 1;

    // ---------------------------------------------------------------- feet
    if (this.sky) footLift = 1;
    this.feetStep(dt, f, stanceScale, stepSpeed, footLift, lie, sk, p, toModel, toWorld, wv, crouch);
    p.kneeL.copy(kL); p.kneeR.copy(kR);
    if (crouch) { p.kneeL.set(0.6 * mo.knees, 0, 1).normalize(); p.kneeR.set(-0.5 * mo.knees, 0, 1).normalize(); }
    this.ownPoses(m, f, time);
    p.ankleHipL = sk.kick !== null && sk.limb === 'footL';
    p.ankleHipR = sk.kick !== null && sk.limb === 'footR';
    if (sk.kick) (sk.limb === 'footL' ? p.kneeL : p.kneeR).copy(sk.kick.pole);
    if (sk.clip) { p.kneeL.copy(sk.clip.kneeL); p.kneeR.copy(sk.clip.kneeR); }

    // ---------------------------------------------------------------- lying down (knockdown, KO), blended
    const lb = this.lieBlend.to(lie, dt, lie > this.lieBlend.x ? 0.09 : 0.12);
    if (lb > 0.001) this.lying(p, lb, time, f);

    // hitstop: the one being hit shakes, the attacker holds
    if (this.shakeT > 0) {
      this.shakeT = Math.max(0, this.shakeT - dt * (frozen ? 6 : 10));
      this.deflectT = Math.max(0, this.deflectT - dt * 4);
      if (frozen) this.out.rootOffset.set(Math.sin(time * 190) * this.shakeAmp * this.shakeT, 0, Math.sin(time * 150) * this.shakeAmp * 0.66 * this.shakeT);
    }
    this.inertialize(dt, f, p);
    this.out.strike = sk;
    this.out.rootYaw = rootYaw;
    return this.out;
  }

  /** a switch of what drives the pose (Inertia): the last frame's pose against this one's, carried and let die away */
  private inertialize(dt: number, f: Fighter, p: Pose): void {
    const raw = this.inRaw;
    raw[0] = p.wristL.x; raw[1] = p.wristL.y; raw[2] = p.wristL.z; raw[3] = p.wristR.x; raw[4] = p.wristR.y; raw[5] = p.wristR.z;
    raw[6] = p.root.x; raw[7] = p.root.y; raw[8] = p.root.z;
    for (let i = 0; i < 3; i++) { raw[9 + i] = p.hips[i]; raw[12 + i] = p.spine[i]; raw[15 + i] = p.chest[i]; }
    const key = `${f.st}:${f.move}`;
    const restart = f.st === ST.ATTACK && f.moveF < this.inMoveF;
    if (this.inHave >= 2 && (key !== this.inKey || restart)) {
      // gone by the strike's first active frame, so it lands on its hitbox; a little longer for anything else
      const striking = f.st === ST.ATTACK && f.move >= 0;
      // and into a hit or a block almost none: a hit reaction's energy is in its first frames, and a long blend into
      // it dilutes the blow (hit reactions start from the struck pose, with no cross-fade)
      const stun = f.st === ST.HITSTUN || f.st === ST.BLOCKSTUN || f.st === ST.GUARDBREAK || f.st === ST.CRUMPLE;
      const T = striking ? THREE.MathUtils.clamp((moveOf(f.char, f.move).startup - 1) / 60 * 0.85, 0.04, 0.14) : stun ? 0.05 : 0.24;
      for (let i = 0; i < INERT_N; i++) {
        let x0 = this.inPrev[i] - raw[i];
        if (i >= 9) x0 -= TAU * Math.round(x0 / TAU);
        const v0 = (this.inPrev[i] - this.inPrev2[i]) / this.inDt;
        this.inert[i].start(x0, i >= 9 ? v0 - TAU * Math.round(v0 * this.inDt / TAU) / this.inDt : v0, i < 6 ? T : T * 1.25);
      }
    }
    this.inKey = key; this.inMoveF = f.moveF;
    for (let i = 0; i < INERT_N; i++) raw[i] += this.inert[i].step(dt);
    p.wristL.set(raw[0], raw[1], raw[2]); p.wristR.set(raw[3], raw[4], raw[5]); p.root.set(raw[6], raw[7], raw[8]);
    for (let i = 0; i < 3; i++) { p.hips[i] = raw[9 + i]; p.spine[i] = raw[12 + i]; p.chest[i] = raw[15 + i]; }
    if (dt > 1e-5) { this.inPrev2.set(this.inPrev); this.inPrev.set(raw); this.inDt = dt; this.inHave = Math.min(2, this.inHave + 1); }
  }

  get ko(): number { return this.koFade; }

  // ---------------------------------------------------------------- strikes
  private strike(mv: MoveDef, f: Fighter, alpha: number, sk: Strike): void {
    const S = mv.startup, A = mv.active, R = mv.recovery;
    // continuous time in frames since the move began; the charge holds the coil
    const t = f.moveF - 1 + alpha;
    const heavy = mv.weight === 'heavy';
    const isKick = mv.limb === 'footL' || mv.limb === 'footR';
    const lead = mv.limb === 'handL' || mv.limb === 'footL';
    const side = lead ? 1 : -1;
    const hook = mv.kind === 'hook';
    const g = lead ? STANCE.guardL : STANCE.guardR;
    // where the limb rests (u, y, w): a fist at its guard, a foot at its stance
    const rest: [number, number, number] = isKick ? [lead ? this.stance.footL[0] : this.stance.footR[0], ANKLE_Y, lead ? this.stance.footL[1] : this.stance.footR[1]] : [g[0], g[1], g[2]];
    const W = mv.windup, F = mv.from, T = mv.to;
    const reach = heavy ? 0.55 : 0.45;
    const tS = S - 1; // the first active frame starts here
    let u: number, y: number, w: number;
    let coil = 0, drive = 0;
    const hookW = hook ? (isKick ? 0.55 : 0.38) * side : 0;
    // the centre line: punches land on it, kicks a touch inside
    const lineW = isKick ? side * 0.05 : 0;
    if (t < tS) {
      sk.phase = 'startup';
      const s = clamp01(t / Math.max(1, tS));
      if (s < reach) {
        const k = easeOut(s / reach);
        u = lerp(rest[0], W[0], k); y = lerp(rest[1], W[1], k); w = lerp(rest[2], side * 0.06 + hookW * (hook && !mv.spin ? 0.6 : 0.9), k);
        coil = k;
      } else {
        const k = easeIn((s - reach) / (1 - reach));
        u = lerp(W[0], F[0], k); y = lerp(W[1], F[1], k); w = lerp(side * 0.06 + hookW * (hook && !mv.spin ? 0.6 : 0.9), hookW * 0.55 + lineW, k);
        coil = 1 - k; drive = k;
        sk.smear = k;
      }
      // a heavy's coil trembles while it gathers (and harder when charged)
      if (heavy && s > 0.3) { const q = (f.chargeF > 0 ? 0.012 : 0.004); u += Math.sin(t * 2.1) * q; y += Math.cos(t * 2.7) * q; }
      sk.glow = 0.35 + 0.65 * smooth(s);
    } else if (t < tS + A) {
      sk.phase = 'active';
      const k = clamp01((t - tS) / Math.max(1, A - 1));
      u = lerp(F[0], T[0], k); y = lerp(F[1], T[1], k); w = lerp(hookW * 0.55 + lineW, lineW, k);
      drive = 1; sk.smear = 1; sk.glow = 1;
    } else {
      sk.phase = 'recovery';
      const r = clamp01((t - tS - A) / Math.max(1, R));
      const hold = heavy ? 0.22 : 0.16;
      if (r < hold) {
        const k = r / hold;
        u = T[0] + (T[0] - F[0]) * 0.05 * Math.sin(k * Math.PI); y = T[1]; w = lineW;
        drive = 1; sk.smear = 1 - k;
      } else {
        // the way home: an arc, not a line (the fist falls a little under its own weight as it is drawn back, then
        // rises into the guard), and the body leads it (overlapping action: the hips and shoulders turn back first,
        // the fist trails them home)
        const q = (r - hold) / (1 - hold);
        const k = easeInOut(q);
        u = lerp(T[0], rest[0], k); y = lerp(T[1], rest[1], k); w = lerp(lineW, rest[2], k);
        if (!isKick) { y -= Math.sin(k * Math.PI) * (heavy ? 0.07 : 0.05); u -= Math.sin(k * Math.PI) * 0.03; }
        drive = 1 - easeInOut(clamp01(q * 1.3));
      }
      sk.glow = Math.max(0, 1 - r * 2.5);
    }
    // an uppercut's hitbox climbs high to catch jumpers; the fist itself rises close in front of the body to about
    // the chin of a standing opponent, the elbow under it (rig.ts keeps it bent)
    if (mv.kind === 'rising' && !isKick) { y = Math.min(y, heavy ? 1.7 : 1.64); u += 0.08 * drive; }
    // the fist's tip is the hitbox; the wrist sits a hand's length behind it
    const tip = lv(u, y, w);
    sk.limb = mv.limb;
    sk.level = mv.level;
    sk.hook = hook && !mv.spin;
    sk.kind = mv.kind;
    sk.heavy = heavy;
    if (!isKick) {
      const back = lv(-0.08, 0.01, 0);
      tip.add(back);
    } else {
      // the foot: the ankle sits behind the striking point along the leg
      tip.add(lv(-0.1, 0.04, 0));
    }
    sk.tip = tip;
    sk.stretch = sk.phase === 'active' || (sk.phase === 'recovery' && sk.smear > 0) ? (isKick ? 1.12 : 1.16) : sk.phase === 'startup' && drive > 0.5 ? 1.08 : 1;
    // the body: coil away, then drive through. Rear-side strikes turn the hips over; kicks lean back over the support leg
    const amp = (heavy ? 1.5 : 1) * this.mo.torque;
    if (isKick) {
      const high = clamp01((T[1] - 0.3) / 1.0);
      sk.lean = -(0.12 + 0.3 * high) * drive * amp + 0.08 * coil;
      sk.yaw = (lead ? -0.35 : 0.95) * drive + (lead ? 0.1 : -0.25) * coil;
      sk.shift.set(-side * 0.04 * drive, 0.03 * drive - 0.04 * coil, 0.14 * drive * amp);
      sk.roll = -side * 0.12 * drive * high;
      sk.other = lv(0.18, 1.3, lead ? -0.12 : 0.1);
      if (mv.kind === 'overhead') { sk.lean = -0.4 * coil + 0.3 * drive; }
      if (mv.air) { sk.lean = -0.25 * drive; sk.shift.set(0, 0, 0.04 * drive); }
    } else {
      sk.yaw = lead ? (-0.22 * drive + 0.06 * coil) * amp : (0.85 * drive - 0.28 * coil) * amp;
      sk.lean = (0.1 * drive - 0.04 * coil) * amp;
      sk.shift.set(0, -0.035 * drive * amp - 0.02 * coil, (0.09 * drive - 0.03 * coil) * amp);
      // a body shot is thrown from bent knees, the shoulders level with the target
      if (T[1] < 1.2 && mv.kind !== 'rising') { sk.shift.y -= 0.04 * drive * amp; sk.lean += 0.06 * drive; }
      if (mv.kind === 'rising') { sk.shift.y = -0.12 * coil + 0.05 * drive; sk.lean = 0.18 * coil - 0.12 * drive; }
      if (mv.kind === 'overhead') { sk.lean = -0.2 * coil + 0.32 * drive; sk.shift.y = 0.04 * coil - 0.06 * drive; }
      if (mv.kind === 'grab') {
        sk.lean = 0.22 * drive; sk.yaw = 0.2 * drive;
        sk.other = tip.clone().add(lv(0, 0, -0.24));
      } else {
        sk.other = lead ? lv(0.14, 1.43, -0.08) : lv(0.2, 1.44, 0.04); // the free hand covers the chin
        if (mv.both) {
          // a two-handed blow: the free fist joins the striking one early in the wind-up and rides beside it,
          // knuckles together, through the blow; it lets go as the arms come home
          const join = t < tS ? smooth(clamp01(t / (tS * 0.3))) : sk.phase === 'recovery' ? drive : 1;
          sk.other.lerp(tip.clone().add(lv(-0.02, 0.01, -side * 0.13)), join);
        }
      }
      if (hook) sk.yaw *= 1.35;
    }
    if (mv.spin) {
      // spinning strikes turn all the way round by the time they land (and finish the turn after)
      const turns = mv.spin;
      const st = t < tS ? easeInOut(clamp01((t - tS * 0.25) / (tS * 0.75))) : 1;
      let phi = -turns * TAU * st;
      if (t >= tS && turns % 1 !== 0) phi -= (1 - turns % 1) * TAU * easeInOut(clamp01((t - tS - A) / Math.max(1, R * 0.6)));
      sk.spin = phi;
      sk.yaw *= 0.3;
    }
  }

  // ---------------------------------------------------------------- motion-capture strikes (clip.ts)
  private clipStrike(mv: MoveDef, f: Fighter, alpha: number, sk: Strike, gL: THREE.Vector3, gR: THREE.Vector3, kL: THREE.Vector3, kR: THREE.Vector3): void {
    const t = f.moveF - 1 + alpha;
    const p = this.pose, s = this.clipStart, e = this.clipEnd;
    if (this.clipMove !== f.move || t < this.clipLastF - 0.5) {
      // where she is now is where the strike starts from
      s.root.copy(p.root); s.hips = [...p.hips]; s.spine = [...p.spine]; s.chest = [...p.chest];
      s.wristL.copy(p.wristL); s.wristR.copy(p.wristR); s.elbowL.copy(p.elbowL); s.elbowR.copy(p.elbowR);
      s.ankleL.copy(this.freeAnkle[0].value); s.ankleR.copy(this.freeAnkle[1].value);
      s.kneeL.copy(p.kneeL); s.kneeR.copy(p.kneeR); s.footL = [...p.footL]; s.footR = [...p.footR];
      this.clipMove = f.move;
    }
    this.clipLastF = t;
    // and her stance is where it settles
    e.root.copy(lv(0, STANCE.rootY, 0)); e.hips = [...STANCE.hips]; e.spine = [...STANCE.spine]; e.chest = [...STANCE.chest];
    e.wristL.copy(gL); e.wristR.copy(gR);
    e.elbowL.set(0.55, -1, -0.35).normalize(); e.elbowR.set(-0.55, -1, -0.35).normalize();
    e.kneeL.copy(kL); e.kneeR.copy(kR);
    e.ankleL.copy(lv(this.stance.footL[0], ANKLE_Y, this.stance.footL[1])); e.ankleR.copy(lv(this.stance.footR[0], ANKLE_Y, this.stance.footR[1]));
    e.footL = [STANCE.footYawL, FOOT_FLAT]; e.footR = [STANCE.footYawR, FOOT_FLAT];
    const o = clipStrike(mv, t, s, e, this.clipOut, this.legK);
    sk.clip = o; sk.tip = o.tip; sk.limb = mv.limb; sk.level = mv.level; sk.phase = o.phase;
    sk.glow = o.glow; sk.smear = o.smear; sk.stretch = o.stretch; sk.heavy = mv.weight === 'heavy';
  }

  // ---------------------------------------------------------------- kicks (kick.ts)
  private kickStrike(mv: MoveDef, f: Fighter, alpha: number, sk: Strike, crouch: boolean, scale: number,
    gL: THREE.Vector3, gR: THREE.Vector3, toModel: (v: THREE.Vector3) => THREE.Vector3): void {
    const t = f.moveF - 1 + alpha;
    const i = mv.limb === 'footL' ? 0 : 1;
    // a new kick (or one cancelled into another): where the feet are now is where it starts from and comes back to
    if (this.kickMove !== f.move || t < this.kickLastF - 0.5) {
      const grounded = f.py < 0.01 && this.feet[i].plant > 0;
      if (grounded) this.kickRest.copy(toModel(this.feet[i].pos.clone())).setY(ANKLE_Y);
      else this.kickRest.copy(this.freeAnkle[i].value);
      const st = this.stance[i === 0 ? 'footL' : 'footR'];
      if (grounded && this.kickRest.distanceTo(lv(st[0] * scale, ANKLE_Y, st[1] * scale)) > 0.35) this.kickRest.copy(lv(st[0] * scale, ANKLE_Y, st[1] * scale));
      this.kickSupport.copy(toModel(this.feet[1 - i].pos.clone())).setY(ANKLE_Y);
      this.kickMove = f.move;
    }
    this.kickLastF = t;
    const o = kick({
      mv, t, charging: f.chargeF > 0, crouch, rootY: crouch ? 0.56 : STANCE.rootY, py: f.py,
      guardL: gL.clone(), guardR: gR.clone(), restAnkle: this.kickRest, supportAnkle: this.kickSupport,
    }, this.kickOut);
    sk.kick = o; sk.tip = o.tip; sk.limb = mv.limb; sk.level = mv.level; sk.phase = o.phase;
    sk.glow = o.glow; sk.smear = o.smear; sk.stretch = o.stretch; sk.heavy = mv.weight === 'heavy'; sk.spin = o.spin;
  }

  // ---------------------------------------------------------------- throws
  private throwPose(m: Match, f: Fighter, o: Fighter, st: number, gL: THREE.Vector3, gR: THREE.Vector3, H: Euler3, C: Euler3, shift: THREE.Vector3): void {
    const tf = 40;
    const g = clamp01(f.grabF / tf);
    if (st === ST.THROW) {
      if (f.grabF > tf) { const k = clamp01((f.grabF - tf) / 16); gL.lerp(lv(0.6, 1.3, 0.1), 1 - k); gR.lerp(lv(0.6, 1.3, -0.1), 1 - k); return; }
      // the beats of a throw (the sim holds the pair for tf frames, the break window first): grip and pull in; the
      // knees give, then the legs drive up and the arms hoist them off their feet; a hard pivot through the hips and
      // the arms sling them out past the shoulder, which is where the sim's launch takes over
      const grip = smooth(clamp01(g / 0.25));
      const lift = smooth(clamp01((g - 0.25) / 0.45));
      const sling = easeIn(clamp01((g - 0.7) / 0.3));
      const dip = Math.sin(clamp01((g - 0.12) / 0.32) * Math.PI);
      gL.copy(lv(0.36 + 0.06 * grip + 0.08 * lift + 0.3 * sling, 1.3 + 0.36 * lift + 0.12 * sling, 0.13 - 0.1 * sling));
      gR.copy(lv(0.36 + 0.06 * grip + 0.08 * lift + 0.3 * sling, 1.26 + 0.38 * lift + 0.12 * sling, -0.13 - 0.1 * sling));
      H[1] += 0.35 * lift - 1.15 * sling; C[1] += 0.25 * lift - 0.75 * sling;
      C[0] -= 0.22 * lift - 0.5 * sling; H[0] -= 0.12 * lift - 0.2 * sling;
      shift.y -= 0.1 * dip; shift.z += 0.04 + 0.04 * grip + 0.08 * sling;
    } else {
      // held: pulled in, hoisted off the floor, legs kicking and hands clawing at the grip; then slung back over the
      // line, arching (the launch, ST.AIR, picks the arch up from here)
      const grip = smooth(clamp01(g / 0.25));
      const lift = smooth(clamp01((g - 0.25) / 0.45));
      const sling = easeIn(clamp01((g - 0.7) / 0.3));
      this.out.rootOffset.set(Math.sin(m.frame * 0.7) * 0.012 * lift, lift * 0.3 + sling * 0.1, 0.06 * grip + 0.05 * lift - 0.3 * sling);
      C[0] -= 0.18 * lift + 0.3 * sling; H[0] -= 0.5 * sling; H[1] += Math.sin(m.frame * 0.45) * 0.08 * lift;
      gL.copy(lv(0.3, 1.36 + 0.06 * lift, 0.1)); gR.copy(lv(0.28, 1.34 + 0.06 * lift, -0.1));
      gL.y += Math.sin(m.frame * 0.9) * 0.03 * lift; gR.y -= Math.sin(m.frame * 0.9) * 0.03 * lift;
    }
    void o;
  }

  // ---------------------------------------------------------------- feet
  private feetStep(dt: number, f: Fighter, scale: number, speed: number, lift: number, lie: number, sk: Strike, p: Pose,
    toModel: (v: THREE.Vector3) => THREE.Vector3, toWorld: (v: THREE.Vector3) => THREE.Vector3, wv: number, crouch: boolean): void {
    const ideal = [lv(this.stance.footL[0] * scale, ANKLE_Y, this.stance.footL[1] * scale), lv(this.stance.footR[0] * scale, ANKLE_Y, this.stance.footR[1] * scale)];
    const idealYaw = [STANCE.footYawL + (crouch ? 0.25 : 0), STANCE.footYawR - (crouch ? 0.15 : 0)];
    const kickFoot = sk.limb === 'footL' ? 0 : sk.limb === 'footR' ? 1 : -1;
    const planted = lift < 0.5 && lie < 0.5;
    for (let i = 0; i < 2; i++) {
      const ft = this.feet[i];
      const target = i === 0 ? p.ankleL : p.ankleR;
      const fp = i === 0 ? p.footL : p.footR;
      if (sk.clip && planted) {
        // a motion-capture strike places both feet; the steps carry on from where it leaves them
        const c = sk.clip;
        target.copy(i === 0 ? c.ankleL : c.ankleR);
        const cf = i === 0 ? c.footL : c.footR;
        fp[0] = cf[0]; fp[1] = cf[1];
        ft.pos.copy(toWorld(target.clone().setY(ANKLE_Y))); ft.from.copy(ft.pos); ft.to.copy(ft.pos);
        ft.t = 1; ft.plant = 1; ft.yaw = cf[0];
        this.freeAnkle[i].set(target);
        continue;
      }
      if (i === kickFoot && sk.kick) {
        // the kicking leg is posed from its hip (kick.ts); the step state follows it so it lands cleanly
        const k = sk.kick;
        target.copy(k.ankle);
        const yawK = Math.atan2(k.foot.x, k.foot.z), pitchK = Math.asin(Math.max(-1, Math.min(1, -k.foot.y)));
        let dy = yawK - ft.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
        fp[0] = yawK - dy * k.restW; fp[1] = lerp(pitchK, FOOT_FLAT, k.restW);
        ft.pos.copy(toWorld(sk.tip!.clone().setY(ANKLE_Y)));
        ft.t = 1; ft.plant = 0;
        this.freeAnkle[i].set(sk.tip!);
        continue;
      }
      if (sk.kick && i !== kickFoot && planted) {
        // the standing foot: turns on its ball, heel up, and slides with the hips instead of stepping
        const k = sk.kick;
        const mp = this.kickSupport.clone().add(k.slide);
        ft.pos.copy(toWorld(mp.clone())); ft.from.copy(ft.pos); ft.to.copy(ft.pos); ft.t = 1;
        this.freeAnkle[i].set(mp);
        target.copy(mp); target.y += k.heel * 0.06;
        fp[0] = ft.yaw + k.pivot + sk.spin;
        fp[1] = FOOT_FLAT + k.heel * 0.55;
        continue;
      }
      if (i === kickFoot && sk.tip) {
        // the striking foot goes where the move says; the step state follows it so it lands cleanly
        target.copy(sk.tip);
        fp[0] = (i === 0 ? 1 : -1) * 0.2 + sk.spin * 0; fp[1] = 1.2; // pointed toes
        ft.pos.copy(toWorld(target.clone().setY(ANKLE_Y)));
        ft.t = 1; ft.plant = 0;
        this.freeAnkle[i].set(target);
        continue;
      }
      if (!planted) {
        // in the air: the feet hang under the body, knees tucked when jumping
        const tuck = f.st === ST.JUMP ? clamp01(0.3 + f.vy / 0.106 * 0.7) : 0.2;
        const free = lv(ideal[i].z * 0.6 + tuck * 0.12, p.root.y - 0.78 + tuck * 0.3, ideal[i].x * 0.9);
        if (f.st === ST.AIR && this.tripT >= 0) {
          // taken out from under them: the legs swing up forward about the hips, a little ahead of the body's turn
          // and past it (thrown higher than the body's line for a moment), the second leg trailing the first
          const tt = this.tripT - i * 0.025;
          const phi = 1.42 * easeOut(clamp01(tt / 0.12)) + 0.38 * Math.sin(clamp01(tt / 0.22) * Math.PI);
          const len = (STANCE.rootY - ANKLE_Y) * 0.9;
          free.set(ideal[i].x * 0.8, p.root.y - Math.cos(phi) * len, Math.sin(phi) * len + 0.04);
        } else if (f.st === ST.AIR && this.slamT >= 0) {
          // the feet stay down as the knees give, then slide out in front as the seat hits and the body goes back
          const back = smooth(clamp01((this.slamT - 0.08) / 0.2));
          free.set(ideal[i].x * (1 + 0.3 * back), ANKLE_Y + 0.02 + 0.12 * back, ideal[i].z + 0.45 * back + i * 0.06 * back);
        } else if (f.st === ST.AIR) free.set(ideal[i].x, p.root.y - 0.7, 0.35 + i * 0.1);
        this.freeAnkle[i].to(free, dt, 0.05, target);
        fp[0] = idealYaw[i]; fp[1] = 0.9;
        ft.pos.copy(toWorld(target.clone()));
        ft.plant = 0; ft.t = 1;
        continue;
      }
      if (ft.plant < 1) {
        // just landed: plant where the foot is now
        ft.plant = 1; ft.pos.y = ANKLE_Y;
        ft.from.copy(ft.pos); ft.to.copy(ft.pos); ft.t = 1;
      }
      const iw = toWorld(ideal[i].clone());
      const yawW = idealYaw[i];
      const off = Math.hypot(iw.x - ft.pos.x, iw.z - ft.pos.z);
      const other = this.feet[1 - i];
      // A walk's steps are planned from how fast the body is going (the stride scales with the speed, the cadence
      // only a little): a step lasts dur; the foot lifts once the body has left it about a step's travel behind, and
      // is put down ahead of where its place in the stance will be when it lands, by half a step's travel, so the body
      // passes over a planted foot (Williams' contact and passing positions) instead of the feet chasing the body in
      // short skating shuffles. Anything else (a dash, a turn, settling) steps to the stance as it did.
      const walking = f.st === ST.WALK;
      const vel = this.velW.length();
      const walkDur = THREE.MathUtils.clamp(0.19 - 0.025 * vel, 0.13, 0.19) * Math.sqrt(this.mo.stride);
      const threshold = walking ? Math.max(0.1 * this.mo.stride, vel * walkDur) : 0.08 / Math.max(1, speed * 0.7);
      if (ft.t >= 1 && other.t >= 0.6 && (off > threshold || Math.abs(yawW - ft.yaw) > 0.6)) {
        ft.from.copy(ft.pos); ft.fromYaw = ft.yaw;
        if (walking) {
          ft.dur = walkDur;
          ft.to.copy(iw).addScaledVector(this.velW, walkDur * 1.5);
        } else {
          ft.dur = 0.12 / speed;
          ft.to.copy(iw);
        }
        ft.to.y = ANKLE_Y; ft.toYaw = yawW;
        ft.t = 0;
      }
      if (ft.t < 1) {
        ft.t = Math.min(1, ft.t + dt / ft.dur);
        const k = easeInOut(ft.t);
        ft.pos.lerpVectors(ft.from, ft.to, k);
        // the lift: a bump that leaves and meets the floor with no vertical speed (sin squared), so a foot sets down
        // instead of stamping
        ft.pos.y = ANKLE_Y + Math.sin(ft.t * Math.PI) ** 2 * Math.min(0.09, 0.03 + ft.from.distanceTo(ft.to) * 0.35);
        ft.yaw = lerp(ft.fromYaw, ft.toYaw, k);
      }
      const mp = toModel(ft.pos.clone());
      // a kick's support foot pivots with the hips; a spinning move turns it all the way round
      let yaw = ft.yaw;
      if (sk.tip && kickFoot >= 0) yaw += (sk.yaw * 0.5);
      yaw += sk.spin;
      this.freeAnkle[i].set(mp);
      target.copy(mp);
      fp[0] = yaw;
      fp[1] = ft.t < 1 ? FOOT_FLAT + Math.sin(ft.t * Math.PI) * 0.3 : FOOT_FLAT;
      // heel up on the rear foot when driving a punch
      if (sk.tip && kickFoot < 0 && i === 1 && sk.phase !== 'startup') { fp[1] = FOOT_FLAT + 0.45; target.y += 0.04; }
    }
  }

  // ---------------------------------------------------------------- a body's own poses
  /** MotionStyle.poses 'roy': in the intro he pushes his glasses up his nose (his right hand, a little nod), then
   *  drops into his stance; when he wins he stands tall with his arms crossed over his chest, as in his portrait.
   *  Placed in the torso's frame (forward, up, to his left), in his own body's model space */
  private ownPoses(m: Match, f: Fighter, time: number): void {
    const own = this.out.own;
    own.wL = 0; own.wR = 0;
    if (this.mo.poses !== 'roy') return;
    const p = this.pose;
    const yaw = p.hips[1] + p.spine[1] + p.chest[1];
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    // torso frame -> model space: forward (sin, 0, cos), his left (cos, 0, -sin)
    const T = (fw: number, up: number, side: number, out: THREE.Vector3) =>
      out.set(p.root.x + sy * fw + cy * side, up, p.root.z + cy * fw - sy * side);
    const D = (fw: number, up: number, side: number, out: THREE.Vector3) => T(fw, up, side, out).sub(_o.set(p.root.x, 0, p.root.z)).normalize();
    if (m.phase === PH.INTRO) {
      const n = m.cfg.introFrames, t = m.phaseF;
      const w = smooth(clamp01((t - n * 0.1) / (n * 0.12))) * (1 - smooth(clamp01((t - n * 0.36) / (n * 0.14))));
      if (w > 0) {
        own.wR = w;
        T(0.2, 1.47, -0.035, own.R); D(0.25, -1, -0.55, own.eR);
        p.head[0] += 0.14 * w; p.neck[0] += 0.06 * w; // a little nod into it
      }
    } else if (f.st === ST.WIN) {
      const w = smooth(clamp01(f.stF / 24));
      const b = Math.sin(time * TAU * 0.25) * 0.008; // he breathes, arms and all
      own.wL = w; own.wR = w;
      // (his arms are short for his chest: the elbows at his sides, the forearms level across the top of his belly,
      // one over the other, each hand along the other forearm)
      T(0.3, 1.04 + b, -0.015, own.R); D(0.25, -0.55, -1, own.eR);
      T(0.31, 0.97 + b, 0.025, own.L); D(0.25, -0.55, 1, own.eL);
    }
  }

  // ---------------------------------------------------------------- lying
  private lying(p: Pose, k: number, time: number, f: Fighter): void {
    const b = Math.sin(time * 2.2) * 0.01 * (f.st === ST.KO ? 0.2 : 1);
    const L = (x: number, y: number) => lerp(x, y, k);
    p.root.set(L(p.root.x, 0.02), L(p.root.y, 0.16 + b), L(p.root.z, -0.1));
    p.hips[0] = L(p.hips[0], -1.5); p.hips[1] = L(p.hips[1], 0.15); p.hips[2] = L(p.hips[2], 0.05);
    p.spine[0] = L(p.spine[0], 0.05); p.chest[0] = L(p.chest[0], 0.05 + b);
    p.neck[0] = L(p.neck[0], 0.2); p.head[0] = L(p.head[0], 0.25); p.head[1] = L(p.head[1], 0.4);
    p.wristL.lerp(new THREE.Vector3(0.55, 0.05, -0.45), k); p.wristR.lerp(new THREE.Vector3(-0.5, 0.05, -0.55), k);
    p.elbowL.lerp(new THREE.Vector3(1, 0, 0), k).normalize(); p.elbowR.lerp(new THREE.Vector3(-1, 0, 0), k).normalize();
    p.ankleL.lerp(new THREE.Vector3(0.2, 0.08, 0.72), k); p.ankleR.lerp(new THREE.Vector3(-0.14, 0.2, 0.55), k);
    p.kneeL.lerp(new THREE.Vector3(0.3, 1, 0), k).normalize(); p.kneeR.lerp(new THREE.Vector3(-0.3, 1, 0.2), k).normalize();
    p.footL[1] = L(p.footL[1], 0.2); p.footR[1] = L(p.footR[1], 0.6);
  }
}

const _o = new THREE.Vector3(), _v = new THREE.Vector3();
