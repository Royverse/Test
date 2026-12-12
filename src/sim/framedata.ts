// Frame advantage, computed from move data: never typed by hand.
//
// Frames are 1-based. A move's active frames are startup .. startup+active-1; its last frame is
// total = startup-1 + active + recovery. If it connects on its first active frame, the attacker still has
// (total - startup) frames to go, while the defender has hitstun or blockstun frames. Advantage = stun - remaining.
// Hitstop freezes both fighters equally, so it never changes advantage.
import type { MoveDef } from '../fighters/types';
import { totalFrames } from '../fighters';

export interface FrameData {
  startup: number;
  active: number;
  recovery: number;
  total: number;
  onHit: number | 'KD' | 'Launch' | 'Throw';
  onBlock: number | null;
}

export function frameData(mv: MoveDef): FrameData {
  const total = totalFrames(mv);
  const remaining = total - mv.startup;
  let onHit: FrameData['onHit'];
  if (mv.level === 4) onHit = 'Throw';
  else if (mv.launchVy) onHit = 'Launch';
  else if (mv.knockdown) onHit = 'KD';
  else onHit = mv.hitstun - remaining;
  return {
    startup: mv.startup, active: mv.active, recovery: mv.recovery, total,
    onHit, onBlock: mv.level === 4 ? null : mv.blockstun - remaining,
  };
}

export function fmtAdv(v: number | string | null): string {
  if (v === null) return '—';
  if (typeof v === 'string') return v;
  return v > 0 ? `+${v}` : `${v}`;
}

/** Design lint: flags anything fast AND safe AND strong, and any tell shorter than the fairness floor. */
export function lintMove(mv: MoveDef): string[] {
  const out: string[] = [];
  const fd = frameData(mv);
  // air moves come out of a jump, which is its own tell: they keep the 10-frame floor
  const minTell = mv.weight === 'heavy' && !mv.air ? 16 : 10;
  const canBeFast = !mv.link && (mv.kind === 'straight' || mv.kind === 'rising' || mv.kind === 'overhead' || mv.kind === 'hook');
  // a super's tell is the freeze while its light gathers, plus its startup
  const fastest = mv.superFreeze ? mv.superFreeze + mv.startup : canBeFast && mv.weight === 'light' ? mv.startup - 2 : mv.startup;
  if (fastest < minTell) out.push(`${mv.id}: tell of ${fastest}f is under the ${minTell}f floor`);
  if (mv.air) return out; // advantage after an air move depends on when it lands
  if (mv.projectile || mv.call) return out; // a power hits on its own time, long after her own frames
  if (fd.onBlock !== null && mv.startup <= 13 && fd.onBlock >= -5 && mv.damage >= 80) out.push(`${mv.id}: fast, safe and strong`);
  if (mv.weight === 'heavy' && fd.onBlock !== null && fd.onBlock > -6) out.push(`${mv.id}: a heavy that is safe on block (${fd.onBlock})`);
  return out;
}
