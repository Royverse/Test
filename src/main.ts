// STRIKELIGHT: the browser shell. Loads the rooftop and Vela, runs the 60 Hz sim with a fixed step and interpolated
// rendering, turns sim events into light, sound, camera and HUD, and wires thumbs, keys and pads into the one input
// funnel. The sim itself (src/sim) never sees any of this.
import '@fontsource/chakra-petch/500.css';
import '@fontsource/chakra-petch/600.css';
import '@fontsource/chakra-petch/700.css';
import './style.css';
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

import { createMatch, defaultConfig, step } from './sim/match';
import { hashMatch } from './sim/hash';
import { LV, NO_INPUT, PH, SK, ST, encodeStrike, type FrameInput, type Match, type SimEvent, type StrikeCmd } from './sim/types';
import { ROSTER, moveOf } from './fighters';
import { Bot } from './ai/bot';
import { selfPlay } from './ai/selfplay';
import { InputFrame, type GestureEvent } from './input/frame';
import { KeyboardMapper, GamepadMapper, type PadState } from './input/devices';
import { probeDevice, chooseTier } from './render/device';
import { Post } from './render/post';
import { FramePacer, DynRes } from './render/pacing';
import { warmDraw, uploadTextures } from './render/warm';
import { Stage } from './render/stage';
import { LakeStage } from './render/lake';
import { PowerView } from './render/powers';
import { FighterView, LEVEL_COLOR, type FighterAssets } from './render/fighter';
import type { RigData } from './render/rig';
import { FightCam } from './render/camera';
import { resizeCel, setCelLight, setCelLook } from './render/cel';
import { SkyMode } from './sky/mode';
import { FX } from './render/fx';
import { Audio } from './audio/audio';
import { Hud } from './ui/hud';
import { TouchControls } from './ui/touch';
import { Drill, drillSeen } from './ui/drill';
import { Menus, loadSettings, saveSettings, matchup } from './ui/menu';
import { SummaryBuilder } from './meta/summary';
import { GRADES } from './meta/style';
import { today } from './meta/challenges';
import { COLOURWAYS, awardMatch, awardTrial, loadProfile, refreshDaily, saveProfile, type Award } from './meta/profile';
import { CLIMB, ECHO_HUE, boutChars, boutName, finishBout, newRun, type ClimbRun } from './meta/climb';
import { TRIALS, TrialTracker, dummyInput, gestureText, resetForTrial, solveTrial, trialsFor, type TrialDef } from './meta/trials';

const params = new URLSearchParams(location.search);
const settings = loadSettings();
const app = document.getElementById('app')!;

// ------------------------------------------------------------------ renderer and device
const canvas = document.createElement('canvas');
canvas.className = 'gl';
app.append(canvas);
/** no WebGL 2 (switched off, blocklisted, or an old browser): say so plainly instead of leaving a black screen */
async function noWebGL(): Promise<never> {
  canvas.remove();
  const box = document.createElement('div');
  box.className = 'nogl';
  box.innerHTML = `<div class="logo small"><span>STRIKE</span><span>LIGHT</span></div>
    <p>This browser couldn't start 3D graphics (WebGL 2), so the game can't run here.</p>
    <p class="mute">Try the latest Chrome, Safari or Firefox. On a computer, turn on hardware acceleration in the browser's settings.</p>`;
  app.append(box);
  return new Promise<never>(() => { /* stop here: nothing below can run without a renderer */ });
}
let renderer: THREE.WebGLRenderer;
try {
  if (!document.createElement('canvas').getContext('webgl2')) throw new Error('no webgl2');
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, stencil: false, powerPreference: 'high-performance' });
} catch {
  renderer = await noWebGL();
}
const device = probeDevice(renderer.getContext() as WebGL2RenderingContext);
const tier = chooseTier(device, params.get('q') || (settings.quality !== 'auto' ? settings.quality : null));
renderer.setPixelRatio(tier.pixelRatio);
renderer.toneMapping = THREE.NoToneMapping;
renderer.info.autoReset = false;

const scene = new THREE.Scene();
const cam = new FightCam(innerWidth / innerHeight);
const post = new Post(renderer, tier);
const audio = new Audio();
audio.enabled = settings.sound;
const hud = new Hud(app);
const touch = new TouchControls(app);
touch.haptics = settings.haptics;
hud.bindTouch(touch);
// FIRST STEPS (src/ui/drill.ts): a new player's first FIGHT goes through it; How to play offers it again
const drill = new Drill(app);
let drillThenFight = false;
drill.onDemo = (d) => { touch.demo = d; };
drill.onTick = () => { touch.cue('tick'); audio.ui('select'); };
drill.onDone = () => { if (drillThenFight) startMatch(false); };
function startBasics(thenFight: boolean): void {
  startMatch(true);
  drillThenFight = thenFight;
  hud.coaching = false;
  drill.start(hud.device);
}

// ------------------------------------------------------------------ game state
type Mode = 'loading' | 'title' | 'fight' | 'training' | 'paused' | 'results' | 'sky';
let mode: Mode = 'loading';
let pausedFrom: Mode = 'fight';
let match: Match = createMatch(defaultConfig(1));
let bots: (Bot | null)[] = [null, null];
const playerInput = new InputFrame();
const keyboard = new KeyboardMapper();
const pad = new GamepadMapper();
let views: FighterView[] = [];
let powers: PowerView[] = [];
/** a view (and its powers) for every fighter in each slot; the match's two are `views` and `powers` */
let allViews: FighterView[][] = [];
let allPowers: PowerView[][] = [];
let stage: Stage | LakeStage | null = null;
/** the two stages: the rooftop (baked) and Shallows (all shaders); `stage` is whichever the fight is on */
let roof: Stage | null = null;
let lake: LakeStage | null = null;
const stageEnv: { roof: THREE.Texture | null; lake: THREE.Texture | null } = { roof: null, lake: null };
const footY = [0, 0, 0, 0];
let fx: FX | null = null;
let skyMode: SkyMode | null = null;
let acc = 0;
let time = 0;
let last = performance.now();
let resultsAt = -1;
let simHold = false; // debug: keep rendering, stop stepping (screenshots)
let seed = Number(params.get('seed')) || ((Date.now() & 0xffff) | 1);
const stats = { hits: [0, 0], maxCombo: [0, 0], counters: [0, 0], blocks: [0, 0], supers: [0, 0] };
let slowT = 0; // a crumple: the world slows for a breath as they fold (presentation only: the sim's step is unchanged)

// ------------------------------------------------------------------ progression (src/meta)
const store = (() => { try { return window.localStorage; } catch { return null; } })();
let profile = loadProfile(store, today());
/** what player 1 is doing this match (grades combos as they end; its totals are what the match earns) */
let summary: SummaryBuilder | null = null;
/** a run of the Climb in progress (its bouts are ordinary fights) */
let climb: ClimbRun | null = null;
/** a combo trial in training: what it is, how far along, and whether SHOW ME is playing it */
interface TrialRun { def: TrialDef; tracker: TrialTracker; base: number; demo: boolean; resetIn: number; clearShown: boolean; cleared: boolean; key: string }
let trial: TrialRun | null = null;
/** training's frame-advantage readout: frames until each of you can act again after your last strike connected */
const adv = { on: false, kind: 'hit' as 'hit' | 'block', aFree: -1, dFree: -1, from: 0 };
function setProfile(p: typeof profile): void { profile = p; saveProfile(store, p); menus.setProfile(p); }
let superT = 0; // STRIKELIGHT's freeze: the world drained of colour while she burns
// the impact beat (presentation only): ink frames left to draw, when the last was drawn (no more than one every 0.35 s,
// so a combo never strobes), a held stop on a knockout, and the time scale eased rather than stepped
const beat = { ink: 0, inkPeak: 0, inkHue: new THREE.Color(), lastInk: -9, hold: 0, scale: 1 };
function inkFrame(frames: number, peak: number, hue: THREE.Color): void {
  if (time - beat.lastInk < 0.35) return;
  beat.ink = frames; beat.inkPeak = peak; beat.inkHue.copy(hue); beat.lastInk = time;
}
/** how long the world holds still on the hit just stepped, in the effects' own clock (which runs at the fight's pace,
 *  as the sim does): the sim's hitstop frames */
function freezeSec(): number { return match.hitstop / 60; }
const juice = { flash: new THREE.Color(), aberration: 0, zoom: 0, sat: 1, exposure: 1, satTarget: 1 };
const tmpV = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();
const tmpV3 = new THREE.Vector3();
const tmpC = new THREE.Color();
const tmpC3 = new THREE.Color();

// ------------------------------------------------------------------ menus
setCelLook(settings.look === 'cel');
const menus = new Menus(app, settings, {
  // (an automated browser, the e2e and screenshot tools, isn't a new player; ?nodrill skips it too)
  fight: () => { if (!drillSeen() && profile.records.matches === 0 && !navigator.webdriver && !params.has('nodrill')) startBasics(true); else startMatch(false); },
  basics: () => startBasics(false),
  sky: () => startSky(),
  training: () => startMatch(true),
  climb: () => startClimb(),
  trial: (id) => startTrial(id),
  nextBout: () => startBout(),
  colour: (fid, i) => { const p = structuredClone(profile); if (p.fighters[fid]) p.fighters[fid].colour = i; setProfile(p); },
  title: (id) => setProfile({ ...profile, title: id }),
  reward: (k) => audio.reward(k),
  resume: () => resume(),
  restart: () => { if (pausedFrom === 'sky' && skyMode?.active) { resume(); skyMode.restart(); } else if (trial) { resume(); resetTrial(); } else if (climb) startBout(); else startMatch(match.cfg.training === true); },
  quit: () => toTitle(),
  settings: (s, k) => {
    saveSettings(s);
    if (k === 'sound') audio.setEnabled(s.sound);
    if (k === 'haptics') touch.haptics = s.haptics;
    if (k === 'stage') applyStage(s.stage);
    if (k === 'look') setCelLook(s.look === 'cel');
  },
  sound: (k) => { audio.unlock(); audio.ui(k); },
});
menus.setProfile(profile);
hud.pauseBtn.addEventListener('click', () => pause());
hud.onTrial = (what) => { audio.unlock(); audio.ui('select'); if (what === 'show') showMe(); else if (what === 'reset') resetTrial(); else nextTrial(); };
hud.onPower = (which: number) => { if (mode === 'fight' || mode === 'training') playerInput.push({ k: 'strike', cmd: { kind: SK.SUPER, band: 1, dir: 1, speed: which } }); };
hud.onSuper = () => { if (mode === 'fight' || mode === 'training') playerInput.push({ k: 'strike', cmd: { kind: SK.SUPER, band: 1, dir: 1, speed: 0 } }); };

