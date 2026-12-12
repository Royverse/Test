// Combo grades. A finished combo is scored from what it did (damage, length, variety, how it opened, how it ended) and
// graded on screen: NICE, SHARP, SURGE, OVERLOAD, STRIKELIGHT. Presentation and progression only: the sim never sees
// it. Pure, so the thresholds are pinned by tests (tests/meta.test.ts).
import type { SimEvent } from '../sim/types';

export type Opener = 'counter' | 'punish' | 'crumple' | 'back' | null;

/** one combo, as it happened, from the first hit to the moment the defender was free again */
export interface Combo {
  hits: number;
  dmg: number;
  /** distinct moves that landed in it (by move index) */
  moves: number[];
  opener: Opener;
  /** a super landed in it */
  super: boolean;
  /** it launched them (a juggle) */
  launch: boolean;
  /** it ended the round */
  ko: boolean;
}

export const GRADES = ['NICE', 'SHARP', 'SURGE', 'OVERLOAD', 'STRIKELIGHT'] as const;
const THRESH = [40, 60, 85, 115, 150];
const OPENER: Record<Exclude<Opener, null>, number> = { counter: 10, punish: 12, crumple: 20, back: 8 };

/** how stylish a combo was: damage carries it, length, variety and the read that opened it add to it */
export function styleScore(c: Combo): number {
  return Math.round(
    c.dmg * 0.2 + c.hits * 5 + Math.max(0, c.moves.length - 1) * 5 +
    (c.opener ? OPENER[c.opener] : 0) + (c.super ? 25 : 0) + (c.launch ? 8 : 0) + (c.ko ? 10 : 0),
  );
}

/** the grade's tier (0 NICE .. 4 STRIKELIGHT), or -1: not a combo worth naming (under 3 hits and under 200 damage) */
export function gradeTier(c: Combo): number {
  if (c.hits < 3 && c.dmg < 200) return -1;
  const s = styleScore(c);
  let t = -1;
  for (let i = 0; i < THRESH.length; i++) if (s >= THRESH[i]) t = i;
  return t;
}

/** Follows one attacker's combos through the sim's events and hands each finished one to `done`. */
export class ComboTracker {
  private cur: Combo | null = null;
  constructor(readonly p: number, private isSuper: (move: number) => boolean, private done: (c: Combo) => void) {}

  /** feed every event of a frame; `defenderFree` is true once the defender can act again (the combo is over) */
  frame(events: readonly SimEvent[], defenderFree: boolean): void {
    for (const e of events) {
      if (e.t !== 'hit' || e.a !== this.p) continue;
      if (!this.cur || e.combo === 1) {
        this.flush();
        this.cur = { hits: 0, dmg: 0, moves: [], opener: e.crumple ? 'crumple' : e.punish ? 'punish' : e.counter ? 'counter' : e.back ? 'back' : null, super: false, launch: false, ko: false };
      }
      const c = this.cur;
      c.hits++; c.dmg += e.dmg;
      if (e.move >= 0 && !c.moves.includes(e.move)) c.moves.push(e.move);
      if (e.move >= 0 && this.isSuper(e.move)) c.super = true;
      if (e.launch && !e.ko) c.launch = true;
      if (e.ko) c.ko = true;
    }
    if (defenderFree) this.flush();
  }

  flush(): void {
    if (this.cur) { const c = this.cur; this.cur = null; this.done(c); }
  }

  reset(): void { this.cur = null; }
}
