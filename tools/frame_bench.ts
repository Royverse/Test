// npm run bench: what a ground fight's frame costs the CPU, with no GPU and no browser. The real fighter models (their
// textures stripped), views, powers, effects, both stages, the camera and the post chain, drawn through the mocked
// WebGL context (mockgl.ts), the frame's work done in the order main.ts's draw() does it. Bots fight; hits throw the
// game's impact effects. It reports, per drawn frame:
//   - milliseconds in each part (views, powers, fx, stage, camera, the renderer's own walk of the scene),
//   - bytes allocated on the JS heap (run with --expose-gc; young-generation collections are counted and reported, a
//     frame with none of them is a frame the collector never has to pause for),
//   - draw calls and triangles as three.js counts them.
// Node's numbers are not a phone's: they rank the parts against each other and catch regressions. The GPU's share
// (fill rate, the bloom chain, the reflection) needs a device: ?perf on the phone.
//   node --expose-gc --max-semi-space-size=64 --import tsx tools/frame_bench.ts [tier] [frames]
import fs from 'node:fs';
import path from 'node:path';
import { PerformanceObserver } from 'node:perf_hooks';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mockGL } from './mockgl';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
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
// the effects and the animator draw on Math.random: seeded, so two runs (before and after a change) see one fight
{ let s = 12345; Math.random = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

async function glb(file: string): Promise<THREE.Group> {
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const doc = await io.read(path.join(ROOT, 'public/assets', file));
  for (const t of doc.getRoot().listTextures()) t.dispose();
  for (const e of doc.getRoot().listExtensionsUsed()) if (e.extensionName === 'KHR_texture_basisu' || e.extensionName === 'EXT_meshopt_compression') e.dispose();
  const bin = await io.writeBinary(doc);
  const buf = bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) as ArrayBuffer;
  return new Promise((res, rej) => new GLTFLoader().parse(buf, '', (gl) => res(gl.scene), rej));
}

const { FighterView } = await import('../src/render/fighter');
const { PowerView } = await import('../src/render/powers');
const { FX } = await import('../src/render/fx');
const { TIERS } = await import('../src/render/device');
const { Post } = await import('../src/render/post');
const { Stage } = await import('../src/render/stage');
const { LakeStage } = await import('../src/render/lake');
const { FightCam } = await import('../src/render/camera');
const { ROSTER } = await import('../src/fighters');
const { createMatch, defaultConfig, step } = await import('../src/sim/match');
const { Bot } = await import('../src/ai/bot');
const { PH, ST } = await import('../src/sim/types');

const tierName = (process.argv[2] ?? 'medium') as 'lite' | 'medium' | 'high';
const N = Number(process.argv[3] ?? 1200);
const rigs = { vela: JSON.parse(fs.readFileSync(path.join(ROOT, 'public/assets/vela_rig.json'), 'utf8')), roy: JSON.parse(fs.readFileSync(path.join(ROOT, 'public/assets/roy_rig.json'), 'utf8')) };
const scenes = { vela: await glb('vela.glb'), roy: await glb('roy.glb') };
const arena = await glb('arena.glb');
const bodies: Record<string, { scene: THREE.Object3D; rig: typeof rigs.vela; srcRig?: typeof rigs.vela }> = {
  vela: { scene: scenes.vela, rig: rigs.vela },
  roy: { scene: scenes.roy, rig: rigs.roy, srcRig: rigs.vela },
};
const canvas = { width: 844, height: 390, style: {}, addEventListener() {}, removeEventListener() {}, getContext: () => null } as unknown as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, context: mockGL([]) });
renderer.debug.checkShaderErrors = false;
renderer.info.autoReset = false;
const tier = { tier: tierName, pixelRatio: 1, ...TIERS[tierName] };
const scene = new THREE.Scene();
const cam = new FightCam(844 / 390);
const post = new Post(renderer, tier);
const dummy = new THREE.Texture();
const roof = new Stage(tier, dummy, dummy, dummy, arena);
const lake = new LakeStage(tier);
scene.add(roof.group, lake.group);
const fx = new FX(tier.particles, tier.shards);
scene.add(fx.group);
const chars: [number, number] = [0, ROSTER.length > 1 ? 1 : 0];
const views = [0, 1].map((slot) => {
  const d = ROSTER[chars[slot]];
  return new FighterView({ ...bodies[d.art.model], art: d.art }, slot, new THREE.Color(...d.hue), null, null, tier.ribbon && d.art.ribbon, tierName !== 'lite');
});
const powers = views.map((v) => new PowerView(v, bodies[v.art.model].scene, tierName === 'lite' ? 2 : 3));
for (const v of views) scene.add(...v.objects());
for (const p of powers) scene.add(...p.objects());
post.setSize(844 * 2, 390 * 2);
roof.setSize(844 * 2, 390 * 2); lake.setSize(844 * 2, 390 * 2);

