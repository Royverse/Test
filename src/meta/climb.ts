// The Climb: five bouts, each a step up, ending against ECHO, your own fighter at full strength in a colour that isn't
// yours. One loss ends the run. A run is scored, so a cleared Climb still has a better run in it; the best is kept per
// fighter. No lives to buy, no timer: a lost run is just the start of the next one.
import { ROSTER } from '../fighters';

export interface Bout {
  /** who: the next fighter on the roster, or your own (a mirror) */
  opp: 'other' | 'mirror';
  level: number;
  stage: 'roof' | 'lake';
  /** the last bout: ECHO */
  echo?: boolean;
}

export const CLIMB: Bout[] = [
  { opp: 'other', level: 1, stage: 'lake' },
  { opp: 'other', level: 2, stage: 'roof' },
  { opp: 'mirror', level: 3, stage: 'lake' },
  { opp: 'other', level: 4, stage: 'roof' },
  { opp: 'mirror', level: 5, stage: 'roof', echo: true },
];

/** ECHO's light: a cold, pale violet that is neither fighter's colour nor any tell's */
export const ECHO_HUE: [number, number, number] = [0.6, 0.58, 0.78];

/** the roster indices of a bout: [you, them] */
export function boutChars(fighter: number, b: Bout): [number, number] {
  const n = ROSTER.length;
  return [fighter, b.opp === 'mirror' || n < 2 ? fighter : (fighter + 1) % n];
}

export function boutName(fighter: number, b: Bout): string {
  const [, o] = boutChars(fighter, b);
  return b.echo ? 'ECHO' : ROSTER[o].name;
}

/** what one bout scored: a win, how much health was left, perfect rounds, and the style of the combos */
export interface BoutResult { won: boolean; hpLeft: number; perfectRounds: number; style: number; seconds: number }

export function boutScore(i: number, r: BoutResult): number {
  if (!r.won) return 0;
  const b = CLIMB[i];
  return Math.round(500 * b.level + 1000 * r.hpLeft + 400 * r.perfectRounds + 2 * Math.min(400, r.style) + Math.max(0, 90 - r.seconds) * 5);
}

/** a run in progress */
export interface ClimbRun { fighter: number; bout: number; score: number; results: BoutResult[]; over: boolean; cleared: boolean }

export function newRun(fighter: number): ClimbRun {
  return { fighter, bout: 0, score: 0, results: [], over: false, cleared: false };
}

/** a bout is done: score it and move on, or end the run */
export function finishBout(run: ClimbRun, r: BoutResult): ClimbRun {
  const score = run.score + boutScore(run.bout, r);
  const results = [...run.results, r];
  if (!r.won) return { ...run, score, results, over: true };
  const bout = run.bout + 1;
  const cleared = bout >= CLIMB.length;
  return { ...run, bout, score: cleared ? score + 2500 : score, results, over: cleared, cleared };
}