// ------------------------------------------------------------------ stages
/** put the fight on the rooftop or on Shallows: its group, its light on the fighters, the camera's walls, its exposure */
function applyStage(id: 'roof' | 'lake'): void {
  if (!roof || !lake) return;
  stage = id === 'lake' ? lake : roof;
  roof.group.visible = id === 'roof';
  lake.group.visible = id === 'lake';
  scene.environment = id === 'lake' ? stageEnv.lake : stageEnv.roof;
  scene.environmentIntensity = id === 'lake' ? 0.8 : 0.55;
  // the rooftop has walls the camera must stay inside; the lake has none
  cam.bounds = id === 'lake' ? { x: 40, z: 40, zMax: 40 } : { x: 6.1, z: 4.35, zMax: 5.4 };
  juice.exposure = 1;
  audio.setPlace(id);
  setCelLight(id);
}
/** a ring on the water, where there is water */
function ripple(x: number, z: number, power: number): void { if (stage === lake) lake!.ripple(x, z, power); }

// ------------------------------------------------------------------ loading
async function load(): Promise<void> {
  const base = 'assets/';
  // where a host can't serve a file type from the page's own files (the claude.ai viewer won't serve .glb or .hdr),
  // the publish step adds assets/hosted.json: { "vela.glb": "<url>", ... }. Everywhere else it is absent.
  const hosted: Record<string, string> = await fetch(base + 'hosted.json')
    .then((r) => (r.ok ? r.text() : '')).then((t) => (t.trimStart().startsWith('{') ? JSON.parse(t) : {})) // a dev server answers with index.html
    .catch(() => ({}));
  const src = (name: string) => hosted[name] || base + name + (__ASSET_HASH__[name] ? '?v=' + __ASSET_HASH__[name] : '');
  // the portrait is already up (index.html); where her eyes are in it comes with it, for the glow that breathes over them
  void fetch(src('keyart.json')).then((r) => r.json() as Promise<{ eyes?: [number, number][] }>).catch(() => null)
    .then((k) => menus.showArt(k?.eyes));
  // an HDR the host can only serve as base64 text (see hosted.json above): decoded here, then parsed as usual
  const loadHDR = async (url: string, onProgress: (f: number) => void): Promise<THREE.DataTexture> => {
    const loader = new HDRLoader();
    if (!url.endsWith('.b64.txt')) return new Promise((res, rej) => loader.load(url, res, (e) => e.total && onProgress(e.loaded / e.total), rej));
    const txt = (await (await fetch(url)).text()).replace(/\s+/g, '');
    const bin = Uint8Array.from(atob(txt), (c) => c.charCodeAt(0));
    const tex = new THREE.DataTexture();
    (loader as unknown as { _applyTexData: (t: THREE.DataTexture, d: unknown) => void })._applyTexData(tex, loader.parse(bin.buffer));
    return tex;
  };
  const ktx2 = new KTX2Loader().detectSupport(renderer); // its transcoder comes in the bundle
  const gltfLoader = new GLTFLoader().setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder);
  const progress = new Map<string, number>();
  const weights: Record<string, number> = { arena: 0.4, vela: 0.17, roy: 0.17, sky: 0.13, env: 0.09, rig: 0.04 };
  const bump = (k: string, f: number) => {
    progress.set(k, f);
    let t = 0;
    for (const [kk, v] of progress) t += (weights[kk] ?? 0) * v;
    menus.setLoading(t * 0.84); // the last part of the bar is for getting it all onto the GPU
  };
  const glb = (name: string, key: string) => new Promise<GLTF>((res, rej) =>
    gltfLoader.load(src(name), res, (e) => e.total && bump(key, e.loaded / e.total), rej));
  const [arena, vela, rig, roy, royRig, sky, env] = await Promise.all([
    glb('arena.glb', 'arena'),
    glb('vela.glb', 'vela'),
    fetch(src('vela_rig.json')).then((r) => r.json() as Promise<RigData>).then((r) => { bump('rig', 1); return r; }),
    glb('roy.glb', 'roy'),
    fetch(src('roy_rig.json')).then((r) => r.json() as Promise<RigData>),
    new THREE.TextureLoader().loadAsync(src('backdrop.webp')).then((t) => { bump('sky', 1); return t; }),
    loadHDR(src('env.hdr'), (f) => bump('env', f)).then((t) => { bump('env', 1); return t; }),
  ]);
  // each step below holds the main thread for a moment: let the bar and its message show between them
  const breathe = () => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  menus.setLoading(0.86, 'Lighting the rooftop…');
  await breathe();
  // the lightmap and the masks hold encoded data, not colours
  let lightTex: THREE.Texture | null = null;
  arena.scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const mat = m.material as THREE.MeshStandardMaterial;
    if (/ArenaBaked/i.test(mat.name) || m.name.startsWith('arena')) lightTex = mat.emissiveMap;
  });
  if (!lightTex) throw new Error('arena: no baked light');
  const lt = lightTex as THREE.Texture;
  lt.colorSpace = THREE.NoColorSpace; lt.anisotropy = 8; lt.needsUpdate = true;
  sky.colorSpace = THREE.NoColorSpace;
  sky.anisotropy = 4;
  env.mapping = THREE.EquirectangularReflectionMapping;
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromEquirectangular(env).texture;
  scene.environmentIntensity = 0.55;
  const cubeRT = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  cubeRT.fromEquirectangularTexture(renderer, env);
  roof = new Stage(tier, lt, cubeRT.texture, sky, arena.scene);
  lake = new LakeStage(tier);
  for (const st of [roof, lake]) {
    st.onThunder = (delay, power) => { if (mode !== 'loading') audio.thunder(power * (mode === 'title' ? 0.6 : 1), delay); };
    scene.add(st.group);
  }
  stageEnv.roof = scene.environment;
  stageEnv.lake = lake.envMap(renderer);
  applyStage(settings.stage);
  resize();
  fx = new FX(tier.particles, tier.shards);
  scene.add(fx.group);

  menus.setLoading(0.91, 'Waking the fighters…');
  await breathe();
  let normal: THREE.Texture | null = null, masks: THREE.Texture | null = null;
  vela.scene.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (!m.isSkinnedMesh) return;
    const mat = m.material as THREE.MeshStandardMaterial;
    normal = mat.normalMap; masks = mat.emissiveMap;
  });
  if (masks) { (masks as THREE.Texture).colorSpace = THREE.NoColorSpace; (masks as THREE.Texture).needsUpdate = true; }
  // every fighter's body: Vela's is the one the animator poses; Roy's wears her poses, retargeted (render/retarget.ts)
  const bodies: Record<string, FighterAssets> = {
    vela: { scene: vela.scene, rig },
    roy: { scene: roy.scene, rig: royRig, srcRig: rig },
  };
  const ghosts = tier.tier === 'lite' ? 2 : 3;
  allViews = [0, 1].map((slot) => ROSTER.map((def) => {
    const body = bodies[def.art.model];
    return new FighterView({ ...body, art: def.art }, slot, new THREE.Color(...def.hue), normal, masks, tier.ribbon && def.art.ribbon, tier.tier !== 'lite');
  }));
  allPowers = allViews.map((row) => row.map((v) => new PowerView(v, bodies[v.art.model].scene, ghosts)));
  for (const row of allViews) for (const v of row) scene.add(...v.objects());
  for (const row of allPowers) for (const p of row) scene.add(...p.objects());
  useFighters([0, 1]);
  resize();
  menus.setLoading(0.95, 'Calling the storm…');
  await breathe();
  // compile every shader now, not on the first punch (hidden things are skipped, so show the powers for it); where the
  // browser can compile in the background, the page stays alive while it does
  // (every fighter's view, not just the two in the title's match: each has its own materials)
  // Compiled against the target the scene is drawn into (linear half float): compiled for the screen (three's default)
  // the programs carry the screen's colour space in their key, and every one was built again on its first real draw.
  // Then, for each stage (each has its own lights, so its own programs), one frame with everything shown, so the
  // buffers, vertex arrays and textures of what is hidden until a hit, a power or a KO are on the GPU before the
  // fight (render/warm.ts).
  for (const row of allViews) for (const v of row) v.root.visible = true;
  for (const row of allPowers) for (const p of row) p.warm(true);
  const shown = stage;
  for (const id of (settings.stage === 'lake' ? ['roof', 'lake'] : ['lake', 'roof']) as ('roof' | 'lake')[]) {
    applyStage(id);
    renderer.setRenderTarget(post.scene);
    await renderer.compileAsync(scene, cam.cam);
    renderer.setRenderTarget(null);
    uploadTextures(renderer, scene);
    const st = stage!;
    warmDraw(scene, [st === roof ? lake.group : roof.group], () => {
      st.renderReflection(renderer, scene, cam.cam, []);
      post.render(scene, cam.cam, 0);
    });
    await breathe();
  }
  for (const row of allPowers) for (const p of row) p.warm(false);
  if (shown) applyStage(shown === lake ? 'lake' : 'roof');
  useFighters([0, 1]);
  skyMode = new SkyMode({
    renderer, scene, post, audio, fx, hud, touch, tier,
    views: () => allViews,
    hideGround: () => {
      if (roof) roof.group.visible = false;
      if (lake) lake.group.visible = false;
      for (const row of allViews) for (const v of row) for (const o of v.objects()) o.visible = false;
      for (const row of allPowers) for (const p of row) p.hideAll();
    },
    restoreGround: () => { applyStage(settings.stage); useFighters(match.cfg.chars); },
    hues: (chars) => matchHues(chars).map((h) => new THREE.Color(...h)) as [THREE.Color, THREE.Color],
    results: (o) => {
      mode = 'results';
      menus.showResults({ ...o, buttons: [['REMATCH', 'sky-rematch', true], ['TITLE', 'quit']] });
    },
    haptic: (ms) => touch.haptic(ms),
    pace,
  });
  skyMode.resize(innerWidth, innerHeight);
  menus.setLoading(0.97, 'Opening the sky…');
  await breathe();
  for (const row of allViews) for (const v of row) v.root.visible = true;
  await skyMode.warm(cam.cam);
  useFighters([0, 1]);
  attract();
  menus.doneLoading();
  menus.showTitle();
  mode = 'title';
  homeScreenTip();
}

// ------------------------------------------------------------------ flow
/** put these two fighters on the roof: their views and powers in, everyone else's out; a mirror match's P2 wears the
 *  fighter's alternate colours */
function useFighters(chars: [number, number], hues?: [Hue | null, Hue | null]): void {
  if (!allViews.length) return;
  views = [allViews[0][chars[0]], allViews[1][chars[1]]];
  views[0].opp = views[1]; views[1].opp = views[0];
  powers = [allPowers[0][chars[0]], allPowers[1][chars[1]]];
  allViews.forEach((row, slot) => row.forEach((v, c) => {
    const on = c === chars[slot];
    if (!on) for (const o of v.objects()) o.visible = false;
    else v.root.visible = true;
  }));
  allPowers.forEach((row, slot) => row.forEach((p, c) => { if (c !== chars[slot]) p.hideAll(); }));
  for (let slot = 0; slot < 2; slot++) {
    const def = ROSTER[chars[slot]];
    const c = new THREE.Color(...(hues?.[slot] ?? (slot === 1 && chars[0] === chars[1] ? def.altHue : def.hue)));
    views[slot].setHue(c); powers[slot].setHue(c);
  }
}
type Hue = [number, number, number];
/** the player's colourway (earned through mastery), and their opponent's: in a mirror, whichever of the fighter's own
 *  colours the player isn't wearing; ECHO wears its own */
