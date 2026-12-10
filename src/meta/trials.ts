// Combo trials: six per fighter, from the string a first-timer can tap to the super that cancels a confirmed combo.
// Each is written as the gestures a player makes; a solver finds the timing by running the real sim (cloned, so it
// never touches the live match), which does three jobs: the tests prove every trial can be done, SHOW ME plays the
// solved inputs through the live fight, and the timing the player needs is the timing the sim actually has.
import { ROSTER, moveIndex } from '../fighters';
import { TUNE, step } from '../sim/match';
import { cloneMatch } from '../sim/hash';
import { ACT, BAND, NO_INPUT, POWER, REFINE, SK, ST, encodeStrike, type FrameInput, type Match, type SimEvent } from '../sim/types';

export type Gesture =
  | { k: 'tap' }
  | { k: 'swipe'; band: 'high' | 'mid' | 'low'; heavy?: boolean }
  | { k: 'up'; heavy?: boolean }
  | { k: 'down'; heavy?: boolean }
  | { k: 'super' }
  /** Flashstep: forward twice; vanish, then out behind them */
  | { k: 'flash' };

export interface TrialStep {
  g: Gesture;
  /** the move this must land as (absent for a Flashstep, which lands nothing) */
  move?: string;
  /** it must land to their back */
  back?: boolean;
  /** it must PUNISH (land in the recovery of a strike that missed) */
  punish?: boolean;
}

export interface TrialDef {
  id: string;
  fighter: string;
  name: string;
  /** one line: what it teaches */
  note: string;
  /** metres between them when it starts */
  gap: number;
  steps: TrialStep[];
  /** what the dummy does, by frames since the reset (it throws a strike that misses, for a punish to answer) */
  dummy?: { at: number; g: Gesture }[];
}

