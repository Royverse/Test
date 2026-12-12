// The painted-cel look (D51). Bodies are lit the way 3D anime fighters fake a hand-drawn frame (Motomura, "GuiltyGearXrd's
// Art Style: The X Factor Between 2D and 3D", GDC 2015):
//  - one key light per fighter, fixed to the camera (upper right, in front), not the stage's: every frame reads the same
//  - a hard terminator from a step on N·L; the face's threshold biased toward the light, and softened, so a face is
//    never cut in half by a shadow (Arc System Works hand-edit their face normals for the same reason)
//  - the shade colour is the albedo times a tint (a cool violet), not the albedo darkened, so shadow keeps its colour
//  - a thin warm band at the terminator, where skin is lit through (subsurface, drawn)
//  - a crisp specular dot on glossy parts and a hard rim on the side away from the key
//  - an inverted-hull outline: the skinned body again, pushed out along its normals by a constant number of pixels and
//    drawn from behind, coloured from the body's own texture at about a fifth (so lines on skin are brown, on denim navy)
// The stage still shows on the body: a share of its own light (and every flash) is added over the cel, and the cel's
// two colours are set per stage (setCelLight). Blended in by uCel, so the setting switches it without a recompile.
import * as THREE from 'three';

/** shared by every body: the look's on/off, the stage's lit / shade / rim colours, the outline's width */
export const CEL = {
  uCel: { value: 1 },
  uCelLit: { value: new THREE.Color(1.05, 1.0, 0.95) },
  uCelShade: { value: new THREE.Color(0.47, 0.42, 0.58) },
  uCelRim: { value: new THREE.Color(0.75, 0.85, 1.0) },
  /** the outline's width: 2 × CSS pixels / the viewport's height in CSS pixels (resizeCel) */
  uOutline: { value: 2 * 1.7 / 800 },
};

/** the look per stage: [lit, shade, rim] */
export const CEL_LIGHT: Record<string, [number[], number[], number[]]> = {
  lake: [[1.08, 1.02, 0.95], [0.5, 0.44, 0.6], [0.8, 0.9, 1.05]],
  roof: [[0.9, 0.84, 1.0], [0.3, 0.26, 0.44], [1.0, 0.45, 0.95]],
  sky: [[1.12, 1.07, 1.0], [0.5, 0.52, 0.7], [0.85, 0.95, 1.1]],
};

export function setCelLook(on: boolean): void { CEL.uCel.value = on ? 1 : 0; }
export function setCelLight(stage: string): void {
  const l = CEL_LIGHT[stage] ?? CEL_LIGHT.lake;
  CEL.uCelLit.value.setRGB(l[0][0], l[0][1], l[0][2]);
  CEL.uCelShade.value.setRGB(l[1][0], l[1][1], l[1][2]);
  CEL.uCelRim.value.setRGB(l[2][0], l[2][1], l[2][2]);
}
/** keep the lines the same width on every screen: about 1.7 CSS pixels (a little less on a small phone) */
export function resizeCel(cssHeight: number): void {
  const px = cssHeight < 420 ? 1.45 : 1.7;
  CEL.uOutline.value = (2 * px) / Math.max(200, cssHeight);
}

export const CEL_PARS = /* glsl */ `
  uniform float uCel; uniform vec3 uCelLit; uniform vec3 uCelShade; uniform vec3 uCelRim; uniform float uHeadY;
  float slLuma(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }`;

/** the cel, for a body with real albedo (Roy's atlas): replaces outgoingLight (before <opaque_fragment>) */
export const CEL_BAKED = /* glsl */ `
  {
    vec3 slN = normalize(normal);
    vec3 slV = normalize(vViewPosition);
    vec3 slL = normalize(vec3(0.42, 0.6, 0.68));
    // the head (above the jaw): lit more easily and with a softer edge, so a face reads whole
    float slFace = smoothstep(uHeadY - 0.05, uHeadY + 0.03, vSlO.y);
    float slNdl = dot(slN, slL);
    float slTh = mix(0.04, -0.32, slFace), slW = mix(0.03, 0.15, slFace);
    float slLit = smoothstep(slTh - slW, slTh + slW, slNdl);
    vec3 slAlb = diffuseColor.rgb;
    vec3 slC = mix(slAlb * uCelShade, slAlb * uCelLit, slLit);
    // skin lit through at the edge of the light: a thin warm band, stronger on warm (skin) albedo
    float slBand = slLit * (1.0 - slLit) * 4.0;
    float slWarm = clamp((slAlb.r - slAlb.b) * 6.0, 0.0, 1.0);
    slC += slAlb * vec3(0.5, 0.12, 0.04) * slBand * slWarm;
    // the stage's own light, and every flash and lamp, still lands on him
    slC += totalDiffuse * 0.2 + totalSpecular * 0.3;
    // a crisp highlight on the glossy parts (lips, watch, buckle, runners)
    vec3 slH = normalize(slL + slV);
    float slGloss = 1.0 - smoothstep(0.3, 0.65, roughnessFactor);
    slC += uCelLit * smoothstep(0.962, 0.972, dot(slN, slH)) * slGloss * 0.45;
    // a hard rim of the back light on the side away from the key
    float slFr = 1.0 - clamp(dot(slN, slV), 0.0, 1.0);
    float slRim = smoothstep(0.6, 0.66, slFr) * smoothstep(0.1, -0.25, slNdl);
    slC += uCelRim * slRim * (0.16 + slLuma(slAlb) * 0.5);
    outgoingLight = mix(outgoingLight, slC + totalEmissiveRadiance, uCel);
  }`;

