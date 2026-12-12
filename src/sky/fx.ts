// SKYBREAK's own light: the beams (a column of light with a white core, scrolling, a flare at the hand and a head
// where it bites), the Light blasts (orbs with a tail), Roy's Grid Cage (a turning cube of circuit lines that locks round
// them), the charge's aura, and a ribbon of light behind anyone flying fast. The sparks, rings and shards are the
// ground fight's FX (render/fx.ts), fed from here.
import * as THREE from 'three';
import { SPRITE_VERT, Strip } from '../render/fighter';
import { SST, type SkyMatch } from './types';

const BEAM_VERT = /* glsl */ `
  varying vec2 vUv; varying float vFace;
  void main(){
    vUv = uv;
    vec3 n = normalize(normalMatrix * normal);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vFace = abs(dot(n, normalize(-mv.xyz)));
    gl_Position = projectionMatrix * mv;
  }`;
const BEAM_FRAG = /* glsl */ `
  uniform vec3 uColor; uniform float uAmt; uniform float uTime; uniform float uLen;
  varying vec2 vUv; varying float vFace;
  float h(float n){ return fract(sin(n) * 43758.5453); }
  float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    float a = h(i.x + i.y * 57.0), b = h(i.x + 1.0 + i.y * 57.0), c = h(i.x + (i.y + 1.0) * 57.0), d = h(i.x + 1.0 + (i.y + 1.0) * 57.0);
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y); }
  void main(){
    // the core is white where the column faces you; its skin is the fighter's colour, torn by a scrolling noise
    float core = pow(vFace, 3.0);
    float n = vn(vec2(vUv.x * 9.0, vUv.y * uLen * 1.6 - uTime * 22.0)) * 0.6 + vn(vec2(vUv.x * 21.0, vUv.y * uLen * 4.0 - uTime * 41.0)) * 0.4;
    float skin = smoothstep(0.15, 0.85, vFace + (n - 0.5) * 0.5);
    float tip = smoothstep(0.0, 0.03, vUv.y);
    vec3 c = uColor * skin * 1.6 + vec3(1.0) * core * 2.4;
    gl_FragColor = vec4(c * uAmt * tip, 1.0);
  }`;
const FLARE_FRAG = /* glsl */ `uniform vec3 uColor; uniform float uAmt; uniform float uTime; varying vec2 vUv;
  void main(){ vec2 p = vUv * 2.0 - 1.0; float d = length(p);
    float a = atan(p.y, p.x);
    float rays = pow(abs(sin(a * 6.0 + uTime * 3.0)), 12.0) * exp(-d * 2.2) * 0.8;
    vec3 c = uColor * (exp(-d * d * 4.0) * 1.2 + rays) + vec3(1.0) * exp(-d * d * 18.0) * 2.5;
    gl_FragColor = vec4(c * uAmt, 1.0); }`;
const AURA_FRAG = /* glsl */ `uniform vec3 uColor; uniform float uAmt; uniform float uTime; varying vec2 vUv;
  float h(float n){ return fract(sin(n) * 43758.5453); }
  float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    float a = h(i.x + i.y * 57.0), b = h(i.x + 1.0 + i.y * 57.0), c = h(i.x + (i.y + 1.0) * 57.0), d = h(i.x + 1.0 + (i.y + 1.0) * 57.0);
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y); }
  void main(){
    // flames of Light rising round the body: an oval, licked upward by noise
    vec2 p = vUv * 2.0 - 1.0;
    float n = vn(vec2(p.x * 3.0, p.y * 2.0 - uTime * 3.5)) * 0.6 + vn(vec2(p.x * 7.0, p.y * 5.0 - uTime * 7.0)) * 0.4;
    float shape = 1.0 - length(vec2(p.x * 1.25, (p.y + 0.15) * 0.8 + (p.y > 0.0 ? p.y * p.y * 0.4 : 0.0)));
    float f = smoothstep(0.0, 0.5, shape + (n - 0.55) * 0.7);
    float edge = f * (1.0 - smoothstep(0.35, 0.95, shape + (n - 0.5) * 0.3));
    vec3 c = uColor * (edge * 1.6 + f * 0.25) + vec3(1.0) * pow(edge, 3.0) * 0.6;
    gl_FragColor = vec4(c * uAmt, 1.0);
  }`;

