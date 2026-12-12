// The player's profile: a level, a mastery level per fighter, the colourways and titles those unlock, today's three
// challenges, the trials cleared, the Climb's best runs, and records. Kept in localStorage; no account, no server.
//
// Every reward is fixed and shown before it is earned (the next unlock is always on screen), all of it is cosmetic,
// and nothing is lost by stopping: no streaks, no timers that punish, no currency, nothing to buy. docs/RESEARCH_FIGHT.md
// says why. awardMatch() is pure: a summary in, the new profile and what to show for it out.
import { ROSTER } from '../fighters';
import { GRADES } from './style';
import { CHALLENGES, applyDaily, freshDaily, type ChallengeDef, type DailyState, type MatchSummary } from './challenges';
import type { ClimbRun } from './climb';
import { TRIALS } from './trials';

export interface FighterProgress {
  xp: number; matches: number; wins: number;
  /** the colourway worn (index into COLOURWAYS[id]) */
  colour: number;
  /** trial ids cleared */
  trials: string[];
  climbBest: number; climbClears: number;
}

export interface Records {
  matches: number; wins: number; bestCombo: number; bestComboDmg: number; bestGrade: number;
  perfectGuards: number; punishes: number; crumples: number; beatLevel: number; climbClears: number;
}

export interface Profile {
  v: 1;
  xp: number;
  title: string;
  fighters: Record<string, FighterProgress>;
  records: Records;
  daily: DailyState;
  /** unlocks already shown (so each is revealed once) */
  seen: string[];
}

// ------------------------------------------------------------------ levels
/** XP from level L to L+1: a gentle slope, so early levels come quickly and later ones take a few evenings each */
export const levelNeed = (l: number): number => 250 + 125 * (l - 1);
export const masteryNeed = (l: number): number => 300 + 150 * (l - 1);
export const MASTERY_MAX = 10;

export interface LevelInfo { level: number; into: number; need: number; max: boolean }

function climbCurve(xp: number, need: (l: number) => number, max = Infinity): LevelInfo {
  let level = 1, left = xp;
  while (level < max && left >= need(level)) { left -= need(level); level++; }
  return { level, into: level >= max ? 0 : left, need: level >= max ? 0 : need(level), max: level >= max };
}
export const levelOf = (xp: number): LevelInfo => climbCurve(xp, levelNeed);
export const masteryOf = (xp: number): LevelInfo => climbCurve(xp, masteryNeed, MASTERY_MAX);

// ------------------------------------------------------------------ cosmetics
export interface Colourway { name: string; hue: [number, number, number]; at: number }

/** colourways by fighter: the first is the fighter's own; each other one is earned at a mastery level. None is a tell's
 *  colour (cyan, magenta, amber, white, green), so a costume never reads as a strike's height. */
export const COLOURWAYS: Record<string, Colourway[]> = {
  vela: [
    { name: 'Violet', hue: [0.5, 0.3, 1.0], at: 1 },
    { name: 'Crimson', hue: [1.0, 0.14, 0.1], at: 2 },
    { name: 'Sapphire', hue: [0.18, 0.34, 1.0], at: 4 },
    { name: 'Indigo Night', hue: [0.3, 0.16, 0.82], at: 7 },
  ],
  roy: [
    { name: 'Arc Blue', hue: [0.3, 0.55, 1.0], at: 1 },
    { name: 'Hot Crimson', hue: [1.0, 0.16, 0.3], at: 2 },
    { name: 'Ultraviolet', hue: [0.58, 0.28, 1.0], at: 4 },
    { name: 'Deep Red', hue: [0.85, 0.08, 0.06], at: 7 },
  ],
};

export interface Title { id: string; name: string; how: string; has: (p: Profile) => boolean }

const anyFighter = (p: Profile, f: (x: FighterProgress, id: string) => boolean) => Object.entries(p.fighters).some(([id, x]) => f(x, id));
const mastery = (p: Profile, id: string) => masteryOf(p.fighters[id]?.xp ?? 0).level;

