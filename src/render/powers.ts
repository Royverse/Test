// The Light, drawn: what a fighter's powers look like while they are out in the world, apart from her body.
//  - a Lantern Spark: an orb of her light with a comet's tail, lighting the wet roof as it flies
//  - a Stormcall: a ring of runes on the roof where the lightning will come down, tightening as it counts down
//  - afterimages: when she moves faster than a body should (a dash, a slip, a Flashstep, the spinning backfist,
//    STRIKELIGHT), copies of her pose stay behind for a moment, in her colour
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { ST, type Fighter, type Match } from '../sim/types';
import { TUNE } from '../sim/match';
import { moveOf } from '../fighters';
import { SPRITE_VERT, Strip, type FighterView } from './fighter';
import type { FX } from './fx';
import type { Stage } from './stage';

const WHITE = new THREE.Color(1, 1, 1);

// ---------------------------------------------------------------- the Spark's orb: a white core, her colour around it, rays that turn
const ORB_FRAG = /* glsl */ `uniform vec3 uColor; uniform float uAmt; uniform float uTime; varying vec2 vUv;
  void main(){
    vec2 p = vUv * 2.0 - 1.0; float d = length(p); float a = atan(p.y, p.x);
    float rays = pow(max(0.0, sin(a * 5.0 + uTime * 9.0)), 6.0) + pow(max(0.0, sin(a * 3.0 - uTime * 6.0 + 1.3)), 8.0) * 0.8;
    float halo = exp(-d * d * 7.0);
    float core = smoothstep(0.26, 0.0, d);
    vec3 c = uColor * (halo * 1.3 + rays * exp(-d * 3.2) * 0.9) + vec3(1.0) * core * 3.0;
    gl_FragColor = vec4(c * uAmt, 1.0);
  }`;

// ---------------------------------------------------------------- the Stormcall's ring, flat on the roof
const RUNE_VERT = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const RUNE_FRAG = /* glsl */ `uniform vec3 uColor; uniform float uK; uniform float uTime; uniform float uAmt; varying vec2 vUv;
  float hash(float x){ return fract(sin(x * 91.7) * 43758.5453); }
  void main(){
    vec2 p = vUv * 2.0 - 1.0; float d = length(p); float a = atan(p.y, p.x);
    // the outer ring, and a second one closing in on it as the count runs down
    float outer = smoothstep(0.035, 0.0, abs(d - 0.92));
    float inner = smoothstep(0.03, 0.0, abs(d - mix(0.2, 0.9, uK)));
    // runes: broken dashes between the rings that turn
    float seg = floor((a + uTime * 0.9) / 6.2832 * 18.0);
    float dash = step(0.35, hash(seg)) * smoothstep(0.03, 0.0, abs(d - 0.78)) * step(0.5, fract((a + uTime * 0.9) / 6.2832 * 18.0) + 0.3);
    // the cross-hair at the middle, where it strikes
    float cross = (smoothstep(0.02, 0.0, abs(p.x)) + smoothstep(0.02, 0.0, abs(p.y))) * smoothstep(0.35, 0.0, d);
    float fill = smoothstep(0.95, 0.0, d) * (0.08 + uK * uK * 0.35);
    float flick = 0.85 + 0.15 * sin(uTime * 40.0 + d * 12.0);
    float v = (outer * 1.4 + inner * 1.1 + dash * 0.9 + cross * 0.6 + fill) * flick * step(d, 1.0);
    gl_FragColor = vec4(uColor * v * uAmt * (1.1 + uK * 1.6), 1.0);
  }`;
// a pillar of faint light over it, from the clouds
const PILLAR_FRAG = /* glsl */ `uniform vec3 uColor; uniform float uAmt; uniform float uTime; varying vec2 vUv;
  void main(){
    float x = abs(vUv.x * 2.0 - 1.0);
    float core = exp(-x * x * 18.0);
    float flow = 0.7 + 0.3 * sin(vUv.y * 40.0 + uTime * 18.0);
    float fade = smoothstep(0.0, 0.08, vUv.y) * smoothstep(1.0, 0.4, vUv.y);
    gl_FragColor = vec4(uColor * core * flow * fade * uAmt, 1.0);
  }`;
