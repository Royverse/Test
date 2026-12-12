// The frame after the scene: HDR scene target -> mip-chain bloom -> composite (exposure, AgX, vignette, aberration,
// impact flash, grain). AgX from Mother City's post.js (Troy Sobotka's curve, as fitted by Benjamin Wrensch).
import * as THREE from 'three';
import type { TierCfg } from './device';

export const GLSL_AGX = /* glsl */ `
  vec3 agxContrast(vec3 x){ vec3 x2 = x * x; vec3 x4 = x2 * x2;
    return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232; }
  vec3 agx(vec3 c){
    const mat3 toRec2020 = mat3(vec3(0.6274, 0.0691, 0.0164), vec3(0.3293, 0.9195, 0.0880), vec3(0.0433, 0.0113, 0.8956));
    const mat3 toSRGB = mat3(vec3(1.6605, -0.1246, -0.0182), vec3(-0.5876, 1.1329, -0.1006), vec3(-0.0728, -0.0083, 1.1187));
    const mat3 inset = mat3(vec3(0.856627153315983, 0.137318972929847, 0.11189821299995), vec3(0.0951212405381588, 0.761241990602591, 0.0767994186031903), vec3(0.0482516061458583, 0.101439036467562, 0.811302368396859));
    const mat3 outset = mat3(vec3(1.1271005818144368, -0.1413297634984383, -0.14132976349843826), vec3(-0.11060664309660323, 1.157823702216272, -0.11060664309660294), vec3(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405));
    const float minEv = -12.47393, maxEv = 4.026069;
    c = inset * (toRec2020 * c);
    c = clamp((log2(max(c, 1e-10)) - minEv) / (maxEv - minEv), 0.0, 1.0);
    c = agxContrast(c);
    // a "punchy" look in AgX's own space (as Blender's AgX Punchy): deeper blacks, neon that stays saturated
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = pow(max(c, vec3(0.0)), vec3(1.3));
    c = max(vec3(0.0), l + 1.3 * (c - l));
    c = outset * c;
    return clamp(toSRGB * pow(max(vec3(0.0), c), vec3(2.2)), 0.0, 1.0);
  }`;

const VERT = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

function fsMat(frag: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false });
}

const DOWN = /* glsl */ `
  uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uFirst; uniform float uThreshold; varying vec2 vUv;
  vec3 s(vec2 o){ return texture2D(tSrc, vUv + o * uTexel).rgb; }
  float lum(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
  vec3 karis(vec3 c){ return c / (1.0 + lum(c)); }
  void main(){
    // 13 taps (Jimenez, CoD: Advanced Warfare): no fireflies, no blockiness
    vec3 a = s(vec2(-2.0, 2.0)), b = s(vec2(0.0, 2.0)), c = s(vec2(2.0, 2.0));
    vec3 d = s(vec2(-2.0, 0.0)), e = s(vec2(0.0, 0.0)), f = s(vec2(2.0, 0.0));
    vec3 g = s(vec2(-2.0, -2.0)), h = s(vec2(0.0, -2.0)), i = s(vec2(2.0, -2.0));
    vec3 j = s(vec2(-1.0, 1.0)), k = s(vec2(1.0, 1.0)), l = s(vec2(-1.0, -1.0)), m = s(vec2(1.0, -1.0));
    vec3 o;
    if (uFirst > 0.5) {
      // the first pass: weight each group by 1/(1+luma) so one hot pixel can't flicker the whole glow; and threshold softly
      vec3 g0 = (j + k + l + m) * 0.25, g1 = (a + b + d + e) * 0.25, g2 = (b + c + e + f) * 0.25;
      vec3 g3 = (d + e + g + h) * 0.25, g4 = (e + f + h + i) * 0.25;
      float w0 = 0.5 / (1.0 + lum(g0)), w1 = 0.125 / (1.0 + lum(g1)), w2 = 0.125 / (1.0 + lum(g2));
      float w3 = 0.125 / (1.0 + lum(g3)), w4 = 0.125 / (1.0 + lum(g4));
      o = (g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / (w0 + w1 + w2 + w3 + w4);
      float br = lum(o);
      float knee = uThreshold * 0.6;
      float soft = clamp(br - uThreshold + knee, 0.0, 2.0 * knee);
      soft = soft * soft / (4.0 * knee + 1e-4);
      o *= max(soft, br - uThreshold) / max(br, 1e-4);
    } else {
      o = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
    }
    gl_FragColor = vec4(o, 1.0);
  }`;

