// Impact effects. One particle pool (sparks, embers, splashes, KO motes) drawn in one instanced call, a handful of
// shockwave rings, and shards of obsidian that break off on the big hits. CPU-simulated: a few hundred particles is
// nothing, and it keeps every effect easy to tune.
import * as THREE from 'three';

const WHITE_C = new THREE.Color(1, 1, 1);

const P_VERT = /* glsl */ `
  attribute vec3 aPos; attribute vec3 aVel; attribute vec4 aCol; attribute vec2 aSize;
  varying vec2 vQ; varying vec4 vCol;
  void main(){
    vec4 c = viewMatrix * vec4(aPos, 1.0);
    vec3 vv = mat3(viewMatrix) * aVel;
    vec2 dir = length(vv.xy) > 1e-4 ? normalize(vv.xy) : vec2(0.0, 1.0);
    vec2 side = vec2(dir.y, -dir.x); // (side, dir) keeps the quad's winding facing the camera
    // a streak as long as the distance it covers in ~1/40 s (aSize.y), never shorter than it is wide
    float len = max(aSize.x, length(vv.xy) * aSize.y);
    vec2 q = position.xy;
    c.xy += dir * q.y * len + side * q.x * aSize.x;
    vQ = q; vCol = aCol;
    gl_Position = projectionMatrix * c;
  }`;
const P_FRAG = /* glsl */ `
  varying vec2 vQ; varying vec4 vCol;
  void main(){
    float d = length(vQ);
    float a = smoothstep(1.0, 0.0, d);
    vec3 c = vCol.rgb * a * a + vec3(1.0) * smoothstep(0.35, 0.0, d) * vCol.a;
    gl_FragColor = vec4(c, 1.0);
  }`;

const RING_FRAG = /* glsl */ `
  uniform vec3 uColor; uniform float uT; uniform float uWidth; varying vec2 vUv;
  void main(){
    vec2 p = vUv * 2.0 - 1.0; float d = length(p);
    float r = mix(0.15, 1.0, 1.0 - pow(1.0 - uT, 3.0));
    float ring = smoothstep(uWidth, 0.0, abs(d - r)) * (1.0 - uT) * (1.0 - uT);
    float fill = smoothstep(r, 0.0, d) * (1.0 - uT) * 0.15;
    gl_FragColor = vec4(uColor * (ring * 1.6 + fill), 1.0);
  }`;

interface Ring { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; t: number; dur: number; size: number; flat: boolean }