function matchHues(chars: [number, number], echo = false): [Hue, Hue] {
  const def = ROSTER[chars[0]];
  const pick = profile.fighters[def.id]?.colour ?? 0;
  const mine = COLOURWAYS[def.id]?.[pick]?.hue ?? def.hue;
  const o = ROSTER[chars[1]];
  return [mine, echo ? ECHO_HUE : chars[0] === chars[1] ? (pick === 0 ? o.altHue : o.hue) : o.hue];
}

function newMatch(cfgTraining: boolean, botLevels: [number, number] | null, chars: [number, number] = [0, 0], hues?: [Hue, Hue]): void {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  const cfg = defaultConfig(seed || 1, chars);
  useFighters(chars, hues);
  if (cfgTraining) { cfg.training = true; cfg.roundFrames = 99 * 60; }
  match = createMatch(cfg);
  bots = botLevels ? [botLevels[0] ? new Bot(0, botLevels[0], seed) : null, botLevels[1] ? new Bot(1, botLevels[1], seed + 1) : null] : [null, null];
  for (const v of views) { v.beforeStep(match.f[v.id]); v.afterStep(match.f[v.id]); }
  acc = 0;
  resultsAt = -1;
  stats.hits = [0, 0]; stats.maxCombo = [0, 0]; stats.counters = [0, 0]; stats.blocks = [0, 0]; stats.supers = [0, 0];
  playerInput.take();
  keyboard.clear();
  touch.reset();
}

/** the title screen's background: two bots sparring */
function attract(): void {
  // the title's sparring partners: a different pairing each time
  const n = ROSTER.length, a = Math.floor(Math.random() * n), b = (a + 1 + Math.floor(Math.random() * Math.max(1, n - 1))) % n;
  newMatch(false, [3, 3], [a, n > 1 ? b : a]);
  summary = null;
  match.cfg.roundFrames = 60 * 60 * 10;
  match.timer = match.cfg.roundFrames;
  cam.mode = 'title';
  hud.show(false);
  touch.enabled = false;
  audio.music(true);
}

function startMatch(training: boolean, pick?: [number, number]): void {
  climb = null; trial = null;
  applyStage(settings.stage);
  const chars = pick ?? matchup(settings.fighter);
  beginFight(training, chars, training ? 0 : settings.level,
    training ? `${ROSTER[chars[1]].name} · DUMMY` : `${ROSTER[chars[1]].name} · BOT ${settings.level}`);
}

// ------------------------------------------------------------------ the whole screen
/** On a phone, a fight takes the whole screen: the browser's bars go and the screen is held in landscape. Browsers only
 *  allow it from a tap, so it's asked for as each fight starts and again on any tap in a fight that finds it gone (a
 *  swipe down from the edge, an alert). iPhone Safari has no fullscreen for pages at all: there the game runs from the
 *  home screen (the manifest asks for fullscreen, landscape), and the title says how once. */
function goFullscreen(): void {
  if (!device.handheld) return;
  // installed to the home screen (fullscreen or standalone display): the page already has the screen; hold it sideways
  if (standaloneDisplay()) { lockLandscape(); return; }
  const d = document as Document & { webkitFullscreenElement?: Element };
  if (document.fullscreenElement || d.webkitFullscreenElement || fsPending) return;
  const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
  // refused inside a sandboxed frame (the claude.ai viewer) and by some browsers: playing on is fine. One request at a
  // time: a second tap while the first is being granted would be refused and could drop the first.
  try {
    if (el.requestFullscreen) {
      fsPending = true;
      Promise.resolve(el.requestFullscreen({ navigationUI: 'hide' })).then(lockLandscape).catch(() => { /* not allowed */ }).finally(() => { fsPending = false; });
    } else if (el.webkitRequestFullscreen) { el.webkitRequestFullscreen(); lockLandscape(); }
  } catch { fsPending = false; }
}
let fsPending = false;
function standaloneDisplay(): boolean {
  return !!(navigator as Navigator & { standalone?: boolean }).standalone || matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches;
}
/** the Screen Orientation API locks only in fullscreen (or an installed app) and only on some browsers (MDN): a refusal is fine */
function lockLandscape(): void {
  const o = screen.orientation as (ScreenOrientation & { lock?: (o: string) => Promise<void> }) | undefined;
  try { o?.lock?.('landscape').catch(() => { /* not allowed */ }); } catch { /* not supported */ }
}
// fullscreen granted (by any route): hold it sideways; the screen turning: measure again once it has settled (some
// browsers report the old size on the first resize), and let go of any thumb the turn stranded
document.addEventListener('fullscreenchange', () => { if (document.fullscreenElement) lockLandscape(); });
screen.orientation?.addEventListener?.('change', () => { touch.reset(); setTimeout(resize, 150); });
/** iPhone Safari can't go full screen from a page; from the home screen it can. Said on the title, three times at most. */
function homeScreenTip(): void {
  const iphone = /iPhone|iPod/i.test(navigator.userAgent);
  if (!iphone || standaloneDisplay()) return;
  let n = 0;
  try { n = Number(localStorage.getItem('strikelight.fsTip') || 0); } catch { /* private mode */ }
  if (n >= 3) return;
  try { localStorage.setItem('strikelight.fsTip', String(n + 1)); } catch { /* private mode */ }
  const tip = document.createElement('div');
  tip.className = 'fs-tip';
  tip.innerHTML = 'For full screen on iPhone: tap <b>Share</b>, then <b>Add to Home Screen</b>, and play from there.';
  tip.addEventListener('pointerdown', () => tip.remove());
  app.append(tip);
  setTimeout(() => tip.classList.add('in'), 600);
  setTimeout(() => tip.remove(), 9000);
}

// a tap in a fight that finds the full screen gone asks for it back
addEventListener('pointerdown', () => { if (mode === 'fight' || mode === 'training' || mode === 'sky') goFullscreen(); }, { capture: true, passive: true });

/** onto the roof (or the water) for a fight: a bot at `level`, or the training dummy at 0 */
function beginFight(training: boolean, chars: [number, number], level: number, p2name: string, echo = false): void {
  drill.stop();
  audio.unlock();
  goFullscreen();
  newMatch(training, [0, level], chars, matchHues(chars, echo));
  summary = new SummaryBuilder(match, { mode: training ? 'training' : climb ? 'climb' : 'fight', stage: stage === lake ? 'lake' : 'roof', botLevel: level }, (c, tier) => {
    if (tier < 0 || (mode !== 'fight' && mode !== 'training')) return;
    hud.grade(0, tier, GRADES[tier], c.dmg);
    audio.grade(tier);
    if (tier >= 3) touch.haptic(tier >= 4 ? [20, 30, 20, 30, 60] : [15, 25, 30]);
  });
  adv.on = false; hud.advantage(null);
  hud.trial(null);
  menus.hide();
  mode = training ? 'training' : 'fight';
  cam.mode = 'intro';
  hud.setNames(ROSTER[chars[0]].name, p2name);
  hud.coaching = !new URLSearchParams(location.search).has('nocoach') && !trial;
  hud.clearCoach();
  hud.show(true);
  touch.enabled = true;
  touch.hints = 1;
  audio.music(true);
}

// ------------------------------------------------------------------ SKYBREAK
function startSky(): void {
  if (!skyMode) return;
  climb = null; trial = null;
  drill.stop();
  audio.unlock();
  goFullscreen();
  const chars = matchup(settings.fighter);
  hud.trial(null); hud.advantage(null);
  menus.hide();
  skyMode.start(chars, settings.level);
  mode = 'sky';
}

// ------------------------------------------------------------------ the Climb
function startClimb(): void {
  trial = null;
  climb = newRun(settings.fighter);
  startBout();
}

function startBout(): void {
  if (!climb) return;
  if (climb.over) climb = newRun(climb.fighter);
  const b = CLIMB[climb.bout];
  const chars = boutChars(climb.fighter, b);
  applyStage(b.stage);
  beginFight(false, chars, b.level, `${boutName(climb.fighter, b)} · BOT ${b.level}`, !!b.echo);
  hud.announce(`BOUT ${climb.bout + 1}`, b.echo ? 'ECHO · YOUR OWN STORM' : `${boutName(climb.fighter, b)} · ${climb.bout + 1} of ${CLIMB.length}`, 'round', 1.4);
}

// ------------------------------------------------------------------ combo trials
function startTrial(id: string): void {
  const def = TRIALS.find((t) => t.id === id);
  if (!def) return;
  const fi = ROSTER.findIndex((d) => d.id === def.fighter);
  if (settings.fighter !== fi) { settings.fighter = fi; saveSettings(settings); }
  climb = null;
  trial = { def, tracker: new TrialTracker(def), base: -1, demo: false, resetIn: 0, clearShown: false, cleared: profile.fighters[def.fighter]?.trials.includes(id) ?? false, key: '' };
  applyStage(settings.stage);
  const chars = matchup(fi);
  beginFight(true, chars, 0, `${ROSTER[chars[1]].name} · DUMMY`);
  trialHud();
}

/** both back where the trial starts, the attempt from nothing (and the dummy's script from its first frame) */
function resetTrial(): void {
  if (!trial || match.phase !== PH.FIGHT) return;
  resetForTrial(match, trial.def);
  for (const v of views) { v.beforeStep(match.f[v.id]); v.afterStep(match.f[v.id]); }
  trial.base = match.frame;
  trial.tracker.reset();
  trial.demo = false; trial.resetIn = 0; trial.clearShown = false;
  script.length = 0;
  playerInput.take(); keyboard.clear();
  adv.on = false; hud.advantage(null);
  trialHud();
}

/** SHOW ME: the solver finds the timing from right here, and the fight plays it */
function showMe(): void {
  if (!trial || match.phase !== PH.FIGHT) return;
  resetTrial();
  const sol = solveTrial(match, trial.def);
  if (!sol) return;
  script.push(...sol);
  trial.demo = true;
  trialHud();
}

function nextTrial(): void {
  if (!trial) return;
  const list = trialsFor(trial.def.fighter);
  const next = list[(list.findIndex((t) => t.id === trial!.def.id) + 1) % list.length];
  trial = { def: next, tracker: new TrialTracker(next), base: -1, demo: false, resetIn: 0, clearShown: false, cleared: profile.fighters[next.fighter]?.trials.includes(next.id) ?? false, key: '' };
  resetTrial();
}

function trialHud(): void {
  if (!trial) { hud.trial(null); return; }
  const list = trialsFor(trial.def.fighter);
  const t = trial.tracker;
  const state = trial.demo ? 'demo' : t.complete ? 'clear' : 'try';
  const key = `${trial.def.id}|${t.done}|${state}|${trial.cleared}|${hud.device}`;
  if (key === trial.key) return;
  trial.key = key;
  hud.trial({
    name: trial.def.name, index: `TRIAL ${list.indexOf(trial.def) + 1}/${list.length}`, note: trial.def.note,
    steps: trial.def.steps.map((s) => gestureText(s.g, hud.device) + (s.back ? ' · back' : s.punish ? ' · PUNISH' : '')),
    done: t.done, state, cleared: trial.cleared,
  });
}