const tap: TrialStep['g'] = { k: 'tap' };
const whiff = [{ at: 8, g: { k: 'swipe', band: 'mid', heavy: true } as Gesture }];
export const TRIALS: TrialDef[] = [
  // Vela
  { id: 'v1', fighter: 'vela', name: 'The Lantern String', note: 'Tap on the beat: each link lands as the last one does.', gap: 1.0,
    steps: [{ g: tap, move: 'jab' }, { g: tap, move: 'one_two' }, { g: tap, move: 'lantern_hook' }, { g: tap, move: 'comet_spin' }] },
  { id: 'v2', fighter: 'vela', name: 'Cross to Comet', note: 'The Lantern Cross starts a string of its own.', gap: 1.1,
    steps: [{ g: { k: 'swipe', band: 'high' }, move: 'straight_high_l' }, { g: tap, move: 'lantern_hook' }, { g: tap, move: 'comet_spin' }] },
  { id: 'v3', fighter: 'vela', name: 'Skyline Juggle', note: 'Launch them, then catch them on the way down.', gap: 1.0,
    steps: [{ g: { k: 'up', heavy: true }, move: 'rising_h' }, { g: { k: 'up' }, move: 'rising_l' }] },
  { id: 'v4', fighter: 'vela', name: 'Make Them Pay', note: 'They miss: a heavy in their recovery is a PUNISH, and they crumple. Then the string.', gap: 2.3, dummy: whiff,
    steps: [{ g: { k: 'swipe', band: 'mid', heavy: true }, move: 'straight_mid_h', punish: true }, { g: tap, move: 'jab' }, { g: tap, move: 'one_two' }, { g: tap, move: 'lantern_hook' }] },
  { id: 'v5', fighter: 'vela', name: 'Behind the Storm', note: 'They miss: Flashstep behind them while they recover, and hit the back.', gap: 2.3, dummy: whiff,
    steps: [{ g: { k: 'flash' } }, { g: { k: 'swipe', band: 'high' }, move: 'straight_high_l', back: true }, { g: tap, move: 'lantern_hook' }] },
  { id: 'v6', fighter: 'vela', name: 'Light It Up', note: 'STRIKELIGHT cuts any strike short: confirm, then let it fly.', gap: 1.0,
    steps: [{ g: tap, move: 'jab' }, { g: tap, move: 'one_two' }, { g: { k: 'super' }, move: 'strikelight' }] },
  // Roy
  { id: 'r1', fighter: 'roy', name: 'The Circuit', note: 'Tap on the beat; the last link comes down from overhead.', gap: 1.0,
    steps: [{ g: tap, move: 'jab' }, { g: tap, move: 'arc_cross' }, { g: tap, move: 'coil_hook' }, { g: tap, move: 'thunderclap' }] },
  { id: 'r2', fighter: 'roy', name: 'Live Wire', note: 'The Live Cross starts a string of its own.', gap: 1.1,
    steps: [{ g: { k: 'swipe', band: 'high' }, move: 'straight_high_l' }, { g: tap, move: 'coil_hook' }, { g: tap, move: 'thunderclap' }] },
  { id: 'r3', fighter: 'roy', name: 'Lightning Rod', note: 'Launch them, then catch them on the way down.', gap: 1.0,
    steps: [{ g: { k: 'up', heavy: true }, move: 'rising_h' }, { g: { k: 'up' }, move: 'rising_l' }] },
  { id: 'r4', fighter: 'roy', name: 'Overload', note: 'They miss: a heavy in their recovery is a PUNISH, and they crumple. Then the Circuit.', gap: 2.3, dummy: whiff,
    steps: [{ g: { k: 'swipe', band: 'mid', heavy: true }, move: 'straight_mid_h', punish: true }, { g: tap, move: 'jab' }, { g: tap, move: 'arc_cross' }, { g: tap, move: 'coil_hook' }] },
  { id: 'r5', fighter: 'roy', name: 'Short to the Back', note: 'They miss: Flashstep behind them while they recover, and hit the back.', gap: 2.3, dummy: whiff,
    steps: [{ g: { k: 'flash' } }, { g: { k: 'swipe', band: 'high' }, move: 'straight_high_l', back: true }, { g: tap, move: 'coil_hook' }] },
  { id: 'r6', fighter: 'roy', name: 'Draw the Bow', note: 'STORMBOW cuts any strike short: confirm, then loose it.', gap: 1.0,
    steps: [{ g: tap, move: 'jab' }, { g: tap, move: 'arc_cross' }, { g: { k: 'super' }, move: 'strikelight' }] },
];

export const trialsFor = (fighter: string): TrialDef[] => TRIALS.filter((t) => t.fighter === fighter);

/** how the step is drawn, in a few words, for the device in hand */
export function gestureText(g: Gesture, device: 'touch' | 'keys' | 'pad'): string {
  const heavy = (s: string, h?: boolean) => (h ? (device === 'touch' ? `${s}, long` : `${s} (hold)`) : s);
  const keys = device !== 'touch';
  switch (g.k) {
    case 'tap': return keys ? (device === 'pad' ? 'A' : 'Space') : 'Tap';
    case 'swipe': return heavy(keys ? `${g.band === 'high' ? 'Shift+' : g.band === 'low' ? 'S+' : ''}J` : `Swipe ${g.band}`, g.heavy);
    case 'up': return heavy(keys ? 'I' : 'Swipe up', g.heavy);
    case 'down': return heavy(keys ? 'K' : 'Swipe down', g.heavy);
    case 'super': return keys ? (device === 'pad' ? 'RB' : 'F') : 'Draw a bolt';
    case 'flash': return keys ? (device === 'pad' ? 'B, B' : 'D D D') : 'Flick forward twice';
  }
}