export const TITLES: Title[] = [
  { id: 'rookie', name: 'Rookie', how: 'Where everyone starts', has: () => true },
  { id: 'contender', name: 'Contender', how: 'Reach level 5', has: (p) => levelOf(p.xp).level >= 5 },
  { id: 'veteran', name: 'Veteran', how: 'Reach level 10', has: (p) => levelOf(p.xp).level >= 10 },
  { id: 'stormcaller', name: 'Stormcaller', how: 'Reach level 20', has: (p) => levelOf(p.xp).level >= 20 },
  { id: 'untouchable', name: 'Untouchable', how: '25 Perfect Guards', has: (p) => p.records.perfectGuards >= 25 },
  { id: 'merciless', name: 'Merciless', how: '25 PUNISHes', has: (p) => p.records.punishes >= 25 },
  { id: 'living_lightning', name: 'Living Lightning', how: 'Earn a STRIKELIGHT grade', has: (p) => p.records.bestGrade >= 4 },
  { id: 'champion', name: 'Champion', how: 'Beat a level 5 bot', has: (p) => p.records.beatLevel >= 5 },
  { id: 'stormborn', name: 'Stormborn', how: 'Clear the Climb', has: (p) => p.records.climbClears >= 1 },
  { id: 'student', name: 'Student of the String', how: 'Clear every trial for a fighter', has: (p) => anyFighter(p, (x, id) => TRIALS.filter((t) => t.fighter === id).every((t) => x.trials.includes(t.id))) },
  { id: 'lantern', name: 'Lantern Bearer', how: 'Vela mastery 5', has: (p) => mastery(p, 'vela') >= 5 },
  { id: 'living_lantern', name: 'The Living Lantern', how: 'Vela mastery 10', has: (p) => mastery(p, 'vela') >= 10 },
  { id: 'circuit', name: 'Circuit Breaker', how: 'Roy mastery 5', has: (p) => mastery(p, 'roy') >= 5 },
  { id: 'technomancer', name: 'The Technomancer', how: 'Roy mastery 10', has: (p) => mastery(p, 'roy') >= 10 },
];

export const titleName = (id: string): string => TITLES.find((t) => t.id === id)?.name ?? 'Rookie';
export const unlockedTitles = (p: Profile): Title[] => TITLES.filter((t) => t.has(p));
export const unlockedColours = (p: Profile, id: string): Colourway[] => (COLOURWAYS[id] ?? []).filter((c) => mastery(p, id) >= c.at);

/** the next thing each track will unlock, so it can be shown before it is earned */
export function nextUnlocks(p: Profile, fighterId: string): { colour?: Colourway; title?: Title } {
  const m = mastery(p, fighterId);
  return {
    colour: (COLOURWAYS[fighterId] ?? []).find((c) => c.at > m),
    title: TITLES.find((t) => !t.has(p)),
  };
}

