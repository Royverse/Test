// What player 1 did in a match, gathered from the sim's events as it runs: the numbers the results screen, the daily
// challenges and the XP read. Pure (no DOM), so a headless bot match can be summarised in a test exactly as a real one.
import { ROSTER } from '../fighters';
import { PH, type Match } from '../sim/types';
import { ComboTracker, gradeTier, styleScore, type Combo } from './style';
import type { MatchSummary } from './challenges';

export class SummaryBuilder {
  readonly s: MatchSummary;
  /** every finished combo of player 1's, in order (the HUD grades them as they end) */
  readonly combos: Combo[] = [];
  private tracker: ComboTracker;
  private frames = 0;

  constructor(m: Match, base: Pick<MatchSummary, 'mode' | 'stage' | 'botLevel'>, private onCombo: (c: Combo, tier: number) => void = () => {}) {
    const char = m.cfg.chars[0];
    this.s = {
      fighter: ROSTER[char].id, mode: base.mode, stage: base.stage, botLevel: base.botLevel,
      won: false, roundsWon: 0, perfectRounds: 0, seconds: 0, hits: 0, counters: 0, punishes: 0, crumples: 0, perfects: 0,
      backHits: 0, supersLanded: 0, breaks: 0, usedLight: false, maxCombo: 0, maxComboDmg: 0, bestGrade: -1, style: 0, dmgDealt: 0,
    };
    const isSuper = (mv: number) => ROSTER[char].moves[mv]?.kind === 'super';
    this.tracker = new ComboTracker(0, isSuper, (c) => {
      const tier = gradeTier(c);
      this.combos.push(c);
      this.s.maxComboDmg = Math.max(this.s.maxComboDmg, c.dmg);
      this.s.bestGrade = Math.max(this.s.bestGrade, tier);
      if (tier >= 0) this.s.style += styleScore(c);
      this.onCombo(c, tier);
    });
  }

  /** after each sim step */
  frame(m: Match): void {
    const s = this.s;
    if (m.phase === PH.FIGHT) this.frames++;
    for (const e of m.events) {
      switch (e.t) {
        case 'hit':
          if (e.a === 0) {
            s.hits++; s.dmgDealt += e.dmg;
            s.maxCombo = Math.max(s.maxCombo, e.combo);
            if (e.counter) s.counters++;
            if (e.punish) s.punishes++;
            if (e.crumple) s.crumples++;
            if (e.back) s.backHits++;
            if (e.move >= 0 && ROSTER[m.f[0].char].moves[e.move]?.kind === 'super') s.supersLanded++;
          }
          break;
        case 'throw': if (e.a === 0) s.dmgDealt += e.dmg; break;
        case 'block': if (e.d === 0 && e.perfect) s.perfects++; break;
        case 'tech': if (e.d === 0) s.breaks++; break;
        case 'power': case 'super': case 'flash': if (e.p === 0) s.usedLight = true; break;
        case 'roundEnd': if (e.winner === 0) { s.roundsWon++; if (e.perfect) s.perfectRounds++; } break;
        case 'matchEnd': s.won = e.winner === 0; break;
      }
    }
    // a combo is over once the defender can act again (or the round has ended)
    const d = m.f[1];
    this.tracker.frame(m.events, d.comboHits === 0 || m.phase !== PH.FIGHT);
    s.seconds = Math.round(this.frames / 60);
  }

  finish(): MatchSummary { this.tracker.flush(); return this.s; }
}
