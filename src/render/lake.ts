// SHALLOWS: an endless lake at dawn, a hand's depth of still water over a sunken stone terrace. The terrace is the
// ring (its edges, seen through the water, are where the fight is bounded); beyond it the lake goes deep and runs out
// to a pale horizon, with far ridges washed into the haze. Nothing here is baked: the sky, the water and the stone are
// shaders, so the stage costs one draw for the water, one for the sky, a few for the posts and one for the drops.
//
// - The water mirrors the fighters (the planar reflection the rooftop uses) and the sky; where the camera looks down
//   steeply it shows the stone beneath, with caustics moving on it.
// - Rings: single drops fall now and then (the same hash places the falling drop and the ring it leaves), and the
//   fighters' feet and blows set their own rings going (ripple()).
// - The fighters are lit by a low warm sun, a cool sky and a rim behind them; their reflections of the world come from
//   this sky, pre-filtered (envMap()).
import * as THREE from 'three';
import type { TierCfg } from './device';
import { PlanarReflection, MAX_DYN } from './stage';

/** the terrace under the water: the fight's bounds (TUNE.arena 6.6 x 4.2) plus a step */
const TX = 7.0, TZ = 4.6;
const DROPS = 18;
const RIPS = 16;

const NOISE = /* glsl */ `
  float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
  float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++){ s += a * vn(p); p = p * 2.03 + 11.7; a *= 0.5; } return s; }
`;

// the sky, as a function of direction: the dome draws it and the water reflects it where the planar pass can't
const SKY = /* glsl */ `
  uniform vec3 uSunDir; uniform float uTime; uniform float uGlow;
  vec3 horizonCol(vec3 d){
    float sd = max(dot(normalize(vec3(d.x, 0.0, d.z)), normalize(vec3(uSunDir.x, 0.0, uSunDir.z))), 0.0);
    // blue round the lake, warming to apricot toward the sun: dawn reaches a long way round a low sun
    return mix(vec3(0.20, 0.42, 0.66), vec3(0.98, 0.58, 0.38), pow(sd, 2.2) * 0.72);
  }
  vec3 skyCol(vec3 d){
    float h = d.y;
    float sd = max(dot(d, uSunDir), 0.0);
    vec3 hor = horizonCol(d);
    vec3 zen = vec3(0.012, 0.11, 0.40);
    vec3 c = mix(hor, zen, pow(clamp(h, 0.0, 1.0), 0.45));
    // the dawn: a warm glow low round the sun, the disc itself
    c += vec3(0.95, 0.52, 0.30) * pow(sd, 6.0) * 0.5 * exp(-max(h, 0.0) * 3.0);
    c += vec3(1.0, 0.88, 0.74) * (smoothstep(0.9997, 0.99985, sd) * 1.6 + pow(sd, 120.0) * 0.12);
    // high thin cloud, lit from below on the sun's side
    if (h > 0.0) {
      vec2 p = d.xz / (h + 0.12) * 0.55 + vec2(uTime * 0.003, uTime * 0.001);
      float n = fbm(p * 1.3) * 0.65 + fbm(p * 4.1 + 3.0) * 0.35;
      float cl = smoothstep(0.5, 0.8, n) * smoothstep(0.0, 0.18, h) * (1.0 - smoothstep(0.55, 0.95, h));
      vec3 cc = mix(vec3(0.62, 0.7, 0.84), vec3(0.85, 0.62, 0.5), pow(sd, 2.0) * 0.8);
      c = mix(c, cc * (0.85 + 0.3 * sd), cl * 0.7);
    }
    // far ridges, three washes, paler the further they stand; open sky between them
    vec2 a2 = normalize(vec2(d.x, d.z) + 1e-5);
    for (int i = 2; i >= 0; i--) {
      float fi = float(i);
      float mask = smoothstep(0.42, 0.62, fbm(a2 * 1.4 + fi * 5.3 + 2.0));
      float r = (0.014 + 0.05 * (1.0 - fi * 0.28)) * fbm(a2 * (3.0 + fi * 2.6) + fi * 9.1) * mask;
      float m = smoothstep(r + 0.002, r - 0.002, h) * step(-0.004, h);
      vec3 ink = mix(hor, vec3(0.10, 0.19, 0.34), 0.62 - fi * 0.2);
      c = mix(c, ink, m);
    }
    // the haze along the waterline, and below it the far water, which is the horizon again
    c = mix(c, hor * 1.08, exp(-abs(h) * 38.0) * 0.75);
    if (h < 0.0) c = mix(hor, vec3(0.08, 0.2, 0.34), smoothstep(0.0, -0.3, h));
    return c * uGlow;
  }
`;

