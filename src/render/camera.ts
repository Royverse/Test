// The fight camera. It stands off the fight axis (screen-right is always +axis), as close as the fighters' spacing
// allows, a little above eye level looking slightly down so the floor's reflections and the hit levels both read.
// Impacts punch it in and shake it (trauma, squared, so small hits barely move it and big ones really do); a KO
// slows into an orbit round the fallen; the intro sweeps in from the city.
import * as THREE from 'three';
import { PH, type Match } from '../sim/types';

export type CamMode = 'fight' | 'title' | 'ko' | 'intro' | 'pinned';

export class FightCam {
  cam: THREE.PerspectiveCamera;
  private pos = new THREE.Vector3(0, 1.5, 6);
  private look = new THREE.Vector3(0, 1, 0);
  private vPos = new THREE.Vector3();
  private vLook = new THREE.Vector3();
  trauma = 0;
  punch = 0; // 0..1: a push in toward the impact
  /** STRIKELIGHT: a low, close look up at the one who called the storm, while the world holds still */
  private focusAt = new THREE.Vector3();
  private focusSide = new THREE.Vector3();
  private focusT = 0;
  private focusDur = 1;
  private punchAt = new THREE.Vector3();
  private orbit = 0;
  mode: CamMode = 'title';
  private t = 0;
  baseFov = 40;
  private fovK = 1;

  constructor(aspect: number) {
    this.cam = new THREE.PerspectiveCamera(40, aspect, 0.08, 900);
    this.cam.position.copy(this.pos);
  }

  setAspect(a: number): void {
    this.cam.aspect = a;
    // portrait or narrow screens: widen so both fighters still fit
    this.baseFov = a >= 1.6 ? 38 : a >= 1.2 ? 44 : 56;
    this.cam.updateProjectionMatrix();
  }

  shake(amount: number): void { this.trauma = Math.min(1, this.trauma + amount); }
  /** a jolt along the blow (world space, metres): a sideways hit knocks the view sideways, an overhead down, an
   *  uppercut up; it springs back in a few frames */
  jolt(dir: THREE.Vector3, amount: number): void { this.joltV.addScaledVector(dir, amount * 32); }
  private joltO = new THREE.Vector3();
  private joltV = new THREE.Vector3();
  impact(at: THREE.Vector3, power: number): void { this.punch = Math.max(this.punch, power); this.punchAt.copy(at); this.shake(0.18 + power * 0.45); }

  private damp(cur: THREE.Vector3, target: THREE.Vector3, vel: THREE.Vector3, time: number, dt: number): void {
    const w = 2 / time, x = w * dt, e = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
    for (const k of ['x', 'y', 'z'] as const) {
      const c = cur[k] - target[k], t = (vel[k] + w * c) * dt;
      vel[k] = (vel[k] - w * t) * e;
      cur[k] = target[k] + (c + t) * e;
    }
  }

  focus(at: THREE.Vector3, facing: THREE.Vector3, dur: number): void {
    this.focusAt.copy(at); this.focusSide.copy(facing); this.focusT = dur; this.focusDur = dur;
  }

  /** Where the camera would rather stand: inside the parapets (z) and clear of the walls and the door's awning at
   *  either end (x). Past the low parapets it may go when it has risen well above them; past the walls, never. */
  bounds = { x: 6.1, z: 4.35, zMax: 5.4 };
  private swing = 0; // the last swing round the pair, radians (kept, so it doesn't flip from side to side)

