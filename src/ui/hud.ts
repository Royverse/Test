// The fight HUD, in the DOM over the canvas: two health bars with a chip trail that drains after the hit, a guard
// shield under each, round pips, the clock, combo counters on each side with the grade each combo earned, callouts
// (COUNTER, PUNISH, CRUMPLE, PERFECT GUARD, GUARD BREAK) and the announcer. In training, the trial under way and the
// frame advantage of the last strike. Under each guard shield, three cells of Light; when the player's Light is full a bolt button rises at the
// bottom of the screen (tap it, or draw a bolt). The first time each power is in reach a one-line coach mark says how
// to use it, once per device. It reads the sim's numbers each frame; it never writes to the sim.
import type { Match } from '../sim/types';
import { PH, ST } from '../sim/types';
import { ROSTER } from '../fighters';
import { TUNE } from '../sim/match';
import type { TouchControls } from './touch';

const h = (tag: string, cls = '', html = ''): HTMLElement => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
};

export const SPARK_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.2"/><path d="M12 1.5l1.3 5.2-1.3-.9-1.3.9zM12 22.5l-1.3-5.2 1.3.9 1.3-.9zM1.5 12l5.2-1.3-.9 1.3.9 1.3zM22.5 12l-5.2 1.3.9-1.3-.9-1.3z"/></svg>';
export const STORM_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 10.5a5 5 0 0 1 9.6-1.9A3.9 3.9 0 1 1 17.6 16H7a3.6 3.6 0 0 1-.5-5.5z" opacity=".55"/><path d="M12.8 12.2 9.6 17.6h2.6l-1.1 4.9 4.6-6.4h-2.7l1.5-3.9z"/></svg>';
export const BOLT_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.2 1 4.5 13.4h6.1L8.9 23l10.6-13.3h-6.3z"/></svg>';

export type InputDevice = 'touch' | 'keys' | 'pad';

