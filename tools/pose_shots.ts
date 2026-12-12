// npm run poses: look at the fighters with no GPU. Loads the real models (textures stripped), the real views, animator
// and rig, plays bot matches on the ground and in the sky, and draws chosen frames through the software rasterizer
// (softrender.ts) to PNG contact sheets in shots/poses/. Clay, not the game's shading: it is for pose, motion and
// deformation, and it is how this repo's poses get checked on a machine that can't run a browser.
//   npx tsx tools/pose_shots.ts [rest|ground|sky|all]
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mockGL } from './mockgl';
import { clone as cloneSkin } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { draw, newShot, png, sheet, type Shot } from './softrender';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.join(ROOT, 'shots/poses');
fs.mkdirSync(OUT, { recursive: true });
const which = process.argv[2] ?? 'all';
(globalThis as { __hingeLog?: boolean }).__hingeLog = !!process.env.VERBOSE;
const W = Number(process.env.SHOT_W ?? 360), H = Number(process.env.SHOT_H ?? 300);

const stub = (): unknown => {
  const t = function () { /* callable */ } as unknown as Record<string | symbol, unknown>;
  return new Proxy(t, {
    get(o, k) { if (k in o) return o[k]; if (k === Symbol.toPrimitive) return () => ''; if (k === 'then') return undefined; const s = stub(); o[k] = s; return s; },
    set(o, k, v) { o[k] = v; return true; },
    apply() { return stub(); },
  });
};
const g = globalThis as unknown as Record<string, unknown>;
g.window = globalThis; g.self = globalThis;
g.innerWidth = 844; g.innerHeight = 390; g.devicePixelRatio = 2;
g.document = { createElement: () => stub() };
g.requestAnimationFrame = () => 0;

async function body(file: string): Promise<THREE.Group> {
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const doc = await io.read(path.join(ROOT, 'public/assets', file));
  for (const t of doc.getRoot().listTextures()) t.dispose();
  for (const e of doc.getRoot().listExtensionsUsed()) if (e.extensionName === 'KHR_texture_basisu' || e.extensionName === 'EXT_meshopt_compression') e.dispose();
  const glb = await io.writeBinary(doc);
  const buf = glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength) as ArrayBuffer;
  return new Promise((res, rej) => new GLTFLoader().parse(buf, '', (gl) => res(gl.scene), rej));
}

const { FighterView } = await import('../src/render/fighter');
const { ROSTER } = await import('../src/fighters');
const { createMatch, defaultConfig, step } = await import('../src/sim/match');
const { Bot } = await import('../src/ai/bot');
const { ST } = await import('../src/sim/types');

const rigs = { vela: JSON.parse(fs.readFileSync(path.join(ROOT, 'public/assets/vela_rig.json'), 'utf8')), roy: JSON.parse(fs.readFileSync(path.join(ROOT, 'public/assets/roy_rig.json'), 'utf8')) };
const scenes = { vela: await body('vela.glb'), roy: await body('roy.glb') };
const bodies: Record<string, { scene: THREE.Object3D; rig: typeof rigs.vela; srcRig?: typeof rigs.vela }> = {
  vela: { scene: scenes.vela, rig: rigs.vela },
  roy: { scene: scenes.roy, rig: rigs.roy, srcRig: rigs.vela },
};
new THREE.WebGLRenderer({ canvas: { width: 1, height: 1, style: {}, addEventListener() {}, removeEventListener() {}, getContext: () => null } as unknown as HTMLCanvasElement, context: mockGL([]) });

const TINT = [new THREE.Color(0.78, 0.62, 0.58), new THREE.Color(0.55, 0.66, 0.8)];
const tintOf = (views: InstanceType<typeof FighterView>[]) => (m: THREE.Mesh) => {
  for (let k = 0; k < views.length; k++) { let hit = false; views[k].root.traverse((o) => { if (o === m) hit = true; }); if (hit) return TINT[k % 2]; }
  return new THREE.Color(0.7, 0.7, 0.7);
};

function minDist(views: InstanceType<typeof FighterView>[]): number {
  // the closest any vertex of one body comes to any of the other's (sampled), in metres: below zero isn't possible,
  // so this is an upper bound on how far apart the surfaces are; ~0 means touching or through
  const pts = views.map((v) => {
    const out: THREE.Vector3[] = [];
    v.root.updateMatrixWorld(true);
    v.root.traverse((o) => { const sm = o as THREE.SkinnedMesh; if (!sm.isSkinnedMesh) return; const n = sm.geometry.getAttribute('position').count; for (let i = 0; i < n; i += 7) { const p = new THREE.Vector3(); sm.getVertexPosition(i, p); p.applyMatrix4(sm.matrixWorld); out.push(p); } });
    return out;
  });
  let best = Infinity;
  for (const a of pts[0]) for (const b of pts[1]) { const d = a.distanceToSquared(b); if (d < best) best = d; }
  return Math.sqrt(best);
}

/** what main.ts does with the sim's events that move bodies: hits and blocks kick the hit body's springs (and a
 *  sweep starts its trip), a landing sinks the legs. Without it the views never see a hit land. */
function feed(m: { events: { t: string }[] }, views: InstanceType<typeof FighterView>[]): void {
  for (const e of m.events as unknown as Record<string, number & boolean & string>[]) {
    if (e.t === 'hit') views[e.d].hit(Math.min(1, e.power), e.level, false, false, e.kd);
    else if (e.t === 'block') views[e.d].hit(Math.min(1, e.power), e.level, true, e.perfect);
    else if (e.t === 'land') views[e.p].anim.landed(e.hard);
  }
}

function save(name: string, shots: Shot[], cols: number): void {
  fs.writeFileSync(path.join(OUT, name), png(sheet(shots, cols)));
  console.log(`  shots/poses/${name}: ${shots.length} frames`);
}

// ---------------------------------------------------------------- the bodies at rest and in a few held poses
if (which === 'rest' || which === 'all') {
  for (const id of ['vela', 'roy'] as const) {
    const sc = new THREE.Scene();
    const b = bodies[id];
    const obj = b.scene.clone(true);
    sc.add(obj);
    const shots: Shot[] = [];
    for (const [yaw, boneTint] of [[0, false], [Math.PI / 2, false], [Math.PI, false], [0.6, true]] as [number, boolean][]) {
      const cam = new THREE.PerspectiveCamera(30, W / H, 0.05, 50);
      cam.position.set(Math.sin(yaw) * 4.6, 1.0, Math.cos(yaw) * 4.6);
      cam.lookAt(0, 0.92, 0);
      const s = newShot(W, H);
      draw(sc, cam, s, { boneTint });
      shots.push(s);
    }
    save(`rest_${id}.png`, shots, 4);
  }
}

