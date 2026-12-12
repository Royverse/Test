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
// Second pass (docs/research/characters.md), for a phone screen:
//  - the face's normals are bent toward a sphere round the head before skinning ("normal sphering", the runtime form of
//    Arc's hand-edited face normals), and the atlas's normal map is kept off the face, so a face shades in one clean
//    shape instead of blotches; the body keeps a share of the normal map for its folds, not all of it
//  - skin's shadow is warmer and lighter than cloth's (Motomura: less solid materials take a lighter, tinted shade)
//  - the rim is a hard back light weighted to what faces up (TF2's rim · N·up; VALORANT's light from above), with a
//    floor so dark skin and dark glass catch it, and partly in the fighter's own colour so each reads as itself
//  - Vela's glass gets a painted key: a hard sheen where the key glances, a lit side and a shadow side
//  - the ink line follows its own normals, welded across every split vertex so the hull never cracks open at a seam,
//    and is thinner on the hands and the front of the face and heavier on the body's mass (Arc's per-vertex line
//    width); on a night stage it lifts toward the fighter's colour so a dark body's edge still reads on a dark sky
//  - bodies skin by dual quaternions (dqs.ts), so shoulders and hips keep their volume
// The stage still shows on the body: a share of its own light (and every flash) is added over the cel, and the cel's
// two colours are set per stage (setCelLight). Blended in by uCel, so the setting switches it without a recompile.
import * as THREE from 'three';
import { dqsPatch, dqsUniform } from './dqs';

/** the numbers of the look, shared by the shaders and the CPU preview (tools/celrender.ts) */
export const CEL_TUNE = {
  /** the key light, in view space: upper right, in front */
  key: [0.6, 0.55, 0.58] as [number, number, number],
  /** the terminator on N·L, its half width; on the face (with sphered normals it needs far less bias than before) */
  th: 0.04, soft: 0.025, thFace: -0.12, softFace: 0.06,
  /** how much of the atlas's normal map the cel sees on the body (0 on the face) */
  nmap: 0.45,
  /** how far the face's normals bend to the sphere */
  sphere: 0.7,
  /** skin's shade: the stage's shade times this, plus a lift (lighter and warmer than cloth's) */
  skinShade: [1.3, 1.0, 0.86] as [number, number, number], skinLift: 0.05,
  /** the warm band at the terminator, on skin */
  band: [0.5, 0.12, 0.04] as [number, number, number],
  /** the rim: where it starts on 1 - N·V, how much of it is the fighter's colour, its floor on a dark albedo */
  rimIn: 0.58, rimHue: 0.35, rimFloor: 0.32,
  /** night glass: the sheen's threshold on N·H and strength; the lit and shaded sides; the rim's strength */
  glassSheen: 0.972, glassSheenAmt: 0.4,
  glassLit: [0.012, 0.01, 0.018] as [number, number, number], glassShade: [0.0, 0.0, 0.0] as [number, number, number], glassRim: 0.4,
  /** the outline: its cap in metres (a close-up doesn't draw a marker line), how far a night stage lifts it toward the
   *  fighter's colour */
  lineCap: 0.008, inkGlow: 0.3,
};
const f = (x: number) => x.toFixed(4);
const v3 = (a: number[]) => `vec3(${f(a[0])}, ${f(a[1])}, ${f(a[2])})`;

/** shared by every body: the look's on/off, the stage's lit / shade / rim colours, the outline's width */
export const CEL = {
  uCel: { value: 1 },
  uCelLit: { value: new THREE.Color(1.05, 1.0, 0.95) },
  uCelShade: { value: new THREE.Color(0.47, 0.42, 0.58) },
  uCelRim: { value: new THREE.Color(0.75, 0.85, 1.0) },
  /** how far the ink line lifts toward the fighter's own colour (night stages) */
  uInkLift: { value: 0 },
  /** the outline's width: 2 × CSS pixels / the viewport's height in CSS pixels (resizeCel) */
  uOutline: { value: 2 * 1.7 / 800 },
};

/** the look per stage: [lit, shade, rim, [ink lift]] */
export const CEL_LIGHT: Record<string, [number[], number[], number[], number[]]> = {
  lake: [[1.08, 1.02, 0.95], [0.5, 0.44, 0.6], [0.8, 0.9, 1.05], [0]],
  roof: [[0.9, 0.84, 1.0], [0.3, 0.26, 0.44], [1.0, 0.45, 0.95], [0.45]],
  sky: [[1.12, 1.07, 1.0], [0.5, 0.52, 0.7], [0.85, 0.95, 1.1], [0]],
};

