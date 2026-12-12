// The progression layer: combo grades, daily challenges, levels and unlocks, the profile's storage, the Climb, and the
// combo trials (every one of which must be doable: the solver proves it against the real sim).
import { describe, expect, it } from 'vitest';
import { ROSTER } from '../src/fighters';
import { createMatch, defaultConfig, step } from '../src/sim/match';
import { NO_INPUT, PH, type Match } from '../src/sim/types';
import { Bot } from '../src/ai/bot';
import { GRADES, gradeTier, styleScore, type Combo } from '../src/meta/style';
import { CHALLENGES, applyDaily, dailyFor, freshDaily, type MatchSummary } from '../src/meta/challenges';
import { COLOURWAYS, MASTERY_MAX, awardMatch, awardTrial, levelOf, masteryNeed, masteryOf, newProfile, parseProfile, unlockedColours } from '../src/meta/profile';
import { CLIMB, ECHO_HUE, boutChars, finishBout, newRun } from '../src/meta/climb';
import { TRIALS, TrialTracker, dummyInput, gestureInputs, resetForTrial, solveTrial } from '../src/meta/trials';
import { SummaryBuilder } from '../src/meta/summary';

const DATE = '2026-12-10';
const combo = (o: Partial<Combo>): Combo => ({ hits: 1, dmg: 40, moves: [0], opener: null, super: false, launch: false, ko: false, ...o });
const summary = (o: Partial<MatchSummary> = {}): MatchSummary => ({
  fighter: 'vela', mode: 'fight', stage: 'lake', botLevel: 2, won: true, roundsWon: 2, perfectRounds: 0, seconds: 70, hits: 30,
  counters: 3, punishes: 1, crumples: 0, perfects: 1, backHits: 0, supersLanded: 0, breaks: 0, usedLight: true, maxCombo: 4,
  maxComboDmg: 210, bestGrade: 1, style: 300, dmgDealt: 2000, ...o,
});

describe('combo grades', () => {
  it('a jab or two is not a combo worth naming; the Lantern String is', () => {
    expect(gradeTier(combo({ hits: 1, dmg: 40 }))).toBe(-1);
    expect(gradeTier(combo({ hits: 2, dmg: 95, moves: [0, 2] }))).toBe(-1);
    const string = combo({ hits: 4, dmg: 230, moves: [0, 2, 3, 4], ko: false });
    expect(gradeTier(string)).toBeGreaterThanOrEqual(1);
  });

  it('the read that opened it, a launch, a super and a KO all lift the grade', () => {
    const base = combo({ hits: 3, dmg: 180, moves: [0, 1, 2] });
    const s = styleScore(base);
    for (const o of [{ opener: 'counter' as const }, { opener: 'punish' as const }, { opener: 'crumple' as const }, { launch: true }, { super: true }, { ko: true }]) {
      expect(styleScore({ ...base, ...o })).toBeGreaterThan(s);
    }
    // a crumple is the biggest read of all
    expect(styleScore({ ...base, opener: 'crumple' })).toBeGreaterThan(styleScore({ ...base, opener: 'punish' }));
  });

  it('the top grade needs a real combo: a crumple, a long route and the super to finish it', () => {
    expect(gradeTier(combo({ hits: 4, dmg: 230, moves: [0, 2, 3, 4] }))).toBeLessThan(GRADES.length - 1);
    expect(gradeTier(combo({ hits: 6, dmg: 520, moves: [9, 0, 2, 3, 26], opener: 'crumple', super: true, ko: true }))).toBe(GRADES.length - 1);
  });
});

