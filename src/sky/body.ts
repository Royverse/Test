// A fighter's body in the open sky. The ground fight's animator does the posing (strikes, mocap, hits, the bow): each
// frame the sky fighter is translated into a stand-in ground fighter that the animator understands (a rush hit is a
// jab, a smash a heavy straight, a tumble a launch, a vanish a Flashstep), with the feet always hanging. Then the whole
// body is placed and turned in 3D (holder): at the sim's chest, facing the opponent, leaning into its flight, banking
// round a strafe, tumbling head over heels when blasted. Over it all go poses of the sky's own (poseHook): the flying
// fist, the charge, the blasts, Vela's beam and the Burst. DOM-free apart from three.js.
import * as THREE from 'three';
import { FighterView } from '../render/fighter';
import type { Pose } from '../render/rig';
import { ROSTER, moveIndex, totalFrames } from '../fighters';
import { createMatch, defaultConfig, TUNE } from '../sim/match';
import { LV, PH, ST, type Fighter, type Match } from '../sim/types';
import { SKY, SKY_MOVES, skyDef, skyTotal } from './moves';
import { SPH, SST, type SkyFighter, type SkyMatch } from './types';

/** which ground move each sky move plays, per fighter (ids; a rush link follows the fighter's own string) */
export function animIds(char: number): Record<string, string> {
  const def = ROSTER[char];
  const jab = def.moves.find((m) => m.id === 'jab')!;
  const l2 = jab.chain ?? 'straight_high_l';
  const l3 = def.moves.find((m) => m.id === l2)?.chain ?? 'hook_high_l';
  const l4 = def.moves.find((m) => m.id === l3)?.chain ?? 'straight_mid_h';
  return {
    rush1: 'jab', rush2: l2, rush3: l3, rush4: 'straight_mid_l', rush5: l4,
    blastaway: 'straight_high_h', launcher: 'rising_h', spike: 'overhead_h', crusher: 'hook_mid_h', throw: 'grab',
    chase: 'air_kick', blast: 'spark', comet: 'hook_high_h', cage: 'storm', dawnline: 'spark', stormbow: 'strikelight', burstrush: 'straight_high_h',
  };
}

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (x: number) => { const t = clamp01(x); return t * t * (3 - 2 * t); };

export class SkyBody {
  holder = new THREE.Group();
  private pivot = new THREE.Group();
  /** the stand-in the animator poses from */
  pm: Match;
  pf: Fighter;
  private po: Fighter;
  private anim: Record<string, number> = {};
  private animKind: Record<number, number> = {};
  private chestY: number;
  private prev = new THREE.Vector3();
  private cur = new THREE.Vector3();
  pos = new THREE.Vector3();
  /** the holder's turn: yaw to them, pitch (lean / look), roll (bank), and a tumble's spin */
  private pitch = 0; private roll = 0; private spin = 0; private yaw = 0;
  private pose: 'none' | 'charge' | 'blast' | 'beam' | 'burst' = 'none';
  private poseW = 0;
  private flyW = 0;
  private blastHand = 0;
  private shotsSeen = 0;
  /** where it fires from: the lead hand, out in front (world), for the blasts and Vela's beam */
  handWorld = new THREE.Vector3();
  speed = 0;
  constructor(public view: FighterView, public slot: number) {
    const m = createMatch(defaultConfig(1, [view.id === slot ? 0 : 0, 0]));
    this.pm = m; this.pf = m.f[0]; this.po = m.f[1];
    m.phase = PH.FIGHT; m.ax = 1; m.az = 0;
    this.chestY = view.rig.J?.chest?.y ?? 1.2;
    this.holder.add(this.pivot);
    this.pivot.position.y = -this.chestY;
  }

