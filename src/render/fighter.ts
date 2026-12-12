// One fighter on screen: the skinned body, its obsidian-and-light material, the ribbon from its mask, the trail of a
// strike, and the tell's shape cue. Driven every rendered frame from the sim through the animator.
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { LV, ST, type Fighter, type Match } from '../sim/types';
import { ROSTER, moveOf } from '../fighters';
import type { FighterArt } from '../fighters/types';
import { TUNE } from '../sim/match';
import { measureTorso, Rig, newPose, tightenHinges, windOutward, type Euler3, type Pose, type RigData } from './rig';
import { Animator, type AnimOut } from './anim';
import { Retarget } from './retarget';
import { subdivideSkinned } from './subdivide';
import { bakedMaterial } from './baked';
import { royEyeMaterial } from './roy_eye';
import { CEL_GLASS, CEL_PARS, addOutline, celKey, celUniforms, celVertex, enableDqs, headSphere, prepOutline } from './cel';

const TAU = Math.PI * 2;
const _sepV = new THREE.Vector3(), _pT = new THREE.Vector3(), _pS = new THREE.Vector3();
/** a model's skin with its hinges tightened, once per model however many views wear it */
const _hinged = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
const _sx = new THREE.Vector3(), _sv = new THREE.Vector3(), _m3 = new THREE.Matrix3(), _sm3 = new THREE.Matrix3();
const _cA = new THREE.Vector3(), _cB = new THREE.Vector3(), _cC = new THREE.Vector3(), _cD = new THREE.Vector3(), _cE = new THREE.Vector3(), _cF = new THREE.Vector3(), _cM = new THREE.Matrix4();

export const LEVEL_COLOR: Record<number, THREE.Color> = {
  [LV.HIGH]: new THREE.Color(0.2, 0.85, 1.0),
  [LV.MID]: new THREE.Color(1.0, 0.22, 0.82),
  [LV.LOW]: new THREE.Color(1.0, 0.62, 0.12),
  [LV.OVERHEAD]: new THREE.Color(1.0, 1.0, 1.0),
  [LV.THROW]: new THREE.Color(0.55, 1.0, 0.3),
};

// ---------------------------------------------------------------- body material
export function bodyMaterial(normal: THREE.Texture | null, masks: THREE.Texture | null, hue: THREE.Color, head?: { c: THREE.Vector3; r: number }): { mat: THREE.MeshPhysicalMaterial; u: Record<string, THREE.IUniform> } {
  const mat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0.006, 0.006, 0.009), roughness: 0.3, metalness: 0.0,
    clearcoat: 0.6, clearcoatRoughness: 0.1, envMapIntensity: 0.55, specularIntensity: 0.7,
    normalMap: normal ?? undefined, normalScale: new THREE.Vector2(1, 1),
    aoMap: masks ?? undefined, aoMapIntensity: 1.0,
  });
  const u: Record<string, THREE.IUniform> = {
    tMasks: { value: masks }, uHue: { value: hue.clone() }, uVein: { value: 1.6 }, uRim: { value: 0.5 },
    uTellPos: { value: new THREE.Vector3() }, uTellCol: { value: new THREE.Color() }, uTellAmt: { value: 0 }, uTellR: { value: 0.35 },
    uCrack: { value: 0 }, uCrackCol: { value: new THREE.Color(1.0, 0.75, 0.55) }, uFlash: { value: 0 }, uFlashCol: { value: new THREE.Color(1, 1, 1) },
    uTime: { value: 0 }, uLife: { value: 1 },
    uKindle: { value: 0 }, uGhost: { value: 0 }, uEye: { value: 1 }, uCore: { value: 1 },
  };
  celUniforms(u, 1.55, head);
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    celVertex(sh, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSlW; varying vec3 vSlO;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvSlW = (modelMatrix * vec4(transformed, 1.0)).xyz; vSlO = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        #ifdef USE_AOMAP
        vec4 slM = texture2D(tMasks, vAoMapUv);
        #else
        vec4 slM = vec4(1.0, 0.0, 0.0, 0.0);
        #endif
        // cloth (the masks' alpha): the hand and ankle wraps and the sash, matte and dark against the glass, wound in bands
        float slCloth = smoothstep(0.3, 0.7, slM.a);
        float slWeave = 0.7 + 0.3 * smoothstep(0.15, 0.85, abs(sin(vSlO.y * 190.0 + vSlO.x * 70.0 + vSlO.z * 40.0)));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.04, 0.037) * slWeave, slCloth);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.88, slCloth);`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        #ifdef USE_CLEARCOAT
        material.clearcoat *= 1.0 - slCloth;
        #endif`)
      .replace('#include <common>', `#include <common>
        varying vec3 vSlW; varying vec3 vSlO;
        uniform sampler2D tMasks; uniform vec3 uHue; uniform float uVein; uniform float uRim;
        uniform vec3 uTellPos; uniform vec3 uTellCol; uniform float uTellAmt; uniform float uTellR;
        uniform float uCrack; uniform vec3 uCrackCol; uniform float uFlash; uniform vec3 uFlashCol; uniform float uTime; uniform float uLife;
        uniform float uKindle; uniform float uGhost; uniform float uEye; uniform float uCore;
        ${CEL_PARS}
        float slHash(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
        float slNoise(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(slHash(i), slHash(i + vec3(1,0,0)), f.x), mix(slHash(i + vec3(0,1,0)), slHash(i + vec3(1,1,0)), f.x), f.y),
                     mix(mix(slHash(i + vec3(0,0,1)), slHash(i + vec3(1,0,1)), f.x), mix(slHash(i + vec3(0,1,1)), slHash(i + vec3(1,1,1)), f.x), f.y), f.z); }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float vein = slM.g, crack = slM.b;
        // Flashstep: the body comes apart into light from the edges of a noise, and comes back the same way
        float gn = slNoise(vSlO * 13.0) * 0.75 + slNoise(vSlO * 41.0) * 0.25;
        if (uGhost > 0.0 && gn < uGhost * 1.08) discard;
        vec3 hot = mix(uHue, vec3(1.0), 0.55);
        // the veins hold her Light: dark when she has none, a slow pulse running up her as it fills,
        // and at full Light (Kindled) a white-hot flicker, the storm trying to get out
        float pulse = 0.75 + 0.25 * sin(uTime * (2.4 + uKindle * 3.0) - vSlO.y * 6.0);
        float storm = uKindle > 0.99 ? 0.75 + 0.5 * step(0.62, slNoise(vec3(vSlO.y * 9.0, uTime * 14.0, vSlO.x * 9.0))) : 1.0;
        vec3 slE = mix(uHue, hot, uKindle * uKindle) * vein * uVein * pulse * storm * uLife;
        slE += hot * smoothstep(uGhost * 1.08 + 0.09, uGhost * 1.08, gn) * step(0.001, uGhost) * 9.0;
        // the lantern: the crystal in her chest, and her eyes
        vec3 cd = vSlO - vec3(0.0, 1.29, 0.12);
        slE += hot * exp(-dot(cd, cd) / 0.003) * 2.6 * uCore * uLife * pulse;
        vec3 ed = vec3(abs(vSlO.x) - 0.031, vSlO.y - 1.648, vSlO.z - 0.096);
        slE += vec3(1.0) * exp(-(ed.x * ed.x / 0.00035 + ed.y * ed.y / 0.00004 + ed.z * ed.z / 0.0006)) * 14.0 * uEye * uLife;
        // the tell: the striking limb lights in its level's colour
        float td = length(vSlW - uTellPos);
        float tk = uTellAmt * smoothstep(uTellR, uTellR * 0.25, td);
        slE += uTellCol * (vein * 5.0 + 0.6) * tk;
        // damage: cracks open across the body as health falls, white-hot at their core
        float reveal = step(slHash(floor(vSlO * 9.0)), uCrack);
        slE += uCrackCol * crack * reveal * 3.5 * (0.6 + 0.4 * sin(uTime * 5.0 + vSlO.x * 20.0));
        // rim: a thin edge of her own light, so a dark body still reads against a dark sky
        float fr = pow(1.0 - clamp(dot(normalize(vNormal), normalize(vViewPosition)), 0.0, 1.0), 3.5);
        slE += mix(uHue, vec3(1.0), 0.3) * fr * uRim * uLife * (1.0 - 0.6 * slCloth);
        slE += uFlashCol * uFlash;
        totalEmissiveRadiance += slE;`)
      .replace('#include <opaque_fragment>', CEL_GLASS + '\n#include <opaque_fragment>');
  };
  mat.customProgramCacheKey = celKey('sl-body', u);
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