describe('daily challenges', () => {
  it('the same date always gives the same three, all different, never two "win as"', () => {
    for (let d = 1; d <= 28; d++) {
      const date = `2027-02-${String(d).padStart(2, '0')}`;
      const a = dailyFor(date).map((c) => c.id), b = dailyFor(date).map((c) => c.id);
      expect(a).toEqual(b);
      expect(new Set(a).size).toBe(3);
      expect(a.filter((id) => id === 'vela' || id === 'roy').length).toBeLessThanOrEqual(1);
    }
  });

  it('the days differ, and over a month every challenge comes up', () => {
    const seen = new Set<string>();
    const sets = new Set<string>();
    for (let d = 0; d < 60; d++) {
      const date = new Date(Date.UTC(2027, 0, 1 + d)).toISOString().slice(0, 10);
      const ids = dailyFor(date).map((c) => c.id);
      ids.forEach((id) => seen.add(id));
      sets.add(ids.join());
    }
    expect(sets.size).toBeGreaterThan(40);
    expect(seen.size).toBe(CHALLENGES.length);
  });

  it('sums add up across matches, bests keep the best, training never counts', () => {
    const st = freshDaily(DATE);
    st.ids = ['counters', 'combo5', 'perfect'];
    st.progress = [0, 0, 0]; st.done = [false, false, false];
    expect(applyDaily(st, summary({ counters: 4, maxCombo: 3, perfects: 1 }))).toEqual([]);
    expect(st.progress).toEqual([4, 3, 1]);
    const done = applyDaily(st, summary({ counters: 4, maxCombo: 5, perfects: 0 })).map((c) => c.id);
    expect(done).toEqual(['counters', 'combo5']);
    expect(st.progress).toEqual([6, 5, 1]);
    applyDaily(st, summary({ mode: 'training', perfects: 10 }));
    expect(st.progress[2]).toBe(1);
  });
});

describe('levels, mastery and unlocks', () => {
  it('levels climb a gentle slope; mastery stops at 10', () => {
    expect(levelOf(0)).toMatchObject({ level: 1, into: 0, need: 250 });
    expect(levelOf(249).level).toBe(1);
    expect(levelOf(250).level).toBe(2);
    expect(levelOf(250 + 375).level).toBe(3);
    let total = 0;
    for (let l = 1; l < MASTERY_MAX; l++) total += masteryNeed(l);
    expect(masteryOf(total - 1).level).toBe(MASTERY_MAX - 1);
    expect(masteryOf(total)).toMatchObject({ level: MASTERY_MAX, max: true });
    expect(masteryOf(total * 5).level).toBe(MASTERY_MAX);
  });

  it('a win pays out line by line, and the profile passed in is never changed', () => {
    const p = newProfile(DATE);
    const before = JSON.stringify(p);
    const { profile, award } = awardMatch(p, summary({ botLevel: 3 }), DATE);
    expect(JSON.stringify(p)).toBe(before);
    expect(award.lines.map((l) => l.label)).toEqual(expect.arrayContaining(['Match', 'Victory · bot 3', 'Rounds won ×2', 'Style', 'Perfect Guards ×1']));
    expect(award.total).toBe(award.lines.reduce((a, l) => a + l.xp, 0));
    expect(profile.xp).toBe(award.total);
    expect(profile.fighters.vela.xp).toBe(award.total);
    expect(profile.fighters.vela.wins).toBe(1);
    expect(profile.records.beatLevel).toBe(3);
  });

  it('every reward is fixed: the same match always earns the same', () => {
    const a = awardMatch(newProfile(DATE), summary(), DATE).award.total;
    const b = awardMatch(newProfile(DATE), summary(), DATE).award.total;
    expect(a).toBe(b);
  });

  it('training earns nothing from a match', () => {
    const { award } = awardMatch(newProfile(DATE), summary({ mode: 'training' }), DATE);
    expect(award.total).toBe(0);
  });

  it('mastery unlocks each colourway at its level, once', () => {
    let p = newProfile(DATE);
    expect(unlockedColours(p, 'vela').map((c) => c.name)).toEqual(['Violet']);
    const seen: string[] = [];
    for (let i = 0; i < 40; i++) {
      const r = awardMatch(p, summary({ botLevel: 5 }), DATE);
      p = r.profile;
      seen.push(...r.award.unlocks.filter((u) => u.kind === 'colour').map((u) => u.name));
    }
    expect(seen).toEqual(COLOURWAYS.vela.slice(1).map((c) => c.name));
    expect(unlockedColours(p, 'roy').length).toBe(1); // Roy's mastery is his own
  });

  it('titles unlock from what was done, and each shows once', () => {
    const r = awardMatch(newProfile(DATE), summary({ botLevel: 5, bestGrade: 4 }), DATE);
    const titles = r.award.unlocks.filter((u) => u.kind === 'title').map((u) => u.name);
    expect(titles).toEqual(expect.arrayContaining(['Champion', 'Living Lightning']));
    const again = awardMatch(r.profile, summary({ botLevel: 5, bestGrade: 4 }), DATE);
    expect(again.award.unlocks.filter((u) => u.kind === 'title').map((u) => u.name)).not.toContain('Champion');
  });

  it('a trial pays 100 XP the first time only', () => {
    const a = awardTrial(newProfile(DATE), 'v1', DATE)!;
    expect(a.award.total).toBe(100);
    expect(a.profile.fighters.vela.trials).toEqual(['v1']);
    expect(awardTrial(a.profile, 'v1', DATE)).toBeNull();
  });

  it('a stored profile survives garbage, and a colourway that was never earned goes back to the fighter\'s own', () => {
    expect(parseProfile('not json', DATE).xp).toBe(0);
    expect(parseProfile('null', DATE).xp).toBe(0);
    const p = awardMatch(newProfile(DATE), summary(), DATE).profile;
    const back = parseProfile(JSON.stringify(p), DATE);
    expect(back).toEqual(p);
    const hacked = JSON.parse(JSON.stringify(p));
    hacked.fighters.vela.colour = 3;
    hacked.fighters.vela.trials = ['v1', 'nope'];
    hacked.xp = -50;
    const fixed = parseProfile(JSON.stringify(hacked), DATE);
    expect(fixed.fighters.vela.colour).toBe(0);
    expect(fixed.fighters.vela.trials).toEqual(['v1']);
    expect(fixed.xp).toBe(0);
    // yesterday's challenges end quietly: today's three, from nothing
    const old = parseProfile(JSON.stringify(p), '2026-12-11');
    expect(old.daily.date).toBe('2026-12-11');
    expect(old.daily.progress).toEqual([0, 0, 0]);
  });
});