// ---------------------------------------------------------------- a lab: held test poses straight onto each rig
if (which === 'lab' || which === 'all') {
  const { Rig, newPose } = await import('../src/render/rig');
  type P = ReturnType<typeof newPose>;
  for (const id of ['vela', 'roy'] as const) {
    const b = bodies[id];
    const obj = cloneSkin(b.scene);
    const rig = new Rig(obj, b.rig);
    const J = rig.J;
    const sc = new THREE.Scene(); sc.add(obj);
    const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    const base = (): P => {
      const p = newPose();
      p.root.copy(J.root);
      for (const s of ['L', 'R'] as const) {
        const sg = s === 'L' ? 1 : -1;
        p[`wrist${s}`].copy(J[`shoulder.${s}`]).add(v(0.06 * sg, -rig.len[`upper${s}`] - rig.len[`fore${s}`] * 0.97, 0.02));
        p[`elbow${s}`].set(0, 0, -1);
        p[`ankle${s}`].copy(J[`ankle.${s}`]);
        p[`knee${s}`].set(0, 0, 1);
        p[`foot${s}`] = [0, 0.4];
      }
      return p;
    };
    const L = rig.len, sh = (s: 'L' | 'R') => J[`shoulder.${s}`];
    const poses: [string, (p: P) => void][] = [
      ['arms down', () => {}],
      ['rest', (p) => { for (const s of ['L', 'R'] as const) { p[`wrist${s}`].copy(J[`wrist.${s}`]); p[`elbow${s}`].set(0, 0, -1); } }],
      ['guard', (p) => { for (const s of ['L', 'R'] as const) { const sg = s === 'L' ? 1 : -1; p[`wrist${s}`].copy(sh(s)).add(v(-0.12 * sg, 0.0, 0.25)); p[`elbow${s}`].set(0.5 * sg, -1, -0.2).normalize(); } }],
      ['elbows 150', (p) => { for (const s of ['L', 'R'] as const) { const sg = s === 'L' ? 1 : -1; p[`wrist${s}`].copy(sh(s)).add(v(0.02 * sg, -0.02, 0.1)); p[`elbow${s}`].set(0.2 * sg, -1, 0).normalize(); } }],
      ['arms forward', (p) => { for (const s of ['L', 'R'] as const) p[`wrist${s}`].copy(sh(s)).add(v(0, 0, (L[`upper${s}`] + L[`fore${s}`]) * 0.98)); }],
      ['arms up', (p) => { for (const s of ['L', 'R'] as const) { const sg = s === 'L' ? 1 : -1; p[`wrist${s}`].copy(sh(s)).add(v(0.1 * sg, (L[`upper${s}`] + L[`fore${s}`]) * 0.95, 0.05)); p[`elbow${s}`].set(sg, 0, 0); } }],
      ['squat', (p) => { p.root.y -= (J.root.y - J['ankle.L'].y) * 0.38; for (const s of ['L', 'R'] as const) { const sg = s === 'L' ? 1 : -1; p[`knee${s}`].set(0.3 * sg, 0, 1).normalize(); p[`ankle${s}`].x += 0.05 * sg; } }],
      ['knee up', (p) => { p.ankleL.copy(J['hip.L']).add(v(0.02, -L.thighL * 0.6, L.thighL * 0.7)); }],
      ['twist + lean', (p) => { p.spine = [0.25, 0.35, 0]; p.chest = [0.1, 0.3, 0.1]; }],
    ];
    const shots: Shot[] = [];
    const only = process.env.POSES ? process.env.POSES.split(',').map(Number) : null;
    const zoom = Number(process.env.ZOOM ?? 1), look = (process.env.LOOK ?? '0,0.85,0').split(',').map(Number);
    const yaws = (process.env.YAWS ?? `${Math.PI + 0.5},${Math.PI / 2 + 0.2}`).split(',').map(Number);
    let count = 0;
    for (const yaw of yaws) for (const [k, [, f]] of poses.entries()) {
      if (only && !only.includes(k)) continue;
      count++;
      const p = base(); f(p); rig.apply(p);
      const cam = new THREE.PerspectiveCamera(30 / zoom, W / H, 0.05, 50);
      cam.position.set(look[0] + Math.sin(yaw) * 3.6, look[1] + 0.15, look[2] + Math.cos(yaw) * 3.6);
      cam.lookAt(look[0], look[1], look[2]);
      const s = newShot(W, H);
      draw(sc, cam, s, { boneTint: !!process.env.BONES, vertexColor: !process.env.CLAY, cull: !!process.env.CULL, filter: () => true });
      shots.push(s);
    }
    save(`lab_${id}.png`, shots, Math.ceil(count / yaws.length));
  }
}

// ---------------------------------------------------------------- ground: bot matches, frames picked through moves
if (which === 'ground' || which === 'all') {
  for (const [chars, seed] of [[[0, 1], 3], [[1, 0], 7]] as [[number, number], number][]) {
    const scene = new THREE.Scene();
    const views = [0, 1].map((slot) => {
      const d = ROSTER[chars[slot]];
      return new FighterView({ ...bodies[d.art.model], art: d.art }, slot, new THREE.Color(...d.hue), null, null, false, true);
    });
    for (const v of views) scene.add(...v.objects());
    if (!process.env.NOCONTACT) { views[0].opp = views[1]; views[1].opp = views[0]; }
    const m = createMatch(defaultConfig(seed, chars));
    const bots = [new Bot(0, 5, seed * 7 + 1), new Bot(1, 5, seed * 13 + 5)];
    const cam = new THREE.PerspectiveCamera(32, W / H, 0.05, 80);
    const shots: Shot[] = [];
    const labels: string[] = [];
    let lastShot = -999;
    const want = 24;
    for (let i = 0; i < 60 * 70 && shots.length < want; i++) {
      for (let k = 0; k < 2; k++) views[k].beforeStep(m.f[k]);
      step(m, bots[0].think(m), bots[1].think(m));
      feed(m, views);
      for (let k = 0; k < 2; k++) views[k].afterStep(m.f[k]);
      for (let k = 0; k < 2; k++) views[k].update(1 / 60, i / 60, m, m.f[k], m.f[1 - k], 1, cam);
      if (!process.env.NOSEP) FighterView.separate(views[0], views[1], m, 1 / 60);
      // frame the pair from the side, as the game's camera does
      const ax = (m.f[0].px + m.f[1].px) / 2, az = (m.f[0].pz + m.f[1].pz) / 2;
      const nx = -m.az, nz = m.ax;
      const sep = Math.hypot(m.f[0].px - m.f[1].px, m.f[0].pz - m.f[1].pz);
      const dist = 2.6 + sep * 1.1;
      cam.position.set(ax + nx * dist, 1.15, az + nz * dist);
      cam.lookAt(ax, 0.95, az);
      // a frame in the middle of a strike's active window, or a hitstun, or now and then anything
      const f0 = m.f[0], f1 = m.f[1];
      const interesting = [f0, f1].some((f) => f.st === ST.ATTACK || f.st === ST.HITSTUN || f.st === ST.BLOCKSTUN) || i % 90 === 0;
      if (i > 120 && interesting && i - lastShot > 14) {
        const s = newShot(W, H);
        draw(scene, cam, s, { tint: tintOf(views) });
        shots.push(s);
        labels.push(`${i}: ${[f0, f1].map((f) => `${ROSTER[f.char].id} st${f.st} mv${f.move}`).join(' | ')} gap ${Math.hypot(f0.px - f1.px, f0.pz - f1.pz).toFixed(2)} along ${Math.abs((f1.px - f0.px) * m.ax + (f1.pz - f0.pz) * m.az).toFixed(2)} side ${Math.abs((f1.px - f0.px) * -m.az + (f1.pz - f0.pz) * m.ax).toFixed(2)} mind ${minDist(views).toFixed(3)} girth ${views.map((v) => v.girth.toFixed(2)).join(',')} sep ${views.map((v) => (v as unknown as { sep: number }).sep.toFixed(3)).join(',')}`);
        lastShot = i;
      }
    }
    const name = `ground_${ROSTER[chars[0]].id}_${ROSTER[chars[1]].id}.png`;
    save(name, shots, 6);
    fs.writeFileSync(path.join(OUT, name.replace('.png', '.txt')), labels.join('\n'));
  }
}