export function setCelLook(on: boolean): void { CEL.uCel.value = on ? 1 : 0; }
export function setCelLight(stage: string): void {
  const l = CEL_LIGHT[stage] ?? CEL_LIGHT.lake;
  CEL.uCelLit.value.setRGB(l[0][0], l[0][1], l[0][2]);
  CEL.uCelShade.value.setRGB(l[1][0], l[1][1], l[1][2]);
  CEL.uCelRim.value.setRGB(l[2][0], l[2][1], l[2][2]);
  CEL.uInkLift.value = l[3][0];
}
/** keep the lines the same width on every screen: about 1.7 CSS pixels (a little less on a small phone) */
export function resizeCel(cssHeight: number): void {
  const px = cssHeight < 420 ? 1.5 : 1.7;
  CEL.uOutline.value = (2 * px) / Math.max(200, cssHeight);
}

/** the face's normals bent toward a sphere round the head (rest pose, model space): the CPU form of CEL_SPHERE */
export function faceSphere(p: THREE.Vector3, n: THREE.Vector3, c: THREE.Vector3, r: number, headY: number, amt = CEL_TUNE.sphere): THREE.Vector3 {
  const dx = p.x - c.x, dy = p.y - c.y, dz = p.z - c.z, d = Math.hypot(dx, dy, dz) || 1;
  const ss = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const w = ss(headY - 0.02, headY + 0.05, p.y) * (1 - ss(r * 0.95, r * 1.35, d)) * amt;
  return n.set(n.x + (dx / d - n.x) * w, n.y + (dy / d - n.y) * w, n.z + (dz / d - n.z) * w).normalize();
}

export const CEL_PARS = /* glsl */ `
  uniform float uCel; uniform vec3 uCelLit; uniform vec3 uCelShade; uniform vec3 uCelRim; uniform float uHeadY;
  float slLuma(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }`;

/** the vertex side of a cel body: the face's sphered normals (before skinning) */
const CEL_VERT_PARS = /* glsl */ `
  uniform float uCel; uniform float uHeadY; uniform vec3 uHeadC; uniform float uHeadR;`;
const CEL_SPHERE = /* glsl */ `
  {
    vec3 slD = position - uHeadC; float slDl = max(length(slD), 1e-4);
    float slSw = smoothstep(uHeadY - 0.02, uHeadY + 0.05, position.y) * (1.0 - smoothstep(uHeadR * 0.95, uHeadR * 1.35, slDl));
    objectNormal = normalize(mix(objectNormal, slD / slDl, slSw * ${f(CEL_TUNE.sphere)} * uCel));
  }`;

