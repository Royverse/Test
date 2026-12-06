// Replays: a seed, a config and one packed 32-bit input per fighter per frame. That is all a match is.
import { createMatch, step } from './match';
import { hashMatch } from './hash';
import { unpackInput, type MatchConfig } from './types';

export interface Replay {
  v: 1;
  cfg: MatchConfig;
  inputs: [number[], number[]];
}

/** Play a replay back; returns the state hash after every frame. */
export function playReplay(r: Replay): Uint32Array {
  const m = createMatch(r.cfg);
  const n = r.inputs[0].length;
  const hashes = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    step(m, unpackInput(r.inputs[0][i]), unpackInput(r.inputs[1][i]));
    hashes[i] = hashMatch(m);
  }
  return hashes;
}

export function encodeReplay(r: Replay): string {
  return JSON.stringify(r);
}
export function decodeReplay(s: string): Replay {
  return JSON.parse(s) as Replay;
}