  /** The camera wants to stand `d` from (mx, mz) toward (ux, uz). If that is outside the bounds, find the smallest swing
   *  round the pair (up to ~35 degrees, so screen-right stays the fight's right) that fits, else the swing that gets
   *  furthest back, and how far back that is. */
  private fitInside(mx: number, mz: number, ux: number, uz: number, d: number): { dx: number; dz: number; d: number } {
    const B = this.bounds;
    const room = (dx: number, dz: number) => {
      let r = 99;
      if (dx > 1e-4) r = Math.min(r, (B.x - mx) / dx); else if (dx < -1e-4) r = Math.min(r, (-B.x - mx) / dx);
      if (dz > 1e-4) r = Math.min(r, (B.z - mz) / dz); else if (dz < -1e-4) r = Math.min(r, (-B.z - mz) / dz);
      return Math.max(0, r);
    };
    let best = { dx: ux, dz: uz, d: Math.min(d, room(ux, uz)), score: -1e9, a: 0 };
    const pref = Math.sign(this.swing) || 1;
    for (let k = 0; k <= 12; k++) {
      for (const sg of k === 0 ? [1] : [pref, -pref]) {
        const a = sg * k * 0.05;
        const c = Math.cos(a), s = Math.sin(a);
        const dx = ux * c - uz * s, dz = ux * s + uz * c;
        const r = room(dx, dz);
        const dd = Math.min(d, r);
        // fit first, then the smallest swing; a little stickiness to the last one
        const score = dd * 3 - Math.abs(a) * 1.2 - Math.abs(a - this.swing) * 0.4;
        if (score > best.score) best = { dx, dz, d: dd, score, a };
      }
      if (best.d >= d - 1e-3 && k > 0) break;
    }
    this.swing = best.a;
    return { dx: best.dx, dz: best.dz, d: Math.max(2.3, best.d) };
  }