/** the cel, for a body with real albedo (Roy's atlas): replaces outgoingLight (before <opaque_fragment>) */
export const CEL_BAKED = /* glsl */ `
  {
    vec3 slV = normalize(vViewPosition);
    vec3 slL = normalize(${v3(CEL_TUNE.key)});
    // the head (above the jaw): its sphered normals with none of the normal map, and a softer, lower terminator
    float slFace = smoothstep(uHeadY - 0.05, uHeadY + 0.03, vSlO.y);
    vec3 slN = normalize(mix(nonPerturbedNormal, normal, ${f(CEL_TUNE.nmap)} * (1.0 - slFace)));
    float slNdl = dot(slN, slL);
    float slTh = mix(${f(CEL_TUNE.th)}, ${f(CEL_TUNE.thFace)}, slFace), slW = mix(${f(CEL_TUNE.soft)}, ${f(CEL_TUNE.softFace)}, slFace);
    float slLit = smoothstep(slTh - slW, slTh + slW, slNdl);
    vec3 slAlb = diffuseColor.rgb;
    // skin (warm albedo) shades lighter and warmer than cloth: light goes into flesh
    float slWarm = clamp((slAlb.r - slAlb.b) * 6.0, 0.0, 1.0);
    vec3 slShade = mix(uCelShade, uCelShade * ${v3(CEL_TUNE.skinShade)} + ${f(CEL_TUNE.skinLift)}, slWarm);
    vec3 slC = mix(slAlb * slShade, slAlb * uCelLit, slLit);
    // skin lit through at the edge of the light: a thin warm band
    float slBand = slLit * (1.0 - slLit) * 4.0;
    slC += slAlb * ${v3(CEL_TUNE.band)} * slBand * slWarm;
    // the stage's own light, and every flash and lamp, still lands on him
    slC += totalDiffuse * 0.2 + totalSpecular * 0.3;
    // a crisp highlight on the glossy parts (lips, watch, buckle, runners)
    vec3 slH = normalize(slL + slV);
    float slGloss = 1.0 - smoothstep(0.3, 0.65, roughnessFactor);
    slC += uCelLit * smoothstep(0.962, 0.972, dot(slN, slH)) * slGloss * 0.45;
    // a hard rim of the back light on the side away from the key, strongest on what faces up, partly his own colour
    float slFr = 1.0 - clamp(dot(slN, slV), 0.0, 1.0);
    float slUp = clamp(dot(slN, (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz) * 0.5 + 0.5, 0.0, 1.0);
    float slRim = smoothstep(${f(CEL_TUNE.rimIn)}, ${f(CEL_TUNE.rimIn + 0.05)}, slFr) * smoothstep(0.15, -0.2, slNdl) * (0.55 + 0.45 * slUp);
    vec3 slRimC = mix(uCelRim, mix(uHue, vec3(1.0), 0.4), ${f(CEL_TUNE.rimHue)});
    slC += slRimC * slRim * (${f(CEL_TUNE.rimFloor)} + slLuma(slAlb) * 0.5);
    outgoingLight = mix(outgoingLight, slC + totalEmissiveRadiance, uCel);
  }`;

/** for a body of night glass (Vela): her look is reflections and her own light; the cel paints a key over it (a hard
 *  sheen where the key glances, a lit side and a shadow side) and a hard rim, in her colour */
export const CEL_GLASS = /* glsl */ `
  {
    vec3 slN = normalize(normal);
    vec3 slV = normalize(vViewPosition);
    vec3 slL = normalize(${v3(CEL_TUNE.key)});
    float slFr = 1.0 - clamp(dot(slN, slV), 0.0, 1.0);
    float slNdl = dot(slN, slL);
    float slSheen = smoothstep(${f(CEL_TUNE.glassSheen)}, ${f(CEL_TUNE.glassSheen + 0.02)}, dot(slN, normalize(slL + slV))) * (1.0 - slCloth * 0.7);
    float slSide = smoothstep(-0.02, 0.06, slNdl);
    vec3 slAdd = mix(uHue, vec3(1.0), 0.75) * slSheen * ${f(CEL_TUNE.glassSheenAmt)};
    slAdd += mix(${v3(CEL_TUNE.glassShade)}, ${v3(CEL_TUNE.glassLit)} * mix(vec3(1.0), uHue * 1.4, 0.35), slSide) * (1.0 - 0.4 * slCloth);
    float slUp = clamp(dot(slN, (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz) * 0.5 + 0.5, 0.0, 1.0);
    float slRim = smoothstep(${f(CEL_TUNE.rimIn)}, ${f(CEL_TUNE.rimIn + 0.05)}, slFr) * smoothstep(0.15, -0.2, slNdl) * (0.55 + 0.45 * slUp);
    slAdd += mix(uCelRim, mix(uHue, vec3(1.0), 0.3), 0.6) * slRim * ${f(CEL_TUNE.glassRim)};
    outgoingLight += uCel * slAdd * uLife;
  }`;

/** wire the shared uniforms into a body's own: the shader then reads the same objects. head: the sphere the face's
 *  normals bend to (model space; from the rig's head and headTop) */
export function celUniforms(u: Record<string, THREE.IUniform>, headY: number, head?: { c: THREE.Vector3; r: number }): void {
  Object.assign(u, { uCel: CEL.uCel, uCelLit: CEL.uCelLit, uCelShade: CEL.uCelShade, uCelRim: CEL.uCelRim, uHeadY: { value: headY },
    uHeadC: { value: head ? head.c.clone() : new THREE.Vector3(0, headY + 0.15, 0) }, uHeadR: { value: head ? head.r : 0 } });
}
/** the head's sphere from a rig: centred between the head joint and the top of the skull, a little back of it */
export function headSphere(J: Record<string, number[]>): { c: THREE.Vector3; r: number } {
  const h = J.head, t = J.headTop ?? [h[0], h[1] + 0.3, h[2]];
  const r = (t[1] - h[1]) * 0.5;
  return { c: new THREE.Vector3((h[0] + t[0]) / 2, (h[1] + t[1]) / 2 + r * 0.05, (h[2] + t[2]) / 2 - r * 0.12), r: r * 1.08 };
}