/** after each sim step in a trial: follow the attempt, pay out a first clear, reset between attempts */
function trialStep(): void {
  if (!trial || match.phase !== PH.FIGHT) return;
  if (trial.base < 0) { resetTrial(); return; }
  const t = trial.tracker;
  const was = t.done;
  t.frame(match);
  if (t.complete && !trial.clearShown) {
    trial.clearShown = true;
    trial.resetIn = trial.demo ? 0 : 100;
    if (!trial.demo) {
      const r = awardTrial(profile, trial.def.id, today());
      if (r) { setProfile(r.profile); trial.cleared = true; }
      hud.announce('CLEAR', r ? '+100 XP · FIRST CLEAR' : trial.def.name, 'perfect', 1.5);
      audio.sting('perfect');
      touch.haptic([20, 40, 20, 40, 60]);
    }
  }
  const free = (st: number) => st === ST.IDLE || st === ST.WALK || st === ST.CROUCH;
  const bothFree = free(match.f[0].st) && free(match.f[1].st);
  if (trial.demo) {
    // the demo has played out: back to the start, the player's turn
    if (!script.length && bothFree && ++trial.resetIn > 40) resetTrial();
  } else if (trial.resetIn > 0) {
    if (--trial.resetIn === 0) resetTrial();
  } else if (was > 0 && t.done === 0) {
    trial.resetIn = 30; // dropped: a beat to see it, then go again
  } else if (t.done === 0 && trial.def.dummy && bothFree && match.frame - trial.base > 200) {
    resetTrial(); // the dummy's miss came and went: put it back so it can miss again
  }
  trialHud();
}

/** training: once both of you can act again after your strike connected, how many frames apart that was */
function advStep(): void {
  if (!match.cfg.training) return;
  for (const e of match.events) {
    if ((e.t === 'hit' || e.t === 'block') && e.a === 0) {
      const big = e.t === 'hit' && (e.kd || e.launch || e.crumple || e.ko);
      adv.on = !big; adv.kind = e.t; adv.aFree = -1; adv.dFree = -1; adv.from = match.frame;
      if (big) hud.advantage(null);
    }
  }
  if (!adv.on) return;
  const free = (f: typeof match.f[0]) => f.st === ST.IDLE || f.st === ST.WALK || f.st === ST.CROUCH || (f.st === ST.LAND && f.stF >= 3);
  if (adv.aFree < 0 && free(match.f[0])) adv.aFree = match.frame;
  if (adv.dFree < 0 && free(match.f[1])) adv.dFree = match.frame;
  if (adv.aFree >= 0 && adv.dFree >= 0) { hud.advantage(adv.kind, adv.dFree - adv.aFree); adv.on = false; }
  else if (match.frame - adv.from > 180) adv.on = false;
}

function pause(): void {
  if (mode !== 'fight' && mode !== 'training' && mode !== 'sky') return;
  pausedFrom = mode;
  mode = 'paused';
  touch.reset();
  touch.enabled = false;
  menus.showPause();
  audio.ui('back');
}

function resume(): void {
  if (mode !== 'paused') return;
  mode = pausedFrom;
  touch.enabled = true;
  last = performance.now();
  pacer.resync();
}

function toTitle(): void {
  skyMode?.stop();
  drill.stop();
  climb = null; trial = null; script.length = 0;
  hud.trial(null); hud.advantage(null);
  applyStage(settings.stage);
  profile = refreshDaily(profile, today());
  menus.setProfile(profile);
  menus.showTitle();
  mode = 'title';
  attract();
  homeScreenTip();
}

// ------------------------------------------------------------------ input
function mergeBody(evs: GestureEvent[][]): GestureEvent[] {
  // every controller reports a body state each frame; the one that is doing something wins
  const out: GestureEvent[] = [];
  let body: GestureEvent | null = null;
  for (const list of evs) for (const e of list) {
    if (e.k !== 'body') { out.push(e); continue; }
    if (!body || (body.k === 'body' && !body.hold && body.walk === 0 && !body.crouch)) body = e;
  }
  if (body) out.unshift(body);
  return out;
}

function readPad(): PadState | null {
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  for (const g of pads) {
    if (!g || !g.connected) continue;
    const b = (i: number) => !!g.buttons[i]?.pressed;
    return {
      lx: g.axes[0] ?? 0, ly: g.axes[1] ?? 0, rx: g.axes[2] ?? 0, ry: g.axes[3] ?? 0,
      a: b(0), b: b(1), x: b(2), y: b(3), lb: b(4), rb: b(5), lt: b(6), rt: b(7),
      up: b(12), down: b(13), left: b(14), right: b(15),
    };
  }
  return null;
}

touch.onEvents = (evs) => { for (const e of evs) playerInput.push(e); };
touch.onFirstTouch = () => { audio.unlock(); hud.device = 'touch'; };
// a desktop with no touch screen starts on the keys: its hints and coach marks name keys, not thumbs
if (typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches && !(navigator.maxTouchPoints > 0)) hud.device = 'keys';

addEventListener('keydown', (e) => {
  audio.unlock();
  if (e.code === 'Escape' || e.code === 'KeyP') {
    if (mode === 'paused') { menus.hide(); resume(); } else pause();
    return;
  }
  if (mode === 'sky' && skyMode) { if (skyMode.keydown(e.code, e.timeStamp, e.repeat)) { e.preventDefault(); hud.device = 'keys'; } return; }
  if (mode !== 'fight' && mode !== 'training') return;
  if (!keyboard.handles(e.code)) return;
  e.preventDefault();
  hud.device = 'keys';
  if (!e.repeat) touch.keyUsed();
  for (const ev of keyboard.keydown(e.code, e.timeStamp, e.repeat)) playerInput.push(ev);
});
addEventListener('keyup', (e) => {
  skyMode?.keyup(e.code);
  for (const ev of keyboard.keyup(e.code, e.timeStamp)) playerInput.push(ev);
});
addEventListener('blur', () => { keyboard.clear(); touch.reset(); skyMode?.controls.clear(); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pause();
  // back from another tab: the next frame is one frame on, not the whole time away
  else { pacer.resync(); dynRes.settle(10); last = performance.now(); }
});

function playerFrame(t: number): FrameInput {
  const lists: GestureEvent[][] = [touch.frame(t)];
  keyboard.facing = match.f[0].facing;
  lists.push(keyboard.frame(t));
  const p = readPad();
  if (p) {
    pad.facing = match.f[0].facing;
    const evs = pad.frame(p, t);
    if (evs.some((e) => e.k !== 'body' || e.walk !== 0 || e.hold)) hud.device = 'pad';
    lists.push(evs);
  }
  for (const e of mergeBody(lists)) playerInput.push(e);
  return playerInput.take();
}

// ------------------------------------------------------------------ the fixed step
const script: Partial<FrameInput>[] = []; // debug: player 1's inputs, one per sim frame, ahead of the thumbs and bots
function simStep(t: number): void {
  const live = mode === 'fight' || mode === 'training';
  const scripted = script.shift();
  const in0 = scripted ? { ...NO_INPUT, ...scripted } : bots[0] ? bots[0].think(match) : live ? playerFrame(t) : NO_INPUT;
  const in1 = bots[1] ? bots[1].think(match) : trial && trial.base >= 0 && match.phase === PH.FIGHT ? dummyInput(trial.def, match.frame - trial.base) : NO_INPUT;
  for (const v of views) v.beforeStep(match.f[v.id]);
  step(match, in0, in1);
  for (const v of views) v.afterStep(match.f[v.id]);
  for (const ev of match.events) onEvent(ev);
  if (live) {
    summary?.frame(match);
    trialStep();
    advStep();
  }
  // the title's sparring match never ends: a knockout just starts the next round
  if (mode === 'title' && match.phase === PH.MATCH_END && match.phaseF > 120) attract();
}

// ------------------------------------------------------------------ events: light, sound, camera, HUD
const WHITE = new THREE.Color(1, 1, 1);
function screenX(x: number, z: number): number {
  // where along the screen (−1..1) a point is, for stereo
  const mx = (match.f[0].px + match.f[1].px) / 2, mz = (match.f[0].pz + match.f[1].pz) / 2;
  return ((x - mx) * match.ax + (z - mz) * match.az) / 3;
}
function sfx(): boolean { return mode !== 'title' || Math.random() < 0.5; }
function you(p: number): boolean { return (mode === 'fight' || mode === 'training') && p === 0; }