  /** take the view over for the sky (or give it back) */
  attach(scene: THREE.Object3D, char: number): void {
    const v = this.view;
    this.pf.char = char; this.po.char = char;
    const ids = animIds(char);
    this.anim = {};
    for (const [k, id] of Object.entries(ids)) { try { this.anim[k] = moveIndex(ROSTER[char], id); } catch { this.anim[k] = moveIndex(ROSTER[char], 'jab'); } }
    SKY_MOVES.forEach((mv, i) => { this.animKind[i] = this.anim[mv.id] ?? this.anim.rush1; });
    this.pivot.add(v.root);
    scene.add(this.holder);
    v.anim.sky = true;
    v.poseHook = (p, dt) => this.skyPose(p, dt);
    this.chestY = v.rig.J?.chest?.y ?? this.chestY;
    this.pivot.position.y = -this.chestY;
  }
  detach(scene: THREE.Object3D): void {
    const v = this.view;
    v.anim.sky = false;
    v.poseHook = null;
    scene.add(v.root);
    v.root.position.set(0, 0, 0);
    this.holder.removeFromParent();
  }

  beforeStep(f: SkyFighter): void { this.prev.set(f.x, f.y, f.z); }
  afterStep(f: SkyFighter): void { this.cur.set(f.x, f.y, f.z); }
  snap(f: SkyFighter): void { this.prev.set(f.x, f.y, f.z); this.cur.set(f.x, f.y, f.z); this.spin = 0; }

  /** the stand-in ground fighter for this frame */
  private proxy(m: SkyMatch, f: SkyFighter, o: SkyFighter): void {
    const pf = this.pf, def = ROSTER[f.char];
    pf.char = f.char; this.po.char = o.char;
    pf.px = 0; pf.pz = 0; pf.py = 0; pf.facing = 1; pf.walk = 0; pf.crouch = 0;
    pf.hp = (f.hp / skyDef(f.char).hp) * def.hp;
    pf.meter = Math.min(TUNE.meterMax, f.light);
    pf.guarding = f.guarding ? 1 : 0;
    pf.chargeF = 0;
    pf.vy = f.vy * 0.15;
    pf.hitDir = 1;
    pf.lastHitBy = o.move >= 0 ? this.animKindOf(o.char, o.move) : f.lastHitBy >= 0 ? this.animKindOf(o.char, f.lastHitBy) : -1;
    const set = (st: number, stF = f.stF) => { if (pf.st !== st) pf.stF = 0; pf.st = st; pf.stF = stF; };
    pf.move = -1; pf.moveF = 0; pf.moveHit = 0; pf.stun = f.stun;
    switch (f.st) {
      case SST.FLY: set(f.guarding ? ST.IDLE : ST.JUMP); break;
      case SST.DASH: set(ST.DASH, Math.round(f.stF * 16 / SKY.dashF)); break;
      case SST.CHARGE: set(ST.IDLE); pf.chargeF = f.stF; break;
      case SST.ATTACK: {
        const k = SKY_MOVES[f.move];
        if (f.moveF === 0) { set(ST.DASH, 8); break; } // flying in
        set(ST.ATTACK);
        const gi = this.anim[k.id] ?? this.anim.rush1;
        pf.move = gi;
        const gm = def.moves[gi];
        // the sky move's frames onto the ground move's: startup to startup, active to active, recovery to recovery
        let mf = f.moveF;
        if (k.kind === 'beam' && f.char === ROSTER.findIndex((d) => d.id === 'roy')) {
          // STORMBOW's draw runs on the sky's charge; the release when the beam fires
          mf = f.moveF < k.startup ? Math.min(gm.startup - 1, Math.round(f.moveF * (gm.startup - 1) / k.startup)) : gm.startup + Math.min(gm.active + 6, f.moveF - k.startup);
        } else if (k.id === 'comet' && f.moveF >= k.startup && f.moveF < k.startup + k.active) {
          // the dive spins through its hits: the ground move's active frames, again and again
          const per = k.every ?? 7;
          mf = gm.startup - 2 + ((f.moveF - k.startup) % per) * (gm.active + 3) / per;
        } else mf = mapFrames(f.moveF, k.startup, k.active, k.recovery, gm.startup, gm.active, gm.recovery);
        pf.moveF = Math.max(1, Math.round(mf));
        pf.moveHit = f.moveHit;
        break;
      }
      case SST.HITSTUN: case SST.TRAPPED: case SST.THROWN: set(ST.HITSTUN); pf.stun = Math.max(1, f.stun); break;
      case SST.BLOCKSTUN: set(ST.BLOCKSTUN); pf.guarding = 1; break;
      case SST.GUARDBREAK: case SST.RECOIL: set(ST.GUARDBREAK); break;
      case SST.TUMBLE: set(ST.AIR); pf.py = 1; break;
      case SST.RECOVER: set(ST.JUMP); break;
      case SST.VANISH: {
        // the Flashstep's unmaking: gone by the sky's reappearing frame, made again after it
        const v = TUNE.flashVanish;
        const stF = f.stF <= SKY.vanishAt ? Math.round(f.stF * (v - 1) / SKY.vanishAt) : v + Math.round((f.stF - SKY.vanishAt) * 6 / (SKY.vanishF - SKY.vanishAt));
        set(ST.FLASH, stF); pf.flashDir = 1; break;
      }
      case SST.BURST: set(ST.IDLE); pf.chargeF = 40; break;
      case SST.CLASH: {
        set(ST.ATTACK);
        const k = SKY_MOVES[f.move >= 0 ? f.move : 0];
        const gi = this.anim[k.id] ?? this.anim.rush1;
        pf.move = gi; pf.moveF = def.moves[gi].startup + 1;
        break;
      }
      case SST.KO: set(ST.KO); break;
      case SST.WIN: set(ST.WIN); break;
    }
    this.pm.hitstop = m.hitstop;
    this.pm.frame = m.frame;
    // the intro: the ground's, stretched over the sky's (standing tall, then into the guard; Roy pushes his glasses up)
    if (m.phase === SPH.INTRO) { this.pm.phase = PH.INTRO; this.pm.phaseF = Math.round(m.phaseF * this.pm.cfg.introFrames / m.cfg.introFrames); }
    else this.pm.phase = m.phase === SPH.FIGHT ? PH.FIGHT : PH.KO;
  }
  private animKindOf(char: number, move: number): number {
    const k = SKY_MOVES[move];
    if (!k) return -1;
    const ids = animIds(char);
    try { return moveIndex(ROSTER[char], ids[k.id] ?? 'jab'); } catch { return -1; }
  }