// ---------------------------------------------------------------- every move on its own, frame by frame
// One sheet per move: the attacker (slot 0) throws it at a standing opponent from where it reaches, and the pair is
// drawn from the side every STEP frames from its first frame until both are back in stance. This is how motions are
// isolated and built: change a pose, run `npm run poses moves` (MOVES=id,id CHARS=1,0 to narrow it), look again.
if (which === 'moves') {
  const { moveIndex } = await import('../src/fighters');
  const { NO_INPUT, PH, SK, POWER, encodeStrike } = await import('../src/sim/types');
  const STEP = Number(process.env.STEP ?? 2);
  const pick = process.env.MOVES ? process.env.MOVES.split(',') : null;
  const pairs: [number, number][] = process.env.CHARS ? [process.env.CHARS.split(',').map(Number) as [number, number]] : [[0, 1], [1, 0]];
  const block = !!process.env.BLOCK;
  for (const chars of pairs) {
    const scene = new THREE.Scene();
    const views = [0, 1].map((slot) => {
      const d = ROSTER[chars[slot]];
      return new FighterView({ ...bodies[d.art.model], art: d.art }, slot, new THREE.Color(...d.hue), null, null, false, true);
    });
    for (const v of views) scene.add(...v.objects());
    views[0].opp = views[1]; views[1].opp = views[0];
    const cam = new THREE.PerspectiveCamera(30, W / H, 0.05, 80);
    const def = ROSTER[chars[0]];
    for (const mv of def.moves) {
      if (pick && !pick.includes(mv.id)) continue;
      const m = createMatch({ ...defaultConfig(5, chars), introFrames: 1, roundFrames: 99999 });
      step(m, NO_INPUT, NO_INPUT);
      if (m.phase !== PH.FIGHT) for (let i = 0; i < 400 && m.phase !== PH.FIGHT; i++) step(m, NO_INPUT, NO_INPUT);
      // stand them where the move lands: its reach, a little inside
      const reach = Math.max(mv.from[0], mv.to[0]) + mv.advance + 0.08;
      const gap = mv.kind === 'power' ? 2.6 : mv.kind === 'super' ? 2.2 : mv.kind === 'grab' ? 0.62 : Math.max(0.62, Math.min(1.6, reach));
      m.f[0].px = -gap / 2; m.f[1].px = gap / 2;
      m.f[0].meter = m.f[1].meter = 300;
      // let them settle into their stance at that gap
      const idle = (n: number) => { for (let i = 0; i < n; i++) { for (let k = 0; k < 2; k++) views[k].beforeStep(m.f[k]); step(m, NO_INPUT, { ...NO_INPUT, hold: block, crouch: block && mv.level === 2 }); for (let k = 0; k < 2; k++) views[k].afterStep(m.f[k]); for (let k = 0; k < 2; k++) views[k].update(1 / 60, i / 60, m, m.f[k], m.f[1 - k], 1, cam); } };
      idle(40);
      const f = m.f[0];
      let input = { ...NO_INPUT };
      if (mv.kind === 'power' || mv.kind === 'super') {
        input = { ...NO_INPUT, strike: encodeStrike({ kind: SK.SUPER, band: 1, dir: 1, speed: mv.kind === 'super' ? POWER.STRIKELIGHT : mv.id === 'storm' ? POWER.STORM : POWER.SPARK }) };
      } else {
        if (mv.air) { f.st = ST.JUMP; f.stF = 6; f.py = 0.9; f.vy = 0.02; }
        f.st = ST.ATTACK; f.stF = 0; f.move = moveIndex(def, mv.id); f.moveHit = 0; f.chargeF = 0; f.windF = 0;
        f.crouch = mv.kind === 'crouch' ? 1 : 0; f.guarding = 0; f.moveF = 1; f.dmgMul = 1;
        f.atkX = m.ax * f.facing; f.atkZ = m.az * f.facing; f.vw = 0;
        if (mv.air) f.airAttacked = 1; else { f.vu = 0; f.vy = 0; }
      }
      const shots: Shot[] = [];
      const labels: string[] = [];
      const total = mv.kind === 'power' || mv.kind === 'super' ? 90 : mv.startup + mv.active + mv.recovery + 30;
      let settled = 0;
      for (let i = 0; i < total; i++) {
        for (let k = 0; k < 2; k++) views[k].beforeStep(m.f[k]);
        step(m, i === 0 ? input : NO_INPUT, { ...NO_INPUT, hold: block, crouch: block && mv.level === 2 });
        feed(m, views);
        for (let k = 0; k < 2; k++) views[k].afterStep(m.f[k]);
        for (let k = 0; k < 2; k++) views[k].update(1 / 60, i / 60, m, m.f[k], m.f[1 - k], 1, cam);
        FighterView.separate(views[0], views[1], m, 1 / 60);
        const ev = m.events.map((e) => e.t).join(',');
        const ax = (m.f[0].px + m.f[1].px) / 2, az = (m.f[0].pz + m.f[1].pz) / 2;
        const nx = -m.az, nz = m.ax;
        cam.position.set(ax + nx * 4.2, 1.05, az + nz * 4.2);
        cam.lookAt(ax, 0.9, az);
        if ((i % STEP === 0 || ev) && i + 1 >= Number(process.env.FROM ?? 0) && i + 1 <= Number(process.env.TO ?? 1e9)) {
          const s = newShot(W, H);
          draw(scene, cam, s, { tint: tintOf(views) });
          shots.push(s);
          labels.push(`f${i + 1} st${m.f[0].st} mf${m.f[0].moveF}${ev ? ' ' + ev : ''} hipY ${views[0].rig.P.root.y.toFixed(2)} | def st${m.f[1].st} hipY ${views[1].rig.P.root.y.toFixed(2)}`);
        }
        const back = [m.f[0], m.f[1]].every((x) => x.st === ST.IDLE || x.st === ST.WALK || x.st === ST.CROUCH);
        settled = back && i > mv.startup ? settled + 1 : 0;
        if (settled > 8) break;
      }
      const name = `move_${ROSTER[chars[0]].id}_${mv.id}.png`;
      save(name, shots, 8);
      fs.writeFileSync(path.join(OUT, name.replace('.png', '.txt')), labels.map((l, k) => `${k}: ${l}`).join('\n'));
    }
  }
}