const COACH: Record<string, Record<InputDevice, string>> = {
  // SKYBREAK
  sky_move: {
    touch: '<b>FLY</b> Push your left thumb to fly round them and climb. Hold it still to guard. Flick up to dash in, down to back off; twice down to <em>VANISH</em>.',
    keys: '<b>FLY</b> <kbd>A</kbd><kbd>D</kbd> round them, <kbd>W</kbd><kbd>S</kbd> up and down, double-tap to dash. <kbd>Shift</kbd> guards, <kbd>Q</kbd> <em>VANISHES</em>.',
    pad: '<b>FLY</b> Left stick round them and up and down. <kbd>LB</kbd> guards, <kbd>B</kbd> <em>VANISHES</em>.',
  },
  sky_rush: {
    touch: '<b>RUSH</b> Tap to fly in and strike; keep tapping. Swipe to finish it: toward them <em>BLASTAWAY</em>, up <em>SKYWARD</em>, down <em>METEOR DROP</em>. Tap as they fly to <em>CHASE</em>.',
    keys: '<b>RUSH</b> <kbd>Space</kbd> to fly in and strike; keep tapping. <kbd>J</kbd> <em>BLASTAWAY</em>, <kbd>I</kbd> up, <kbd>K</kbd> down. <kbd>Space</kbd> as they fly to <em>CHASE</em>.',
    pad: '<b>RUSH</b> <kbd>A</kbd> to fly in and strike; keep tapping. <kbd>X</kbd> <em>BLASTAWAY</em>, <kbd>Y</kbd> up. <kbd>A</kbd> as they fly to <em>CHASE</em>.',
  },
  sky_light: {
    touch: '<b>LIGHT</b> ' + SPARK_SVG + ' throws a homing <em>BLAST</em>. With a cell, ' + STORM_SVG + ' is your special. Hold <em>CHARGE</em> to gather more.',
    keys: '<b>LIGHT</b> <kbd>G</kbd> a homing <em>BLAST</em>, <kbd>R</kbd> your special with a cell. Hold <kbd>C</kbd> to <em>CHARGE</em>.',
    pad: '<b>LIGHT</b> <kbd>LT</kbd> a homing <em>BLAST</em>, <kbd>RT</kbd> your special with a cell.',
  },
  sky_beam: {
    touch: '<b>FULL LIGHT</b> Draw a bolt, or tap ' + BOLT_SVG + ': your <em>BEAM</em>. If theirs meets it, tap fast to win the clash.',
    keys: '<b>FULL LIGHT</b> <kbd>F</kbd>: your <em>BEAM</em>. If theirs meets it, tap fast to win the clash.',
    pad: '<b>FULL LIGHT</b> <kbd>RB</kbd>: your <em>BEAM</em>. If theirs meets it, tap fast to win the clash.',
  },
  sky_clash: {
    touch: '<b>CLASH</b> Tap fast on the strike side. The faster thumb pushes its beam through.',
    keys: '<b>CLASH</b> Tap <kbd>Space</kbd> fast. The faster hand pushes its beam through.',
    pad: '<b>CLASH</b> Tap <kbd>A</kbd> fast. The faster hand pushes its beam through.',
  },
  flash: {
    touch: '<b>LIGHT</b> Flick forward twice: <em>FLASHSTEP</em> behind them. Twice back: <em>FADE</em>.',
    keys: '<b>LIGHT</b> <kbd>D</kbd><kbd>D</kbd><kbd>D</kbd>: <em>FLASHSTEP</em> behind them. <kbd>A</kbd><kbd>A</kbd><kbd>A</kbd>: <em>FADE</em>.',
    pad: '<b>LIGHT</b> <kbd>B</kbd> then <kbd>B</kbd> mid-dash: <em>FLASHSTEP</em> behind them.',
  },
  power: {
    touch: '<b>LIGHT</b> Tap ' + SPARK_SVG + ' to throw a <em>SPARK</em>. With two cells, ' + STORM_SVG + ' calls the <em>STORM</em> down on them.',
    keys: '<b>LIGHT</b> <kbd>G</kbd>: throw a <em>SPARK</em>. With two cells, <kbd>R</kbd>: call the <em>STORM</em> down on them.',
    pad: '<b>LIGHT</b> <kbd>LT</kbd>: throw a <em>SPARK</em>. With two cells, <kbd>RT</kbd>: call the <em>STORM</em> down on them.',
  },
  burst: {
    touch: '<b>BURST</b> Caught in a combo with two cells: tap ' + SPARK_SVG + ' to break out.',
    keys: '<b>BURST</b> Caught in a combo with two cells: <kbd>G</kbd> to break out.',
    pad: '<b>BURST</b> Caught in a combo with two cells: <kbd>LT</kbd> to break out.',
  },
  super: {
    touch: '<b>FULL LIGHT</b> Draw a bolt, or tap ' + BOLT_SVG + ': <em>STRIKELIGHT</em>.',
    keys: '<b>FULL LIGHT</b> <kbd>F</kbd>: <em>STRIKELIGHT</em>. It goes straight through them.',
    pad: '<b>FULL LIGHT</b> <kbd>RB</kbd>: <em>STRIKELIGHT</em>. It goes straight through them.',
  },
};

interface Side {
  root: HTMLElement; fill: HTMLElement; chip: HTMLElement; guard: HTMLElement; pips: HTMLElement[]; name: HTMLElement;
  light: HTMLElement; cells: HTMLElement[]; lightShown: number;
  combo: HTMLElement; comboN: HTMLElement; comboD: HTMLElement; callout: HTMLElement; grade: HTMLElement; gradeT: number;
  shown: number; chipV: number; chipHold: number; comboT: number; lastHp: number; shake: number;
  /** the head's place on screen (anchor()), eased */
  ax: number; ay: number;
}

export class Hud {
  root: HTMLElement;
  private sides: Side[] = [];
  private timer: HTMLElement;
  private ann: HTMLElement;
  private annSub: HTMLElement;
  private annT = 0;
  pauseBtn: HTMLButtonElement;
  private lastTimer = -2;
  /** the bolt button: tap it with full Light */
  boltBtn: HTMLButtonElement;
  onSuper: () => void = () => {};
  /** the Spark and Stormcall buttons: tap with one and two cells of Light */
  sparkBtn: HTMLButtonElement;
  private burstShown = false;
  stormBtn: HTMLButtonElement;
  onPower: (which: number) => void = () => {};
  /** coach marks show only in a real fight, never in the attract loop */
  coaching = false;
  device: InputDevice = 'touch';
  private coachEl: HTMLElement;
  private coachT = 0;