/** for a body of night glass (Vela): her look is reflections and her own light, so the cel only adds the hard rim */
export const CEL_GLASS = /* glsl */ `
  {
    vec3 slN = normalize(normal);
    vec3 slV = normalize(vViewPosition);
    float slFr = 1.0 - clamp(dot(slN, slV), 0.0, 1.0);
    float slNdl = dot(slN, normalize(vec3(0.42, 0.6, 0.68)));
    float slRim = smoothstep(0.66, 0.71, slFr) * smoothstep(0.15, -0.2, slNdl);
    outgoingLight += uCel * (uCelRim * 0.08 + uHue * 0.12) * slRim * uLife;
  }`;

/** wire the shared uniforms into a body's own: the shader then reads the same objects */
export function celUniforms(u: Record<string, THREE.IUniform>, headY: number): void {
  Object.assign(u, { uCel: CEL.uCel, uCelLit: CEL.uCelLit, uCelShade: CEL.uCelShade, uCelRim: CEL.uCelRim, uHeadY: { value: headY } });
}

const OUTLINE_VERT_PARS = /* glsl */ `
  uniform float uOutline; varying vec3 vSlO;`;
const OUTLINE_PROJECT = /* glsl */ `
  vSlO = position;
  vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);
  vec3 slN = normalize(normalMatrix * objectNormal);
  // a constant width on screen, capped so a close-up doesn't draw a marker line
  float slW = min(uOutline * -mvPosition.z / projectionMatrix[1][1], 0.007);
  mvPosition.xyz += slN * slW;
  mvPosition.z -= slW * 0.6;
  gl_Position = projectionMatrix * mvPosition;`;
const OUTLINE_FRAG_PARS = /* glsl */ `
  uniform float uCel; uniform float uGhost; uniform float uLife; varying vec3 vSlO;
  float slHash(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float slNoise(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(slHash(i), slHash(i + vec3(1,0,0)), f.x), mix(slHash(i + vec3(0,1,0)), slHash(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(slHash(i + vec3(0,0,1)), slHash(i + vec3(1,0,1)), f.x), mix(slHash(i + vec3(0,1,1)), slHash(i + vec3(1,1,1)), f.x), f.y), f.z); }`;
const OUTLINE_CLIP = /* glsl */ `
  if (uCel < 0.5) discard;
  // the Flashstep unmakes the line with the body (the same noise as the body's)
  float slGn = slNoise(vSlO * 13.0) * 0.75 + slNoise(vSlO * 41.0) * 0.25;
  if (uGhost > 0.0 && slGn < uGhost * 1.08 + 0.02) discard;`;

/** the inverted hull: the same skinned body, from behind, pushed out; added as a child so it moves with the body */
export function addOutline(body: THREE.SkinnedMesh, map: THREE.Texture | null, tint: THREE.Color, u: Record<string, THREE.IUniform>): THREE.SkinnedMesh {
  const mat = new THREE.MeshBasicMaterial({ color: tint, map, side: THREE.BackSide, fog: true });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uOutline: CEL.uOutline, uCel: CEL.uCel, uGhost: u.uGhost, uLife: u.uLife });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + OUTLINE_VERT_PARS)
      .replace('#include <project_vertex>', OUTLINE_PROJECT);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + OUTLINE_FRAG_PARS)
      .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n' + OUTLINE_CLIP)
      .replace('#include <opaque_fragment>', 'outgoingLight *= mix(0.3, 1.0, uLife);\n#include <opaque_fragment>');
  };
  mat.customProgramCacheKey = () => 'sl-outline';
  const line = new THREE.SkinnedMesh(body.geometry, mat);
  line.bind(body.skeleton, body.bindMatrix);
  line.frustumCulled = false;
  line.name = 'celOutline';
  line.renderOrder = -1;
  body.add(line);
  return line;
}
