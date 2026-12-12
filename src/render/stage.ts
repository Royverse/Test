// The rooftop: the baked arena, its neon, the city backdrop, the reflections in the wet floor, the rain.
// The arena's look is in its lightmap (Cycles bakes direct + bounce light, neon included, into one atlas; alpha is
// wetness). At run time it only adds what the bake can't know about: the fighters' shadows, impact light and tells on
// the floor, and the wet floor's reflections, which ripple with the rain.
import * as THREE from 'three';
import type { TierCfg } from './device';

export const RANGES = { lightmap: 6.0, backdrop: 4.0 };
export const MAX_DYN = 4;

const ARENA_VERT = /* glsl */ `
  varying vec2 vUv; varying vec3 vWorld; varying vec3 vNormalW; varying vec4 vRefl;
  uniform mat4 uReflMatrix;
  void main(){
    vUv = uv;
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vRefl = uReflMatrix * w;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;

const ARENA_FRAG = /* glsl */ `
  uniform sampler2D tLight; uniform float uRange; uniform float uGain;
  #ifdef REFLECT
  uniform sampler2D tRefl; uniform vec2 uReflTexel;
  #endif
  uniform samplerCube tEnv; uniform float uEnvMax;
  uniform vec3 uCam; uniform float uTime; uniform float uRain;
  uniform vec4 uDynPos[${MAX_DYN}]; uniform vec3 uDynCol[${MAX_DYN}];
  uniform vec4 uBlobs[6];
  uniform float uStar; uniform vec3 uStarCol;
  varying vec2 vUv; varying vec3 vWorld; varying vec3 vNormalW; varying vec4 vRefl;

  float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }

  // rain on a puddle: rings spreading from random points, each cell on its own clock
  vec2 ripples(vec2 p, float t){
    vec2 n = vec2(0.0);
    for (int k = 0; k < 2; k++){
      vec2 q = p * (k == 0 ? 2.3 : 3.7) + float(k) * 17.0;
      vec2 c = floor(q);
      for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++){
        vec2 cell = c + vec2(i, j);
        float r = h21(cell);
        vec2 o = cell + vec2(h21(cell + 3.1), h21(cell + 7.7));
        float ph = fract(t * (0.9 + r * 0.6) + r);
        vec2 d = q - o; float dist = length(d);
        float ring = dist - ph * 0.9;
        float w = exp(-ring * ring * 160.0) * (1.0 - ph) * (1.0 - ph);
        n += d / max(dist, 1e-3) * sin(ring * 70.0) * w;
      }
    }
    return n;
  }

  void main(){
    vec4 lm = texture2D(tLight, vUv);
    vec3 base = pow(lm.rgb, vec3(2.2)) * uRange * uGain;
    float wet = lm.a;
    vec3 N = normalize(vNormalW);
    float up = smoothstep(0.85, 0.98, N.y);
    // grit at a scale the atlas can't hold, so near surfaces don't look smeared
    float g = vnoise(vWorld.xz * 9.0 + vWorld.y * 7.0) * 0.6 + vnoise(vWorld.xz * 31.0 + vWorld.y * 23.0) * 0.4;
    base *= 0.82 + 0.3 * g;
    // wet concrete is darker
    base *= mix(1.0, 0.6, wet * up);
    // the fighters' shadows: the bake never saw them
    float sh = 1.0;
    for (int i = 0; i < 6; i++){
      vec4 b = uBlobs[i];
      if (b.z <= 0.0) continue;
      float d = length(vWorld.xz - b.xy) / b.z;
      sh *= 1.0 - b.w * smoothstep(1.0, 0.0, d) * up;
    }
    base *= sh;
    // impact light, tells, the glow of a strike, on the floor and walls
    vec3 dyn = vec3(0.0);
    for (int i = 0; i < ${MAX_DYN}; i++){
      vec4 p = uDynPos[i];
      if (p.w <= 0.0) continue;
      vec3 L = p.xyz - vWorld; float d2 = dot(L, L);
      float att = 1.0 / (1.0 + d2 / (p.w * p.w)) * smoothstep(p.w * 4.0, p.w * 1.5, sqrt(d2));
      dyn += uDynCol[i] * att * max(dot(N, normalize(L)), 0.0);
    }
    vec3 col = base + dyn * 0.22 * sh;
    // the duel star wakes up when a round starts
    col += uStarCol * uStar * smoothstep(0.995, 1.0, 1.0 - abs(vWorld.y - 0.004)) * 0.0;
    // reflections
    vec3 V = normalize(uCam - vWorld);
    float cosT = clamp(dot(N, V), 0.0, 1.0);
    float fres = 0.02 + 0.98 * pow(1.0 - cosT, 5.0);
    vec2 rip = vec2(0.0);
    #ifndef LITE
    if (wet * up > 0.3 && uRain > 0.0) rip = ripples(vWorld.xz, uTime) * uRain;
    #endif
    float spec = mix(0.08, 1.0, wet) * mix(0.25, 1.0, fres);
    #ifdef REFLECT
    if (up > 0.5) {
      vec2 ruv = vRefl.xy / vRefl.w + rip * 0.012 + vec2(vnoise(vWorld.xz * 6.0) - 0.5, 0.0) * 0.004 * (1.0 - wet);
      // rougher where it's only damp: a few taps, wider apart
      float spread = mix(6.0, 1.0, wet);
      vec3 r = texture2D(tRefl, ruv).rgb * 0.36;
      r += texture2D(tRefl, ruv + vec2(uReflTexel.x, 0.0) * spread).rgb * 0.16;
      r += texture2D(tRefl, ruv - vec2(uReflTexel.x, 0.0) * spread).rgb * 0.16;
      r += texture2D(tRefl, ruv + vec2(0.0, uReflTexel.y) * spread * 2.0).rgb * 0.16;
      r += texture2D(tRefl, ruv - vec2(0.0, uReflTexel.y) * spread * 2.0).rgb * 0.16;
      col += r * spec * up;
    }
    #endif
    // everywhere else (and on lite): the environment, blurred
    vec3 Rw = reflect(-V, normalize(N + vec3(rip.x, 0.0, rip.y) * 0.25));
    vec3 env = textureCube(tEnv, Rw, 2.5).rgb;
    env = min(env, vec3(uEnvMax));
    #ifdef REFLECT
    col += env * spec * (1.0 - up) * 0.5;
    #else
    col += env * spec * 0.8;
    #endif
    gl_FragColor = vec4(col, 1.0);
  }`;

const SKY_VERT = /* glsl */ `varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`;
const SKY_FRAG = /* glsl */ `
  uniform sampler2D tSky; uniform float uRange; uniform float uBright; varying vec3 vDir;
  uniform vec3 uMoonDir; uniform float uMoonR; uniform float uTime; uniform float uMist;
  uniform float uBolt; uniform vec3 uBoltDir; uniform float uBoltSeed;

  float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
  float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++){ s += a * vn(p); p = p * 2.03 + 11.7; a *= 0.5; } return s; }

  // the storm the city stands in: a pale haze at the horizon, a huge moon behind the duel, torn cloud, and lightning
  vec3 storm(vec3 d){
    float el = d.y;
    vec3 c = mix(vec3(0.30, 0.27, 0.40), vec3(0.02, 0.022, 0.05), smoothstep(-0.02, 0.6, el));
    float mu = dot(d, uMoonDir);
    float ang = acos(clamp(mu, -1.0, 1.0));
    vec3 moonCol = vec3(0.93, 0.92, 1.0);
    // the halo first, wide and soft, so the whole sky behind the fighters is bright enough to cut them out
    c += moonCol * (exp(-ang * ang / (uMoonR * uMoonR * 9.0)) * 0.55 + exp(-ang * 3.2) * 0.18);
    // the disc: faint maria, a brighter limb
    vec3 t1 = normalize(cross(uMoonDir, vec3(0.0, 1.0, 0.0)));
    vec3 t2 = cross(t1, uMoonDir);
    vec2 mp = vec2(dot(d, t1), dot(d, t2)) / uMoonR;
    float disk = smoothstep(1.0, 0.985, length(mp));
    float maria = fbm(mp * 2.2 + 4.0);
    vec3 moon = moonCol * (2.1 - smoothstep(0.45, 0.75, maria) * 0.7 + pow(length(mp), 6.0) * 0.6);
    c = mix(c, moon, disk);
    // cloud, drifting: dark where it's thick, silver where the moon lights its edge
    vec2 cp = d.xz / max(el + 0.18, 0.06) * 0.55 + vec2(uTime * 0.012, uTime * 0.004);
    float cl = smoothstep(0.42, 0.78, fbm(cp)) * smoothstep(-0.05, 0.12, el);
    float rimLit = exp(-ang * ang / (uMoonR * uMoonR * 6.0));
    c = mix(c, c * 0.32 + vec3(0.035, 0.03, 0.06), cl * 0.85) + moonCol * cl * (1.0 - cl) * rimLit * 1.4;
    // lightning: the sky flares from inside the cloud, and a bolt forks down to the horizon
    if (uBolt > 0.0){
      vec3 b1 = normalize(cross(uBoltDir, vec3(0.0, 1.0, 0.0)));
      float bx = dot(d, b1), by = el;
      float top = 0.55, bot = -0.01;
      float k = clamp((top - by) / (top - bot), 0.0, 1.0);
      float path = (vn(vec2(by * 14.0, uBoltSeed)) - 0.5) * 0.11 + (vn(vec2(by * 55.0, uBoltSeed + 3.0)) - 0.5) * 0.03;
      float fork = (vn(vec2(by * 9.0, uBoltSeed + 7.0)) - 0.5) * 0.2 * smoothstep(0.25, 0.0, by);
      float front = step(0.0, dot(d, uBoltDir));
      float on = step(bot, by) * step(by, top) * front;
      float w = 0.0016 + 0.002 * (1.0 - k);
      float core = exp(-pow((bx - path) / w, 2.0)) + 0.6 * exp(-pow((bx - path - fork) / (w * 0.8), 2.0)) * smoothstep(0.3, 0.0, by);
      float glow = exp(-abs(bx - path) * 28.0);
      c += vec3(0.75, 0.85, 1.0) * uBolt * (on * (core * 14.0 + glow * 0.9) + 0.55 + 0.6 * cl);
    }
    return c;
  }

  void main(){
    vec3 d = normalize(vDir);
    float u = atan(d.z, d.x) * 0.15915494 + 0.5;
    float v = asin(clamp(d.y, -1.0, 1.0)) * 0.31830989 + 0.5;
    // gradients from a seam-free copy of u, so the mip level doesn't jump where atan wraps
    float u2 = fract(u + 0.5) - 0.5;
    vec2 dx = vec2(dFdx(u), dFdx(v)), dy = vec2(dFdy(u), dFdy(v));
    vec2 dx2 = vec2(dFdx(u2), dFdx(v)), dy2 = vec2(dFdy(u2), dFdy(v));
    if (abs(dx2.x) < abs(dx.x)) { dx = dx2; dy = dy2; }
    vec4 t = textureGrad(tSky, vec2(u, v), dx, dy);
    // the city is premultiplied over a transparent sky: the storm shows through where no tower stands
    vec3 col = pow(t.rgb, vec3(2.2)) * uRange + storm(d) * (1.0 - t.a);
    // haze: the far towers sink into the pale mist, most of all low down and toward the moon
    float mu = max(dot(d, uMoonDir), 0.0);
    float mist = uMist * exp(-abs(d.y - 0.02) * 9.0) * (0.55 + 0.45 * mu * mu);
    col = mix(col, vec3(0.34, 0.31, 0.45) * (1.0 + uBolt * 1.5), clamp(mist, 0.0, 0.85));
    gl_FragColor = vec4(col * uBright, 1.0);
  }`;

const RAIN_VERT = /* glsl */ `
  attribute vec4 aSeed; uniform float uTime; uniform vec3 uCam; uniform vec3 uBox; uniform vec3 uWind;
  varying float vA;
  void main(){
    // each drop falls through a box that travels with the camera, wrapping round
    vec3 p = aSeed.xyz * uBox;
    float fall = 7.5 + aSeed.w * 3.0;
    p.y = mod(aSeed.y * uBox.y - uTime * fall, uBox.y);
    p.xz += uWind.xz * (uBox.y - p.y) * 0.08;
    vec3 c = floor(uCam / uBox) * uBox;
    vec3 wp = c + mod(p - (uCam - c) + uBox * 0.5, uBox) + uCam - uBox * 0.5;
    wp.y = p.y - 0.4;
    vec3 dir = normalize(vec3(uWind.x * 0.08, -1.0, uWind.z * 0.08));
    float len = 0.25 + aSeed.w * 0.2;
    vec3 side = normalize(cross(dir, normalize(wp - uCam))) * 0.008;
    vec3 v = wp + dir * position.y * len + side * position.x;
    vA = (1.0 - position.y) * 0.5 * smoothstep(0.0, 0.5, wp.y) * smoothstep(30.0, 4.0, length(wp - uCam));
    gl_Position = projectionMatrix * viewMatrix * vec4(v, 1.0);
  }`;
const RAIN_FRAG = /* glsl */ `uniform vec3 uColor; varying float vA; void main(){ gl_FragColor = vec4(uColor * vA, 1.0); }`;

const SPLASH_VERT = /* glsl */ `
  attribute vec3 aSeed; uniform float uTime; varying vec2 vQ; varying float vPh;
  void main(){
    float ph = fract(uTime * (1.4 + aSeed.z) + aSeed.z * 7.0);
    vec2 cell = vec2(floor(uTime * (1.4 + aSeed.z) + aSeed.z * 7.0));
    vec2 jitter = fract(sin(vec2(dot(cell + aSeed.xy, vec2(12.9, 78.2)), dot(cell + aSeed.yx, vec2(39.3, 11.1)))) * 43758.5) - 0.5;
    vec2 c = (aSeed.xy - 0.5) * vec2(13.0, 8.6) + jitter * 1.2;
    float r = 0.04 + ph * 0.16;
    vQ = position.xy; vPh = ph;
    gl_Position = projectionMatrix * viewMatrix * vec4(c.x + position.x * r, 0.006, c.y + position.y * r, 1.0);
  }`;
const SPLASH_FRAG = /* glsl */ `uniform vec3 uColor; varying vec2 vQ; varying float vPh;
  void main(){ float d = length(vQ); float ring = smoothstep(0.12, 0.0, abs(d - 0.85)) * (1.0 - vPh); gl_FragColor = vec4(uColor * ring, 1.0); }`;

interface NeonPiece { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; base: THREE.Color; flicker: number; phase: number }

const _rw = new THREE.Vector3(), _rv = new THREE.Vector3(), _rl = new THREE.Vector3(), _rt = new THREE.Vector3(), _rp = new THREE.Vector3();
const _rRot = new THREE.Matrix4(), _rPlane = new THREE.Plane(), _rClip = new THREE.Vector4(), _rQ = new THREE.Vector4();
const _hideVis: boolean[] = [];

export class PlanarReflection {
  rt: THREE.WebGLRenderTarget;
  cam = new THREE.PerspectiveCamera();
  matrix = new THREE.Matrix4();
  private n = new THREE.Vector3(0, 1, 0);
  constructor(public scale: number) {
    this.rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 0 });
  }
  setSize(w: number, h: number): void { this.rt.setSize(Math.max(64, Math.round(w * this.scale)), Math.max(64, Math.round(h * this.scale))); }

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    // (scratch, not new vectors: this runs every frame)
    const n = this.n, cw = _rw.setFromMatrixPosition(camera.matrixWorld);
    if (cw.y <= 0.01) return;
    const view = _rv.set(0, 0, 0).sub(cw).reflect(n).negate();
    const rot = _rRot.extractRotation(camera.matrixWorld);
    const look = _rl.set(0, 0, -1).applyMatrix4(rot).add(cw);
    const target = _rt.set(0, 0, 0).sub(look).reflect(n).negate();
    const vc = this.cam;
    vc.position.copy(view);
    vc.up.set(0, 1, 0).applyMatrix4(rot).reflect(n);
    vc.lookAt(target);
    vc.far = camera.far; vc.near = camera.near;
    vc.updateMatrixWorld();
    vc.projectionMatrix.copy(camera.projectionMatrix);
    this.matrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    this.matrix.multiply(vc.projectionMatrix).multiply(vc.matrixWorldInverse);
    // oblique near plane at the floor (Lengyel), so nothing below it shows in the reflection
    const plane = _rPlane.setFromNormalAndCoplanarPoint(n, _rp.set(0, 0.002, 0)).applyMatrix4(vc.matrixWorldInverse);
    const clip = _rClip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const pm = vc.projectionMatrix, e = pm.elements;
    const q = _rQ.set((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
    clip.multiplyScalar(2 / clip.dot(q));
    e[2] = clip.x; e[6] = clip.y; e[10] = clip.z + 1; e[14] = clip.w;
    vc.projectionMatrixInverse.copy(pm).invert();
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(this.rt);
    renderer.clear();
    renderer.render(scene, vc);
    renderer.setRenderTarget(prev);
  }
}

export class Stage {
  group = new THREE.Group();
  arena: THREE.Mesh | null = null;
  arenaMat: THREE.ShaderMaterial;
  arenaMatPlain: THREE.ShaderMaterial; // for the reflection pass (it can't sample its own target)
  neon: NeonPiece[] = [];
  sky: THREE.Mesh;
  rain: THREE.Mesh;
  splash: THREE.Mesh;
  reflection: PlanarReflection | null = null;
  dyn: { pos: THREE.Vector4; col: THREE.Color; base: THREE.Color; life: number; decay: number; owner: unknown }[] = [];
  blobs: THREE.Vector4[] = Array.from({ length: 6 }, () => new THREE.Vector4());
  lights: { sign: THREE.PointLight; edgeA: THREE.PointLight; edgeB: THREE.PointLight; skyA: THREE.PointLight; skyB: THREE.PointLight; door: THREE.PointLight; moon: THREE.DirectionalLight; rim: THREE.DirectionalLight; hemi: THREE.HemisphereLight };
  starLevel = 0;

  constructor(private tier: TierCfg, lightTex: THREE.Texture, envCube: THREE.Texture, skyTex: THREE.Texture, gltf: THREE.Group) {
    const lite = tier.reflection <= 0;
    for (let i = 0; i < MAX_DYN; i++) this.dyn.push({ pos: new THREE.Vector4(0, 0, 0, 0), col: new THREE.Color(0, 0, 0), base: new THREE.Color(), life: 0, decay: 1, owner: null });
    const uniforms = {
      tLight: { value: lightTex }, uRange: { value: RANGES.lightmap }, uGain: { value: 0.72 }, // uGain: the bake is lit for the eye in Blender; the fighters need a darker stage to stand out
      tEnv: { value: envCube }, uEnvMax: { value: 6 },
      uCam: { value: new THREE.Vector3() }, uTime: { value: 0 }, uRain: { value: 1 },
      uDynPos: { value: this.dyn.map((d) => d.pos) }, uDynCol: { value: this.dyn.map((d) => d.col) },
      uBlobs: { value: this.blobs }, uReflMatrix: { value: new THREE.Matrix4() },
      tRefl: { value: null as THREE.Texture | null }, uReflTexel: { value: new THREE.Vector2(1 / 512, 1 / 256) },
      uStar: { value: 0 }, uStarCol: { value: new THREE.Color(0.5, 0.6, 1) },
    };
    this.arenaMat = new THREE.ShaderMaterial({ vertexShader: ARENA_VERT, fragmentShader: ARENA_FRAG, uniforms,
      defines: lite ? { LITE: 1 } : { REFLECT: 1 } });
    this.arenaMatPlain = new THREE.ShaderMaterial({ vertexShader: ARENA_VERT, fragmentShader: ARENA_FRAG, uniforms, defines: { LITE: 1 } });
    if (!lite) this.reflection = new PlanarReflection(tier.reflection);

    gltf.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const src = m.material as THREE.MeshStandardMaterial;
      if (m.name.startsWith('arena') || (src.name && /ArenaBaked/i.test(src.name))) {
        m.material = this.arenaMat;
        this.arena = m;
      } else {
        // neon: its glTF emissive colour x strength, drawn unlit and HDR, so the bloom picks it up
        const base = new THREE.Color().copy(src.emissive || new THREE.Color(1, 1, 1)).multiplyScalar((src.emissiveIntensity || 1) * 0.16);
        const mat = new THREE.MeshBasicMaterial({ color: base.clone() });
        m.material = mat;
        const name = m.name || '';
        const flicker = /chev|tick/.test(name) ? 0.35 : /beacon/.test(name) ? 1 : /sign_ring_inner/.test(name) ? 0.15 : 0.04;
        this.neon.push({ mesh: m, mat, base, flicker, phase: Math.random() * 100 });
      }
    });
    this.group.add(gltf);

    // the sky: the city panorama on a sphere that never gets closer
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(400, 48, 24), new THREE.ShaderMaterial({
      vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false,
      uniforms: {
        tSky: { value: skyTex }, uRange: { value: RANGES.backdrop }, uBright: { value: 1 },
        uMoonDir: { value: new THREE.Vector3(0, 0.2, -1).normalize() }, uMoonR: { value: 0.2 }, uTime: { value: 0 }, uMist: { value: 0.6 },
        uBolt: { value: 0 }, uBoltDir: { value: new THREE.Vector3(0.4, 0, -1).normalize() }, uBoltSeed: { value: 0 },
      },
    }));
    this.sky.renderOrder = -10;
    this.sky.frustumCulled = false;
    this.group.add(this.sky);

    // rain: thin streaks in a box that follows the camera, and rings where it lands
    const n = tier.rain;
    const rg = new THREE.InstancedBufferGeometry();
    rg.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
    rg.setIndex([0, 1, 2, 0, 2, 3]);
    const seeds = new Float32Array(n * 4);
    for (let i = 0; i < n * 4; i++) seeds[i] = Math.random();
    rg.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
    rg.instanceCount = n;
    this.rain = new THREE.Mesh(rg, new THREE.ShaderMaterial({
      vertexShader: RAIN_VERT, fragmentShader: RAIN_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uBox: { value: new THREE.Vector3(22, 12, 22) },
        uWind: { value: new THREE.Vector3(0.6, 0, 0.25) }, uColor: { value: new THREE.Color(0.55, 0.62, 0.8).multiplyScalar(0.55) } },
    }));
    this.rain.frustumCulled = false;
    this.group.add(this.rain);
    const sn = Math.round(n * 0.12);
    const sg = new THREE.InstancedBufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    sg.setIndex([0, 1, 2, 0, 2, 3]);
    const ss = new Float32Array(sn * 3);
    for (let i = 0; i < sn * 3; i++) ss[i] = Math.random();
    sg.setAttribute('aSeed', new THREE.InstancedBufferAttribute(ss, 3));
    sg.instanceCount = sn;
    this.splash = new THREE.Mesh(sg, new THREE.ShaderMaterial({
      vertexShader: SPLASH_VERT, fragmentShader: SPLASH_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(0.5, 0.55, 0.7).multiplyScalar(0.35) } },
    }));
    this.splash.frustumCulled = false;
    this.group.add(this.splash);

    // real lights for the fighters (the arena is baked; these match its neon so the bodies sit in the same light)
    const L = (c: number, i: number, d: number, x: number, y: number, z: number) => {
      const l = new THREE.PointLight(c, i, d, 1.6);
      l.position.set(x, y, z);
      this.group.add(l);
      return l;
    };
    this.lights = {
      sign: L(0xff1a80, 60, 22, -8.0, 4.6, 0),
      edgeA: L(0x1ab8ff, 7, 7, 0, 0.25, 4.4),
      edgeB: L(0x1ab8ff, 7, 7, 0, 0.25, -4.4),
      skyA: L(0xff9a50, 6, 4, 4.3, -0.15, 0),
      skyB: L(0xff9a50, 6, 4, -4.3, -0.15, 0),
      door: L(0xffa040, 8, 8, 6.4, 2.4, 0),
      moon: new THREE.DirectionalLight(0x8090ff, 0.35),
      rim: new THREE.DirectionalLight(0xc0d0ff, 2.2),
      hemi: new THREE.HemisphereLight(0x3a3060, 0x100810, 0.5),
    };
    this.lights.moon.position.set(3, 10, 2);
    this.group.add(this.lights.moon, this.lights.rim, this.lights.rim.target, this.lights.hemi);
  }

  // ---------------------------------------------------------------- lightning
  private pulses: number[] = [];
  private boltPower = 0;
  private nextBolt = 4 + Math.random() * 4;
  /** how bright the sky is from lightning right now (0 when it's dark): other systems light the fighters with it */
  boltLevel = 0;
  /** the storm keeps its own time; off for posed shots */
  storm = true;
  onThunder: (delay: number, power: number) => void = () => {};

  /** a strike of lightning: two or three quick flares behind the skyline, then the thunder, later the further it was */
  lightning(time: number, power = 1, dir?: THREE.Vector3): void {
    const su = (this.sky.material as THREE.ShaderMaterial).uniforms;
    const md = su.uMoonDir.value as THREE.Vector3;
    if (dir) (su.uBoltDir.value as THREE.Vector3).copy(dir).setY(0).normalize();
    else {
      const side = Math.random() < 0.5 ? -1 : 1;
      const az = Math.atan2(md.x, md.z) + side * (0.38 + Math.random() * 0.75);
      (su.uBoltDir.value as THREE.Vector3).set(Math.sin(az), 0, Math.cos(az));
    }
    su.uBoltSeed.value = Math.random() * 100;
    const r = Math.random();
    this.pulses = r < 0.5 ? [time, time + 0.08 + r * 0.06, time + 0.22 + r * 0.1] : [time, time + 0.12];
    this.boltPower = power;
    this.onThunder(dir ? 0.12 : 0.5 + Math.random() * 1.6, power);
  }

  /** a burst of light at a point: impacts, KOs, guard breaks. Lights the floor, walls and the fighters. */
  flash(x: number, y: number, z: number, col: THREE.Color, intensity: number, radius: number, decay = 8): void {
    let best = this.dyn[0];
    for (const d of this.dyn) if (d.life * d.base.r + d.life * d.base.g < best.life * best.base.r + best.life * best.base.g) best = d;
    best.pos.set(x, y, z, radius);
    best.base.copy(col).multiplyScalar(intensity);
    best.col.copy(best.base);
    best.life = 1; best.decay = decay; best.owner = null;
  }

  /** a light that something carries (a Spark in flight): call it every frame; it keeps its slot and fades when it stops */
  lamp(owner: unknown, x: number, y: number, z: number, col: THREE.Color, intensity: number, radius: number): void {
    let best = this.dyn.find((d) => d.owner === owner && d.life > 0);
    if (!best) {
      best = this.dyn[0];
      for (const d of this.dyn) if (d.life * d.base.r + d.life * d.base.g < best.life * best.base.r + best.life * best.base.g) best = d;
    }
    best.pos.set(x, y, z, radius);
    best.base.copy(col).multiplyScalar(intensity);
    best.col.copy(best.base);
    best.life = 1; best.decay = 14; best.owner = owner;
  }

  setBlob(i: number, x: number, z: number, r: number, s: number): void { this.blobs[i].set(x, z, r, s); }

  update(dt: number, time: number, camera: THREE.PerspectiveCamera, rimFrom: THREE.Vector3): void {
    const u = this.arenaMat.uniforms;
    u.uTime.value = time;
    (u.uCam.value as THREE.Vector3).copy(camera.position);
    for (const d of this.dyn) {
      d.life = Math.max(0, d.life - dt * d.decay);
      d.col.copy(d.base).multiplyScalar(d.life * d.life);
      if (d.life <= 0) d.pos.w = 0;
    }
    for (const n of this.neon) {
      const t = time * 7 + n.phase;
      let f = 1;
      if (n.flicker >= 1) f = 0.15 + 0.85 * (Math.sin(time * 2.2 + n.phase) > 0.6 ? 1 : 0); // beacons blink
      else if (n.flicker > 0) f = 1 - n.flicker * (Math.sin(t) * Math.sin(t * 2.7) > 0.55 ? 1 : 0) - n.flicker * 0.3 * Math.max(0, Math.sin(t * 13.1));
      n.mat.color.copy(n.base).multiplyScalar(f);
    }
    const rm = this.rain.material as THREE.ShaderMaterial;
    rm.uniforms.uTime.value = time;
    (rm.uniforms.uCam.value as THREE.Vector3).copy(camera.position);
    (this.splash.material as THREE.ShaderMaterial).uniforms.uTime.value = time;
    this.sky.position.copy(camera.position);
    const su = (this.sky.material as THREE.ShaderMaterial).uniforms;
    su.uTime.value = time;
    if (this.storm && time >= this.nextBolt) { this.lightning(time, 0.45 + Math.random() * 0.5); this.nextBolt = time + 7 + Math.random() * 12; }
    let lv = 0;
    for (const p of this.pulses) if (time >= p) lv += Math.exp(-(time - p) * 15);
    if (this.pulses.length && time - this.pulses[this.pulses.length - 1] > 1.2) this.pulses = [];
    this.boltLevel = Math.min(1.5, lv) * this.boltPower;
    su.uBolt.value = this.boltLevel;
    this.lights.rim.intensity = 2.2 + this.boltLevel * 7;
    this.lights.hemi.intensity = 0.5 + this.boltLevel * 1.8;
    // the rim light sits behind the fighters as the camera sees them, so their silhouettes always catch it
    this.lights.rim.position.copy(rimFrom);
    this.lights.rim.target.position.set(0, 1, 0);
    u.uStar.value = this.starLevel;
  }

  /** before the main render: the floor's reflection */
  renderReflection(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, hide: THREE.Object3D[]): void {
    if (!this.reflection || !this.arena) return;
    this.arena.material = this.arenaMatPlain;
    _hideVis.length = 0;
    for (const o of hide) { _hideVis.push(o.visible); o.visible = false; }
    this.rain.visible = false; this.splash.visible = false;
    this.reflection.render(renderer, scene, camera);
    for (let i = 0; i < hide.length; i++) hide[i].visible = _hideVis[i];
    this.rain.visible = true; this.splash.visible = true;
    this.arena.material = this.arenaMat;
    const u = this.arenaMat.uniforms;
    u.tRefl.value = this.reflection.rt.texture;
    (u.uReflMatrix.value as THREE.Matrix4).copy(this.reflection.matrix);
    (u.uReflTexel.value as THREE.Vector2).set(1 / this.reflection.rt.width, 1 / this.reflection.rt.height);
  }

  setSize(w: number, h: number): void { this.reflection?.setSize(w, h); }
}