  constructor(parent: HTMLElement) {
    this.root = h('div', 'hud');
    const top = h('div', 'hud-top');
    for (let i = 0; i < 2; i++) {
      const root = h('div', `hud-side p${i + 1}`);
      const name = h('div', 'hud-name');
      const bar = h('div', 'hud-bar');
      const chip = h('i', 'hud-chip');
      const fill = h('i', 'hud-fill');
      bar.append(chip, fill, h('b', 'hud-bar-gloss'));
      const guard = h('i');
      const gwrap = h('div', 'hud-guard');
      gwrap.append(guard);
      const light = h('div', 'hud-light');
      const cells = [0, 1, 2].map(() => { const c = h('b'); c.append(h('i')); return c; });
      light.append(...cells, h('span', 'hud-light-tag', 'STRIKELIGHT'));
      const pipRow = h('div', 'hud-pips');
      const pips = [h('b'), h('b')];
      pipRow.append(...pips);
      const meta = h('div', 'hud-meta');
      meta.append(name, pipRow);
      root.append(meta, bar, gwrap, light);
      top.append(root);
      const combo = h('div', `hud-combo p${i + 1}`);
      const comboN = h('b');
      const comboD = h('em');
      combo.append(comboN, h('span', '', 'HITS'), comboD);
      const callout = h('div', `hud-callout p${i + 1}`);
      const grade = h('div', `hud-grade p${i + 1}`);
      this.root.append(combo, callout, grade);
      this.sides.push({ root, fill, chip, guard, pips, name, light, cells, lightShown: 0, combo, comboN, comboD, callout, grade, gradeT: 0, shown: 1, chipV: 1, chipHold: 0, comboT: 0, lastHp: -1, shake: 0, ax: i ? innerWidth * 0.7 : innerWidth * 0.3, ay: innerHeight * 0.35 });
      if (i === 0) {
        this.timer = h('div', 'hud-timer', '60');
        top.append(this.timer);
      }
    }
    this.timer = top.querySelector('.hud-timer') as HTMLElement;
    this.pauseBtn = h('button', 'hud-pause', '<span></span><span></span>') as HTMLButtonElement;
    this.pauseBtn.setAttribute('aria-label', 'Pause');
    this.ann = h('div', 'hud-ann');
    this.annSub = h('div', 'hud-ann-sub');
    const annWrap = h('div', 'hud-ann-wrap');
    annWrap.append(this.ann, this.annSub);
    this.boltBtn = h('button', 'hud-bolt', BOLT_SVG + '<span>STRIKELIGHT</span>') as HTMLButtonElement;
    this.boltBtn.setAttribute('aria-label', 'STRIKELIGHT');
    this.coachEl = h('div', 'hud-coach');
    const pw = (cls: string, svg: string, label: string, which: number) => {
      const b = h('button', 'hud-pw ' + cls, svg + '<span>' + label + '</span>') as HTMLButtonElement;
      b.setAttribute('aria-label', label);
      b.dataset.which = String(which);
      return b;
    };
    this.sparkBtn = pw('spark', SPARK_SVG, 'SPARK', 1);
    this.stormBtn = pw('storm', STORM_SVG, 'STORM', 2);
    this.trialEl = h('div', 'hud-trial');
    this.trialEl.innerHTML = `<div class="hud-trial-head"><b></b><span></span></div><ol></ol><p></p>
      <div class="hud-trial-btns"><button data-t="show">SHOW ME</button><button data-t="reset">RESET</button><button data-t="next">NEXT</button></div>`;
    this.trialEl.addEventListener('pointerdown', (e) => {
      const b = (e.target as HTMLElement).closest('button');
      if (!b) return;
      e.preventDefault(); e.stopPropagation();
      this.onTrial(b.dataset.t as 'show' | 'reset' | 'next');
    });
    this.advEl = h('div', 'hud-adv');
    this.root.append(top, this.pauseBtn, annWrap, this.boltBtn, this.sparkBtn, this.stormBtn, this.coachEl, this.trialEl, this.advEl);
    parent.append(this.root);
  }