const UP = /* glsl */ `
  uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uRadius; varying vec2 vUv;
  void main(){
    vec2 r = uTexel * uRadius;
    vec3 o = texture2D(tSrc, vUv).rgb * 4.0;
    o += (texture2D(tSrc, vUv + vec2(-r.x, 0.0)).rgb + texture2D(tSrc, vUv + vec2(r.x, 0.0)).rgb + texture2D(tSrc, vUv + vec2(0.0, r.y)).rgb + texture2D(tSrc, vUv + vec2(0.0, -r.y)).rgb) * 2.0;
    o += texture2D(tSrc, vUv + vec2(-r.x, r.y)).rgb + texture2D(tSrc, vUv + vec2(r.x, r.y)).rgb + texture2D(tSrc, vUv + vec2(-r.x, -r.y)).rgb + texture2D(tSrc, vUv + vec2(r.x, -r.y)).rgb;
    gl_FragColor = vec4(o / 16.0, 1.0);
  }`;

const COMPOSITE = /* glsl */ `
  uniform sampler2D tScene; uniform sampler2D tBloom; uniform float uBloom; uniform float uExposure;
  uniform float uAberration; uniform vec3 uFlash; uniform float uVignette; uniform float uTime; uniform float uGrain;
  uniform float uSat; uniform vec2 uCenter; uniform float uZoomBlur; uniform float uInk; uniform vec3 uInkHue;
  varying vec2 vUv;
  ${GLSL_AGX}
  float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  void main(){
    vec2 d = vUv - uCenter;
    vec3 col;
    if (uAberration > 0.0005) {
      vec2 o = d * uAberration;
      col = vec3(texture2D(tScene, vUv - o).r, texture2D(tScene, vUv).g, texture2D(tScene, vUv + o).b);
    } else col = texture2D(tScene, vUv).rgb;
    if (uZoomBlur > 0.001) {
      // a few taps toward the impact: the hit reads as force
      vec3 acc = col;
      for (int i = 1; i < 6; i++) acc += texture2D(tScene, vUv - d * uZoomBlur * float(i) / 5.0).rgb;
      col = acc / 6.0;
    }
    vec3 bloom = texture2D(tBloom, vUv).rgb;
    col = (col + bloom * uBloom) * uExposure + uFlash;
    col = agx(col);
    float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(vec3(l), col, uSat);
    if (uInk > 0.001) {
      // the impact frame: for a frame or two the picture becomes ink and light, everything lit thrown to the blow's
      // colour near white, everything else to near black (the anime impact frame), then straight back
      float lit = smoothstep(0.22, 0.34, l);
      vec3 ink = mix(vec3(0.015, 0.012, 0.03), mix(uInkHue, vec3(1.0), 0.55), lit);
      col = mix(col, ink, uInk);
    }
    float v = smoothstep(1.15, 0.35, length(d * vec2(1.25, 1.0)));
    col *= mix(1.0, v, uVignette);
    // the display: sRGB, then film grain on the encoded value so it is even across the range
    col = clamp(col, 0.0, 1.0);
    col = mix(col * 12.92, 1.055 * pow(col, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), col));
    col += (hash(vUv * 1000.0 + uTime) - 0.5) * uGrain;
    gl_FragColor = vec4(col, 1.0);
  }`;

export class Post {
  renderer: THREE.WebGLRenderer;
  scene: THREE.WebGLRenderTarget;
  mips: THREE.WebGLRenderTarget[] = [];
  private quad: THREE.Mesh;
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private fs = new THREE.Scene();
  private down: THREE.ShaderMaterial;
  private up: THREE.ShaderMaterial;
  comp: THREE.ShaderMaterial;
  /** live knobs the game drives */
  fx = { aberration: 0, flash: new THREE.Color(0, 0, 0), zoomBlur: 0, center: new THREE.Vector2(0.5, 0.5), sat: 1, exposure: 1, ink: 0, inkHue: new THREE.Color(1, 1, 1) };