// ------------------------------------------------------------------ the profile itself
export function newProfile(date: string): Profile {
  const fighters: Record<string, FighterProgress> = {};
  for (const d of ROSTER) fighters[d.id] = { xp: 0, matches: 0, wins: 0, colour: 0, trials: [], climbBest: 0, climbClears: 0 };
  return {
    v: 1, xp: 0, title: 'rookie', fighters,
    records: { matches: 0, wins: 0, bestCombo: 0, bestComboDmg: 0, bestGrade: -1, perfectGuards: 0, punishes: 0, crumples: 0, beatLevel: 0, climbClears: 0 },
    daily: freshDaily(date), seen: [],
  };
}

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** a stored profile, checked field by field: anything missing or broken takes its default (never throws) */
export function parseProfile(raw: string | null, date: string): Profile {
  const p = newProfile(date);
  if (!raw) return p;
  let o: Record<string, unknown>;
  try { o = JSON.parse(raw); } catch { return p; }
  if (!o || typeof o !== 'object') return p;
  p.xp = Math.max(0, num(o.xp, 0));
  if (typeof o.title === 'string' && TITLES.some((t) => t.id === o.title)) p.title = o.title;
  const fs = (o.fighters ?? {}) as Record<string, Partial<FighterProgress>>;
  for (const id of Object.keys(p.fighters)) {
    const f = fs[id];
    if (!f || typeof f !== 'object') continue;
    const into = p.fighters[id];
    into.xp = Math.max(0, num(f.xp, 0)); into.matches = num(f.matches, 0); into.wins = num(f.wins, 0);
    into.colour = Math.max(0, Math.min((COLOURWAYS[id]?.length ?? 1) - 1, Math.floor(num(f.colour, 0))));
    into.trials = Array.isArray(f.trials) ? f.trials.filter((t): t is string => typeof t === 'string' && TRIALS.some((x) => x.id === t)) : [];
    into.climbBest = num(f.climbBest, 0); into.climbClears = num(f.climbClears, 0);
  }
  const r = (o.records ?? {}) as Partial<Records>;
  for (const k of Object.keys(p.records) as (keyof Records)[]) p.records[k] = num(r[k], p.records[k]);
  const d = o.daily as DailyState | undefined;
  if (d && d.date === date && Array.isArray(d.ids) && d.ids.length === 3 && d.ids.every((id) => CHALLENGES.some((c) => c.id === id))) {
    p.daily = { date, ids: d.ids.slice(), progress: d.ids.map((_, i) => num(d.progress?.[i], 0)), done: d.ids.map((_, i) => !!d.done?.[i]) };
  }
  p.seen = Array.isArray(o.seen) ? (o.seen as unknown[]).filter((s): s is string => typeof s === 'string') : [];
  // a colourway that isn't earned (a hand-edited save) goes back to the fighter's own
  for (const id of Object.keys(p.fighters)) if (!unlockedColours(p, id)[p.fighters[id].colour]) p.fighters[id].colour = 0;
  return p;
}

/** a new day: today's challenges (yesterday's simply end) */
export function refreshDaily(p: Profile, date: string): Profile {
  return p.daily.date === date ? p : { ...p, daily: freshDaily(date) };
}

// ------------------------------------------------------------------ rewards
export interface XpLine { label: string; xp: number }
export interface Unlock { kind: 'title' | 'colour'; id: string; name: string; fighter?: string; hue?: [number, number, number] }
export interface Award {
  lines: XpLine[];
  total: number;
  level: { before: LevelInfo; after: LevelInfo };
  mastery: { fighter: string; before: LevelInfo; after: LevelInfo };
  challenges: ChallengeDef[];
  unlocks: Unlock[];
  records: string[];
}

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

function unlocksBetween(before: Profile, after: Profile): Unlock[] {
  const out: Unlock[] = [];
  for (const t of TITLES) if (!t.has(before) && t.has(after)) out.push({ kind: 'title', id: 'title:' + t.id, name: t.name });
  for (const id of Object.keys(after.fighters)) {
    const had = unlockedColours(before, id).length;
    unlockedColours(after, id).slice(had).forEach((c) => out.push({ kind: 'colour', id: `colour:${id}:${c.name}`, name: c.name, fighter: id, hue: c.hue }));
  }
  return out;
}

function finishAward(before: Profile, p: Profile, lines: XpLine[], fighter: string, challenges: ChallengeDef[], records: string[]): { profile: Profile; award: Award } {
  const total = lines.reduce((a, l) => a + l.xp, 0);
  p.xp += total;
  if (p.fighters[fighter]) p.fighters[fighter].xp += total;
  const unlocks = unlocksBetween(before, p);
  p.seen = [...p.seen, ...unlocks.map((u) => u.id)];
  return {
    profile: p,
    award: {
      lines, total,
      level: { before: levelOf(before.xp), after: levelOf(p.xp) },
      mastery: { fighter, before: masteryOf(before.fighters[fighter]?.xp ?? 0), after: masteryOf(p.fighters[fighter]?.xp ?? 0) },
      challenges, unlocks, records,
    },
  };
}

/**
 * A match is over: what it earns. `climb` is the run as it stands after this bout (finishBout), for a Climb match.
 * Training earns nothing here (trials earn their first clear through awardTrial).
 */