const SKY_VERT = /* glsl */ `varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`;
const SKY_FRAG = /* glsl */ `
  uniform float uBright; varying vec3 vDir;
  ${NOISE}
  ${SKY}
  void main(){ gl_FragColor = vec4(skyCol(normalize(vDir)) * uBright, 1.0); }`;

const WATER_VERT = /* glsl */ `
  varying vec3 vWorld; varying vec4 vRefl; uniform mat4 uReflMatrix;
  void main(){
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz; vRefl = uReflMatrix * w;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;

// a drop: which one falls where, and when (the drops' vertex shader and the water agree on it)
const DROP_FN = /* glsl */ `
  // x, z: where it lands; y: seconds since it landed (negative while it falls); w: how big it is
  vec4 dropAt(float i, float t){
    float per = 3.0 + 4.0 * fract(sin(i * 12.9898) * 43758.5);
    float off = fract(sin(i * 78.233) * 12345.6) * per;
    float k = floor((t + off) / per);
    float lt = t + off - k * per;
    vec2 s = vec2(fract(sin(dot(vec2(i, k), vec2(12.99, 78.23))) * 43758.5), fract(sin(dot(vec2(k, i), vec2(39.35, 11.13))) * 24634.6));
    vec2 p = (s - 0.5) * vec2(22.0, 15.0);
    return vec4(p.x, p.y, lt - 0.6, 0.6 + 0.4 * fract(s.x * 7.1 + s.y * 3.3));
  }