const which = (process.env.STAGE ?? 'roof') as 'roof' | 'lake';
const stage = which === 'lake' ? lake : roof;
roof.group.visible = which === 'roof'; lake.group.visible = which === 'lake';

// the bench's clock: parts timed, allocation sampled
const T = { sim: 0, views: 0, powers: 0, fx: 0, cam: 0, stage: 0, render: 0 };
type K = keyof typeof T;
const A = { sim: 0, views: 0, powers: 0, fx: 0, cam: 0, stage: 0, render: 0 };
const heapNow = () => process.memoryUsage().heapUsed;
let measuring = false, overhead = 0;
const clock = (k: K, f: () => void) => {
  const h0 = measuring ? heapNow() : 0;
  const t0 = performance.now(); f(); T[k] += performance.now() - t0;
  if (measuring) A[k] += heapNow() - h0 - overhead;
};

let match = createMatch(defaultConfig(1));
match.cfg.chars = chars;
const bots = [new Bot(0, 4, 11), new Bot(1, 4, 12)];
const tmpV = new THREE.Vector3(), tmpD = new THREE.Vector3(), rimFrom = new THREE.Vector3();
const COL = new THREE.Color(1, 0.6, 0.3);
const fp = [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }];
const hideList: THREE.Object3D[] = [views[0].glyph, views[0].outline, views[1].glyph, views[1].outline];
let reflCalls = 0;
let time = 0, acc = 0, hits = 0, maxCalls = 0, maxTris = 0;
const SIM_DT = 1 / 60;

function simStep(): void {
  for (const v of views) v.beforeStep(match.f[v.id]);
  step(match, bots[0].think(match), bots[1].think(match));
  for (const v of views) v.afterStep(match.f[v.id]);
  for (const ev of match.events) {
    if (ev.t === 'hit') {
      hits++;
      const a = match.f[ev.a], d = match.f[ev.d];
      fx.hit(tmpV.set(ev.x, ev.y, ev.z), tmpD.set(d.px - a.px, 0.15, d.pz - a.pz).normalize(), COL, Math.min(1, ev.power), !!ev.counter);
      stage.flash(ev.x, ev.y, ev.z, COL, 4, 3, 6);
      views[ev.d].hit(Math.min(1, ev.power), ev.level, false);
    } else if (ev.t === 'block') {
      fx.block(tmpV.set(ev.x ?? 0, ev.y ?? 1.2, ev.z ?? 0), tmpD.set(1, 0, 0), 0.5);
    }
  }
  if (match.phase === PH.MATCH_END && match.phaseF > 120) { match = createMatch(defaultConfig(1)); match.cfg.chars = chars; }
}

