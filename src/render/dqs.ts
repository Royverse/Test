// Dual quaternion skinning (Kavan, Collins, Žára, O'Sullivan, "Skinning with Dual Quaternions", I3D 2007).
//
// three.js skins by blending each vertex's bone matrices linearly. Two bones turned far apart average to a matrix that
// is no longer a rotation: the skin between them shrinks toward the joint (a shoulder raised, a hip lifted for a knee,
// a wrist turned: the "candy wrapper"). Blending the bones as unit dual quaternions instead, then normalising, always
// gives a rigid transform, so the skin round a joint keeps its volume. The cost is a few dozen more ALU ops a vertex.
//
// Each frame, per skinned mesh, every bone's skinning transform in the mesh's bind space (bindMatrixInverse × bone ×
// bindMatrix: the mirror of a fighter facing left cancels out of it) is split into a uniform scale (a quantised mesh
// keeps one there) and a rigid part, the rigid part turned into a dual quaternion, and the lot handed to the shader in
// a uniform array (three vec4 a bone: real, dual, scale). The vertex shader blends them (each sign flipped into the
// first bone's hemisphere: q and -q are the same turn), normalises, and moves the vertex and its normal. The same
// maths runs on the CPU in tools/celrender.ts to check it with no GPU.
import * as THREE from 'three';

/** how much of the dual quaternions' answer is used (the rest linear blend). Pure DQS keeps a joint's volume but
 *  bulges it past the rest shape at a steep bend (Roy's lats with his arms overhead swell into wings); linear blend
 *  collapses it. Measured on the lab's poses (npm run poses skin), a blend keeps most of the cure and little bulge. */
export let DQS_MIX = 0.6;
export function setDqsMix(k: number): void { DQS_MIX = k; }

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _t = new THREE.Vector3(), _s = new THREE.Vector3();

/** every bone's dual quaternion and scale, in the mesh's bind space: 12 floats a bone (real xyzw, dual xyzw, scale) */
export function dqsBones(mesh: THREE.SkinnedMesh, out: Float32Array): Float32Array {
  const bm = mesh.skeleton.boneMatrices!;
  const n = mesh.skeleton.bones.length;
  for (let b = 0; b < n; b++) {
    _m.fromArray(bm, b * 16).premultiply(mesh.bindMatrixInverse).multiply(mesh.bindMatrix);
    _m.decompose(_t, _q, _s);
    const sc = (Math.abs(_s.x) + Math.abs(_s.y) + Math.abs(_s.z)) / 3;
    // M = T · R · S: the translation is applied after the scale, so it needs no correcting
    const o = b * 12;
    out[o] = _q.x; out[o + 1] = _q.y; out[o + 2] = _q.z; out[o + 3] = _q.w;
    // dual part: ½ · (t, 0) · r
    const tx = _t.x, ty = _t.y, tz = _t.z, x = _q.x, y = _q.y, z = _q.z, w = _q.w;
    out[o + 4] = 0.5 * (tx * w + ty * z - tz * y);
    out[o + 5] = 0.5 * (-tx * z + ty * w + tz * x);
    out[o + 6] = 0.5 * (tx * y - ty * x + tz * w);
    out[o + 7] = -0.5 * (tx * x + ty * y + tz * z);
    out[o + 8] = sc; out[o + 9] = 0; out[o + 10] = 0; out[o + 11] = 0;
  }
  return out;
}

/** the blend for one vertex (the shader's, on the CPU): out = real xyzw, dual xyzw, scale (normalised) */
export function dqsBlend(dq: Float32Array, idx: number[], w: number[], out: Float32Array): Float32Array {
  out.fill(0);
  const r0 = idx[0] * 12;
  for (let k = 0; k < 4; k++) {
    if (w[k] === 0) continue;
    const o = idx[k] * 12;
    const s = dq[o] * dq[r0] + dq[o + 1] * dq[r0 + 1] + dq[o + 2] * dq[r0 + 2] + dq[o + 3] * dq[r0 + 3] < 0 ? -w[k] : w[k];
    for (let j = 0; j < 8; j++) out[j] += dq[o + j] * s;
    out[8] += dq[o + 8] * w[k];
  }
  const len = Math.hypot(out[0], out[1], out[2], out[3]) || 1;
  for (let j = 0; j < 8; j++) out[j] /= len;
  return out;
}