`;

const WATER_FRAG = /* glsl */ `
  uniform vec3 uCam; uniform float uGain;
  uniform vec4 uRip[${RIPS}];
  uniform vec4 uDynPos[${MAX_DYN}]; uniform vec3 uDynCol[${MAX_DYN}];
  uniform vec4 uBlobs[6];
  #ifdef REFLECT
  uniform sampler2D tRefl;
  #endif
  varying vec3 vWorld; varying vec4 vRefl;
  ${NOISE}
  ${SKY}
  ${DROP_FN}

  // one ring: its slope at distance d, r out from where it started, fading with age and distance
  float ring(float d, float age, float amp){
    float r = age * 0.85;
    float x = d - r;
    return amp * sin(x * 34.0) * exp(-x * x * 55.0) * exp(-age * 1.3) / (1.0 + r * 3.0);
  }

  vec2 slope(vec2 p){
    // the breath of the lake: the faintest swell
    vec2 g = vec2(vn(p * 0.6 + uTime * 0.05) - 0.5, vn(p * 0.6 + 7.0 - uTime * 0.04) - 0.5) * 0.02;
    g += vec2(vn(p * 3.1 + uTime * 0.2) - 0.5, vn(p * 3.1 + 3.0 - uTime * 0.17) - 0.5) * 0.006;
    for (int i = 0; i < ${DROPS}; i++){
      vec4 q = dropAt(float(i), uTime);
      if (q.z < 0.0 || q.z > 2.6) continue;
      vec2 dd = p - q.xy; float d = length(dd);
      if (d > 3.0) continue;
      g += dd / max(d, 1e-3) * ring(d, q.z, 0.05 * q.w);
    }
    for (int i = 0; i < ${RIPS}; i++){
      vec4 q = uRip[i];
      float age = uTime - q.z;
      if (q.w <= 0.0 || age < 0.0 || age > 3.0) continue;
      vec2 dd = p - q.xy; float d = length(dd);
      g += dd / max(d, 1e-3) * ring(d, age, 0.08 * q.w);
    }
    return g;
  }

  // the terrace: pale stone flags in courses, a darker kerb, then the step down into the deep
  vec3 floorCol(vec2 p, out float depth){
    vec2 e = vec2(${TX.toFixed(2)}, ${TZ.toFixed(2)}) - abs(p);
    float inside = min(e.x, e.y);
    depth = inside > 0.0 ? 0.0 : clamp(-inside * 0.6, 0.0, 1.0);
    vec2 q = p / 1.15;
    q.x += step(1.0, mod(floor(q.y), 2.0)) * 0.5;
    vec2 f = fract(q), id = floor(q);
    float grout = smoothstep(0.0, 0.025, f.x) * smoothstep(1.0, 0.975, f.x) * smoothstep(0.0, 0.025, f.y) * smoothstep(1.0, 0.975, f.y);
    float tone = 0.86 + 0.14 * h21(id) + 0.12 * (vn(p * 3.0) - 0.5) + 0.06 * (vn(p * 17.0) - 0.5);
    vec3 stone = vec3(0.40, 0.40, 0.37) * tone * mix(0.5, 1.0, grout);
    float kerb = smoothstep(0.42, 0.38, inside);
    stone = mix(stone, vec3(0.24, 0.27, 0.28) * (0.9 + 0.2 * vn(p * 5.0)), kerb);
    // caustics: bright threads that drift over the stone
    float c1 = vn(p * 2.2 + vec2(uTime * 0.35, uTime * 0.21));
    float c2 = vn(p * 2.9 - vec2(uTime * 0.27, -uTime * 0.31) + 4.0);
    float caus = pow(1.0 - abs(c1 - c2), 14.0);
    stone += vec3(0.75, 0.9, 1.0) * caus * 0.12;
    // the deep: the stone falls away into blue
    vec3 deep = vec3(0.01, 0.05, 0.11);
    return mix(stone, deep, smoothstep(0.0, 1.0, depth));
  }

  void main(){
    vec2 p = vWorld.xz;
    vec3 toCam = uCam - vWorld;
    float dist = length(toCam);
    vec3 V = toCam / dist;
    vec2 g = slope(p) * (1.0 - smoothstep(20.0, 60.0, dist));
    vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
    float cosT = clamp(dot(N, V), 0.0, 1.0);
    float fres = 0.02 + 0.98 * pow(1.0 - cosT, 5.0);
    // a mirror: still water this shallow, over pale stone, gives back most of the sky
    float refl = mix(0.55, 1.0, fres);
    vec3 R = reflect(-V, N);
    #ifdef REFLECT
    vec3 rc = texture2D(tRefl, vRefl.xy / vRefl.w + g * 0.5).rgb;
    #else
    vec3 rc = skyCol(R);
    #endif
    // what's under the water: seen a little off where it is (the bend at the surface), darkened by the fighters
    float depth;
    vec3 below = floorCol(p - g * 0.6 - V.xz * 0.02, depth);
    float sh = 1.0;
    for (int i = 0; i < 6; i++){
      vec4 b = uBlobs[i];
      if (b.z <= 0.0) continue;
      float d = length(p - b.xy) / b.z;
      sh *= 1.0 - b.w * 0.8 * smoothstep(1.0, 0.0, d);
    }
    vec3 light = vec3(1.0, 0.93, 0.84) * 0.9 + vec3(0.45, 0.6, 0.85) * 0.35;
    below *= light * sh * vec3(0.55, 0.8, 0.92);
    vec3 col = mix(below, rc, refl);
    // the glint of the sun in the rings
    float sd = max(dot(R, uSunDir), 0.0);
    col += vec3(1.0, 0.86, 0.7) * pow(sd, 600.0) * 0.5 * uGlow;
    // impact light on the surface
    for (int i = 0; i < ${MAX_DYN}; i++){
      vec4 q = uDynPos[i];
      if (q.w <= 0.0) continue;
      vec3 L = q.xyz - vWorld; float d2 = dot(L, L);
      float att = 1.0 / (1.0 + d2 / (q.w * q.w)) * smoothstep(q.w * 4.0, q.w * 1.5, sqrt(d2));
      col += uDynCol[i] * att * 0.12 * (0.4 + 0.6 * max(dot(N, normalize(L)), 0.0));
    }
    // and away into the haze: the lake becomes the horizon
    col = mix(col, horizonCol(-V) * uGlow, smoothstep(25.0, 180.0, dist));
    gl_FragColor = vec4(col * uGain, 1.0);
  }`;

const DROP_VERT = /* glsl */ `
  attribute float aI; uniform float uTime; varying float vA; varying vec2 vQ;
  ${DROP_FN}
  void main(){
    vec4 q = dropAt(aI, uTime);
    float t = q.z + 0.6; // 0..0.6 while it falls
    float y = 2.4 * (1.0 - (t / 0.6) * (t / 0.6));
    vA = (q.z < 0.0 ? 1.0 : 0.0) * smoothstep(0.0, 0.1, t);
    // a splash: a bright point for a breath after it lands
    float sp = q.z >= 0.0 && q.z < 0.12 ? 1.0 - q.z / 0.12 : 0.0;
    vA = max(vA, sp);
    float len = q.z < 0.0 ? 0.14 : 0.03;
    vQ = position.xy;
    vec3 wp = vec3(q.x, max(y, 0.01), q.y);
    vec4 mv = viewMatrix * vec4(wp, 1.0);
    mv.xy += vec2(position.x * 0.01, position.y * len);
    gl_Position = projectionMatrix * mv;
  }`;
const DROP_FRAG = /* glsl */ `uniform vec3 uColor; varying float vA; varying vec2 vQ;
  void main(){ float a = vA * (1.0 - abs(vQ.x)) * smoothstep(-1.0, 0.4, vQ.y); gl_FragColor = vec4(uColor * a, 1.0); }`;

export class LakeStage {
  readonly id = 'lake';
  readonly name = 'Shallows';
  group = new THREE.Group();
  water: THREE.Mesh;
  arenaMat: THREE.ShaderMaterial;
  sky: THREE.Mesh;
  drops: THREE.Mesh;
  reflection: PlanarReflection | null = null;
  dyn: { pos: THREE.Vector4; col: THREE.Color; base: THREE.Color; life: number; decay: number; owner: unknown }[] = [];
  blobs: THREE.Vector4[] = Array.from({ length: 6 }, () => new THREE.Vector4());
  rips: THREE.Vector4[] = Array.from({ length: RIPS }, () => new THREE.Vector4());
  private ripNext = 0;
  private now = 0;
  sunDir = new THREE.Vector3(-0.55, 0.16, -0.82).normalize();
  lights: { sun: THREE.DirectionalLight; rim: THREE.DirectionalLight; hemi: THREE.HemisphereLight };
  boltLevel = 0;
  storm = false;
  starLevel = 0;
  onThunder: (delay: number, power: number) => void = () => {};
  private glow = 0;
  private skyU: Record<string, THREE.IUniform>;

  constructor(tier: TierCfg) {
    const lite = tier.reflection <= 0;
    for (let i = 0; i < MAX_DYN; i++) this.dyn.push({ pos: new THREE.Vector4(0, 0, 0, 0), col: new THREE.Color(0, 0, 0), base: new THREE.Color(), life: 0, decay: 1, owner: null });
    // one set of sky uniforms, shared by the dome, the water and the drops
    this.skyU = { uSunDir: { value: this.sunDir }, uTime: { value: 0 }, uGlow: { value: 1 } };
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(400, 48, 24), new THREE.ShaderMaterial({
      vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false,
      uniforms: { ...this.skyU, uBright: { value: 1 } },
    }));
    this.sky.renderOrder = -10;
    this.sky.frustumCulled = false;
    this.group.add(this.sky);

    this.arenaMat = new THREE.ShaderMaterial({
      vertexShader: WATER_VERT, fragmentShader: WATER_FRAG, defines: lite ? {} : { REFLECT: 1 },
      uniforms: {
        ...this.skyU, uCam: { value: new THREE.Vector3() }, uGain: { value: 1 },
        uRip: { value: this.rips }, uDynPos: { value: this.dyn.map((d) => d.pos) }, uDynCol: { value: this.dyn.map((d) => d.col) },
        uBlobs: { value: this.blobs }, uReflMatrix: { value: new THREE.Matrix4() }, tRefl: { value: null as THREE.Texture | null },
      },
    });
    // the water: a disc out to the haze, finer near the middle
    this.water = new THREE.Mesh(new THREE.CircleGeometry(320, 96).rotateX(-Math.PI / 2), this.arenaMat);
    this.water.frustumCulled = false;
    this.group.add(this.water);
    if (!lite) this.reflection = new PlanarReflection(tier.reflection);

    // the posts at the terrace's corners, each with a lamp of pale blue glass, standing in the water
    const stone = new THREE.MeshStandardMaterial({ color: 0x8d8a82, roughness: 0.85, metalness: 0 });
    const glass = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.55, 0.85, 1.3) });
    const postG = new THREE.CylinderGeometry(0.13, 0.17, 0.75, 8).translate(0, 0.375, 0);
    const capG = new THREE.CylinderGeometry(0.2, 0.15, 0.08, 8).translate(0, 0.79, 0);
    const orbG = new THREE.IcosahedronGeometry(0.09, 2).translate(0, 0.92, 0);
    for (const [x, z] of [[TX + 0.25, TZ + 0.25], [-TX - 0.25, TZ + 0.25], [TX + 0.25, -TZ - 0.25], [-TX - 0.25, -TZ - 0.25]]) {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(postG, stone), new THREE.Mesh(capG, stone), new THREE.Mesh(orbG, glass));
      g.position.set(x, -0.02, z);
      g.rotation.y = x * 0.37 + z;
      this.group.add(g);
    }

    // the drops
    const dg = new THREE.InstancedBufferGeometry();
    dg.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    dg.setIndex([0, 1, 2, 0, 2, 3]);
    dg.setAttribute('aI', new THREE.InstancedBufferAttribute(new Float32Array(Array.from({ length: DROPS }, (_, i) => i)), 1));
    dg.instanceCount = DROPS;
    this.drops = new THREE.Mesh(dg, new THREE.ShaderMaterial({
      vertexShader: DROP_VERT, fragmentShader: DROP_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uTime: this.skyU.uTime, uColor: { value: new THREE.Color(0.9, 0.97, 1.1) } },
    }));
    this.drops.frustumCulled = false;
    this.group.add(this.drops);

    // light for the fighters: a low warm sun, the sky's cool fill off the water, a rim behind them
    this.lights = {
      sun: new THREE.DirectionalLight(0xffe2c0, 2.4),
      rim: new THREE.DirectionalLight(0xdcecff, 1.6),
      hemi: new THREE.HemisphereLight(0x9cc6ff, 0x5d7486, 0.95),
    };
    this.lights.sun.position.copy(this.sunDir).multiplyScalar(20).setY(9);
    this.group.add(this.lights.sun, this.lights.rim, this.lights.rim.target, this.lights.hemi);
  }

  /** the sky, pre-filtered, for the fighters' reflections and ambient light */
  envMap(renderer: THREE.WebGLRenderer): THREE.Texture {
    const s = new THREE.Scene();
    const m = new THREE.Mesh(new THREE.SphereGeometry(50, 48, 24), this.sky.material);
    m.frustumCulled = false;
    s.add(m);
    const pm = new THREE.PMREMGenerator(renderer);
    const t = pm.fromScene(s, 0, 0.1, 200).texture;
    pm.dispose();
    return t;
  }

  /** a ring on the water: a footfall, a landing, a blow */
  ripple(x: number, z: number, power: number): void {
    this.rips[this.ripNext].set(x, z, this.now, Math.min(1.5, power));
    this.ripNext = (this.ripNext + 1) % RIPS;
  }

  /** no storm here; the lightning a super calls down still lights the sky and the fighters for a moment */
  lightning(_time: number, power = 1): void {
    this.glow = Math.max(this.glow, 0.5 * power);
    this.onThunder(0.25, power * 0.5);
  }

  flash(x: number, y: number, z: number, col: THREE.Color, intensity: number, radius: number, decay = 8): void {
    let best = this.dyn[0];
    for (const d of this.dyn) if (d.life * d.base.r + d.life * d.base.g < best.life * best.base.r + best.life * best.base.g) best = d;
    best.pos.set(x, y, z, radius);
    best.base.copy(col).multiplyScalar(intensity);
    best.col.copy(best.base);
    best.life = 1; best.decay = decay; best.owner = null;
    if (y < 1.6 && intensity > 3) this.ripple(x, z, Math.min(1.2, intensity / 8));
  }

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
    this.now = time;
    this.skyU.uTime.value = time;
    (this.arenaMat.uniforms.uCam.value as THREE.Vector3).copy(camera.position);
    for (const d of this.dyn) {
      d.life = Math.max(0, d.life - dt * d.decay);
      d.col.copy(d.base).multiplyScalar(d.life * d.life);
      if (d.life <= 0) d.pos.w = 0;
    }
    this.glow = Math.max(0, this.glow - dt * 2.5);
    this.boltLevel = this.glow;
    this.skyU.uGlow.value = 1 + this.glow * 0.8;
    this.sky.position.copy(camera.position);
    this.lights.rim.intensity = 1.6 + this.glow * 5;
    this.lights.rim.position.copy(rimFrom);
    this.lights.rim.target.position.set(0, 1, 0);
  }

  renderReflection(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, hide: THREE.Object3D[]): void {
    if (!this.reflection) return;
    const vis = hide.map((o) => o.visible);
    for (const o of hide) o.visible = false;
    this.water.visible = false; this.drops.visible = false;
    this.reflection.render(renderer, scene, camera);
    hide.forEach((o, i) => (o.visible = vis[i]));
    this.water.visible = true; this.drops.visible = true;
    const u = this.arenaMat.uniforms;
    u.tRefl.value = this.reflection.rt.texture;
    (u.uReflMatrix.value as THREE.Matrix4).copy(this.reflection.matrix);
  }

  setSize(w: number, h: number): void { this.reflection?.setSize(w, h); }
}