  update(dt: number, m: Match | null, fighters: { x: number; y: number; z: number }[], koAt: THREE.Vector3 | null): void {
    this.t += dt;
    let fovK = 1;
    if (this.mode === 'pinned') return; // debug: the camera stays where it was put (pose reviews)
    const P = new THREE.Vector3(), L = new THREE.Vector3();
    let smoothT = 0.14;
    if (this.mode === 'title' || !m) {
      // a slow drift round the fight, low over the wet floor, a little off to one side so the title has room
      const a = this.t * 0.06 + 0.6;
      const c = fighters.length === 2 ? new THREE.Vector3((fighters[0].x + fighters[1].x) / 2, 0, (fighters[0].z + fighters[1].z) / 2) : new THREE.Vector3();
      const r = 4.6 + Math.sin(this.t * 0.13) * 0.4;
      L.set(c.x, 1.0, c.z);
      P.set(c.x + Math.sin(a) * r, 1.15 + Math.sin(this.t * 0.21) * 0.2, c.z + Math.cos(a) * r);
      smoothT = 0.7;
    } else {
      const [a, b] = fighters;
      const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
      const sep = Math.hypot(b.x - a.x, b.z - a.z);
      const nx = m.az, nz = -m.ax; // into the screen
      const air = Math.max(a.y, b.y);
      // far enough that an overhead's wind-up (hands ~2.3 m up) stays under the HUD
      const D = Math.min(7.6, Math.max(4.2, 3.1 + sep * 0.9));
      // ...but always inside the walls: swing round the pair toward open roof, and only then come in closer and higher
      const fit = this.fitInside(mx, mz, -nx, -nz, D);
      // what it couldn't get back, it makes up in height: up and looking down over the pair, the floor framing them
      const short = D - fit.d;
      L.set(mx, 1.06 + air * 0.45 - short * 0.14, mz);
      P.set(mx + fit.dx * fit.d, 1.36 + sep * 0.05 + air * 0.4 + short * 0.62, mz + fit.dz * fit.d);
      P.x = Math.max(-this.bounds.x, Math.min(this.bounds.x, P.x)); P.z = Math.max(-this.bounds.zMax, Math.min(this.bounds.zMax, P.z));
      fovK = Math.hypot(D, 0.3) / Math.hypot(fit.d, short * 0.62 + 0.3);
      if (this.mode === 'intro' && m.phase === PH.INTRO) {
        // sweep in from wide and high, round to the side
        const k = Math.min(1, m.phaseF / Math.max(1, m.cfg.introFrames * 0.85));
        const e = 1 - (1 - k) ** 3;
        const ang = (1 - e) * 1.1;
        const ca = Math.cos(ang), sa = Math.sin(ang);
        const ox = P.x - mx, oz = P.z - mz;
        P.set(mx + ox * ca - oz * sa, P.y + (1 - e) * 2.2, mz + ox * sa + oz * ca).addScaledVector(new THREE.Vector3(-nx, 0, -nz), (1 - e) * 3);
        smoothT = 0.05;
      }
      if (this.mode === 'ko' && koAt) {
        // the fallen, slowly circled
        this.orbit += dt * 0.32;
        const ang = this.orbit;
        const ox = -nx * 3.1, oz = -nz * 3.1;
        P.set(koAt.x + ox * Math.cos(ang) - oz * Math.sin(ang), 0.9, koAt.z + ox * Math.sin(ang) + oz * Math.cos(ang));
        L.set(koAt.x, 0.55, koAt.z);
        // never round behind a wall
        P.x = Math.max(-this.bounds.x, Math.min(this.bounds.x, P.x)); P.z = Math.max(-this.bounds.zMax, Math.min(this.bounds.zMax, P.z));
        smoothT = 0.45;
      } else this.orbit = 0;
      if (this.focusT > 0) {
        // low and close, a little in front of her, looking up: she fills the frame and the opponent drops out of it
        const k = Math.min(1, (this.focusDur - this.focusT) / 0.12) * Math.min(1, this.focusT / 0.1);
        const fP = new THREE.Vector3().copy(this.focusAt).addScaledVector(this.focusSide, 0.55).add(new THREE.Vector3(-nx * 2.1, -0.62, -nz * 2.1));
        P.lerp(fP, k);
        L.lerp(new THREE.Vector3().copy(this.focusAt).add(new THREE.Vector3(0, 0.12, 0)), k);
        smoothT = 0.05;
        this.focusT = Math.max(0, this.focusT - dt);
      }
      // a punch-in toward the impact
      if (this.punch > 0.001) {
        const k = this.punch * 0.45;
        P.lerp(this.punchAt, k * 0.35);
        L.lerp(this.punchAt, k * 0.5);
      }
    }
    this.damp(this.pos, P, this.vPos, smoothT, dt);
    this.damp(this.look, L, this.vLook, smoothT * 0.8, dt);
    this.punch = Math.max(0, this.punch - dt * 3.2);
    this.trauma = Math.max(0, this.trauma - dt * 1.6);
    const s = this.trauma * this.trauma;
    const n = (f: number, o: number) => Math.sin(this.t * f + o) * 0.6 + Math.sin(this.t * f * 2.31 + o * 1.7) * 0.4;
    // a breath of handheld drift, always
    const drift = new THREE.Vector3(n(0.9, 1) * 0.012, n(0.7, 2) * 0.01, 0);
    // the jolt: an underdamped spring, so it snaps and settles
    const jdt = Math.min(dt, 1 / 30);
    this.joltV.addScaledVector(this.joltO, -900 * jdt).multiplyScalar(Math.max(0, 1 - 28 * jdt));
    this.joltO.addScaledVector(this.joltV, jdt);
    this.cam.position.copy(this.pos).add(this.joltO).add(drift).add(new THREE.Vector3(n(41, 3) * 0.06 * s, n(37, 5) * 0.06 * s, n(29, 7) * 0.03 * s));
    this.cam.lookAt(this.look);
    this.cam.rotateZ(n(31, 9) * 0.02 * s);
    // closer than it wanted (a wall behind it): wider, so both still fit
    this.fovK += (Math.min(1.45, fovK) - this.fovK) * Math.min(1, dt * 6);
    this.cam.fov = Math.min(70, this.baseFov * this.fovK) - this.punch * 4;
    this.cam.updateProjectionMatrix();
  }
}