// ---------------------------------------------------------------- one fighter close up, through a match, from two sides
if (which === 'close') {
  const focus = Number(process.env.FOCUS ?? 0), chars = (process.env.CHARS ?? '1,0').split(',').map(Number) as [number, number];
  const at = (process.env.AT ?? '200,260,320,380,440,500,560,620').split(',').map(Number);
  const scene = new THREE.Scene();
  const views = [0, 1].map((slot) => {
    const d = ROSTER[chars[slot]];
    return new FighterView({ ...bodies[d.art.model], art: d.art }, slot, new THREE.Color(...d.hue), null, null, false, true);
  });
  for (const v of views) scene.add(...v.objects());
  const m = createMatch(defaultConfig(7, chars));
  const bots = [new Bot(0, 5, 50), new Bot(1, 5, 96)];
  const cam = new THREE.PerspectiveCamera(30, W / H, 0.05, 80);
  const shots: Shot[] = [];
  const labels: string[] = [];
  const last = Math.max(...at);
  for (let i = 0; i <= last; i++) {
    for (let k = 0; k < 2; k++) views[k].beforeStep(m.f[k]);
    step(m, bots[0].think(m), bots[1].think(m));
    for (let k = 0; k < 2; k++) views[k].afterStep(m.f[k]);
    for (let k = 0; k < 2; k++) views[k].update(1 / 60, i / 60, m, m.f[k], m.f[1 - k], 1, cam);
    if (!at.includes(i)) continue;
    const f = m.f[focus];
    const c = views[focus].chestWorld;
    for (const ang of (process.env.ANGS ?? '1.5708,0.35').split(',').map(Number)) {
      // the side (the game's view) and from in front, a little off axis
      const fx = m.ax * f.facing, fz = m.az * f.facing;
      const yaw = Math.atan2(fx, fz) + ang;
      cam.position.set(c.x + Math.sin(yaw) * 3.2, 1.1, c.z + Math.cos(yaw) * 3.2);
      cam.lookAt(c.x, 0.85, c.z);
      const s = newShot(W, H);
      draw(scene, cam, s, { tint: tintOf(views), boneTint: !!process.env.BONES, vertexColor: !process.env.CLAY, filter: (mm) => { let hit = false; views[focus].root.traverse((o) => { if (o === mm) hit = true; }); return hit; } });
      shots.push(s);
    }
    labels.push(`${i}: st${f.st} mv${f.move} mf${f.moveF ?? ''}`);
  }
  save(`close_${ROSTER[chars[focus]].id}.png`, shots, 4);
  fs.writeFileSync(path.join(OUT, `close_${ROSTER[chars[focus]].id}.txt`), labels.join('\n'));
}

// ---------------------------------------------------------------- the painted-cel look, per pixel (celrender.ts)
// Both fighters in a bot match, drawn in the cel look with their real albedo and masks over a stand-in for each stage:
// cel_<stage>.png is a sheet of moments (top row the look as it was, bottom row as it is now); cel_close.png is each
// fighter's head and shoulders, then upper body, old against new; cel_skin.png the lab's hardest poses skinned by
// linear blend against dual quaternions. Also prints the skinning's volume numbers (see dqsStats).
if (which === 'cel') {
  const { decodeKtx2 } = await import('./ktx2_decode');
  const { drawCel, backdrop } = await import('./celrender');
  const { headSphere } = await import('../src/render/cel');
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const tex = async (file: string, name: string) => {
    const doc = await io.read(path.join(ROOT, 'public/assets', file));
    const t = doc.getRoot().listTextures().find((x) => x.getName() === name);
    return t ? decodeKtx2(t.getImage()!) : null;
  };
  const albedo = await tex('roy.glb', 'roy_albedo'), masks = await tex('vela.glb', 'vela_masks');
  const chars: [number, number] = [1, 0];
  const views = [0, 1].map((slot) => {
    const d = ROSTER[chars[slot]];
    return new FighterView({ ...bodies[d.art.model], art: d.art }, slot, new THREE.Color(...d.hue), null, null, false, true);
  });
  views[0].opp = views[1]; views[1].opp = views[0];
  const celBodies = (skin: 'lbs' | 'dqs') => views.map((v) => {
    const baked = v.art.skin === 'baked';
    const J = bodies[v.art.model].rig.joints;
    const hs = headSphere(J);
    return { mesh: v.skinned, kind: baked ? 'baked' as const : 'glass' as const, hue: [v.hue.r, v.hue.g, v.hue.b] as [number, number, number],
      albedo: baked ? albedo : null, masks: baked ? null : masks, headY: baked ? J.head[1] + 0.025 : 1.55, head: hs.c, headR: hs.r,
      ink: (baked ? [0.2, 0.15, 0.17] : [0.02, 0.012, 0.035]) as [number, number, number], skin };
  });
  const extras: THREE.Mesh[] = [];
  for (const v of views) v.body.traverse((o) => { const mm = o as THREE.Mesh; if (mm.isMesh && !(mm as THREE.SkinnedMesh).isSkinnedMesh && !/lens/i.test(mm.name)) extras.push(mm); });
  const m = createMatch(defaultConfig(7, chars));
  const bots = [new Bot(0, 5, 50), new Bot(1, 5, 96)];
  const PW = Number(process.env.CEL_W ?? 844), PH = Number(process.env.CEL_H ?? 390);
  const cam = new THREE.PerspectiveCamera(32, PW / PH, 0.05, 80);
  const at = (process.env.AT ?? '200,330,470').split(',').map(Number);
  const stages = (process.env.STAGES ?? 'lake,roof,sky').split(',');
  const byStage: Record<string, Shot[]> = Object.fromEntries(stages.map((st) => [st, []]));
  const close: Shot[] = [];
  const order: Shot[][] = [[], []];
  for (let i = 0; i <= Math.max(...at); i++) {
    for (let k = 0; k < 2; k++) views[k].beforeStep(m.f[k]);
    step(m, bots[0].think(m), bots[1].think(m));
    feed(m, views);
    for (let k = 0; k < 2; k++) views[k].afterStep(m.f[k]);
    for (let k = 0; k < 2; k++) views[k].update(1 / 60, i / 60, m, m.f[k], m.f[1 - k], 1, cam);
    FighterView.separate(views[0], views[1], m, 1 / 60);
    if (!at.includes(i)) continue;
    for (const v of views) v.root.updateMatrixWorld(true);
    // the game's framing: from the side, the pair across about half the screen's width (phone: 844 × 390 CSS px)
    const ax = (m.f[0].px + m.f[1].px) / 2, az = (m.f[0].pz + m.f[1].pz) / 2, nx = -m.az, nz = m.ax;
    const sep = Math.hypot(m.f[0].px - m.f[1].px, m.f[0].pz - m.f[1].pz);
    cam.aspect = PW / PH; cam.fov = 32; cam.updateProjectionMatrix();
    cam.position.set(ax + nx * (3.4 + sep * 1.1), 1.2, az + nz * (3.4 + sep * 1.1)); cam.lookAt(ax, 0.95, az);
    for (const st of stages) for (const ver of ['old', 'new'] as const) {
      const s = newShot(PW, PH); backdrop(s, st);
      drawCel(celBodies(ver === 'new' ? 'dqs' : 'lbs'), extras, cam, s, { stage: st, version: ver, skin: ver === 'new' ? 'dqs' : 'lbs', linePx: 1.5, cssH: PH });
      order[ver === 'old' ? 0 : 1].push(s);
      byStage[st].push(s);
    }
    if (i === at[0]) {
      // close: each fighter's head and shoulders, and the upper body, from the game's side and from in front
      for (const k of [0, 1]) for (const [ang, dist, look] of [[1.5708, 1.2, 1.5], [0.5, 1.3, 1.5], [1.5708, 2.2, 1.2]] as [number, number, number][]) for (const ver of ['old', 'new'] as const) {
        const f = m.f[k], c = views[k].rig.P.neck.clone().applyMatrix4(views[k].body.matrixWorld);
        // ang: from the game's side (π/2) round toward their front (0)
        const fx = m.ax * f.facing, fz = m.az * f.facing, sx = -m.az, sz = m.ax;
        const dx = Math.cos(ang) * fx + Math.sin(ang) * sx, dz = Math.cos(ang) * fz + Math.sin(ang) * sz;
        const y = c.y + (look - 1.5) * 1.0 + 0.05;
        const cc = new THREE.PerspectiveCamera(30, 1, 0.05, 50);
        cc.position.set(c.x + dx * dist, y + 0.05, c.z + dz * dist); cc.lookAt(c.x, y, c.z);
        const s = newShot(300, 300); backdrop(s, 'lake');
        drawCel(celBodies(ver === 'new' ? 'dqs' : 'lbs').filter((_, j) => j === k), extras, cc, s, { stage: 'lake', version: ver, skin: ver === 'new' ? 'dqs' : 'lbs', linePx: 1.5, cssH: 390 * 300 / (dist * 140) });
        close.push(s);
      }
    }
  }
  // the PNG writer takes values to the power 1/1.6: hand it linear values that come out as sRGB
  const enc = (s: Shot) => { for (let i = 0; i < s.rgb.length; i++) s.rgb[i] = Math.pow(Math.pow(Math.min(1, Math.max(0, s.rgb[i])), 1 / 2.2), 1.6); return s; };
  for (const st of stages) {
    const sh = byStage[st].map(enc);
    // rows: old, new; columns: the moments
    const old = sh.filter((_, j) => j % 2 === 0), nu = sh.filter((_, j) => j % 2 === 1);
    save(`cel_${st}.png`, [...old, ...nu], old.length);
  }
  close.forEach(enc);
  save('cel_close.png', close, 6);
  void order;
}

