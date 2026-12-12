// A small software rasterizer, so a machine with no GPU and no browser can still look at the fighters: every visible
// mesh (skinned on the CPU, the same bone matrices the GPU would use) drawn as clay with a z-buffer, a key light and a
// rim, over a floor grid, to a PNG. It shows shape, pose and deformation, not the game's own shading or textures.
import zlib from 'node:zlib';
import * as THREE from 'three';

export interface Shot { w: number; h: number; rgb: Float32Array }

export function newShot(w: number, h: number): Shot {
  const rgb = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const t = y / h, i = (y * w + x) * 3;
    rgb[i] = 0.16 + 0.1 * t; rgb[i + 1] = 0.18 + 0.1 * t; rgb[i + 2] = 0.22 + 0.08 * t;
  }
  return { w, h, rgb };
}

const _v = new THREE.Vector3(), _n = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3();

/** is this object drawn: itself and every parent visible */
function shown(o: THREE.Object3D): boolean {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (!p.visible) return false;
  return true;
}

export interface DrawOpts {
  /** only meshes this returns true for (default: every skinned mesh) */
  filter?: (m: THREE.Mesh) => boolean;
  /** a mesh's clay colour */
  tint?: (m: THREE.Mesh) => THREE.Color;
  /** draw the floor grid at y = 0 */
  floor?: boolean;
  /** colour each vertex by the bone that carries most of its weight (a rig check) */
  boneTint?: boolean;
  /** use a mesh's vertex colours where it has them (default true) */
  vertexColor?: boolean;
  /** skip triangles facing away (by winding), as the GPU does */
  cull?: boolean;
}

const BONE_HUES = [0.0, 0.08, 0.16, 0.3, 0.45, 0.55, 0.62, 0.7, 0.8, 0.9];