  /** a hit landed on this body: the animator's springs (the sky's blow, as the ground's nearest) */
  hit(move: number, power: number, blocked: boolean, perfect: boolean): void {
    const k = SKY_MOVES[move];
    const level = !k ? LV.MID : k.id === 'spike' || k.id === 'throw' ? LV.OVERHEAD : k.id === 'launcher' || k.kind === 'rush' ? LV.HIGH : LV.MID;
    this.view.hit(power, level, blocked, perfect, !!k?.launch);
  }

  update(dt: number, time: number, m: SkyMatch, f: SkyFighter, o: SkyFighter, oBody: SkyBody, alpha: number, cam: THREE.Camera): void {
    const a = m.hitstop > 0 ? 1 : alpha;
    const jump = this.prev.distanceToSquared(this.cur) > 9;
    this.pos.copy(jump ? this.cur : this.prev).lerp(this.cur, jump ? 0 : a);
    this.proxy(m, f, o);
    // ---------------------------------------------------------------- the holder: where, and which way
    const op = oBody.pos;
    const dx = op.x - this.pos.x, dy = op.y - this.pos.y, dz = op.z - this.pos.z;
    const dh = Math.hypot(dx, dz) || 1e-4;
    // facing: the sim's (a vanish can leave them facing away for a moment), as an angle about Y
    let targetYaw = Math.atan2(-f.fz, f.fx);
    if (f.st === SST.VANISH && f.afterimage) targetYaw = Math.atan2(-dz, dx);
    let dyaw = targetYaw - this.yaw;
    dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
    this.yaw += dyaw * Math.min(1, dt * 16);
    const vx = f.vx, vy = f.vy, vz = f.vz;
    this.speed = Math.hypot(vx, vy, vz);
    const fwd = (vx * f.fx + vz * f.fz);
    const side = (vx * -f.fz + vz * f.fx);
    // acceleration (m/frame per second, smoothed): the body leads with it, so a start leans in before the speed
    // builds and a stop rocks back (Swink: the motion is sold by the body's reaction as much as by the speed)
    if (dt > 0) {
      const k = Math.min(1, dt * 12);
      this.accF += (((fwd - this.lastF) / dt) - this.accF) * k;
      this.accS += (((side - this.lastS) / dt) - this.accS) * k;
      this.accF = Math.max(-3, Math.min(3, this.accF)); this.accS = Math.max(-3, Math.min(3, this.accS));
    }
    this.lastF = fwd; this.lastS = side;
    // flight: lean into it (forward speed and a dive), bank round a strafe; look up or down at them
    const look = Math.atan2(dy, dh) * 0.55;
    const flying = f.st === SST.FLY || f.st === SST.DASH || (f.st === SST.ATTACK && f.moveF === 0) || f.st === SST.RECOVER;
    let lean = flying ? -Math.min(1.15, Math.max(-0.4, fwd * 1.5 + Math.max(0, -vy) * 0.6 + this.accF * 0.06)) : 0;
    // a dash gathers before it goes: two frames leaning away from where it's headed, then it throws itself in
    if (f.st === SST.DASH && f.stF <= 2) {
      const dfwd = f.dashX * f.fx + f.dashZ * f.fz;
      lean = 0.22 * Math.sign(dfwd || 1);
    }
    let tPitch = look + lean;
    let tRoll = flying ? Math.max(-0.6, Math.min(0.6, -side * 2.2 - this.accS * 0.07)) : 0;
    // a smash coils before it lands: the body winds away through the startup, then unwinds through the blow
    // (wind-up you can read: the swipe's commitment shows a beat before it hits)
    let tCoil = 0;
    if (f.st === SST.ATTACK && f.move >= 0 && f.moveF > 0) {
      const km = SKY_MOVES[f.move];
      if (km.kind === 'smash' || km.kind === 'burst' || km.id === 'rush5') {
        const u = f.moveF / km.startup;
        tCoil = u < 1 ? -0.42 * smooth(u * 1.15) : 0.22 * Math.max(0, 1 - (f.moveF - km.startup) / (km.active + 6));
        tPitch += u < 1 ? 0.12 * smooth(u) : -0.18 * Math.max(0, 1 - (f.moveF - km.startup) / (km.active + 8));
      }
    }
    if (f.st === SST.TUMBLE) {
      // head over heels, faster the harder they were hit, slowing as the flight dies
      this.spin += dt * (5 + this.speed * 14) * (f.vy >= 0 ? -1 : 1);
      tPitch = 0; tRoll = 0;
    } else {
      // right yourself: unwind the spin the short way
      const w = Math.atan2(Math.sin(this.spin), Math.cos(this.spin));
      this.spin = w * Math.max(0, 1 - dt * 9);
    }
    if (f.st === SST.KO) { tPitch = 0; tRoll = 0; }
    // springs, a touch under critical damping: the body settles into a lean with a small give at the end, the weight
    // of it (critically damped would look mechanical, a first-order lerp starts too hard)
    if (dt > 0) {
      const h = Math.min(dt, 1 / 30);
      const spring = (x: number, v: number, t: number, w: number, z: number) => { v += (w * w * (t - x) - 2 * z * w * v) * h; return [x + v * h, v]; };
      [this.pitch, this.pitchV] = spring(this.pitch, this.pitchV, tPitch, 11, 0.7);
      [this.roll, this.rollV] = spring(this.roll, this.rollV, tRoll, 9, 0.65);
      [this.coil, this.coilV] = spring(this.coil, this.coilV, tCoil, 16, 0.8);
    }
    // hovering: a slow bob, the body riding the air
    const hover = f.st === SST.FLY || f.st === SST.CHARGE || f.st === SST.WIN ? 1 - Math.min(1, this.speed * 5) : 0;
    this.bob += (hover - this.bob) * Math.min(1, dt * 4);
    this.holder.position.copy(this.pos);
    this.holder.position.y += Math.sin(time * 2.1 + this.slot * 1.7) * 0.05 * this.bob;
    this.holder.rotation.set(this.roll, this.yaw + this.coil, this.pitch + this.spin, 'YZX');
    this.holder.updateMatrixWorld(true);
    // ---------------------------------------------------------------- the sky's own poses
    const k = f.st === SST.ATTACK && f.move >= 0 ? SKY_MOVES[f.move] : f.st === SST.CLASH && f.move >= 0 ? SKY_MOVES[f.move] : null;
    let want: typeof this.pose = 'none';
    if (f.st === SST.CHARGE) want = 'charge';
    else if (f.st === SST.BURST) want = 'burst';
    else if (k && k.kind === 'blast') want = 'blast';
    else if (k && k.kind === 'beam' && f.char !== ROSTER.findIndex((d) => d.id === 'roy')) want = 'beam';
    if (k && k.kind === 'blast' && f.moveF === 1) this.blastHand = 1 - this.blastHand;
    if (want !== 'none') this.pose = want;
    this.poseW += ((want !== 'none' ? 1 : 0) - this.poseW) * Math.min(1, dt * 14);
    if (this.poseW < 0.01) this.pose = 'none';
    const fly = (f.st === SST.FLY && !f.guarding && Math.max(0, fwd) > 0.08) || f.st === SST.DASH || (f.st === SST.ATTACK && f.moveF === 0);
    this.flyW += ((fly ? Math.min(1, 0.4 + this.speed * 1.6) : 0) - this.flyW) * Math.min(1, dt * 8);
    this.beamPhase = k && k.kind === 'beam' ? (f.moveF < k.startup ? f.moveF / k.startup : 1) : 0;
    this.burstT = f.st === SST.BURST ? f.stF / SKY.burstF : 0;
    // ---------------------------------------------------------------- the animator, the rig and the materials
    this.view.beforeStep(this.pf); this.view.afterStep(this.pf);
    this.view.update(dt, time, this.pm, this.pf, this.po, alpha, cam);
    this.view.glint.visible = false;
    // the lead hand, for what leaves it
    const P = this.view.rig.P, mw = this.view.body.matrixWorld;
    this.handWorld.copy(P[this.blastHand ? 'handTip.R' : 'handTip.L'] ?? P.chest).applyMatrix4(mw);
    void totalFrames; void skyTotal;
  }