  /** The power buttons take their touches through the touch layer (TouchControls.buttons): a hit circle at least 52 px
   *  across, a tap that fires on the lift or a short still hold, a slide that stays a strike. And the reads it calls out
   *  for the player (COUNTER, PUNISH, CRUMPLE, PERFECT GUARD, GUARD BREAK) each get their own buzz. */
  bindTouch(t: TouchControls): void {
    const live = (b: HTMLElement) => () => this.root.classList.contains('on') && b.classList.contains('on');
    t.buttons = [
      { el: this.boltBtn, live: live(this.boltBtn), fire: () => this.onSuper() },
      { el: this.sparkBtn, live: live(this.sparkBtn), fire: () => this.onPower(1) },
      { el: this.stormBtn, live: live(this.stormBtn), fire: () => this.onPower(2) },
    ];
    this.onCue = (k) => t.cue(k);
  }
  /** a felt cue for the player's own reads (see bindTouch) */
  onCue: (kind: string) => void = () => {};
  private lowWarned = false;

  // ---------------------------------------------------------------- diegetic placement
  /** where fighter i's head is on screen (CSS px): their callouts, grade and combo count hang beside it, on the
   *  side away from the other fighter, and stay inside the screen */
  anchor(i: number, x: number, y: number, onScreen: boolean): void {
    const s = this.sides[i];
    if (!s) return;
    const W = innerWidth, H = innerHeight;
    const other = this.sides[1 - i];
    void other;
    s.ax += ((onScreen ? x : s.ax) - s.ax) * 0.35;
    s.ay += ((onScreen ? y : s.ay) - s.ay) * 0.35;
    const cx = Math.min(W * 0.82, Math.max(W * 0.18, s.ax)), cy = Math.min(H * 0.62, Math.max(H * 0.2, s.ay));
    for (const e of [s.combo, s.callout, s.grade]) { e.style.setProperty('--ax', `${cx.toFixed(1)}px`); e.style.setProperty('--ay', `${cy.toFixed(1)}px`); }
    this.root.classList.add('anchored');
  }

  // ---------------------------------------------------------------- training: trials and frame advantage
  private trialEl: HTMLElement;
  private advEl: HTMLElement;
  onTrial: (what: 'show' | 'reset' | 'next') => void = () => {};

  /** the trial under way: its name, its steps (how each is drawn) with the ones done ticked, and its state */
  trial(t: { name: string; index: string; note: string; steps: string[]; done: number; state: 'try' | 'demo' | 'clear'; cleared: boolean } | null): void {
    this.trialEl.classList.toggle('on', !!t);
    if (!t) return;
    (this.trialEl.querySelector('.hud-trial-head b') as HTMLElement).textContent = t.name;
    (this.trialEl.querySelector('.hud-trial-head span') as HTMLElement).textContent = t.index + (t.cleared ? ' · ✓' : '');
    const ol = this.trialEl.querySelector('ol') as HTMLElement;
    const html = t.steps.map((st, i) => `<li class="${i < t.done ? 'done' : i === t.done ? 'next' : ''}">${st}</li>`).join('');
    if (ol.innerHTML !== html) ol.innerHTML = html;
    (this.trialEl.querySelector('p') as HTMLElement).textContent = t.state === 'demo' ? 'Watch: this is the timing.' : t.state === 'clear' ? 'Clear! Again, or NEXT.' : t.note;
    this.trialEl.classList.toggle('demo', t.state === 'demo');
    this.trialEl.classList.toggle('clear', t.state === 'clear');
  }

  /** how far ahead (+) or behind (−) your last strike left you, in frames, once you both can act again */
  advantage(kind: 'hit' | 'block' | null, frames = 0): void {
    if (!kind) { this.advEl.classList.remove('on'); return; }
    this.advEl.innerHTML = `<span>ON ${kind.toUpperCase()}</span><b class="${frames > 0 ? 'plus' : frames < 0 ? 'minus' : ''}">${frames > 0 ? '+' : frames < 0 ? '−' : '±'}${Math.abs(frames)}</b>`;
    this.advEl.classList.add('on');
  }

