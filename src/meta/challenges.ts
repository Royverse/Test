// Daily challenges: three a day, the same three for everyone on that date, picked from the date itself (no server).
// Each has a fixed, stated reward. They expire quietly at midnight: there is no streak to lose and nothing to buy.

/** what one match did, as the progression sees it (built by the shell from the sim's events) */
export interface MatchSummary {
  fighter: string; // roster id
  mode: 'fight' | 'climb' | 'training';
  stage: 'roof' | 'lake';
  botLevel: number;
  won: boolean;
  roundsWon: number;
  perfectRounds: number;
  /** seconds the match took */
  seconds: number;
  hits: number;
  counters: number;
  punishes: number;
  crumples: number;
  perfects: number;
  backHits: number;
  supersLanded: number;
  breaks: number;
  /** any Light spent (a power, a Flashstep, a super) */
  usedLight: boolean;
  maxCombo: number;
  maxComboDmg: number;
  /** best combo grade tier, -1 none */
  bestGrade: number;
  /** sum of every combo's style score */
  style: number;
  dmgDealt: number;
  /** Climb only: bouts cleared in this run so far, counting this one */
  climbBouts?: number;
}

export interface ChallengeDef {
  id: string;
  /** the line shown, with {n} for the target */
  text: string;
  n: number;
  xp: number;
  /** how a match moves it: add to it (across the day's matches), or the best single match */
  kind: 'sum' | 'max';
  value: (s: MatchSummary) => number;
}

const win = (s: MatchSummary) => (s.won ? 1 : 0);
export const CHALLENGES: ChallengeDef[] = [
  { id: 'counters', text: 'Land {n} counter hits', n: 6, xp: 150, kind: 'sum', value: (s) => s.counters },
  { id: 'punish', text: 'PUNISH {n} strikes', n: 3, xp: 180, kind: 'sum', value: (s) => s.punishes },
  { id: 'crumple', text: 'Crumple your opponent {n} times', n: 2, xp: 200, kind: 'sum', value: (s) => s.crumples },
  { id: 'perfect', text: 'Perfect Guard {n} strikes', n: 3, xp: 220, kind: 'sum', value: (s) => s.perfects },
  { id: 'combo5', text: 'Land a {n}-hit combo', n: 5, xp: 180, kind: 'max', value: (s) => s.maxCombo },
  { id: 'surge', text: 'Earn a SURGE grade or better', n: 1, xp: 200, kind: 'max', value: (s) => (s.bestGrade >= 2 ? 1 : 0) },
  { id: 'super', text: 'Land your super {n} times', n: 2, xp: 180, kind: 'sum', value: (s) => s.supersLanded },
  { id: 'back', text: 'Land {n} hits to the back', n: 2, xp: 160, kind: 'sum', value: (s) => s.backHits },
  { id: 'vela', text: 'Win {n} matches as Vela', n: 2, xp: 160, kind: 'sum', value: (s) => (s.fighter === 'vela' ? win(s) : 0) },
  { id: 'roy', text: 'Win {n} matches as Roy', n: 2, xp: 160, kind: 'sum', value: (s) => (s.fighter === 'roy' ? win(s) : 0) },
  { id: 'roof', text: 'Win on the Rooftop', n: 1, xp: 120, kind: 'sum', value: (s) => (s.stage === 'roof' ? win(s) : 0) },
  { id: 'bot3', text: 'Beat a level 3 bot or higher', n: 1, xp: 160, kind: 'sum', value: (s) => (s.botLevel >= 3 ? win(s) : 0) },
  { id: 'flawless', text: 'Win a round without taking a hit', n: 1, xp: 220, kind: 'sum', value: (s) => s.perfectRounds },
  { id: 'nolight', text: 'Win a match without spending Light', n: 1, xp: 180, kind: 'sum', value: (s) => (s.won && !s.usedLight ? 1 : 0) },
  { id: 'breaks', text: 'Break {n} grabs', n: 2, xp: 160, kind: 'sum', value: (s) => s.breaks },
  { id: 'climb3', text: 'Clear {n} bouts of the Climb in one run', n: 3, xp: 250, kind: 'max', value: (s) => s.climbBouts ?? 0 },
  { id: 'damage', text: 'Deal {n} damage', n: 3000, xp: 150, kind: 'sum', value: (s) => s.dmgDealt },
];

export const challengeText = (c: ChallengeDef): string => c.text.replace('{n}', String(c.n));

/** the local date as YYYY-MM-DD (a day starts at the player's own midnight) */
export function today(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** FNV-1a of a string, then a small PRNG: the same date always picks the same three */
function seedOf(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** the date's three challenges: never two "win as" at once, never the same twice */
export function dailyFor(date: string): ChallengeDef[] {
  let s = seedOf('strikelight/' + date) || 1;
  const next = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  const pool = CHALLENGES.slice();
  const out: ChallengeDef[] = [];
  while (out.length < 3 && pool.length) {
    const c = pool.splice(Math.floor(next() * pool.length), 1)[0];
    const winAs = (x: ChallengeDef) => x.id === 'vela' || x.id === 'roy';
    if (winAs(c) && out.some(winAs)) continue;
    out.push(c);
  }
  return out;
}

export interface DailyState { date: string; ids: string[]; progress: number[]; done: boolean[] }

export function freshDaily(date: string): DailyState {
  const d = dailyFor(date);
  return { date, ids: d.map((c) => c.id), progress: d.map(() => 0), done: d.map(() => false) };
}

/** a match moves today's challenges; returns the ones it completed (training never counts) */
export function applyDaily(st: DailyState, s: MatchSummary): ChallengeDef[] {
  if (s.mode === 'training') return [];
  const done: ChallengeDef[] = [];
  st.ids.forEach((id, i) => {
    const c = CHALLENGES.find((x) => x.id === id);
    if (!c || st.done[i]) return;
    const v = c.value(s);
    st.progress[i] = c.kind === 'sum' ? st.progress[i] + v : Math.max(st.progress[i], v);
    if (st.progress[i] >= c.n) { st.progress[i] = c.n; st.done[i] = true; done.push(c); }
  });
  return done;
}