export function draw(scene: THREE.Scene, cam: THREE.Camera, shot: Shot, opts: DrawOpts = {}): { tris: number } {
  const { w, h, rgb } = shot;
  scene.updateMatrixWorld(true);
  cam.updateMatrixWorld(true);
  const vp = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
  const camPos = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld);
  const zb = new Float32Array(w * h).fill(Infinity);
  const key = new THREE.Vector3(-0.45, 0.8, 0.4).normalize();
  let tris = 0;

  const raster = (p: THREE.Vector3[], c: [number, number, number][], z: number[]) => {
    // p: screen x, y; z: view depth; c: per vertex colour (already lit)
    const minX = Math.max(0, Math.floor(Math.min(p[0].x, p[1].x, p[2].x))), maxX = Math.min(w - 1, Math.ceil(Math.max(p[0].x, p[1].x, p[2].x)));
    const minY = Math.max(0, Math.floor(Math.min(p[0].y, p[1].y, p[2].y))), maxY = Math.min(h - 1, Math.ceil(Math.max(p[0].y, p[1].y, p[2].y)));
    if (minX > maxX || minY > maxY) return;
    const area = (p[1].x - p[0].x) * (p[2].y - p[0].y) - (p[2].x - p[0].x) * (p[1].y - p[0].y);
    if (Math.abs(area) < 1e-9) return;
    for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
      const px = x + 0.5, py = y + 0.5;
      let w0 = (p[1].x - px) * (p[2].y - py) - (p[2].x - px) * (p[1].y - py);
      let w1 = (p[2].x - px) * (p[0].y - py) - (p[0].x - px) * (p[2].y - py);
      let w2 = (p[0].x - px) * (p[1].y - py) - (p[1].x - px) * (p[0].y - py);
      w0 /= area; w1 /= area; w2 /= area;
      if (w0 < 0 || w1 < 0 || w2 < 0) continue;
      const d = w0 * z[0] + w1 * z[1] + w2 * z[2];
      const k = y * w + x;
      if (d >= zb[k]) continue;
      zb[k] = d;
      rgb[k * 3] = w0 * c[0][0] + w1 * c[1][0] + w2 * c[2][0];
      rgb[k * 3 + 1] = w0 * c[0][1] + w1 * c[1][1] + w2 * c[2][1];
      rgb[k * 3 + 2] = w0 * c[0][2] + w1 * c[1][2] + w2 * c[2][2];
    }
  };

  const project = (wp: THREE.Vector3, out: THREE.Vector3): number => {
    _v.copy(wp).applyMatrix4(vp);
    out.set((_v.x * 0.5 + 0.5) * w, (1 - (_v.y * 0.5 + 0.5)) * h, 0);
    return wp.distanceTo(camPos) * (_v.z > 1 || _v.z < -1 ? -1 : 1);
  };

  // the floor: a grid of light lines, drawn as thin quads so the bodies occlude it
  if (opts.floor !== false) {
    const sp = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    const quad = (a: THREE.Vector3, b: THREE.Vector3, c2: THREE.Vector3, d: THREE.Vector3, col: [number, number, number]) => {
      for (const tri of [[a, b, c2], [a, c2, d]]) {
        const z = tri.map((q, i) => project(q, sp[i]));
        if (z.some((q) => q <= 0)) continue;
        raster(sp, [col, col, col], z);
      }
    };
    for (let i = -12; i <= 12; i++) {
      const col: [number, number, number] = i === 0 ? [0.45, 0.48, 0.55] : [0.3, 0.32, 0.37];
      const t = 0.012;
      quad(new THREE.Vector3(i - t, 0, -12), new THREE.Vector3(i + t, 0, -12), new THREE.Vector3(i + t, 0, 12), new THREE.Vector3(i - t, 0, 12), col);
      quad(new THREE.Vector3(-12, 0, i - t), new THREE.Vector3(12, 0, i - t), new THREE.Vector3(12, 0, i + t), new THREE.Vector3(-12, 0, i + t), col);
    }
  }

  const meshes: THREE.Mesh[] = [];
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !shown(m)) return;
    const mat = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.Material;
    if (mat && mat.side === THREE.BackSide) return; // outlines
    if (opts.filter ? !opts.filter(m) : !(m as THREE.SkinnedMesh).isSkinnedMesh) return;
    meshes.push(m);
  });

  for (const m of meshes) {
    const g = m.geometry, pos = g.getAttribute('position');
    const n = pos.count;
    const W = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      m.getVertexPosition(i, _v);
      _v.applyMatrix4(m.matrixWorld);
      W[i * 3] = _v.x; W[i * 3 + 1] = _v.y; W[i * 3 + 2] = _v.z;
    }
    // smooth normals from the posed positions (accumulated face normals), so deformation shows
    const idx = g.index ? g.index.array : null;
    const tc = idx ? idx.length / 3 : n / 3;
    const N = new Float32Array(n * 3);
    const vi = (t: number, k: number) => (idx ? idx[t * 3 + k] : t * 3 + k);
    for (let t = 0; t < tc; t++) {
      const i0 = vi(t, 0), i1 = vi(t, 1), i2 = vi(t, 2);
      _a.set(W[i1 * 3] - W[i0 * 3], W[i1 * 3 + 1] - W[i0 * 3 + 1], W[i1 * 3 + 2] - W[i0 * 3 + 2]);
      _b.set(W[i2 * 3] - W[i0 * 3], W[i2 * 3 + 1] - W[i0 * 3 + 1], W[i2 * 3 + 2] - W[i0 * 3 + 2]);
      _n.crossVectors(_a, _b);
      for (const i of [i0, i1, i2]) { N[i * 3] += _n.x; N[i * 3 + 1] += _n.y; N[i * 3 + 2] += _n.z; }
    }
    // weld normals across seams: vertices at the same place share one
    const weld = new Map<string, number[]>();
    for (let i = 0; i < n; i++) {
      const kk = `${Math.round(W[i * 3] * 2000)},${Math.round(W[i * 3 + 1] * 2000)},${Math.round(W[i * 3 + 2] * 2000)}`;
      const a = weld.get(kk); if (a) a.push(i); else weld.set(kk, [i]);
    }
    for (const group of weld.values()) {
      if (group.length < 2) continue;
      let x = 0, y = 0, z = 0;
      for (const i of group) { x += N[i * 3]; y += N[i * 3 + 1]; z += N[i * 3 + 2]; }
      for (const i of group) { N[i * 3] = x; N[i * 3 + 1] = y; N[i * 3 + 2] = z; }
    }
    const base = opts.tint ? opts.tint(m) : new THREE.Color(0.72, 0.68, 0.64);
    const si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight');
    const vc = opts.vertexColor !== false ? g.getAttribute('color') : undefined;
    const C = new Float32Array(n * 3);
    const S = new Float32Array(n * 2), Z = new Float32Array(n);
    const sp = new THREE.Vector3();
    const tmpC = new THREE.Color();
    for (let i = 0; i < n; i++) {
      _v.set(W[i * 3], W[i * 3 + 1], W[i * 3 + 2]);
      Z[i] = project(_v, sp);
      S[i * 2] = sp.x; S[i * 2 + 1] = sp.y;
      _n.set(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]).normalize();
      const view = _a.copy(camPos).sub(_v).normalize();
      if (_n.dot(view) < 0) _n.negate();
      const diff = Math.max(0, _n.dot(key));
      const rim = Math.pow(1 - Math.max(0, _n.dot(view)), 3) * 0.5;
      let col = base;
      if (vc) col = tmpC.setRGB(vc.getX(i), vc.getY(i), vc.getZ(i));
      if (opts.boneTint && si && sw && (m as THREE.SkinnedMesh).isSkinnedMesh) {
        let best = 0, bw = -1;
        for (let j = 0; j < 4; j++) { const ww = sw.getComponent(i, j); if (ww > bw) { bw = ww; best = si.getComponent(i, j); } }
        col = tmpC.setHSL(BONE_HUES[best % BONE_HUES.length] + Math.floor(best / BONE_HUES.length) * 0.033, 0.55, 0.6);
      }
      const l = 0.28 + 0.8 * diff;
      C[i * 3] = Math.min(1, col.r * l + rim); C[i * 3 + 1] = Math.min(1, col.g * l + rim); C[i * 3 + 2] = Math.min(1, col.b * l + rim * 1.1);
    }
    const P = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    const mm0 = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.Material;
    const cullMe = mm0 && mm0.side === THREE.FrontSide;
    for (let t = 0; t < tc; t++) {
      const ii = [vi(t, 0), vi(t, 1), vi(t, 2)];
      const z = ii.map((i) => Z[i]);
      if (z.some((q) => q <= 0)) continue;
      for (let k = 0; k < 3; k++) P[k].set(S[ii[k] * 2], S[ii[k] * 2 + 1], 0);
      if (opts.cull || cullMe) {
        // facing away: the triangle's posed normal (from its winding) points away from the camera
        const i0 = ii[0], i1 = ii[1], i2 = ii[2];
        _a.set(W[i1 * 3] - W[i0 * 3], W[i1 * 3 + 1] - W[i0 * 3 + 1], W[i1 * 3 + 2] - W[i0 * 3 + 2]);
        _b.set(W[i2 * 3] - W[i0 * 3], W[i2 * 3 + 1] - W[i0 * 3 + 1], W[i2 * 3 + 2] - W[i0 * 3 + 2]);
        _n.crossVectors(_a, _b);
        if (m.matrixWorld.determinant() < 0) _n.negate();
        _v.set(camPos.x - W[i0 * 3], camPos.y - W[i0 * 3 + 1], camPos.z - W[i0 * 3 + 2]);
        if (_n.dot(_v) <= 0) continue;
      }
      raster(P, ii.map((i) => [C[i * 3], C[i * 3 + 1], C[i * 3 + 2]] as [number, number, number]), z);
      tris++;
    }
  }
  return { tris };
}