  /** a finished combo's grade beside its counter: NICE, SHARP, SURGE, OVERLOAD, STRIKELIGHT */
  grade(p: number, tier: number, word: string, dmg: number): void {
    const s = this.sides[p];
    s.grade.innerHTML = `<b>${word}</b><span>${Math.round(dmg)} dmg</span>`;
    s.grade.className = `hud-grade p${p + 1} t${tier}`;
    void s.grade.offsetWidth;
    s.grade.classList.add('in');
    s.gradeT = 1.6 + tier * 0.15;
    // the counter stays up while its grade is read
    s.comboT = Math.max(s.comboT, 1.2);
  }

  setNames(a: string, b: string): void {
    this.sides[0].name.textContent = a;
    this.sides[1].name.textContent = b;
  }

  show(on: boolean): void { this.root.classList.toggle('on', on); }

  /** the big centre text: ROUND 1, FIGHT, K.O., PERFECT... */
  announce(text: string, sub = '', kind = '', hold = 1.1): void {
    this.ann.textContent = text;
    this.annSub.textContent = sub;
    this.ann.className = 'hud-ann ' + kind;
    void this.ann.offsetWidth; // restart the animation
    this.ann.classList.add('in');
    this.annSub.className = 'hud-ann-sub' + (sub ? ' in' : '');
    this.annT = hold;
  }

  /** a one-line tip, once per device */
  coach(key: string): void {
    const id = 'strikelight.coach.' + key;
    try { if (localStorage.getItem(id)) return; localStorage.setItem(id, '1'); } catch { /* private mode: show it anyway */ }
    this.coachEl.innerHTML = COACH[key][this.device];
    this.coachEl.classList.remove('in');
    void this.coachEl.offsetWidth;
    this.coachEl.classList.add('in');
    this.coachT = 5.5;
  }

  /** take down a tip still showing from the last fight (a new fight, or a trial, starts clean) */
  clearCoach(): void {
    this.coachT = 0;
    this.coachEl.classList.remove('in');
  }

  callout(p: number, text: string, kind = ''): void {
    const c = this.sides[p].callout;
    c.textContent = text;
    c.className = `hud-callout p${p + 1} ${kind}`;
    void c.offsetWidth;
    c.classList.add('in');
    if (p === 0 && (kind === 'counter' || kind === 'punish' || kind === 'crumple' || kind === 'perfect' || kind === 'break')) this.onCue(kind);
  }

  combo(p: number, hits: number, dmg: number): void {
    const s = this.sides[p];
    if (hits < 2) return;
    s.comboN.textContent = String(hits);
    s.comboD.textContent = String(Math.round(dmg));
    s.combo.classList.remove('in');
    void s.combo.offsetWidth;
    s.combo.classList.add('in');
    s.comboT = 1.4;
  }

  /** seconds since anything on the bars changed: past a moment the top of the screen settles back, so the fight is
   *  what you look at, and lifts again the instant there's news */
  private calm = 0;