const eventLog: (SimEvent & { f: number })[] = [];
function onEvent(ev: SimEvent): void {
  eventLog.push({ ...ev, f: match.frame });
  if (eventLog.length > 400) eventLog.shift();
  if (!fx || !stage) return;
  const live = mode === 'fight' || mode === 'training';
  switch (ev.t) {
    case 'start': {
      const f = match.f[ev.p];
      const mv = moveOf(f.char, ev.move);
      if (sfx()) audio.whoosh(mv.weight === 'heavy' ? 0.9 : 0.35, screenX(f.px, f.pz), Math.max(0, mv.startup - 2) / 60);
      break;
    }
    case 'refine': break;
    case 'hit': {
      const a = match.f[ev.a], d = match.f[ev.d];
      const at = tmpV.set(ev.x, ev.y, ev.z);
      const dir = tmpV2.set(d.px - a.px, 0.15, d.pz - a.pz).normalize();
      const col = LEVEL_COLOR[ev.level] ?? WHITE;
      const p = Math.min(1, ev.power);
      const isSuper = ev.move >= 0 && moveOf(a.char, ev.move)?.kind === 'super'; // a throw's KO hit carries no move
      if (isSuper) {
        // the bolt lands: everything goes white for a breath
        fx.hit(at, dir, tmpC.copy(views[ev.a].hue).lerp(WHITE, 0.5), 1, true);
        fx.mark(ev.ko ? 'ko' : 'counter', at, dir, tmpC, 1, freezeSec());
        if (live) inkFrame(2, 1, tmpC);
        fx.shatter(at, dir, 14);
        fx.bolt(tmpV3.copy(at).setY(14), at, tmpC.copy(views[ev.a].hue).lerp(WHITE, 0.6), 0.35, 0.09);
        stage.flash(ev.x, ev.y, ev.z, WHITE, 10, 6, 3);
        cam.impact(at, 1.2, dir);
        juice.flash.setRGB(0.16, 0.17, 0.2);
        juice.zoom = 0.06;
        juice.aberration = 0.012;
        if (sfx()) audio.superStrike(screenX(ev.x, ev.z));
        stats.hits[ev.a]++;
        if (live) { hud.combo(ev.a, ev.combo, d.comboDmg); if (you(ev.d)) touch.haptic([60, 30, 90]); else if (you(ev.a)) touch.haptic([30, 20, 50]); }
        break;
      }
      const read = ev.counter || ev.punish;
      fx.hit(at, dir, col, p, read);
      // the drawn mark: its silhouette says what kind of contact it was; a read or a knockout gets an ink frame
      const mk = ev.ko ? 'ko' : ev.punish ? 'punish' : ev.counter ? 'counter' : 'hit';
      fx.mark(mk, at, dir, col, p, freezeSec());
      if (live && (ev.ko || ((read && p > 0.4) || ev.crumple))) inkFrame(ev.ko ? 2 : 1, ev.ko ? 1 : 0.75, mk === 'punish' ? tmpC3.setRGB(1, 0.3, 0.35) : mk === 'counter' ? tmpC3.setRGB(1, 0.85, 0.5) : col);
      stage.flash(ev.x, ev.y, ev.z, col, 2 + p * 4 + (read ? 2 : 0) + (ev.crumple ? 3 : 0), 2.5 + p * 2.5, 6);
      if (ev.crumple) {
        // they fold: a ring of their own light knocked out of them, the world slowing for a breath
        fx.ring(tmpV3.copy(at), tmpC.copy(views[ev.d].hue).lerp(WHITE, 0.5), 1.6, 0.45, false, 0.05);
        fx.motes(views[ev.d].chestWorld, views[ev.d].hue, 24);
        juice.aberration = Math.max(juice.aberration, 0.01);
        slowT = 0.22;
      }
      views[ev.d].hit(p, ev.level, false, false, ev.kd);
      views[ev.a].struck(p);
      cam.impact(at, p * (live ? 1 : 0.5) + (read ? 0.2 : 0) + (ev.crumple ? 0.3 : 0), dir);
      {
        // the jolt goes the way the blow does: down for an overhead, up for an uppercut or a launch, else along it
        const kind = ev.move >= 0 ? moveOf(a.char, ev.move)?.kind : undefined;
        const down = ev.level === LV.OVERHEAD || (ev.kd && !ev.launch), up = kind === 'rising' || ev.launch;
        tmpV3.set(dir.x, 0, dir.z).multiplyScalar(down || up ? 0.35 : 1);
        if (down) tmpV3.y = -1; else if (up) tmpV3.y = 0.9;
        cam.jolt(tmpV3, (0.012 + p * 0.03 + (ev.counter ? 0.01 : 0)) * (live ? 1 : 0.5));
      }
      juice.flash.copy(col).multiplyScalar(0.015 + p * 0.03 + (read ? 0.03 : 0));
      juice.aberration = Math.max(juice.aberration, 0.002 + p * 0.005);
      juice.zoom = Math.max(juice.zoom, p > 0.55 || read ? 0.012 + p * 0.022 + (ev.crumple ? 0.02 : 0) : 0);
      if (sfx()) {
        audio.impact(p, ev.level, read, screenX(ev.x, ev.z), ev.combo);
        if (ev.crumple) audio.crumple(screenX(ev.x, ev.z));
        else if (ev.punish) audio.punish(screenX(ev.x, ev.z));
      }
      stats.hits[ev.a]++;
      stats.maxCombo[ev.a] = Math.max(stats.maxCombo[ev.a], ev.combo);
      if (ev.counter) stats.counters[ev.a]++;
      if (live) {
        hud.combo(ev.a, ev.combo, d.comboDmg);
        if (ev.crumple) hud.callout(ev.a, ev.punish ? 'PUNISH · CRUMPLE' : 'COUNTER · CRUMPLE', 'crumple');
        else if (ev.punish) hud.callout(ev.a, 'PUNISH', 'punish');
        else if (ev.counter) hud.callout(ev.a, 'COUNTER', 'counter');
        else if (ev.back) hud.callout(ev.a, 'BACK HIT', 'back');
        else if (ev.launch) hud.callout(ev.a, 'LAUNCH', 'launch');
        if (you(ev.d)) touch.haptic(Math.round(18 + p * 30));
        else if (you(ev.a)) touch.haptic(ev.crumple ? [14, 30, 40] : Math.round(8 + p * 14));
      }
      break;
    }
    case 'block': {
      const a = match.f[ev.a], d = match.f[ev.d];
      const at = tmpV.set(ev.x, ev.y, ev.z);
      const dir = tmpV2.set(d.px - a.px, 0, d.pz - a.pz).normalize();
      fx.block(at, dir, Math.min(1, ev.power));
      // the mark faces back the way the blow came (the shield bows toward the striker)
      fx.mark(ev.perfect ? 'perfect' : 'block', at, tmpV3.copy(dir).negate(), WHITE, Math.min(1, ev.power), freezeSec());
      if (ev.perfect) {
        // a Perfect Guard: a clean ring of gold-white light where it was met, and a bell
        const gold = tmpC.setRGB(1, 0.9, 0.62);
        fx.ring(tmpV3.copy(at), gold, 0.9, 0.28, false, 0.035);
        fx.sparkBurst(tmpV3.copy(at), gold, false);
        stage.flash(ev.x, ev.y, ev.z, gold, 5, 2.5, 6);
        juice.flash.setRGB(0.03, 0.028, 0.02);
        juice.zoom = Math.max(juice.zoom, 0.014);
        if (sfx()) audio.perfectGuard(screenX(ev.x, ev.z));
        if (live) { hud.callout(ev.d, 'PERFECT GUARD', 'perfect'); if (you(ev.d)) touch.haptic([10, 24, 16]); }
      } else stage.flash(ev.x, ev.y, ev.z, new THREE.Color(0.5, 0.7, 1), 1.5 + ev.power * 2, 2, 9);
      views[ev.d].hit(Math.min(1, ev.power), ev.level, true, ev.perfect);
      if (!ev.perfect) views[ev.a].struck(Math.min(1, ev.power) * 0.6);
      cam.shake((0.08 + ev.power * 0.12) * (ev.perfect ? 0.6 : 1));
      if (sfx()) audio.block(ev.power * (ev.perfect ? 0.6 : 1), screenX(ev.x, ev.z));
      stats.blocks[ev.d]++;
      if (live && you(ev.d) && !ev.perfect) touch.haptic(8);
      break;
    }
    case 'guardbreak': {
      const at = tmpV.set(ev.x, ev.y, ev.z);
      fx.guardBreak(at);
      stage.flash(ev.x, ev.y, ev.z, new THREE.Color(0.55, 0.75, 1), 8, 5, 3);
      cam.impact(at, 0.8);
      juice.flash.setRGB(0.03, 0.05, 0.08);
      juice.zoom = 0.035;
      if (sfx()) audio.guardBreak(screenX(ev.x, ev.z));
      if (live) { hud.callout(1 - ev.p, 'GUARD BREAK', 'break'); if (you(ev.p)) touch.haptic([30, 30, 50]); }
      break;
    }
    case 'flash': {
      // Flashstep / Fade: unmade into light, streaming the way she's going
      const f = match.f[ev.p], v = views[ev.p];
      const dir = tmpV2.set(ev.tx - ev.x, 0, ev.tz - ev.z).normalize();
      fx.vanish(v.chestWorld, v.hue, dir);
      powers[ev.p].vanishAt.copy(v.chestWorld);
      powers[ev.p].after.snap(0.9, 0.45);
      stage.flash(f.px, 1.2, f.pz, v.hue, 5, 3, 7);
      juice.aberration = Math.max(juice.aberration, 0.004);
      if (sfx()) audio.vanish(screenX(f.px, f.pz));
      if (live && you(ev.p)) touch.haptic(10);
      break;
    }
    case 'appear': {
      const v = views[ev.p];
      const at = tmpV.set(ev.x, 1.2, ev.z);
      fx.appear(at, v.hue);
      // the way she went, burnt into the air for a breath: a bolt from where she vanished to here
      const pv = powers[ev.p].vanishAt;
      if (pv.lengthSq() > 0) fx.bolt(pv, at, tmpC.copy(v.hue).lerp(WHITE, 0.5), 0.26, 0.07);
      stage.flash(ev.x, 1.2, ev.z, tmpC.copy(v.hue).lerp(WHITE, 0.5), 7, 3.5, 6);
      cam.shake(0.1);
      juice.aberration = Math.max(juice.aberration, 0.006);
      if (sfx()) audio.appear(screenX(ev.x, ev.z));
      if (live && you(ev.p)) touch.haptic([8, 20, 14]);
      break;
    }
    case 'super': {
      // STRIKELIGHT: the sky answers. A bolt comes down on her, the world goes still and grey, and she burns white
      const f = match.f[ev.p], v = views[ev.p];
      const top = tmpV.set(f.px - match.ax * f.facing * 2.5, 16, f.pz - 6);
      fx.bolt(top, tmpV2.copy(v.chestWorld).setY(v.chestWorld.y + 0.35), tmpC.copy(v.hue).lerp(WHITE, 0.6), 0.45, 0.11);
      stage.lightning(time, 1.4, tmpV3.set(f.px - cam.cam.position.x, 0, f.pz - cam.cam.position.z));
      stage.flash(f.px, 1.5, f.pz, tmpC.copy(v.hue).lerp(WHITE, 0.6), 6, 4, 2.5);
      cam.focus(v.chestWorld, tmpV3.set(match.ax * f.facing, 0, match.az * f.facing), 0.5);
      superT = 0.62;
      juice.aberration = Math.max(juice.aberration, 0.008);
      if (sfx()) audio.superCharge(screenX(f.px, f.pz));
      // the super's own name: STRIKELIGHT, STORMBOW
      const sup = ROSTER[f.char].moves.find((x) => x.kind === 'super');
      if (live) { hud.announce(sup?.name ?? 'STRIKELIGHT', '', 'super', 0.9); touch.haptic(you(ev.p) ? [20, 40, 70] : [12, 30, 20]); }
      stats.supers[ev.p]++;
      break;
    }
    case 'power': {
      // a cell of Light spent: her veins flare and the hand that will throw it lights
      const f = match.f[ev.p], v = views[ev.p];
      fx.ring(v.chestWorld, tmpC.copy(v.hue).lerp(WHITE, 0.4), 0.9, 0.2, false, 0.05);
      stage.flash(f.px, 1.3, f.pz, v.hue, 3, 2.5, 6);
      if (sfx()) audio.powerUp(screenX(f.px, f.pz));
      if (live && you(ev.p)) touch.haptic(12);
      break;
    }
    case 'spark': {
      const v = views[ev.p];
      const arrow = moveOf(match.f[ev.p].char, ev.move)?.kind === 'super';
      const at = tmpV.set(ev.x, arrow ? 1.45 : 1.22, ev.z);
      // the release, from the hand down the line (the charge in the palm, powers.ts, ends here)
      fx.muzzle(at, tmpV2.set(ev.dx, 0, ev.dz).normalize(), tmpC.copy(v.hue).lerp(WHITE, 0.45), arrow);
      stage.flash(ev.x, 1.2, ev.z, tmpC, arrow ? 9 : 5, 3, arrow ? 4 : 7);
      cam.shake(arrow ? 0.3 : 0.06);
      if (arrow) { juice.aberration = Math.max(juice.aberration, 0.01); juice.zoom = Math.max(juice.zoom, 0.025); }
      if (sfx()) { audio.sparkThrow(screenX(ev.x, ev.z)); if (arrow) audio.superStrike(screenX(ev.x, ev.z)); }
      break;
    }
    case 'sparkEnd': {
      const v = views[ev.p];
      const at = tmpV.set(ev.x, 1.22, ev.z);
      const col = tmpC.copy(v.hue).lerp(WHITE, 0.45);
      if (ev.how === 'fizzle') { fx.motes(at, col, 16); if (sfx()) audio.sparkFizzle(screenX(ev.x, ev.z)); break; }
      fx.sparkBurst(at, col, ev.how === 'clash');
      if (ev.how === 'clash') fx.mark('counter', at, tmpV2.set(match.ax, 0, match.az), col, 1, freezeSec());
      stage.flash(ev.x, 1.2, ev.z, col, ev.how === 'clash' ? 9 : 6, 3.5, 5);
      if (ev.how === 'clash') { cam.shake(0.25); juice.aberration = Math.max(juice.aberration, 0.008); juice.flash.setRGB(0.05, 0.05, 0.07); }
      if (sfx()) audio.sparkBurst(ev.how === 'clash' ? 1 : 0.7, screenX(ev.x, ev.z));
      break;
    }
    case 'storm': {
      const v = views[ev.p], f = match.f[ev.p];
      const from = tmpV.copy(v.tipWorld.lengthSq() > 0 ? v.tipWorld : v.chestWorld);
      if (v.art.call === 'grid') {
        // his palm hits the roof; the current runs along it to where they stand
        const to = tmpV2.set(ev.x, 0.04, ev.z);
        fx.bolt(tmpV3.copy(from).setY(0.06), to, tmpC.copy(v.hue).lerp(WHITE, 0.5), 0.2, 0.035);
        fx.ring(tmpV3.copy(from).setY(0.03), tmpC, 1.2, 0.25, true, 0.03);
        stage.flash(f.px, 0.3, f.pz, v.hue, 4, 3, 5);
      } else {
        // she points at the sky; a thread of light goes up from her hand
        fx.bolt(from, tmpV2.set(from.x + (Math.random() - 0.5) * 1.5, 16, from.z - 2), tmpC.copy(v.hue).lerp(WHITE, 0.5), 0.22, 0.04);
        stage.lightning(time, 0.5, tmpV3.set(ev.x - cam.cam.position.x, 0, ev.z - cam.cam.position.z));
      }
      if (sfx()) audio.stormCall(screenX(f.px, f.pz));
      if (live) hud.callout(ev.p, (moveOf(f.char, ev.move)?.name ?? 'Stormcall').toUpperCase(), 'storm');
      break;
    }
    case 'stormStrike': {
      const v = views[ev.p];
      const col = tmpC.copy(v.hue).lerp(WHITE, 0.55);
      const ground = tmpV.set(ev.x, 0.05, ev.z);
      if (v.art.call === 'grid') {
        // up out of the roof: three arcs from the grid's edge meeting over its middle
        for (let i = 0; i < 3; i++) {
          const an = (i / 3) * Math.PI * 2 + Math.random();
          fx.bolt(tmpV2.set(ev.x + Math.cos(an) * 0.6, 0.03, ev.z + Math.sin(an) * 0.6), tmpV3.set(ev.x, 1.6 + Math.random() * 0.6, ev.z), col, 0.32, 0.08);
        }
        fx.bolt(ground, tmpV2.set(ev.x, 3.2, ev.z), col, 0.36, 0.12);
      } else {
        fx.bolt(tmpV2.set(ev.x + (Math.random() - 0.5) * 2, 18, ev.z - 3), ground, col, 0.42, 0.16);
        fx.bolt(tmpV2.set(ev.x + (Math.random() - 0.5) * 3, 18, ev.z - 2), tmpV3.set(ev.x, 1.5, ev.z), col, 0.3, 0.07);
      }
      fx.splash(ground, 1.4);
      fx.ring(tmpV2.set(ev.x, 0.03, ev.z), col, 3.2, 0.45, true, 0.04);
      fx.sparkBurst(tmpV2.set(ev.x, 0.4, ev.z), col, true);
      stage.lightning(time, 1.0, tmpV3.set(ev.x - cam.cam.position.x, 0, ev.z - cam.cam.position.z));
      stage.flash(ev.x, 1.5, ev.z, col, 7, 5, 4);
      cam.impact(ground, ev.hit ? 1 : 0.6);
      juice.flash.setRGB(0.05, 0.05, 0.07);
      juice.aberration = Math.max(juice.aberration, 0.01);
      juice.zoom = Math.max(juice.zoom, 0.03);
      if (sfx()) audio.stormStrike(screenX(ev.x, ev.z));
      if (live) touch.haptic(you(ev.p) ? [20, 20, 40] : [40, 30, 80]);
      break;
    }
    case 'burst': {
      // the Light gathers in them: a hard white core, motes drawn in
      const v = views[ev.p];
      const col = tmpC.copy(v.hue).lerp(WHITE, 0.6);
      fx.motes(tmpV.copy(v.chestWorld), col, 36);
      fx.ring(tmpV2.copy(v.chestWorld), col, 0.9, 0.22, false, 0.05);
      stage.flash(v.chestWorld.x, v.chestWorld.y, v.chestWorld.z, col, 3, 2.5, 6);
      juice.zoom = Math.max(juice.zoom, 0.025);
      if (sfx()) audio.burstGather(screenX(match.f[ev.p].px, match.f[ev.p].pz));
      if (live) { hud.callout(ev.p, 'BURST', 'storm'); touch.haptic(you(ev.p) ? [15, 25, 15] : [10]); }
      break;
    }
    case 'burstWave': {
      // and it breaks out: two rings on the roof, one standing, a flare at the core
      const v = views[ev.p];
      const col = tmpC.copy(v.hue).lerp(WHITE, 0.5);
      const at = tmpV.copy(v.chestWorld);
      fx.ring(tmpV2.set(ev.x, 0.04, ev.z), col, 4.2, 0.5, true, 0.06);
      fx.ring(tmpV2.set(ev.x, 0.04, ev.z), col, 2.4, 0.32, true, 0.1);
      fx.ring(at, col, 2.6, 0.35, false, 0.07);
      fx.sparkBurst(at, col, true);
      fx.splash(tmpV2.set(ev.x, 0.05, ev.z), 1.2);
      stage.flash(at.x, at.y, at.z, col, 8, 6, 4);
      cam.impact(at, ev.hit ? 0.9 : 0.5);
      juice.flash.setRGB(0.06, 0.05, 0.04);
      juice.aberration = Math.max(juice.aberration, 0.012);
      if (sfx()) audio.burstWave(ev.hit ? 1 : 0.7, screenX(ev.x, ev.z));
      if (live) touch.haptic(you(ev.p) ? [30, 20, 50] : [50, 30, 60]);
      break;
    }
    case 'whiff': break;
    case 'jump': if (sfx()) audio.whoosh(0.2, screenX(match.f[ev.p].px, match.f[ev.p].pz)); break;
    case 'land': {
      const f = match.f[ev.p];
      views[ev.p].anim.landed(ev.hard);
      fx.splash(tmpV.set(f.px, 0.02, f.pz), ev.hard ? 0.8 : 0.3);
      ripple(f.px, f.pz, ev.hard ? 1.2 : 0.7);
      if (sfx()) audio.land(ev.hard, screenX(f.px, f.pz));
      if (ev.hard) cam.shake(0.15);
      break;
    }
    case 'dash': {
      const f = match.f[ev.p];
      fx.puff(tmpV.set(f.px, 0.05, f.pz), views[ev.p].hue, 10);
      fx.splash(tmpV.set(f.px, 0.02, f.pz), 0.15);
      ripple(f.px, f.pz, 0.5);
      if (sfx()) audio.whoosh(0.3, screenX(f.px, f.pz));
      break;
    }
    case 'slip': {
      const f = match.f[ev.p];
      fx.puff(tmpV.set(f.px, 0.05, f.pz), views[ev.p].hue, 8);
      ripple(f.px, f.pz, 0.45);
      if (sfx()) audio.whoosh(0.25, screenX(f.px, f.pz));
      break;
    }
    case 'grab': if (sfx()) audio.grab(screenX(match.f[ev.a].px, match.f[ev.a].pz)); break;
    case 'tech': {
      fx.block(tmpV.set(ev.x, ev.y, ev.z), tmpV2.set(0, 1, 0), 0.8);
      if (sfx()) audio.block(0.9, screenX(ev.x, ev.z));
      if (live) hud.callout(ev.d, 'BREAK', 'tech');
      break;
    }
    case 'throw': {
      fx.splash(tmpV.set(ev.x, 0.02, ev.z), 1);
      ripple(ev.x, ev.z, 1.4);
      stage.flash(ev.x, 0.5, ev.z, views[ev.a].hue, 4, 3, 4);
      cam.impact(tmpV.set(ev.x, ev.y, ev.z), 0.8);
      if (sfx()) { audio.impact(0.9, LV.MID, false, screenX(ev.x, ev.z)); audio.land(true, screenX(ev.x, ev.z)); }
      if (live && you(ev.d)) touch.haptic(50);
      break;
    }
    case 'knockdown': {
      const f = match.f[ev.p];
      fx.splash(tmpV.set(f.px, 0.02, f.pz), 0.9);
      ripple(f.px, f.pz, 1.4);
      // the back meets the floor: a flat ring of their own light runs out across it, a thump through the camera and
      // a few motes knocked up off them
      fx.ring(tmpV.set(f.px, 0.03, f.pz), tmpC.copy(views[ev.p].hue).lerp(WHITE, 0.35), 1.5, 0.4, true, 0.05);
      fx.motes(tmpV2.set(f.px, 0.25, f.pz), views[ev.p].hue, 14);
      cam.impact(tmpV.set(f.px, 0.2, f.pz), 0.35);
      break;
    }
    case 'wall': break;
    case 'ko': {
      const v = views[ev.p];
      fx.motes(v.chestWorld, v.hue, 70);
      fx.shatter(v.chestWorld, tmpV2.set(0, 0.5, 0), 20);
      fx.ring(tmpV.set(ev.x, ev.y, ev.z), WHITE, 2.4, 0.6, false, 0.022);
      stage.flash(ev.x, ev.y, ev.z, v.hue, 7, 5, 2.4); // a burst of her own light on the roof, not a white-out
      juice.flash.setRGB(0.08, 0.08, 0.1);
      juice.aberration = 0.014;
      juice.zoom = 0.05;
      juice.satTarget = 0.35;
      cam.impact(tmpV.set(ev.x, ev.y, ev.z), 1);
      cam.ko();
      // the beat: the world stops dead for a moment on the blow (an ink frame, the sound gone), then slow motion that
      // eases back to time rather than stepping
      beat.hold = live ? 0.16 : 0.08;
      if (live) inkFrame(2, 1, v.hue);
      audio.ko(screenX(ev.x, ev.z));
      if (live) { hud.announce('K.O.', '', 'ko', 2); audio.sting('ko'); if (you(ev.p)) touch.haptic([80, 40, 140]); else touch.haptic([30, 30, 60]); }
      break;
    }
    case 'round': {
      juice.satTarget = 1;
      if (live) {
        const final = match.wins[0] === match.cfg.roundsToWin - 1 && match.wins[1] === match.cfg.roundsToWin - 1;
        hud.announce(final ? 'FINAL ROUND' : `ROUND ${ev.n}`, '', 'round', 1.3);
        audio.sting('round');
        cam.mode = 'intro';
      }
      break;
    }
    case 'fight':
      if (live) { hud.announce(trial ? 'GO' : 'FIGHT', '', 'fight', 0.7); audio.sting('fight'); }
      if (trial) trial.base = -1; // trialStep puts them in place on the next frame
      cam.mode = mode === 'title' ? 'title' : 'fight';
      break;
    case 'timeup': if (live) { hud.announce('TIME', '', 'time', 1.6); audio.sting('time'); } break;
    case 'roundEnd': if (live && ev.perfect) { hud.announce('PERFECT', '', 'perfect', 1.8); audio.sting('perfect'); } break;
    case 'matchEnd': {
      if (!live) break;
      const won = ev.winner === 2 ? null : ev.winner === 0;
      hud.announce(won === null ? 'DRAW' : won ? 'YOU WIN' : 'YOU LOSE', '', won ? 'win' : 'lose', 2.4);
      audio.sting(won ? 'win' : 'lose');
      resultsAt = time + 2.6;
      break;
    }
  }
}

