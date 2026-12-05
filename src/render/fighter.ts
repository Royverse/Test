// One fighter on screen: the skinned body, its obsidian-and-light material, the ribbon from its mask, the trail of a
// strike, and the tell's shape cue. Driven every rendered frame from the sim through the animator.
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { LV, ST, type Fighter, type Match } from '../sim/types';
import { ROSTER } from '../fighters';
import { Rig, type RigData } from './rig';
import { Animator } from './anim';

export const LEVEL_COLOR: Record<number, THREE.Color> = {
  [LV.HIGH]: new THREE.Color(0.2, 0.85, 1.0),
  [LV.MID]: new THREE.Color(1.0, 0.22, 0.82),
  [LV.LOW]: new THREE.Color(1.0, 0.62, 0.12),
  [LV.OVERHEAD]: new THREE.Color(1.0, 1.0, 1.0),
  [LV.THROW]: new THREE.Color(0.55, 1.0, 0.3),
};

// ---------------------------------------------------------------- body material
function bodyMaterial(normal: THREE.Texture | null, masks: THREE.Texture | null, hue: THREE.Color): { mat: THREE.MeshPhysicalMaterial; u: Record<string, THREE.IUniform> } {
  const mat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0.014, 0.014, 0.02), roughness: 0.24, metalness: 0.0,
    clearcoat: 1.0, clearcoatRoughness: 0.07, envMapIntensity: 1.25, specularIntensity: 1.0,
    normalMap: normal ?? undefined, normalScale: new THREE.Vector2(1, 1),
    aoMap: masks ?? undefined, aoMapIntensity: 1.0,
  });
  const u: Record<string, THREE.IUniform> = {
    tMasks: { value: masks }, uHue: { value: hue.clone() }, uVein: { value: 1.6 }, uRim: { value: 0.5 },
    uTellPos: { value: new THREE.Vector3() }, uTellCol: { value: new THREE.Color() }, uTellAmt: { value: 0 }, uTellR: { value: 0.35 },
    uCrack: { value: 0 }, uCrackCol: { value: new THREE.Color(1.0, 0.75, 0.55) }, uFlash: { value: 0 }, uFlashCol: { value: new THREE.Color(1, 1, 1) },
    uTime: { value: 0 }, uLife: { value: 1 },
  };
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSlW; varying vec3 vSlO;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvSlW = (modelMatrix * vec4(transformed, 1.0)).xyz; vSlO = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vSlW; varying vec3 vSlO;
        uniform sampler2D tMasks; uniform vec3 uHue; uniform float uVein; uniform float uRim;
        uniform vec3 uTellPos; uniform vec3 uTellCol; uniform float uTellAmt; uniform float uTellR;
        uniform float uCrack; uniform vec3 uCrackCol; uniform float uFlash; uniform vec3 uFlashCol; uniform float uTime; uniform float uLife;
        float slHash(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        #ifdef USE_AOMAP
        vec4 slM = texture2D(tMasks, vAoMapUv);
        #else
        vec4 slM = vec4(1.0, 0.0, 0.0, 1.0);
        #endif
        float vein = slM.g, crack = slM.b;
        // the veins pulse slowly, a wave running up the body
        float pulse = 0.75 + 0.25 * sin(uTime * 2.4 - vSlO.y * 6.0);
        vec3 slE = uHue * vein * uVein * pulse * uLife;
        // the tell: the striking limb lights in its level's colour
        float td = length(vSlW - uTellPos);
        float tk = uTellAmt * smoothstep(uTellR, uTellR * 0.25, td);
        slE += uTellCol * (vein * 5.0 + 0.6) * tk;
        // damage: cracks open across the body as health falls, white-hot at their core
        float reveal = step(slHash(floor(vSlO * 9.0)), uCrack);
        slE += uCrackCol * crack * reveal * 3.5 * (0.6 + 0.4 * sin(uTime * 5.0 + vSlO.x * 20.0));
        // rim: a thin edge of her own light, so a dark body still reads against a dark sky
        float fr = pow(1.0 - clamp(dot(normalize(vNormal), normalize(vViewPosition)), 0.0, 1.0), 3.0);
        slE += uHue * fr * uRim * uLife;
        slE += uFlashCol * uFlash;
        totalEmissiveRadiance += slE;`);
  };
  mat.customProgramCacheKey = () => 'sl-body';
  return { mat, u };
}

// ---------------------------------------------------------------- ribbon / trail strip
const STRIP_VERT = /* glsl */ `
  attribute float aT; attribute float aSide; varying float vT; varying float vSide;
  void main(){ vT = aT; vSide = aSide; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`;
const STRIP_FRAG = /* glsl */ `
  uniform vec3 uColor; uniform float uAlpha; uniform float uCore; varying float vT; varying float vSide;
  void main(){
    float edge = 1.0 - abs(vSide);
    float a = smoothstep(0.0, 0.7, edge) * (1.0 - vT) * uAlpha;
    vec3 c = uColor * a + vec3(1.0) * pow(edge, 6.0) * (1.0 - vT) * uCore * uAlpha;
    gl_FragColor = vec4(c, 1.0);
  }`;

class Strip {
  mesh: THREE.Mesh;
  pos: Float32Array;
  mat: THREE.ShaderMaterial;
  constructor(public n: number, color: THREE.Color, core = 0.6) {
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(n * 2 * 3);
    const t = new Float32Array(n * 2), side = new Float32Array(n * 2);
    const idx: number[] = [];
    for (let i = 0; i < n; i++) {
      t[i * 2] = t[i * 2 + 1] = i / (n - 1);
      side[i * 2] = -1; side[i * 2 + 1] = 1;
      if (i < n - 1) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aT', new THREE.BufferAttribute(t, 1));
    g.setAttribute('aSide', new THREE.BufferAttribute(side, 1));
    g.setIndex(idx);
    this.mat = new THREE.ShaderMaterial({ vertexShader: STRIP_VERT, fragmentShader: STRIP_FRAG, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uColor: { value: color.clone() }, uAlpha: { value: 1 }, uCore: { value: core } } });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
  }
  /** points (world), widths per point, camera position: build a camera-facing ribbon */
  build(pts: THREE.Vector3[], width: (i: number) => number, cam: THREE.Vector3): void {
    const n = this.n, P = this.pos;
    const t = new THREE.Vector3(), v = new THREE.Vector3(), s = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const p = pts[Math.min(i, pts.length - 1)];
      const a = pts[Math.max(0, Math.min(i - 1, pts.length - 1))], b = pts[Math.min(i + 1, pts.length - 1)];
      t.subVectors(b, a); if (t.lengthSq() < 1e-10) t.set(0, 1, 0);
      v.subVectors(cam, p);
      s.crossVectors(t, v).normalize().multiplyScalar(width(i) * 0.5);
      P[i * 6] = p.x - s.x; P[i * 6 + 1] = p.y - s.y; P[i * 6 + 2] = p.z - s.z;
      P[i * 6 + 3] = p.x + s.x; P[i * 6 + 4] = p.y + s.y; P[i * 6 + 5] = p.z + s.z;
    }
    (this.mesh.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
  }
}

// ---------------------------------------------------------------- tell glyph
const GLYPH_FRAG = /* glsl */ `
  uniform vec3 uColor; uniform float uShape; uniform float uAmt; uniform float uFlash; varying vec2 vUv;
  float seg(vec2 p, vec2 a, vec2 b){ vec2 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h); }
  void main(){
    vec2 p = vUv * 2.0 - 1.0;
    float d;
    // the shapes match the colours for anyone who can't tell them apart: high a triangle, mid a dot, low a chevron,
    // overhead a diamond, a grab an open claw
    if (uShape < 0.5) d = min(min(seg(p, vec2(-0.62, -0.42), vec2(0.0, 0.6)), seg(p, vec2(0.0, 0.6), vec2(0.62, -0.42))),
                              seg(p, vec2(0.62, -0.42), vec2(-0.62, -0.42)));                                                 // high: triangle
    else if (uShape < 1.5) d = max(0.0, length(p) - 0.3);                                                                   // mid: dot
    else if (uShape < 2.5) d = min(seg(p, vec2(-0.6, 0.25), vec2(0.0, -0.4)), seg(p, vec2(0.0, -0.4), vec2(0.6, 0.25)));    // low: chevron
    else if (uShape < 3.5) d = abs(abs(p.x) + abs(p.y) - 0.58);                                                              // overhead: diamond
    else d = abs(length(p) - 0.5) + step(0.0, p.x) * step(abs(p.y), 0.3) * 0.5;                                              // throw: claw
    float line = smoothstep(0.13, 0.05, d);
    float glow = smoothstep(0.6, 0.0, d) * 0.35;
    vec3 c = uColor * (line * 2.2 + glow) + vec3(1.0) * line * uFlash;
    gl_FragColor = vec4(c * uAmt, 1.0);
  }`;

export interface FighterAssets { scene: THREE.Object3D; rig: RigData }

export class FighterView {
  root = new THREE.Group();
  body: THREE.Object3D;
  skinned: THREE.SkinnedMesh;
  rig: Rig;
  anim = new Animator();
  u: Record<string, THREE.IUniform>;
  ribbon: Strip | null = null;
  private ribbonPts: THREE.Vector3[] = [];
  private ribbonPrev: THREE.Vector3[] = [];
  trail: Strip;
  private trailPts: { p: THREE.Vector3; t: number }[] = [];
  glyph: THREE.Mesh;
  hue: THREE.Color;
  private yaw = 0;
  private yawInit = false;
  private flash = 0;
  /** world positions other systems want: the striking point, feet, chest */
  tipWorld = new THREE.Vector3();
  chestWorld = new THREE.Vector3();
  feetWorld = [new THREE.Vector3(), new THREE.Vector3()];
  tellLevel = -1;
  tellAmt = 0;
  private prevX = 0; private prevZ = 0; private curX = 0; private curZ = 0;
  private mirror = 1;

  constructor(assets: FighterAssets, public id: number, hue: THREE.Color, normal: THREE.Texture | null, masks: THREE.Texture | null, ribbon: boolean) {
    this.hue = hue.clone();
    this.body = cloneSkinned(assets.scene);
    let sk: THREE.SkinnedMesh | null = null;
    this.body.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) sk = o as THREE.SkinnedMesh; });
    if (!sk) throw new Error('fighter: no skinned mesh');
    this.skinned = sk;
    const { mat, u } = bodyMaterial(normal, masks, hue);
    this.u = u;
    (this.skinned as THREE.SkinnedMesh).material = mat;
    this.skinned.frustumCulled = false;
    this.root.add(this.body);
    this.rig = new Rig(this.body, assets.rig);
    if (ribbon) {
      this.ribbon = new Strip(16, hue.clone().multiplyScalar(1.6), 0.35);
      for (let i = 0; i < 16; i++) { this.ribbonPts.push(new THREE.Vector3()); this.ribbonPrev.push(new THREE.Vector3()); }
    }
    this.trail = new Strip(14, new THREE.Color(1, 1, 1), 1.2);
    this.glyph = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
      vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; vec4 c = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0); c.xy += position.xy * vec2(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz)); gl_Position = projectionMatrix * c; }`,
      fragmentShader: GLYPH_FRAG, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
      uniforms: { uColor: { value: new THREE.Color() }, uShape: { value: 0 }, uAmt: { value: 0 }, uFlash: { value: 0 } },
    }));
    this.glyph.frustumCulled = false;
    this.glyph.renderOrder = 10;
  }

  /** the things to add to the scene */
  objects(): THREE.Object3D[] {
    const o: THREE.Object3D[] = [this.root, this.trail.mesh, this.glyph];
    if (this.ribbon) o.push(this.ribbon.mesh);
    return o;
  }

  /** remember where the sim had this fighter before its next step (for interpolation) */
  beforeStep(f: Fighter): void { this.prevX = f.px; this.prevZ = f.pz; }
  afterStep(f: Fighter): void { this.curX = f.px; this.curZ = f.pz; }

  hit(power: number, level: number, blocked: boolean): void {
    this.anim.impact(power, level, blocked);
    if (!blocked) this.flash = Math.max(this.flash, 0.5 + power * 0.8);
  }

  private toModel = (v: THREE.Vector3): THREE.Vector3 => {
    v.sub(this.root.position).applyAxisAngle(_up, -this.yaw);
    v.x *= this.mirror;
    return v;
  };
  private toWorld = (v: THREE.Vector3): THREE.Vector3 => {
    v.x *= this.mirror;
    return v.applyAxisAngle(_up, this.yaw).add(this.root.position);
  };

  update(dt: number, time: number, m: Match, f: Fighter, o: Fighter, alpha: number, cam: THREE.Camera): void {
    const frozen = m.hitstop > 0;
    const a = frozen ? 1 : alpha;
    const jump = Math.hypot(this.curX - this.prevX, this.curZ - this.prevZ) > 1;
    const x = jump ? f.px : this.prevX + (this.curX - this.prevX) * a;
    const z = jump ? f.pz : this.prevZ + (this.curZ - this.prevZ) * a;
    // facing: toward the opponent along the axis, turned smoothly; whoever faces screen-left is mirrored
    const tx = m.ax * f.facing, tz = m.az * f.facing;
    const target = Math.atan2(tx, tz);
    if (!this.yawInit) { this.yaw = target; this.yawInit = true; }
    let d = target - this.yaw;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    this.yaw += d * Math.min(1, dt * 18);
    this.mirror = f.facing < 0 ? -1 : 1;
    this.root.position.set(x, 0, z);
    this.root.rotation.set(0, this.yaw, 0);
    this.root.scale.set(this.mirror, 1, 1);
    const out = this.anim.update(dt, time, m, f, o, alpha, frozen, this.toModel, this.toWorld);
    this.body.position.copy(out.rootOffset);
    this.body.rotation.y = out.rootYaw;
    this.rig.apply(out.pose);
    this.body.updateMatrixWorld(true);

    const P = this.rig.P;
    const mw = this.body.matrixWorld;
    this.chestWorld.copy(P.chest).applyMatrix4(mw);
    this.feetWorld[0].copy(P['ankle.L']).applyMatrix4(mw);
    this.feetWorld[1].copy(P['ankle.R']).applyMatrix4(mw);
    // ---------------------------------------------------------------- material
    const u = this.u;
    u.uTime.value = time;
    const sk = out.strike;
    const limbJ = sk.limb === 'handL' ? 'handTip.L' : sk.limb === 'handR' ? 'handTip.R' : sk.limb === 'footL' ? 'toe.L' : sk.limb === 'footR' ? 'toe.R' : null;
    if (limbJ) this.tipWorld.copy(P[limbJ]).applyMatrix4(mw);
    const col = LEVEL_COLOR[sk.level] ?? LEVEL_COLOR[LV.MID];
    this.tellAmt += ((sk.tip ? sk.glow : 0) - this.tellAmt) * Math.min(1, dt * 30);
    this.tellLevel = sk.tip ? sk.level : this.tellLevel;
    (u.uTellPos.value as THREE.Vector3).copy(this.tipWorld);
    (u.uTellCol.value as THREE.Color).copy(col);
    u.uTellAmt.value = this.tellAmt;
    u.uTellR.value = sk.limb && sk.limb.startsWith('foot') ? 0.42 : 0.34;
    this.flash = Math.max(0, this.flash - dt * 7);
    u.uFlash.value = this.flash * 3;
    const def = ROSTER[f.char];
    u.uCrack.value = Math.min(1, Math.max(0, 1 - f.hp / def.hp) * 1.15);
    u.uLife.value = 1 - this.anim.ko * 0.85;
    u.uVein.value = 1.6 + (f.st === ST.ATTACK ? 0.3 : 0) + (f.chargeF > 0 ? Math.min(2, f.chargeF / 14) : 0);

    // ---------------------------------------------------------------- the strike's trail
    const camPos = (cam as THREE.PerspectiveCamera).position;
    if (sk.tip && sk.smear > 0.05 && limbJ) this.trailPts.unshift({ p: this.tipWorld.clone(), t: time });
    while (this.trailPts.length > 14) this.trailPts.pop();
    while (this.trailPts.length && time - this.trailPts[this.trailPts.length - 1].t > 0.14) this.trailPts.pop();
    if (this.trailPts.length >= 2) {
      this.trail.mesh.visible = true;
      const pts = this.trailPts.map((q) => q.p);
      const heavy = sk.stretch > 1.1;
      this.trail.build(pts, (i) => (heavy ? 0.2 : 0.13) * (1 - i / 14), camPos);
      (this.trail.mat.uniforms.uColor.value as THREE.Color).copy(col).multiplyScalar(2.5);
      this.trail.mat.uniforms.uAlpha.value = 1;
    } else this.trail.mesh.visible = false;

    // ---------------------------------------------------------------- the tell's glyph, above the coiling limb
    const gm = this.glyph.material as THREE.ShaderMaterial;
    if (sk.tip && sk.phase === 'startup') {
      const g = sk.glow;
      this.glyph.visible = true;
      this.glyph.position.copy(this.tipWorld).add(_tmp.set(0, 0.24, 0));
      const s = 0.16 + g * 0.1;
      this.glyph.scale.set(s, s, 1);
      gm.uniforms.uShape.value = sk.level;
      (gm.uniforms.uColor.value as THREE.Color).copy(col);
      gm.uniforms.uAmt.value = Math.min(1, g * 1.4);
      gm.uniforms.uFlash.value = g > 0.9 ? 1 : 0;
    } else {
      gm.uniforms.uAmt.value *= Math.max(0, 1 - dt * 14);
      this.glyph.visible = gm.uniforms.uAmt.value > 0.02;
    }

    // ---------------------------------------------------------------- the ribbon: Verlet, from the back of the mask
    if (this.ribbon) {
      const anchor = _tmp.copy(P.headTop).lerp(P.head, 0.35).add(_tmp2.set(0, 0, -0.09)).applyMatrix4(mw);
      const pts = this.ribbonPts, prev = this.ribbonPrev;
      if (pts[0].lengthSq() === 0) for (let i = 0; i < pts.length; i++) { pts[i].copy(anchor).y -= i * 0.06; prev[i].copy(pts[i]); }
      const seg = 0.045, g = -3.2 * dt * dt, drag = 0.06;
      const wind = _tmp2.set(Math.sin(time * 1.3 + this.id) * 0.6 + 0.4, 0, Math.cos(time * 0.9) * 0.4).multiplyScalar(dt * dt * 2.5);
      pts[0].copy(anchor); prev[0].copy(anchor);
      for (let i = 1; i < pts.length; i++) {
        const p = pts[i], q = prev[i];
        const vx = (p.x - q.x) * (1 - drag), vy = (p.y - q.y) * (1 - drag), vz = (p.z - q.z) * (1 - drag);
        q.copy(p);
        p.x += vx + wind.x; p.y += vy + g; p.z += vz + wind.z;
        if (p.y < 0.02) p.y = 0.02;
      }
      for (let k = 0; k < 3; k++) {
        for (let i = 1; i < pts.length; i++) {
          const a0 = pts[i - 1], b0 = pts[i];
          const dx = b0.x - a0.x, dy = b0.y - a0.y, dz = b0.z - a0.z;
          const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
          const c = (l - seg) / l;
          if (i === 1) { b0.x -= dx * c; b0.y -= dy * c; b0.z -= dz * c; }
          else { a0.x += dx * c * 0.5; a0.y += dy * c * 0.5; a0.z += dz * c * 0.5; b0.x -= dx * c * 0.5; b0.y -= dy * c * 0.5; b0.z -= dz * c * 0.5; }
        }
      }
      this.ribbon.build(pts, (i) => 0.045 * (1 - i / 16) + 0.008, camPos);
      this.ribbon.mat.uniforms.uAlpha.value = 0.55 * u.uLife.value;
    }
  }
}

const _up = new THREE.Vector3(0, 1, 0);
const _tmp = new THREE.Vector3();
const _tmp2 = new THREE.Vector3();