/** the vertex side every cel body shares: sphered face normals, and dual quaternion skinning once enableDqs has run */
export function celVertex(sh: THREE.WebGLProgramParametersWithUniforms, u: Record<string, THREE.IUniform>): void {
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\n' + CEL_VERT_PARS)
    .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n' + CEL_SPHERE);
  if (u.uDQ) dqsPatch(sh, u.uDQ as THREE.IUniform<Float32Array>);
}
/** a program cache key that tells the two skinnings apart */
export const celKey = (base: string, u: Record<string, THREE.IUniform>) => () => base + (u.uDQ ? '-dq' + (u.uDQ.value as Float32Array).length : '');

/** skin a body (and its outline) by dual quaternions: shared by both, refreshed as each is drawn */
export function enableDqs(body: THREE.SkinnedMesh, u: Record<string, THREE.IUniform>, outline?: THREE.SkinnedMesh): void {
  const dq = dqsUniform(body);
  u.uDQ = dq;
  if (outline) outline.onBeforeRender = body.onBeforeRender;
  for (const m of [body, outline]) if (m) (m.material as THREE.Material).needsUpdate = true;
}

/** the ink line's own normals and widths (Arc's per-vertex line control), on the geometry as attribute slOutline:
 *  xyz a normal welded across every vertex at one place (so the hull doesn't crack at a UV seam or a hard edge: the
 *  outline gets its own normals, the light keeps the real ones), w a width: thin on the hands and the front of the
 *  face (where a hull pokes through as blots), heavier on the body's mass. Cached on the geometry. */
export function prepOutline(g: THREE.BufferGeometry, bones: string[], head: { c: THREE.Vector3; r: number }, headY: number): void {
  if (g.getAttribute('slOutline')) return;
  const pos = g.getAttribute('position'), nor = g.getAttribute('normal');
  const si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight');
  const n = pos.count;
  const out = new Float32Array(n * 4);
  const key = new Map<string, number[]>();
  for (let i = 0; i < n; i++) {
    const k = `${Math.round(pos.getX(i) * 1e4)},${Math.round(pos.getY(i) * 1e4)},${Math.round(pos.getZ(i) * 1e4)}`;
    let l = key.get(k); if (!l) { l = []; key.set(k, l); } l.push(i);
  }
  for (const l of key.values()) {
    let x = 0, y = 0, z = 0;
    for (const i of l) { x += nor.getX(i); y += nor.getY(i); z += nor.getZ(i); }
    const m = Math.hypot(x, y, z) || 1;
    for (const i of l) { out[i * 4] = x / m; out[i * 4 + 1] = y / m; out[i * 4 + 2] = z / m; }
  }
  const thin = bones.map((b) => /hand|finger|thumb/i.test(b));
  const heavy = bones.map((b) => /hips|spine|chest|thigh|upperarm|shin/i.test(b));
  const ss = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  for (let i = 0; i < n; i++) {
    let hand = 0, mass = 0;
    if (si && sw) for (let k = 0; k < 4; k++) { const b = si.getComponent(i, k), w = sw.getComponent(i, k); if (thin[b]) hand += w; if (heavy[b]) mass += w; }
    let wd = 1 + 0.15 * mass - 0.4 * hand;
    // the front of the face: thin, fading in from the jaw and toward the sides
    const y = pos.getY(i), dz = pos.getZ(i) - head.c.z, dx = pos.getX(i) - head.c.x;
    const front = ss(headY - 0.04, headY + 0.03, y) * ss(0.2, 0.75, out[i * 4 + 2]) * (1 - ss(head.r * 0.5, head.r * 0.85, Math.abs(dx))) * ss(0, head.r * 0.5, dz);
    wd *= 1 - 0.55 * front;
    out[i * 4 + 3] = wd;
  }
  g.setAttribute('slOutline', new THREE.Float32BufferAttribute(out, 4));
}

