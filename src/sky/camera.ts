// SKYBREAK's camera: over your fighter's right shoulder, locked on to them. It hangs further back the further apart
// you are, keeps both of you in the frame, never dips under the water, and springs after the action rather than
// snapping to it. Its moments:
//  - the intro: a wide sweep round the pair, closing in behind you
//  - a beam's charge: low and close in front of the one calling it, then behind them down the line as it fires
//  - a clash: side-on to both, drifting round them
//  - a KO: an orbit round the one falling to the water
// Hits punch it in and shake it (trauma squared, like the fight camera's).
//
// In the fight it is an orbit, not a point that chases (Nesky, "50 Game Camera Mistakes": never pivot in place; keep
// distance and field of view moving together). Its heading turns toward the line to them on a critically damped
// spring with a small dead zone (the free-move zone: small moves don't turn the world) and a cap on how fast it may
// turn (Haigh-Hutchinson, Real-Time Cameras: limit the reorientation speed, always the short way round). Up close,
// where the bearing to them swings fastest as you circle, it turns slower and frames wider; the look point leans to
// them as the heading lags so they never leave the frame. Speed reads through the camera, not only the number: the
// field of view opens and the camera trails further back as you go fast, and it rolls a little (a few degrees, no
// more) into a strafe.
import * as THREE from 'three';

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

export type SkyCamMode = 'intro' | 'fight' | 'beam' | 'clash' | 'ko';

export class SkyCam {
  cam: THREE.PerspectiveCamera;
  mode: SkyCamMode = 'intro';
  private pos = new THREE.Vector3(0, 12, 30);
  private look = new THREE.Vector3(0, 9, 0);
  private vPos = new THREE.Vector3();
  private vLook = new THREE.Vector3();
  trauma = 0;
  private punch = 0;
  private fovK = 0;
  private t = 0;
  private side = 1;
  baseFov = 52;
  /** whose moment it is (beam, KO) */
  subject = 0;
  /** the fight orbit: heading (radians about Y, 0 = +Z) and its turn rate; your speed and the roll it gives */
  private az = 0;
  private azV = 0;
  private wasFight = false;
  private meLast = new THREE.Vector3();
  private themLast = new THREE.Vector3();
  private haveMe = false;
  /** true on a frame the fight camera cut instead of moving (a vanish put one of you on the other side) */
  cut = false;
  private vel = new THREE.Vector3();
  private roll = 0;
  /** how far the heading lags the line to them (radians), for the measurements */
  lag = 0;

  constructor(aspect: number) {
    this.cam = new THREE.PerspectiveCamera(52, aspect, 0.08, 1200);
    this.setAspect(aspect);
  }
  setAspect(a: number): void { this.cam.aspect = a; this.baseFov = a >= 1.6 ? 52 : a >= 1.2 ? 58 : 66; this.cam.updateProjectionMatrix(); }
  shake(n: number): void { this.trauma = Math.min(1, this.trauma + n); }
  impact(power: number): void { this.punch = Math.max(this.punch, power); this.shake(0.15 + power * 0.4); }
  /** the field of view kicks wide on a dash or a blast-away, and settles */
  kick(n: number): void { this.fovK = Math.max(this.fovK, n); }
  reset(): void { this.mode = 'intro'; this.t = 0; this.vPos.set(0, 0, 0); this.vLook.set(0, 0, 0); this.trauma = 0; this.wasFight = false; this.haveMe = false; this.vel.set(0, 0, 0); this.roll = 0; }

  private damp(cur: THREE.Vector3, target: THREE.Vector3, vel: THREE.Vector3, time: number, dt: number): void {
    const w = 2 / time, x = w * dt, e = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
    for (const k of ['x', 'y', 'z'] as const) {
      const c = cur[k] - target[k], t = (vel[k] + w * c) * dt;
      vel[k] = (vel[k] - w * t) * e;
      cur[k] = target[k] + (c + t) * e;
    }
  }