function additive(vert: string, frag: string, col: THREE.Color): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: vert, fragmentShader: frag, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uColor: { value: col.clone() }, uAmt: { value: 0 }, uTime: { value: 0 }, uLen: { value: 1 } },
  });
}
function spriteMesh(frag: string, col: THREE.Color): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), additive(SPRITE_VERT, frag, col));
  m.frustumCulled = false; m.renderOrder = 7; m.visible = false;
  return m;
}

interface BeamFx { body: THREE.Mesh; muzzle: THREE.Mesh; head: THREE.Mesh; amt: number }
interface ShotFx { orb: THREE.Mesh; cage: THREE.LineSegments; tail: Strip; pts: THREE.Vector3[]; on: boolean }

const CUBE = (() => {
  // a cube's edges, and a grid on each face: the cage
  const v: number[] = [];
  const e = 0.5;
  for (const a of [-e, e]) for (const b of [-e, e]) { v.push(-e, a, b, e, a, b, a, -e, b, a, e, b, a, b, -e, a, b, e); }
  for (const t of [-0.17, 0.17]) for (const s of [-e, e]) {
    v.push(t, -e, s, t, e, s, -e, t, s, e, t, s); // front and back faces
    v.push(s, -e, t, s, e, t, s, t, -e, s, t, e); // sides
    v.push(-e, s, t, e, s, t, t, s, -e, t, s, e); // top and bottom
  }
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
})();

export class SkyFX {
  group = new THREE.Group();
  private beams: BeamFx[] = [];
  private shots: ShotFx[] = [];
  private auras: THREE.Mesh[] = [];
  private cages: THREE.LineSegments[] = [];
  private trails: { strip: Strip; pts: THREE.Vector3[]; amt: number }[] = [];
  private clash: THREE.Mesh;
  hues: THREE.Color[] = [new THREE.Color(1, 1, 1), new THREE.Color(1, 1, 1)];

  constructor() {
    for (let i = 0; i < 2; i++) {
      const body = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 18, 1, true).translate(0, 0.5, 0), additive(BEAM_VERT, BEAM_FRAG, new THREE.Color()));
      body.frustumCulled = false; body.renderOrder = 6; body.visible = false;
      const muzzle = spriteMesh(FLARE_FRAG, new THREE.Color()), head = spriteMesh(FLARE_FRAG, new THREE.Color());
      this.group.add(body, muzzle, head);
      this.beams.push({ body, muzzle, head, amt: 0 });
      const aura = spriteMesh(AURA_FRAG, new THREE.Color());
      aura.renderOrder = 4;
      this.group.add(aura); this.auras.push(aura);
      const cage = new THREE.LineSegments(CUBE, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      cage.visible = false; cage.frustumCulled = false;
      this.group.add(cage); this.cages.push(cage);
      const strip = new Strip(20, new THREE.Color(), 0.7);
      strip.mesh.visible = false;
      this.group.add(strip.mesh);
      this.trails.push({ strip, pts: Array.from({ length: 20 }, () => new THREE.Vector3()), amt: 0 });
    }
    for (let i = 0; i < 8; i++) {
      const orb = spriteMesh(FLARE_FRAG, new THREE.Color());
      const cage = new THREE.LineSegments(CUBE, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      cage.visible = false; cage.frustumCulled = false;
      const tail = new Strip(10, new THREE.Color(), 0.9);
      tail.mesh.visible = false;
      this.group.add(orb, cage, tail.mesh);
      this.shots.push({ orb, cage, tail, pts: Array.from({ length: 10 }, () => new THREE.Vector3()), on: false });
    }
    this.clash = spriteMesh(FLARE_FRAG, new THREE.Color(1, 1, 1));
    this.group.add(this.clash);
  }

  setHues(a: THREE.Color, b: THREE.Color): void {
    this.hues[0].copy(a); this.hues[1].copy(b);
    for (let i = 0; i < 2; i++) {
      const c = this.hues[i];
      const hot = c.clone().lerp(new THREE.Color(1, 1, 1), 0.35);
      (this.beams[i].body.material as THREE.ShaderMaterial).uniforms.uColor.value.copy(hot).multiplyScalar(1.4);
      (this.beams[i].muzzle.material as THREE.ShaderMaterial).uniforms.uColor.value.copy(hot).multiplyScalar(2);
      (this.beams[i].head.material as THREE.ShaderMaterial).uniforms.uColor.value.copy(hot).multiplyScalar(2);
      (this.auras[i].material as THREE.ShaderMaterial).uniforms.uColor.value.copy(hot).multiplyScalar(1.3);
      (this.cages[i].material as THREE.LineBasicMaterial).color.copy(hot).multiplyScalar(2.2);
      (this.trails[i].strip.mat.uniforms.uColor.value as THREE.Color).copy(c).multiplyScalar(1.8);
    }
  }