// ---------------------------------------------------------------- skinning: linear blend against dual quaternions
// For each held pose, every mesh edge with a blended end (no bone over 90% of it) is measured posed against rest:
// the mean change of length (a collapsing joint shortens the rings round it) and how many edges shrink over 15%.
// cel_skin_<id>.png draws the poses as clay, linear blend on top, dual quaternions under.
if (which === 'skin') {
  const { Rig, newPose } = await import('../src/render/rig');
  const { skinBind } = await import('./celrender');
  for (const id of ['vela', 'roy'] as const) {
    const b = bodies[id];
    const obj = cloneSkin(b.scene);
    const rig = new Rig(obj, b.rig);
    const J = rig.J, L = rig.len;
    let sk: THREE.SkinnedMesh | null = null;
    obj.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) sk = o as THREE.SkinnedMesh; });
    const mesh = sk! as THREE.SkinnedMesh;
    const g = mesh.geometry, idx = g.index!.array, sw = g.getAttribute('skinWeight');
    const blended = new Uint8Array(g.getAttribute('position').count);
    for (let i = 0; i < blended.length; i++) blended[i] = Math.max(sw.getX(i), sw.getY(i), sw.getZ(i), sw.getW(i)) < 0.9 ? 1 : 0;
    const edges: [number, number][] = [];
    const seen = new Set<number>();
    for (let t = 0; t < idx.length; t += 3) for (let k = 0; k < 3; k++) {
      const a = idx[t + k], c = idx[t + (k + 1) % 3], lo = Math.min(a, c), hi = Math.max(a, c), key = lo * 1e6 + hi;
      if (seen.has(key) || !(blended[a] || blended[c])) continue; seen.add(key); edges.push([lo, hi]);
    }
    const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    const base = () => {
      const p = newPose(); p.root.copy(J.root);
      for (const s of ['L', 'R'] as const) { p[`wrist${s}`].copy(J[`wrist.${s}`]); p[`elbow${s}`].set(0, 0, -1); p[`ankle${s}`].copy(J[`ankle.${s}`]); p[`knee${s}`].set(0, 0, 1); p[`foot${s}`] = [0, 0.4]; }
      return p;
    };
    const sh = (s: 'L' | 'R') => J[`shoulder.${s}`];
    const poses: [string, (p: ReturnType<typeof newPose>) => void][] = [
      ['rest', () => {}],
      ['arms up', (p) => { for (const s of ['L', 'R'] as const) { const sg = s === 'L' ? 1 : -1; p[`wrist${s}`].copy(sh(s)).add(v(0.1 * sg, (L[`upper${s}`] + L[`fore${s}`]) * 0.95, 0.05)); p[`elbow${s}`].set(sg, 0, 0); } }],
      ['arms forward', (p) => { for (const s of ['L', 'R'] as const) p[`wrist${s}`].copy(sh(s)).add(v(0, 0, (L[`upper${s}`] + L[`fore${s}`]) * 0.98)); }],
      ['elbows 150', (p) => { for (const s of ['L', 'R'] as const) { const sg = s === 'L' ? 1 : -1; p[`wrist${s}`].copy(sh(s)).add(v(0.02 * sg, -0.02, 0.1)); p[`elbow${s}`].set(0.2 * sg, -1, 0).normalize(); } }],
      ['knee up', (p) => { p.ankleL.copy(J['hip.L']).add(v(0.02, -L.thighL * 0.6, L.thighL * 0.7)); }],
      ['squat', (p) => { p.root.y -= (J.root.y - J['ankle.L'].y) * 0.38; for (const s of ['L', 'R'] as const) { const sg = s === 'L' ? 1 : -1; p[`knee${s}`].set(0.3 * sg, 0, 1).normalize(); p[`ankle${s}`].x += 0.05 * sg; } }],
      ['twist + lean', (p) => { p.spine = [0.25, 0.35, 0]; p.chest = [0.1, 0.3, 0.1]; }],
    ];
    rig.apply(base()); obj.updateMatrixWorld(true);
    const rest = skinBind(mesh, 'lbs');
    const len = (P: Float32Array, a: number, c: number) => Math.hypot(P[a * 3] - P[c * 3], P[a * 3 + 1] - P[c * 3 + 1], P[a * 3 + 2] - P[c * 3 + 2]);
    console.log(`skin ${id}: ${edges.length} blended edges`);
    const sc = new THREE.Scene(); sc.add(obj);
    const shotsL: Shot[] = [], shotsD: Shot[] = [];
    for (const [name, f] of poses) {
      const p = base(); f(p); rig.apply(p); obj.updateMatrixWorld(true);
      const row: string[] = [];
      for (const [mode, k] of [['lbs', 0], ['dqs', 1], ['dqs', Number(process.env.DQS_MIX ?? 0.6)]] as ['lbs' | 'dqs', number][]) {
        const P = skinBind(mesh, mode, k);
        let sum = 0, shrink = 0;
        for (const [a, c] of edges) { const r = len(P, a, c) / Math.max(1e-6, len(rest, a, c)); sum += Math.log(r); if (r < 0.85) shrink++; }
        row.push(`${mode === 'lbs' ? 'lbs' : 'dq' + k} mean ${((Math.exp(sum / edges.length) - 1) * 100).toFixed(2)}% shrunk>15% ${shrink}`);
        // a picture: the posed mesh, as clay (positions overwritten into a copy of the geometry)
        if (process.env.SKIN_SHOTS !== '0' && name !== 'rest') {
          const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.BufferAttribute(P, 3)); gg.setIndex(g.index); gg.computeVertexNormals();
          const mm = new THREE.Mesh(gg); mm.matrix.copy(mesh.matrixWorld); mm.matrixAutoUpdate = false;
          const s2 = new THREE.Scene(); s2.add(mm);
          const cam = new THREE.PerspectiveCamera(30, W / H, 0.05, 50); const yaw = Math.PI + 0.6;
          cam.position.set(Math.sin(yaw) * 3.6, 1.1, Math.cos(yaw) * 3.6); cam.lookAt(0, 0.95, 0);
          const s = newShot(W, H); draw(s2, cam, s, { filter: () => true, floor: false });
          if (k !== 1) (mode === 'lbs' ? shotsL : shotsD).push(s);
        }
      }
      console.log(`  ${name.padEnd(13)} ${row.join(' | ')}`);
    }
    if (shotsL.length) save(`cel_skin_${id}.png`, [...shotsL, ...shotsD], shotsL.length);
  }
}

