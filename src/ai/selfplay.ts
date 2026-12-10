// Headless bot-vs-bot matches: for the balance runner, the determinism test and Echo seeds.
import { createMatch, defaultConfig, step } from '../sim/match';
import { hashMatch } from '../sim/hash';
import { packInput, unpackInput, PH, type Match, type MatchConfig } from '../sim/types';
import type { Replay } from '../sim/replay';
import { Bot } from './bot';
import { moveOf } from '../fighters';

export interface SelfPlay {
  m: Match;
  replay: Replay;
  hashes: number[];
  bots: [Bot, Bot];
  /** how often each power came out, for the balance report */
  tally: Record<string, number>;
}

export function selfPlay(seed: number, levels: [number, number], opts: { maxFrames?: number; cfg?: Partial<MatchConfig>; hashes?: boolean } = {}): SelfPlay {
  const cfg: MatchConfig = { ...defaultConfig(seed), ...opts.cfg };
  const m = createMatch(cfg);
  const bots: [Bot, Bot] = [new Bot(0, levels[0], seed * 7 + 1), new Bot(1, levels[1], seed * 13 + 5)];
  const replay: Replay = { v: 1, cfg, inputs: [[], []] };
  const hashes: number[] = [];
  const tally: Record<string, number> = {};
  const add = (k: string) => { tally[k] = (tally[k] ?? 0) + 1; };
  const max = opts.maxFrames ?? 60 * 60 * 8;
  for (let i = 0; i < max; i++) {
    // the packed input is the canonical one: what replays, Echoes and netcode carry
    const pa = packInput(bots[0].think(m)), pb = packInput(bots[1].think(m));
    replay.inputs[0].push(pa);
    replay.inputs[1].push(pb);
    step(m, unpackInput(pa), unpackInput(pb));
    if (opts.hashes) hashes.push(hashMatch(m));
    for (const e of m.events) {
      if (e.t === 'flash') add(e.dir > 0 ? 'flashstep' : 'fade');
      else if (e.t === 'super') add('super');
      else if (e.t === 'spark') add('spark');
      else if (e.t === 'stormStrike') { add('storm'); if (e.hit) add('stormHit'); }
      else if (e.t === 'sparkEnd' && e.how === 'hit') add('sparkHit');
      else if (e.t === 'hit' && e.back) add('backHit');
      else if (e.t === 'block' && e.perfect) add('perfect');
      if (e.t === 'hit' && e.punish) add('punish');
      if (e.t === 'hit' && e.counter) add('counter');
      if (e.t === 'hit' && e.crumple) add('crumple');
      else if (e.t === 'roundEnd') add('rounds');
      if (e.t === 'hit' && e.move >= 0 && moveOf(m.f[e.a].char, e.move).kind === 'super') add('superHit');
    }
    if (m.phase === PH.MATCH_END && !opts.maxFrames) break;
  }
  return { m, replay, hashes, bots, tally };
}
