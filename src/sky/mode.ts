// SKYBREAK, the mode: runs the sky's sim at 60 Hz with interpolated drawing (like the ground fight's shell), puts the
// fighters' bodies in the sky, and turns what happens into light, sound, camera and HUD. It borrows the game's renderer,
// post, sound, sparks, HUD, touch layer and fighter views, and gives them back when it ends.
import * as THREE from 'three';
import type { FighterView } from '../render/fighter';
import type { FX } from '../render/fx';
import type { Post } from '../render/post';
import type { TierCfg } from '../render/device';
import type { Audio } from '../audio/audio';
import type { Hud } from '../ui/hud';
import type { TouchControls } from '../ui/touch';
import { setCelLight } from '../render/cel';
import { ROSTER } from '../fighters';
import { createMatch, defaultConfig, TUNE } from '../sim/match';
import { PH, ST, type Match } from '../sim/types';
import { SkyArena } from './arena';
import { SkyBody } from './body';
import { SkyBot } from './bot';
import { SkyCam } from './camera';
import { SkyFX, registerBeamMoves } from './fx';
import { SkyControls } from './input';
import { SKY, SKY_MOVES, sky, skyDef } from './moves';
import { createSkyMatch, defaultSkyConfig, stepSky } from './sim';
import { SPH, SST, type SkyEvent, type SkyMatch } from './types';

export interface SkyDeps {
  renderer: THREE.WebGLRenderer; scene: THREE.Scene; post: Post; audio: Audio; fx: FX; hud: Hud; touch: TouchControls; tier: TierCfg;
  /** every fighter view, [slot][roster index] */
  views: () => FighterView[][];
  /** the ground's stage and fighters out of the way, and back */
  hideGround: () => void; restoreGround: () => void;
  /** the colours the two wear */
  hues: (chars: [number, number]) => [THREE.Color, THREE.Color];
  results: (o: { won: boolean | null; sub: string; stats: [string, string][] }) => void;
  haptic: (ms: number | number[]) => void;
  /** the fight's pace: the share of real time the sim and the bodies run at (main.ts PACE) */
  pace?: () => number;
}

const SIM_DT = 1 / 60;
const NAMES: Record<string, string> = {
  blastaway: 'BLASTAWAY', launcher: 'SKYWARD', spike: 'METEOR DROP', crusher: 'GUARD CRUSHER', throw: 'SKY THROW',
  comet: 'COMET DIVE', cage: 'GRID CAGE', dawnline: 'DAWNLINE', stormbow: 'STORMBOW VOLLEY', burstrush: 'BURST RUSH',
};

export class SkyMode {
  arena: SkyArena | null = null;
  private env: THREE.Texture | null = null;
  m: SkyMatch = createSkyMatch(defaultSkyConfig(1));
  private bodies: SkyBody[] = [];
  private bots: (SkyBot | null)[] = [null, null];
  cam: SkyCam;
  private skyfx = new SkyFX();
  controls = new SkyControls();
  private hm: Match = createMatch(defaultConfig(1, [0, 1]));
  private acc = 0;
  active = false;
  private chars: [number, number] = [1, 0];
  private level = 3;
  private training = false;
  private resultsAt = -1;
  private seed = (Date.now() & 0xffff) | 1;
  private juice = { flash: new THREE.Color(), aberration: 0, zoom: 0, sat: 1, satTarget: 1 };
  private beamCam = { who: -1, t: 0 };
  private rimFrom = new THREE.Vector3();
  private savedFog: THREE.Fog | THREE.FogExp2 | null = null;
  private savedEnv: THREE.Texture | null = null;
  private savedEnvI = 1;
  private ui: { root: HTMLElement; reticle: HTMLElement; arrow: HTMLElement; dist: HTMLElement; clash: HTMLElement; clashBar: HTMLElement; charge: HTMLButtonElement; burst: HTMLButtonElement } | null = null;
  private prevHandlers: { ev: TouchControls['onEvents']; power: Hud['onPower']; sup: Hud['onSuper'] } | null = null;
  private time = 0;
  private stats = { hits: [0, 0], maxCombo: [0, 0], chases: [0, 0], crashes: [0, 0], beams: [0, 0], after: [0, 0] };

  constructor(private d: SkyDeps) {
    this.cam = new SkyCam(innerWidth / innerHeight);
    registerBeamMoves([sky('dawnline'), sky('stormbow')]);
  }