describe('the Climb', () => {
  it('five bouts, rising, ending against ECHO in a colour that is neither fighter\'s', () => {
    expect(CLIMB.length).toBe(5);
    for (let i = 1; i < CLIMB.length; i++) expect(CLIMB[i].level).toBeGreaterThanOrEqual(CLIMB[i - 1].level);
    expect(CLIMB[4].echo).toBe(true);
    expect(boutChars(1, CLIMB[4])).toEqual([1, 1]);
    expect(boutChars(1, CLIMB[0])).toEqual([1, 0]);
    for (const d of ROSTER) expect(ECHO_HUE).not.toEqual(d.hue);
  });

  it('a loss ends the run; five wins clear it, with a bonus', () => {
    const win = { won: true, hpLeft: 0.5, perfectRounds: 0, style: 100, seconds: 60 };
    let r = newRun(0);
    r = finishBout(r, win);
    expect(r).toMatchObject({ bout: 1, over: false });
    const lost = finishBout(r, { ...win, won: false });
    expect(lost).toMatchObject({ bout: 1, over: true, cleared: false });
    expect(lost.score).toBe(r.score);
    for (let i = 1; i < 5; i++) r = finishBout(r, win);
    expect(r).toMatchObject({ over: true, cleared: true });
    const award = awardMatch(newProfile(DATE), summary({ mode: 'climb', botLevel: 5 }), DATE, r);
    expect(award.award.lines.map((l) => l.label)).toContain('The Climb · cleared');
    expect(award.profile.records.climbClears).toBe(1);
    expect(award.profile.fighters.vela.climbBest).toBe(r.score);
    expect(award.award.unlocks.map((u) => u.name)).toContain('Stormborn');
  });
});

