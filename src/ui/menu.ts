// Title, how-to, settings, pause and results: plain DOM panels over the live 3D scene.
import { BOLT_SVG } from './hud';
import { ROSTER } from '../fighters';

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

export interface Settings { quality: Quality; sound: boolean; haptics: boolean; level: number; fighter: number; stage: 'roof' | 'lake' }

const KEY = 'strikelight.settings.v1';
export function loadSettings(): Settings {
  const d: Settings = { quality: 'auto', sound: true, haptics: true, level: 2, fighter: DEFAULT_FIGHTER, stage: 'lake' };
  let s = d;
  try { s = { ...d, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { /* private mode */ }
  if (!(s.fighter >= 0 && s.fighter < ROSTER.length)) s.fighter = DEFAULT_FIGHTER;
  if (s.stage !== 'roof' && s.stage !== 'lake') s.stage = 'lake';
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
  training(): void;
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
  rotate: HTMLElement;
  loading: HTMLElement;
  private s: Settings;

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
        </div>
        <nav class="title-menu">
          <div class="pick" role="radiogroup" aria-label="Fighter">
            ${ROSTER.map((d, i) => `<button data-f="${i}" role="radio" style="--fc:rgb(${d.hue.map((c) => Math.round(Math.min(1, c * 1.1 + 0.15) * 255)).join(',')})"><b>${d.name}</b><small>${d.title}</small></button>`).join('')}
          </div>
          <button class="btn primary" data-a="fight"><b>FIGHT</b><small class="vs"></small></button>
          <div class="level" role="group" aria-label="Bot level">
            <span class="level-label">BOT</span>
            <div class="level-pips">${[1, 2, 3, 4, 5].map((i) => `<button data-l="${i}" aria-label="Level ${i}"></button>`).join('')}</div>
            <span class="level-name"></span>
          </div>
          <div class="level stage seg" data-k="stage" role="radiogroup" aria-label="Stage">
            <span class="level-label">STAGE</span>
            <button data-v="lake" role="radio">Shallows</button><button data-v="roof" role="radio">Rooftop</button>
          </div>
          <button class="btn" data-a="training"><b>TRAINING</b><small>A dummy, no clock</small></button>
          <div class="row">
            <button class="btn small" data-a="how">HOW TO PLAY</button>
            <button class="btn small" data-a="opts">SETTINGS</button>
          </div>
        </nav>
        <div class="foot">M1 · the feel slice</div>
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
      </div>`);
    this.opts = el(`
      <div class="panel sheet opts">
        <h2>Settings</h2>
        <div class="opt"><span>Graphics</span><div class="seg" data-k="quality">${['auto', 'lite', 'medium', 'high'].map((q) => `<button data-v="${q}">${q}</button>`).join('')}</div></div>
        <div class="opt"><span>Sound</span><div class="seg" data-k="sound"><button data-v="true">on</button><button data-v="false">off</button></div></div>
        <div class="opt"><span>Vibration</span><div class="seg" data-k="haptics"><button data-v="true">on</button><button data-v="false">off</button></div></div>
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
        <div class="res-title"></div>
        <div class="res-sub"></div>
        <div class="res-stats"></div>
        <div class="row">
          <button class="btn primary" data-a="restart"><b>REMATCH</b></button>
          <button class="btn" data-a="quit"><b>TITLE</b></button>
        </div>
      </div>`);
    this.rotate = el(`<div class="rotate"><div class="phone"></div><p>Turn your phone sideways to fight</p></div>`);
    if (!this.loading.isConnected) parent.append(this.loading);
    parent.append(this.title, this.how, this.opts, this.pause, this.results, this.rotate);

    let back: HTMLElement = this.title;
    const open = (p: HTMLElement) => { for (const x of [this.title, this.how, this.opts, this.pause, this.results]) x.classList.toggle('on', x === p); };
    this.parent.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
      if (!b || !this.parent.contains(b)) return;
      const a = b.dataset.a;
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
        case 'training': this.hide(); this.hooks.training(); break;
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

  private sync(): void {
    const s = this.s;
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

  showTitle(): void { this.hide(); this.title.classList.add('on'); }
  showPause(): void { this.hide(); this.pause.classList.add('on'); }
  hide(): void { for (const x of [this.title, this.how, this.opts, this.pause, this.results]) x.classList.remove('on'); }
  get open(): boolean { return [this.title, this.how, this.opts, this.pause, this.results].some((x) => x.classList.contains('on')); }

  showResults(won: boolean | null, sub: string, stats: [string, string][]): void {
    this.hide();
    const t = this.results.querySelector('.res-title') as HTMLElement;
    t.textContent = won === null ? 'DRAW' : won ? 'VICTORY' : 'DEFEAT';
    t.className = 'res-title ' + (won === null ? 'draw' : won ? 'win' : 'lose');
    (this.results.querySelector('.res-sub') as HTMLElement).textContent = sub;
    (this.results.querySelector('.res-stats') as HTMLElement).innerHTML = stats.map(([k, v]) => `<div><b>${v}</b><span>${k}</span></div>`).join('');
    this.results.classList.add('on');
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