// ------------------------------------------------------------------ the frame
const SIM_DT = 1 / 60;
/** the pace of a fight: the sim keeps its 60 frames a second of game time, fed at this share of real time (and the
 *  bodies, effects and camera with it). Steady is the default: room to see a strike coming, to move round them and
 *  pick a moment; quick is the original speed. Determinism, frame data and replays are untouched. */
function pace(): number { return settings.pace === 'quick' ? 1 : 0.82; }
const FIXED = params.has('fixed');
const rimFrom = new THREE.Vector3();
// (kept between frames: the frame allocates nothing it can avoid, so the collector has nothing to pause for)
const fpBuf = [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }];
const inkBuf: THREE.Object3D[] = [];
const perfEl = params.has('perf') ? Object.assign(document.createElement('pre'), { className: 'perf' }) : null;
if (perfEl) app.append(perfEl);
let fpsAcc = 0, fpsN = 0, fps = 60;

// Frame pacing (render/pacing.ts): each frame advances by the display's own beat, not by rAF's jittery gap; a phone
// on a 90/120 Hz panel draws an even 60 on every other refresh where the panel divides evenly (half the GPU's heat;
// ?fps=0 lifts the cap, ?fps=N sets one); and the scene's resolution follows the frame time (dynamic resolution),
// stepping the quality down a notch at a time when a phone heats up.
const fpsParam = params.get('fps');
const pacer = new FramePacer(fpsParam !== null ? Number(fpsParam) || 0 : device.handheld ? 60 : 0);
const dynRes = new DynRes({ min: tier.tier === 'lite' ? 0.7 : 0.6 });
const dynOn = !FIXED && !params.has('nodrs');
let renderScale = 1;
let qualityNotch = 0;
let cpuMs = 0;