function frame(dt: number): void {
  acc += dt * 0.82;
  clock('sim', () => { while (acc >= SIM_DT) { simStep(); acc -= SIM_DT; } });
  const alpha = acc / SIM_DT, vdt = dt * 0.82, m = match;
  time += dt;
  renderer.info.reset();
  clock('views', () => {
    for (const v of views) v.update(vdt, time, m, m.f[v.id], m.f[1 - v.id], alpha, cam.cam);
    FighterView.separate(views[0], views[1], m, vdt);
  });
  clock('powers', () => { for (const p of powers) p.update(vdt, time, m, m.f[p.id], alpha, cam.cam, fx, stage); });
  clock('cam', () => {
    cam.mode = m.phase === PH.KO ? 'ko' : 'fight';
    for (let i = 0; i < 2; i++) { fp[i].x = views[i].root.position.x; fp[i].y = m.f[i].py; fp[i].z = views[i].root.position.z; }
    const ko = m.f[0].st === ST.KO ? 0 : m.f[1].st === ST.KO ? 1 : -1;
    cam.update(vdt, m, fp, ko >= 0 ? views[ko].chestWorld : null);
  });
  clock('stage', () => {
    for (let i = 0; i < 2; i++) stage.setBlob(i, views[i].root.position.x, views[i].root.position.z, 0.5, 0.6);
    rimFrom.set(0, 4.2, -5);
    stage.update(dt, time, cam.cam, rimFrom);
  });
  clock('fx', () => fx.update(vdt, cam.cam));
  clock('render', () => {
    stage.renderReflection(renderer, scene, cam.cam, hideList);
    reflCalls = Math.max(reflCalls, renderer.info.render.calls);
    post.render(scene, cam.cam, time);
  });
  maxCalls = Math.max(maxCalls, renderer.info.render.calls); maxTris = Math.max(maxTris, renderer.info.render.triangles);
}

// WARM=1: what main.ts's load() now does before the title: compile, then one frame with everything shown (both
// stages), so nothing new is built mid-fight. Without it, the programs, buffers and vertex arrays the fight needs
// are made the first time each thing appears: the first hit, the first power, the first KO.
const { warmDraw, uploadTextures } = await import('../src/render/warm');
const progs = () => (renderer.info.programs?.length ?? 0);
if (process.env.WARM === 'old') {
  // what load() did before: compile for the stage on show, with the powers shown; no draw
  for (const p of powers) p.warm(true);
  renderer.compile(scene, cam.cam);
  for (const p of powers) p.warm(false);
} else if (process.env.WARM === 'rt') {
  // the same compile, against the target the scene is really drawn into (linear, half float): the programs match
  for (const p of powers) p.warm(true);
  renderer.setRenderTarget(post.scene);
  renderer.compile(scene, cam.cam);
  renderer.setRenderTarget(null);
  for (const p of powers) p.warm(false);
} else if (process.env.WARM) {
  for (const id of ['lake', 'roof'] as const) {
    roof.group.visible = id === 'roof'; lake.group.visible = id === 'lake';
    renderer.setRenderTarget(post.scene);
    renderer.compile(scene, cam.cam);
    renderer.setRenderTarget(null);
    uploadTextures(renderer, scene);
    for (const p of powers) p.warm(true);
    warmDraw(scene, [id === 'roof' ? lake.group : roof.group], () => { (id === 'roof' ? roof : lake).renderReflection(renderer, scene, cam.cam, hideList); post.render(scene, cam.cam, 0); });
    for (const p of powers) p.warm(false);
  }
  roof.group.visible = which === 'roof'; lake.group.visible = which === 'lake';
}
const prog0 = progs(), geoW0 = renderer.info.memory.geometries;
let worstMs = 0, worstAt = -1;
// the first frames of the fight: anything built now is a hitch on a phone
for (let i = 0; i < 240; i++) { const t = performance.now(); frame(1 / 60); const d = performance.now() - t; if (d > worstMs) { worstMs = d; worstAt = i; } }
for (const k of Object.keys(T) as K[]) T[k] = 0;
maxCalls = 0; maxTris = 0;