  // ---------------------------------------------------------------- start and stop
  /** build the arena once, the first time it's needed (and compile its shaders) */
  private ensureArena(): void {
    if (this.arena) return;
    this.arena = new SkyArena(this.d.tier);
    this.arena.group.visible = false;
    this.d.scene.add(this.arena.group, this.skyfx.group);
    this.env = this.arena.envMap(this.d.renderer);
    this.arena.lake.onThunder = (delay, power) => this.d.audio.thunder(power, delay);
    this.buildUI();
  }

  /** at load: build the arena hidden and compile its shaders, and the fighters' under its haze, so the first flight
   *  doesn't stall on the GPU */
  async warm(cam: THREE.Camera): Promise<void> {
    this.ensureArena();
    const d = this.d, fog = d.scene.fog;
    this.arena!.group.visible = true;
    this.skyfx.group.visible = true;
    this.skyfx.group.traverse((o) => { o.userData.slWas = o.visible; o.visible = true; });
    d.scene.fog = new THREE.FogExp2(this.arena!.haze, 0.0068);
    try { await d.renderer.compileAsync(d.scene, cam); } catch { /* compiled on first use instead */ }
    d.scene.fog = fog;
    this.skyfx.group.traverse((o) => { o.visible = o.userData.slWas !== false; });
    this.skyfx.hideAll();
    this.arena!.group.visible = false;
    this.skyfx.group.visible = false;
  }

  start(chars: [number, number], level: number, training = false): void {
    this.ensureArena();
    if (this.active) this.stopBodies();
    this.chars = chars; this.level = level; this.training = training;
    const d = this.d;
    d.hideGround();
    this.arena!.group.visible = true;
    this.skyfx.group.visible = true;
    if (!this.active) {
      this.savedFog = d.scene.fog as THREE.Fog | THREE.FogExp2 | null;
      this.savedEnv = d.scene.environment; this.savedEnvI = d.scene.environmentIntensity;
    }
    d.scene.fog = new THREE.FogExp2(this.arena!.haze, 0.0068);
    d.scene.environment = this.env; d.scene.environmentIntensity = 0.85;
    setCelLight('sky');
    d.audio.setPlace('lake');
    // the bodies
    const views = d.views();
    const hues = d.hues(chars);
    this.bodies = [0, 1].map((slot) => {
      const v = views[slot][chars[slot]];
      v.setHue(hues[slot]);
      for (const o of v.objects()) o.visible = true;
      v.root.visible = true;
      const b = new SkyBody(v, slot);
      b.attach(d.scene, chars[slot]);
      return b;
    });
    // a strike stops at the body it meets, in the air as on the ground (FighterView.contact)
    for (const row of views) for (const v of row) v.opp = null;
    const pair = [views[0][chars[0]], views[1][chars[1]]];
    pair[0].opp = pair[1]; pair[1].opp = pair[0];
    this.skyfx.setHues(hues[0], hues[1]);
    this.newMatch();
    // the HUD and the thumbs
    d.hud.setNames(ROSTER[chars[0]].name, `${ROSTER[chars[1]].name} · ${training ? 'DUMMY' : 'BOT ' + level}`);
    d.hud.clearCoach();
    d.hud.coaching = true;
    d.hud.show(true);
    d.hud.root.classList.add('sky');
    (d.hud.boltBtn.querySelector('span') as HTMLElement).textContent = NAMES[skyDef(chars[0]).beam] ?? 'BEAM';
    this.ui!.root.classList.add('on');
    if (!this.prevHandlers) {
      this.prevHandlers = { ev: d.touch.onEvents, power: d.hud.onPower, sup: d.hud.onSuper };
      d.touch.onEvents = (evs) => this.controls.gestures(evs);
      d.hud.onPower = (which) => this.power(which);
      d.hud.onSuper = () => this.controls.power(0);
    }
    d.touch.enabled = true;
    d.touch.hints = 1;
    d.touch.skyHints = true;
    this.controls.clear();
    this.active = true;
    this.cam.reset();
    d.audio.music(true);
    this.coach();
  }

  private newMatch(): void {
    this.seed = (this.seed * 1103515245 + 12345) & 0x7fffffff;
    const cfg = defaultSkyConfig(this.seed || 1, this.chars);
    if (this.training) { cfg.training = true; cfg.roundFrames = 99 * 60; }
    this.m = createSkyMatch(cfg);
    this.bots = [null, this.training ? null : new SkyBot(1, this.level, this.seed)];
    this.bodies.forEach((b, i) => b.snap(this.m.f[i]));
    this.acc = 0; this.resultsAt = -1;
    this.stats = { hits: [0, 0], maxCombo: [0, 0], chases: [0, 0], crashes: [0, 0], beams: [0, 0], after: [0, 0] };
    this.skyfx.hideAll();
    this.cam.reset();
    this.d.hud.announce('ROUND 1', 'AZURE REACH', 'round', 1.3);
  }