// ---------------------------------------------------------------- numbers: knee bends and hip heights through a match
if (which === 'stats') {
  const chars: [number, number] = [1, 0];
  const views = [0, 1].map((slot) => { const d = ROSTER[chars[slot]]; return new FighterView({ ...bodies[d.art.model], art: d.art }, slot, new THREE.Color(...d.hue), null, null, false, true); });
  const m = createMatch(defaultConfig(7, chars));
  const bots = [new Bot(0, 5, 50), new Bot(1, 5, 96)];
  const cam = new THREE.PerspectiveCamera();
  const ang = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => THREE.MathUtils.radToDeg(new THREE.Vector3().subVectors(a, b).angleTo(new THREE.Vector3().subVectors(c, b)));
  const acc: Record<string, number[]> = {};
  const add = (k: string, v: number) => { (acc[k] ??= []).push(v); };
  for (let i = 0; i < 60 * 40; i++) {
    for (let k = 0; k < 2; k++) views[k].beforeStep(m.f[k]);
    step(m, bots[0].think(m), bots[1].think(m));
    for (let k = 0; k < 2; k++) views[k].afterStep(m.f[k]);
    for (let k = 0; k < 2; k++) views[k].update(1 / 60, i / 60, m, m.f[k], m.f[1 - k], 1, cam);
    if (i < 150) continue;
    for (let k = 0; k < 2; k++) {
      const P = views[k].rig.P, f = m.f[k], id = ROSTER[chars[k]].id, st = f.st;
      const tag = `${id} st${st}`;
      add(tag + ' kneeL', ang(P['hip.L'], P['knee.L'], P['ankle.L']));
      add(tag + ' kneeR', ang(P['hip.R'], P['knee.R'], P['ankle.R']));
      add(tag + ' hipY', P.root.y);
      add(tag + ' feetW', Math.abs(P['ankle.L'].x - P['ankle.R'].x));
      add(tag + ' feetU', Math.abs(P['ankle.L'].z - P['ankle.R'].z));
      // how far the knee points out of the hip-ankle line's plane (bow): the knee's sideways offset from the line
      for (const s of ['L', 'R']) {
        const h = P['hip.' + s], kn = P['knee.' + s], an = P['ankle.' + s];
        const line = new THREE.Vector3().subVectors(an, h).normalize();
        const off = new THREE.Vector3().subVectors(kn, h); off.addScaledVector(line, -off.dot(line));
        add(tag + ' kneeOutX' + s, off.x * (s === 'L' ? 1 : -1));
      }
    }
    m.f[0].hp = Math.max(m.f[0].hp, 500); m.f[1].hp = Math.max(m.f[1].hp, 500);
  }
  const keys = Object.keys(acc).sort();
  for (const k of keys) { const a = acc[k].sort((x, y) => x - y); if (a.length < 30) continue; console.log(k.padEnd(28), 'n', String(a.length).padStart(5), ' p10', a[Math.floor(a.length * 0.1)].toFixed(3), ' med', a[Math.floor(a.length / 2)].toFixed(3), ' p90', a[Math.floor(a.length * 0.9)].toFixed(3)); }
}

