// The fight camera. It stands off the fight axis (screen-right is always +axis), as close as the fighters' spacing
// allows, a little above eye level looking slightly down so the floor's reflections and the hit levels both read.
// Impacts punch it in and shake it: trauma (0..1) that each blow adds to and that drains at a steady rate, the shake
// being trauma squared so small hits barely move it and big ones really do (Eiserloh, "Juicing Your Cameras With
// Math"), driven by smooth noise, not random jumps or a sum of sines, and mostly as a turn of the head (yaw, pitch,
// roll) rather than a slide, so it never moves the camera into anything. The shake leans along the blow, and grows
// with the camera's distance so it reads the same near and far (Sakurai). A KO is a beat: a held push in on the blow,
// then a slow orbit round the fallen that swings away from the one standing. The camera never stands inside a body.
import * as THREE from 'three';
import { PH, type Match } from '../sim/types';

/** smooth 1D value noise in -1..1: a fixed table of random values, eased between with a quintic so its slope is
 *  continuous (no kinks: a shake that changes direction smoothly, as a held camera does) */
const NOISE = (() => { let s = 0x9e3779b9; const t = new Float32Array(256); for (let i = 0; i < 256; i++) { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; t[i] = ((s >>> 0) / 4294967296) * 2 - 1; } return t; })();
export function noise1(x: number): number {
  const i = Math.floor(x), f = x - i, u = f * f * f * (f * (f * 6 - 15) + 10);
  const a = NOISE[i & 255], b = NOISE[(i + 1) & 255];
  return a + (b - a) * u;
}
/** two octaves: the main wobble and a faster, smaller one on top */
const fbm1 = (x: number): number => (noise1(x) * 0.72 + noise1(x * 2.13 + 31.7) * 0.28) / 0.8;

/** the shapes of shake (Eiserloh): how far a full-trauma shake turns the view and moves it */
export const SHAKE = { yaw: 0.022, pitch: 0.018, roll: 0.028, move: 0.035, freq: 17, decay: 1.5, along: 0.65 };

export type CamMode = 'fight' | 'title' | 'ko' | 'intro' | 'pinned';