  restart(): void { this.newMatch(); this.d.touch.enabled = true; }

  private stopBodies(): void {
    for (const b of this.bodies) b.detach(this.d.scene);
    this.bodies = [];
  }

  stop(): void {
    if (!this.active) return;
    const d = this.d;
    this.stopBodies();
    this.arena!.group.visible = false;
    this.skyfx.hideAll();
    this.skyfx.group.visible = false;
    d.scene.fog = this.savedFog; d.scene.environment = this.savedEnv; d.scene.environmentIntensity = this.savedEnvI;
    d.hud.root.classList.remove('sky');
    (d.hud.boltBtn.querySelector('span') as HTMLElement).textContent = 'STRIKELIGHT';
    for (const [b, l] of [[d.hud.sparkBtn, 'SPARK'], [d.hud.stormBtn, 'STORM']] as const) b.querySelector('span')!.textContent = l;
    this.ui!.root.classList.remove('on');
    if (this.prevHandlers) { d.touch.onEvents = this.prevHandlers.ev; d.hud.onPower = this.prevHandlers.power; d.hud.onSuper = this.prevHandlers.sup; this.prevHandlers = null; }
    d.touch.skyHints = false;
    d.post.fx.sat = 1; d.post.fx.flash.set(0, 0, 0); d.post.fx.aberration = 0; d.post.fx.zoomBlur = 0;
    this.active = false;
    d.restoreGround();
  }

  /** a power button: under a combo with two cells it's a Burst; otherwise the blast, the special */
  private power(which: number): void {
    const f = this.m.f[0];
    const hurt = f.st === SST.HITSTUN || f.st === SST.TUMBLE || f.st === SST.BLOCKSTUN || f.st === SST.TRAPPED || f.st === SST.GUARDBREAK;
    if (hurt && f.light >= SKY.burstCost) this.controls.doBurst();
    else this.controls.power(which);
  }

  keydown(code: string, t: number, repeat: boolean): boolean { return this.controls.keydown(code, t, repeat); }
  keyup(code: string): void { this.controls.keyup(code); }
  resize(w: number, h: number): void { this.cam.setAspect(w / h); this.controls.stickR = this.d.touch.stickR = Math.max(40, Math.min(70, h * 0.13)); this.arena?.lake.setSize(Math.round(w * this.d.tier.pixelRatio), Math.round(h * this.d.tier.pixelRatio)); }

