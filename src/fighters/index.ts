import type { FighterDef, MoveDef } from './types';
import { VELA } from './vela';
import { ROY } from './roy';

export const ROSTER: FighterDef[] = [VELA, ROY];

/** Per-fighter lookup: move id -> index, built once. */
const indexCache = new Map<FighterDef, Map<string, number>>();
export function moveIndex(def: FighterDef, id: string): number {
  let map = indexCache.get(def);
  if (!map) {
    map = new Map(def.moves.map((mv, i) => [mv.id, i]));
    indexCache.set(def, map);
  }
  const i = map.get(id);
  if (i === undefined) throw new Error(`${def.id}: no move "${id}"`);
  return i;
}
export function moveOf(char: number, idx: number): MoveDef {
  return ROSTER[char].moves[idx];
}
export function totalFrames(mv: MoveDef): number {
  return mv.startup - 1 + mv.active + mv.recovery;
}
export type { FighterDef, MoveDef };
