// Roy's storm eyes: his own brown irises with lightning running through them. Bolts radiate out of the pupil through
// the iris (the edges of Voronoi cells laid out round the pupil, long and thin radially, jittered by noise so they fork
// and zig-zag); a slow mask round the iris picks which of them are firing, and the jitter jumps a dozen times a second
// so they crackle. A white-hot ring holds the pupil. Charge (his meter) wakes more bolts and brightens them; a flare
// (the super) lights them all.
//
// The same design as the look-dev material in tools/blender/build_roy.py (eye_material), drawn from the eye's own
// frame: each eye vertex carries its direction from the eyeball's centre in the eye's local space (glTF attribute
// _EYE, local +Z out of the pupil, +Y up), so the pattern is a polar one that no skinning or mirroring can bend.
import * as THREE from 'three';

export interface StormEye { mat: THREE.MeshStandardMaterial; u: { uTime: THREE.IUniform<number>; uCharge: THREE.IUniform<number>; uFlare: THREE.IUniform<number> } }

const COMMON = /* glsl */ `
  varying vec3 vEye;
  uniform float uTime; uniform float uCharge; uniform float uFlare;
  vec2 seHash(vec2 p){ p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3))); return fract(sin(p) * 43758.5453); }
  float seNoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    float a = seHash(i).x, b = seHash(i + vec2(1, 0)).x, c = seHash(i + vec2(0, 1)).x, d = seHash(i + vec2(1, 1)).x;
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y); }
  // distance to the nearest Voronoi edge (Quilez), periodic in x with the given period
  float seEdge(vec2 x, float per, float seed){
    vec2 n = floor(x), f = fract(x), mg = vec2(0.0), mr = vec2(0.0); float md = 8.0;
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j)); vec2 c = n + g; c.x = mod(c.x, per);
      vec2 r = g + seHash(c + seed) - f; float d = dot(r, r);
      if (d < md) { md = d; mr = r; mg = g; }
    }
    md = 8.0;
    for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
      vec2 g = mg + vec2(float(i), float(j)); vec2 c = n + g; c.x = mod(c.x, per);
      vec2 r = g + seHash(c + seed) - f;
      if (dot(mr - r, mr - r) > 1e-5) md = min(md, dot(0.5 * (mr + r), normalize(r - mr)));
    }
    return md;
  }
  float seFbm(vec2 p){ return seNoise(p) * 0.5 + seNoise(p * 2.03 + 5.1) * 0.27 + seNoise(p * 4.1 + 9.7) * 0.15 + seNoise(p * 8.3 + 3.3) * 0.08; }
  // bolts: cells round the pupil (per of them) by rows out, so their edges run out from it; jittered by a rough noise
  // (redrawn each flicker) so they fork and zig-zag. Where a cell is under a few pixels the pattern can't be drawn, and
  // it gives way to its average, a glow
  float seBolts(float u, float ang, float per, float rows, float jag, float width, float seed, float flick){
    vec2 x = vec2(u * per, ang * rows);
    vec2 q = x * vec2(3.0 / per * 6.2831853, 3.0) + flick * 1.37;
    x += (vec2(seFbm(q), seFbm(q + 11.3)) - 0.5) * jag;
    float px = length(fwidth(x));
    float w = max(width, px * 0.8);
    float b = (1.0 - smoothstep(0.0, w, seEdge(vec2(mod(x.x, per), x.y), per, seed))) * width / w;
    return mix(b, width * 1.6, smoothstep(0.08, 0.3, px));
  }
  vec3 seIris(out vec3 glow){
    vec3 n = normalize(vEye);
    float ang = acos(clamp(n.z, -1.0, 1.0));           // radians from the pupil's axis
    float u = atan(n.y, n.x) / 6.2831853 + 0.5;        // 0..1 round it
    // his eye, as the look-dev: a warm amber-brown iris lit from below, a dark limbal ring, a black pupil, warm whites
    float lit = clamp((0.1 - n.y) / 0.65, 0.0, 1.0);
    vec3 iris = mix(vec3(0.047, 0.012, 0.003), vec3(0.29, 0.082, 0.014), lit);
    iris *= 0.8 + 0.35 * seNoise(vec2(u * 140.0, ang * 30.0));
    iris = mix(iris, vec3(0.012, 0.004, 0.0015), smoothstep(0.36, 0.42, ang));
    vec3 white = mix(vec3(0.64, 0.55, 0.48), vec3(0.35, 0.27, 0.22), smoothstep(0.6, 1.1, ang));
    vec3 col = mix(iris, white, smoothstep(0.42, 0.45, ang));
    col = mix(col, vec3(0.0006), 1.0 - smoothstep(0.17, 0.19, ang));
    col *= mix(1.0, 0.55, smoothstep(-0.05, 0.28, n.y));  // the upper lid's shadow
    // the storm
    float flick = floor(uTime * 13.0);
    float main = seBolts(u, ang, 20.0, 2.0, 0.7, 0.06, 1.3, flick);
    float fine = seBolts(u, ang, 46.0, 7.0, 0.5, 0.05, 7.7, flick + 0.5) * 0.3;
    float bolt = max(main, fine);
    // which are firing: a slow mask crawling round the iris; charge lowers its bar, a flare fires them all
    float act = seNoise(vec2(u * 7.0 + uTime * 0.35, flick * 0.13));
    float bar = mix(0.62, 0.3, uCharge) - uFlare;
    bolt *= smoothstep(bar, bar + 0.12, act);
    float env = smoothstep(0.185, 0.215, ang) * (1.0 - smoothstep(0.3, 0.37, ang));
    float ring = smoothstep(0.188, 0.196, ang) * (1.0 - smoothstep(0.196, 0.212, ang));
    float g = max(bolt * env, ring * (0.8 + 0.2 * uCharge));
    vec3 e = mix(vec3(0.03, 0.4, 1.0), vec3(0.86, 0.97, 1.0), g * g * g);
    glow = e * g * (3.2 + 2.5 * uCharge + 6.0 * uFlare);
    return col;
  }`;

/** the material for both eyes (they share it; each carries its own _EYE frame) */
export function stormEyeMaterial(): StormEye {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0 });
  const u = { uTime: { value: 0 }, uCharge: { value: 0 }, uFlare: { value: 0 } };
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 _eye; varying vec3 vEye;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvEye = _eye;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + COMMON)
      .replace('#include <color_fragment>', '#include <color_fragment>\nvec3 seGlow; diffuseColor.rgb = seIris(seGlow);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += seGlow;');
  };
  mat.customProgramCacheKey = () => 'sl-storm-eye';
  return { mat, u };
}