/** a SkinnedMesh's material, made to skin by dual quaternions; the uniform is shared by every mesh of one skeleton */
export function dqsUniform(mesh: THREE.SkinnedMesh): THREE.IUniform<Float32Array> {
  const u: THREE.IUniform<Float32Array> = { value: new Float32Array(mesh.skeleton.bones.length * 12) };
  // the bones are current by the time a mesh is drawn (the renderer updates each skeleton as it gathers the scene)
  const upd = () => { dqsBones(mesh, u.value); };
  mesh.onBeforeRender = upd;
  upd();
  return u;
}

export const DQS_PARS = (bones: number) => /* glsl */ `
  #ifdef USE_SKINNING
  uniform vec4 uDQ[${bones * 3}];
  vec3 slDqPoint(vec4 r, vec4 d, vec3 p){
    return p + 2.0 * cross(r.xyz, cross(r.xyz, p) + r.w * p) + 2.0 * (r.w * d.xyz - d.w * r.xyz + cross(r.xyz, d.xyz));
  }
  vec3 slDqDir(vec4 r, vec3 v){ return v + 2.0 * cross(r.xyz, cross(r.xyz, v) + r.w * v); }
  #endif`;
/** replaces skinbase_vertex: the blend (three's bone matrices are still fetched for the linear share) */
export const DQS_BASE = /* glsl */ `
  #include <skinbase_vertex>
  #ifdef USE_SKINNING
  vec4 slR0 = uDQ[int(skinIndex.x) * 3];
  vec4 slDqR = vec4(0.0), slDqD = vec4(0.0); float slDqS = 0.0;
  {
    ivec4 bi = ivec4(skinIndex) * 3;
    for (int k = 0; k < 4; k++) {
      float wk = skinWeight[k];
      vec4 r = uDQ[bi[k]];
      wk *= dot(r, slR0) < 0.0 ? -1.0 : 1.0;
      slDqR += r * wk; slDqD += uDQ[bi[k] + 1] * wk; slDqS += uDQ[bi[k] + 2].x * skinWeight[k];
    }
    float len = max(length(slDqR), 1e-6);
    slDqR /= len; slDqD /= len;
  }
  #endif`;
/** replaces skinnormal_vertex */
export const DQS_NORMAL = (k: number) => /* glsl */ `
  #ifdef USE_SKINNING
  {
    mat4 slSkinM = mat4(0.0);
    slSkinM += skinWeight.x * boneMatX; slSkinM += skinWeight.y * boneMatY; slSkinM += skinWeight.z * boneMatZ; slSkinM += skinWeight.w * boneMatW;
    slSkinM = bindMatrixInverse * slSkinM * bindMatrix;
    objectNormal = normalize(mix((slSkinM * vec4(objectNormal, 0.0)).xyz, slDqDir(slDqR, objectNormal), ${k.toFixed(3)}));
    #ifdef USE_TANGENT
    objectTangent = normalize(mix((slSkinM * vec4(objectTangent, 0.0)).xyz, slDqDir(slDqR, objectTangent), ${k.toFixed(3)}));
    #endif
  }
  #endif`;
/** replaces skinning_vertex */
export const DQS_VERTEX = (k: number) => /* glsl */ `
  #ifdef USE_SKINNING
  {
    vec3 slDqP = slDqPoint(slDqR, slDqD, transformed * slDqS);
    #include <skinning_vertex>
    transformed = mix(transformed, slDqP, ${k.toFixed(3)});
  }
  #endif`;

/** patch a material's vertex shader (inside its onBeforeCompile) to skin by dual quaternions */
export function dqsPatch(sh: THREE.WebGLProgramParametersWithUniforms, u: THREE.IUniform<Float32Array>): void {
  const bones = u.value.length / 12;
  sh.uniforms.uDQ = u;
  sh.vertexShader = sh.vertexShader
    .replace('#include <skinning_pars_vertex>', '#include <skinning_pars_vertex>\n' + DQS_PARS(bones))
    .replace('#include <skinbase_vertex>', DQS_BASE)
    .replace('#include <skinnormal_vertex>', DQS_NORMAL(DQS_MIX))
    .replace('#include <skinning_vertex>', DQS_VERTEX(DQS_MIX));
}