const OUTLINE_VERT_PARS = /* glsl */ `
  uniform float uOutline; varying vec3 vSlO;
  #ifdef SL_OUTLINE_ATTR
  attribute vec4 slOutline;
  #endif`;
const OUTLINE_NORMAL = /* glsl */ `
  #ifdef SL_OUTLINE_ATTR
  objectNormal = slOutline.xyz;
  #endif`;
const OUTLINE_PROJECT = /* glsl */ `
  vSlO = position;
  vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);
  vec3 slN = normalize(normalMatrix * objectNormal);
  // a constant width on screen (scaled by the view's FOV through the projection), capped so a close-up doesn't draw
  // a marker line; then each vertex's own share of it
  float slW = min(uOutline * -mvPosition.z / projectionMatrix[1][1], ${f(CEL_TUNE.lineCap)});
  #ifdef SL_OUTLINE_ATTR
  slW *= slOutline.w;
  #endif
  mvPosition.xyz += slN * slW;
  mvPosition.z -= slW * 0.6;
  gl_Position = projectionMatrix * mvPosition;`;
const OUTLINE_FRAG_PARS = /* glsl */ `
  uniform float uCel; uniform float uGhost; uniform float uLife; uniform vec3 uHue; uniform float uInkLift; uniform float uInkGlow; varying vec3 vSlO;
  float slHash(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float slNoise(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(slHash(i), slHash(i + vec3(1,0,0)), f.x), mix(slHash(i + vec3(0,1,0)), slHash(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(slHash(i + vec3(0,0,1)), slHash(i + vec3(1,0,1)), f.x), mix(slHash(i + vec3(0,1,1)), slHash(i + vec3(1,1,1)), f.x), f.y), f.z); }`;
const OUTLINE_CLIP = /* glsl */ `
  if (uCel < 0.5) discard;
  // the Flashstep unmakes the line with the body (the same noise as the body's)
  float slGn = slNoise(vSlO * 13.0) * 0.75 + slNoise(vSlO * 41.0) * 0.25;
  if (uGhost > 0.0 && slGn < uGhost * 1.08 + 0.02) discard;`;

/** the inverted hull: the same skinned body, from behind, pushed out; added as a child so it moves with the body.
 *  glow: how far a night stage lifts this fighter's line toward its own colour (glass 1; a lit, baked body less) */
export function addOutline(body: THREE.SkinnedMesh, map: THREE.Texture | null, tint: THREE.Color, u: Record<string, THREE.IUniform>, glow = 1): THREE.SkinnedMesh {
  const mat = new THREE.MeshBasicMaterial({ color: tint, map, side: THREE.BackSide, fog: true });
  const attr = !!body.geometry.getAttribute('slOutline');
  const uGlow = { value: glow * CEL_TUNE.inkGlow };
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uOutline: CEL.uOutline, uCel: CEL.uCel, uGhost: u.uGhost, uLife: u.uLife, uHue: u.uHue, uInkLift: CEL.uInkLift, uInkGlow: uGlow });
    if (attr) sh.vertexShader = '#define SL_OUTLINE_ATTR\n' + sh.vertexShader;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + OUTLINE_VERT_PARS)
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n' + OUTLINE_NORMAL)
      .replace('#include <project_vertex>', OUTLINE_PROJECT);
    if (u.uDQ) dqsPatch(sh, u.uDQ as THREE.IUniform<Float32Array>);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + OUTLINE_FRAG_PARS)
      .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n' + OUTLINE_CLIP)
      .replace('#include <opaque_fragment>', 'outgoingLight = mix(outgoingLight, uHue * uInkGlow, uInkLift);\noutgoingLight *= mix(0.3, 1.0, uLife);\n#include <opaque_fragment>');
  };
  mat.customProgramCacheKey = () => 'sl-outline' + (attr ? '-a' : '') + (u.uDQ ? '-dq' + (u.uDQ.value as Float32Array).length : '');
  // the hull needs normals in the vertex shader (MeshBasicMaterial only computes them for skinning or an env map)
  const line = new THREE.SkinnedMesh(body.geometry, mat);
  line.bind(body.skeleton, body.bindMatrix);
  line.frustumCulled = false;
  line.name = 'celOutline';
  line.renderOrder = -1;
  body.add(line);
  return line;
}