const PILLAR_VERT = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv;
  // a camera-facing (about Y) quad, its foot on the roof
  vec4 w = modelMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  vec3 toCam = cameraPosition - w.xyz; toCam.y = 0.0; toCam = normalize(toCam);
  vec3 side = vec3(toCam.z, 0.0, -toCam.x);
  float sx = length(modelMatrix[0].xyz), sy = length(modelMatrix[1].xyz);
  vec3 pos = w.xyz + side * position.x * sx + vec3(0.0, (position.y + 0.5) * sy, 0.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(pos, 1.0); }`;

// ---------------------------------------------------------------- afterimages: a skinned copy in additive light, rim-lit
const GHOST_VERT = /* glsl */ `
  #include <common>
  #include <skinning_pars_vertex>
  varying vec3 vN; varying vec3 vV;
  void main(){
    #include <beginnormal_vertex>
    #include <skinbase_vertex>
    #include <skinnormal_vertex>
    #include <begin_vertex>
    #include <skinning_vertex>
    vec4 mv = modelViewMatrix * vec4(transformed, 1.0);
    vN = normalize(normalMatrix * objectNormal);
    vV = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }`;
const GHOST_FRAG = /* glsl */ `uniform vec3 uColor; uniform float uAlpha; varying vec3 vN; varying vec3 vV;
  void main(){
    float r = 1.0 - abs(dot(normalize(vN), normalize(vV)));
    float rim = pow(r, 2.2);
    gl_FragColor = vec4(uColor * (0.06 + rim * 1.5) * uAlpha, 1.0);
  }`;

interface Ghost { root: THREE.Group; body: THREE.Object3D; bones: THREE.Bone[]; mat: THREE.ShaderMaterial; t: number; life: number; peak: number }

class Afterimages {
  private ghosts: Ghost[] = [];
  private srcBones: THREE.Bone[] = [];
  private next = 0;
  private every = 0;
  group = new THREE.Group();

  constructor(private view: FighterView, scene: THREE.Object3D, n: number) {
    view.body.traverse((o) => { if ((o as THREE.Bone).isBone) this.srcBones.push(o as THREE.Bone); });
    for (let i = 0; i < n; i++) {
      const body = cloneSkinned(scene);
      const mat = new THREE.ShaderMaterial({ vertexShader: GHOST_VERT, fragmentShader: GHOST_FRAG, transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending, uniforms: { uColor: { value: view.hue.clone().lerp(WHITE, 0.25).multiplyScalar(1.4) }, uAlpha: { value: 0 } } });
      const bones: THREE.Bone[] = [];
      body.traverse((o) => {
        if ((o as THREE.Bone).isBone) bones.push(o as THREE.Bone);
        const sk = o as THREE.SkinnedMesh;
        if (sk.isSkinnedMesh) { sk.material = mat; sk.frustumCulled = false; sk.renderOrder = 4; }
        else if ((o as THREE.Mesh).isMesh) o.visible = false;
      });
      const root = new THREE.Group();
      root.add(body);
      root.visible = false;
      this.group.add(root);
      this.ghosts.push({ root, body, bones, mat, t: 1, life: 0.25, peak: 0.6 });
    }
  }

  warm(on: boolean): void { for (const g of this.ghosts) g.root.visible = on; }

  /** leave a copy of her pose where she is now */
  snap(peak: number, life: number): void {
    if (!this.ghosts.length) return;
    const g = this.ghosts[this.next];
    this.next = (this.next + 1) % this.ghosts.length;
    const v = this.view;
    g.root.position.copy(v.root.position); g.root.rotation.copy(v.root.rotation); g.root.scale.copy(v.root.scale);
    g.body.position.copy(v.body.position); g.body.rotation.copy(v.body.rotation);
    const n = Math.min(g.bones.length, this.srcBones.length);
    for (let i = 0; i < n; i++) {
      const a = this.srcBones[i], b = g.bones[i];
      b.position.copy(a.position); b.quaternion.copy(a.quaternion); b.scale.copy(a.scale);
    }
    g.root.updateMatrixWorld(true);
    g.t = 0; g.life = life; g.peak = peak;
    g.root.visible = true;
  }

  /** while she is moving fast, a copy every `gap` seconds */
  trail(dt: number, on: boolean, gap: number, peak: number, life: number): void {
    this.every -= dt;
    if (on && this.every <= 0) { this.snap(peak, life); this.every = gap; }
    if (!on) this.every = 0;
  }

  update(dt: number): void {
    for (const g of this.ghosts) {
      if (!g.root.visible) continue;
      g.t += dt / g.life;
      if (g.t >= 1) { g.root.visible = false; continue; }
      g.mat.uniforms.uAlpha.value = g.peak * (1 - g.t) * (1 - g.t);
    }
  }
}

/** the powers of one fighter, as the world sees them */
export class PowerView {
  orb: THREE.Mesh;
  private orbTail: Strip;
  private tailPts: { p: THREE.Vector3; t: number }[] = [];
  private orbAmt = 0;
  private orbPos = new THREE.Vector3();
  rune: THREE.Mesh;
  pillar: THREE.Mesh;
  private stormAmt = 0;
  after: Afterimages;
  private hue: THREE.Color;
  private hot: THREE.Color;
  /** a Flashstep's vanish point, for the bolt to where she reappears */
  vanishAt = new THREE.Vector3();
  private dashSpray = 0;

  get id(): number { return this.view.id; }

  constructor(private view: FighterView, scene: THREE.Object3D, ghosts: number) {
    this.hue = view.hue.clone();
    this.hot = view.hue.clone().lerp(WHITE, 0.45);
    this.orb = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
      vertexShader: SPRITE_VERT, fragmentShader: ORB_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uColor: { value: this.hot.clone().multiplyScalar(1.6) }, uAmt: { value: 0 }, uTime: { value: 0 } },
    }));
    this.orb.frustumCulled = false; this.orb.renderOrder = 8; this.orb.visible = false;
    this.orbTail = new Strip(18, this.hot.clone().multiplyScalar(2.4), 1.4);
    this.orbTail.mesh.visible = false;
    this.rune = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
      vertexShader: RUNE_VERT, fragmentShader: RUNE_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uColor: { value: this.hot.clone().multiplyScalar(1.5) }, uK: { value: 0 }, uTime: { value: 0 }, uAmt: { value: 0 } },
    }));
    this.rune.rotation.x = -Math.PI / 2;
    this.rune.frustumCulled = false; this.rune.renderOrder = 3; this.rune.visible = false;
    this.pillar = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
      vertexShader: PILLAR_VERT, fragmentShader: PILLAR_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uColor: { value: this.hot.clone() }, uAmt: { value: 0 }, uTime: { value: 0 } },
    }));
    this.pillar.frustumCulled = false; this.pillar.renderOrder = 4; this.pillar.visible = false;
    this.after = new Afterimages(view, scene, ghosts);
  }

  /** show everything once so the renderer compiles its shaders before the fight, not at the first Spark */
  warm(on: boolean): void {
    for (const o of [this.orb, this.orbTail.mesh, this.rune, this.pillar]) o.visible = on;
    this.after.warm(on);
  }

  objects(): THREE.Object3D[] { return [this.orb, this.orbTail.mesh, this.rune, this.pillar, this.after.group]; }

  update(dt: number, time: number, m: Match, f: Fighter, alpha: number, cam: THREE.Camera, fx: FX, stage: Stage): void {
    const camPos = (cam as THREE.PerspectiveCamera).position;
    const frozen = m.hitstop > 0;
    const a = frozen ? 0 : alpha;
    // ---------------------------------------------------------------- the Spark
    if (f.sparkF > 0) {
      const x = f.sparkX + f.sparkDX * TUNE.sparkV * a, z = f.sparkZ + f.sparkDZ * TUNE.sparkV * a;
      const bob = Math.sin(time * 14) * 0.03;
      this.orbPos.set(x, 1.22 + bob, z);
      this.orbAmt = Math.min(1, this.orbAmt + dt * 18);
      this.tailPts.unshift({ p: this.orbPos.clone(), t: time });
      if (dt > 0 && Math.random() < 0.85) {
        const v = new THREE.Vector3(-f.sparkDX * 1.2 + (Math.random() - 0.5) * 1.2, (Math.random() - 0.3) * 1.2, -f.sparkDZ * 1.2 + (Math.random() - 0.5) * 1.2);
        fx.ember(this.orbPos, v, new THREE.Color().copy(this.hot).multiplyScalar(2 + Math.random() * 2), 0.01, 0.25 + Math.random() * 0.2, 2, 1.5);
      }
      stage.lamp(this, x, 1.1, z, this.hue, 2.4, 2.4);
    } else this.orbAmt = Math.max(0, this.orbAmt - dt * 12);
    while (this.tailPts.length > 18) this.tailPts.pop();
    while (this.tailPts.length && time - this.tailPts[this.tailPts.length - 1].t > 0.16) this.tailPts.pop();
    const om = this.orb.material as THREE.ShaderMaterial;
    om.uniforms.uAmt.value = this.orbAmt;
    om.uniforms.uTime.value = time;
    this.orb.visible = this.orbAmt > 0.01;
    if (this.orb.visible) {
      this.orb.position.copy(this.orbPos);
      const s = 0.55 + Math.sin(time * 31) * 0.04;
      this.orb.scale.set(s, s, 1);
    }
    if (this.tailPts.length >= 2 && this.orbAmt > 0.01) {
      this.orbTail.build(this.tailPts.map((q) => q.p), (i) => 0.24 * (1 - i / 18), camPos);
      this.orbTail.mat.uniforms.uAlpha.value = this.orbAmt;
      this.orbTail.mesh.visible = true;
    } else this.orbTail.mesh.visible = false;

    // ---------------------------------------------------------------- the Stormcall
    const rm = this.rune.material as THREE.ShaderMaterial, pm = this.pillar.material as THREE.ShaderMaterial;
    if (f.stormF > 0) {
      const k = 1 - (f.stormF - a) / TUNE.stormDelay;
      this.stormAmt = Math.min(1, this.stormAmt + dt * 10);
      rm.uniforms.uK.value = Math.max(0, Math.min(1, k));
      this.rune.position.set(f.stormX, 0.015, f.stormZ);
      const s = TUNE.stormR * 2;
      this.rune.scale.set(s, s, 1);
      this.pillar.position.set(f.stormX, 0, f.stormZ);
      this.pillar.scale.set(0.7 + k * 0.7, 18, 1);
      pm.uniforms.uAmt.value = 0.35 + k * k * 1.3;
      stage.lamp(this.rune, f.stormX, 0.4, f.stormZ, this.hot, 1.5 + k * 4, 2.2);
      // motes rise inside the ring, faster as the count runs out
      if (dt > 0 && Math.random() < 0.4 + k) {
        const r = Math.sqrt(Math.random()) * TUNE.stormR, an = Math.random() * Math.PI * 2;
        fx.ember(new THREE.Vector3(f.stormX + Math.cos(an) * r, 0.05, f.stormZ + Math.sin(an) * r), new THREE.Vector3(0, 1.5 + k * 3, 0),
          new THREE.Color().copy(this.hot).multiplyScalar(2.2), 0.009, 0.4, 0.5, 0);
      }
      // the last few frames: the leader, a thin crackle feeling down from the clouds
      if (f.stormF <= 6 && dt > 0 && Math.random() < 0.5) {
        fx.bolt(new THREE.Vector3(f.stormX + (Math.random() - 0.5) * 0.6, 14, f.stormZ + (Math.random() - 0.5) * 0.6),
          new THREE.Vector3(f.stormX, 3 + Math.random() * 4, f.stormZ), this.hot, 0.08, 0.03);
      }
    } else this.stormAmt = Math.max(0, this.stormAmt - dt * 6);
    rm.uniforms.uTime.value = time; rm.uniforms.uAmt.value = this.stormAmt;
    pm.uniforms.uTime.value = time;
    if (f.stormF <= 0) pm.uniforms.uAmt.value *= Math.max(0, 1 - dt * 8);
    this.rune.visible = this.stormAmt > 0.01;
    this.pillar.visible = this.rune.visible && pm.uniforms.uAmt.value > 0.01;

    // ---------------------------------------------------------------- afterimages and the spray behind a dash
    const mv = f.st === ST.ATTACK && f.move >= 0 ? moveOf(f.char, f.move) : null;
    const dashing = f.st === ST.DASH || f.st === ST.BACKDASH;
    const fastMove = !!mv && (mv.kind === 'super' || (mv.spin ?? 0) > 0 || (mv.weight === 'heavy' && mv.advance > 0.5)) &&
      f.moveF >= Math.max(0, mv.startup - 6) && f.moveF < mv.startup + mv.active + 2;
    const fast = dashing || f.st === ST.SLIP || fastMove || (f.st === ST.FLASH && f.stF < TUNE.flashVanish);
    if (dt > 0) this.after.trail(dt, fast, dashing ? 0.035 : 0.05, mv?.kind === 'super' ? 0.9 : 0.5, dashing || f.st === ST.SLIP ? 0.2 : 0.28);
    this.after.update(dt);
    if (dashing && dt > 0) {
      this.dashSpray -= dt;
      if (this.dashSpray <= 0) {
        this.dashSpray = 0.02;
        const back = f.st === ST.DASH ? -1 : 1;
        for (const p of this.view.feetWorld) {
          if (p.y > 0.2) continue;
          const v = new THREE.Vector3(m.ax * f.facing * back * (1 + Math.random() * 1.5) + (Math.random() - 0.5), 0.8 + Math.random() * 1.6, m.az * f.facing * back * (1 + Math.random() * 1.5) + (Math.random() - 0.5));
          fx.ember(new THREE.Vector3(p.x, 0.03, p.z), v, new THREE.Color(0.5, 0.58, 0.78), 0.008, 0.35, 1, 9.8);
        }
      }
    }
  }
}