  private bob = 0;
  private pitchV = 0; private rollV = 0; private coil = 0; private coilV = 0;
  private accF = 0; private accS = 0; private lastF = 0; private lastS = 0;
  private beamPhase = 0;
  private burstT = 0;

  /** the sky's poses, in this body's model space (+Z toward them, +Y up, +X its left) */
  private skyPose(p: Pose, dt: number): void {
    void dt;
    const P = this.view.rig.P;
    const sL = P['shoulder.L'] ?? P.chest, sR = P['shoulder.R'] ?? P.chest, ch = P.chest;
    // flying: the lead fist out in front, the other arm back along the body, the legs trailing together
    const fw = this.flyW * (1 - this.poseW);
    if (fw > 0.01) {
      p.wristL.lerp(_v.copy(sL).add(_w.set(0.02, 0.1, 0.6)), fw); p.elbowL.lerp(_w.set(0.4, -0.6, 0), fw).normalize();
      p.wristR.lerp(_v.copy(sR).add(_w.set(-0.08, -0.45, -0.18)), fw); p.elbowR.lerp(_w.set(-0.6, 0, -0.5), fw).normalize();
      const r = p.root;
      p.ankleL.lerp(_v.set(r.x + 0.08, r.y - 0.8, r.z - 0.22), fw); p.ankleR.lerp(_v.set(r.x - 0.08, r.y - 0.74, r.z - 0.34), fw);
      p.kneeL.lerp(_w.set(0.1, 0, 1), fw).normalize(); p.kneeR.lerp(_w.set(-0.1, 0, 1), fw).normalize();
      p.footL[1] += (1.3 - p.footL[1]) * fw; p.footR[1] += (1.3 - p.footR[1]) * fw;
      p.head[0] -= 0.35 * fw; p.neck[0] -= 0.2 * fw; // the head up, to see where it goes
    }
    const w = this.poseW;
    if (w < 0.01) return;
    if (this.pose === 'charge' || this.pose === 'burst') {
      // gathering: chest up, fists clenched down and out at the sides, the head back; a Burst flings them wide
      const b = this.pose === 'burst' ? smooth(this.burstT * 4) : 0;
      p.chest[0] -= (0.16 + 0.12 * b) * w; p.spine[0] -= 0.06 * w; p.head[0] -= (0.25 + 0.15 * b) * w;
      p.wristL.lerp(_v.copy(sL).add(_w.set(0.24 + 0.3 * b, -0.42 + 0.35 * b, 0.06)), w); p.elbowL.lerp(_w.set(1, 0, -0.3), w).normalize();
      p.wristR.lerp(_v.copy(sR).add(_w.set(-0.24 - 0.3 * b, -0.42 + 0.35 * b, 0.06)), w); p.elbowR.lerp(_w.set(-1, 0, -0.3), w).normalize();
      p.ankleL.x += 0.06 * w; p.ankleR.x -= 0.06 * w;
    } else if (this.pose === 'blast') {
      // one palm thrust out at them, the other hand back at the hip; they alternate
      const L = this.blastHand === 0;
      const s = L ? sL : sR, o = L ? sR : sL, sd = L ? 1 : -1;
      (L ? p.wristL : p.wristR).lerp(_v.copy(s).add(_w.set(-0.04 * sd, -0.02, 0.6)), w);
      (L ? p.elbowL : p.elbowR).lerp(_w.set(0.5 * sd, -0.8, 0), w).normalize();
      (L ? p.wristR : p.wristL).lerp(_v.copy(o).add(_w.set(0.06 * sd, -0.36, -0.08)), w);
      p.chest[1] += 0.25 * sd * w;
    } else if (this.pose === 'beam') {
      // Vela's beam: the hands drawn back to the hip, cupped round the light; then both thrust out together
      const t = smooth((this.beamPhase - 0.75) / 0.25);
      const back = _v.copy(ch).add(_w.set(-0.22, -0.3, -0.12));
      const out = _u.copy(ch).add(_w.set(0, 0.02, 0.62));
      p.wristL.lerp(_x.copy(back).lerp(out, t).add(_w.set(0.05, 0.03, 0)), w);
      p.wristR.lerp(_x.copy(back).lerp(out, t).add(_w.set(-0.05, -0.03, 0)), w);
      p.elbowL.lerp(_w.set(0.8, -0.6, -0.2), w).normalize(); p.elbowR.lerp(_w.set(-0.8, -0.6, -0.2), w).normalize();
      p.chest[1] += (0.4 * (1 - t)) * w; p.hips[1] += 0.25 * (1 - t) * w;
      p.chest[0] += 0.08 * t * w;
    }
  }
}

/** a frame of one move's phases onto the same point of another's */
export function mapFrames(f: number, s0: number, a0: number, r0: number, s1: number, a1: number, r1: number): number {
  if (f < s0) return 1 + (f - 1) * (s1 - 1) / Math.max(1, s0 - 1);
  if (f < s0 + a0) return s1 + (f - s0) * a1 / a0;
  return s1 + a1 + (f - s0 - a0) * r1 / Math.max(1, r0);
}

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _u = new THREE.Vector3(), _x = new THREE.Vector3();