let manual = false; // debug: frames are drawn only when __sl.tick() asks (pose reviews, frame by frame)
let gapTick = 0;
/** the open space on the title between the logo's column and the menu, as fractions of the screen's width */
function measureTitleGap(): void {
  const l = menus.title.querySelector('.title-left')?.getBoundingClientRect();
  const r = menus.title.querySelector('.title-menu')?.getBoundingClientRect();
  const logo = menus.title.querySelector('.title-left .logo')?.getBoundingClientRect();
  const top = Math.min(logo?.top ?? innerHeight, r?.top ?? innerHeight) / innerHeight;
  if (!l || !r || !l.width || !r.width || r.left <= l.right) { cam.titleGap = { center: 0.5, width: 1, top }; return; }
  const W = innerWidth;
  cam.titleGap = { center: (l.right + r.left) / 2 / W, width: (r.left - l.right) / W, top };
}
let rotateLive = false; // the upright-phone card lets the title's sparring show through
function frame(now: number): void {
  requestAnimationFrame(frame);
  if (manual) return;
  if (!FIXED && !pacer.shouldDraw(now)) return;
  const t0 = performance.now();
  const dt = FIXED ? 1 / 60 : pacer.frame(now);
  const live = mode === 'title';
  if (live !== rotateLive) { rotateLive = live; menus.rotate.classList.toggle('live', live); }
  touch.keyHints = hud.device === 'keys';
  if (live && ++gapTick % 30 === 1) measureTitleGap();
  draw(now, dt);
  if (FIXED) return;
  // the frame's own cost (our code and the draw calls' submission; the GPU's share shows in the gap between frames)
  const work = (performance.now() - t0) / 1000;
  cpuMs += (work * 1000 - cpuMs) * 0.1;
  if (dynOn && (mode === 'fight' || mode === 'training' || mode === 'sky' || mode === 'title')) {
    const act = dynRes.update(dt, work, pacer.target);
    if (act?.kind === 'scale') { renderScale = act.scale; sizeTargets(); }
    else if (act?.kind === 'stepDown') stepQualityDown();
  } else dynRes.settle(2);
}

/** a phone that has heated up: one notch of quality down (the reflection's resolution, then the bloom's widest
 *  level, then the scene's multisampling), each also letting the resolution go a little lower */
function stepQualityDown(): void {
  qualityNotch++;
  if (qualityNotch === 1) {
    for (const st of [roof, lake]) if (st?.reflection) st.reflection.scale *= 0.6;
  } else if (qualityNotch === 2) post.setBloomMips(post.mips.length - 1);
  else if (qualityNotch === 3 && tier.msaa > 2) post.setMsaa(2);
  dynRes.opts.min = Math.max(0.5, dynRes.opts.min - 0.05);
  sizeTargets();
}

function draw(now: number, dt: number): void {
  last = now;
  time += dt;
  if (mode === 'loading' || !stage || !fx) return;
  renderer.info.reset();
  if (skyMode?.active && (mode === 'sky' || (mode === 'paused' && pausedFrom === 'sky') || mode === 'results')) {
    skyMode.draw(dt, mode === 'sky');
    touch.draw(dt);
    fpsAcc += dt; fpsN++;
    if (fpsAcc >= 0.5) { fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0; }
    return;
  }
  const running = mode !== 'paused';
  if (running && !simHold) {
    // slow motion on the last hit of a round (the sim keeps its own 60 Hz; we just feed it slower)
    const want = beat.hold > 0 ? 0 : match.slowmo > 0 ? 0.28 : match.phase === PH.KO ? 0.6 : slowT > 0 ? 0.45 : 1;
    // into a stop or a slow at once (the blow is the cut); out of it eased, over about a fifth of a second
    beat.scale = want < beat.scale ? want : beat.scale + (want - beat.scale) * Math.min(1, dt * 5);
    const scale = beat.scale * (mode === 'title' ? 1 : pace());
    if (slowT > 0) slowT -= dt;
    if (beat.hold > 0) beat.hold -= dt;
    acc += dt * scale;
    let n = 0;
    while (acc >= SIM_DT && n < 6) {
      simStep(now - (acc - SIM_DT) * 1000);
      acc -= SIM_DT;
      n++;
    }
    if (n === 6) acc = 0;
  }
  const alpha = running ? acc / SIM_DT : 1;
  const m = match;
  const vdt = running ? dt * (m.slowmo > 0 ? 0.4 : 1) * (mode === 'title' ? 1 : pace()) : 0;
  for (const v of views) v.update(vdt, time, m, m.f[v.id], m.f[1 - v.id], alpha, cam.cam);
  if (views.length === 2) FighterView.separate(views[0], views[1], m, vdt);
  for (const p of powers) p.update(vdt, time, m, m.f[p.id], alpha, cam.cam, fx, stage);
  // the camera
  const koIdx = m.f[0].st === ST.KO ? 0 : m.f[1].st === ST.KO ? 1 : -1;
  if (mode !== 'title' && cam.mode !== 'pinned') {
    if (m.phase === PH.KO && koIdx >= 0) cam.mode = 'ko';
    else if (m.phase === PH.INTRO) cam.mode = 'intro';
    else if (cam.mode !== 'intro' || m.phase === PH.FIGHT) cam.mode = 'fight';
  }
  for (let i = 0; i < views.length; i++) { const p = fpBuf[i]; p.x = views[i].root.position.x; p.y = m.f[i].py; p.z = views[i].root.position.z; }
  const fp = views.length === 2 ? fpBuf : fpBuf.slice(0, views.length);
  cam.update(vdt || dt * 0.2, m, fp, koIdx >= 0 ? views[koIdx].chestWorld : null);
  // shadows under the bodies and the feet
  views.forEach((v, i) => {
    const f = m.f[i];
    const lift = Math.min(1, f.py / 1.5);
    stage!.setBlob(i, v.root.position.x, v.root.position.z, 0.5 + lift * 0.3, 0.6 * (1 - lift * 0.8));
    v.feetWorld.forEach((p, k) => {
      stage!.setBlob(2 + i * 2 + k, p.x, p.z, 0.15, 0.55 * Math.max(0, 1 - p.y * 3));
      // a foot coming down puts a ring on the water
      const j = i * 2 + k;
      if (footY[j] > 0.035 && p.y <= 0.02) ripple(p.x, p.z, 0.25 + Math.min(0.5, (footY[j] - 0.035) * 4));
      footY[j] = p.y;
    });
  });
  // the rim light sits behind the pair as the camera sees it
  const mx = (fp[0].x + fp[1].x) / 2, mz = (fp[0].z + fp[1].z) / 2;
  const cdx = mx - cam.cam.position.x, cdz = mz - cam.cam.position.z, cl = Math.hypot(cdx, cdz) || 1;
  rimFrom.set(mx + (cdx / cl) * 5, 4.2, mz + (cdz / cl) * 5);
  stage.update(dt, time, cam.cam, rimFrom);
  fx.update(vdt, cam.cam);
  // post: the impact's flash, aberration and zoom blur, the KO's drained colour
  const k = Math.min(1, dt * 9);
  juice.flash.multiplyScalar(1 - k);
  juice.aberration *= 1 - Math.min(1, dt * 6);
  juice.zoom *= 1 - Math.min(1, dt * 10);
  if (m.phase !== PH.KO && m.phase !== PH.ROUND_END) juice.satTarget = 1;
  if (superT > 0) { superT -= dt; juice.satTarget = 0.3; }
  juice.sat += (juice.satTarget - juice.sat) * Math.min(1, dt * (superT > 0 ? 14 : 3));
  // Kindled: the Light arcs off a fighter whose meter is full
  if (m.phase === PH.FIGHT) views.forEach((v, i) => {
    if (m.f[i].meter >= 300 && v.ghost < 0.5 && Math.random() < vdt * 9) fx!.arc(v.randomPoint(tmpV), tmpC.copy(v.hue));
  });
  post.fx.flash.copy(juice.flash);
  post.fx.aberration = juice.aberration;
  post.fx.zoomBlur = juice.zoom * cam.calm;
  post.fx.sat = juice.sat;
  post.fx.exposure = juice.exposure;
  // an ink frame lasts whole drawn frames, not time, so it is the same one or two frames at any frame rate
  post.fx.ink = beat.ink > 0 ? beat.inkPeak : 0;
  post.fx.inkHue.copy(beat.inkHue);
  if (beat.ink > 0) beat.ink--;
  // the zoom blur centres on the camera's punch target
  const c = cam.cam;
  tmpV.copy(views[0].chestWorld).lerp(views[1].chestWorld, 0.5).project(c);
  post.fx.center.set(tmpV.x * 0.5 + 0.5, tmpV.y * 0.5 + 0.5);
  // the music leans in when it's close
  const hpMin = Math.min(m.f[0].hp / ROSTER[m.f[0].char].hp, m.f[1].hp / ROSTER[m.f[1].char].hp);
  audio.setIntensity(mode === 'title' ? 0.25 : 0.3 + (1 - hpMin) * 0.6 + (m.timer < 15 * 60 ? 0.2 : 0));
  audio.tick();
  // draw
  inkBuf.length = 0;
  for (const v of views) inkBuf.push(v.glyph, v.outline);
  stage.renderReflection(renderer, scene, c, inkBuf); // (the ink lines don't show in a blurred reflection)
  post.render(scene, c, time);
  if (mode === 'fight' || mode === 'training' || mode === 'paused') {
    // the callouts and combo counts hang by each fighter's head, where the eye already is
    for (let i = 0; i < 2; i++) {
      tmpV.copy(views[i].chestWorld).setY(views[i].chestWorld.y + 0.62).project(c);
      hud.anchor(i, (tmpV.x * 0.5 + 0.5) * innerWidth, (1 - (tmpV.y * 0.5 + 0.5)) * innerHeight, tmpV.z < 1);
    }
    hud.update(dt, m);
    if (mode === 'training') drill.update(dt, m);
  }
  touch.draw(dt);
  if (resultsAt > 0 && time >= resultsAt && mode === 'fight') {
    resultsAt = -1;
    mode = 'results';
    touch.enabled = false;
    hud.show(false);
    results();
  }
  fpsAcc += dt; fpsN++;
  if (fpsAcc >= 0.5) { fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0; }
  if (perfEl) {
    const i = renderer.info;
    perfEl.textContent = `${tier.tier} ${fps.toFixed(0)} fps (${Math.round(1 / pacer.refresh)} Hz /${pacer.interval})  cpu ${cpuMs.toFixed(1)} ms  calls ${i.render.calls}  tris ${(i.render.triangles / 1000).toFixed(1)}k\ndpr ${tier.pixelRatio} x${renderScale.toFixed(2)}  load ${dynRes.load.toFixed(2)}  notch ${qualityNotch}\n${device.gpu}`;
  }
}

