// The painted-cel look on the CPU (npm run poses cel): the fighters' real bodies, real albedo (Roy's atlas) and masks
// (Vela's veins), skinned on the CPU as the GPU skins them (linear blend, or dual quaternions: the same maths as
// src/render/dqs.ts), shaded per pixel by a line-for-line port of the cel shaders (src/render/cel.ts: CEL_BAKED,
// CEL_GLASS, the face's normals, the outline's hull), over a stand-in for each stage's backdrop. Not the game's frame
// (no post, no bloom, no stage lights beyond an ambient), but the cel ramp, the shadow tint, the rim, the face and
// the ink line are the same functions, so this is how they get looked at with no GPU.
import * as THREE from 'three';
import type { Shot } from './softrender';
import type { Rgba } from './ktx2_decode';
import { CEL_LIGHT, CEL_TUNE, faceSphere } from '../src/render/cel';
import { DQS_MIX, dqsBones, dqsBlend } from '../src/render/dqs';

type V3 = [number, number, number];
const clamp = (x: number, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
const smoothstep = (e0: number, e1: number, x: number) => { const t = clamp((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const luma = (c: V3) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const lin = (s: number) => Math.pow(s / 255, 2.2);

/** a stage's backdrop, as a gradient in linear RGB, top to the horizon, then the floor */
export const BACKDROP: Record<string, [V3, V3, V3]> = {
  lake: [[0.23, 0.3, 0.42], [0.36, 0.42, 0.52], [0.2, 0.27, 0.36]],
  roof: [[0.012, 0.01, 0.03], [0.06, 0.03, 0.09], [0.02, 0.018, 0.035]],
  sky: [[0.3, 0.45, 0.68], [0.55, 0.68, 0.82], [0.4, 0.52, 0.66]],
};
/** a share of the stage's own light that lands on the bodies (stand-in for the hemisphere and rim lights) */
const AMBIENT: Record<string, V3> = { lake: [0.5, 0.56, 0.66], roof: [0.2, 0.15, 0.35], sky: [0.6, 0.66, 0.78] };

export function backdrop(shot: Shot, stage: string): void {
  const [top, hor, floor] = BACKDROP[stage];
  for (let y = 0; y < shot.h; y++) {
    const t = y / shot.h;
    const c: V3 = t < 0.62 ? [mix(top[0], hor[0], t / 0.62), mix(top[1], hor[1], t / 0.62), mix(top[2], hor[2], t / 0.62)] : floor;
    for (let x = 0; x < shot.w; x++) { const i = (y * shot.w + x) * 3; shot.rgb[i] = c[0]; shot.rgb[i + 1] = c[1]; shot.rgb[i + 2] = c[2]; }
  }
}

function sample(t: Rgba | null, u: number, v: number): [number, number, number, number] {
  if (!t) return [1, 1, 1, 1];
  // glTF UVs, flipY false: v down the image
  const x = Math.min(t.w - 1, Math.max(0, Math.floor((u - Math.floor(u)) * t.w)));
  const y = Math.min(t.h - 1, Math.max(0, Math.floor((v - Math.floor(v)) * t.h)));
  const i = (y * t.w + x) * 4;
  return [t.data[i], t.data[i + 1], t.data[i + 2], t.data[i + 3]];
}

export interface CelBody {
  mesh: THREE.SkinnedMesh;
  kind: 'baked' | 'glass';
  hue: V3;
  albedo: Rgba | null;
  masks: Rgba | null;
  /** uHeadY / the head's centre and radius for the face's normals, as the material has them */
  headY: number;
  head: THREE.Vector3 | null;
  headR: number;
  /** the ink colour (the outline's material colour) */
  ink: V3;
}

export interface CelOpts {
  stage: string;
  /** the look's version: 'old' is the shading as it was before this pass (for before/after sheets) */
  version: 'old' | 'new';
  skin: 'lbs' | 'dqs';
  /** outline width in CSS px and the viewport's CSS height it is drawn for (resizeCel) */
  linePx: number;
  cssH: number;
}

const _m = new THREE.Matrix4(), _sm = new THREE.Matrix4(), _v = new THREE.Vector3(), _n = new THREE.Vector3();

/** skin every vertex on the CPU, as the GPU does: positions and normals into view space */
function skin(mesh: THREE.SkinnedMesh, cam: THREE.Camera, mode: 'lbs' | 'dqs', sphere: ((i: number, n: THREE.Vector3) => void) | null, outN: boolean) {
  const g = mesh.geometry, pos = g.getAttribute('position'), nor = g.getAttribute('normal');
  const si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight');
  const on = g.getAttribute('slOutline');
  const n = pos.count;
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3), O = new Float32Array(n * 4);
  mesh.skeleton.update();
  const bm = mesh.skeleton.boneMatrices!;
  const mv = new THREE.Matrix4().multiplyMatrices(cam.matrixWorldInverse, mesh.matrixWorld);
  const nm = new THREE.Matrix3().getNormalMatrix(mv);
  const dq = mode === 'dqs' ? dqsBones(mesh, new Float32Array(mesh.skeleton.bones.length * 12)) : null;
  const tmp = new Float32Array(9);
  const bl = new THREE.Vector3(), bn = new THREE.Vector3(), bo = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    _v.fromBufferAttribute(pos, i);
    _n.fromBufferAttribute(nor, i);
    if (sphere) sphere(i, _n);
    if (on) bo.set(on.getX(i), on.getY(i), on.getZ(i)); else bo.copy(_n);
    _sm.set(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
    for (let k = 0; k < 4; k++) {
      const w = sw.getComponent(i, k); if (w === 0) continue;
      _m.fromArray(bm, si.getComponent(i, k) * 16);
      for (let e = 0; e < 16; e++) _sm.elements[e] += _m.elements[e] * w;
    }
    _sm.premultiply(mesh.bindMatrixInverse).multiply(mesh.bindMatrix);
    if (dq) {
      // the dual quaternions' blend, in the bind space (dqs.ts), mixed with the linear one as the shader mixes them
      dqsBlend(dq, [si.getX(i), si.getY(i), si.getZ(i), si.getW(i)], [sw.getX(i), sw.getY(i), sw.getZ(i), sw.getW(i)], tmp);
      const qp = _v.clone().multiplyScalar(tmp[8]); applyDQ(tmp, qp, true);
      const qn = _n.clone(); applyDQ(tmp, qn, false);
      const qo = bo.clone(); applyDQ(tmp, qo, false);
      _v.applyMatrix4(_sm).lerp(qp, DQS_MIX);
      _n.transformDirection(_sm).lerp(qn, DQS_MIX).normalize(); bo.transformDirection(_sm).lerp(qo, DQS_MIX).normalize();
    } else {
      _v.applyMatrix4(_sm);
      _n.transformDirection(_sm); bo.transformDirection(_sm);
    }
    bl.copy(_v).applyMatrix4(mv);
    _n.applyMatrix3(nm).normalize(); bo.applyMatrix3(nm).normalize();
    P[i * 3] = bl.x; P[i * 3 + 1] = bl.y; P[i * 3 + 2] = bl.z;
    N[i * 3] = _n.x; N[i * 3 + 1] = _n.y; N[i * 3 + 2] = _n.z;
    O[i * 4] = bo.x; O[i * 4 + 1] = bo.y; O[i * 4 + 2] = bo.z; O[i * 4 + 3] = on ? on.getW(i) : 1;
  }
  void outN;
  return { P, N, O };
}

/** a unit dual quaternion (real xyzw, dual xyzw) applied to a point or a direction */
export function applyDQ(d: Float32Array, v: THREE.Vector3, point: boolean): void {
  const [x, y, z, w, dx, dy, dz, dw] = d;
  // rotate: v + 2 r × (r × v + w v)
  const cx = y * v.z - z * v.y + w * v.x, cy = z * v.x - x * v.z + w * v.y, cz = x * v.y - y * v.x + w * v.z;
  const rx = v.x + 2 * (y * cz - z * cy), ry = v.y + 2 * (z * cx - x * cz), rz = v.z + 2 * (x * cy - y * cx);
  v.set(rx, ry, rz);
  if (point) {
    // translation: 2 (w·d - dw·r + r × d)
    v.x += 2 * (w * dx - dw * x + (y * dz - z * dy));
    v.y += 2 * (w * dy - dw * y + (z * dx - x * dz));
    v.z += 2 * (w * dz - dw * z + (x * dy - y * dx));
  }
}

interface Frame { w: number; h: number; rgb: Float32Array; z: Float32Array }

/** rasterise a triangle with perspective-correct varyings; the callback shades a pixel from them */
function tri(F: Frame, sx: number[], sy: number[], iw: number[], vz: number[], vary: Float32Array[], shade: (v: Float32Array) => V3 | null, out: Float32Array): void {
  const minX = Math.max(0, Math.floor(Math.min(sx[0], sx[1], sx[2]))), maxX = Math.min(F.w - 1, Math.ceil(Math.max(sx[0], sx[1], sx[2])));
  const minY = Math.max(0, Math.floor(Math.min(sy[0], sy[1], sy[2]))), maxY = Math.min(F.h - 1, Math.ceil(Math.max(sy[0], sy[1], sy[2])));
  if (minX > maxX || minY > maxY) return;
  const area = (sx[1] - sx[0]) * (sy[2] - sy[0]) - (sx[2] - sx[0]) * (sy[1] - sy[0]);
  if (Math.abs(area) < 1e-9) return;
  const nv = out.length;
  for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
    const px = x + 0.5, py = y + 0.5;
    let b0 = ((sx[1] - px) * (sy[2] - py) - (sx[2] - px) * (sy[1] - py)) / area;
    let b1 = ((sx[2] - px) * (sy[0] - py) - (sx[0] - px) * (sy[2] - py)) / area;
    let b2 = ((sx[0] - px) * (sy[1] - py) - (sx[1] - px) * (sy[0] - py)) / area;
    if (b0 < 0 || b1 < 0 || b2 < 0) continue;
    const d = b0 * vz[0] + b1 * vz[1] + b2 * vz[2];
    const k = y * F.w + x;
    if (d >= F.z[k]) continue;
    // perspective-correct weights
    b0 *= iw[0]; b1 *= iw[1]; b2 *= iw[2];
    const s = 1 / (b0 + b1 + b2); b0 *= s; b1 *= s; b2 *= s;
    for (let j = 0; j < nv; j++) out[j] = b0 * vary[0][j] + b1 * vary[1][j] + b2 * vary[2][j];
    const c = shade(out);
    if (!c) continue;
    F.z[k] = d;
    F.rgb[k * 3] = c[0]; F.rgb[k * 3 + 1] = c[1]; F.rgb[k * 3 + 2] = c[2];
  }
}

/** draw the bodies in the cel look (and any other meshes as flat dark shapes: eyes, frames) */
export function drawCel(bodies: CelBody[], extras: THREE.Mesh[], cam: THREE.PerspectiveCamera, shot: Shot, o: CelOpts): void {
  const F: Frame = { w: shot.w, h: shot.h, rgb: shot.rgb, z: new Float32Array(shot.w * shot.h).fill(Infinity) };
  cam.updateMatrixWorld(true);
  const proj = cam.projectionMatrix.elements;
  const L: V3 = norm(o.version === 'old' ? [0.42, 0.6, 0.68] : CEL_TUNE.key);
  const [lit, shade, rim] = CEL_LIGHT[o.stage] ?? CEL_LIGHT.lake;
  const amb = AMBIENT[o.stage];
  const uOutline = (2 * o.linePx) / o.cssH;
  const screen = (p: V3, sxy: number[], k: number, iw: number[], vz: number[]) => {
    const x = proj[0] * p[0] + proj[8] * p[2], y = proj[5] * p[1] + proj[9] * p[2], w = -p[2];
    sxy[k * 2] = (x / w * 0.5 + 0.5) * F.w; sxy[k * 2 + 1] = (1 - (y / w * 0.5 + 0.5)) * F.h; iw[k] = 1 / w; vz[k] = w;
  };
  const sxy = [0, 0, 0, 0, 0, 0], iw = [0, 0, 0], vz = [0, 0, 0];
  const sx = [0, 0, 0], sy = [0, 0, 0];
  for (const b of bodies) {
    const g = b.mesh.geometry, pos = g.getAttribute('position'), uv = g.getAttribute('uv');
    const sph = o.version === 'new' && b.head ? (i: number, n: THREE.Vector3) => {
      const p = _p.fromBufferAttribute(pos, i);
      faceSphere(p, n, b.head!, b.headR, b.headY);
    } : null;
    const { P, N, O } = skin(b.mesh, cam, o.skin, sph, true);
    const idx = g.index!.array;
    const nT = idx.length / 3;
    // the ink line first: the hull pushed out, its back faces only
    const vary = [new Float32Array(2), new Float32Array(2), new Float32Array(2)], out2 = new Float32Array(2);
    const ink = (v: Float32Array): V3 => {
      const a = sample(b.albedo, v[0], v[1]);
      const base: V3 = b.albedo ? [lin(a[0]), lin(a[1]), lin(a[2])] : [1, 1, 1];
      let c: V3 = [base[0] * b.ink[0], base[1] * b.ink[1], base[2] * b.ink[2]];
      if (o.version === 'new') c = inkColour(c, b, o.stage);
      return c;
    };
    const E = new Float32Array(P.length);
    for (let i = 0; i < pos.count; i++) {
      const z = -P[i * 3 + 2];
      const fac = o.version === 'new' ? O[i * 4 + 3] : 1;
      const cap = o.version === 'new' ? CEL_TUNE.lineCap : 0.007;
      const w = Math.min(uOutline * z / proj[5], cap) * fac;
      const n: V3 = o.version === 'new' ? [O[i * 4], O[i * 4 + 1], O[i * 4 + 2]] : [N[i * 3], N[i * 3 + 1], N[i * 3 + 2]];
      E[i * 3] = P[i * 3] + n[0] * w; E[i * 3 + 1] = P[i * 3 + 1] + n[1] * w; E[i * 3 + 2] = P[i * 3 + 2] + n[2] * w - w * 0.6;
    }
    for (let t = 0; t < nT; t++) {
      for (let k = 0; k < 3; k++) {
        const i = idx[t * 3 + k];
        screen([E[i * 3], E[i * 3 + 1], E[i * 3 + 2]], sxy, k, iw, vz);
        sx[k] = sxy[k * 2]; sy[k] = sxy[k * 2 + 1];
        vary[k][0] = uv ? uv.getX(i) : 0; vary[k][1] = uv ? uv.getY(i) : 0;
      }
      if (vz.some((q) => q <= 0.01)) continue;
      // back faces: wound clockwise on screen (the mirror flips winding)
      const area = (sx[1] - sx[0]) * (sy[2] - sy[0]) - (sx[2] - sx[0]) * (sy[1] - sy[0]);
      const flip = b.mesh.matrixWorld.determinant() < 0 ? -1 : 1;
      if (area * flip < 0) continue;
      tri(F, sx, sy, iw, vz, vary, ink, out2);
    }
    // the body: front faces (Roy is culled to them; Vela is double-sided, but her front hides her back)
    const VN = 11;
    const varyB = [new Float32Array(VN), new Float32Array(VN), new Float32Array(VN)], outB = new Float32Array(VN);
    const shadeFn = (v: Float32Array): V3 => {
      const n = norm([v[3], v[4], v[5]]);
      const vp: V3 = [v[0], v[1], v[2]];
      const V = norm([-vp[0], -vp[1], -vp[2]]);
      const rest: V3 = [v[8], v[9], v[10]];
      if (b.kind === 'baked') {
        const a = sample(b.albedo, v[6], v[7]);
        const alb: V3 = [lin(a[0]), lin(a[1]), lin(a[2])];
        return o.version === 'new' ? celBakedNew(alb, n, V, rest, b, L, lit, shade, rim, amb) : celBakedOld(alb, n, V, rest, b, L, lit, shade, rim, amb);
      }
      const m = sample(b.masks, v[6], v[7]);
      return celGlass(m, n, V, rest, b, L, rim, amb, o.version, o.stage);
    };
    for (let t = 0; t < nT; t++) {
      for (let k = 0; k < 3; k++) {
        const i = idx[t * 3 + k];
        screen([P[i * 3], P[i * 3 + 1], P[i * 3 + 2]], sxy, k, iw, vz);
        sx[k] = sxy[k * 2]; sy[k] = sxy[k * 2 + 1];
        const vv = varyB[k];
        vv[0] = P[i * 3]; vv[1] = P[i * 3 + 1]; vv[2] = P[i * 3 + 2];
        vv[3] = N[i * 3]; vv[4] = N[i * 3 + 1]; vv[5] = N[i * 3 + 2];
        vv[6] = uv ? uv.getX(i) : 0; vv[7] = uv ? uv.getY(i) : 0;
        vv[8] = pos.getX(i); vv[9] = pos.getY(i); vv[10] = pos.getZ(i);
      }
      if (vz.some((q) => q <= 0.01)) continue;
      const area = (sx[1] - sx[0]) * (sy[2] - sy[0]) - (sx[2] - sx[0]) * (sy[1] - sy[0]);
      const flip = b.mesh.matrixWorld.determinant() < 0 ? -1 : 1;
      if (b.kind === 'baked' && area * flip > 0) continue;
      tri(F, sx, sy, iw, vz, varyB, shadeFn, outB);
    }
  }
  // the eyes and the frames of his glasses: flat, from their own material colour
  for (const m of extras) {
    const g = m.geometry, pos = g.getAttribute('position'), eye = g.getAttribute('_eye');
    const mv = new THREE.Matrix4().multiplyMatrices(cam.matrixWorldInverse, m.matrixWorld);
    const idx = g.index ? g.index.array : null;
    const nT = idx ? idx.length / 3 : pos.count / 3;
    const vary = [new Float32Array(3), new Float32Array(3), new Float32Array(3)], out3 = new Float32Array(3);
    for (let t = 0; t < nT; t++) {
      for (let k = 0; k < 3; k++) {
        const i = idx ? idx[t * 3 + k] : t * 3 + k;
        _v.fromBufferAttribute(pos, i).applyMatrix4(mv);
        screen([_v.x, _v.y, _v.z], sxy, k, iw, vz);
        sx[k] = sxy[k * 2]; sy[k] = sxy[k * 2 + 1];
        if (eye) { vary[k][0] = eye.getX(i); vary[k][1] = eye.getY(i); vary[k][2] = eye.getZ(i); } else vary[k].fill(0);
      }
      if (vz.some((q) => q <= 0.01)) continue;
      tri(F, sx, sy, iw, vz, vary, (v) => {
        if (!eye) return [0.02, 0.02, 0.025];
        const e = norm([v[0], v[1], v[2]]);
        const ang = Math.acos(clamp(e[2], -1, 1));
        return ang < 0.19 ? [0.003, 0.002, 0.002] : ang < 0.41 ? [0.12, 0.045, 0.02] : [0.45, 0.38, 0.33];
      }, out3);
    }
  }
}
const _p = new THREE.Vector3();

// ---------------------------------------------------------------- the shading, ported from the GLSL
/** cel.ts CEL_BAKED as it was (D51) */
function celBakedOld(alb: V3, n: V3, V: V3, rest: V3, b: CelBody, L: V3, lit: number[], shade: number[], rim: number[], amb: V3): V3 {
  const face = smoothstep(b.headY - 0.05, b.headY + 0.03, rest[1]);
  const ndl = dot(n, L);
  const th = mix(0.04, -0.32, face), w = mix(0.03, 0.15, face);
  const l = smoothstep(th - w, th + w, ndl);
  const c: V3 = [0, 1, 2].map((k) => mix(alb[k] * shade[k], alb[k] * lit[k], l)) as V3;
  const band = l * (1 - l) * 4, warm = clamp((alb[0] - alb[2]) * 6);
  const tint = [0.5, 0.12, 0.04];
  for (let k = 0; k < 3; k++) c[k] += alb[k] * tint[k] * band * warm + alb[k] * amb[k] * 0.2;
  const fr = 1 - clamp(dot(n, V));
  const r = smoothstep(0.6, 0.66, fr) * smoothstep(0.1, -0.25, ndl);
  for (let k = 0; k < 3; k++) c[k] += rim[k] * r * (0.16 + luma(alb) * 0.5);
  // his own light's soft rim (emissive)
  const fr3 = Math.pow(fr, 3);
  for (let k = 0; k < 3; k++) c[k] += mix(b.hue[k], 1, 0.35) * fr3 * 0.5 * 0.55;
  return c;
}

/** cel.ts CEL_BAKED now: keep in step with the GLSL */
function celBakedNew(alb: V3, n: V3, V: V3, rest: V3, b: CelBody, L: V3, lit: number[], shade: number[], rim: number[], amb: V3): V3 {
  const T = CEL_TUNE;
  const face = smoothstep(b.headY - 0.05, b.headY + 0.03, rest[1]);
  const ndl = dot(n, L);
  const th = mix(T.th, T.thFace, face), w = mix(T.soft, T.softFace, face);
  const l = smoothstep(th - w, th + w, ndl);
  // skin (warm albedo): a warmer, lighter shade (light through flesh); cloth: the stage's cool shade
  const warm = clamp((alb[0] - alb[2]) * 6);
  const sh: V3 = [0, 1, 2].map((k) => mix(shade[k], shade[k] * T.skinShade[k] + T.skinLift, warm)) as V3;
  const c: V3 = [0, 1, 2].map((k) => mix(alb[k] * sh[k], alb[k] * lit[k], l)) as V3;
  const band = l * (1 - l) * 4;
  for (let k = 0; k < 3; k++) c[k] += alb[k] * T.band[k] * band * warm + alb[k] * amb[k] * 0.2;
  // the rim: a hard back light, strongest on what faces up (TF2's rim · N·up), a floor so dark skin catches it too
  const fr = 1 - clamp(dot(n, V));
  const up = clamp(n[1] * 0.5 + 0.5);
  const r = smoothstep(T.rimIn, T.rimIn + 0.05, fr) * smoothstep(0.15, -0.2, ndl) * (0.55 + 0.45 * up);
  const hueRim: V3 = [0, 1, 2].map((k) => mix(rim[k], mix(b.hue[k], 1, 0.4), T.rimHue)) as V3;
  for (let k = 0; k < 3; k++) c[k] += hueRim[k] * r * (T.rimFloor + luma(alb) * 0.5);
  return c;
}

/** CEL_GLASS (and a stand-in for the glass's own reflections and veins under it) */
function celGlass(m: [number, number, number, number], n: V3, V: V3, rest: V3, b: CelBody, L: V3, rim: number[], amb: V3, ver: 'old' | 'new', stage: string): V3 {
  const T = CEL_TUNE;
  const vein = m[1] / 255, cloth = smoothstep(0.3, 0.7, m[3] / 255);
  const ndv = clamp(dot(n, V)), fr = 1 - ndv;
  // the glass: a clearcoat's reflection of the backdrop (sky above, floor below) and the base's near black
  const R = [2 * dot(n, V) * n[0] - V[0], 2 * dot(n, V) * n[1] - V[1], 2 * dot(n, V) * n[2] - V[2]];
  const [top, hor, floor] = BACKDROP[stage];
  const env: V3 = R[1] > 0 ? [mix(hor[0], top[0], R[1]), mix(hor[1], top[1], R[1]), mix(hor[2], top[2], R[1])] : floor;
  const F = 0.04 + 0.96 * Math.pow(fr, 5);
  const base: V3 = cloth > 0.5 ? [0.05, 0.04, 0.037] : [0.006, 0.006, 0.009];
  const c: V3 = [0, 1, 2].map((k) => base[k] * amb[k] * 0.5 + env[k] * F * 0.55 * (1 - cloth) * 1.6) as V3;
  const hot = b.hue.map((h) => mix(h, 1, 0.55));
  for (let k = 0; k < 3; k++) c[k] += b.hue[k] * vein * 1.6 * 0.87;
  const fr35 = Math.pow(fr, 3.5);
  for (let k = 0; k < 3; k++) c[k] += mix(b.hue[k], 1, 0.3) * fr35 * 0.5 * (1 - 0.6 * cloth);
  // the chest's lantern
  const cd = [rest[0], rest[1] - 1.29, rest[2] - 0.12];
  const core = Math.exp(-(cd[0] * cd[0] + cd[1] * cd[1] + cd[2] * cd[2]) / 0.003) * 2.6;
  for (let k = 0; k < 3; k++) c[k] += hot[k] * core;
  const ndl = dot(n, L);
  if (ver === 'old') {
    const r = smoothstep(0.66, 0.71, fr) * smoothstep(0.15, -0.2, ndl);
    for (let k = 0; k < 3; k++) c[k] += (rim[k] * 0.08 + b.hue[k] * 0.12) * r;
    return c;
  }
  // new: the glass gets a painted key: a hard sheen band where the key light glances (a reflection drawn as one
  // shape, as a cel painter draws gloss), the shadow side its own colour, and a hard rim in her colour
  const H = norm([L[0] + V[0], L[1] + V[1], L[2] + V[2]]);
  const nh = dot(n, H);
  const sheen = smoothstep(T.glassSheen, T.glassSheen + 0.02, nh) * (1 - cloth * 0.7);
  const litSide = smoothstep(-0.02, 0.06, ndl);
  for (let k = 0; k < 3; k++) {
    c[k] += mix(b.hue[k], 1, 0.75) * sheen * T.glassSheenAmt;
    c[k] += mix(T.glassShade[k], T.glassLit[k] * mix(1, b.hue[k] * 1.4, 0.35), litSide) * (1 - 0.4 * cloth);
  }
  const up = clamp(n[1] * 0.5 + 0.5);
  const r = smoothstep(T.rimIn, T.rimIn + 0.05, fr) * smoothstep(0.15, -0.2, ndl) * (0.55 + 0.45 * up);
  for (let k = 0; k < 3; k++) c[k] += mix(rim[k], mix(b.hue[k], 1, 0.3), 0.6) * r * T.glassRim;
  return c;
}

/** the ink: as cel.ts's outline fragment */
function inkColour(c: V3, b: CelBody, stage: string): V3 {
  const lift = (CEL_LIGHT[stage] ?? CEL_LIGHT.lake)[3]?.[0] ?? 0;
  return [0, 1, 2].map((k) => mix(c[k], b.hue[k] * CEL_TUNE.inkGlow, lift * (b.kind === 'glass' ? 1 : 0.35))) as V3;
}

/** every vertex skinned into the mesh's bind space, by linear blend (three's) or dual quaternions (dqs.ts) */
export function skinBind(mesh: THREE.SkinnedMesh, mode: 'lbs' | 'dqs', mix = DQS_MIX): Float32Array {
  const g = mesh.geometry, pos = g.getAttribute('position'), si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight');
  mesh.updateMatrixWorld(true);
  mesh.skeleton.update();
  const out = new Float32Array(pos.count * 3);
  const dq = mode === 'dqs' ? dqsBones(mesh, new Float32Array(mesh.skeleton.bones.length * 12)) : null;
  const tmp = new Float32Array(9);
  const bm = mesh.skeleton.boneMatrices!;
  for (let i = 0; i < pos.count; i++) {
    _v.fromBufferAttribute(pos, i);
    _sm.set(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
    for (let k = 0; k < 4; k++) { const w = sw.getComponent(i, k); if (!w) continue; _m.fromArray(bm, si.getComponent(i, k) * 16); for (let e = 0; e < 16; e++) _sm.elements[e] += _m.elements[e] * w; }
    _sm.premultiply(mesh.bindMatrixInverse).multiply(mesh.bindMatrix);
    if (dq) {
      dqsBlend(dq, [si.getX(i), si.getY(i), si.getZ(i), si.getW(i)], [sw.getX(i), sw.getY(i), sw.getZ(i), sw.getW(i)], tmp);
      const qp = _v.clone().multiplyScalar(tmp[8]); applyDQ(tmp, qp, true);
      _v.applyMatrix4(_sm).lerp(qp, mix);
    } else _v.applyMatrix4(_sm);
    out[i * 3] = _v.x; out[i * 3 + 1] = _v.y; out[i * 3 + 2] = _v.z;
  }
  return out;
}