/** a training match at a trial's start, as the game sets one up */
function trialMatch(t: (typeof TRIALS)[number]): Match {
  const fi = ROSTER.findIndex((d) => d.id === t.fighter);
  const m = createMatch({ ...defaultConfig(1, [fi, (fi + 1) % ROSTER.length]), introFrames: 1, roundFrames: 99999, training: true });
  step(m, NO_INPUT, NO_INPUT);
  resetForTrial(m, t);
  return m;
}

describe('combo trials', () => {
  it('six per fighter', () => {
    for (const d of ROSTER) expect(TRIALS.filter((t) => t.fighter === d.id).length).toBe(6);
  });

  for (const t of TRIALS) {
    it(`${t.id} ${t.name}: solvable, and the solved inputs complete it`, () => {
      const m = trialMatch(t);
      const sol = solveTrial(m, t);
      expect(sol, 'no inputs do this trial').not.toBeNull();
      const tr = new TrialTracker(t);
      const base = m.frame;
      for (const x of sol!) { step(m, x, dummyInput(t, m.frame - base)); tr.frame(m); }
      for (let i = 0; i < 30 && !tr.complete; i++) { step(m, NO_INPUT, dummyInput(t, m.frame - base)); tr.frame(m); }
      expect(tr.complete).toBe(true);
    });
  }

  it('the wrong move, or a dropped combo, starts the trial over', () => {
    const t = TRIALS.find((x) => x.id === 'v1')!;
    const m = trialMatch(t);
    const tr = new TrialTracker(t);
    // jab, then wait it out: the combo drops and the count goes back to nothing
    step(m, gestureInputs({ k: 'tap' }, 1)[0], NO_INPUT); tr.frame(m);
    for (let i = 0; i < 90; i++) { step(m, NO_INPUT, NO_INPUT); tr.frame(m); }
    expect(tr.done).toBe(0);
    // jab, then a Heartline (it cancels the jab and combos): a hit, but not the next step
    step(m, gestureInputs({ k: 'tap' }, 1)[0], NO_INPUT); tr.frame(m);
    let saw1 = false, afterWrong = -1;
    const heartline = ROSTER[0].moves.findIndex((x) => x.id === 'straight_mid_l');
    for (let i = 0; i < 60; i++) {
      step(m, i === 8 ? gestureInputs({ k: 'swipe', band: 'mid' }, 1)[0] : NO_INPUT, NO_INPUT); tr.frame(m);
      if (tr.done === 1) saw1 = true;
      if (m.events.some((e) => e.t === 'hit' && e.a === 0 && e.move === heartline && e.combo === 2)) afterWrong = tr.done;
    }
    expect(saw1).toBe(true);
    expect(afterWrong).toBe(0);
    expect(tr.complete).toBe(false);
  });
});

describe('the match summary', () => {
  it('a bot match, summarised from its events, adds up', () => {
    const m = createMatch(defaultConfig(5, [0, 1]));
    // seeds where the level-4 side strings a combo (since D67 a bot's poke from the edge of its reach lands alone,
    // so some matches have none, and this test is about the summary's bookkeeping, not the bot)
    const bots = [new Bot(0, 4, 41), new Bot(1, 2, 42)];
    const graded: number[] = [];
    const sb = new SummaryBuilder(m, { mode: 'fight', stage: 'roof', botLevel: 2 }, (_c, tier) => graded.push(tier));
    for (let i = 0; i < 60 * 60 * 6 && m.phase !== PH.MATCH_END; i++) {
      step(m, bots[0].think(m), bots[1].think(m));
      sb.frame(m);
    }
    const s = sb.finish();
    expect(m.phase).toBe(PH.MATCH_END);
    expect(s.won).toBe(m.winner === 0);
    expect(s.roundsWon).toBe(m.wins[0]);
    expect(s.hits).toBeGreaterThan(10);
    expect(s.counters).toBeGreaterThan(0);
    expect(s.maxCombo).toBeGreaterThanOrEqual(2);
    expect(graded.length).toBeGreaterThan(0);
    expect(sb.combos.reduce((a, c) => a + c.hits, 0)).toBe(s.hits);
  });
});