  constructor(renderer: THREE.WebGLRenderer, private tier: TierCfg) {
    this.renderer = renderer;
    this.scene = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: tier.msaa, depthBuffer: true });
    for (let i = 0; i < tier.bloomMips; i++) {
      this.mips.push(new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }));
    }
    this.down = fsMat(DOWN, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uFirst: { value: 0 }, uThreshold: { value: 0.9 } });
    this.up = fsMat(UP, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uRadius: { value: 1 } });
    this.up.blending = THREE.CustomBlending;
    this.up.blendEquation = THREE.AddEquation;
    this.up.blendSrc = THREE.OneFactor;
    this.up.blendDst = THREE.OneFactor;
    this.comp = fsMat(COMPOSITE, {
      tScene: { value: this.scene.texture }, tBloom: { value: null }, uBloom: { value: 0.22 }, uExposure: { value: 1 },
      uAberration: { value: 0 }, uFlash: { value: new THREE.Color() }, uVignette: { value: 0.55 }, uTime: { value: 0 },
      uGrain: { value: 0.025 }, uSat: { value: 1 }, uCenter: { value: new THREE.Vector2(0.5, 0.5) }, uZoomBlur: { value: 0 },
      uInk: { value: 0 }, uInkHue: { value: new THREE.Color(1, 1, 1) },
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.comp);
    this.quad.frustumCulled = false;
    this.fs.add(this.quad);
  }

  /** the scene target's size now (a share of the canvas when dynamic resolution has turned it down) */
  private w = 4;
  private h = 4;

  setSize(w: number, h: number): void {
    this.w = w; this.h = h;
    this.scene.setSize(w, h);
    let mw = w, mh = h;
    for (const m of this.mips) {
      mw = Math.max(1, mw >> 1); mh = Math.max(1, mh >> 1);
      m.setSize(mw, mh);
    }
  }

  /** a quality notch down (a hot phone): a shorter bloom chain (the widest, faintest glow goes; the cost of its passes
   *  with it). Never below three levels. */
  setBloomMips(n: number): void {
    n = Math.max(3, Math.min(this.mips.length, n));
    while (this.mips.length > n) this.mips.pop()!.dispose();
  }

  /** a quality notch down: fewer samples on the scene target (it is rebuilt at its size on the next frame) */
  setMsaa(samples: number): void {
    if (this.scene.samples === samples) return;
    this.scene.dispose();
    this.scene.samples = samples;
    this.scene.setSize(this.w, this.h);
  }

  private pass(mat: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null): void {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.fs, this.cam);
  }

  render(scene: THREE.Scene, camera: THREE.Camera, time: number): void {
    const r = this.renderer;
    r.setRenderTarget(this.scene);
    r.render(scene, camera);
    // bloom: down the chain, then back up adding each level onto the one above
    let src: THREE.Texture = this.scene.texture;
    let sw = this.scene.width, sh = this.scene.height;
    for (let i = 0; i < this.mips.length; i++) {
      this.down.uniforms.tSrc.value = src;
      this.down.uniforms.uTexel.value.set(1 / sw, 1 / sh);
      this.down.uniforms.uFirst.value = i === 0 ? 1 : 0;
      this.pass(this.down, this.mips[i]);
      src = this.mips[i].texture; sw = this.mips[i].width; sh = this.mips[i].height;
    }
    for (let i = this.mips.length - 1; i > 0; i--) {
      this.up.uniforms.tSrc.value = this.mips[i].texture;
      this.up.uniforms.uTexel.value.set(1 / this.mips[i].width, 1 / this.mips[i].height);
      this.pass(this.up, this.mips[i - 1]);
    }
    const u = this.comp.uniforms;
    u.tBloom.value = this.mips[0].texture;
    u.uTime.value = time % 100;
    u.uAberration.value = 0.0015 + this.fx.aberration;
    (u.uFlash.value as THREE.Color).copy(this.fx.flash);
    u.uZoomBlur.value = this.fx.zoomBlur;
    (u.uCenter.value as THREE.Vector2).copy(this.fx.center);
    u.uSat.value = this.fx.sat;
    u.uExposure.value = this.fx.exposure;
    u.uInk.value = this.fx.ink;
    (u.uInkHue.value as THREE.Color).copy(this.fx.inkHue);
    this.pass(this.comp, null);
  }

  dispose(): void {
    this.scene.dispose();
    for (const m of this.mips) m.dispose();
  }
}