/** several shots side by side (rows of `cols`), with an optional caption strip under each, as one PNG */
export function sheet(shots: Shot[], cols: number): Shot {
  const w = shots[0].w, h = shots[0].h, rows = Math.ceil(shots.length / cols);
  const out = { w: w * cols, h: h * rows, rgb: new Float32Array(w * cols * h * rows * 3) };
  shots.forEach((s, k) => {
    const ox = (k % cols) * w, oy = Math.floor(k / cols) * h;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3, j = ((oy + y) * out.w + ox + x) * 3;
      // a dark line between frames
      const edge = x === 0 || y === 0;
      out.rgb[j] = edge ? 0.05 : s.rgb[i]; out.rgb[j + 1] = edge ? 0.05 : s.rgb[i + 1]; out.rgb[j + 2] = edge ? 0.05 : s.rgb[i + 2];
    }
  });
  return out;
}

export function png(s: Shot): Buffer {
  const { w, h, rgb } = s;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w * 3; x++) raw[y * (w * 3 + 1) + 1 + x] = Math.max(0, Math.min(255, Math.round(Math.pow(Math.max(0, rgb[y * w * 3 + x]), 1 / 1.6) * 255)));
  }
  const crcT = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
  const crc = (b: Buffer) => { let c = -1; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const chunk = (t: string, d: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(d.length);
    const td = Buffer.concat([Buffer.from(t), d]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