// what the heap probe itself costs, so it can be taken off each part's count
{ const n = 2000; const h0 = heapNow(); for (let i = 0; i < n; i++) { const a = heapNow(); void a; } overhead = (heapNow() - h0) / n; }
// Frames run in chunks of 60, each after a full collection; a chunk the young-generation collector ran in (the heap
// went down between two probes) can't be counted, so only clean chunks count toward the bytes.
let scavenges = 0, majors = 0;
const obs = new PerformanceObserver((l) => { for (const e of l.getEntries()) { const kind = (e as unknown as { detail?: { kind?: number } }).detail?.kind; if (kind === 1) scavenges++; else majors++; } });
obs.observe({ entryTypes: ['gc'] });
const gc = (globalThis as { gc?: () => void }).gc;
let seed = 7;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
gc?.();
const retained0 = heapNow();
const geo0 = renderer.info.memory.geometries, tex0 = renderer.info.memory.textures;
// PROF=1: the sampling heap profiler over the measured frames, garbage included: where the bytes come from
const { Session } = await import('node:inspector/promises');
const prof = process.env.PROF ? new Session() : null;
if (prof) { prof.connect(); await prof.post('HeapProfiler.startSampling', { samplingInterval: 1024, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true }); }
let wall = 0, cleanFrames = 0, cleanBytes = 0, dirtyChunks = 0;
const AC = { ...A };
for (let done = 0; done < N; done += 60) {
  gc?.();
  for (const k of Object.keys(A) as K[]) A[k] = 0;
  measuring = true;
  let lastH = heapNow(), clean = true;
  const h0 = lastH;
  const t0 = performance.now();
  for (let i = 0; i < 60; i++) {
    // a 60 Hz display; the dt jitters by ±0.4 ms the way rAF's timestamps do
    frame(1 / 60 + (rnd() - 0.5) * 0.0008);
    const h = heapNow(); if (h < lastH) clean = false; lastH = h;
  }
  wall += performance.now() - t0;
  measuring = false;
  if (clean) { cleanFrames += 60; cleanBytes += lastH - h0 - overhead * 60; for (const k of Object.keys(A) as K[]) AC[k] += A[k]; }
  else dirtyChunks++;
}
if (prof) {
  const r = await prof.post('HeapProfiler.stopSampling') as unknown as { profile: { head: PNode } };
  interface PNode { callFrame: { functionName: string; url: string; lineNumber: number }; selfSize: number; children: PNode[] }
  const self = new Map<string, number>();
  const walk = (n: PNode) => { const f = n.callFrame; const k = `${f.functionName || '(anon)'} ${f.url.split('/').slice(-2).join('/')}:${f.lineNumber + 1}`; if (n.selfSize) self.set(k, (self.get(k) ?? 0) + n.selfSize); n.children.forEach(walk); };
  walk(r.profile.head);
  for (const [k, v] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 40)) console.log(`${(v / N).toFixed(0).padStart(7)} B/frame  ${k}`);
}
gc?.();
const retainedGrowth = heapNow() - retained0;
await new Promise((r) => setTimeout(r, 50));
obs.disconnect();
for (const k of Object.keys(A) as K[]) A[k] = AC[k];
const perFrame = cleanFrames ? cleanBytes / cleanFrames : NaN;
const ms = (k: K) => (T[k] / N).toFixed(3);
// a fingerprint of where every bone ended up: an allocation fix must leave it exactly as it was
let poseHash = 0;
for (const v of views) v.root.traverse((o) => { if ((o as THREE.Bone).isBone) { const q = o.quaternion; poseHash += q.x * 1.3 + q.y * 2.7 + q.z * 3.1 + q.w * 0.7 + o.position.x + o.position.y * 2 + o.position.z * 3; } });
const firstFight = { programsBuilt: progs() - prog0, geometriesFirstDrawn: renderer.info.memory.geometries - geoW0, worstFrameMs: +worstMs.toFixed(2), worstAt };
const out = {
  tier: tierName, stage: which, frames: N, hits, poseHash: poseHash.toFixed(9),
  msPerFrame: { total: +(wall / N).toFixed(3), sim: +ms('sim'), views: +ms('views'), powers: +ms('powers'), fx: +ms('fx'), cam: +ms('cam'), stage: +ms('stage'), render: +ms('render') },
  bytesPerFrame: gc ? Math.round(perFrame) : null,
  bytesPerFramePart: Object.fromEntries((Object.keys(A) as K[]).map((k) => [k, Math.round(A[k] / Math.max(1, cleanFrames))])),
  firstFight, warmed: process.env.WARM ?? 'none',
  geometriesAdded: renderer.info.memory.geometries - geo0, texturesAdded: renderer.info.memory.textures - tex0,
  retainedGrowthKB: Math.round(retainedGrowth / 1024), cleanFrames, dirtyChunks, scavenges,
  drawCalls: maxCalls, reflectionCalls: reflCalls, postCalls: 2 * TIERS[tierName].bloomMips, triangles: maxTris,
};
console.log(JSON.stringify(out, null, 1));
if (process.env.BENCH_OUT) fs.writeFileSync(process.env.BENCH_OUT, JSON.stringify(out, null, 1));
process.exit(0);
