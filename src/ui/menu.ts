// Title, how-to, settings, profile, trials, pause and results: plain DOM panels over the live 3D scene.
import { BOLT_SVG, SPARK_SVG, STORM_SVG } from './hud';
import { ROSTER } from '../fighters';
import { CHALLENGES, challengeText } from '../meta/challenges';
import { COLOURWAYS, TITLES, levelOf, masteryOf, nextUnlocks, titleName, unlockedColours, type Award, type Profile } from '../meta/profile';
import { GRADES } from '../meta/style';
import { gestureText, trialsFor } from '../meta/trials';
import { CLIMB } from '../meta/climb';

/** one line each, shown in turn under the bar while the rooftop loads (touch wording on phones, keys elsewhere) */
const TOUCH = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const TIPS = [
  'Every hit you land, take or block fills your <b>Light</b>.',
  TOUCH ? 'Flick forward twice: <b>FLASHSTEP</b>, gone, then behind them.' : '<kbd>D</kbd><kbd>D</kbd><kbd>D</kbd>: <b>FLASHSTEP</b>, gone, then behind them.',
  TOUCH ? 'Flick back twice: <b>FADE</b> out of reach.' : '<kbd>A</kbd><kbd>A</kbd><kbd>A</kbd>: <b>FADE</b> out of reach.',
  'A strike to the back lands harder.',
  TOUCH ? 'Full Light: draw a zigzag, a bolt, for <b>STRIKELIGHT</b>.' : 'Full Light: <kbd>F</kbd> for <b>STRIKELIGHT</b>. It goes straight through them.',
  'STRIKELIGHT cuts any strike short: land a hit, then let it fly.',
  TOUCH ? 'Swipe to strike. The way you swipe is the strike you throw.' : 'Hold a strike key for the heavy one. Keep holding to charge it.',
];
export type Quality = 'auto' | 'lite' | 'medium' | 'high';
/** who a first visit fights as: Roy (the game's maker fights as himself); the pick on the title screen changes it */
export const DEFAULT_FIGHTER = Math.max(0, ROSTER.findIndex((d) => d.id === 'roy'));

/** look: the painted-cel fighters (cel.ts) or the original lit look */
export interface Settings { quality: Quality; sound: boolean; haptics: boolean; level: number; fighter: number; stage: 'roof' | 'lake'; look: 'cel' | 'classic'; pace: 'steady' | 'quick' }