// ---------------------------------------------------------------- pops: where the drawn motion jerks
// Every joint's drawn path, frame by frame through whole bot matches; a jerk is a frame where a joint's acceleration
// (its second difference) jumps far past what a body moving that fast could do. Reports which joints, in which
// state change, and how often: the list of what to smooth. Hitstop shakes and teleports (Flashstep) are left out.
if (which === 'pops') {
  const joints = ['root', 'chest', 'head', 'wrist.L', 'wrist.R', 'elbow.L', 'elbow.R', 'ankle.L', 'ankle.R', 'knee.L', 'knee.R', 'shoulder.L', 'shoulder.R'];
  const tally = new Map<string, { n: number; worst: number }>();
  const byPhase = new Map<string, number>();
  const slide = new Map<string, { n: number; sum: number; over: number }>();
  let frames = 0, total = 0;
  const limit = Number(process.env.POP ?? 0.035); // metres per frame per frame (126 m/s² at 60 fps)
  for (const [chars, seed] of [[[0, 1], 3], [[1, 0], 7], [[0, 0], 11], [[1, 1], 13]] as [[number, number], number][]) {
    const views = [0, 1].map((slot) => { const d = ROSTER[chars[slot]]; return new FighterView({ ...bodies[d.art.model], art: d.art }, slot, new THREE.Color(...d.hue), null, null, false, true); });
    if (!process.env.NOCONTACT) { views[0].opp = views[1]; views[1].opp = views[0]; }
    const m = createMatch(defaultConfig(seed, chars));
    const bots = [new Bot(0, 5, seed * 7 + 1), new Bot(1, 5, seed * 13 + 5)];
    const cam = new THREE.PerspectiveCamera();
    const hist: THREE.Vector3[][][] = [[], []];
    const states: string[][] = [[], []];
    const phases: string[][] = [[], []];
    const mirrors: number[][] = [[], []];
    const fpos: THREE.Vector3[][][] = [[], []];
    const planted: boolean[][][] = [[], []];
    for (let i = 0; i < 60 * 45; i++) {
      for (let k = 0; k < 2; k++) views[k].beforeStep(m.f[k]);
      step(m, bots[0].think(m), bots[1].think(m));
      for (let k = 0; k < 2; k++) views[k].afterStep(m.f[k]);
      for (let k = 0; k < 2; k++) views[k].update(1 / 60, i / 60, m, m.f[k], m.f[1 - k], 1, cam);
      FighterView.separate(views[0], views[1], m, 1 / 60);
      for (let k = 0; k < 2; k++) {
        const v = views[k];
        v.root.updateMatrixWorld(true);
        hist[k].push(joints.map((j) => v.rig.P[j].clone().applyMatrix4(v.body.matrixWorld)));
        const f = m.f[k];
        mirrors[k].push(f.facing);
        states[k].push(`${f.st}${m.hitstop > 0 ? 'h' : ''}${f.st === 9 ? ':' + f.move + '@' + f.moveF : ''}`);
        // which part of a strike: its wind-up (anticipation), the drive (the last of the startup through the active
        // frames and the snap at contact: the jerks a strike is meant to have), or the recovery
        let ph = 'x';
        if (f.st === ST.ATTACK && f.move >= 0) {
          const mv = ROSTER[f.char].moves[f.move];
          ph = f.moveF < mv.startup * 0.55 ? 'wind' : f.moveF <= mv.startup + mv.active + 3 ? 'drive' : 'recover';
        }
        phases[k].push(ph);
        // a planted foot: on the floor, not stepping, the fighter standing (not flying, lying, thrown or kicking with it)
        const sk = v.anim.out.strike;
        const grounded = f.py < 0.01 && ![ST.JUMP, ST.AIR, ST.KNOCKDOWN, ST.KO, ST.GETUP, ST.THROW, ST.GRABBED, ST.CRUMPLE, ST.FLASH].includes(f.st as never);
        if (process.env.DBG && f.st === Number(process.env.DBG) && k === Number(process.env.DBGK ?? 0) && i > 300 && i < 900) {
          const fw = v.anim.feet[0].pos, dw = v.rig.P['ankle.L'].clone().applyMatrix4(v.body.matrixWorld);
          console.log(i, ROSTER[chars[k]].id, 'foot', fw.x.toFixed(3), fw.z.toFixed(3), 't', v.anim.feet[0].t.toFixed(2), 'drawn', dw.x.toFixed(3), dw.y.toFixed(3), dw.z.toFixed(3), 'root', v.root.position.x.toFixed(3), v.root.position.z.toFixed(3), 'sep', (v as unknown as { sep: number }).sep.toFixed(3));
        }
        fpos[k].push(v.anim.feet.map((ft) => ft.pos.clone()));
        planted[k].push([0, 1].map((i) => grounded && v.anim.feet[i].plant === 1 && v.anim.feet[i].t >= 1 && sk.limb !== (i ? 'footR' : 'footL') && !sk.clip));
      }
      m.f[0].hp = Math.max(m.f[0].hp, 300); m.f[1].hp = Math.max(m.f[1].hp, 300);
    }
    for (let k = 0; k < 2; k++) for (let t = 2; t < hist[k].length; t++) {
      // a cross-up mirrors the whole model in a frame (the sides swap): not a joint's motion
      if (mirrors[k][t] !== mirrors[k][t - 1] || mirrors[k][t - 1] !== mirrors[k][t - 2]) continue;
      // foot slide: a planted foot's drawn ankle, horizontal drift this frame (frozen frames shake on purpose)
      if (!states[k][t].includes('h') && !states[k][t - 1].includes('h')) for (let i = 0; i < 2; i++) {
        if (!planted[k][t][i] || !planted[k][t - 1][i]) continue;
        const a = hist[k][t][joints.indexOf(i ? 'ankle.R' : 'ankle.L')], b = hist[k][t - 1][joints.indexOf(i ? 'ankle.R' : 'ankle.L')];
        if (a.y > 0.16 || b.y > 0.16) continue;
        const d = Math.hypot(a.x - b.x, a.z - b.z);
        if (d > 0.6) continue;
        const sk = `${process.env.SLIDECHAR ? ROSTER[chars[k]].id + " " : ""}${states[k][t].replace(/[:h].*/, "")}`;
        const e = slide.get(sk) ?? { n: 0, sum: 0, over: 0 };
        e.n++; e.sum += d; if (d > 0.003) e.over++;
        if (process.env.BIGSLIDE && d > 0.1) for (let q = t - 8; q <= t; q++) { const aa = hist[k][q][joints.indexOf(i ? 'ankle.R' : 'ankle.L')]; console.log(`    q${q} ${states[k][q]} pl ${planted[k][q][i]} ft ${fpos[k][q][i].x.toFixed(3)},${fpos[k][q][i].z.toFixed(3)} drawn ${aa.x.toFixed(3)},${aa.y.toFixed(3)},${aa.z.toFixed(3)} mir ${mirrors[k][q]}`); }
        if (process.env.BIGSLIDE && d > 0.01) console.log(`  slide ${(d * 1000).toFixed(0)}mm ${ROSTER[chars[k]].id} ${i ? 'R' : 'L'} ${states[k][t - 3]} ${states[k][t - 2]} ${states[k][t - 1]} ${states[k][t]} t${t} ft ${fpos[k][t][i].x.toFixed(3)},${fpos[k][t][i].z.toFixed(3)} was ${fpos[k][t - 1][i].x.toFixed(3)},${fpos[k][t - 1][i].z.toFixed(3)} drawn ${a.x.toFixed(3)},${a.z.toFixed(3)} was ${b.x.toFixed(3)},${b.z.toFixed(3)}`);
        slide.set(sk, e);
      }
      if (states[k][t].includes('h') || states[k][t - 1].includes('h') || states[k][t].startsWith('21')) continue;
      frames++;
      const changed = states[k][t].replace(/[:h].*/, '') !== states[k][t - 1].replace(/[:h].*/, '') || states[k][t - 1].replace(/[:h].*/, '') !== states[k][t - 2].replace(/[:h].*/, '');
      const ph = changed ? 'trans' : phases[k][t];
      joints.forEach((j, ji) => {
        const a = hist[k][t][ji], b = hist[k][t - 1][ji], c = hist[k][t - 2][ji];
        if (a.distanceTo(b) > 0.6) return; // a teleport
        const acc = new THREE.Vector3().copy(a).sub(b).sub(b).add(c).length();
        total++;
        if (acc < limit) return;
        if (process.env.WHY && j === (process.env.WHYJ ?? 'elbow.R') && states[k][t].includes(process.env.WHY) && ROSTER[chars[k]].id === (process.env.WHYC ?? 'vela')) {
          const d = (jj: string, tt: number) => hist[k][tt][joints.indexOf(jj)];
          const mv = (jj: string) => `${jj} ${d(jj, t).clone().sub(d(jj, t - 1)).length().toFixed(3)}/${d(jj, t - 1).clone().sub(d(jj, t - 2)).length().toFixed(3)}`;
          const sd = j.endsWith('L') ? 'L' : 'R';
          console.log(`  why ${ROSTER[chars[k]].id} t${t} ${states[k][t - 2]} ${states[k][t - 1]} ${states[k][t]}: acc ${acc.toFixed(3)} ${mv('elbow.' + sd)} ${mv('wrist.' + sd)} ${mv('shoulder.' + sd)} ${mv('chest')} ${mv('root')} armlen ${d('wrist.' + sd, t).distanceTo(d('shoulder.' + sd, t)).toFixed(3)}`);
        }
        const detail = process.env.DETAIL && j === process.env.DETAIL;
        const key = detail ? `${ROSTER[chars[k]].id} ${j} ${states[k][t]}` : `${ROSTER[chars[k]].id} ${j.padEnd(8)} ${states[k][t - 1].replace(/:.*/, '')}→${states[k][t].replace(/:.*/, '')}`;
        if (process.env.DETAIL && !detail) return;
        byPhase.set(ph, (byPhase.get(ph) ?? 0) + 1);
        if (process.env.PHASE && ph !== process.env.PHASE) return;
        const e = tally.get(key) ?? { n: 0, worst: 0 };
        e.n++; e.worst = Math.max(e.worst, acc);
        tally.set(key, e);
      });
    }
  }
  const rows = [...tally.entries()].sort((a, b) => b[1].n - a[1].n);
  let pops = 0; for (const [, e] of rows) pops += e.n;
  console.log(`pops: ${pops} jerks over ${limit} m/frame² in ${frames} body-frames (${(pops / frames * 100).toFixed(2)}% of frames have one)`);
  // the drive of a strike (its last wind-up frames, the active frames, the contact) is meant to snap; everything
  // else (wind-ups, recoveries, changes of state, standing, walking) should be smooth
  const drive = byPhase.get('drive') ?? 0;
  console.log(`  by phase: ${[...byPhase.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ')}`);
  console.log(`  unwanted (all but a strike's drive): ${pops - drive} (${((pops - drive) / frames * 100).toFixed(2)}% of frames); intended snaps: ${drive}`);
  let sn = 0, ss = 0, so = 0;
  for (const [, e] of slide) { sn += e.n; ss += e.sum; so += e.over; }
  console.log(`foot slide: planted feet drift ${(ss / Math.max(1, sn) * 1000).toFixed(2)} mm/frame on average over ${sn} planted foot-frames; ${(so / Math.max(1, sn) * 100).toFixed(2)}% of them move over 3 mm`);
  for (const [k, e] of [...slide.entries()].sort((a, b) => b[1].sum - a[1].sum).slice(0, 8)) console.log(`  st${k.padEnd(3)} ${String(e.n).padStart(6)} frames  mean ${(e.sum / e.n * 1000).toFixed(2)} mm  >3mm ${(e.over / e.n * 100).toFixed(1)}%`);
  for (const [k, e] of rows.slice(0, Number(process.env.TOP ?? 30))) console.log(`  ${String(e.n).padStart(4)}  worst ${e.worst.toFixed(3)}  ${k}`);
}