// ---------------------------------------------------------------- hit marks
// The drawn shape of a contact, flat to the camera and over the bodies, the way fighting games draw their hit sparks:
// it is at full size on its first frame (a hit has no wind-up), holds while the world is frozen, then breaks up from
// the middle out and thins as it goes. Each kind of contact has its own silhouette, so it reads at a glance on a phone
// even before its colour does (Sakurai on hit marks: the camera is far back, so the mark has to carry the hit):
//   0 hit       a star of a few blunt spikes, in the height's colour
//   1 counter   a bigger star of long thin spikes with a second star turned inside it, white-gold
//   2 punish    a heavy four-armed cross, a slash of white through crimson, and a hollow ring
//   3 block     a crescent shield, bowed toward the one striking, cold blue
//   4 perfect   a thin cross of light (a glint), long across, gold
//   5 ko        many long thin rays of uneven length, white, turning slowly
const STAR_VERT = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv;
  vec4 c = viewMatrix * modelMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  float s = length(modelMatrix[0].xyz);
  c.xy += position.xy * s;
  gl_Position = projectionMatrix * c; }`;
const STAR_FRAG = /* glsl */ `uniform vec3 uColor; uniform vec3 uCore; uniform float uT; uniform float uStyle; uniform float uAngle; uniform float uSeed; uniform float uHold; varying vec2 vUv;
  float h1(float x){ return fract(sin(x * 91.3458 + uSeed * 17.17) * 47453.5453); }
  // a star: n spikes, each its own length, sharper as it ages
  float star(vec2 p, float n, float inner, float sharp, float jitter, float turn){
    float r = length(p), a = atan(p.y, p.x) - uAngle - turn;
    float k = a / 6.28318 * n;
    float i = floor(k + 0.5);
    float f = abs(k - i) * 2.0; // 0 on a spike's centre line, 1 halfway to the next
    float len = mix(1.0, 0.55 + 0.45 * h1(mod(i, n)), jitter);
    float edge = mix(inner, len, pow(max(0.0, 1.0 - f), sharp));
    return smoothstep(edge, edge - 0.05, r);
  }
  void main(){
    vec2 p = vUv * 2.0 - 1.0; float r = length(p);
    // the life: full size on frame one, held while uHold, then hollowing from the middle and thinning
    float t = max(0.0, (uT - uHold) / max(0.001, 1.0 - uHold));
    float hollow = smoothstep(0.0, 1.0, t) * 0.95;
    float fade = 1.0 - t * t;
    float sharp = 1.6 + t * 5.0;
    float shape = 0.0, core = 0.0;
    if (uStyle < 0.5) {
      shape = star(p, 6.0, 0.22, sharp + 1.2, 0.5, 0.0);
      core = smoothstep(0.32, 0.0, r);
    } else if (uStyle < 1.5) {
      shape = max(star(p, 9.0, 0.16, sharp + 2.0, 0.7, 0.0), star(p * 1.45, 7.0, 0.2, sharp, 0.4, 0.31) * 0.9);
      core = smoothstep(0.4, 0.0, r);
    } else if (uStyle < 2.5) {
      shape = star(p, 4.0, 0.2, sharp * 0.7 + 0.6, 0.15, 0.785);
      float ring = smoothstep(0.06, 0.0, abs(r - mix(0.55, 0.98, t))) * (1.0 - t);
      // a slash across: white, along the blow
      vec2 q = vec2(cos(uAngle) * p.x + sin(uAngle) * p.y, -sin(uAngle) * p.x + cos(uAngle) * p.y);
      float slash = smoothstep(0.06 * (1.0 - t), 0.0, abs(q.y + q.x * 0.15)) * smoothstep(1.0, 0.3, abs(q.x));
      shape = max(shape, ring);
      core = max(smoothstep(0.3, 0.0, r), slash);
    } else if (uStyle < 3.5) {
      // the shield: an arc bowed toward the striker (uAngle points the way the blow came from)
      vec2 q = vec2(cos(uAngle) * p.x + sin(uAngle) * p.y, -sin(uAngle) * p.x + cos(uAngle) * p.y);
      float a = atan(q.y, q.x);
      float rad = mix(0.62, 0.92, smoothstep(0.0, 0.4, uT));
      float band = smoothstep(0.14 * (1.0 - t * 0.7), 0.0, abs(r - rad)) * smoothstep(1.2, 0.4, abs(a));
      // cells in the shield, a faint hex of light
      float cells = 0.5 + 0.5 * sin(a * 14.0) * sin(r * 30.0);
      shape = band * (0.75 + 0.25 * cells);
      core = smoothstep(0.035, 0.0, abs(r - rad)) * smoothstep(1.1, 0.2, abs(a));
      hollow = 0.0;
    } else if (uStyle < 4.5) {
      // the glint: thin lines, the long one across
      vec2 q = vec2(cos(uAngle) * p.x - sin(uAngle) * p.y, sin(uAngle) * p.x + cos(uAngle) * p.y);
      float w = 0.035 * (1.0 - t * 0.6);
      float l1 = smoothstep(w, 0.0, abs(q.y)) * smoothstep(1.0, 0.0, abs(q.x));
      float l2 = smoothstep(w, 0.0, abs(q.x)) * smoothstep(0.6, 0.0, abs(q.y));
      vec2 d = vec2(q.x + q.y, q.x - q.y) * 0.7071;
      float l3 = (smoothstep(w * 0.7, 0.0, abs(d.x)) + smoothstep(w * 0.7, 0.0, abs(d.y))) * smoothstep(0.35, 0.0, r);
      shape = max(max(l1, l2), l3);
      core = smoothstep(0.12, 0.0, r);
      hollow = 0.0;
    } else {
      shape = star(p, 22.0, 0.05, sharp + 6.0, 0.85, uT * 0.4);
      core = smoothstep(0.3, 0.0, r);
    }
    float body = shape * (hollow > 0.001 ? smoothstep(hollow - 0.12, hollow + 0.02, r) : 1.0);
    vec3 c = uColor * body * 1.6 + uCore * core * (1.0 - t) * (1.0 - t) * 2.4;
    gl_FragColor = vec4(c * fade, 1.0);
  }`;
export type MarkKind = 'hit' | 'counter' | 'punish' | 'block' | 'perfect' | 'ko';
const MARK_STYLE: Record<MarkKind, number> = { hit: 0, counter: 1, punish: 2, block: 3, perfect: 4, ko: 5 };
interface Mark { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; t: number; dur: number; size: number; dir: THREE.Vector3 }

// a bolt of lightning in the world: a jagged, camera-facing ribbon that re-forks every couple of frames while it lives
const BOLT_VERT = /* glsl */ `attribute float aSide; varying float vSide; void main(){ vSide = aSide; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`;
const BOLT_FRAG = /* glsl */ `uniform vec3 uColor; uniform float uAlpha; varying float vSide;
  void main(){ float e = 1.0 - abs(vSide); vec3 c = uColor * smoothstep(0.0, 0.9, e) + vec3(1.0) * pow(e, 4.0) * 3.0; gl_FragColor = vec4(c * uAlpha, 1.0); }`;
const BOLT_N = 28;
class Bolt {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  pos = new Float32Array(BOLT_N * 2 * 3);
  a = new THREE.Vector3(); b = new THREE.Vector3();
  t = 1; dur = 0.3; width = 0.08; reseed = 0;
  pts: THREE.Vector3[] = Array.from({ length: BOLT_N }, () => new THREE.Vector3());
  constructor() {
    const g = new THREE.BufferGeometry();
    const side = new Float32Array(BOLT_N * 2);
    const idx: number[] = [];
    for (let i = 0; i < BOLT_N; i++) { side[i * 2] = -1; side[i * 2 + 1] = 1; if (i < BOLT_N - 1) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); } }
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSide', new THREE.BufferAttribute(side, 1));
    g.setIndex(idx);
    this.mat = new THREE.ShaderMaterial({ vertexShader: BOLT_VERT, fragmentShader: BOLT_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide, uniforms: { uColor: { value: new THREE.Color() }, uAlpha: { value: 0 } } });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 7;
    this.mesh.visible = false;
  }
  fork(): void {
    const len = this.a.distanceTo(this.b);
    for (let i = 0; i < BOLT_N; i++) {
      const t = i / (BOLT_N - 1);
      const env = Math.sin(t * Math.PI);
      this.pts[i].lerpVectors(this.a, this.b, t).add(new THREE.Vector3((Math.random() - 0.5), (Math.random() - 0.5) * 0.3, (Math.random() - 0.5)).multiplyScalar(len * 0.07 * env));
    }
  }
  update(dt: number, cam: THREE.Camera): void {
    if (this.t >= 1) { this.mesh.visible = false; return; }
    this.t = Math.min(1, this.t + dt / this.dur);
    this.reseed -= dt;
    if (this.reseed <= 0) { this.fork(); this.reseed = 0.035; }
    const camPos = (cam as THREE.PerspectiveCamera).position;
    const tg = new THREE.Vector3(), v = new THREE.Vector3(), sd = new THREE.Vector3();
    for (let i = 0; i < BOLT_N; i++) {
      const p = this.pts[i], q0 = this.pts[Math.max(0, i - 1)], q1 = this.pts[Math.min(BOLT_N - 1, i + 1)];
      tg.subVectors(q1, q0); v.subVectors(camPos, p);
      sd.crossVectors(tg, v).normalize().multiplyScalar(this.width * (0.6 + 0.4 * (1 - i / BOLT_N)));
      this.pos.set([p.x - sd.x, p.y - sd.y, p.z - sd.z, p.x + sd.x, p.y + sd.y, p.z + sd.z], i * 6);
    }
    (this.mesh.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    // it strikes, flickers twice, and is gone
    const t = this.t;
    this.mat.uniforms.uAlpha.value = (t < 0.15 ? 1 : t < 0.3 ? 0.35 : t < 0.45 ? 0.9 : 1 - t) * 1.2;
    this.mesh.visible = true;
  }
}
interface Shard { p: THREE.Vector3; v: THREE.Vector3; r: THREE.Euler; w: THREE.Vector3; s: number; life: number }

export class FX {
  group = new THREE.Group();
  private n: number;
  private pos: Float32Array; private vel: Float32Array; private col: Float32Array; private size: Float32Array;
  private life: Float32Array; private maxLife: Float32Array; private drag: Float32Array; private grav: Float32Array; private fade: Float32Array;
  private base: Float32Array;
  private geo: THREE.InstancedBufferGeometry;
  private next = 0;
  private rings: Ring[] = [];
  private shards: Shard[] = [];
  private shardMesh: THREE.InstancedMesh | null = null;
  private bolts: Bolt[] = [];
  private marks: Mark[] = [];

  constructor(max: number, shards: boolean) {
    this.n = max;
    this.pos = new Float32Array(max * 3); this.vel = new Float32Array(max * 3); this.col = new Float32Array(max * 4);
    this.size = new Float32Array(max * 2); this.life = new Float32Array(max); this.maxLife = new Float32Array(max);
    this.drag = new Float32Array(max); this.grav = new Float32Array(max); this.fade = new Float32Array(max); this.base = new Float32Array(max * 4);
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const at = (a: Float32Array, k: number) => new THREE.InstancedBufferAttribute(a, k).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aPos', at(this.pos, 3)); g.setAttribute('aVel', at(this.vel, 3));
    g.setAttribute('aCol', at(this.col, 4)); g.setAttribute('aSize', at(this.size, 2));
    g.instanceCount = 0;
    this.geo = g;
    const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: P_VERT, fragmentShader: P_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;
    this.group.add(mesh);
    for (let i = 0; i < 8; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: RING_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
        uniforms: { uColor: { value: new THREE.Color() }, uT: { value: 1 }, uWidth: { value: 0.08 } },
      });
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
      m.visible = false; m.frustumCulled = false; m.renderOrder = 6;
      this.group.add(m);
      this.rings.push({ mesh: m, mat, t: 1, dur: 0.3, size: 1, flat: false });
    }
    for (let i = 0; i < 5; i++) { const b = new Bolt(); this.bolts.push(b); this.group.add(b.mesh); }
    for (let i = 0; i < 6; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: STAR_VERT, fragmentShader: STAR_FRAG, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
        uniforms: { uColor: { value: new THREE.Color() }, uCore: { value: new THREE.Color() }, uT: { value: 1 }, uStyle: { value: 0 }, uAngle: { value: 0 }, uSeed: { value: 0 }, uHold: { value: 0.3 } },
      });
      const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
      m.visible = false; m.frustumCulled = false; m.renderOrder = 9;
      this.group.add(m);
      this.marks.push({ mesh: m, mat, t: 1, dur: 0.2, size: 1, dir: new THREE.Vector3(1, 0, 0) });
    }
    if (shards) {
      const geo = new THREE.TetrahedronGeometry(1, 0);
      geo.scale(1, 1.8, 0.6);
      const mat = new THREE.MeshPhysicalMaterial({ color: 0x050508, roughness: 0.1, clearcoat: 1, clearcoatRoughness: 0.05, emissive: new THREE.Color(0.25, 0.05, 0.18), envMapIntensity: 1.6 });
      this.shardMesh = new THREE.InstancedMesh(geo, mat, 48);
      this.shardMesh.count = 0;
      this.shardMesh.frustumCulled = false;
      this.group.add(this.shardMesh);
    }
  }

  private emit(p: THREE.Vector3, v: THREE.Vector3, c: THREE.Color, size: number, stretch: number, life: number, drag: number, grav: number, core: number, fade = 1): void {
    const i = this.next;
    this.next = (this.next + 1) % this.n;
    this.pos.set([p.x, p.y, p.z], i * 3); this.vel.set([v.x, v.y, v.z], i * 3);
    this.base.set([c.r, c.g, c.b, core], i * 4);
    this.size.set([size, stretch], i * 2);
    this.life[i] = life; this.maxLife[i] = life; this.drag[i] = drag; this.grav[i] = grav; this.fade[i] = fade;
  }

  /** a strike connects: sparks spray away from the attacker, a ring, a few embers */
  hit(at: THREE.Vector3, dir: THREE.Vector3, col: THREE.Color, power: number, counter: boolean): void {
    const n = Math.round(14 + power * 34 + (counter ? 14 : 0));
    const v = new THREE.Vector3(), c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      v.set(Math.random() - 0.5, Math.random() - 0.35, Math.random() - 0.5).normalize().multiplyScalar(0.9).add(dir).normalize();
      const sp = (3 + Math.random() * 6) * (0.7 + power * 0.8);
      v.multiplyScalar(sp);
      c.copy(col).multiplyScalar(2 + Math.random() * 3);
      this.emit(at, v, c, 0.009 + Math.random() * 0.008, 0.028, 0.2 + Math.random() * 0.3 * (0.6 + power), 3, 7, 1.0);
    }
    for (let i = 0; i < 4 + power * 6; i++) {
      v.set(Math.random() - 0.5, Math.random() * 0.8, Math.random() - 0.5).multiplyScalar(1.4);
      c.copy(col).multiplyScalar(1.6);
      this.emit(at, v, c, 0.014 + Math.random() * 0.014, 0.0, 0.5 + Math.random() * 0.6, 2.5, -0.4, 0.5);
    }
    // the flash at the point of contact
    this.emit(at, v.set(0, 0, 0), c.copy(col).multiplyScalar(3), 0.28 + power * 0.3, 0, 0.12, 0, 0, 1.2);
    this.ring(at, col, 0.35 + power * 0.55, 0.16 + power * 0.1, false, 0.06);
    if (power > 0.6 || counter) this.ring(at, new THREE.Color(1, 1, 1), 0.7 + power * 0.5, 0.22, false, 0.03);
    if ((power > 0.65 || counter) && this.shardMesh) this.shatter(at, dir, Math.round(4 + power * 8));
  }

  /** a block: a hard, bright clack of a shield; sparks scatter and die fast */
  block(at: THREE.Vector3, dir: THREE.Vector3, power: number): void {
    const col = new THREE.Color(0.55, 0.75, 1.0);
    const v = new THREE.Vector3(), c = new THREE.Color();
    for (let i = 0; i < 10 + power * 14; i++) {
      v.set(Math.random() - 0.5, Math.random() - 0.2, Math.random() - 0.5).normalize().sub(dir).normalize().multiplyScalar(2 + Math.random() * 4);
      c.copy(col).multiplyScalar(2.5);
      this.emit(at, v, c, 0.008, 0.025, 0.14 + Math.random() * 0.14, 5, 5, 1.0);
    }
    this.ring(at, col, 0.4 + power * 0.35, 0.14, false, 0.1);
  }

  guardBreak(at: THREE.Vector3): void {
    const col = new THREE.Color(0.55, 0.75, 1.0);
    this.ring(at, col, 1.5, 0.35, false, 0.05);
    this.ring(at, new THREE.Color(1, 1, 1), 1.0, 0.22, false, 0.04);
    const v = new THREE.Vector3(), c = new THREE.Color();
    for (let i = 0; i < 40; i++) {
      v.set(Math.random() - 0.5, Math.random() - 0.3, Math.random() - 0.5).normalize().multiplyScalar(3 + Math.random() * 4);
      this.emit(at, v, c.copy(col).multiplyScalar(3), 0.01, 0.03, 0.3 + Math.random() * 0.3, 3, 7, 1.0);
    }
    this.shatter(at, new THREE.Vector3(0, 0.3, 0), 10);
  }

  /** rain water thrown up where a body hits the floor */
  splash(at: THREE.Vector3, power: number): void {
    const v = new THREE.Vector3(), c = new THREE.Color(0.55, 0.62, 0.8);
    for (let i = 0; i < 10 + power * 26; i++) {
      const a = Math.random() * Math.PI * 2, s = 0.8 + Math.random() * 2.2 * (0.5 + power);
      v.set(Math.cos(a) * s, 1.2 + Math.random() * 2.5 * power, Math.sin(a) * s);
      this.emit(at, v, c, 0.008 + Math.random() * 0.008, 0.02, 0.4 + Math.random() * 0.3, 1, 9.8, 0.4, 0.9);
    }
    this.ring(at.clone().setY(0.01), new THREE.Color(0.45, 0.55, 0.8), 0.8 + power * 1.2, 0.5, true, 0.05);
  }

  /** a knockout: the light leaves the body as motes */
  motes(at: THREE.Vector3, col: THREE.Color, n = 40): void {
    const v = new THREE.Vector3(), c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const p = at.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.9, Math.random() * 0.4, (Math.random() - 0.5) * 0.5));
      v.set((Math.random() - 0.5) * 0.3, 0.3 + Math.random() * 0.6, (Math.random() - 0.5) * 0.3);
      this.emit(p, v, c.copy(col).multiplyScalar(2 + Math.random() * 2), 0.014 + Math.random() * 0.016, 0, 1.8 + Math.random() * 1.6, 0.3, -0.15, 0.6);
    }
  }

  /** dust of light kicked up on a dash or a landing */
  puff(at: THREE.Vector3, col: THREE.Color, n = 8): void {
    const v = new THREE.Vector3(), c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      v.set(Math.cos(a) * 1.2, 0.2 + Math.random() * 0.5, Math.sin(a) * 1.2);
      this.emit(at, v, c.copy(col).multiplyScalar(0.5), 0.07, 0, 0.35, 5, 0, 0.1);
    }
  }

  /** one glowing mote: a power's embers, the spray behind a dash */
  ember(at: THREE.Vector3, v: THREE.Vector3, col: THREE.Color, size = 0.012, life = 0.3, drag = 3, grav = 0): void {
    this.emit(at, v, col, size, 0.02, life, drag, grav, 0.8);
  }

  /** a Lantern Spark bursts: hit, blocked, or two of them cancelling out */
  sparkBurst(at: THREE.Vector3, col: THREE.Color, big: boolean): void {
    const v = new THREE.Vector3(), c = new THREE.Color();
    for (let i = 0; i < (big ? 60 : 34); i++) {
      v.set(Math.random() - 0.5, Math.random() - 0.4, Math.random() - 0.5).normalize().multiplyScalar(3 + Math.random() * (big ? 8 : 5));
      c.copy(col).lerp(WHITE_C, Math.random() * 0.5).multiplyScalar(2.5 + Math.random() * 2);
      this.emit(at, v, c, 0.01 + Math.random() * 0.01, 0.03, 0.22 + Math.random() * 0.3, 3, 5, 1.0);
    }
    this.emit(at, v.set(0, 0, 0), c.copy(col).lerp(WHITE_C, 0.6).multiplyScalar(3.5), big ? 0.9 : 0.55, 0, 0.14, 0, 0, 1.6);
    this.ring(at, col, big ? 2.2 : 1.2, big ? 0.35 : 0.24, false, 0.05);
    if (big) this.ring(at, WHITE_C, 1.4, 0.2, false, 0.03);
  }

  /** the release: the Light leaves the hand in a cone down the line it flies, a kick of streaks and a flash at the
   *  palm, a ring standing across the throw (a muzzle flash, read as force going one way) */
  muzzle(at: THREE.Vector3, dir: THREE.Vector3, col: THREE.Color, big: boolean): void {
    const v = new THREE.Vector3(), c = new THREE.Color();
    for (let i = 0; i < (big ? 40 : 24); i++) {
      v.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(0.7).add(dir).normalize().multiplyScalar(4 + Math.random() * (big ? 10 : 7));
      c.copy(col).lerp(WHITE_C, Math.random() * 0.5).multiplyScalar(2.5 + Math.random() * 2);
      this.emit(at, v, c, 0.009 + Math.random() * 0.008, 0.035, 0.1 + Math.random() * 0.14, 5, 0, 1.0);
    }
    // and a few thrown back past the hand: the push it took
    for (let i = 0; i < 6; i++) {
      v.set(Math.random() - 0.5, Math.random() * 0.6, Math.random() - 0.5).sub(dir).normalize().multiplyScalar(1.5 + Math.random() * 2);
      this.emit(at, v, c.copy(col).multiplyScalar(1.8), 0.012, 0.02, 0.2, 4, 1, 0.6);
    }
    this.emit(at, v.set(0, 0, 0), c.copy(col).lerp(WHITE_C, 0.6).multiplyScalar(3.5), big ? 0.7 : 0.42, 0, 0.09, 0, 0, 1.6);
    this.mark('hit', at, dir, col, big ? 0.9 : 0.5, 0);
  }

  // ---------------------------------------------------------------- Light
  /** lightning from a to b */
  bolt(a: THREE.Vector3, b: THREE.Vector3, col: THREE.Color, dur = 0.32, width = 0.08): void {
    let bl = this.bolts[0];
    for (const q of this.bolts) if (q.t >= 1) { bl = q; break; }
    bl.a.copy(a); bl.b.copy(b); bl.t = 0; bl.dur = dur; bl.width = width; bl.reseed = 0;
    (bl.mat.uniforms.uColor.value as THREE.Color).copy(col).multiplyScalar(2.5);
  }

  /** Flashstep / Fade: the body comes apart into motes of light that stream the way she's going */
  vanish(at: THREE.Vector3, col: THREE.Color, dir: THREE.Vector3): void {
    const v = new THREE.Vector3(), c = new THREE.Color(), p = new THREE.Vector3();
    for (let i = 0; i < 46; i++) {
      p.copy(at).add(v.set((Math.random() - 0.5) * 0.35, (Math.random() - 0.5) * 1.5, (Math.random() - 0.5) * 0.3));
      v.copy(dir).multiplyScalar(4 + Math.random() * 7).add(new THREE.Vector3((Math.random() - 0.5) * 1.5, Math.random() * 1.2, (Math.random() - 0.5) * 1.5));
      c.copy(col).lerp(WHITE_C, 0.4).multiplyScalar(2.2 + Math.random() * 2);
      this.emit(p, v, c, 0.01 + Math.random() * 0.012, 0.03, 0.18 + Math.random() * 0.22, 6, 0, 1.0);
    }
    this.emit(at, v.set(0, 0, 0), c.copy(col).lerp(WHITE_C, 0.5).multiplyScalar(3), 0.55, 0, 0.12, 0, 0, 1.4);
    this.ring(at, col, 1.1, 0.22, false, 0.05);
  }

  /** ... and made again: a snap of light inward, a flat ring on the wet floor */
  appear(at: THREE.Vector3, col: THREE.Color): void {
    const v = new THREE.Vector3(), c = new THREE.Color(), p = new THREE.Vector3();
    for (let i = 0; i < 30; i++) {
      v.set(Math.random() - 0.5, (Math.random() - 0.5) * 1.6, Math.random() - 0.5).normalize();
      p.copy(at).addScaledVector(v, 0.7 + Math.random() * 0.3);
      v.multiplyScalar(-(5 + Math.random() * 3));
      c.copy(col).lerp(WHITE_C, 0.5).multiplyScalar(2.5);
      this.emit(p, v, c, 0.009, 0.025, 0.12, 2, 0, 1.0);
    }
    this.emit(at, v.set(0, 0, 0), c.copy(col).lerp(WHITE_C, 0.6).multiplyScalar(3.5), 0.7, 0, 0.1, 0, 0, 1.6);
    this.ring(p.copy(at).setY(0.02), col, 1.6, 0.35, true, 0.04);
  }

  /** Kindled: the Light arcs off her skin */
  arc(at: THREE.Vector3, col: THREE.Color): void {
    const v = new THREE.Vector3(), c = new THREE.Color();
    const n = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      v.set(Math.random() - 0.5, Math.random() - 0.3, Math.random() - 0.5).normalize().multiplyScalar(2.5 + Math.random() * 3);
      c.copy(col).lerp(WHITE_C, 0.6).multiplyScalar(3);
      this.emit(at, v, c, 0.006, 0.03, 0.06 + Math.random() * 0.08, 8, 0, 1.0);
    }
  }

  /** the drawn mark of a contact (see STAR_FRAG): kind picks the silhouette, dir is the way the blow went, power its
   *  weight; freeze, the seconds the world holds still on it: the mark stays whole through them, then breaks up */
  mark(kind: MarkKind, at: THREE.Vector3, dir: THREE.Vector3, col: THREE.Color, power: number, freeze = 0.05): void {
    let m = this.marks[0];
    for (const q of this.marks) if (q.t >= 1) { m = q; break; } else if (q.t > m.t) m = q;
    const big = { hit: 0.3 + power * 0.32, counter: 0.62 + power * 0.3, punish: 0.6 + power * 0.32, block: 0.34 + power * 0.18, perfect: 0.55, ko: 1.5 }[kind];
    const tail = { hit: 0.12 + power * 0.06, counter: 0.2, punish: 0.22, block: 0.12, perfect: 0.26, ko: 0.55 }[kind];
    const dur = Math.min(0.6, freeze) + tail, hold = Math.min(0.6, freeze) / dur;
    m.t = 0; m.dur = dur; m.size = big; m.dir.copy(dir);
    m.mesh.position.copy(at);
    const u = m.mat.uniforms;
    u.uStyle.value = MARK_STYLE[kind];
    u.uSeed.value = Math.random() * 10;
    u.uHold.value = hold;
    const rim = u.uColor.value as THREE.Color, core = u.uCore.value as THREE.Color;
    if (kind === 'counter') { rim.setRGB(1.0, 0.78, 0.32).lerp(col, 0.25); core.setRGB(1, 1, 0.92); }
    else if (kind === 'punish') { rim.setRGB(1.0, 0.12, 0.22).lerp(col, 0.15); core.setRGB(1, 0.95, 0.95); }
    else if (kind === 'block') { rim.setRGB(0.45, 0.7, 1.0); core.setRGB(0.85, 0.95, 1); }
    else if (kind === 'perfect') { rim.setRGB(1.0, 0.82, 0.4); core.setRGB(1, 1, 0.9); }
    else if (kind === 'ko') { rim.setRGB(1, 1, 1).lerp(col, 0.2); core.setRGB(1, 1, 1); }
    else { rim.copy(col); core.copy(col).lerp(WHITE_C, 0.75); }
    m.mesh.visible = true;
  }

  ring(at: THREE.Vector3, col: THREE.Color, size: number, dur: number, flat: boolean, width = 0.08): void {
    let r = this.rings[0];
    for (const q of this.rings) if (q.t >= 1) { r = q; break; }
    r.t = 0; r.dur = dur; r.size = size; r.flat = flat;
    r.mesh.position.copy(at);
    (r.mat.uniforms.uColor.value as THREE.Color).copy(col).multiplyScalar(1.4);
    r.mat.uniforms.uWidth.value = width;
    r.mesh.visible = true;
  }

  shatter(at: THREE.Vector3, dir: THREE.Vector3, n: number): void {
    for (let i = 0; i < n; i++) {
      if (this.shards.length >= 48) this.shards.shift();
      this.shards.push({
        p: at.clone(),
        v: new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.9 + 0.1, Math.random() - 0.5).multiplyScalar(3).addScaledVector(dir, 2.5),
        r: new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6),
        w: new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(30),
        s: 0.012 + Math.random() * 0.022, life: 1.4 + Math.random(),
      });
    }
  }

  update(dt: number, cam: THREE.Camera): void {
    let alive = 0;
    // compact the live particles to the front of the attribute arrays as we go
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      if (this.life[i] <= 0) continue;
      const k = this.life[i] / this.maxLife[i];
      const dr = Math.exp(-this.drag[i] * dt);
      this.vel[i * 3] *= dr; this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * dr - this.grav[i] * dt; this.vel[i * 3 + 2] *= dr;
      this.pos[i * 3] += this.vel[i * 3] * dt; this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt; this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      if (this.pos[i * 3 + 1] < 0.005) { this.pos[i * 3 + 1] = 0.005; this.vel[i * 3 + 1] *= -0.3; this.vel[i * 3] *= 0.6; this.vel[i * 3 + 2] *= 0.6; }
      const f = Math.pow(k, this.fade[i]);
      this.col[i * 4] = this.base[i * 4] * f; this.col[i * 4 + 1] = this.base[i * 4 + 1] * f; this.col[i * 4 + 2] = this.base[i * 4 + 2] * f;
      this.col[i * 4 + 3] = this.base[i * 4 + 3] * f;
      alive = i + 1;
    }
    // dead slots inside the live range draw as nothing (zero colour)
    for (let i = 0; i < alive; i++) if (this.life[i] <= 0) { this.col[i * 4] = this.col[i * 4 + 1] = this.col[i * 4 + 2] = this.col[i * 4 + 3] = 0; this.size[i * 2] = 0; }
    this.geo.instanceCount = alive;
    for (const k of ['aPos', 'aVel', 'aCol', 'aSize']) {
      const a = this.geo.getAttribute(k) as THREE.InstancedBufferAttribute;
      a.clearUpdateRanges();
      a.addUpdateRange(0, alive * a.itemSize);
      a.needsUpdate = true;
    }
    for (const b of this.bolts) b.update(dt, cam);
    for (const mk of this.marks) {
      if (mk.t >= 1) { mk.mesh.visible = false; continue; }
      mk.t = Math.min(1, mk.t + dt / mk.dur);
      mk.mat.uniforms.uT.value = mk.t;
      mk.mesh.scale.setScalar(mk.size);
      // the way the blow goes, on the screen: the spikes and slashes turn to it
      const vm = cam.matrixWorldInverse.elements;
      const sx = vm[0] * mk.dir.x + vm[4] * mk.dir.y + vm[8] * mk.dir.z, sy = vm[1] * mk.dir.x + vm[5] * mk.dir.y + vm[9] * mk.dir.z;
      if (Math.hypot(sx, sy) > 1e-3) mk.mat.uniforms.uAngle.value = Math.atan2(sy, sx);
    }
    for (const r of this.rings) {
      if (r.t >= 1) { r.mesh.visible = false; continue; }
      r.t = Math.min(1, r.t + dt / r.dur);
      r.mat.uniforms.uT.value = r.t;
      const s = r.size;
      r.mesh.scale.set(s, s, s);
      if (r.flat) r.mesh.rotation.set(-Math.PI / 2, 0, 0);
      else r.mesh.quaternion.copy(cam.quaternion);
    }
    if (this.shardMesh) {
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
      let n = 0;
      for (const s of this.shards) {
        s.life -= dt;
        if (s.life <= 0) continue;
        s.v.y -= 9.8 * dt;
        s.p.addScaledVector(s.v, dt);
        if (s.p.y < s.s) { s.p.y = s.s; s.v.y *= -0.35; s.v.x *= 0.7; s.v.z *= 0.7; s.w.multiplyScalar(0.7); }
        s.r.x += s.w.x * dt; s.r.y += s.w.y * dt; s.r.z += s.w.z * dt;
        q.setFromEuler(s.r);
        const k = Math.min(1, s.life * 2);
        sc.set(s.s * k, s.s * k, s.s * k);
        m4.compose(s.p, q, sc);
        this.shardMesh.setMatrixAt(n++, m4);
      }
      this.shards = this.shards.filter((s) => s.life > 0);
      this.shardMesh.count = n;
      this.shardMesh.instanceMatrix.needsUpdate = true;
    }
  }
}