export class FightCam {
  cam: THREE.PerspectiveCamera;
  private pos = new THREE.Vector3(0, 1.5, 6);
  private look = new THREE.Vector3(0, 1, 0);
  private vPos = new THREE.Vector3();
  private vLook = new THREE.Vector3();
  trauma = 0;
  punch = 0; // 0..1: a push in toward the impact
  /** the shake as it stands this frame (yaw, pitch, roll in radians): read by tools/cam_metrics.ts */
  shakeOffset = new THREE.Vector3();
  private shakeT = 0;
  /** the screen direction the last big blow went (x right, y up), so the shake leans along it */
  private shakeDir = new THREE.Vector2(1, 0);
  /** the KO beat: seconds since the knockout, and which side of the fallen the winner stands */
  private koT = -1;
  private koSide = 1;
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
    // a view offset is kept in the aspect's own units: lay it again for the new one
    const ox = this.offsetX, oy = this.offsetY; this.offsetX = this.offsetY = 0; this.cam.clearViewOffset(); this.setOffset(ox, oy);
  }

  /** with the system's reduced-motion setting on, shake and punch-ins run at 40% (WCAG 2.3.3; the ui research) */
  calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.4 : 1;
  shake(amount: number): void { this.trauma = Math.min(1, this.trauma + amount * this.calm); }
  /** a blow's direction in the world: the shake leans along it as the camera sees it */
  private lean(dir: THREE.Vector3 | undefined): void {
    if (!dir) return;
    const r = new THREE.Vector3(1, 0, 0).applyQuaternion(this.cam.quaternion);
    const x = dir.x * r.x + dir.z * r.z, y = dir.y;
    const l = Math.hypot(x, y);
    if (l > 0.05) this.shakeDir.set(x / l, y / l);
  }
  /** a jolt along the blow (world space, metres): a sideways hit knocks the view sideways, an overhead down, an
   *  uppercut up; it springs back in a few frames */
  jolt(dir: THREE.Vector3, amount: number): void { this.joltV.addScaledVector(dir, amount * 32); }
  private joltO = new THREE.Vector3();
  private joltV = new THREE.Vector3();
  impact(at: THREE.Vector3, power: number, dir?: THREE.Vector3): void {
    this.punch = Math.max(this.punch, Math.min(1.2, power) * this.calm); this.punchAt.copy(at); this.shake(0.18 + power * 0.45); this.lean(dir);
  }
  /** the knockout: start the beat (a held push in, then the orbit) */
  ko(): void { this.koT = 0; }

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

  /** the title: where across the screen (0..1) the open space between the logo and the menu is centred, and how wide
   *  it is; the sparring pair is drawn there (a view offset), pulled back when the space is narrow */
  titleGap = { center: 0.5, width: 1, top: 1 };
  private offsetX = 0;
  private offsetY = 0;
  private setOffset(fx: number, fy = this.offsetY): void {
    if (Math.abs(fx - this.offsetX) < 1e-4 && Math.abs(fy - this.offsetY) < 1e-4) return;
    this.offsetX = fx; this.offsetY = fy;
    const w = 1000 * this.cam.aspect, h = 1000;
    if (Math.abs(fx) < 1e-4 && Math.abs(fy) < 1e-4) this.cam.clearViewOffset();
    else this.cam.setViewOffset(w, h, fx * w, fy * h, w, h);
  }

  update(dt: number, m: Match | null, fighters: { x: number; y: number; z: number }[], koAt: THREE.Vector3 | null): void {
    this.t += dt;
    // the title's pair sits in the gap between logo and menu (landscape only); everywhere else the view is centred
    // on an upright screen that plays (3:4 and wider), the pair stands in the open space above the menu instead
    const title = this.mode === 'title', a = this.cam.aspect;
    const wantX = title && a >= 1.2 ? 0.5 - this.titleGap.center : 0;
    const wantY = title && a < 1.2 && a >= 0.75 ? Math.max(0, 0.5 - this.titleGap.top * 0.6) : 0;
    const k = Math.min(1, dt * (title ? 3 : 12));
    this.setOffset(this.offsetX + (wantX - this.offsetX) * k, this.offsetY + (wantY - this.offsetY) * k);
    let fovK = 1;
    if (this.mode === 'pinned') return; // debug: the camera stays where it was put (pose reviews)
    const P = new THREE.Vector3(), L = new THREE.Vector3();
    let smoothT = 0.14;
    if (this.mode === 'title' || !m) {
      // a slow drift round the fight, low over the wet floor, a little off to one side so the title has room
      const a = this.t * 0.06 + 0.6;
      const c = fighters.length === 2 ? new THREE.Vector3((fighters[0].x + fighters[1].x) / 2, 0, (fighters[0].z + fighters[1].z) / 2) : new THREE.Vector3();
      const narrow = this.cam.aspect >= 1.2 ? Math.min(1.3, Math.max(1, 0.4 / Math.max(0.1, this.titleGap.width))) : 1;
      const r = (4.6 + Math.sin(this.t * 0.13) * 0.4) * narrow;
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
      // ...and far enough for both to fit with room: the pair's outer edges with half a metre to spare each side inside
      // 88% of the width (somewhere to back off to), and a jump's head and hands under the HUD (pulling back for a
      // jump instead of only rising, so the floor stays in frame: Nesky, move distance and framing together)
      const tv = Math.tan((this.baseFov * Math.PI) / 360), th = tv * this.cam.aspect;
      const Dh = (sep / 2 + 0.42 + 0.5) / (0.88 * th);
      const Dv = (2.1 + air - (1.06 + air * 0.45)) / (0.8 * tv);
      const D = Math.min(7.6 + air * 1.2, Math.max(4.2, 3.1 + sep * 0.9, Dh, Dv));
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
        if (this.koT < 0) this.koT = 0;
        // the beat: for a moment, held close on the blow from the fight's own side, the pair still in frame; then the
        // fallen, slowly circled, the orbit turning away from the one still standing so it never passes through them
        if (this.koT === 0) {
          // the one standing is the one further from the fallen
          const w = Math.hypot(fighters[0].x - koAt.x, fighters[0].z - koAt.z) < Math.hypot(fighters[1].x - koAt.x, fighters[1].z - koAt.z) ? fighters[1] : fighters[0];
          // which way round puts the winner behind the orbit's start: turn the other way
          this.koSide = ((w.x - koAt.x) * nz - (w.z - koAt.z) * nx) >= 0 ? -1 : 1;
        }
        this.koT += dt;
        const hold = 0.55, k = Math.min(1, Math.max(0, (this.koT - hold) / 0.9)), e = k * k * (3 - 2 * k);
        this.orbit += dt * 0.32 * e;
        const ang = this.orbit * this.koSide;
        const ox = -nx * 3.1, oz = -nz * 3.1;
        const orbitP = new THREE.Vector3(koAt.x + ox * Math.cos(ang) - oz * Math.sin(ang), 0.9, koAt.z + ox * Math.sin(ang) + oz * Math.cos(ang));
        // the held push: two thirds of the way from the fight's framing toward the fallen, a little lower
        const heldP = new THREE.Vector3().copy(P).lerp(new THREE.Vector3(koAt.x - nx * 2.6, 1.1, koAt.z - nz * 2.6), 0.55);
        P.copy(heldP).lerp(orbitP, e);
        L.lerp(new THREE.Vector3(koAt.x, 0.55 + (1 - e) * 0.35, koAt.z), 0.6 + 0.4 * e);
        // never round behind a wall
        P.x = Math.max(-this.bounds.x, Math.min(this.bounds.x, P.x)); P.z = Math.max(-this.bounds.zMax, Math.min(this.bounds.zMax, P.z));
        smoothT = this.koT < hold ? 0.09 : 0.45;
        fovK *= 1 - 0.12 * (1 - e) * Math.min(1, this.koT / 0.08);
      } else { this.orbit = 0; this.koT = -1; }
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
        // a little way in toward it, and the look only a little toward it: most of the punch is the lens (below), so the
        // heads stay under the HUD and the pair stays framed
        const k = this.punch * 0.45;
        P.lerp(this.punchAt, k * 0.22);
        L.lerp(this.punchAt, k * 0.18);
      }
      // the camera never stands inside a body (Nesky's gap between the model and the camera's own collision radius;
      // Haigh-Hutchinson's collision volume): out along the floor from each body's capsule, kept soft by the damping
      for (const f of fighters) {
        const dx = P.x - f.x, dz = P.z - f.z, d = Math.hypot(dx, dz), R = 1.0;
        if (d < R && P.y < f.y + 2.2) {
          const ux = d > 1e-3 ? dx / d : -nx, uz = d > 1e-3 ? dz / d : -nz;
          P.x = f.x + ux * R; P.z = f.z + uz * R;
        }
      }
    }
    this.damp(this.pos, P, this.vPos, smoothT, dt);
    this.damp(this.look, L, this.vLook, smoothT * 0.8, dt);
    this.punch = Math.max(0, this.punch - dt * 3.2);
    this.trauma = Math.max(0, this.trauma - dt * SHAKE.decay);
    // the shake: trauma squared, through smooth noise, mostly a turn of the head; leaning along the last blow (the
    // along-axis gets SHAKE.along of it, across the rest); bigger the further back the camera stands
    const s = this.trauma * this.trauma;
    this.shakeT += dt * SHAKE.freq;
    const far = Math.min(1.5, Math.max(0.75, this.pos.distanceTo(this.look) / 5));
    const n1 = fbm1(this.shakeT), n2 = fbm1(this.shakeT + 57.3), n3 = fbm1(this.shakeT + 113.9);
    const along = n1 * SHAKE.along * 1.35, across = n2 * (1 - SHAKE.along) * 1.35;
    const sx = this.shakeDir.x * along - this.shakeDir.y * across, sy = this.shakeDir.y * along + this.shakeDir.x * across;
    this.shakeOffset.set(sx * SHAKE.yaw * s * far, sy * SHAKE.pitch * s * far, n3 * SHAKE.roll * s);
    // a breath of handheld drift, always (the same noise, slow)
    const drift = new THREE.Vector3(fbm1(this.t * 0.35 + 7) * 0.012, fbm1(this.t * 0.28 + 19) * 0.01, 0);
    // the jolt: an underdamped spring, so it snaps and settles
    const jdt = Math.min(dt, 1 / 30);
    this.joltV.addScaledVector(this.joltO, -900 * jdt).multiplyScalar(Math.max(0, 1 - 28 * jdt));
    this.joltO.addScaledVector(this.joltV, jdt);
    this.cam.position.copy(this.pos).add(this.joltO).add(drift);
    this.cam.lookAt(this.look);
    // a small slide with the turn (a camera is held at arm's length, not on a tripod), along the view's own right and up
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.cam.quaternion), up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.cam.quaternion);
    this.cam.position.addScaledVector(right, sx * SHAKE.move * s).addScaledVector(up, sy * SHAKE.move * s * 0.7);
    this.cam.rotateY(-this.shakeOffset.x);
    this.cam.rotateX(this.shakeOffset.y);
    this.cam.rotateZ(this.shakeOffset.z);
    // closer than it wanted (a wall behind it): wider, so both still fit
    this.fovK += (Math.min(1.45, fovK) - this.fovK) * Math.min(1, dt * 6);
    // the punch is mostly the lens: a quick narrowing that springs back as the punch drains
    this.cam.fov = Math.min(70, this.baseFov * this.fovK) * (1 - this.punch * 0.11);
    this.cam.updateProjectionMatrix();
  }
}