// ---------------------------------------------------------------- the sky
if (which === 'sky' || which === 'all') {
  const { FX } = await import('../src/render/fx');
  const { TIERS } = await import('../src/render/device');
  const { SkyMode } = await import('../src/sky/mode');
  const { SkyBot } = await import('../src/sky/bot');
  const scene = new THREE.Scene();
  const views = [0, 1].map((slot) => ROSTER.map((d) => new FighterView({ ...bodies[d.art.model], art: d.art }, slot, new THREE.Color(...d.hue), null, null, false, true)));
  for (const row of views) for (const v of row) scene.add(...v.objects());
  const fx = new FX(600, true);
  scene.add(fx.group);
  const renderer = new THREE.WebGLRenderer({ canvas: { width: 844, height: 390, style: {}, addEventListener() {}, removeEventListener() {}, getContext: () => null } as unknown as HTMLCanvasElement, context: mockGL([]) });
  renderer.debug.checkShaderErrors = false;
  let camRef: THREE.Camera | null = null;
  const post = { fx: { aberration: 0, flash: new THREE.Color(), zoomBlur: 0, center: new THREE.Vector2(), sat: 1, exposure: 1 }, render: (_s: THREE.Scene, c: THREE.Camera) => { camRef = c; } };
  const touch = { onEvents: () => {}, body: { down_: false, trail: [], ox: 0, oy: 0 }, enabled: false, hints: 0, skyHints: false, stickR: 52, haptic() {} };
  const sky = new SkyMode({
    renderer, scene, post: post as never, audio: stub() as never, fx, hud: stub() as never, touch: touch as never, tier: { tier: 'medium' as const, pixelRatio: 1, ...TIERS.medium },
    views: () => views, hideGround: () => { for (const row of views) for (const v of row) for (const o of v.objects()) o.visible = false; }, restoreGround: () => {},
    hues: (c) => [new THREE.Color(...ROSTER[c[0]].hue), new THREE.Color(...ROSTER[c[1]].altHue)],
    results: () => {}, haptic: () => {},
  });
  sky.resize(W, H);
  const chars: [number, number] = [0, 1];
  sky.start(chars, 5);
  const bot = new SkyBot(0, 5, 11);
  (sky.controls as unknown as { take: () => unknown }).take = () => bot.think(sky.m);
  const shots: Shot[] = [];
  const labels: string[] = [];
  const active = [views[0][chars[0]], views[1][chars[1]]];
  for (let i = 0; i < 60 * 50 && shots.length < 24; i++) {
    sky.draw(1 / 60, true);
    if (i > 60 && i % 50 === 0 && camRef) {
      const c = (camRef as THREE.PerspectiveCamera).clone();
      c.aspect = W / H; c.updateProjectionMatrix();
      const s = newShot(W, H);
      draw(scene, c, s, { tint: tintOf(active), floor: false, filter: (mm) => (mm as THREE.SkinnedMesh).isSkinnedMesh });
      shots.push(s);
      labels.push(`${i}: ${sky.m.f.map((f: { st: number; act?: number }) => `st${f.st}`).join(' | ')}`);
    }
  }
  sky.stop();
  save('sky.png', shots, 6);
  fs.writeFileSync(path.join(OUT, 'sky.txt'), labels.join('\n'));
}
