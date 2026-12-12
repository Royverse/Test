// State hashing and cloning. Every numeric field of the match goes into the hash in a fixed order, as raw IEEE bits,
// so two runs that differ in the last bit of one float hash differently.
import type { Fighter, Match } from './types';

const F64 = new Float64Array(1);
const U32 = new Uint32Array(F64.buffer);

function mix(h: number, v: number): number {
  F64[0] = v;
  h = Math.imul(h ^ U32[0], 0x01000193);
  h = Math.imul(h ^ U32[1], 0x01000193);
  return h;
}

// fixed key order (Object.keys order can't be trusted across refactors: list them)
export const FIGHTER_KEYS: (keyof Fighter)[] = [
  'id', 'char', 'px', 'pz', 'py', 'vu', 'vw', 'vy', 'facing', 'hp', 'guard', 'meter', 'st', 'stF', 'stun', 'move',
  'moveF', 'moveHit', 'speed', 'dmgMul', 'windF', 'chargeF', 'atkX', 'atkZ', 'crouch', 'guarding', 'guardF', 'guardV', 'held', 'juggle',
  'comboHits', 'comboDmg', 'buf', 'bufF', 'supF', 'bufRefine', 'grabF', 'sinceBlock', 'invul', 'slipDir', 'walk', 'wall',
  'airAttacked', 'knockdowns', 'actB', 'actF', 'slipR', 'lastHitBy', 'hitDir', 'jdir', 'flashDir', 'flashX', 'flashZ',
  'sparkF', 'sparkX', 'sparkZ', 'sparkDX', 'sparkDZ', 'stormF', 'stormX', 'stormZ', 'sparkMove', 'stormMove',
];

export function hashMatch(m: Match): number {
  let h = 0x811c9dc5;
  h = mix(h, m.frame); h = mix(h, m.rng.s); h = mix(h, m.ax); h = mix(h, m.az);
  h = mix(h, m.phase); h = mix(h, m.phaseF); h = mix(h, m.round); h = mix(h, m.wins[0]); h = mix(h, m.wins[1]);
  h = mix(h, m.timer); h = mix(h, m.hitstop); h = mix(h, m.slowmo); h = mix(h, m.winner); h = mix(h, m.roundWinner);
  for (const f of m.f) for (const k of FIGHTER_KEYS) h = mix(h, f[k] as number);
  return h >>> 0;
}

export function cloneFighter(f: Fighter): Fighter {
  return { ...f };
}
export function cloneMatch(m: Match): Match {
  return {
    ...m,
    rng: { s: m.rng.s },
    f: [cloneFighter(m.f[0]), cloneFighter(m.f[1])],
    wins: [m.wins[0], m.wins[1]],
    cfg: { ...m.cfg, chars: [m.cfg.chars[0], m.cfg.chars[1]] },
    events: [],
  };
}