  hideAll(): void {
    for (const b of this.beams) { b.body.visible = b.muzzle.visible = b.head.visible = false; b.amt = 0; }
    for (const s of this.shots) { s.orb.visible = s.cage.visible = s.tail.mesh.visible = false; s.on = false; }
    for (const a of this.auras) a.visible = false;
    for (const c of this.cages) c.visible = false;
    for (const t of this.trails) { t.strip.mesh.visible = false; t.amt = 0; }
    this.clash.visible = false;
  }

  /** chests: where each fighter is drawn; hands: where a beam leaves from */
  update(dt: number, time: number, m: SkyMatch, alpha: number, chests: THREE.Vector3[], hands: THREE.Vector3[], speeds: number[], cam: THREE.Camera): void {
    const camPos = (cam as THREE.PerspectiveCamera).position;
    const clashing = m.f[0].st === SST.CLASH && m.f[1].st === SST.CLASH;
    const clashAt = _a.copy(chests[0]).lerp(chests[1], 0.5 + m.clashPush * 0.45);
    for (let i = 0; i < 2; i++) {
      const f = m.f[i], b = this.beams[i];
      // ---------------------------------------------------------------- the beam
      const live = (f.st === SST.ATTACK && f.beamLen > 0) || clashing;
      b.amt += ((live ? 1 : 0) - b.amt) * Math.min(1, dt * (live ? 30 : 8));
      const vis = b.amt > 0.02;
      b.body.visible = b.muzzle.visible = b.head.visible = vis;
      if (vis) {
        const from = _b.copy(hands[i]);
        const to = clashing ? _c.copy(clashAt) : _c.set(f.beamX + f.beamDX * f.beamLen, f.beamY + f.beamDY * f.beamLen, f.beamZ + f.beamDZ * f.beamLen);
        const dir = _d.subVectors(to, from);
        const L = Math.max(0.01, dir.length());
        dir.divideScalar(L);
        b.body.position.copy(from);
        b.body.quaternion.setFromUnitVectors(_up, dir);
        const r = 0.42 * b.amt * (1 + 0.08 * Math.sin(time * 60 + i)) * (clashing ? 1.25 : 1);
        b.body.scale.set(r, L, r);
        const bm = b.body.material as THREE.ShaderMaterial;
        bm.uniforms.uAmt.value = b.amt; bm.uniforms.uTime.value = time; bm.uniforms.uLen.value = L / 4;
        b.muzzle.position.copy(from); b.muzzle.scale.setScalar(1.6 * b.amt);
        b.head.position.copy(to); b.head.scale.setScalar((clashing ? 3.2 : 2.4) * b.amt * (1 + 0.15 * Math.sin(time * 40)));
        for (const s of [b.muzzle, b.head]) { const mm = s.material as THREE.ShaderMaterial; mm.uniforms.uAmt.value = b.amt; mm.uniforms.uTime.value = time; }
      }
      // ---------------------------------------------------------------- the charge's aura, a Burst's flare
      const aura = this.auras[i];
      const gather = f.st === SST.CHARGE || f.st === SST.BURST || (f.st === SST.ATTACK && f.move >= 0 && f.moveF > 0 && f.beamLen === 0 && f.moveHit === 0 && isBeamCharge(m, i));
      const am = aura.material as THREE.ShaderMaterial;
      am.uniforms.uAmt.value += ((gather ? (f.st === SST.BURST ? 1.6 : 1) : 0) - am.uniforms.uAmt.value) * Math.min(1, dt * 10);
      aura.visible = am.uniforms.uAmt.value > 0.02;
      if (aura.visible) { aura.position.copy(chests[i]).y += 0.1; aura.scale.set(2.1, 3.2, 1); am.uniforms.uTime.value = time + i * 7; }
      // ---------------------------------------------------------------- a caged fighter
      const cg = this.cages[i];
      cg.visible = f.st === SST.TRAPPED;
      if (cg.visible) {
        const k = Math.min(1, (54 - f.trapF) / 6);
        cg.position.copy(chests[i]);
        cg.scale.setScalar(2.6 * (1.6 - 0.6 * k));
        cg.rotation.set(time * 0.6, time * 0.9, 0);
        (cg.material as THREE.LineBasicMaterial).opacity = 0.6 + 0.4 * Math.sin(time * 30);
      }
      // ---------------------------------------------------------------- a ribbon of light behind fast flight
      const tr = this.trails[i];
      const fast = speeds[i] > 0.3 && f.st !== SST.VANISH && f.st !== SST.KO;
      tr.amt += ((fast ? Math.min(1, speeds[i]) : 0) - tr.amt) * Math.min(1, dt * 8);
      if (tr.amt > 0.02) {
        tr.pts.pop(); tr.pts.unshift(tr.pts[tr.pts.length - 1].clone().copy(chests[i]));
        if (tr.pts[1].distanceToSquared(chests[i]) > 64) for (const p of tr.pts) p.copy(chests[i]);
        tr.strip.build(tr.pts, (k) => 0.18 * (1 - k / 20), camPos);
        tr.strip.mat.uniforms.uAlpha.value = tr.amt * 0.7;
        tr.strip.mesh.visible = true;
      } else { tr.strip.mesh.visible = false; for (const p of tr.pts) p.copy(chests[i]); }
    }
    // ---------------------------------------------------------------- the clash's point
    this.clash.visible = clashing;
    if (clashing) {
      this.clash.position.copy(clashAt);
      this.clash.scale.setScalar(4.5 + Math.sin(time * 50) * 0.6);
      const cm = this.clash.material as THREE.ShaderMaterial;
      cm.uniforms.uAmt.value = 1.3; cm.uniforms.uTime.value = time;
    }
    // ---------------------------------------------------------------- blasts and cages in flight
    this.shots.forEach((s, j) => {
      const sh = m.shots[j];
      if (!sh) { s.orb.visible = s.cage.visible = s.tail.mesh.visible = false; s.on = false; return; }
      const p = _b.set(sh.x + sh.vx * (alpha - 1), sh.y + sh.vy * (alpha - 1), sh.z + sh.vz * (alpha - 1));
      if (!s.on) { for (const q of s.pts) q.copy(p); s.on = true; }
      const col = this.hues[sh.owner];
      if (sh.kind === 1) {
        s.orb.visible = false; s.cage.visible = true;
        s.cage.position.copy(p); s.cage.scale.setScalar(1.1); s.cage.rotation.set(time * 3, time * 4, time * 2);
        (s.cage.material as THREE.LineBasicMaterial).color.copy(col).lerp(_white, 0.3).multiplyScalar(2.4);
      } else {
        s.cage.visible = false; s.orb.visible = true;
        s.orb.position.copy(p); s.orb.scale.setScalar(1.1 + 0.15 * Math.sin(time * 70 + j));
        const om = s.orb.material as THREE.ShaderMaterial;
        om.uniforms.uColor.value.copy(col).lerp(_white, 0.3).multiplyScalar(2.2); om.uniforms.uAmt.value = 1; om.uniforms.uTime.value = time;
      }
      s.pts.pop(); s.pts.unshift(s.pts[s.pts.length - 1].copy(p));
      s.tail.build(s.pts, (k) => 0.22 * (1 - k / 10), camPos);
      (s.tail.mat.uniforms.uColor.value as THREE.Color).copy(col).multiplyScalar(2);
      s.tail.mat.uniforms.uAlpha.value = 0.8;
      s.tail.mesh.visible = true;
    });
  }
}

function isBeamCharge(m: SkyMatch, i: number): boolean {
  const f = m.f[i];
  return f.st === SST.ATTACK && f.moveF > 0 && f.beamLen === 0 && f.moveHit === 0 && !!BEAM_MOVES.has(f.move);
}
const BEAM_MOVES = new Set<number>();
export function registerBeamMoves(ids: number[]): void { for (const i of ids) BEAM_MOVES.add(i); }

const _up = new THREE.Vector3(0, 1, 0), _white = new THREE.Color(1, 1, 1);
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3();
