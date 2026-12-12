// npx tsx tools/mark_sheet.ts: the hit marks (src/render/fx.ts STAR_FRAG), drawn on the CPU by a line-for-line port of
// the shader, to shots/marks.png: one row per kind (hit, counter, punish, block, perfect, ko), across its life. And how
// distinct their silhouettes are: the overlap (intersection over union) of each pair's lit shape on its first frame,
// with the blow going the same way. 1 would be the same shape; the lower, the easier to tell apart at a glance.
import fs from 'node:fs';
import path from 'node:path';
import { png, sheet, type Shot } from './softrender';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const S = 120;
const kinds = ['hit', 'counter', 'punish', 'block', 'perfect', 'ko'] as const;
const RIM: Record<string, number[]> = { hit: [1.0, 0.22, 0.82], counter: [1.0, 0.78, 0.32], punish: [1.0, 0.12, 0.22], block: [0.45, 0.7, 1.0], perfect: [1.0, 0.82, 0.4], ko: [1, 1, 1] };
const CORE: Record<string, number[]> = { hit: [1, 0.8, 0.95], counter: [1, 1, 0.92], punish: [1, 0.95, 0.95], block: [0.85, 0.95, 1], perfect: [1, 1, 0.9], ko: [1, 1, 1] };
const fract = (x: number) => x - Math.floor(x);
const sstep = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

function shade(style: number, u: number, v: number, T: number, hold: number, angle: number, seed: number): [number, number] {
  const h1 = (x: number) => fract(Math.sin(x * 91.3458 + seed * 17.17) * 47453.5453);
  const px = u * 2 - 1, py = v * 2 - 1, r = Math.hypot(px, py);
  const star = (x: number, y: number, n: number, inner: number, sharp: number, jitter: number, turn: number) => {
    const rr = Math.hypot(x, y), a = Math.atan2(y, x) - angle - turn;
    const k = a / 6.28318 * n, i = Math.floor(k + 0.5), f = Math.abs(k - i) * 2;
    const len = mix(1, 0.55 + 0.45 * h1(((i % n) + n) % n), jitter);
    const edge = mix(inner, len, Math.pow(Math.max(0, 1 - f), sharp));
    return sstep(edge, edge - 0.05, rr);
  };
  const t = Math.max(0, (T - hold) / Math.max(0.001, 1 - hold));
  let hollow = sstep(0, 1, t) * 0.95;
  const fade = 1 - t * t, sharp = 1.6 + t * 5;
  let shape = 0, core = 0;
  const rot = (x: number, y: number, s: number) => [Math.cos(angle) * x + s * Math.sin(angle) * y, -s * Math.sin(angle) * x + Math.cos(angle) * y];
  if (style === 0) { shape = star(px, py, 6, 0.22, sharp + 1.2, 0.5, 0); core = sstep(0.32, 0, r); }
  else if (style === 1) { shape = Math.max(star(px, py, 9, 0.16, sharp + 2, 0.7, 0), star(px * 1.45, py * 1.45, 7, 0.2, sharp, 0.4, 0.31) * 0.9); core = sstep(0.4, 0, r); }
  else if (style === 2) {
    shape = star(px, py, 4, 0.2, sharp * 0.7 + 0.6, 0.15, 0.785);
    const ring = sstep(0.06, 0, Math.abs(r - mix(0.55, 0.98, t))) * (1 - t);
    const [qx, qy] = rot(px, py, 1);
    const slash = sstep(0.06 * (1 - t), 0, Math.abs(qy + qx * 0.15)) * sstep(1, 0.3, Math.abs(qx));
    shape = Math.max(shape, ring); core = Math.max(sstep(0.3, 0, r), slash);
  } else if (style === 3) {
    const [qx, qy] = rot(px, py, 1);
    const a = Math.atan2(qy, qx), rad = mix(0.62, 0.92, sstep(0, 0.4, T));
    const band = sstep(0.14 * (1 - t * 0.7), 0, Math.abs(r - rad)) * sstep(1.2, 0.4, Math.abs(a));
    const cells = 0.5 + 0.5 * Math.sin(a * 14) * Math.sin(r * 30);
    shape = band * (0.75 + 0.25 * cells); core = sstep(0.035, 0, Math.abs(r - rad)) * sstep(1.1, 0.2, Math.abs(a)); hollow = 0;
  } else if (style === 4) {
    const qx = Math.cos(angle) * px - Math.sin(angle) * py, qy = Math.sin(angle) * px + Math.cos(angle) * py;
    const w = 0.035 * (1 - t * 0.6);
    const l1 = sstep(w, 0, Math.abs(qy)) * sstep(1, 0, Math.abs(qx)), l2 = sstep(w, 0, Math.abs(qx)) * sstep(0.6, 0, Math.abs(qy));
    const dx = (qx + qy) * 0.7071, dy = (qx - qy) * 0.7071;
    const l3 = (sstep(w * 0.7, 0, Math.abs(dx)) + sstep(w * 0.7, 0, Math.abs(dy))) * sstep(0.35, 0, r);
    shape = Math.max(l1, l2, l3); core = sstep(0.12, 0, r); hollow = 0;
  } else { shape = star(px, py, 22, 0.05, sharp + 6, 0.85, T * 0.4); core = sstep(0.3, 0, r); }
  const body = shape * (hollow > 0.001 ? sstep(hollow - 0.12, hollow + 0.02, r) : 1);
  return [body * 1.6 * fade, core * (1 - t) * (1 - t) * 2.4 * fade];
}

const shots: Shot[] = [];
const lit: boolean[][] = [];
const ts = [0, 0.35, 0.55, 0.75];
kinds.forEach((k, style) => {
  ts.forEach((T, ti) => {
    const s: Shot = { w: S, h: S, rgb: new Float32Array(S * S * 3) };
    const mask: boolean[] = [];
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const [b, c] = shade(style, (x + 0.5) / S, 1 - (y + 0.5) / S, T, 0.3, 0.35, 1.7);
      const i = (y * S + x) * 3;
      for (let ch = 0; ch < 3; ch++) s.rgb[i + ch] = 0.06 + RIM[k][ch] * b + CORE[k][ch] * c;
      mask.push(b + c > 0.3);
    }
    if (ti === 0) lit.push(mask);
    shots.push(s);
  });
});
fs.mkdirSync(path.join(ROOT, 'shots'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'shots/marks.png'), png(sheet(shots, ts.length)));
let worst = 0, sum = 0, n = 0;
const rows: string[] = [];
for (let a = 0; a < kinds.length; a++) for (let b = a + 1; b < kinds.length; b++) {
  let i = 0, u = 0;
  for (let p = 0; p < lit[a].length; p++) { if (lit[a][p] && lit[b][p]) i++; if (lit[a][p] || lit[b][p]) u++; }
  const iou = i / Math.max(1, u);
  worst = Math.max(worst, iou); sum += iou; n++;
  rows.push(`${kinds[a]}/${kinds[b]} ${iou.toFixed(2)}`);
}
console.log(`marks: silhouette overlap (IoU) mean ${(sum / n).toFixed(2)}, worst ${worst.toFixed(2)}; wrote shots/marks.png`);
console.log('  ' + rows.join('  '));
