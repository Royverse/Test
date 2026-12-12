// Smoother bodies: one level of subdivision of a skinned mesh at load, Phong tessellation for the new points
// (Boubekeur & Alexa, "Phong Tessellation", SIGGRAPH Asia 2008).
//
// Each triangle becomes four. A new point on an edge is the edge's midpoint pulled onto the curved surface the
// shading normals describe: the midpoint projected onto each end's tangent plane, the two averaged, and blended in by
// a shape factor. The mesh's own vertices don't move, so a face built to a likeness keeps every point it had; only
// the straight lines between them bend to follow the shading, and the silhouette (which smooth shading can't hide)
// rounds off.
//
// Split vertices (a UV seam, a hard crease) share a position but not an index: their new points are worked from a
// normal welded across everything at that position, so both sides of a seam bend the same way and nothing cracks
// open. Every other attribute is interpolated (normals and tangents renormalised); skin weights are merged, the four
// strongest kept.
import * as THREE from 'three';

const cache = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();

/** one level of Phong-tessellated subdivision (shape: 0 flat midpoints .. 1 full Phong; 0.75 is the paper's default) */
export function subdivideSkinned(src: THREE.BufferGeometry, shape = 0.75): THREE.BufferGeometry {
  const hit = cache.get(src);
  if (hit) return hit;
  const index = src.getIndex();
  const pos = src.getAttribute('position'), nor = src.getAttribute('normal');
  if (!index || !pos || !nor || Object.keys(src.morphAttributes).length) return src;
  const nV = pos.count, nI = index.count;

  // a normal per position, welded across split vertices
  const weld = new Float32Array(nV * 3);
  {
    const key = new Map<string, number[]>();
    for (let i = 0; i < nV; i++) {
      const k = `${Math.round(pos.getX(i) * 1e5)},${Math.round(pos.getY(i) * 1e5)},${Math.round(pos.getZ(i) * 1e5)}`;
      let l = key.get(k); if (!l) { l = []; key.set(k, l); } l.push(i);
    }
    for (const l of key.values()) {
      let x = 0, y = 0, z = 0;
      for (const i of l) { x += nor.getX(i); y += nor.getY(i); z += nor.getZ(i); }
      const n = Math.hypot(x, y, z) || 1;
      for (const i of l) { weld[i * 3] = x / n; weld[i * 3 + 1] = y / n; weld[i * 3 + 2] = z / n; }
    }
  }

  // the edges: one new vertex each
  const edge = new Map<number, number>();
  const pairs: number[] = [];
  const idx = (a: number, b: number): number => {
    const lo = Math.min(a, b), hi = Math.max(a, b), k = lo * nV + hi;
    let v = edge.get(k);
    if (v === undefined) { v = nV + pairs.length / 2; edge.set(k, v); pairs.push(lo, hi); }
    return v;
  };
  const tris = new Uint32Array(nI * 4);
  for (let t = 0; t < nI; t += 3) {
    const a = index.getX(t), b = index.getX(t + 1), c = index.getX(t + 2);
    const ab = idx(a, b), bc = idx(b, c), ca = idx(c, a);
    const o = t * 4;
    tris.set([a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca], o);
  }
  const nE = pairs.length / 2, total = nV + nE;

  const out = new THREE.BufferGeometry();
  for (const name of Object.keys(src.attributes)) {
    const at = src.getAttribute(name) as THREE.BufferAttribute;
    const w = at.itemSize;
    const skinIdx = name === 'skinIndex', skinW = name === 'skinWeight';
    if (skinW) continue; // with skinIndex
    if (skinIdx) {
      const sw = src.getAttribute('skinWeight');
      const I = new Uint16Array(total * 4), W = new Float32Array(total * 4);
      for (let i = 0; i < nV; i++) for (let j = 0; j < 4; j++) { I[i * 4 + j] = at.getComponent(i, j); W[i * 4 + j] = sw.getComponent(i, j); }
      const m = new Map<number, number>();
      for (let e = 0; e < nE; e++) {
        m.clear();
        for (const v of [pairs[e * 2], pairs[e * 2 + 1]]) for (let j = 0; j < 4; j++) {
          const wt = sw.getComponent(v, j);
          if (wt > 0) { const b = at.getComponent(v, j); m.set(b, (m.get(b) ?? 0) + wt * 0.5); }
        }
        const top = [...m.entries()].sort((x, y) => y[1] - x[1]).slice(0, 4);
        const sum = top.reduce((s, x) => s + x[1], 0) || 1;
        const o = (nV + e) * 4;
        top.forEach(([b, wt], j) => { I[o + j] = b; W[o + j] = wt / sum; });
      }
      out.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(I, 4));
      out.setAttribute('skinWeight', new THREE.Float32BufferAttribute(W, 4));
      continue;
    }
    const D = new Float32Array(total * w);
    for (let i = 0; i < nV; i++) for (let j = 0; j < w; j++) D[i * w + j] = at.getComponent(i, j);
    for (let e = 0; e < nE; e++) {
      const a = pairs[e * 2], b = pairs[e * 2 + 1], o = (nV + e) * w;
      for (let j = 0; j < w; j++) D[o + j] = (at.getComponent(a, j) + at.getComponent(b, j)) * 0.5;
      if (name === 'normal' || name === 'tangent') {
        const n = Math.hypot(D[o], D[o + 1], D[o + 2]) || 1;
        D[o] /= n; D[o + 1] /= n; D[o + 2] /= n;
        if (name === 'tangent' && w === 4) D[o + 3] = at.getComponent(a, 3);
      }
      if (name === 'position') {
        // Phong: the midpoint onto each end's tangent plane, averaged, blended in by the shape factor
        let px = 0, py = 0, pz = 0;
        const mx = D[o], my = D[o + 1], mz = D[o + 2];
        for (const v of [a, b]) {
          const nx = weld[v * 3], ny = weld[v * 3 + 1], nz = weld[v * 3 + 2];
          const d = (mx - at.getX(v)) * nx + (my - at.getY(v)) * ny + (mz - at.getZ(v)) * nz;
          px += (mx - d * nx) * 0.5; py += (my - d * ny) * 0.5; pz += (mz - d * nz) * 0.5;
        }
        D[o] = mx + (px - mx) * shape; D[o + 1] = my + (py - my) * shape; D[o + 2] = mz + (pz - mz) * shape;
      }
    }
    out.setAttribute(name, new THREE.Float32BufferAttribute(D, w));
  }
  out.setIndex(new THREE.BufferAttribute(total > 65535 ? tris : new Uint16Array(tris), 1));
  for (const g of src.groups) out.addGroup(g.start * 4, g.count * 4, g.materialIndex);
  out.computeBoundingBox(); out.computeBoundingSphere();
  out.userData = { ...src.userData, subdivided: true };
  cache.set(src, out);
  return out;
}
