// FIRST STEPS: the controls taught by doing, before the first fight (docs/research/ui.md).
//
// Teach by doing, one thing at a time, a few words each (Ernest Adams's "Eight ways to make a bad tutorial"; the
// developers in PC Gamer's "How developers build the tutorials you skip"): each step names one gesture in a line, a
// ghost thumb plays it on the glass (TouchControls.demo), and the step ticks off the moment the player's own fighter does
// it, read from the sim's state, never from the input (so keys and pads pass the same checks). Against the training
// dummy, so nothing punishes a beginner; a SKIP is always there and it's offered once (Apple's HIG: a guided flow easy to
// skip or escape). The logic (DrillLogic) is pure and tested; Drill is the card on screen.
import type { Match } from '../sim/types';
import { LV, ST } from '../sim/types';
import { ROSTER } from '../fighters';
import type { DemoGesture } from './touch';

type Dev = 'touch' | 'keys' | 'pad';
type FighterLike = Pick<Match['f'][0], 'st' | 'guarding' | 'move' | 'char'>;
export interface DrillState { frame: number; f: FighterLike[] }

export interface DrillStep {
  id: string;
  /** what to do, by device */
  say: Record<Dev, string>;
  demo: DemoGesture;
  /** frames the condition must hold, summed (1: once is enough) */
  need: number;
  holds: (f: FighterLike) => boolean;
}

const mv = (f: FighterLike) => (f.move >= 0 ? ROSTER[f.char]?.moves[f.move] : undefined);
const attacking = (f: FighterLike) => f.st === ST.ATTACK && !!mv(f);

export const DRILL: DrillStep[] = [
  {
    id: 'walk', need: 30,
    say: { touch: '<b>WALK</b> Slide your left thumb. You move as fast as it does.', keys: '<b>WALK</b> <kbd>A</kbd> <kbd>D</kbd>', pad: '<b>WALK</b> Left stick' },
    demo: { zone: 'body', path: [[0.3, 0.6], [0.7, 0.6], [0.4, 0.6]], ms: 1200 },
    holds: (f) => f.st === ST.WALK,
  },
  {
    id: 'guard', need: 45,
    say: { touch: '<b>GUARD</b> Rest your left thumb still. Slide it down a little to guard low.', keys: '<b>GUARD</b> Hold <kbd>A</kbd> (away), <kbd>S</kbd> low', pad: '<b>GUARD</b> Hold the stick away' },
    demo: { zone: 'body', path: [[0.5, 0.55]], ms: 0, hold: 1100 },
    holds: (f) => f.guarding > 0 && f.st !== ST.WALK,
  },
  {
    id: 'dash', need: 1,
    say: { touch: '<b>DASH</b> Flick your left thumb sideways, short and quick.', keys: '<b>DASH</b> Double-tap <kbd>D</kbd> or <kbd>A</kbd>', pad: '<b>DASH</b> Flick the stick twice' },
    demo: { zone: 'body', path: [[0.35, 0.6], [0.72, 0.6]], ms: 110 },
    holds: (f) => f.st === ST.DASH || f.st === ST.BACKDASH,
  },
  {
    id: 'jump', need: 1,
    say: { touch: '<b>JUMP</b> Flick your left thumb up.', keys: '<b>JUMP</b> <kbd>W</kbd>', pad: '<b>JUMP</b> Stick up' },
    demo: { zone: 'body', path: [[0.5, 0.75], [0.56, 0.35]], ms: 110 },
    holds: (f) => f.st === ST.PREJUMP || f.st === ST.JUMP,
  },
  {
    id: 'jab', need: 1,
    say: { touch: '<b>JAB</b> Tap the right side. Your fastest strike.', keys: '<b>JAB</b> <kbd>Space</kbd>', pad: '<b>JAB</b> <kbd>A</kbd>' },
    demo: { zone: 'strike', path: [[0.5, 0.45]], ms: 0, hold: 90 },
    holds: (f) => attacking(f) && mv(f)!.kind === 'jab',
  },
  {
    id: 'straight', need: 1,
    say: { touch: '<b>STRIKE</b> Swipe toward them. The third you swipe through is how high it goes.', keys: '<b>STRIKE</b> <kbd>J</kbd>', pad: '<b>STRIKE</b> Right stick, flick toward them' },
    demo: { zone: 'strike', path: [[0.2, 0.5], [0.8, 0.5]], ms: 170 },
    holds: (f) => attacking(f) && mv(f)!.id.startsWith('straight_'),
  },
  {
    id: 'low', need: 1,
    say: { touch: '<b>LOW</b> Swipe through the bottom third.', keys: '<b>LOW</b> Hold <kbd>S</kbd>, then <kbd>J</kbd>', pad: '<b>LOW</b> Stick down, then flick toward them' },
    demo: { zone: 'strike', path: [[0.2, 0.86], [0.8, 0.86]], ms: 170 },
    holds: (f) => attacking(f) && mv(f)!.level === LV.LOW,
  },
  {
    id: 'heavy', need: 1,
    say: { touch: '<b>HEAVY</b> Keep the swipe going, long: it turns heavy.', keys: '<b>HEAVY</b> Hold <kbd>J</kbd>', pad: '<b>HEAVY</b> Hold the flick' },
    demo: { zone: 'strike', path: [[0.05, 0.5], [0.97, 0.5]], ms: 330 },
    holds: (f) => attacking(f) && mv(f)!.weight === 'heavy' && mv(f)!.id.startsWith('straight_'),
  },
];