const KEY = 'strikelight.settings.v1';
export function loadSettings(): Settings {
  const d: Settings = { quality: 'auto', sound: true, haptics: true, level: 2, fighter: DEFAULT_FIGHTER, stage: 'lake', look: 'cel', pace: 'steady' };
  let s = d;
  try { s = { ...d, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { /* private mode */ }
  if (!(s.fighter >= 0 && s.fighter < ROSTER.length)) s.fighter = DEFAULT_FIGHTER;
  if (s.stage !== 'roof' && s.stage !== 'lake') s.stage = 'lake';
  if (s.look !== 'cel' && s.look !== 'classic') s.look = 'cel';
  if (s.pace !== 'steady' && s.pace !== 'quick') s.pace = 'steady';
  return s;
}
export function saveSettings(s: Settings): void {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode */ }
}

const el = (html: string): HTMLElement => {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild as HTMLElement;
};

const LEVEL_NAMES = ['', 'Rookie', 'Contender', 'Fighter', 'Veteran', 'Champion'];

/** who you fight as, and who you fight: the bot (and the training dummy) takes the next fighter on the roster */
export function matchup(fighter: number): [number, number] {
  const a = fighter >= 0 && fighter < ROSTER.length ? fighter : 0;
  return [a, ROSTER.length > 1 ? (a + 1) % ROSTER.length : a];
}

export interface MenuHooks {
  fight(): void;
  /** SKYBREAK: the open-sky fight */
  sky(): void;
  /** FIRST STEPS: the controls taught by doing, against the dummy */
  basics(): void;
  training(): void;
  climb(): void;
  trial(id: string): void;
  /** the Climb's next bout */
  nextBout(): void;
  /** wear a colourway; take a title */
  colour(fighter: string, index: number): void;
  title(id: string): void;
  reward(kind: 'tick' | 'level' | 'unlock' | 'challenge'): void;
  resume(): void;
  restart(): void;
  quit(): void;
  settings(s: Settings, changed: keyof Settings): void;
  sound(kind: 'move' | 'select' | 'back'): void;
}

export class Menus {
  title: HTMLElement;
  how: HTMLElement;
  opts: HTMLElement;
  pause: HTMLElement;
  results: HTMLElement;
  profileEl: HTMLElement;
  trialsEl: HTMLElement;
  rotate: HTMLElement;
  loading: HTMLElement;
  private s: Settings;
  private p: Profile | null = null;

  constructor(private parent: HTMLElement, settings: Settings, private hooks: MenuHooks) {
    this.s = settings;
    // the loading screen is in index.html (Vela's portrait from tools/blender/render_keyart.py, her story, the bar), so
    // it is up before this script arrives; a page without it gets a bare one
    this.loading = parent.querySelector<HTMLElement>('.loading') ?? el(`
      <div class="loading on">
        <div class="load-art"><div class="load-breathe"><img alt="" decoding="async"><i class="eye" hidden></i><i class="eye" hidden></i></div></div>
        <div class="load-flash"></div><div class="load-veil"></div>
        <div class="load-front">
          <div class="logo"><span>STRIKE</span><span>LIGHT</span></div>
          <div class="load-bar pre"><i></i></div>
          <div class="load-msg">Loading the rooftop…</div>
          <div class="load-tip"></div>
        </div>
      </div>`);
    this.barEl = this.loading.querySelector('.load-bar') as HTMLElement;
    this.barFill = this.barEl.querySelector('i') as HTMLElement;
    const img = this.loading.querySelector('.load-art img') as HTMLImageElement;
    if (img.complete && img.naturalWidth) { this.artAt = performance.now(); this.loading.classList.add('in'); }
    else img.addEventListener('load', () => { this.artAt = performance.now(); this.loading.classList.add('in'); }, { once: true });
    this.barLoop();
    this.tips();
    this.title = el(`
      <div class="panel title">
        <div class="title-left">
          <div class="logo"><span>STRIKE</span><span>LIGHT</span></div>
          <p class="tag">Your thumb draws the strike.</p>
          <div class="title-prog"></div>
        </div>
        <nav class="title-menu">
          <div class="pick" role="radiogroup" aria-label="Fighter">
            ${ROSTER.map((d, i) => `<button data-f="${i}" role="radio" style="--fc:rgb(${d.hue.map((c) => Math.round(Math.min(1, c * 1.1 + 0.15) * 255)).join(',')})"><b>${d.name}</b><small>${d.title}</small></button>`).join('')}
          </div>
          <button class="btn primary" data-a="fight"><b>FIGHT</b><small class="vs"></small></button>
          <button class="btn sky" data-a="sky"><b>SKYBREAK</b><small>Fly. Rush. Blast them across the sky.</small></button>
          <div class="level" role="group" aria-label="Bot level">
            <span class="level-label">BOT</span>
            <div class="level-pips">${[1, 2, 3, 4, 5].map((i) => `<button data-l="${i}" aria-label="Level ${i}"></button>`).join('')}</div>
            <span class="level-name"></span>
          </div>
          <div class="level stage seg" data-k="stage" role="radiogroup" aria-label="Stage">
            <span class="level-label">STAGE</span>
            <button data-v="lake" role="radio">Shallows</button><button data-v="roof" role="radio">Rooftop</button>
          </div>
          <div class="row modes">
            <button class="btn small" data-a="climb">THE CLIMB</button>
            <button class="btn small" data-a="trials">TRIALS</button>
            <button class="btn small" data-a="training">TRAINING</button>
          </div>
          <div class="row">
            <button class="btn small" data-a="profile">PROFILE</button>
            <button class="btn small" data-a="how">HOW TO PLAY</button>
            <button class="btn small" data-a="opts">SETTINGS</button>
          </div>
        </nav>
      </div>`);
    this.how = el(`
      <div class="panel sheet how">
        <h2>How to fight</h2>
        <div class="how-grid">
          <section>
            <h3>Left thumb: your body</h3>
            <ul>
              <li><b>Slide</b> to walk. You move as fast as your thumb, and stop when it stops.</li>
              <li><b>Rest</b> your thumb to guard. Slide below where you touched to crouch and guard low.</li>
              <li><b>Flick</b> up to jump (up-forward, up-back too); sideways to dash or backdash; down-left or down-right to slip out of the line that way.</li>
              <li><b>Lift</b> your thumb and you stop guarding.</li>
            </ul>
          </section>
          <section>
            <h3>Right thumb: your strikes</h3>
            <ul>
              <li><b>Tap</b> for a jab: the fastest thing you have. <b>Keep tapping</b> on the beat for the Lantern String: jab, cross, lead hook, then a spinning backfist that floors them.</li>
              <li><b>Swipe</b> toward or away: a straight. The third of the screen you cross picks the height: high, mid or low.</li>
              <li><b>Up</b> for a rising strike, <b>down</b> for an overhead. Swipe back toward yourself, close in, to grab.</li>
              <li>Keep the swipe going and it turns <b>heavy</b>; bend it into a <b>hook</b> that chases a slip; hold still at the end to <b>charge</b>.</li>
            </ul>
          </section>
          <section class="key light">
            <h3>Light: the storm she carries</h3>
            <p>Land strikes, take them, block them: her veins fill with Light, three cells of it.</p>
            <ul>
              <li><b>FLASHSTEP</b> <small>1 cell</small> Flick forward twice. She vanishes, nothing can touch her, and she steps out behind them. Strikes to the back land harder.</li>
              <li><b>FADE</b> <small>1 cell</small> Flick back twice. Gone, and well out of reach.</li>
              <li><b>STRIKELIGHT</b> <small>full</small> Draw a bolt, a quick zigzag, or tap the ${BOLT_SVG} button. She becomes the lightning and goes straight through them, untouchable until it lands. It cuts off any strike you have started, and drawn while you're stunned or down, it goes the moment you're free.</li>
            </ul>
          </section>
          <section class="key">
            <h3>Roy, the Technomancer</h3>
            <p>His Light runs as circuits down his forearms. The same buttons, his own powers:</p>
            <ul>
              <li><b>Keep tapping</b> for the Circuit: jab, cross, hook, then a Thunderclap from overhead that floors them.</li>
              <li><b>ARC BOLT</b> <small>1 cell</small> The spark button. Lightning straight down the line, faster than a Spark.</li>
              <li><b>GRID LOCK</b> <small>2 cells</small> The storm button. The roof under them lights up as a grid, then the current comes up through it: crouch-guard it, or get out.</li>
              <li><b>STORMBOW</b> <small>full</small> Draw a bolt or tap the ${BOLT_SVG} button. Time stops while he draws a bow of lightning; the arrow goes through anything in its way. Only a guard stops it.</li>
            </ul>
          </section>
          <section class="key sky">
            <h3>SKYBREAK: the open sky</h3>
            <p>No floor, no walls: you're locked on to them over the whole lake, and the fight goes where you take it.</p>
            <ul>
              <li><b>Left thumb</b> is a stick from wherever it lands: across flies you round them, up and down climbs and sinks. <b>Hold it still</b> to guard. <b>Flick</b> up to dash in, down to back off, sideways to dash that way; <b>flick down twice</b> to <b>VANISH</b>. Time a vanish into their blow and you reappear behind them.</li>
              <li><b>Tap</b> to rush: you fly in from up to 30 m and strike. Keep tapping for five hits. <b>Swipe</b> to finish with a smash: toward or away <b>BLASTAWAY</b>, up <b>SKYWARD</b>, down <b>METEOR DROP</b> into the water, bent <b>GUARD CRUSHER</b>, back toward you up close a <b>THROW</b>.</li>
              <li>While they fly from a smash, <b>tap</b> to <b>CHASE</b>: you vanish into their path and hit them again, twice a combo. Send them into a spire or the water for a <b>CRASH</b>.</li>
              <li><b>Light</b>: ${SPARK_SVG} a homing blast, ${STORM_SVG} your special (Vela's <b>COMET DIVE</b>, Roy's <b>GRID CAGE</b>), ${BOLT_SVG} or a drawn bolt with three cells: your <b>BEAM</b>. Two beams that meet <b>CLASH</b>: tap fast. Hold <b>CHARGE</b> to gather Light; <b>BURST</b> (two cells) breaks you out of a combo, or charges in shrugging off hits.</li>
              <li>Guard just as a blow lands for a <b>PERFECT GUARD</b>: they're thrown off balance and you gain Light.</li>
            </ul>
          </section>
          <section class="key">
            <h3>Read the tell</h3>
            <p>Every strike lights the limb and shows its height before it lands. Guard high or crouch to meet it.</p>
            <div class="tells">
              <span style="--c:#38e4ff"><i class="tri"></i>HIGH · crouch under</span>
              <span style="--c:#ff4fd8"><i class="dot"></i>MID · stand guard</span>
              <span style="--c:#ffb534"><i class="chev"></i>LOW · crouch guard</span>
              <span style="--c:#ffffff"><i class="dia"></i>OVERHEAD · stand guard</span>
              <span style="--c:#8cff4d"><i class="claw"></i>GRAB · strike back</span>
            </div>
          </section>
          <section>
            <h3>Keys and pads</h3>
            <p class="keys"><kbd>A</kbd><kbd>D</kbd> walk, back guards · <kbd>S</kbd> crouch · <kbd>W</kbd> jump · double-tap to dash · <kbd>Q</kbd><kbd>E</kbd> slip left / right<br>
            <kbd>Space</kbd> jab · <kbd>J</kbd> straight · <kbd>I</kbd> rising · <kbd>K</kbd> overhead · <kbd>U</kbd> hook · <kbd>L</kbd> grab · hold for heavy · <kbd>Shift</kbd> high, <kbd>S</kbd> low<br>
            <kbd>D</kbd><kbd>D</kbd><kbd>D</kbd> Flashstep · <kbd>A</kbd><kbd>A</kbd><kbd>A</kbd> Fade · <kbd>F</kbd> STRIKELIGHT<br>
            Gamepad: left stick moves, right stick flicks are swipes · <kbd>B</kbd> twice Flashstep · <kbd>RB</kbd> STRIKELIGHT.</p>
          </section>
        </div>
        <button class="btn small close" data-a="close">BACK</button>
        <button class="btn small basics" data-a="basics">TRY THE BASICS</button>
      </div>`);
    this.opts = el(`
      <div class="panel sheet opts">
        <h2>Settings</h2>
        <div class="opt"><span>Graphics</span><div class="seg" data-k="quality">${['auto', 'lite', 'medium', 'high'].map((q) => `<button data-v="${q}">${q}</button>`).join('')}</div></div>
        <div class="opt"><span>Pace</span><div class="seg" data-k="pace"><button data-v="steady">steady</button><button data-v="quick">quick</button></div></div>
        <div class="opt"><span>Fighters</span><div class="seg" data-k="look"><button data-v="cel">painted</button><button data-v="classic">classic</button></div></div>
        <div class="opt"><span>Sound</span><div class="seg" data-k="sound"><button data-v="true">on</button><button data-v="false">off</button></div></div>
        ${typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function' ? '<div class="opt"><span>Vibration</span><div class="seg" data-k="haptics"><button data-v="true">on</button><button data-v="false">off</button></div></div>' : ''}
        <p class="note">Graphics changes apply on the next reload.</p>
        <button class="btn small close" data-a="close">BACK</button>
      </div>`);
    this.pause = el(`
      <div class="panel sheet pause">
        <h2>Paused</h2>
        <div class="col">
          <button class="btn primary" data-a="resume"><b>RESUME</b></button>
          <button class="btn" data-a="restart"><b>RESTART</b></button>
          <button class="btn small" data-a="how">HOW TO PLAY</button>
          <button class="btn small" data-a="opts">SETTINGS</button>
          <button class="btn small" data-a="quit">QUIT TO TITLE</button>
        </div>
      </div>`);
    this.results = el(`
      <div class="panel results">
        <div class="res-main">
          <div class="res-title"></div>
          <div class="res-sub"></div>
          <div class="res-stats"></div>
          <div class="row res-btns"></div>
        </div>
        <div class="res-xp"></div>
      </div>`);
    this.profileEl = el(`<div class="panel sheet tall profile"><h2>Profile</h2><div class="prof-body"></div><button class="btn small close" data-a="close">BACK</button></div>`);
    this.trialsEl = el(`<div class="panel sheet tall trials"><h2>Trials</h2>
        <div class="pick" role="radiogroup" aria-label="Fighter">${ROSTER.map((d, i) => `<button data-f="${i}" role="radio" style="--fc:rgb(${d.hue.map((c) => Math.round(Math.min(1, c * 1.1 + 0.15) * 255)).join(',')})"><b>${d.name}</b></button>`).join('')}</div>
        <div class="trial-list"></div><button class="btn small close" data-a="close">BACK</button></div>`);
    // held upright on a phone: the title's sparring match plays on behind, and a card at the foot asks for the phone sideways
    this.rotate = el(`<div class="rotate"><div class="rot-card"><div class="logo"><span>STRIKE</span><span>LIGHT</span></div>
        <p class="tag">Your thumb draws the strike.</p><div class="rot-ask"><div class="phone"></div><p>Turn your phone sideways to fight</p></div></div></div>`);
    if (!this.loading.isConnected) parent.append(this.loading);
    parent.append(this.title, this.how, this.opts, this.pause, this.results, this.profileEl, this.trialsEl, this.rotate);

    let back: HTMLElement = this.title;
    const open = (p: HTMLElement) => { for (const x of this.panels) x.classList.toggle('on', x === p); };
    this.parent.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
      if (!b || !this.parent.contains(b)) return;
      const a = b.dataset.a;
      if (b.dataset.trial) { this.hooks.sound('select'); this.hide(); this.hooks.trial(b.dataset.trial); return; }
      if (b.dataset.colour) { const [fid, i] = b.dataset.colour.split(':'); this.hooks.colour(fid, Number(i)); this.hooks.sound('move'); return; }
      if (b.dataset.title) { this.hooks.title(b.dataset.title); this.hooks.sound('move'); return; }
      if (b.dataset.f) { this.s.fighter = Number(b.dataset.f); this.hooks.settings(this.s, 'fighter'); this.sync(); this.hooks.sound('move'); return; }
      if (b.dataset.l) { this.s.level = Number(b.dataset.l); this.hooks.settings(this.s, 'level'); this.sync(); this.hooks.sound('move'); return; }
      const seg = b.closest('.seg') as HTMLElement | null;
      if (seg && b.dataset.v) {
        const k = seg.dataset.k as keyof Settings;
        const v = b.dataset.v === 'true' ? true : b.dataset.v === 'false' ? false : b.dataset.v;
        (this.s as unknown as Record<string, unknown>)[k] = v;
        this.hooks.settings(this.s, k);
        this.sync();
        this.hooks.sound('move');
        return;
      }
      if (!a) return;
      this.hooks.sound(a === 'close' ? 'back' : 'select');
      switch (a) {
        case 'fight': open(this.title); this.hide(); this.hooks.fight(); break;
        case 'sky': case 'sky-rematch': this.hide(); this.hooks.sky(); break;
        case 'training': this.hide(); this.hooks.training(); break;
        case 'basics': this.hide(); this.hooks.basics(); break;
        case 'climb': this.hide(); this.hooks.climb(); break;
        case 'next-bout': this.hide(); this.hooks.nextBout(); break;
        case 'profile': back = this.title; this.renderProfile(); open(this.profileEl); break;
        case 'trials': back = this.title; this.renderTrials(); open(this.trialsEl); break;
        case 'how': back = this.pause.classList.contains('on') ? this.pause : this.title; open(this.how); break;
        case 'opts': back = this.pause.classList.contains('on') ? this.pause : this.title; open(this.opts); break;
        case 'close': open(back); break;
        case 'resume': this.hide(); this.hooks.resume(); break;
        case 'restart': this.hide(); this.hooks.restart(); break;
        case 'quit': this.hooks.quit(); break;
      }
    });
    this.sync();
  }

  private get panels(): HTMLElement[] { return [this.title, this.how, this.opts, this.pause, this.results, this.profileEl, this.trialsEl]; }

  private sync(): void {
    const s = this.s;
    this.trialsEl.querySelectorAll<HTMLButtonElement>('.pick button').forEach((b) => b.classList.toggle('on', Number(b.dataset.f) === s.fighter));
    if (this.trialsEl.classList.contains('on')) this.renderTrials();
    this.renderProg();
    this.title.querySelectorAll<HTMLButtonElement>('.level-pips button').forEach((b) => b.classList.toggle('on', Number(b.dataset.l) <= s.level));
    (this.title.querySelector('.level-name') as HTMLElement).textContent = LEVEL_NAMES[s.level];
    this.title.querySelectorAll<HTMLButtonElement>('.pick button').forEach((b) => { const on = Number(b.dataset.f) === s.fighter; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
    const [a, o] = matchup(s.fighter);
    (this.title.querySelector('.vs') as HTMLElement).textContent = `${ROSTER[a].name} vs ${ROSTER[o].name} · ${s.stage === 'lake' ? 'Shallows at dawn' : 'Upper Ward rooftop'}`;
    [...this.opts.querySelectorAll<HTMLElement>('.seg'), ...this.title.querySelectorAll<HTMLElement>('.seg')].forEach((seg) => {
      const k = seg.dataset.k as keyof Settings;
      seg.querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.classList.toggle('on', String(s[k]) === b.dataset.v));
    });
  }

  showTitle(): void { this.hide(); this.renderProg(); this.title.classList.add('on'); }
  showPause(): void { this.hide(); this.pause.classList.add('on'); }
  hide(): void { for (const x of this.panels) x.classList.remove('on'); this.clearReveal(); }
  get open(): boolean { return this.panels.some((x) => x.classList.contains('on')); }

  /** the profile changed: the title's progress, and any panel showing it */
  setProfile(p: Profile): void {
    this.p = p;
    this.renderProg();
    if (this.profileEl.classList.contains('on')) this.renderProfile();
    if (this.trialsEl.classList.contains('on')) this.renderTrials();
  }

  /** the title's left column: level, the bar to the next, and today's three challenges with how far along each is */
  private renderProg(): void {
    const p = this.p, box = this.title.querySelector('.title-prog') as HTMLElement | null;
    if (!p || !box) return;
    const lv = levelOf(p.xp);
    const fid = ROSTER[this.s.fighter]?.id ?? 'vela';
    const ms = masteryOf(p.fighters[fid]?.xp ?? 0);
    const next = nextUnlocks(p, fid);
    box.innerHTML = `
      <div class="prog-lv"><b>LV ${lv.level}</b><span>${titleName(p.title)}</span></div>
      <div class="prog-bar"><i style="transform:scaleX(${(lv.into / lv.need).toFixed(3)})"></i></div>
      <small class="prog-next">${ROSTER[this.s.fighter].name} mastery ${ms.level}${next.colour ? ` · ${next.colour.name} at ${next.colour.at}` : ''}</small>
      <div class="prog-today"><h4>TODAY</h4>${p.daily.ids.map((id, i) => {
        const c = CHALLENGES.find((x) => x.id === id);
        if (!c) return '';
        const done = p.daily.done[i];
        return `<div class="ch${done ? ' done' : ''}"><span>${challengeText(c)}</span><em>${done ? '✓' : `${Math.floor(p.daily.progress[i])}/${c.n}`}</em><small>+${c.xp}</small></div>`;
      }).join('')}</div>`;
    const best = p.fighters[fid]?.climbBest ?? 0;
    const climbBtn = this.title.querySelector('[data-a="climb"]') as HTMLElement;
    climbBtn.title = best ? `Best run ${best.toLocaleString('en-US')}` : `${CLIMB.length} bouts, one life`;
  }

  private renderProfile(): void {
    const p = this.p;
    if (!p) return;
    const lv = levelOf(p.xp);
    const r = p.records;
    const body = this.profileEl.querySelector('.prof-body') as HTMLElement;
    const fighters = ROSTER.map((d) => {
      const f = p.fighters[d.id];
      const ms = masteryOf(f?.xp ?? 0);
      const have = unlockedColours(p, d.id).length;
      const trials = trialsFor(d.id);
      const done = trials.filter((t) => f?.trials.includes(t.id)).length;
      const sw = (COLOURWAYS[d.id] ?? []).map((c, i) => {
        const rgb = c.hue.map((v) => Math.round(Math.min(1, v * 1.1 + 0.1) * 255)).join(',');
        const locked = i >= have;
        return `<button class="sw${f?.colour === i ? ' on' : ''}${locked ? ' locked' : ''}" ${locked ? 'disabled' : `data-colour="${d.id}:${i}"`} style="--sw:rgb(${rgb})" title="${c.name}${locked ? ` · mastery ${c.at}` : ''}"><i></i><span>${locked ? `M${c.at}` : c.name}</span></button>`;
      }).join('');
      return `<section class="prof-f">
        <div class="prof-fh"><b>${d.name}</b><span>MASTERY ${ms.level}${ms.max ? ' · MAX' : ''}</span></div>
        <div class="prog-bar"><i style="transform:scaleX(${ms.max ? 1 : (ms.into / ms.need).toFixed(3)})"></i></div>
        <div class="sws">${sw}</div>
        <div class="prof-fs"><span>Wins <b>${f?.wins ?? 0}</b></span><span>Trials <b>${done}/${trials.length}</b></span><span>Climb best <b>${f?.climbBest ? f.climbBest.toLocaleString('en-US') : '–'}</b></span></div>
      </section>`;
    }).join('');
    const titles = TITLES.map((t) => {
      const has = t.has(p);
      return `<button class="ttl${p.title === t.id ? ' on' : ''}${has ? '' : ' locked'}" ${has ? `data-title="${t.id}"` : 'disabled'}><b>${t.name}</b><small>${t.how}</small></button>`;
    }).join('');
    body.innerHTML = `
      <section class="prof-you">
        <div class="prog-lv"><b>LV ${lv.level}</b><span>${titleName(p.title)}</span></div>
        <div class="prog-bar"><i style="transform:scaleX(${(lv.into / lv.need).toFixed(3)})"></i></div>
        <small class="prog-next">${lv.into} / ${lv.need} XP to level ${lv.level + 1}</small>
        <div class="recs">
          <span>Matches <b>${r.matches}</b></span><span>Wins <b>${r.wins}</b></span>
          <span>Longest combo <b>${r.bestCombo || '–'}</b></span><span>Heaviest <b>${r.bestComboDmg ? Math.round(r.bestComboDmg) : '–'}</b></span>
          <span>Best grade <b>${r.bestGrade >= 0 ? GRADES[r.bestGrade] : '–'}</b></span><span>Perfect Guards <b>${r.perfectGuards}</b></span>
          <span>PUNISHes <b>${r.punishes}</b></span><span>Climbs cleared <b>${r.climbClears}</b></span>
        </div>
        <h3>Title</h3><div class="ttls">${titles}</div>
      </section>
      <div class="prof-fighters">${fighters}</div>`;
  }

  private renderTrials(): void {
    const p = this.p;
    const d = ROSTER[this.s.fighter];
    const done = p?.fighters[d.id]?.trials ?? [];
    const dev = TOUCH ? 'touch' : 'keys';
    (this.trialsEl.querySelector('h2') as HTMLElement).textContent = `Trials · ${d.name}`;
    (this.trialsEl.querySelector('.trial-list') as HTMLElement).innerHTML = trialsFor(d.id).map((t, i) => `
      <button class="trial-card${done.includes(t.id) ? ' done' : ''}" data-trial="${t.id}">
        <b><em>${i + 1}</em>${t.name}</b><small>${t.note}</small>
        <span class="steps">${t.steps.map((st) => gestureText(st.g, dev)).join('<i>›</i>')}</span>
      </button>`).join('');
  }

  /**
   * The results: the verdict and the match's numbers on the left; on the right, what it earned, one line at a time:
   * XP by what earned it, the level and mastery bars filling, challenges done, unlocks revealed, records set.
   */
  showResults(o: { won: boolean | null; title?: string; sub: string; stats: [string, string][]; award?: Award | null; buttons: [string, string, boolean?][]; note?: string }): void {
    this.hide();
    const t = this.results.querySelector('.res-title') as HTMLElement;
    t.textContent = o.title ?? (o.won === null ? 'DRAW' : o.won ? 'VICTORY' : 'DEFEAT');
    t.className = 'res-title ' + (o.won === null ? 'draw' : o.won ? 'win' : 'lose') + (t.textContent.length > 8 ? ' long' : '');
    (this.results.querySelector('.res-sub') as HTMLElement).innerHTML = o.sub + (o.note ? `<em>${o.note}</em>` : '');
    (this.results.querySelector('.res-stats') as HTMLElement).innerHTML = o.stats.map(([k, v]) => `<div><b>${v}</b><span>${k}</span></div>`).join('');
    (this.results.querySelector('.res-btns') as HTMLElement).innerHTML = o.buttons.map(([label, a, primary]) => `<button class="btn${primary ? ' primary' : ''}" data-a="${a}"><b>${label}</b></button>`).join('');
    const xp = this.results.querySelector('.res-xp') as HTMLElement;
    const aw = o.award;
    this.results.classList.toggle('has-xp', !!aw && aw.total > 0);
    xp.innerHTML = '';
    this.results.classList.add('on');
    if (aw && aw.total > 0) this.reveal(xp, aw);
  }

  private revealT: number[] = [];
  private clearReveal(): void { this.revealT.forEach((t) => clearTimeout(t)); this.revealT = []; }

  private reveal(xp: HTMLElement, aw: Award): void {
    const fname = ROSTER.find((d) => d.id === aw.mastery.fighter)?.name ?? '';
    xp.innerHTML = `
      <div class="res-total"><b>+0</b><span>XP</span></div>
      <ul class="res-lines"></ul>
      <div class="res-bar lv"><span>LV <b>${aw.level.before.level}</b></span><div class="prog-bar"><i></i></div></div>
      <div class="res-bar ms"><span>${fname} <b>${aw.mastery.before.level}</b></span><div class="prog-bar"><i></i></div></div>
      <div class="res-unlocks"></div>`;
    const ul = xp.querySelector('.res-lines') as HTMLElement;
    const total = xp.querySelector('.res-total b') as HTMLElement;
    const setBar = (sel: string, info: { level: number; into: number; need: number; max: boolean }) => {
      const bar = xp.querySelector(`${sel} .prog-bar i`) as HTMLElement;
      bar.style.transform = `scaleX(${info.max ? 1 : (info.into / Math.max(1, info.need)).toFixed(3)})`;
    };
    setBar('.lv', aw.level.before); setBar('.ms', aw.mastery.before);
    let t = 350, sum = 0;
    const at = (ms: number, f: () => void) => { this.revealT.push(window.setTimeout(f, ms)); };
    aw.lines.forEach((l) => {
      at(t, () => {
        sum += l.xp;
        const li = document.createElement('li');
        li.className = l.label.startsWith('Challenge') ? 'ch' : l.label.startsWith('Climb') || l.label.startsWith('The Climb') || l.label.startsWith('Trial') ? 'big' : '';
        li.innerHTML = `<span>${l.label}</span><b>+${l.xp}</b>`;
        ul.append(li);
        total.textContent = '+' + sum;
        this.hooks.reward(li.className === 'ch' ? 'challenge' : 'tick');
      });
      t += 260;
    });
    // the bars fill to where they end up; a level gained flashes its number
    at(t + 100, () => {
      setBar('.lv', aw.level.after); setBar('.ms', aw.mastery.after);
      const up = aw.level.after.level > aw.level.before.level, mup = aw.mastery.after.level > aw.mastery.before.level;
      (xp.querySelector('.lv b') as HTMLElement).textContent = String(aw.level.after.level);
      (xp.querySelector('.ms b') as HTMLElement).textContent = String(aw.mastery.after.level);
      xp.querySelector('.lv')!.classList.toggle('up', up);
      xp.querySelector('.ms')!.classList.toggle('up', mup);
      if (up || mup) this.hooks.reward('level');
    });
    t += 700;
    const un = xp.querySelector('.res-unlocks') as HTMLElement;
    for (const u of aw.unlocks) {
      at(t, () => {
        const d = document.createElement('div');
        d.className = 'unlock ' + u.kind;
        const rgb = u.hue ? u.hue.map((v) => Math.round(Math.min(1, v * 1.1 + 0.1) * 255)).join(',') : '';
        const who = u.fighter ? ROSTER.find((f) => f.id === u.fighter)?.name ?? '' : '';
        d.innerHTML = u.kind === 'colour'
          ? `<i style="--sw:rgb(${rgb})"></i><span>NEW COLOURWAY</span><b>${who} · ${u.name}</b>`
          : `<i></i><span>NEW TITLE</span><b>${u.name}</b>`;
        un.append(d);
        this.hooks.reward('unlock');
      });
      t += 650;
    }
    for (const rec of aw.records) {
      at(t, () => { const d = document.createElement('div'); d.className = 'record'; d.innerHTML = `<span>NEW BEST</span><b>${rec}</b>`; un.append(d); });
      t += 300;
    }
  }

  /** how far along loading is (0..1); the bar eases toward it and keeps creeping a little while a step takes its time */
  setLoading(frac: number, msg?: string): void {
    this.barTarget = Math.max(this.barTarget, frac);
    this.barEl.classList.remove('pre');
    if (msg) (this.loading.querySelector('.load-msg') as HTMLElement).textContent = msg;
  }

  private barEl: HTMLElement;
  private barFill: HTMLElement;
  private barTarget = 0;
  private barShown = 0;
  private barRaf = 0;
  private barLoop(): void {
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const t = this.barTarget;
      // toward the target quickly; past it, slowly, never more than a few percent (a step that takes a while still moves)
      if (this.barShown < t) this.barShown += (t - this.barShown) * Math.min(1, dt * 7);
      else if (t > 0 && t < 1) this.barShown = Math.min(t + 0.05, this.barShown + dt * 0.012);
      this.barFill.style.transform = `scaleX(${Math.min(1, this.barShown).toFixed(4)})`;
      if (this.loading.classList.contains('on')) this.barRaf = requestAnimationFrame(tick);
    };
    this.barRaf = requestAnimationFrame(tick);
  }

  /** where her eyes are in the portrait (keyart.json), for the glow that breathes over them */
  showArt(eyes?: [number, number][]): void {
    const glows = this.loading.querySelectorAll<HTMLElement>('.load-art .eye');
    eyes?.forEach(([x, y], i) => { if (glows[i]) { glows[i].style.left = `${x * 100}%`; glows[i].style.top = `${y * 100}%`; glows[i].hidden = false; } });
  }

  /** the bar fills, the portrait has had a moment (a tap skips it), and the loading screen dissolves into the title */
  doneLoading(): void {
    this.setLoading(1);
    const go = () => {
      if (!this.loading.classList.contains('on') || this.loading.classList.contains('out')) return;
      this.loading.classList.add('out');
      clearInterval(this.tipTimer);
      setTimeout(() => { this.loading.classList.remove('on', 'out', 'in'); cancelAnimationFrame(this.barRaf); }, 650);
    };
    const hold = Math.max(this.artAt ? this.artAt + 900 - performance.now() : 0, 260);
    const t = setTimeout(go, hold);
    this.loading.addEventListener('pointerdown', () => { clearTimeout(t); go(); }, { once: true });
  }

  private artAt = 0;
  private tipTimer = 0;
  private tips(): void {
    const tip = this.loading.querySelector('.load-tip') as HTMLElement;
    let i = Math.floor(Math.random() * TIPS.length);
    const show = () => {
      tip.classList.remove('on');
      setTimeout(() => { tip.innerHTML = TIPS[i++ % TIPS.length]; tip.classList.add('on'); }, 350);
    };
    show();
    this.tipTimer = window.setInterval(show, 3600);
  }
}