  // ---------------------------------------------------------------- the frame
  /** returns true once the match is over and its results have been shown */
  draw(dt: number, running: boolean): boolean {
    if (!this.active || !this.arena) return false;
    const d = this.d, m = this.m;
    this.time += dt;
    const time = this.time;
    if (running) {
      const scale = (m.slowmo > 0 ? 0.3 : m.phase === SPH.KO ? 0.6 : 1) * (d.pace ? d.pace() : 1);
      this.acc += dt * scale;
      let n = 0;
      while (this.acc >= SIM_DT && n < 6) {
        this.step();
        this.acc -= SIM_DT; n++;
      }
      if (n === 6) this.acc = 0;
    }
    const alpha = running ? this.acc / SIM_DT : 1;
    const vdt = running ? dt * (m.slowmo > 0 ? 0.45 : 1) * (d.pace ? d.pace() : 1) : 0;
    // bodies (each needs the other's position: the first pass places them, the second poses them)
    for (let i = 0; i < 2; i++) this.bodies[i].update(vdt, time, m, m.f[i], m.f[1 - i], this.bodies[1 - i], alpha, this.cam.cam);
    const chests = this.bodies.map((b) => b.pos);
    // the camera
    const f0 = m.f[0], f1 = m.f[1];
    const beamer = [0, 1].find((i) => { const f = m.f[i]; return f.st === SST.ATTACK && f.move >= 0 && SKY_MOVES[f.move].kind === 'beam' && f.moveHit === 0 && f.moveF > 0; }) ?? -1;
    if (m.phase === SPH.INTRO) this.cam.mode = 'intro';
    else if (m.phase === SPH.KO || m.phase === SPH.ROUND_END || m.phase === SPH.MATCH_END) this.cam.mode = 'ko';
    else if (f0.st === SST.CLASH) this.cam.mode = 'clash';
    else if (beamer >= 0 && m.f[beamer].moveF < SKY_MOVES[m.f[beamer].move].startup + 30) this.cam.mode = 'beam';
    else this.cam.mode = 'fight';
    const sub = beamer >= 0 ? beamer : f0.st === SST.KO ? 0 : 1;
    const bf = beamer >= 0 ? m.f[beamer] : null;
    const beamT = bf ? (bf.moveF < SKY_MOVES[bf.move].startup ? bf.moveF / SKY_MOVES[bf.move].startup : 1.2) : 0;
    _face.subVectors(chests[1 - sub], chests[sub]).normalize();
    this.cam.update(vdt || dt * 0.25, chests[0], chests[1], { beamT, subjectPos: chests[sub], subjectFace: _face });
    const c = this.cam.cam;
    // the effects
    this.skyfx.update(vdt, time, m, alpha, chests, this.bodies.map((b) => (b.view.art.super === 'bow' ? b.handWorld : b.view.chestWorld)), this.bodies.map((b) => b.speed), c);
    d.fx.update(vdt, c);
    // the stage: shadows on the water under them, the rim light behind them as the camera sees it
    const lake = this.arena.lake;
    chests.forEach((p, i) => { const h = Math.max(0, p.y - 1); lake.setBlob(i, p.x, p.z, 0.6 + h * 0.08, Math.max(0, 0.55 - h * 0.06)); });
    for (let k = 2; k < 6; k++) lake.setBlob(k, 0, 0, 0, 0);
    const mid = _a.copy(chests[0]).lerp(chests[1], 0.5);
    _b.subVectors(mid, c.position).setY(0).normalize();
    this.rimFrom.copy(mid).addScaledVector(_b, 8).setY(mid.y + 5);
    this.arena.update(dt, time, c, this.rimFrom);
    // the post: flashes, the beam's drained colour
    const j = this.juice, k = Math.min(1, dt * 9);
    j.flash.multiplyScalar(1 - k);
    j.aberration *= 1 - Math.min(1, dt * 6);
    j.zoom *= 1 - Math.min(1, dt * 10);
    j.satTarget = bf && beamT < 1 ? 0.45 : m.phase === SPH.KO ? 0.6 : 1;
    j.sat += (j.satTarget - j.sat) * Math.min(1, dt * 6);
    const pf = d.post.fx;
    pf.flash.copy(j.flash); pf.aberration = j.aberration; pf.zoomBlur = j.zoom; pf.sat = j.sat; pf.exposure = 1;
    _c.copy(chests[1]).project(c);
    pf.center.set(_c.x * 0.5 + 0.5, _c.y * 0.5 + 0.5);
    // flying low and fast throws up spray off the water
    this.bodies.forEach((b, i) => { const p = b.pos; if (p.y < 2.2 && b.speed > 0.25 && m.f[i].st !== SST.VANISH && Math.random() < vdt * 30) { d.fx.splash(_a.set(p.x, 0.05, p.z), 0.35 + b.speed * 0.4); if (Math.random() < 0.3) lake.ripple(p.x, p.z, 0.4); } });
    // Kindled: Light arcs off anyone with all three cells
    if (m.phase === SPH.FIGHT) this.bodies.forEach((b, i) => { if (m.f[i].light >= 300 && Math.random() < vdt * 9) d.fx.arc(b.view.randomPoint(_a), _col.copy(b.view.hue)); });
    const hpMin = Math.min(f0.hp / skyDef(f0.char).hp, f1.hp / skyDef(f1.char).hp);
    d.audio.setIntensity(0.35 + (1 - hpMin) * 0.6 + (f0.st === SST.CLASH ? 0.3 : 0));
    d.audio.tick();
    // draw
    lake.renderReflection(d.renderer, d.scene, c, this.bodies.flatMap((b) => [b.view.glyph, b.view.outline]));
    d.post.render(d.scene, c, time);
    this.hud(dt);
    if (this.resultsAt > 0 && time >= this.resultsAt) { this.resultsAt = -1; this.results(); return true; }
    return false;
  }

  private step(): void {
    const m = this.m;
    this.bodies.forEach((b, i) => b.beforeStep(m.f[i]));
    const a = this.controls.take(this.d.touch.body);
    const b = this.bots[1] ? this.bots[1].think(m) : { mx: 0, my: 0, guard: false, act: 0, strike: 0, charge: false, burst: false };
    stepSky(m, a, b);
    this.bodies.forEach((bd, i) => bd.afterStep(m.f[i]));
    for (const e of m.events) this.onEvent(e);
  }