// ------------------------------------------------------------------ results
/** the match is over: what it earned (src/meta/profile.ts), and the results screen that pays it out */
function results(): void {
  const m = match;
  const won = m.winner === 2 ? null : m.winner === 0;
  const s = summary?.finish() ?? null;
  let award: Award | null = null;
  if (s && climb) {
    climb = finishBout(climb, { won: !!won, hpLeft: won ? m.f[0].hp / ROSTER[m.f[0].char].hp : 0, perfectRounds: s.perfectRounds, style: s.style, seconds: s.seconds });
  }
  if (s) {
    const r = awardMatch(profile, s, today(), climb ?? undefined);
    setProfile(r.profile);
    award = r.award;
  }
  const rows: [string, string][] = [
    ['hits landed', String(stats.hits[0])],
    ['best combo', s && s.maxCombo >= 2 ? String(s.maxCombo) : '–'],
    ['best grade', s && s.bestGrade >= 0 ? GRADES[s.bestGrade] : '–'],
    ['counters · punishes', s ? `${s.counters} · ${s.punishes}` : '–'],
    ['perfect guards', s ? String(s.perfects) : '–'],
  ];
  if (climb) {
    const fmt = (n: number) => n.toLocaleString('en-US');
    const best = profile.fighters[ROSTER[climb.fighter].id]?.climbBest ?? 0;
    if (!climb.over) {
      const nb = CLIMB[climb.bout];
      menus.showResults({ won: true, title: 'BOUT CLEARED', sub: `Next: ${boutName(climb.fighter, nb)} · bot ${nb.level}`, note: `RUN ${fmt(climb.score)}`, stats: rows, award,
        buttons: [[`BOUT ${climb.bout + 1}`, 'next-bout', true], ['TITLE', 'quit']] });
    } else if (climb.cleared) {
      menus.showResults({ won: true, title: 'CLIMB CLEARED', sub: `Run ${fmt(climb.score)}${climb.score >= best ? ' · your best' : ` · best ${fmt(best)}`}`, stats: rows, award,
        buttons: [['CLIMB AGAIN', 'climb', true], ['TITLE', 'quit']] });
    } else {
      menus.showResults({ won: false, title: 'RUN OVER', sub: `Fell at bout ${climb.bout + 1} of ${CLIMB.length} · run ${fmt(climb.score)}`, note: best ? `BEST ${fmt(best)}` : '', stats: rows, award,
        buttons: [['TRY AGAIN', 'climb', true], ['TITLE', 'quit']] });
    }
    return;
  }
  menus.showResults({
    won, sub: won ? (settings.level < 5 ? `Try bot level ${settings.level + 1}?` : 'Champion level, beaten.') : `Bot level ${settings.level}`, stats: rows, award,
    buttons: [['REMATCH', 'restart', true], ['TITLE', 'quit']],
  });
}

// ------------------------------------------------------------------ size
function resize(): void {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  canvas.style.width = w + 'px';
  canvas.style.height = h + 'px';
  sizeTargets();
  dynRes.settle(4);
  pacer.resync();
  cam.setAspect(w / h);
  skyMode?.resize(w, h);
  resizeCel(h);
  touch.resize();
}
/** the offscreen targets at the canvas's size times the dynamic resolution scale (the composite stretches them back
 *  over the canvas; the HUD is DOM and stays sharp) */
function sizeTargets(): void {
  const k = tier.pixelRatio * renderScale;
  const pw = Math.max(64, Math.round(innerWidth * k)), ph = Math.max(64, Math.round(innerHeight * k));
  post.setSize(pw, ph);
  roof?.setSize(pw, ph); lake?.setSize(pw, ph);
}
addEventListener('resize', resize);
resize();

// ------------------------------------------------------------------ debugging and tests
declare global { interface Window { __sl: unknown } }
window.__sl = {
  get match() { return match; },
  get mode() { return mode; },
  tier: tier.tier, device,
  hash: () => hashMatch(match),
  /** run the sim n frames as fast as possible (tests and screenshots) */
  fastForward(n: number) { for (let i = 0; i < n; i++) simStep(performance.now()); },
  /** a match (fighters by roster index: [player 1, player 2]; the settings' pick when left out) */
  start: (training = false, chars?: [number, number]) => startMatch(training, chars),
  /** progression: the profile, a run of the Climb, a combo trial and its SHOW ME */
  get profile() { return profile; },
  get climb() { return climb; },
  get trial() { return trial ? { id: trial.def.id, done: trial.tracker.done, complete: trial.tracker.complete, demo: trial.demo, cleared: trial.cleared } : null; },
  climbStart: () => startClimb(),
  trialStart: (id: string) => startTrial(id),
  showMe: () => showMe(),
  bots: (a: number, b: number) => { bots = [a ? new Bot(0, a, seed) : null, b ? new Bot(1, b, seed + 1) : null]; },
  stats: () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, fps, textures: renderer.info.memory.textures, geometries: renderer.info.memory.geometries }),
  freezeCamera: () => { cam.mode = 'fight'; },
  hold: (on: boolean) => { simHold = on; },
  get fx() { return fx; },
  /** SKYBREAK: start it, its match, its bots for both sides */
  sky: {
    start: () => startSky(),
    get m() { return skyMode?.m; },
  },
  get views() { return views; },
  get stage() { return stage; },
  get hud() { return hud; },
  get events() { return eventLog; },
  /** determinism check: a headless bot match from a seed, its final state hash (compare with Node) */
  selfPlayHash: (seed: number, a: number, b: number, frames: number) => {
    const r = selfPlay(seed, [a, b], { maxFrames: frames });
    return hashMatch(r.m);
  },
  fxTest() {
    if (!fx) return;
    const at = new THREE.Vector3(0, 1.3, 0);
    fx.hit(at, new THREE.Vector3(1, 0.1, 0), LEVEL_COLOR[LV.MID], 1, true);
    stage?.flash(0, 1.3, 0, LEVEL_COLOR[LV.MID], 6, 5, 6);
  },
  /** step until something happens (a hit, a block, a KO): for screenshots of the moment */
  until(kind: string, max = 3000) {
    for (let i = 0; i < max; i++) { simStep(performance.now()); if (match.events.some((e) => e.t === kind)) return i + 1; }
    return -1;
  },
  setTime: (t: number) => { time = t; },
  /** pose reviews: queue player 1's inputs (one per sim frame), draw frames by hand, pin the camera */
  script: (inputs: Partial<FrameInput>[]) => { script.push(...inputs); },
  encodeStrike: (c: StrikeCmd) => encodeStrike(c),
  manual: (on: boolean) => { manual = on; },
  tick: (n = 1) => { for (let i = 0; i < n; i++) { last = performance.now(); draw(last, 1 / 60); } },
  /** frame pacing and dynamic resolution, as they stand */
  get pacing() { return { hz: Math.round(1 / pacer.refresh), interval: pacer.interval, scale: renderScale, load: dynRes.load, notch: qualityNotch }; },
  pin(pos: [number, number, number], at: [number, number, number], fov = 30) {
    cam.mode = 'pinned';
    cam.cam.position.set(...pos); cam.cam.lookAt(...at); cam.cam.fov = fov; cam.cam.updateProjectionMatrix();
  },
  /** look tuning: exposure, bloom, vignette, grain, environment intensity, sky brightness */
  look(o: { exp?: number; bloom?: number; vig?: number; grain?: number; env?: number; sky?: number; floor?: number; thr?: number }) {
    if (o.exp !== undefined) juice.exposure = o.exp;
    const u = post.comp.uniforms;
    if (o.bloom !== undefined) u.uBloom.value = o.bloom;
    if (o.vig !== undefined) u.uVignette.value = o.vig;
    if (o.grain !== undefined) u.uGrain.value = o.grain;
    if (o.env !== undefined) scene.environmentIntensity = o.env;
    if (o.sky !== undefined && stage) (stage.sky.material as THREE.ShaderMaterial).uniforms.uBright.value = o.sky;
    if (o.floor !== undefined && stage) stage.arenaMat.uniforms.uGain.value = o.floor;
  },
};

requestAnimationFrame(frame);
load().catch((e) => {
  console.error(e);
  menus.setLoading(0, 'Could not load the game: ' + (e instanceof Error ? e.message : String(e)));
});