/** the inputs, one per frame, that make a gesture (facing: which way is toward them on screen) */
export function gestureInputs(g: Gesture, facing: number): FrameInput[] {
  const band = (b: 'high' | 'mid' | 'low') => (b === 'high' ? BAND.HIGH : b === 'low' ? BAND.LOW : BAND.MID);
  const strike = (kind: number, b: number, heavy?: boolean): FrameInput[] =>
    [{ ...NO_INPUT, strike: encodeStrike({ kind, band: b, dir: facing, speed: 0 }), refine: heavy ? REFINE.HEAVY : 0 }];
  switch (g.k) {
    case 'tap': return strike(SK.TAP, BAND.MID);
    case 'swipe': return strike(SK.HORIZ, band(g.band), g.heavy);
    case 'up': return strike(SK.UP, BAND.MID, g.heavy);
    case 'down': return strike(SK.DOWN, BAND.MID, g.heavy);
    case 'super': return [{ ...NO_INPUT, strike: encodeStrike({ kind: SK.SUPER, band: BAND.MID, dir: 1, speed: POWER.STRIKELIGHT }) }];
    case 'flash': {
      const dash = { ...NO_INPUT, act: facing > 0 ? ACT.DASH_R : ACT.DASH_L };
      return [dash, NO_INPUT, NO_INPUT, dash];
    }
  }
}

/** the dummy's input `k` frames after the reset */
export function dummyInput(t: TrialDef, k: number): FrameInput {
  if (!t.dummy) return NO_INPUT;
  for (const d of t.dummy) {
    const ins = gestureInputs(d.g, -1);
    if (k >= d.at && k < d.at + ins.length) return ins[k - d.at];
  }
  return NO_INPUT;
}

/** put a match (training: no clock, refills between combos) at a trial's start: both standing, full Light, `gap` apart */
export function resetForTrial(m: Match, t: TrialDef): void {
  const mid = 0;
  m.f.forEach((f, i) => {
    const def = ROSTER[f.char];
    Object.assign(f, {
      px: mid + (i === 0 ? -t.gap / 2 : t.gap / 2) * m.ax, pz: (i === 0 ? -t.gap / 2 : t.gap / 2) * m.az, py: 0,
      vu: 0, vw: 0, vy: 0, facing: i === 0 ? 1 : -1, hp: def.hp, guard: TUNE.guardMax, meter: TUNE.meterMax,
      st: ST.IDLE, stF: 0, stun: 0, move: -1, moveF: 0, moveHit: 0, crouch: 0, guarding: 0, juggle: 0, comboHits: 0, comboDmg: 0,
      buf: 0, bufF: 0, supF: 0, bufRefine: 0, invul: 0, walk: 0, sparkF: 0, stormF: 0, held: 0, guardF: 99, guardV: 0,
    });
  });
  m.hitstop = 0; m.slowmo = 0;
}

/** does this hit event land step `s` of the trial, as hit number `n` of the combo? */
function lands(m: Match, e: SimEvent, s: TrialStep, n: number): boolean {
  if (e.t !== 'hit' || e.a !== 0 || !s.move) return false;
  const want = moveIndex(ROSTER[m.f[0].char], s.move);
  return e.move === want && e.combo === n && (!s.back || e.back) && (!s.punish || e.punish);
}

/** Follows a player's attempt: which steps are done, whether it's complete. Feed it every frame's events. */
export class TrialTracker {
  done = 0;
  complete = false;
  private hits = 0;
  private quiet = 0;
  constructor(readonly t: TrialDef) {}

  frame(m: Match): void {
    if (this.complete) return;
    for (const e of m.events) {
      if (e.t === 'flash' && e.p === 0 && e.dir > 0 && this.t.steps[this.done]?.g.k === 'flash') { this.done++; this.quiet = 0; continue; }
      if (e.t !== 'hit' || e.a !== 0) continue;
      const s = this.t.steps[this.done];
      if (s && lands(m, e, s, this.hits + 1)) { this.done++; this.hits++; }
      else {
        // a hit that isn't the next step: start over, counting it if it is the first one
        this.done = 0; this.hits = 0;
        const s0 = this.t.steps[0];
        if (s0.move && lands(m, e, s0, 1)) { this.done = 1; this.hits = 1; }
      }
      this.quiet = 0;
    }
    if (this.done >= this.t.steps.length) { this.complete = true; return; }
    // the combo dropped (both free for a moment), or a Flashstep led nowhere: start over
    const free = (st: number) => st === ST.IDLE || st === ST.WALK || st === ST.CROUCH;
    if (this.done > 0 && free(m.f[0].st) && free(m.f[1].st)) { if (++this.quiet > 20) this.reset(); }
    else this.quiet = 0;
  }