  /** me: your fighter's chest; them: theirs; dt in seconds; beamT: 0..1 a charge, 1+ firing */
  update(dt: number, me: THREE.Vector3, them: THREE.Vector3, opts: { beamT?: number; subjectPos?: THREE.Vector3; subjectFace?: THREE.Vector3 } = {}): void {
    this.t += dt;
    const d = _a.subVectors(them, me);
    const dist = d.length() || 1e-3;
    const fwd = _b.copy(d).divideScalar(dist);
    const flat = _c.set(fwd.x, 0, fwd.z);
    if (flat.lengthSq() < 1e-6) flat.set(0, 0, 1);
    flat.normalize();
    const right = _d.set(-flat.z, 0, flat.x);
    const tp = _e, tl = _f;
    let posT = 0.16, lookT = 0.1;
    // your velocity (m/s, smoothed), from where your chest goes; a jump of metres in a frame is a vanish, not speed
    let jumped = false;
    if (this.haveMe && dt > 0) {
      const step = _g.subVectors(me, this.meLast);
      if (step.lengthSq() < 4) this.vel.lerp(step.divideScalar(dt), Math.min(1, dt * 10)); else jumped = true;
      if (them.distanceToSquared(this.themLast) > 4) jumped = true;
    }
    this.meLast.copy(me); this.themLast.copy(them); this.haveMe = true;
    this.cut = false;
    const speed = this.vel.length();
    let rollT = 0;
    switch (this.mode) {
      case 'intro': {
        // a sweep round the pair from far off, closing in behind you
        const k = clamp01(this.t / 2.2);
        const ang = (1 - k) * 2.4 + 0.15;
        const mid = _g.addVectors(me, them).multiplyScalar(0.5);
        const r = 26 - 18 * k;
        tp.copy(mid).addScaledVector(flat, -Math.cos(ang) * r).addScaledVector(right, Math.sin(ang) * r).add(_h.set(0, 4 + 6 * (1 - k), 0));
        tl.copy(mid);
        posT = 0.3; lookT = 0.2;
        break;
      }
      case 'beam': {
        const s = opts.subjectPos ?? me, face = opts.subjectFace ?? fwd;
        const bt = opts.beamT ?? 0;
        const fr = _g.set(face.x, 0, face.z).normalize();
        const rr = _h.set(-fr.z, 0, fr.x);
        if (bt < 1) {
          // low and close, in front and to the side: looking up at them as the light gathers
          tp.copy(s).addScaledVector(fr, 2.6).addScaledVector(rr, 2.2 * this.side).add(_i.set(0, -0.5, 0));
          tl.copy(s).add(_i.set(0, 0.2, 0));
          posT = 0.12; lookT = 0.06;
        } else {
          // behind them, down the line of it
          tp.copy(s).addScaledVector(fr, -5).addScaledVector(rr, 1.6 * this.side).add(_i.set(0, 1.3, 0));
          tl.copy(s).addScaledVector(fr, 14);
          posT = 0.14; lookT = 0.12;
        }
        break;
      }
      case 'clash': {
        // side-on to both, drifting round them
        const mid = _g.addVectors(me, them).multiplyScalar(0.5);
        const ang = this.t * 0.25;
        const span = Math.max(10, dist * 0.9);
        tp.copy(mid).addScaledVector(right, Math.cos(ang) * span).addScaledVector(flat, Math.sin(ang) * span * 0.35).add(_h.set(0, 2.5, 0));
        tl.copy(mid);
        posT = 0.35; lookT = 0.2;
        break;
      }
      case 'ko': {
        const s = opts.subjectPos ?? them;
        const ang = this.t * 0.35;
        tp.copy(s).add(_h.set(Math.cos(ang) * 6, 2.2, Math.sin(ang) * 6));
        tl.copy(s);
        posT = 0.4; lookT = 0.15;
        break;
      }
      default: {
        // the heading: a spring toward the line to them, with a dead zone and a turn-rate cap
        const want = Math.atan2(flat.x, flat.z);
        if (!this.wasFight) {
          // carry on from wherever the last shot left the camera, so the hand-over is a move, not a cut
          const h = _g.subVectors(this.look, this.pos);
          this.az = h.x * h.x + h.z * h.z > 1e-6 ? Math.atan2(h.x, h.z) : want;
          this.azV = 0;
        }
        const near = Math.max(0, 1 - dist / 6);
        let err = want - this.az;
        err = Math.atan2(Math.sin(err), Math.cos(err));
        // a vanish that puts one of you on the other side is a cut, not a swing: orbiting half round would carry the
        // camera through them. Haigh-Hutchinson: an instant reorientation only with an obvious cut, held after it
        if (jumped && Math.abs(err) > 1.2 && this.wasFight) { this.az = want; this.azV = 0; err = 0; this.cut = true; }
        const ae = Math.abs(err);
        const dead = 0.1; // about 6 degrees
        const e = Math.sign(err) * Math.max(0, ae - dead);
        // seconds to settle: slower up close, where the bearing swings fastest; quicker when far off the axis
        const T = (0.2 + 0.28 * near) / (1 + 1.5 * clamp01((ae - 0.6) / 1.2));
        const w = 2 / T;
        if (dt > 0) {
          this.azV += (w * w * e - 2 * w * this.azV) * Math.min(dt, 0.05);
          // a cap on the turn, raised when they're far off the axis (behind you after a vanish) so they come back
          const cap = (2.4 + 3.2 * clamp01((ae - 0.9) / 1.6)) * (1 - 0.25 * near);
          this.azV = Math.max(-cap, Math.min(cap, this.azV));
          this.az += this.azV * dt;
        }
        this.lag = ae;
        const cf = _h.set(Math.sin(this.az), 0, Math.cos(this.az));
        const cr = _i.set(-cf.z, 0, cf.x);
        // over the right shoulder: further back as they get further away and as you go faster, a little higher when
        // they're below, and wider up close (in a rush your own body would otherwise stand between you and them)
        const lagK = clamp01((ae - 0.25) / 0.8);
        const back = 3.4 + Math.min(3.2, dist * 0.09) + near * 0.7 + Math.min(1.4, speed * 0.035) + lagK * 1.2;
        const up = 0.9 + Math.min(1.6, dist * 0.04) + Math.max(0, -d.y) * 0.12 + near * 0.35;
        tp.copy(me).addScaledVector(cf, -back).addScaledVector(cr, 1.0 + Math.min(0.8, dist * 0.02) + near * 0.75).add(_j.set(0, up, 0));
        // look along the camera's own heading, leaning to them as it lags, never so far that you leave the frame
        const L = Math.min(dist * 0.6, 9);
        const lean = 0.5 + 0.5 * clamp01((ae - 0.2) / 0.6);
        tl.copy(me).addScaledVector(fwd, L * lean).addScaledVector(cf, L * (1 - lean)).add(_j.set(0, fwd.y * L * (1 - lean), 0));
        // a little roll into a strafe, a few degrees at most
        rollT = Math.max(-0.045, Math.min(0.045, -this.vel.dot(cr) * 0.004));
        // at real speed (a dash, a rush, blasted away) it follows tighter, so the trail it adds is a sensation of speed
        // and not you leaving the frame
        const tight = 1 + Math.max(0, speed - 10) * 0.03;
        posT = (0.16 + near * 0.06) / tight; lookT = (0.1 + near * 0.04) / tight;
        break;
      }
    }
    this.wasFight = this.mode === 'fight';
    if (tp.y < 0.45) tp.y = 0.45;
    if (this.cut) { this.pos.copy(tp); this.look.copy(tl); this.vPos.set(0, 0, 0); this.vLook.set(0, 0, 0); }
    this.damp(this.pos, tp, this.vPos, posT, dt);
    this.damp(this.look, tl, this.vLook, lookT, dt);
    // shake, punch, kick
    this.trauma = Math.max(0, this.trauma - dt * 1.6);
    this.punch = Math.max(0, this.punch - dt * 4);
    this.fovK = Math.max(0, this.fovK - dt * 2.2);
    const s2 = this.trauma * this.trauma;
    const n = (f: number, o: number) => Math.sin(this.t * f + o) * 0.6 + Math.sin(this.t * f * 2.3 + o * 1.7) * 0.4;
    this.cam.position.copy(this.pos).add(_h.set(n(37, 1) * 0.12 * s2, n(41, 2) * 0.1 * s2, n(43, 3) * 0.12 * s2));
    this.cam.lookAt(this.look);
    this.roll += (rollT - this.roll) * Math.min(1, dt * 4);
    this.cam.rotateZ(n(29, 4) * 0.035 * s2 + this.roll);
    // speed opens the field of view (up to about 7 degrees), on top of a dash's kick
    const fovSpeed = this.mode === 'fight' ? Math.min(7, Math.max(0, speed - 6) * 0.22) : 0;
    this.cam.fov = this.baseFov * (1 - this.punch * 0.08) + this.fovK * 9 + fovSpeed;
    this.cam.updateProjectionMatrix();
  }

  /** where the camera looks before shake and roll (for measuring how it turns) */
  baseDir(out: THREE.Vector3): THREE.Vector3 { return out.subVectors(this.look, this.pos).normalize(); }

  /** which side the beam shot looks from: flips each time, so two beams don't look the same */
  flipSide(): void { this.side = -this.side; }
}

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3(), _e = new THREE.Vector3(),
  _f = new THREE.Vector3(), _g = new THREE.Vector3(), _h = new THREE.Vector3(), _i = new THREE.Vector3(), _j = new THREE.Vector3();