  // ---------------------------------------------------------------- what happened, made visible and audible
  private pan(x: number, y: number, z: number): number {
    _a.set(x, y, z).project(this.cam.cam);
    return Math.max(-1, Math.min(1, _a.x));
  }
  private onEvent(e: SkyEvent): void {
    const d = this.d, m = this.m, au = d.audio, fx = d.fx, hud = d.hud;
    const hue = (p: number) => this.bodies[p].view.hue;
    const at = (x: number, y: number, z: number) => _e.set(x, y, z);
    const you = (p: number) => p === 0;
    switch (e.t) {
      case 'round': hud.announce(`ROUND ${e.n}`, 'AZURE REACH', 'round', 1.3); au.sting('round'); this.cam.reset(); break;
      case 'fight': hud.announce('FIGHT!', '', 'fight', 0.8); au.sting('fight'); break;
      case 'timeup': hud.announce('TIME', '', 'ko', 1.4); au.sting('time'); break;
      case 'start': {
        const k = SKY_MOVES[e.move];
        const f = m.f[e.p];
        au.whoosh(k.kind === 'smash' || k.kind === 'burst' ? 0.9 : k.kind === 'rush' ? 0.4 : 0.6, this.pan(f.x, f.y, f.z));
        if (NAMES[k.id] && (k.kind === 'special' || k.kind === 'beam' || k.kind === 'burst')) hud.callout(e.p, NAMES[k.id], 'power');
        if (k.kind === 'beam') { this.stats.beams[e.p]++; this.cam.flipSide(); au.superCharge(this.pan(f.x, f.y, f.z)); this.juice.flash.setRGB(0.2, 0.2, 0.25); }
        break;
      }
      case 'close': if (you(e.p)) { this.cam.kick(0.35); this.juice.zoom = Math.max(this.juice.zoom, 0.3); } break;
      case 'dash': { const f = m.f[e.p]; au.whoosh(0.55, this.pan(f.x, f.y, f.z)); if (you(e.p)) { this.cam.kick(0.5); this.juice.zoom = Math.max(this.juice.zoom, 0.35); } fx.puff(_e.set(f.x, f.y - 0.4, f.z), hue(e.p), 6); break; }
      case 'whiff': break;
      case 'hit': {
        const k = SKY_MOVES[e.move];
        const a = m.f[e.a];
        const p = at(e.x, e.y, e.z);
        _b.set(e.x - a.x, e.y - a.y, e.z - a.z).normalize();
        const col = _col.copy(hue(e.a));
        fx.hit(p, _b, col, e.power, e.back);
        if (e.power > 0.5 || e.launch) { fx.ring(p, col, 1.6 + e.power * 2.4, 0.3, false, 0.06); fx.shatter(p, _b, Math.round(4 + e.power * 8)); }
        au.impact(Math.min(1, e.power + (e.launch ? 0.2 : 0)), k.launch === 'down' ? 3 : 1, e.back, this.pan(e.x, e.y, e.z));
        this.bodies[e.d].hit(e.move, e.power, false, false);
        this.cam.impact(e.power * (you(e.a) || you(e.d) ? 1 : 0.6));
        if (e.launch) { this.juice.flash.setRGB(0.35, 0.35, 0.4); this.juice.zoom = 0.5; this.juice.aberration = 0.6; if (NAMES[k.id] && k.kind === 'smash') hud.callout(e.a, NAMES[k.id]); }
        if (e.back) hud.callout(e.a, 'BEHIND!', 'punish');
        hud.combo(e.a, e.combo, m.f[e.d].comboDmg);
        this.stats.hits[e.a]++; this.stats.maxCombo[e.a] = Math.max(this.stats.maxCombo[e.a], e.combo);
        if (you(e.a)) d.haptic(e.launch ? [14, 20, 30] : 8); else if (you(e.d)) d.haptic(e.launch ? 40 : 14);
        if (e.y < 2.5) this.arena!.lake.ripple(e.x, e.z, 0.6 + e.power);
        break;
      }
      case 'block': {
        const p = at(e.x, e.y, e.z), a = m.f[e.a];
        _b.set(e.x - a.x, e.y - a.y, e.z - a.z).normalize();
        fx.block(p, _b, e.power);
        this.bodies[e.d].hit(e.move, e.power, true, e.perfect);
        if (e.perfect) { au.perfectGuard(this.pan(e.x, e.y, e.z)); fx.ring(p, _col.setRGB(1.2, 1.0, 0.7), 1.8, 0.35, false, 0.07); hud.callout(e.d, 'PERFECT GUARD', 'perfect'); }
        else au.block(e.power, this.pan(e.x, e.y, e.z));
        break;
      }
      case 'guardbreak': { const f = m.f[e.p]; fx.guardBreak(at(f.x, f.y, f.z)); au.guardBreak(this.pan(f.x, f.y, f.z)); hud.callout(e.p, 'GUARD BREAK', 'punish'); this.cam.impact(0.6); break; }
      case 'vanish': fx.vanish(at(e.x, e.y, e.z), hue(e.p), _b.set(0, 1, 0)); au.vanish(this.pan(e.x, e.y, e.z)); break;
      case 'appear': {
        fx.appear(at(e.x, e.y, e.z), hue(e.p)); au.appear(this.pan(e.x, e.y, e.z));
        if (e.after) { hud.callout(e.p, 'AFTERIMAGE', 'perfect'); this.stats.after[e.p]++; this.juice.aberration = 0.5; }
        break;
      }
      case 'chase': hud.callout(e.p, e.n > 1 ? 'CHASE ×2' : 'CHASE', 'power'); this.stats.chases[e.p]++; if (you(e.p)) this.cam.kick(0.6); break;
      case 'tumble': { const f = m.f[e.p]; au.whoosh(1, this.pan(f.x, f.y, f.z)); if (you(e.p) || this.m.f[1 - e.p].st === SST.ATTACK) this.cam.kick(0.45); break; }
      case 'crash': {
        const p = at(e.x, e.y, e.z);
        if (e.water) { fx.splash(p, 1 + e.power); this.arena!.lake.ripple(e.x, e.z, 1.5); fx.ring(_b.set(e.x, 0.05, e.z), _col.setRGB(0.8, 0.95, 1.1), 3 + e.power * 3, 0.5, true, 0.05); au.land(true, this.pan(e.x, e.y, e.z)); }
        else { fx.puff(p, _col.setRGB(0.8, 0.78, 0.74), 18); fx.shatter(p, _b.set(0, 1, 0), 10); }
        au.impact(Math.min(1, 0.5 + e.power), 3, false, this.pan(e.x, e.y, e.z));
        this.cam.impact(0.4 + e.power * 0.5);
        hud.callout(1 - e.p, e.water ? 'SPLASHDOWN' : 'CRASH', 'punish');
        this.stats.crashes[1 - e.p]++;
        if (you(e.p)) d.haptic([30, 20, 50]);
        break;
      }
      case 'recover': break;
      case 'shot': au.sparkThrow(this.pan(e.x, e.y, e.z)); break;
      case 'shotEnd': {
        const p = at(e.x, e.y, e.z);
        if (e.kind === 1) fx.bolt(_b.copy(p).add(_c.set(0, 1.5, 0)), p, hue(e.p), 0.25, 0.06);
        if (e.how === 'fizzle') au.sparkFizzle(this.pan(e.x, e.y, e.z));
        else { fx.sparkBurst(p, hue(e.p), e.how === 'hit'); au.sparkBurst(e.how === 'hit' ? 0.7 : 0.4, this.pan(e.x, e.y, e.z)); }
        break;
      }
      case 'trap': au.stormStrike(this.pan(e.x, e.y, e.z)); hud.callout(1 - e.p, 'CAGED', 'power'); break;
      case 'charge': if (e.on) au.powerUp(this.pan(m.f[e.p].x, m.f[e.p].y, m.f[e.p].z)); break;
      case 'cell': if (e.cells === 3 && you(e.p)) { au.powerUp(0); this.coachKey('sky_beam'); } else if (you(e.p) && e.cells >= 1) this.coachKey('sky_light'); break;
      case 'burst': { const p = at(e.x, e.y, e.z); au.burstGather(this.pan(e.x, e.y, e.z)); fx.ring(p, hue(e.p), 2.5, 0.3, false, 0.1); hud.callout(e.p, e.rush ? 'BURST RUSH' : 'BURST', 'power'); break; }
      case 'burstWave': { const f = m.f[e.p]; const p = at(f.x, f.y, f.z); au.burstWave(e.hit ? 1 : 0.6, this.pan(f.x, f.y, f.z)); fx.ring(p, hue(e.p), SKY.burstR * 2, 0.45, false, 0.06); fx.motes(p, hue(e.p), 30); this.cam.impact(0.5); this.juice.flash.copy(hue(e.p)).multiplyScalar(0.25); break; }
      case 'beamCharge': break;
      case 'beamFire': au.superStrike(this.pan(e.x, e.y, e.z)); this.cam.impact(0.7); this.juice.flash.copy(hue(e.p)).multiplyScalar(0.5); this.arena!.lake.lightning(0, 0.8); break;
      case 'beamEnd': break;
      case 'clash': hud.announce('CLASH', 'TAP! TAP! TAP!', 'fight', 1.2); au.thunder(1, 0); this.juice.flash.setRGB(0.6, 0.6, 0.6); d.haptic([30, 30, 30, 30, 60]); this.coachKey('sky_clash'); break;
      case 'clashEnd': au.superStrike(0); this.juice.flash.setRGB(0.9, 0.9, 0.9); this.juice.zoom = 0.8; if (e.winner >= 0) hud.callout(e.winner, 'OVERPOWERED', 'perfect'); this.cam.impact(1); break;
      case 'throw': au.grab(this.pan(m.f[e.a].x, m.f[e.a].y, m.f[e.a].z)); break;
      case 'ko': { const p = at(e.x, e.y, e.z); fx.motes(p, hue(e.p), 60); au.ko(this.pan(e.x, e.y, e.z)); hud.announce('K.O.', '', 'ko', 1.6); au.sting('ko'); this.juice.flash.setRGB(0.5, 0.5, 0.5); break; }
      case 'roundEnd': {
        if (e.perfect) { hud.announce('PERFECT', '', 'perfect', 1.4); au.sting('perfect'); }
        else if (e.winner < 2) hud.announce(e.winner === 0 ? 'YOU TAKE IT' : 'ROUND LOST', '', e.winner === 0 ? 'round' : 'ko', 1.2);
        break;
      }
      case 'matchEnd': au.sting(e.winner === 0 ? 'win' : 'lose'); this.resultsAt = this.time + 1.8; break;
    }
  }