  reset(): void { this.done = 0; this.hits = 0; this.quiet = 0; this.complete = false; }
}

/**
 * Finds inputs that do the trial from this match state: for each step, the earliest frame (standing still, walking in
 * or dashing in) at which its gesture lands it as the next hit of the combo, backtracking if a later step can't follow. Returns
 * the inputs for player 1, one per frame from `start` (the reset), or null. The match is not changed.
 */
export function solveTrial(start: Match, t: TrialDef, budget = 400_000): FrameInput[] | null {
  let spent = 0;
  const base = start.frame;
  const hitIdx = (i: number) => t.steps.slice(0, i + 1).filter((s) => s.move).length;
  const run = (m: Match, inp: FrameInput) => { step(m, inp, dummyInput(t, m.frame - base)); spent++; };

  const go = (m: Match, i: number): FrameInput[] | null => {
    if (i >= t.steps.length) return [];
    const s = t.steps[i];
    const facing = m.f[0].facing;
    if (s.g.k === 'flash') {
      const c = cloneMatch(m);
      const ins = gestureInputs(s.g, facing);
      let flashed = false;
      for (const x of ins) { run(c, x); if (c.events.some((e) => e.t === 'flash' && e.p === 0)) flashed = true; }
      if (!flashed) return null;
      const rest = go(c, i + 1);
      return rest ? [...ins, ...rest] : null;
    }
    for (let wait = 0; wait <= 64; wait++) {
      // how to spend the wait: stand, walk in, or dash in and strike out of the dash
      for (const how of ['stand', 'walk', 'dash'] as const) {
        if (spent > budget) return null;
        if (how !== 'stand' && wait === 0) continue;
        const c = cloneMatch(m);
        const pre: FrameInput[] = [];
        let broke = false, dashed = false;
        for (let k = 0; k < wait; k++) {
          const f0 = c.f[0], fc = f0.facing;
          // a dash goes late in the wait, so the strike comes out of it (and as soon after that as they're free: a dash
          // isn't buffered like a strike)
          const dash = how === 'dash' && !dashed && k >= wait - TUNE.dashStrikeFrom && (f0.st === ST.IDLE || f0.st === ST.WALK || f0.st === ST.CROUCH);
          if (dash) dashed = true;
          const x = how === 'walk' ? { ...NO_INPUT, walk: 100 * fc } : dash ? { ...NO_INPUT, act: fc > 0 ? ACT.DASH_R : ACT.DASH_L } : NO_INPUT;
          run(c, x); pre.push(x);
          // waiting through the end of the combo: any later try is too late as well
          if (i > 0 && hitIdx(i - 1) > 0 && c.f[1].comboHits === 0) { broke = true; break; }
        }
        if (broke) break;
        const ins = gestureInputs(s.g, c.f[0].facing);
        const tail: FrameInput[] = [];
        let ok = false, bad = false;
        for (let k = 0; k < 90 && !ok && !bad; k++) {
          const x = k < ins.length ? ins[k] : NO_INPUT;
          run(c, x); tail.push(x);
          for (const e of c.events) {
            if (e.t !== 'hit' || e.a !== 0) continue;
            if (lands(c, e, s, hitIdx(i))) ok = true; else bad = true;
          }
          if (!ok && k > ins.length && c.f[0].st !== ST.ATTACK && c.f[0].st !== ST.FLASH) bad = true; // it ended without landing
        }
        if (!ok) continue;
        const rest = go(c, i + 1);
        if (rest) return [...pre, ...tail, ...rest];
      }
    }
    return null;
  };
  return go(cloneMatch(start), 0);
}