export function awardMatch(before: Profile, s: MatchSummary, date: string, climb?: ClimbRun): { profile: Profile; award: Award } {
  const p = clone(refreshDaily(before, date));
  const lines: XpLine[] = [];
  const records: string[] = [];
  if (s.mode === 'training') return finishAward(before, p, lines, s.fighter, [], records);
  const f = p.fighters[s.fighter];
  const r = p.records;

  lines.push({ label: 'Match', xp: 40 });
  if (s.won) lines.push({ label: `Victory · bot ${s.botLevel}`, xp: 80 + 20 * s.botLevel });
  if (s.roundsWon) lines.push({ label: `Rounds won ×${s.roundsWon}`, xp: 15 * s.roundsWon });
  if (s.perfectRounds) lines.push({ label: `Perfect rounds ×${s.perfectRounds}`, xp: 30 * s.perfectRounds });
  const style = Math.min(150, Math.floor(s.style / 5));
  if (style) lines.push({ label: 'Style', xp: style });
  if (s.perfects) lines.push({ label: `Perfect Guards ×${s.perfects}`, xp: Math.min(50, 5 * s.perfects) });
  if (climb) {
    const b = climb.results.length; // bouts fought, this one included
    if (s.won) lines.push({ label: `Climb · bout ${b} cleared`, xp: 50 * b });
    if (climb.cleared) lines.push({ label: 'The Climb · cleared', xp: 500 });
  }
  const done = applyDaily(p.daily, { ...s, climbBouts: climb ? climb.results.filter((x) => x.won).length : 0 });
  for (const c of done) lines.push({ label: 'Challenge · ' + c.text.replace('{n}', String(c.n)), xp: c.xp });

  // the fighter and the records
  if (f) { f.matches++; if (s.won) f.wins++; }
  r.matches++; if (s.won) r.wins++;
  if (s.won && s.mode === 'fight') r.beatLevel = Math.max(r.beatLevel, s.botLevel);
  r.perfectGuards += s.perfects; r.punishes += s.punishes; r.crumples += s.crumples;
  if (s.maxCombo > r.bestCombo && s.maxCombo >= 3) { if (r.bestCombo) records.push(`Longest combo: ${s.maxCombo} hits`); r.bestCombo = s.maxCombo; }
  if (s.maxComboDmg > r.bestComboDmg && s.maxComboDmg >= 150) { if (r.bestComboDmg) records.push(`Heaviest combo: ${Math.round(s.maxComboDmg)} damage`); r.bestComboDmg = s.maxComboDmg; }
  if (s.bestGrade > r.bestGrade) { if (r.bestGrade >= 0) records.push(`Best grade: ${GRADES[s.bestGrade]}`); r.bestGrade = s.bestGrade; }
  if (climb?.over && f) {
    if (climb.score > f.climbBest) { if (f.climbBest) records.push(`Best Climb: ${climb.score.toLocaleString('en-US')}`); f.climbBest = climb.score; }
    if (climb.cleared) { f.climbClears++; r.climbClears++; }
  }
  return finishAward(before, p, lines, s.fighter, done, records);
}

/** a trial cleared: 100 XP the first time (and the title, once a fighter's six are all done) */
export function awardTrial(before: Profile, trialId: string, date: string): { profile: Profile; award: Award } | null {
  const t = TRIALS.find((x) => x.id === trialId);
  if (!t) return null;
  const p = clone(refreshDaily(before, date));
  const f = p.fighters[t.fighter];
  if (!f || f.trials.includes(t.id)) return null;
  f.trials.push(t.id);
  return finishAward(before, p, [{ label: `Trial · ${t.name}`, xp: 100 }], t.fighter, [], []);
}


// ------------------------------------------------------------------ storage
const KEY = 'strikelight.profile.v1';
export interface Store { getItem(k: string): string | null; setItem(k: string, v: string): void }
export function loadProfile(store: Store | null, date: string): Profile {
  let raw: string | null = null;
  try { raw = store?.getItem(KEY) ?? null; } catch { /* private mode */ }
  return refreshDaily(parseProfile(raw, date), date);
}
export function saveProfile(store: Store | null, p: Profile): void {
  try { store?.setItem(KEY, JSON.stringify(p)); } catch { /* private mode, or full */ }
}
