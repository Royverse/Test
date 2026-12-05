// The fight HUD, in the DOM over the canvas: two health bars with a chip trail that drains after the hit, a guard
// shield under each, round pips, the clock, combo counters on each side, callouts (COUNTER, GUARD BREAK) and the
// announcer. It reads the sim's numbers each frame; it never writes to the sim.
import type { Match } from '../sim/types';
import { PH } from '../sim/types';
import { ROSTER } from '../fighters';
import { TUNE } from '../sim/match';

const h = (tag: string, cls = '', html = ''): HTMLElement => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
};

interface Side {
  root: HTMLElement; fill: HTMLElement; chip: HTMLElement; guard: HTMLElement; pips: HTMLElement[]; name: HTMLElement;
  combo: HTMLElement; comboN: HTMLElement; comboD: HTMLElement; callout: HTMLElement;
  shown: number; chipV: number; chipHold: number; comboT: number; lastHp: number; shake: number;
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
      const pipRow = h('div', 'hud-pips');
      const pips = [h('b'), h('b')];
      pipRow.append(...pips);
      const meta = h('div', 'hud-meta');
      meta.append(name, pipRow);
      root.append(meta, bar, gwrap);
      top.append(root);
      const combo = h('div', `hud-combo p${i + 1}`);
      const comboN = h('b');
      const comboD = h('em');
      combo.append(comboN, h('span', '', 'HITS'), comboD);
      const callout = h('div', `hud-callout p${i + 1}`);
      this.root.append(combo, callout);
      this.sides.push({ root, fill, chip, guard, pips, name, combo, comboN, comboD, callout, shown: 1, chipV: 1, chipHold: 0, comboT: 0, lastHp: -1, shake: 0 });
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
    this.root.append(top, this.pauseBtn, annWrap);
    parent.append(this.root);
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

  callout(p: number, text: string, kind = ''): void {
    const c = this.sides[p].callout;
    c.textContent = text;
    c.className = `hud-callout p${p + 1} ${kind}`;
    void c.offsetWidth;
    c.classList.add('in');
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

  update(dt: number, m: Match): void {
    for (let i = 0; i < 2; i++) {
      const f = m.f[i], s = this.sides[i];
      const max = ROSTER[f.char].hp;
      const v = Math.max(0, f.hp / max);
      if (s.lastHp >= 0 && f.hp < s.lastHp) { s.chipHold = 0.55; s.shake = 1; }
      if (f.hp > s.lastHp) { s.chipV = v; } // a new round refills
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
      s.pips.forEach((p, k) => p.classList.toggle('won', m.wins[i] > k));
      s.shake = Math.max(0, s.shake - dt * 6);
      s.root.style.setProperty('--shake', s.shake.toFixed(3));
      if (s.comboT > 0) { s.comboT -= dt; if (s.comboT <= 0) s.combo.classList.remove('in'); }
    }
    const secs = m.cfg.training ? -1 : Math.ceil(m.timer / 60);
    if (secs !== this.lastTimer) {
      this.timer.textContent = secs < 0 ? '∞' : String(Math.max(0, secs));
      this.timer.classList.toggle('low', secs >= 0 && secs <= 10 && m.phase === PH.FIGHT);
      this.lastTimer = secs;
    }
    if (this.annT > 0) {
      this.annT -= dt;
      if (this.annT <= 0) { this.ann.classList.remove('in'); this.ann.classList.add('out'); this.annSub.classList.remove('in'); }
    }
  }
}