  // ---------------------------------------------------------------- the HUD
  private hud(dt: number): void {
    const d = this.d, m = this.m, hm = this.hm, hud = d.hud;
    // the ground HUD reads a ground match: give it the sky's numbers
    hm.phase = m.phase === SPH.FIGHT ? PH.FIGHT : m.phase === SPH.INTRO ? PH.INTRO : PH.KO;
    hm.timer = m.timer; hm.wins[0] = m.wins[0]; hm.wins[1] = m.wins[1];
    hm.cfg.training = this.training;
    for (let i = 0; i < 2; i++) {
      const f = m.f[i], g = hm.f[i];
      g.char = f.char;
      g.hp = Math.max(0, f.hp) / skyDef(f.char).hp * ROSTER[f.char].hp;
      g.guard = f.edge / 100 * TUNE.guardMax;
      g.meter = Math.min(TUNE.meterMax, f.light);
      g.supF = 0; g.sparkF = 0; g.stormF = 0;
      g.st = f.st === SST.GUARDBREAK ? ST.GUARDBREAK : (f.st === SST.HITSTUN || f.st === SST.TUMBLE || f.st === SST.TRAPPED) ? ST.HITSTUN : f.st === SST.BLOCKSTUN ? ST.BLOCKSTUN : ST.IDLE;
    }
    hud.coaching = false; // the sky's own tips (coachKey)
    hud.update(dt, hm);
    const f = m.f[0];
    const hurt = f.st === SST.HITSTUN || f.st === SST.TUMBLE || f.st === SST.BLOCKSTUN || f.st === SST.TRAPPED || f.st === SST.GUARDBREAK;
    const burst = m.phase === SPH.FIGHT && hurt && f.light >= SKY.burstCost;
    const fight = m.phase === SPH.FIGHT;
    hud.sparkBtn.classList.toggle('on', fight && (burst || f.light >= 25));
    hud.stormBtn.classList.toggle('on', fight && (burst || f.light >= 100));
    if (!burst) {
      hud.sparkBtn.querySelector('span')!.textContent = 'BLAST';
      hud.stormBtn.querySelector('span')!.textContent = NAMES[skyDef(f.char).special]?.split(' ')[0] ?? 'SPECIAL';
    }
    const ui = this.ui!;
    ui.charge.classList.toggle('on', fight && f.light < SKY.lightMax);
    ui.charge.classList.toggle('held', f.st === SST.CHARGE);
    ui.burst.classList.toggle('on', fight && !hurt && f.light >= SKY.burstCost);
    // the lock-on: a reticle on them, or an arrow at the edge of the screen pointing where they are
    const o = this.bodies[1].pos, c = this.cam.cam;
    _a.copy(o).project(c);
    const behind = _a.z > 1;
    const W = innerWidth, H = innerHeight;
    let sx = (_a.x * 0.5 + 0.5) * W, sy = (-_a.y * 0.5 + 0.5) * H;
    const on = !behind && sx > 20 && sx < W - 20 && sy > 20 && sy < H - 20;
    const dist = this.bodies[0].pos.distanceTo(o);
    ui.reticle.style.opacity = on && fight ? '1' : '0';
    ui.reticle.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px)`;
    ui.reticle.classList.toggle('near', dist < 2.6);
    ui.dist.textContent = dist < 2.6 ? '' : `${Math.round(dist)} m`;
    if (!on && fight) {
      if (behind) { sx = W - sx; sy = H - sy; }
      const cx = W / 2, cy = H / 2;
      const ang = Math.atan2(sy - cy, sx - cx);
      const r = Math.min(W, H) * 0.42;
      ui.arrow.style.opacity = '1';
      ui.arrow.style.transform = `translate(${(cx + Math.cos(ang) * r * (W / H) * 0.9).toFixed(1)}px, ${(cy + Math.sin(ang) * r).toFixed(1)}px) rotate(${ang.toFixed(3)}rad)`;
    } else ui.arrow.style.opacity = '0';
    // a clash: the push, and the call to tap
    const clashing = f.st === SST.CLASH;
    ui.clash.classList.toggle('on', clashing);
    if (clashing) ui.clashBar.style.transform = `scaleX(${(0.5 - m.clashPush * 0.5).toFixed(3)})`;
    d.touch.enabled = fight || m.phase === SPH.INTRO;
  }

  private buildUI(): void {
    const h = (tag: string, cls: string, html = '') => { const e = document.createElement(tag); e.className = cls; e.innerHTML = html; return e; };
    const root = h('div', 'sky-ui');
    const reticle = h('div', 'sky-reticle', '<i></i><i></i><i></i><i></i><span></span>');
    const arrow = h('div', 'sky-arrow');
    const clash = h('div', 'sky-clash', '<b>TAP!</b><div class="sky-clash-bar"><i></i></div>');
    const charge = h('button', 'sky-btn charge', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2c1.5 3.5 5 5.5 5 10a5 5 0 0 1-10 0c0-2.2 1-3.5 2-4.6.2 1.6 1 2.6 2 3.1C10.6 7.8 11 5 12 2z"/></svg><span>CHARGE</span>') as HTMLButtonElement;
    const burst = h('button', 'sky-btn burst', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1l2.2 6.3L20.5 5l-3 5.8 6.5 1.2-6.5 1.6 3 5.6-6.3-2.4L12 23l-2.2-6.2-6.3 2.4 3-5.6L0 12l6.5-1.2-3-5.8 6.3 2.3z"/></svg><span>BURST</span>') as HTMLButtonElement;
    charge.setAttribute('aria-label', 'Charge Light (hold)');
    burst.setAttribute('aria-label', 'Burst');
    const hold = (on: boolean) => (e: Event) => { e.preventDefault(); e.stopPropagation(); this.controls.chargeHeld = on && charge.classList.contains('on'); };
    charge.addEventListener('pointerdown', hold(true));
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) charge.addEventListener(ev, hold(false));
    burst.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); if (burst.classList.contains('on')) this.controls.doBurst(); });
    root.append(reticle, arrow, clash, charge, burst);
    this.d.hud.root.append(root);
    this.ui = { root, reticle, arrow, dist: reticle.querySelector('span')!, clash, clashBar: clash.querySelector('.sky-clash-bar i') as HTMLElement, charge, burst };
  }

  // ---------------------------------------------------------------- tips, once each
  private coach(): void { this.coachKey('sky_move'); window.setTimeout(() => { if (this.active) this.coachKey('sky_rush'); }, 7000); }
  coachKey(key: string): void { this.d.hud.coaching = true; this.d.hud.device = this.controls.device; this.d.hud.coach(key); this.d.hud.coaching = false; }

  private results(): void {
    const m = this.m, s = this.stats;
    const won = m.winner === 2 ? null : m.winner === 0;
    this.d.touch.enabled = false;
    this.d.hud.show(false);
    this.ui!.root.classList.remove('on');
    this.d.results({
      won,
      sub: `SKYBREAK · ${ROSTER[m.f[0].char].name} vs ${ROSTER[m.f[1].char].name} · bot ${this.level} · ${m.wins[0]}–${m.wins[1]}`,
      stats: [['hits', String(s.hits[0])], ['best combo', String(s.maxCombo[0])], ['chases', String(s.chases[0])], ['crashes', String(s.crashes[0])], ['afterimages', String(s.after[0])], ['beams', String(s.beams[0])]],
    });
  }
}

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _e = new THREE.Vector3(), _face = new THREE.Vector3();
const _col = new THREE.Color();