export class Strip {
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

// a camera-facing sprite: the eyes' glow, the glint where a Flashstep will land
export const SPRITE_VERT = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; vec4 c = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  c.xy += position.xy * vec2(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz)); gl_Position = projectionMatrix * c; }`;
const EYE_FRAG = /* glsl */ `uniform vec3 uColor; uniform float uAmt; varying vec2 vUv;
  void main(){ vec2 p = vUv * 2.0 - 1.0; p.y *= 2.2; float d = length(p);
    vec3 c = uColor * exp(-d * d * 5.0) * 0.8 + vec3(1.0) * smoothstep(0.32, 0.0, d) * 2.5; gl_FragColor = vec4(c * uAmt, 1.0); }`;
const GLINT_FRAG = /* glsl */ `uniform vec3 uColor; uniform float uAmt; varying vec2 vUv;
  void main(){ vec2 p = vUv * 2.0 - 1.0;
    float star = exp(-abs(p.y) * 40.0) * exp(-abs(p.x) * 2.5) + exp(-abs(p.x) * 40.0) * exp(-abs(p.y) * 4.0) * 0.7;
    float core = exp(-dot(p, p) * 30.0);
    gl_FragColor = vec4((uColor * star * 1.5 + vec3(1.0) * core * 3.0) * uAmt, 1.0); }`;

export function sprite(frag: string, col: THREE.Color): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
    vertexShader: SPRITE_VERT, fragmentShader: frag, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uColor: { value: col.clone() }, uAmt: { value: 0 } },
  }));
  m.frustumCulled = false;
  m.renderOrder = 8;
  return m;
}

export interface FighterAssets {
  scene: THREE.Object3D; rig: RigData;
  /** how this fighter is drawn (default: Vela's night glass) */
  art?: FighterArt;
  /** the body the animator poses (Vela's rig): set when this body is built differently, and the pose is retargeted */
  srcRig?: RigData;
}
const GLASS: FighterArt = { model: 'vela', skin: 'glass', ribbon: true, shot: 'orb', call: 'runes', super: 'streak' };
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth01 = (x: number) => { const t = clamp01(x); return t * t * (3 - 2 * t); };

export class FighterView {
  root = new THREE.Group();
  body: THREE.Object3D;
  skinned: THREE.SkinnedMesh;
  rig: Rig;
  anim: Animator;
  art: FighterArt;
  /** a body built differently from the one the animator poses: its pose, retargeted */
  private retarget: Retarget | null = null;
  private rpose: Pose = newPose();
  /** STORMBOW: the bow of lightning in his left hand, its string, the arrow on it */
  private bow: { limbs: Strip; string: Strip; arrow: Strip; t: number; amt: number; release: number; pts: THREE.Vector3[] } | null = null;
  u: Record<string, THREE.IUniform>;
  /** a mode's own poses, applied over the animator's in this body's model space (+Z toward them, +Y up) */
  poseHook: ((p: Pose, dt: number) => void) | null = null;
  /** the cel look's ink line (an inverted hull: cel.ts) */
  outline: THREE.SkinnedMesh;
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
  /** the other fighter (strikes stop at its surface: contact()) */
  opp: FighterView | null = null;
  /** the body's girth from its spine (metres), and the visual nudge separate() gives it along the axis */
  girth = 0.16;
  private sep = 0; private sepX = 0; private sepZ = 0;
  private mirror = 1;
  /** her eyes, and the glint where a Flashstep is going to land */
  eyes: THREE.Mesh[];
  glint: THREE.Mesh;
  /** STRIKELIGHT: she becomes the bolt; the streak runs from where she started to where she is */
  streak: Strip;
  private streakFrom = new THREE.Vector3();
  private streakPts: THREE.Vector3[] = [];
  private streakAmt = 0;
  private streakSeed = 0;
  kindle = 0;
  /** 0 normal .. 1 unmade into light */
  ghost = 0;

  constructor(assets: FighterAssets, public id: number, hue: THREE.Color, normal: THREE.Texture | null, masks: THREE.Texture | null, ribbon: boolean, smooth = false) {
    this.hue = hue.clone();
    this.art = assets.art ?? GLASS;
    this.body = cloneSkinned(assets.scene);
    let sk: THREE.SkinnedMesh | null = null;
    this.body.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) sk = o as THREE.SkinnedMesh; });
    if (!sk) throw new Error('fighter: no skinned mesh');
    this.skinned = sk;
    // a device with the headroom gets the body subdivided once (subdivide.ts): rounder silhouettes, the same likeness
    if (this.art.hinge) {
      // joints that bend at the joint, not along the limb (rig.ts tightenHinges), on this view's own copy of the skin
      const m = sk as THREE.SkinnedMesh;
      const hit = _hinged.get(m.geometry);
      if (hit) m.geometry = hit;
      else {
        const src = m.geometry;
        m.geometry = src.clone();
        this.body.updateMatrixWorld(true);
        const toModel = new THREE.Matrix4().copy(this.body.matrixWorld).invert().multiply(m.matrixWorld);
        const J: Record<string, THREE.Vector3> = {};
        for (const [k, vv] of Object.entries(assets.rig.joints)) J[k] = new THREE.Vector3(vv[0], vv[1], vv[2]);
        const nh = tightenHinges(m, J, toModel, this.art.hinge);
        if (this.art.cull) { m.geometry.setIndex(m.geometry.getIndex()!.clone()); const nf = windOutward(m.geometry); if ((globalThis as { __hingeLog?: boolean }).__hingeLog) console.log(`wound ${nf} triangles outward`); }
        if ((globalThis as { __hingeLog?: boolean }).__hingeLog) console.log(`hinges: ${nh} vertices re-blended`);
        _hinged.set(src, m.geometry);
      }
    }
    if (smooth) (sk as THREE.SkinnedMesh).geometry = subdivideSkinned((sk as THREE.SkinnedMesh).geometry);
    if (this.art.skin === 'baked') {
      // the atlas, with the tell, the flash, the unmaking and the circuit traces of his Light on top; his own eyes
      const J = assets.rig.joints, j = (k: string) => new THREE.Vector3(...J[k]);
      const { mat, u } = bakedMaterial((this.skinned as THREE.SkinnedMesh).material as THREE.MeshStandardMaterial, hue,
        { elbowL: j('elbow.L'), tipL: j('handTip.L'), elbowR: j('elbow.R'), tipR: j('handTip.R') }, J.head[1] + 0.025, headSphere(J));
      this.u = u;
      (this.skinned as THREE.SkinnedMesh).material = mat;
      // one side only: his clothes are shells over shells, and their insides showed through wherever a pose folded them
      if (this.art.cull) mat.side = THREE.FrontSide;
      const eye = royEyeMaterial();
      // his lenses, clear: a coated lens scatters nothing, so it only adds its faint reflection (a few per cent
      // face-on, more at a glancing angle) over his eyes. The exported one was a milky white at 14%, and lit by the
      // sky it greyed his brown irises to blue.
      const lens = new THREE.MeshPhysicalMaterial({ color: 0x000000, roughness: 0.04, metalness: 0, specularIntensity: 0.6,
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
      this.body.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && m.geometry.getAttribute('_eye')) m.material = eye;
        if (m.isMesh && /^RoyLens/.test((m.material as THREE.Material).name)) m.material = lens;
        if (m.isMesh && !(m as THREE.SkinnedMesh).isSkinnedMesh) m.frustumCulled = false;
      });
    } else {
      const { mat, u } = bodyMaterial(normal, masks, hue, headSphere(assets.rig.joints));
      this.u = u;
      (this.skinned as THREE.SkinnedMesh).material = mat;
      // one side only: his clothes are shells over shells, and their insides showed through wherever a pose folded them
      if (this.art.cull) mat.side = THREE.FrontSide;
    }
    this.skinned.frustumCulled = false;
    // the painted-cel look's ink line (cel.ts): coloured from his own atlas; a violet-black edge round her glass
    {
      const sk = this.skinned as THREE.SkinnedMesh;
      const map = this.art.skin === 'baked' ? (sk.material as THREE.MeshStandardMaterial).map : null;
      // its own normals and widths first (cel.ts prepOutline), then the hull; both skin by dual quaternions (dqs.ts)
      const baked = this.art.skin === 'baked';
      prepOutline(sk.geometry, sk.skeleton.bones.map((b) => b.name), headSphere(assets.rig.joints), baked ? assets.rig.joints.head[1] + 0.025 : 1.55);
      this.outline = addOutline(sk, map, baked ? new THREE.Color(0.2, 0.15, 0.17) : new THREE.Color(0.02, 0.012, 0.035), this.u, baked ? 0.35 : 1);
      enableDqs(sk, this.u, this.outline);
    }
    this.anim = new Animator(this.art.stance, this.art.motion);
    if (assets.srcRig) { this.retarget = new Retarget(assets.srcRig, assets.rig); this.anim.legK = this.retarget.kLeg; }
    this.root.add(this.body);
    this.rig = new Rig(this.body, assets.rig);
    {
      // the torso's girth, off this body's own mesh, from the bottom of the pelvis to the base of the neck
      const J = assets.rig.joints;
      this.body.updateMatrixWorld(true);
      const toModel = new THREE.Matrix4().copy(this.body.matrixWorld).invert().multiply(this.skinned.matrixWorld);
      this.rig.torso = measureTorso(this.skinned as THREE.SkinnedMesh, toModel, J['hip.L'][1] - 0.1, J.neck[1]);
      const T = this.rig.torso;
      // how far the body reaches out from its spine, any way it faces: the space separate() keeps between two bodies
      this.girth = T.y.length ? Math.max(...T.f, ...T.b.map((b) => -b), ...T.w.map((w) => w * 0.85)) : 0.16;
    }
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
    this.eyes = [sprite(EYE_FRAG, hue), sprite(EYE_FRAG, hue)];
    this.glint = sprite(GLINT_FRAG, hue.clone().lerp(new THREE.Color(1, 1, 1), 0.5));
    this.glint.material = (this.glint.material as THREE.ShaderMaterial);
    (this.glint.material as THREE.ShaderMaterial).depthTest = false;
    this.streak = new Strip(24, hue.clone().lerp(new THREE.Color(1, 1, 1), 0.4).multiplyScalar(3), 2.2);
    for (let i = 0; i < 24; i++) this.streakPts.push(new THREE.Vector3());
    if (this.art.super === 'bow') {
      const hot = hue.clone().lerp(new THREE.Color(1, 1, 1), 0.45);
      this.bow = {
        // the limbs in his own colour round a thinner white core, so the bow reads as lightning and not a white line
        limbs: new Strip(BOW_N, hue.clone().lerp(new THREE.Color(1, 1, 1), 0.15).multiplyScalar(3), 1.0), string: new Strip(3, hot.clone().multiplyScalar(2), 1.4),
        arrow: new Strip(4, hot.clone().multiplyScalar(3), 2.4), t: 0, amt: 0, release: -1, pts: [],
      };
      for (let i = 0; i < BOW_N; i++) this.bow.pts.push(new THREE.Vector3());
      for (const st of [this.bow.limbs, this.bow.string, this.bow.arrow]) st.mesh.visible = false;
    }
  }

  /** a new colourway (P2 in a mirror match wears the fighter's alternate) */
  setHue(c: THREE.Color): void {
    this.hue.copy(c);
    (this.u.uHue.value as THREE.Color).copy(c);
    const hot = c.clone().lerp(new THREE.Color(1, 1, 1), 0.45);
    if (this.ribbon) (this.ribbon.mat.uniforms.uColor.value as THREE.Color).copy(c).multiplyScalar(1.6);
    (this.streak.mat.uniforms.uColor.value as THREE.Color).copy(c).lerp(new THREE.Color(1, 1, 1), 0.4).multiplyScalar(3);
    for (const e of this.eyes) ((e.material as THREE.ShaderMaterial).uniforms.uColor.value as THREE.Color).copy(c);
    ((this.glint.material as THREE.ShaderMaterial).uniforms.uColor.value as THREE.Color).copy(c).lerp(new THREE.Color(1, 1, 1), 0.5);
    if (this.bow) {
      (this.bow.limbs.mat.uniforms.uColor.value as THREE.Color).copy(c).lerp(new THREE.Color(1, 1, 1), 0.15).multiplyScalar(3);
      (this.bow.string.mat.uniforms.uColor.value as THREE.Color).copy(hot).multiplyScalar(2);
      (this.bow.arrow.mat.uniforms.uColor.value as THREE.Color).copy(hot).multiplyScalar(3);
    }
  }

  /** STORMBOW's pose, over whatever the animator gave: the body turns side-on, the left arm goes out straight with the
   *  bow, the right hand draws the string back to the jaw and holds it there until the arrow goes (the sim's release
   *  frame), then follows through. In this body's own model space, after the retarget. */
  private bowPose(p: Pose, dt: number, on: boolean, mv: ReturnType<typeof moveOf> | null, f: Fighter): void {
    const b = this.bow!;
    const released = on && !!mv && f.moveF >= mv.startup;
    if (on && !released) { b.t += dt; b.release = -1; }
    else if (on && released) { if (b.release < 0) b.release = 0; b.release += dt; }
    else { b.t = 0; if (b.release >= 0) b.release += dt; }
    // in over a quarter second; held through the release; out over the move's recovery
    const wIn = smooth01(b.t / 0.28);
    const wOut = b.release < 0 ? 1 : 1 - smooth01((b.release - 0.3) / 0.35);
    const w = on || b.release >= 0 ? Math.min(on ? wIn : 1, wOut) : 0;
    b.amt = w;
    if (w <= 0.001) { if (!on) b.release = -1; return; }
    // the body: side-on, the left shoulder at them; the head turned back to look down the arrow
    const yaw = -1.12, lean = 0.04;
    p.hips[1] += (yaw - p.hips[1]) * w; p.hips[0] += (0.02 - p.hips[0]) * w; p.hips[2] *= 1 - w;
    p.spine[1] += (-0.05 - p.spine[1]) * w; p.spine[0] += (lean - p.spine[0]) * w; p.spine[2] *= 1 - w;
    p.chest[1] += (-0.12 - p.chest[1]) * w; p.chest[0] += (0.0 - p.chest[0]) * w; p.chest[2] += (-0.06 - p.chest[2]) * w;
    const turn = p.hips[1] + p.spine[1] + p.chest[1];
    p.neck[1] += (-turn * 0.45 - p.neck[1]) * w; p.head[1] += (-turn * 0.55 - p.head[1]) * w;
    p.neck[0] += (0.06 - p.neck[0]) * w; p.head[0] += (-0.02 - p.head[0]) * w; p.neck[2] *= 1 - w; p.head[2] *= 1 - w;
    for (const c of [p.clavL, p.clavR]) { c[0] *= 1 - w; c[1] *= 1 - w; c[2] *= 1 - w; }
    const rt = this.retarget!;
    rt.dst.fk(p);
    // the bow arm: straight out at them, a touch above the shoulder, the elbow turned out of the string's way
    const sL = rt.shoulderL;
    _b1.copy(sL).add(_b2.set(0.02, 0.07, 0.56));
    p.wristL.lerp(_b1, w); p.elbowL.lerp(_b2.set(0.7, -0.6, 0.1).normalize(), w).normalize();
    p.handL += (0.1 - p.handL) * w;
    // the draw hand: from the string at the bow back to the anchor at the jaw, the elbow high behind
    const head = rt.head;
    const anchor = _b3.copy(head).add(_b2.set(-0.055, -0.035, 0.1));
    const draw = released ? 1 : smooth01((b.t - 0.22) / 0.4);
    const atString = _b4.copy(_b1).add(_b2.set(-0.06, -0.02, -0.12));
    _b5.copy(atString).lerp(anchor, draw);
    if (released) _b5.add(_b2.set(-0.06, 0.03, -0.14).multiplyScalar(smooth01(b.release / 0.12))); // the follow-through: the hand flies back off the string
    p.wristR.lerp(_b5, w); p.elbowR.lerp(_b2.set(-0.55, 0.5, -0.65).normalize(), w).normalize();
    p.handR += (0.25 - p.handR) * w;
    p.stretch.armL = 1; p.stretch.armR = 1;
    b.release = released || b.release >= 0 ? b.release : -1;
    void f;
  }

  /** the bow itself, the string and the arrow: strips of light from the posed hands (world space) */
  private bowDraw(dt: number, time: number, cam: THREE.Camera): void {
    const b = this.bow!;
    const vis = b.amt > 0.01;
    b.limbs.mesh.visible = b.string.mesh.visible = vis;
    b.arrow.mesh.visible = vis && b.release < 0 && b.t > 0.3;
    if (!vis) return;
    const P = this.rig.P, mw = this.body.matrixWorld, camPos = (cam as THREE.PerspectiveCamera).position;
    // the grip in the left fist; the bow upright in the plane of the shot (model +Z), its limbs swept back toward him
    // and their tips curled forward again: a recurve. It grows out from the grip as it forms.
    const grip = _b1.copy(P['wrist.L']).lerp(P['handTip.L'], 0.55);
    const grow = smooth01(b.t / 0.3) || (b.release >= 0 ? 1 : 0);
    const draw = b.release >= 0 ? 0 : smooth01((b.t - 0.22) / 0.4);
    const half = 0.7 * Math.max(grow, b.release >= 0 ? 1 : 0);
    const bend = 0.12 + 0.08 * draw;
    for (let i = 0; i < BOW_N; i++) {
      const sN = (i / (BOW_N - 1)) * 2 - 1, a = Math.abs(sN);
      const back = -bend * sN * sN + 0.09 * smooth01((a - 0.72) / 0.28) ** 2;
      b.pts[i].copy(grip).add(_b2.set(0, sN * half, back - 0.01)).applyMatrix4(mw);
    }
    const flick = b.release >= 0 ? Math.exp(-b.release * 9) * Math.sin(b.release * 90) * 0.04 : 0;
    const fade = b.amt * (0.85 + 0.15 * Math.sin(time * 53));
    b.limbs.build(b.pts, (i) => { const a = Math.abs((i / (BOW_N - 1)) * 2 - 1); return 0.05 * (1 - a * 0.55); }, camPos);
    b.limbs.mat.uniforms.uAlpha.value = fade;
    // the string, from tip to tip by way of the nock: at the draw hand while drawn, snapping back (and humming) after
    const top = b.pts[BOW_N - 1], bot = b.pts[0];
    const nock = _b3.copy(P['handTip.R']).lerp(P['wrist.R'], 0.3).applyMatrix4(mw);
    const rest = _b4.copy(top).lerp(bot, 0.5);
    const k = b.release >= 0 ? 0 : draw;
    const mid = _b5.copy(rest).lerp(nock, k);
    if (flick) mid.add(_b2.set(0, 0, 0).copy(rest).sub(nock).normalize().multiplyScalar(flick));
    b.string.build([top, mid, bot], () => 0.012, camPos);
    b.string.mat.uniforms.uAlpha.value = fade;
    // the arrow: on the string from the nock, along the line through the grip and on past it
    if (b.arrow.mesh.visible) {
      const g = _b6.copy(grip).applyMatrix4(mw);
      const dir = _b2.subVectors(g, mid).normalize();
      const pts = [mid.clone(), mid.clone().lerp(g, 0.5), g.clone(), g.clone().addScaledVector(dir, 0.16)];
      b.arrow.build(pts, (i) => (i === 3 ? 0.006 : 0.024), camPos);
      b.arrow.mat.uniforms.uAlpha.value = fade * smooth01((b.t - 0.3) / 0.2);
    }
    void dt;
  }

  /** the things to add to the scene */
  objects(): THREE.Object3D[] {
    const o: THREE.Object3D[] = [this.root, this.trail.mesh, this.glyph, ...this.eyes, this.glint, this.streak.mesh];
    if (this.ribbon) o.push(this.ribbon.mesh);
    if (this.bow) o.push(this.bow.limbs.mesh, this.bow.string.mesh, this.bow.arrow.mesh);
    return o;
  }

  /** somewhere on her body, in the world: where the Light arcs from */
  randomPoint(out: THREE.Vector3): THREE.Vector3 {
    const keys = ['chest', 'head', 'elbow.L', 'elbow.R', 'wrist.L', 'wrist.R', 'knee.L', 'knee.R', 'spine', 'shoulder.L', 'shoulder.R'];
    return out.copy(this.rig.P[keys[Math.floor(Math.random() * keys.length)]]).applyMatrix4(this.body.matrixWorld);
  }

  /** Two bodies built differently share one spacing in the sim (its push boxes are the same for everyone), so a
   *  broad body and a lunging one can sink into each other. After both are posed: if their torsos (the spine's
   *  joints, out by each body's girth) overlap along the line between them, ease both apart, visually only, by half
   *  the overlap each. Limbs still reach in (a strike is meant to land); a throw holds them together. */
  static separate(a: FighterView, b: FighterView, m: Match, dt: number): void {
    const fa = m.f[a.id], fb = m.f[b.id];
    const holding = (f: Fighter) => f.st === ST.THROW || f.st === ST.GRABBED || f.st === ST.KO;
    let dx = b.root.position.x - a.root.position.x, dz = b.root.position.z - a.root.position.z;
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) { dx = m.ax; dz = m.az; } else { dx /= len; dz /= len; }
    const reach = (v: FighterView, sgn: number) => {
      // the furthest the torso comes toward the other (sgn +1) or back toward this one (sgn -1), along the line
      let best = -Infinity;
      for (const k of ['root', 'spine', 'chest', 'neck', 'head']) {
        _sepV.copy(v.rig.P[k]).applyMatrix4(v.body.matrixWorld);
        best = Math.max(best, sgn * (_sepV.x * dx + _sepV.z * dz));
      }
      return sgn * best + sgn * v.girth;
    };
    let overlap = 0;
    if (!holding(fa) && !holding(fb)) {
      const front = reach(a, 1), back = reach(b, -1);
      overlap = front - back + (a.sep + b.sep); // as if neither were nudged
    }
    const want = THREE.MathUtils.clamp(overlap + 0.015, 0, 0.3) / 2;
    const k = Math.min(1, dt * (want > a.sep ? 20 : 6));
    for (const [v, sgn] of [[a, -1], [b, 1]] as [FighterView, number][]) {
      v.sep += (want - v.sep) * k;
      v.sepX = dx * v.sep * sgn; v.sepZ = dz * v.sep * sgn;
    }
  }

  /** The elbows' and knees' pole directions, eased (a critically damped approach with a half-life, as in Holden's
   *  "Spring-It-On"): the animator swaps a guard's pole for a strike's in one frame, and a pole that jumps swings the
   *  whole elbow across in one frame. Measured with `npm run poses pops`, those swings were most of the jerks drawn. */
  private poles: THREE.Vector3[] | null = null;
  private smoothPoles(pose: Pose, dt: number): void {
    const cur = [pose.elbowL, pose.elbowR, pose.kneeL, pose.kneeR];
    if (!this.poles) { this.poles = cur.map((v) => v.clone().normalize()); return; }
    for (let i = 0; i < 4; i++) {
      const hl = i < 2 ? 0.045 : 0.06;
      const k = 1 - Math.pow(0.5, dt / hl);
      const p = this.poles[i];
      _pT.copy(cur[i]).normalize();
      // (a pole that flips right round would pass through zero: go round by the side instead)
      if (p.dot(_pT) < -0.95) _pT.addScaledVector(_pS.set(0, 1, 0).cross(p), 0.3).normalize();
      p.lerp(_pT, k).normalize();
      cur[i].copy(p);
    }
  }

  /** The last smoothing, on what the solver is given: the hands, the feet and the hips each go through a double
   *  critically damped spring (Holden, "Spring-It-On" and "Spring Roll Call": two springs in series, each at half the
   *  half-life, start and stop gently where one alone starts with a kick).
   *  How long each spring takes depends on what the limb is doing (the principles' slow in and slow out, with the snap
   *  kept where it is meant): the striking limb through its drive (the last of the wind-up, the active frames, the
   *  contact) stays at 20 ms, about a frame of lag, which a strike's hitstop covers; everything else (a wind-up, a
   *  recovery, the free hand, the torso, a change of state) eases over more, so it starts and stops softly instead of
   *  in one frame. The feet are smoothed where they stand, in the world, not in the model: a planted foot's target
   *  is still in the world while the body walks over it, so its spring has nothing to lag and the foot stays locked
   *  to the floor (in the model it trailed the body by the spring's lag, a visible skate as a walk started or
   *  stopped), and a cross-up that mirrors the model doesn't throw the feet across. A foot measured from the hip
   *  (a kick) is a different space: when a foot switches between them its springs are carried across into it. */
  private ends: { x: Float32Array; v: Float32Array; hip: boolean[] } | null = null;
  private endsRoot = new THREE.Vector3();
  private endCh: THREE.Vector3[] = [];
  private endAng: Euler3[] = [];
  private endHips: boolean[] = [false, false, false, false, false];
  private smoothEnds(pose: Pose, dt: number, sk: AnimOut['strike'], st: number): void {
    // positions: the hands, the feet, the hips joint; angles: the torso's bends (which carry the shoulders, and with
    // them the elbows: unfiltered, a torso snapping round threw the elbows further than any hand moved)
    // (the channel lists are kept, not rebuilt each frame: a frame's garbage is a collector's pause seconds later)
    const ch = this.endCh, ang = this.endAng, hips = this.endHips;
    ch.length = 0; ch.push(pose.wristL, pose.wristR, pose.ankleL, pose.ankleR, pose.root);
    ang.length = 0; ang.push(pose.hips, pose.spine, pose.chest, pose.neck, pose.head, pose.clavL, pose.clavR);
    hips[2] = pose.ankleHipL; hips[3] = pose.ankleHipR;
    // the feet into the world (the root and body matrices are this frame's: see update)
    const mw = this.body.matrixWorld;
    if (!hips[2]) pose.ankleL.applyMatrix4(mw);
    if (!hips[3]) pose.ankleR.applyMatrix4(mw);
    const NP = ch.length * 3, N = NP + ang.length * 3;
    const read = (k: number): number => (k < NP ? ch[Math.floor(k / 3)].getComponent(k % 3) : ang[Math.floor((k - NP) / 3)][(k - NP) % 3]);
    const write = (k: number, x: number): void => { if (k < NP) ch[Math.floor(k / 3)].setComponent(k % 3, x); else ang[Math.floor((k - NP) / 3)][(k - NP) % 3] = x; };
    const back = () => {
      if (!hips[2] || !hips[3]) _cM.copy(mw).invert();
      if (!hips[2]) pose.ankleL.applyMatrix4(_cM);
      if (!hips[3]) pose.ankleR.applyMatrix4(_cM);
    };
    // (vanished in a Flashstep the body is a streak of light: the springs follow outright, so it reappears whole
    // instead of its feet skating in after it)
    if (!this.ends || dt > 0.25 || st === ST.FLASH || this.ghost > 0.05) {
      // two stages per channel: x[0..N) the first spring, x[N..2N) the second
      this.ends = { x: new Float32Array(N * 2), v: new Float32Array(N * 2), hip: hips.slice() };
      for (let k = 0; k < N; k++) this.ends.x[k] = this.ends.x[N + k] = read(k);
      this.endsRoot.copy(this.root.position);
      back();
      return;
    }
    const E = this.ends;
    // a teleport (Flashstep, a round's reset): the feet's world springs go with the body instead of skating after it
    const rp = this.root.position;
    if (Math.hypot(rp.x - this.endsRoot.x, rp.z - this.endsRoot.z) > 0.4) {
      for (let c = 2; c <= 3; c++) if (!hips[c]) for (let a = 0; a < 3; a += 2) {
        const d = a === 0 ? rp.x - this.endsRoot.x : rp.z - this.endsRoot.z;
        E.x[c * 3 + a] += d; E.x[N + c * 3 + a] += d;
      }
    }
    this.endsRoot.copy(rp);
    // half-lives (seconds) per channel group: the striking limb's end crisp in its drive, softer either side of it
    const driving = sk.phase === 'active' || (sk.smear > 0 && sk.phase !== null);
    const limbCh = sk.limb === 'handL' ? 0 : sk.limb === 'handR' ? 1 : sk.limb === 'footL' ? 2 : sk.limb === 'footR' ? 3 : -1;
    // a hit reaction's first frames carry its energy (hit reactions start from the struck pose): the torso keeps it
    const stun = st === ST.HITSTUN || st === ST.BLOCKSTUN;
    const SOFT = 0.034, CRISP = 0.02;
    const hlOf = (c: number): number => {
      if (c === limbCh) return driving ? CRISP : SOFT;
      // a foot on the floor: its steps are already eased by the animator and its target is still between them, so
      // it is only smoothed enough to take a jump out; any more and it is still settling after it has landed
      if ((c === 2 || c === 3) && this.anim.feet[c - 2].plant === 1 && !sk.kick && !sk.clip) return 0.012;
      if (c >= 0 && c < 4) return limbCh >= 0 && driving ? 0.026 : SOFT; // the free hand and the feet
      return driving || stun ? CRISP : 0.028; // the hips and the torso: they throw the blow
    };
    for (let k = 0; k < N; k++) {
      const c = k < NP ? Math.floor(k / 3) : -1;
      if (c >= 0 && hips[c] !== E.hip[c] && k % 3 === 0) {
        // a foot changing space (a kick takes it from the floor to the hip and gives it back): its springs carry on
        // from where they are, brought into the new space (hip space: from last frame's hip joint, in the model)
        // instead of starting again at the new target, which popped the foot at every kick's start and end
        const hipP = this.rig.P[c === 2 ? 'hip.L' : 'hip.R'];
        _m3.setFromMatrix4(mw);
        for (let s0 = 0; s0 <= N; s0 += N) {
          _sx.set(E.x[s0 + k], E.x[s0 + k + 1], E.x[s0 + k + 2]); _sv.set(E.v[s0 + k], E.v[s0 + k + 1], E.v[s0 + k + 2]);
          if (hips[c]) { _cM.copy(mw).invert(); _sx.applyMatrix4(_cM).sub(hipP); _sv.applyMatrix3(_sm3.copy(_m3).invert()); }
          else { _sx.add(hipP).applyMatrix4(mw); _sv.applyMatrix3(_m3); }
          E.x[s0 + k] = _sx.x; E.x[s0 + k + 1] = _sx.y; E.x[s0 + k + 2] = _sx.z;
          E.v[s0 + k] = _sv.x; E.v[s0 + k + 1] = _sv.y; E.v[s0 + k + 2] = _sv.z;
        }
        E.hip[c] = hips[c];
      }
      const hl = hlOf(c) / 2, y = (4 * Math.LN2) / hl / 2, e = Math.exp(-y * dt);
      let goal = read(k);
      // an angle takes the short way round from where its spring is
      if (k >= NP) goal = E.x[N + k] + (((goal - E.x[N + k]) % TAU) + TAU * 1.5) % TAU - TAU / 2;
      for (let s = 0; s <= N; s += N) {
        const i = s + k;
        const j0 = E.x[i] - goal, j1 = E.v[i] + j0 * y;
        E.x[i] = e * (j0 + j1 * dt) + goal;
        E.v[i] = e * (E.v[i] - j1 * y * dt);
        goal = E.x[i];
      }
      this.endWrite(k, NP, goal);
    }
    back();
  }

  /** if the striking limb's end is inside the other body (its spine, root to head, out by its girth; the head a
   *  ball), move the limb's target to the surface, straight out from the spine. Returns whether it moved. */
  private contact(pose: Pose, limb: string): boolean {
    const o = this.opp!, P = this.rig.P, mw = this.body.matrixWorld;
    const hand = limb === 'handL' || limb === 'handR';
    const s = limb.endsWith('L') ? 'L' : 'R';
    const end = _cA.copy(P[hand ? `wrist.${s}` : `ankle.${s}`]).applyMatrix4(mw);
    const pad = hand ? 0.07 : 0.09;
    const om = o.body.matrixWorld, OP = o.rig.P;
    let best = Infinity, need = 0;
    const segs: [string, string, number][] = [['root', 'spine', o.girth], ['spine', 'chest', o.girth], ['chest', 'neck', o.girth * 0.9], ['head', 'headTop', 0.12]];
    for (const [ka, kb, r] of segs) {
      const a = _cB.copy(OP[ka]).applyMatrix4(om), b = _cC.copy(OP[kb]).applyMatrix4(om);
      const ab = _cD.subVectors(b, a), t = THREE.MathUtils.clamp(_cE.subVectors(end, a).dot(ab) / Math.max(1e-6, ab.lengthSq()), 0, 1);
      const c = a.addScaledVector(ab, t);
      const d = end.distanceTo(c);
      const lack = r + pad - d;
      if (lack > need) { need = lack; best = d; _cF.copy(c); }
    }
    if (need <= 0.005) return false;
    // out from the axis to the surface (straight back toward this body if it sits right on the axis)
    const dir = _cE.subVectors(end, _cF);
    if (best < 1e-4) dir.copy(this.root.position).sub(_cF).setY(0);
    dir.normalize();
    const fixed = _cF.addScaledVector(dir, best + need);
    // back to model space; a kick measured from the hip becomes an absolute target for this frame
    const inv = _cM.copy(mw).invert();
    fixed.applyMatrix4(inv);
    if (hand) (s === 'L' ? pose.wristL : pose.wristR).copy(fixed);
    else { (s === 'L' ? pose.ankleL : pose.ankleR).copy(fixed); if (s === 'L') pose.ankleHipL = false; else pose.ankleHipR = false; }
    return true;
  }

  /** remember where the sim had this fighter before its next step (for interpolation) */
  beforeStep(f: Fighter): void { this.prevX = f.px; this.prevZ = f.pz; }
  afterStep(f: Fighter): void { this.curX = f.px; this.curZ = f.pz; }

  /** this fighter's blow landed (on a body or a guard): its share of the hitstop's shake */
  struck(power: number): void { this.anim.struck(power); }

  hit(power: number, level: number, blocked: boolean, perfect = false, kd = false): void {
    this.anim.impact(power, level, blocked, perfect, kd);
    if (!blocked) this.flash = Math.max(this.flash, 0.3 + power * 0.45);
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
    this.root.position.set(x + this.sepX, 0, z + this.sepZ);
    this.root.rotation.set(0, this.yaw, 0);
    this.root.scale.set(this.mirror, 1, 1);
    const out = this.anim.update(dt, time, m, f, o, alpha, frozen, this.toModel, this.toWorld);
    this.body.position.copy(out.rootOffset);
    this.body.rotation.y = out.rootYaw;
    const curMv = f.st === ST.ATTACK && f.move >= 0 ? moveOf(f.char, f.move) : null;
    let pose = out.pose;
    if (this.retarget) {
      // the animator posed Vela's body: onto this one, the striking limb locked to its hitbox as its strike lands
      const sk0 = out.strike;
      const lk = sk0.phase === 'active' ? 1 : sk0.phase === 'startup' ? smooth01((sk0.glow - 0.35) / 0.65) : sk0.phase === 'recovery' ? sk0.glow : 0;
      const st = this.art.stance;
      const g = st ? st.guardUp : 0, gf = st ? st.guardFwd : 0, go = st ? st.guardOut : 0;
      pose = this.retarget.apply(out.pose, {
        py: f.py,
        lock: { handL: sk0.limb === 'handL' ? lk : 0, handR: sk0.limb === 'handR' ? lk : 0, footL: sk0.limb === 'footL' ? lk : 0, footR: sk0.limb === 'footR' ? lk : 0 },
        guardL: _g1.set(go, g, gf), guardR: _g2.set(-go, g, gf), drop: this.art.motion?.hipDrop ?? 1,
      }, this.rpose);
    }
    // the body's own poses (its intro, its win), placed in its own model space
    const own = out.own;
    if (own.wL > 0) { pose.wristL.lerp(own.L, own.wL); pose.elbowL.lerp(own.eL, own.wL).normalize(); }
    if (own.wR > 0) { pose.wristR.lerp(own.R, own.wR); pose.elbowR.lerp(own.eR, own.wR).normalize(); }
    // STORMBOW: side-on, the bow out in his left hand, the string drawn to his jaw
    const bowing = !!this.bow && !!curMv && curMv.kind === 'super';
    if (this.bow) this.bowPose(pose, dt, bowing, curMv, f);
    // poses of a mode's own over all of it (SKYBREAK's flight, charge, blasts and beams: src/sky/body.ts)
    if (this.poseHook) this.poseHook(pose, dt);
    this.smoothPoles(pose, dt);
    this.root.updateMatrixWorld(true);
    this.smoothEnds(pose, dt, out.strike, f.st);
    this.rig.apply(pose);
    // (from the root down: the root's own matrix is this frame's place and facing, not the last frame drawn's)
    this.root.updateMatrixWorld(true);
    // a strike lands ON the body it hits: the animator aims limbs at the sim's hitboxes, which sit inside the other
    // body (and deeper into a broad one), so a fist or a foot that ends up inside the other torso is drawn back out
    // to its surface, and the limb solved again
    if (this.opp && out.strike.limb && this.contact(pose, out.strike.limb)) {
      this.rig.apply(pose);
      this.root.updateMatrixWorld(true);
    }
    if (this.bow) this.bowDraw(dt, time, cam);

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
    // Light: the veins fill as the meter does; at full she is Kindled
    this.kindle += (f.meter / TUNE.meterMax - this.kindle) * Math.min(1, dt * 6);
    const k = f.meter >= TUNE.meterMax ? 1 : this.kindle * 0.97;
    u.uKindle.value = k;
    // a dim tracery with no Light, a little more with each cell, and blazing once she is full
    const veins = 0.07 + 0.36 * Math.min(1, k * 1.5) + (f.meter >= TUNE.meterMax ? 1.9 : 0);
    u.uVein.value = veins + (f.st === ST.ATTACK ? 0.2 : 0) + (f.chargeF > 0 ? Math.min(2, f.chargeF / 14) : 0);
    // Flashstep / Fade: unmade over three frames, gone, made again over four where she lands
    const mv = f.st === ST.ATTACK && f.move >= 0 ? moveOf(f.char, f.move) : null;
    const isSuper = !!mv && mv.kind === 'super' && this.art.super === 'streak';
    const tf = f.stF + (frozen ? 0 : alpha);
    let ghost = 0;
    if (f.st === ST.FLASH) ghost = tf < TUNE.flashVanish ? Math.min(1, tf / 3) : Math.max(0, 1 - (tf - TUNE.flashVanish) / 4);
    else if (isSuper) {
      const mf = f.moveF + (frozen ? 0 : alpha);
      const end = mv.startup + mv.active;
      ghost = mf < mv.startup ? 0 : mf < end + 2 ? 1 : Math.max(0, 1 - (mf - end - 2) / 6);
    }
    this.ghost = ghost;
    u.uGhost.value = ghost;
    u.uEye.value = (1 + k * 0.8 + (isSuper ? 2.5 : 0)) * (1 - ghost);
    if (mv && mv.kind === 'super' && f.moveF < mv.startup) { u.uVein.value = 5 + 1.5 * Math.sin(time * 47); u.uRim.value = 2.2; u.uCore.value = 3; } else { u.uRim.value = 0.5 + k * 0.4; u.uCore.value = 0.6 + k * 0.8; }

    // ---------------------------------------------------------------- the strike's trail
    const camPos = (cam as THREE.PerspectiveCamera).position;
    if (sk.tip && sk.smear > 0.05 && limbJ) this.trailPts.unshift({ p: this.tipWorld.clone(), t: time });
    while (this.trailPts.length > 14) this.trailPts.pop();
    while (this.trailPts.length && time - this.trailPts[this.trailPts.length - 1].t > 0.14) this.trailPts.pop();
    if (this.trailPts.length >= 2) {
      this.trail.mesh.visible = true;
      const pts = this.trailPts.map((q) => q.p);
      const heavy = sk.heavy;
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

    // ---------------------------------------------------------------- eyes: two points of light at the front of the mask
    {
      const up = _tmp.subVectors(P.headTop, P.head).normalize();
      const fw = _tmp2.set(0, 0, 1).addScaledVector(up, -up.z).normalize();
      const rt = _tmp3.crossVectors(up, fw).normalize();
      const amt = this.art.skin === 'glass' ? u.uEye.value as number : 0;
      for (let i = 0; i < 2; i++) {
        const e = this.eyes[i];
        e.position.copy(P.head).addScaledVector(up, 0.118).addScaledVector(fw, 0.104).addScaledVector(rt, i ? 0.031 : -0.031).applyMatrix4(mw);
        const sz = 0.05 + k * 0.012;
        e.scale.set(sz, sz, 1);
        const em = e.material as THREE.ShaderMaterial;
        em.uniforms.uAmt.value = amt;
        e.visible = amt > 0.02;
      }
    }
    // ---------------------------------------------------------------- the glint where a Flashstep lands
    {
      const gm2 = this.glint.material as THREE.ShaderMaterial;
      if (f.st === ST.FLASH && tf < TUNE.flashVanish + 1) {
        // a Flashstep lands behind them as they are when she arrives, so the glint follows them
        const tx = f.flashDir > 0 ? o.px + m.ax * f.facing * TUNE.flashBehind : f.flashX;
        const tz = f.flashDir > 0 ? o.pz + m.az * f.facing * TUNE.flashBehind : f.flashZ;
        const cx = Math.max(-TUNE.arenaX, Math.min(TUNE.arenaX, tx)), cz = Math.max(-TUNE.arenaZ, Math.min(TUNE.arenaZ, tz));
        this.glint.position.set(cx, 1.25, cz);
        const g = Math.min(1, tf / TUNE.flashVanish);
        const sz = 0.25 + g * 0.6;
        this.glint.scale.set(sz * 1.6, sz, 1);
        gm2.uniforms.uAmt.value = 0.25 + g * 0.9 + 0.2 * Math.sin(time * 50);
        this.glint.visible = true;
      } else {
        gm2.uniforms.uAmt.value *= Math.max(0, 1 - dt * 10);
        this.glint.visible = gm2.uniforms.uAmt.value > 0.02;
      }
    }
    // ---------------------------------------------------------------- STRIKELIGHT: the streak of the bolt she became
    if (isSuper && f.moveF <= mv.startup) this.streakFrom.copy(this.chestWorld);
    if (isSuper && f.moveF >= mv.startup) this.streakAmt = 1;
    else this.streakAmt = Math.max(0, this.streakAmt - dt * 3.2);
    if (this.streakAmt > 0.01) {
      if (!frozen || this.streakSeed === 0) this.streakSeed = Math.floor(time * 30) + 1;
      const n = this.streakPts.length;
      const to = _tmp.set(x, 1.15, z);
      for (let i = 0; i < n; i++) {
        const t = i / (n - 1);
        const h = Math.sin((i + 1) * 12.9898 + this.streakSeed * 78.233) * 43758.5453;
        const j = (h - Math.floor(h) - 0.5) * 0.22 * Math.sin(t * Math.PI);
        this.streakPts[i].lerpVectors(to, this.streakFrom, t).add(_tmp2.set(0, j, j * 0.4));
      }
      this.streak.build(this.streakPts, (i) => (0.16 - i * 0.004) * (0.6 + 0.4 * this.streakAmt), camPos);
      this.streak.mat.uniforms.uAlpha.value = this.streakAmt;
      this.streak.mesh.visible = true;
    } else this.streak.mesh.visible = false;

    // ---------------------------------------------------------------- the ribbon: Verlet, from the back of the mask
    if (this.ribbon && jump) for (const q of this.ribbonPts) q.set(0, 0, 0);
    if (this.ribbon) {
      const anchor = _tmp.copy(P.headTop).lerp(P.head, 0.35).add(_tmp2.set(0, 0, -0.09)).applyMatrix4(mw);
      const pts = this.ribbonPts, prev = this.ribbonPrev;
      if (pts[0].lengthSq() === 0) for (let i = 0; i < pts.length; i++) { pts[i].copy(anchor).y -= i * 0.06; prev[i].copy(pts[i]); }
      const seg = 0.03, g = -3.2 * dt * dt, drag = 0.06;
      const wind = _tmp2.set(Math.sin(time * 1.3 + this.id) * 0.6 + 0.4, 0, Math.cos(time * 0.9) * 0.4).multiplyScalar(dt * dt * 2.5);
      pts[0].copy(anchor); prev[0].copy(anchor);
      for (let i = 1; i < pts.length; i++) {
        const p = pts[i], q = prev[i];
        const vx = (p.x - q.x) * (1 - drag), vy = (p.y - q.y) * (1 - drag), vz = (p.z - q.z) * (1 - drag);
        q.copy(p);
        p.x += vx + wind.x; p.y += vy + g; p.z += vz + wind.z;
        if (p.y < 0.02) p.y = 0.02;
      }
      for (let k = 0; k < 6; k++) {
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
const BOW_N = 15;
const _g1 = new THREE.Vector3(), _g2 = new THREE.Vector3();
const _b1 = new THREE.Vector3(), _b2 = new THREE.Vector3(), _b3 = new THREE.Vector3(), _b4 = new THREE.Vector3(), _b5 = new THREE.Vector3(), _b6 = new THREE.Vector3();
const _tmp = new THREE.Vector3();
const _tmp2 = new THREE.Vector3();
const _tmp3 = new THREE.Vector3();