/** where the player is in the drill: pure, fed the match once a drawn frame */
export class DrillLogic {
  step = 0;
  held = 0;
  private lastFrame = -1;
  get done(): boolean { return this.step >= DRILL.length; }
  get current(): DrillStep | null { return DRILL[this.step] ?? null; }
  /** fold in the sim's state; true when a step was just completed */
  feed(m: DrillState): boolean {
    const s = this.current;
    if (!s) return false;
    const df = this.lastFrame < 0 ? 1 : Math.max(0, m.frame - this.lastFrame);
    this.lastFrame = m.frame;
    if (df === 0) return false;
    if (s.holds(m.f[0])) this.held += df;
    if (this.held >= s.need) { this.step++; this.held = 0; return true; }
    return false;
  }
  /** 0..1 through the current step */
  get progress(): number { const s = this.current; return s ? Math.min(1, this.held / s.need) : 1; }
}

const KEY = 'strikelight.drill.v1';
/** a first-time player is offered FIRST STEPS once, before their first fight */
export function drillSeen(): boolean { try { return !!localStorage.getItem(KEY); } catch { return true; } }
export function markDrillSeen(): void { try { localStorage.setItem(KEY, '1'); } catch { /* private mode */ } }

/** the card: the step's line, a dot per step, SKIP; ticks off with a pulse and a short buzz */
export class Drill {
  el: HTMLElement;
  private logic = new DrillLogic();
  private say: HTMLElement;
  private dots: HTMLElement[] = [];
  private bar: HTMLElement;
  active = false;
  device: Dev = 'touch';
  private outT = 0;
  onDone: (skipped: boolean) => void = () => {};
  onDemo: (d: DemoGesture | null) => void = () => {};
  onTick: () => void = () => {};

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'drill';
    this.el.innerHTML = `<div class="drill-head"><span>FIRST STEPS</span><div class="drill-dots">${DRILL.map(() => '<i></i>').join('')}</div><button class="drill-skip" type="button">SKIP</button></div><p class="drill-say" aria-live="polite"></p><div class="drill-bar"><i></i></div>`;
    this.say = this.el.querySelector('.drill-say') as HTMLElement;
    this.bar = this.el.querySelector('.drill-bar i') as HTMLElement;
    this.dots = [...this.el.querySelectorAll<HTMLElement>('.drill-dots i')];
    this.el.querySelector('.drill-skip')!.addEventListener('click', (e) => { e.stopPropagation(); this.finish(true); });
    parent.append(this.el);
  }

  start(device: Dev): void {
    this.logic = new DrillLogic();
    this.device = device;
    this.active = true;
    this.outT = 0;
    markDrillSeen();
    this.el.classList.add('on');
    this.el.classList.remove('done');
    this.show();
  }

  stop(): void {
    if (!this.active && !this.el.classList.contains('on')) return;
    this.active = false;
    this.outT = 0;
    this.el.classList.remove('on', 'done');
    this.onDemo(null);
  }

  private finish(skipped: boolean): void {
    if (!this.active) return;
    this.stop();
    this.onDone(skipped);
  }

  private show(): void {
    const s = this.logic.current;
    this.dots.forEach((d, i) => { d.classList.toggle('ok', i < this.logic.step); d.classList.toggle('now', i === this.logic.step); });
    if (!s) {
      this.say.innerHTML = '<b>READY</b> That\'s the basics. Light and powers teach themselves as you fight.';
      this.el.classList.add('done');
      this.onDemo(null);
      return;
    }
    this.say.innerHTML = s.say[this.device];
    this.say.classList.remove('in'); void this.say.offsetWidth; this.say.classList.add('in');
    // a demonstration thumb only for the thumbs: keys and pads read the line
    this.onDemo(this.device === 'touch' ? s.demo : null);
  }

  update(dt: number, m: Match): void {
    if (!this.active) return;
    if (this.outT > 0) { this.outT -= dt; if (this.outT <= 0) this.finish(false); return; }
    if (this.logic.feed(m)) {
      this.onTick();
      this.el.classList.remove('tick'); void this.el.offsetWidth; this.el.classList.add('tick');
      this.show();
      if (this.logic.done) this.outT = 2.4;
    }
    this.bar.style.transform = `scaleX(${this.logic.progress.toFixed(3)})`;
  }
}
