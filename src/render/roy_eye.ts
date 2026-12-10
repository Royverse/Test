// Roy's eyes, as his portrait has them: a warm white; a big warm chestnut-brown iris (darkest by the pupil, brightest a
// little past the middle, a deeper brown at the rim, then a thin dark limbal ring) with fine radial fibres and soft
// warm flecks through it; a round black pupil about half the iris across. The scene's lights give the wet highlight.
// (The portrait's iris is #6A3F27 on average, #8B573A where the light catches it. The head sheet's is the same hue,
// more orange: drawn that saturated, it read as lit from within.)
//
// The same design as the look-dev material in tools/blender/build_roy.py (eye_material), drawn from the eye's own
// frame: each eye vertex carries its direction from the eyeball's centre in the eye's local space (glTF attribute
// _EYE, local +Z out of the iris, +Y up), so the pattern is a polar one that no skinning or mirroring can bend.
import * as THREE from 'three';

const COMMON = /* glsl */ `
  varying vec3 vEye;
  vec2 reHash(vec2 p){ p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3))); return fract(sin(p) * 43758.5453); }
  float reNoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    float a = reHash(i).x, b = reHash(i + vec2(1, 0)).x, c = reHash(i + vec2(0, 1)).x, d = reHash(i + vec2(1, 1)).x;
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y); }
  // a noise periodic round the iris (x wraps every per)
  float reWrapNoise(vec2 p, float per){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    vec2 i1 = vec2(mod(i.x + 1.0, per), i.y); i.x = mod(i.x, per);
    float a = reHash(i).x, b = reHash(i1).x, c = reHash(i + vec2(0, 1)).x, d = reHash(i1 + vec2(0, 1)).x;
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y); }
  vec3 reIris(){
    vec3 n = normalize(vEye);
    float ang = acos(clamp(n.z, -1.0, 1.0));           // radians from the eye's axis; the iris ends at 0.411
    float u = atan(n.y, n.x) / 6.2831853 + 0.5;        // 0..1 round it
    vec3 c = vec3(0.0021, 0.0015, 0.0015);              // the pupil (linear)
    c = mix(c, vec3(0.0423, 0.0144, 0.007), smoothstep(0.182, 0.196, ang));
    c = mix(c, vec3(0.1119, 0.0369, 0.0144), smoothstep(0.196, 0.238, ang));
    c = mix(c, vec3(0.2582, 0.0953, 0.0423), smoothstep(0.238, 0.294, ang));
    c = mix(c, vec3(0.2232, 0.0802, 0.0423), smoothstep(0.294, 0.333, ang));
    c = mix(c, vec3(0.1022, 0.0331, 0.016), smoothstep(0.333, 0.376, ang));
    c = mix(c, vec3(0.0273, 0.0103, 0.0052), smoothstep(0.376, 0.398, ang));
    c = mix(c, vec3(0.0116, 0.0052, 0.003), smoothstep(0.398, 0.411, ang));
    vec3 white = mix(vec3(0.52, 0.42, 0.37), vec3(0.67, 0.58, 0.51), smoothstep(0.424, 0.62, ang));
    white = mix(white, vec3(0.39, 0.30, 0.25), smoothstep(0.6, 1.1, ang));
    // fibres: streaks running out from the pupil, a warm light brown where they catch, darker between
    float px = max(fwidth(u) * 96.0, fwidth(ang) * 36.0);
    float fib = reWrapNoise(vec2(u * 96.0, ang * 36.0), 96.0) * 0.6 + reWrapNoise(vec2(u * 192.0, ang * 60.0), 192.0) * 0.4;
    fib = mix(fib, 0.5, smoothstep(0.6, 1.5, px));     // too fine to draw: its average
    float inside = smoothstep(0.19, 0.216, ang) * (1.0 - smoothstep(0.372, 0.398, ang));
    float gold = smoothstep(0.42, 0.68, fib) * inside;
    c = 1.0 - (1.0 - c) * (1.0 - gold * vec3(0.3712, 0.1683, 0.0802));
    c *= 1.0 - inside * (1.0 - mix(0.78, 1.0, smoothstep(0.3, 0.55, fib)));
    vec3 col = mix(c, white, smoothstep(0.411, 0.424, ang));
    col *= mix(1.0, 0.55, smoothstep(-0.05, 0.28, n.y));  // the upper lid's shadow
    return col;
  }`;

/** the material for both eyes (they share it; each carries its own _EYE frame) */
export function royEyeMaterial(): THREE.MeshPhysicalMaterial {
  // (the wet cornea gives a sharp highlight, but reflects the sky only faintly: at full strength a bright sky filmed
  // over the whole eye and his brown irises read blue-grey)
  const mat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0, clearcoat: 0.5, clearcoatRoughness: 0.05,
    envMapIntensity: 0.4 });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 _eye; varying vec3 vEye;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvEye = _eye;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + COMMON)
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = reIris();');
  };
  mat.customProgramCacheKey = () => 'sl-roy-eye';
  return mat;
}
