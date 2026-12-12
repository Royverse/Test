// AZURE REACH: SKYBREAK's arena. Shallows opened out into the whole sky: the same endless lake and the same washed
// ridges, the sun higher and the sky bluer, with spires of pale stone standing out of the water (they're solid: a
// fighter blasted into one crashes) and islands of rock adrift above, moss on their tops and a lamp of blue glass on
// each, like the posts round the terrace. Everything here is generated: no download.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TierCfg } from '../render/device';
import { LakeStage } from '../render/lake';
import { SPIRES } from './moves';

/** a small fixed hash, so the rocks are the same every visit */
function hash(n: number): number { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }

const STONE = new THREE.Color(0.74, 0.72, 0.68), STRATA = new THREE.Color(0.52, 0.58, 0.66), WET = new THREE.Color(0.24, 0.27, 0.3), MOSS = new THREE.Color(0.36, 0.52, 0.3);

function spireGeometry(r: number, h: number, seed: number): THREE.BufferGeometry {
  const seg = 9, rows = Math.max(6, Math.round(h / 3.5));
  const g = new THREE.CylinderGeometry(r * 0.55, r, h, seg, rows, false).translate(0, h / 2 - 1.5, 0);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const col = new Float32Array(p.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const a = Math.atan2(z, x), t = (y + 1.5) / h;
    // knapped faces: each ring pushed in or out a little, more so toward the top; the top itself broken off
    const k = 1 + (hash(seed + Math.round(a * 3) * 7 + Math.round(t * rows) * 13) - 0.5) * 0.28;
    p.setX(i, x * k); p.setZ(i, z * k);
    if (t > 0.98) p.setY(i, y - hash(seed + i) * r * 0.5);
    const band = Math.sin(t * 22 + hash(seed) * 6) * 0.5 + 0.5;
    c.copy(STONE).lerp(STRATA, band * 0.35 + 0.1);
    if (t < 0.06) c.lerp(WET, 1 - t / 0.06);
    if (t > 0.9) c.lerp(MOSS, (t - 0.9) / 0.1 * 0.8);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g.toNonIndexed();
}

function isleGeometry(r: number, seed: number): THREE.BufferGeometry {
  // a cone of rock hanging under a mossy top
  const under = new THREE.ConeGeometry(r, r * 1.7, 8, 3).rotateX(Math.PI).translate(0, -r * 0.85, 0);
  const top = new THREE.CylinderGeometry(r * 1.02, r, r * 0.22, 8, 1).translate(0, r * 0.11, 0);
  const parts = [under, top].map((g, gi) => {
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    const col = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const k = 1 + (hash(seed * 3 + i * 0.37) - 0.5) * 0.3;
      if (gi === 0) { p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k); }
      const c = gi === 1 && p.getY(i) > r * 0.1 ? MOSS : STONE.clone().lerp(STRATA, hash(seed + i) * 0.4);
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return g.toNonIndexed();
  });
  return mergeGeometries(parts)!;
}

export class SkyArena {
  group = new THREE.Group();
  lake: LakeStage;
  private isles: { mesh: THREE.Group; y: number; ph: number }[] = [];
  readonly haze = new THREE.Color(0.62, 0.74, 0.86);

  constructor(tier: TierCfg) {
    this.lake = new LakeStage(tier);
    // a higher sun: late morning over the reach, and a bluer sky for it
    this.lake.sunDir.set(-0.5, 0.42, -0.76).normalize();
    this.lake.lights.sun.position.copy(this.lake.sunDir).multiplyScalar(40);
    this.lake.lights.sun.intensity = 2.8;
    this.lake.lights.hemi.intensity = 1.15;
    this.group.add(this.lake.group);

    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.92, metalness: 0, envMapIntensity: 0.6 });
    const spires = mergeGeometries(SPIRES.map(([x, z, r, h], i) => spireGeometry(r, h, i * 17 + 3).translate(x, 0, z)))!;
    const sm = new THREE.Mesh(spires, mat);
    this.group.add(sm);

    // the islands adrift: a few near enough to fly past, more far off
    const glass = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.6, 0.9, 1.5) });
    const orb = new THREE.IcosahedronGeometry(0.35, 1);
    const n = tier.tier === 'lite' ? 6 : 10;
    for (let i = 0; i < n; i++) {
      const a = hash(i * 9 + 1) * Math.PI * 2, d = 20 + hash(i * 9 + 2) * 95;
      const r = 2.2 + hash(i * 9 + 3) * 4.5, y = 16 + hash(i * 9 + 4) * 34;
      const grp = new THREE.Group();
      grp.add(new THREE.Mesh(isleGeometry(r, i + 5), mat));
      const lampM = new THREE.Mesh(orb, glass);
      lampM.position.set(r * 0.3, r * 0.22 + 0.45, -r * 0.2);
      grp.add(lampM);
      grp.position.set(Math.cos(a) * d, y, Math.sin(a) * d);
      grp.rotation.y = hash(i) * 6;
      this.group.add(grp);
      this.isles.push({ mesh: grp, y, ph: hash(i * 5) * 6 });
    }
  }

  envMap(renderer: THREE.WebGLRenderer): THREE.Texture { return this.lake.envMap(renderer); }

  update(dt: number, time: number, camera: THREE.PerspectiveCamera, rimFrom: THREE.Vector3): void {
    for (const s of this.isles) s.mesh.position.y = s.y + Math.sin(time * 0.35 + s.ph) * 0.6;
    this.lake.update(dt, time, camera, rimFrom);
  }
}
