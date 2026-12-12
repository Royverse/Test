// A fighter whose body is baked (Roy: skin, cloth and hair in one atlas) wears this: the atlas, lit like everything
// else, with the same uniforms as the night-glass body (fighter.ts) so the view drives both alike:
//  - the tell: the striking limb lights in its level's colour, a halo on the skin and the sleeve round it
//  - the flash of a clean hit, the Flashstep's unmaking (the same noise, the same white edge), the KO's dimming
//  - a rim of his own light, so a dark shirt still reads against a dark sky
//  - his Light: circuit traces on both forearms and the backs of the hands, dark with no Light, filling as the meter
//    does, crackling white when it is full (where Vela's veins run with it)
import * as THREE from 'three';
import { CEL_BAKED, CEL_PARS, celKey, celUniforms, celVertex } from './cel';

/** where the traces run, in the model's rest pose: elbow to the tip of the hand, each side (from roy_rig.json) */
export interface CircuitArms { elbowL: THREE.Vector3; tipL: THREE.Vector3; elbowR: THREE.Vector3; tipR: THREE.Vector3 }

export function bakedMaterial(src: THREE.MeshStandardMaterial, hue: THREE.Color, arms: CircuitArms, headY = 1.5, head?: { c: THREE.Vector3; r: number }): { mat: THREE.MeshStandardMaterial; u: Record<string, THREE.IUniform> } {
  const mat = new THREE.MeshStandardMaterial({
    map: src.map, normalMap: src.normalMap, normalScale: new THREE.Vector2(0.8, 0.8),
    roughnessMap: src.roughnessMap, roughness: 1, metalness: 0, envMapIntensity: 0.7,
  });
  if (mat.map) mat.map.anisotropy = 4;
  const u: Record<string, THREE.IUniform> = {
    uHue: { value: hue.clone() }, uVein: { value: 1 }, uRim: { value: 0.5 },
    uTellPos: { value: new THREE.Vector3() }, uTellCol: { value: new THREE.Color() }, uTellAmt: { value: 0 }, uTellR: { value: 0.35 },
    uCrack: { value: 0 }, uFlash: { value: 0 }, uFlashCol: { value: new THREE.Color(1, 1, 1) },
    uTime: { value: 0 }, uLife: { value: 1 }, uKindle: { value: 0 }, uGhost: { value: 0 }, uEye: { value: 1 }, uCore: { value: 1 },
    uElbowL: { value: arms.elbowL.clone() }, uTipL: { value: arms.tipL.clone() }, uElbowR: { value: arms.elbowR.clone() }, uTipR: { value: arms.tipR.clone() },
  };
  celUniforms(u, headY, head);
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    celVertex(sh, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSlW; varying vec3 vSlO;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvSlW = (modelMatrix * vec4(transformed, 1.0)).xyz; vSlO = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vSlW; varying vec3 vSlO;
        uniform vec3 uHue; uniform float uVein; uniform float uRim;
        uniform vec3 uTellPos; uniform vec3 uTellCol; uniform float uTellAmt; uniform float uTellR;
        uniform float uCrack; uniform float uFlash; uniform vec3 uFlashCol; uniform float uTime; uniform float uLife;
        uniform float uKindle; uniform float uGhost;
        uniform vec3 uElbowL; uniform vec3 uTipL; uniform vec3 uElbowR; uniform vec3 uTipR;
        ${CEL_PARS}
        float slHash(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
        float slNoise(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(slHash(i), slHash(i + vec3(1,0,0)), f.x), mix(slHash(i + vec3(0,1,0)), slHash(i + vec3(1,1,0)), f.x), f.y),
                     mix(mix(slHash(i + vec3(0,0,1)), slHash(i + vec3(1,0,1)), f.x), mix(slHash(i + vec3(0,1,1)), slHash(i + vec3(1,1,1)), f.x), f.y), f.z); }
        // circuit traces round a forearm: lines along it that jog sideways at each joint of the board, and short rungs
        // across; 0 away from the arm
        float slCircuit(vec3 p, vec3 a, vec3 b, float side){
          vec3 ab = b - a; float L = length(ab); vec3 ax = ab / L;
          float t = dot(p - a, ax); if (t < 0.03 || t > L) return 0.0;
          vec3 r = p - a - ax * t;
          float d = length(r); if (d > 0.085) return 0.0;
          vec3 up = normalize(cross(ax, vec3(0.0, 0.0, 1.0)));
          vec3 fw = cross(up, ax);
          float th = atan(dot(r, fw), dot(r, up) * side) / 6.2831853 + 0.5;
          float seg = floor(t * 14.0);
          float jog = (slHash(vec3(seg, side, 3.0)) - 0.5) * 0.06;
          float lane = fract(th * 7.0 + jog);
          float w = fwidth(th * 7.0) * 1.2 + 0.035;
          float line = smoothstep(w, w * 0.4, abs(lane - 0.5)) * step(0.35, slHash(vec3(floor(th * 7.0 + jog), seg * 0.37, side)));
          float rung = smoothstep(0.012, 0.004, abs(fract(t * 14.0) - 0.5) - 0.47) * step(0.6, slHash(vec3(floor(th * 7.0 + jog) + 9.0, seg, side)));
          return max(line, rung * 0.8) * smoothstep(0.085, 0.07, d);
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        // the Flashstep: unmade into light from the edges of a noise, and made again the same way
        float gn = slNoise(vSlO * 13.0) * 0.75 + slNoise(vSlO * 41.0) * 0.25;
        if (uGhost > 0.0 && gn < uGhost * 1.08) discard;
        vec3 hot = mix(uHue, vec3(1.0), 0.55);
        vec3 slE = hot * smoothstep(uGhost * 1.08 + 0.09, uGhost * 1.08, gn) * step(0.001, uGhost) * 9.0;
        // his Light, in the traces on his forearms: a current running down them toward the hands
        float circ = max(slCircuit(vSlO, uElbowL, uTipL, 1.0), slCircuit(vSlO, uElbowR, uTipR, -1.0));
        float run = 0.55 + 0.45 * sin(uTime * (5.0 + uKindle * 6.0) + vSlO.y * 30.0);
        float crackle = uKindle > 0.99 ? 0.6 + 0.9 * step(0.6, slNoise(vec3(vSlO.y * 40.0, uTime * 18.0, vSlO.x * 40.0))) : 1.0;
        slE += mix(uHue, hot, uKindle) * circ * uVein * run * crackle * 1.6 * uLife;
        // the tell: a halo of its level's colour round the striking limb
        float td = length(vSlW - uTellPos);
        slE += uTellCol * uTellAmt * smoothstep(uTellR, uTellR * 0.2, td) * (0.9 + circ * 3.0);
        // damage: a flicker of the current under the skin as health falls
        slE += hot * circ * uCrack * 0.6 * step(0.8, slNoise(vec3(vSlO.y * 20.0, uTime * 9.0, 1.0)));
        // rim: a thin edge of his own light
        float fr = pow(1.0 - clamp(dot(normalize(vNormal), normalize(vViewPosition)), 0.0, 1.0), 3.0);
        // (in the cel look the hard rim does this job, so the soft glow is mostly off: airbrushed over a cel it muddies it)
        slE += mix(uHue, vec3(1.0), 0.35) * fr * uRim * 0.55 * uLife * (1.0 - 0.7 * uCel);
        slE += uFlashCol * uFlash;
        totalEmissiveRadiance += slE;`)
      .replace('#include <opaque_fragment>', CEL_BAKED + '\n#include <opaque_fragment>')
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
        gl_FragColor.rgb *= mix(0.25, 1.0, uLife);`);
  };
  mat.customProgramCacheKey = celKey('sl-baked', u);
  return { mat, u };
}
