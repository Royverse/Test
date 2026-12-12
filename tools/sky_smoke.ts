// npm run sky:smoke: SKYBREAK end to end with no browser. The real fighter models (their textures stripped: a GPU-less
// run can't decode them), the real views, animator, arena, effects, camera and mode, drawn through a mocked WebGL
// context (mockgl.ts), the HUD and the thumbs stubbed. Bots fly both sides through whole matches; it fails on any
// exception, on any position or matrix that goes NaN, and if the fight never gets going. It can't show what a frame
// looks like: that still needs a phone.
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mockGL } from './mockgl';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

// ---------------------------------------------------------------- the smallest DOM the mode touches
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
const { FX } = await import('../src/render/fx');
const { TIERS } = await import('../src/render/device');
const { ROSTER } = await import('../src/fighters');
const { SkyMode } = await import('../src/sky/mode');
const { SkyBot } = await import('../src/sky/bot');
const { SPH } = await import('../src/sky/types');

const rigs = { vela: JSON.parse(fs.readFileSync(path.join(ROOT, 'public/assets/vela_rig.json'), 'utf8')), roy: JSON.parse(fs.readFileSync(path.join(ROOT, 'public/assets/roy_rig.json'), 'utf8')) };
const scenes = { vela: await body('vela.glb'), roy: await body('roy.glb') };
const bodies: Record<string, { scene: THREE.Object3D; rig: typeof rigs.vela; srcRig?: typeof rigs.vela }> = {
  vela: { scene: scenes.vela, rig: rigs.vela },
  roy: { scene: scenes.roy, rig: rigs.roy, srcRig: rigs.vela },
};
const canvas = { width: 844, height: 390, style: {}, addEventListener() {}, removeEventListener() {}, getContext: () => null } as unknown as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, context: mockGL([]) });
renderer.debug.checkShaderErrors = false;
const scene = new THREE.Scene();
const tier = { tier: 'medium' as const, pixelRatio: 1, ...TIERS.medium };
const views = [0, 1].map((slot) => ROSTER.map((d) => new FighterView({ ...bodies[d.art.model], art: d.art }, slot, new THREE.Color(...d.hue), null, null, d.art.ribbon, true)));
for (const row of views) for (const v of row) scene.add(...v.objects());
const fx = new FX(600, true);
scene.add(fx.group);
const post = { fx: { aberration: 0, flash: new THREE.Color(), zoomBlur: 0, center: new THREE.Vector2(), sat: 1, exposure: 1 }, render: (s: THREE.Scene, c: THREE.Camera) => renderer.render(s, c) };
const touch = { onEvents: () => {}, body: { down_: false, trail: [], ox: 0, oy: 0 }, enabled: false, hints: 0, skyHints: false, stickR: 52, haptic() {} };
let results = 0;
const sky = new SkyMode({
  renderer, scene, post: post as never, audio: stub() as never, fx, hud: stub() as never, touch: touch as never, tier,
  views: () => views, hideGround: () => { for (const row of views) for (const v of row) for (const o of v.objects()) o.visible = false; }, restoreGround: () => {},
  hues: (c) => [new THREE.Color(...ROSTER[c[0]].hue), new THREE.Color(...ROSTER[c[1]].altHue)],
  results: () => { results++; }, haptic: () => {},
});
sky.resize(844, 390);
await sky.warm(new THREE.PerspectiveCamera());

const finite = (v: THREE.Vector3) => Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
let frames = 0, hits = 0, beams = 0, chases = 0, maxCalls = 0, maxTris = 0;
renderer.info.autoReset = false;
const kinds = new Set<string>();
const t0 = Date.now();
for (const [chars, level, seed] of [[[1, 0], 5, 1], [[0, 1], 4, 2], [[1, 1], 5, 3]] as [[number, number], number, number][]) {
  sky.start(chars, level);
  const bot = new SkyBot(0, 5, seed * 99);
  (sky.controls as unknown as { take: () => unknown }).take = () => bot.think(sky.m);
  let done = false;
  for (let i = 0; i < 60 * 60 * 6 && !done; i++) {
    const before = sky.m.events;
    renderer.info.reset();
    done = sky.draw(1 / 60, i % 600 < 590); // now and then a few paused frames
    maxCalls = Math.max(maxCalls, renderer.info.render.calls); maxTris = Math.max(maxTris, renderer.info.render.triangles);
    for (const e of before) { kinds.add(e.t); if (e.t === 'hit') hits++; if (e.t === 'beamFire') beams++; if (e.t === 'chase') chases++; }
    frames++;
    for (let k = 0; k < 2; k++) {
      const v = views[k][chars[k]];
      if (!finite(v.chestWorld)) throw new Error(`frame ${i}: ${ROSTER[chars[k]].name}'s chest went NaN`);
      const e = v.body.matrixWorld.elements;
      if (e.some((x) => !Number.isFinite(x))) throw new Error(`frame ${i}: a body matrix went NaN`);
    }
    if (!finite(sky.cam.cam.position)) throw new Error(`frame ${i}: the camera went NaN`);
  }
  if (sky.m.phase !== SPH.MATCH_END) throw new Error('a match never ended');
  sky.stop();
}
console.log(`sky smoke: ${frames} frames drawn in ${((Date.now() - t0) / 1000).toFixed(1)} s, ${hits} hits, ${chases} chases, ${beams} beams, ${results} results screens`);
console.log(`  at most ${maxCalls} draw calls and ${(maxTris / 1000).toFixed(0)}k triangles a frame (the reflection pass included)`);
console.log('  events seen:', [...kinds].sort().join(' '));
if (hits < 50 || results < 3) { console.log('sky smoke: the fight never got going'); process.exit(1); }
console.log('sky smoke: ok');