  update(dt: number, m: Match): void {
    this.calm += dt;
    if (m.phase !== PH.FIGHT || m.f.some((f) => f.meter >= TUNE.meterMax) || m.timer < 10 * 60) this.calm = 0;
    this.root.classList.toggle('calm', this.calm > 2.4);
    for (let i = 0; i < 2; i++) {
      const f = m.f[i], s = this.sides[i];
      const max = ROSTER[f.char].hp;
      const v = Math.max(0, f.hp / max);
      if (s.lastHp >= 0 && f.hp < s.lastHp) { s.chipHold = 0.55; s.shake = 1; this.calm = 0; }
      if (f.hp > s.lastHp) { s.chipV = v; if (i === 0) this.lowWarned = false; } // a new round refills
      // the player's own health crossing into the last quarter: one heartbeat in the hand (Beyond the HUD's
      // player-avatar link: internal state felt rather than read)
      if (i === 0 && m.phase === PH.FIGHT && v < 0.25 && v > 0 && !this.lowWarned && s.lastHp >= 0) { this.lowWarned = true; this.onCue('heart'); }
      s.lastHp = f.hp;
      s.shown += (v - s.shown) * Math.min(1, dt * 30);
      if (s.chipHold > 0) s.chipHold -= dt;
      else s.chipV += (s.shown - s.chipV) * Math.min(1, dt * 3.5);
      if (s.chipV < s.shown) s.chipV = s.shown;
      s.fill.style.transform = `scaleX(${s.shown.toFixed(4)})`;
      s.chip.style.transform = `scaleX(${s.chipV.toFixed(4)})`;
      s.fill.classList.toggle('low', v < 0.25);
      const g = f.guard / TUNE.guardMax;
      s.guard.style.transform = `scaleX(${Math.max(0, g).toFixed(3)})`;
      s.guard.parentElement!.classList.toggle('broken', f.st === 18);
      s.guard.parentElement!.classList.toggle('low', g < 0.3);
      // the guard only shows once it has been worn
      s.guard.parentElement!.classList.toggle('full', g > 0.985 && f.st !== 18);
      s.pips.forEach((p, k) => p.classList.toggle('won', m.wins[i] > k));
      // Light: three cells; the bar eases toward the number so a spend drains visibly
      s.lightShown += (f.meter - s.lightShown) * Math.min(1, dt * 12);
      s.cells.forEach((c, k) => {
        const v = Math.max(0, Math.min(1, (s.lightShown - k * 100) / 100));
        (c.firstChild as HTMLElement).style.transform = `scaleX(${v.toFixed(3)})`;
        const lit = f.meter >= (k + 1) * 100;
        // a cell filling is an event: it flares once
        if (lit && !c.classList.contains('lit') && m.phase === PH.FIGHT) { c.classList.remove('pop'); void c.offsetWidth; c.classList.add('pop'); }
        c.classList.toggle('lit', lit);
      });
      const full = f.meter >= TUNE.meterMax;
      s.light.classList.toggle('full', full);
      s.light.classList.toggle('armed', full && f.supF > 0);
      if (i === 0) {
        this.boltBtn.classList.toggle('on', full && m.phase === PH.FIGHT);
        this.boltBtn.classList.toggle('armed', full && f.supF > 0 && m.phase === PH.FIGHT);
        // under a combo or a guard with two cells lit, both buttons are a Burst
        const burst = m.phase === PH.FIGHT && f.meter >= TUNE.burstCost && f.hp > 0 &&
          (f.st === ST.HITSTUN || f.st === ST.BLOCKSTUN || f.st === ST.AIR || f.st === ST.CRUMPLE);
        if (burst !== this.burstShown) {
          this.burstShown = burst;
          for (const [b, l] of [[this.sparkBtn, 'SPARK'], [this.stormBtn, 'STORM']] as const) {
            b.classList.toggle('burst', burst); b.querySelector('span')!.textContent = burst ? 'BURST' : l;
          }
        }
        this.sparkBtn.classList.toggle('on', burst || (f.meter >= 100 && f.sparkF === 0 && m.phase === PH.FIGHT));
        this.stormBtn.classList.toggle('on', burst || (f.meter >= 200 && f.stormF === 0 && m.phase === PH.FIGHT));
        if (burst && this.coaching) this.coach('burst');
        if (this.coaching && m.phase === PH.FIGHT) {
          if (full) this.coach('super');
          else if (f.meter >= 200) this.coach('power');
          else if (f.meter >= TUNE.flashCost) this.coach('flash');
        }
      }
      s.shake = Math.max(0, s.shake - dt * 6);
      s.root.style.setProperty('--shake', s.shake.toFixed(3));
      if (s.comboT > 0) { s.comboT -= dt; if (s.comboT <= 0) s.combo.classList.remove('in'); }
      if (s.gradeT > 0) { s.gradeT -= dt; if (s.gradeT <= 0) s.grade.classList.remove('in'); }
    }
    const secs = m.cfg.training ? -1 : Math.ceil(m.timer / 60);
    if (secs !== this.lastTimer) {
      this.timer.textContent = secs < 0 ? '∞' : String(Math.max(0, secs));
      this.timer.classList.toggle('low', secs >= 0 && secs <= 10 && m.phase === PH.FIGHT);
      this.lastTimer = secs;
    }
    if (this.coachT > 0) { this.coachT -= dt; if (this.coachT <= 0) this.coachEl.classList.remove('in'); }
    if (this.annT > 0) {
      this.annT -= dt;
      if (this.annT <= 0) { this.ann.classList.remove('in'); this.ann.classList.add('out'); this.annSub.classList.remove('in'); }
    }
  }
}
