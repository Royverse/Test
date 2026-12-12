// SKYBREAK's bots: the same input a thumb sends, decided from what the bot saw a human reaction ago (shorter for the
// higher levels). Level 1 drifts and pokes; level 5 strings rushes into smashes and chases, vanishes on reaction,
// bursts out of long combos, answers a beam with a beam and mashes a clash hard.
import { rand } from '../sim/rng';
import { POWER, SK, encodeStrike } from '../sim/types';
import { SKY, SKY_MOVES } from './moves';
import { SACT, SPH, SST, type SkyInput, type SkyMatch } from './types';

const DELAY = [0, 26, 20, 15, 11, 8];
interface Seen { st: number; move: number; moveF: number; closeF: number; x: number; y: number; z: number; beamLen: number; moveHit: number }

export class SkyBot {
  private rng: { s: number };
  private seen: Seen[] = [];
  private strafe = 1;
  private strafeT = 0;
  private alt = 0;
  private wantGuard = 0;
  private tapGap = 0;
  constructor(public id: number, public level: number, seed: number) { this.rng = { s: (seed * 2654435761) | 1 }; }

  private r(): number { return rand(this.rng); }
  private tap(): number { return encodeStrike({ kind: SK.TAP, band: 1, dir: 1, speed: 0 }); }
  private swipe(kind: number): number { return encodeStrike({ kind, band: 1, dir: 1, speed: 0 }); }
  private power(which: number): number { return encodeStrike({ kind: SK.SUPER, band: 1, dir: 1, speed: which }); }

  think(m: SkyMatch): SkyInput {
    const me = m.f[this.id], o = m.f[1 - this.id];
    this.seen.push({ st: o.st, move: o.move, moveF: o.moveF, closeF: o.closeF, x: o.x, y: o.y, z: o.z, beamLen: o.beamLen, moveHit: o.moveHit });
    const lag = DELAY[this.level] ?? 15;
    while (this.seen.length > lag + 1) this.seen.shift();
    const s = this.seen[0];
    const out: SkyInput = { mx: 0, my: 0, guard: false, act: 0, strike: 0, charge: false, burst: false };
    if (m.phase !== SPH.FIGHT) return out;
    const L = this.level;
    const d = Math.hypot(s.x - me.x, s.y - me.y, s.z - me.z);
    const oMove = s.move >= 0 ? SKY_MOVES[s.move] : null;

    // a clash: tap as fast as this level can
    if (me.st === SST.CLASH) { if (this.r() < 0.1 + 0.075 * L) out.strike = this.tap(); return out; }
    // a long combo: burst out of it
    if ((me.st === SST.HITSTUN || me.st === SST.TUMBLE || me.st === SST.TRAPPED) && me.light >= SKY.burstCost && me.combo >= 4 && L >= 3 && this.r() < 0.04 * L) { out.burst = true; return out; }
    // flying from a smash: right yourself as soon as you can
    if (me.st === SST.TUMBLE) { if (me.stF >= SKY.tumbleMinF && this.r() < 0.1 * L) out.my = 60; return out; }
    if (me.st !== SST.FLY && me.st !== SST.ATTACK && me.st !== SST.CHARGE && me.st !== SST.DASH) return out;

    // they're flying from my smash: chase
    if (o.st === SST.TUMBLE && o.stF >= SKY.chaseFrom + 2 && o.stF <= SKY.chaseTo - 4 && me.chases < SKY.chaseMax && this.r() < 0.08 * L) { out.strike = this.tap(); return out; }

    // my rush is landing: keep it going, and finish it with a smash
    if (me.st === SST.ATTACK && me.move >= 0) {
      const k = SKY_MOVES[me.move];
      if (k.kind === 'rush' && me.moveHit > 0 && me.moveF >= k.startup) {
        if (this.tapGap-- > 0) return out;
        this.tapGap = 2 + Math.floor(this.r() * (7 - L));
        const finish = k.id === 'rush4' || (k.id === 'rush3' && this.r() < 0.3) || (me.moveHit === 2 && this.r() < 0.4);
        if (finish && L >= 2) { const pick = this.r(); out.strike = this.swipe(me.moveHit === 2 ? SK.HOOK : pick < 0.45 ? SK.HORIZ : pick < 0.75 ? SK.UP : SK.DOWN); }
        else if (this.r() < 0.55 + 0.09 * L) out.strike = this.tap();
      }
      return out;
    }

    // something's coming: a blow in its startup, a rush flying in, a beam
    const threat = !!oMove && s.st === SST.ATTACK && ((oMove.kind !== 'beam' && oMove.kind !== 'blast' && d < oMove.reach + 2.5) || s.closeF > 0);
    const beam = !!oMove && oMove.kind === 'beam' && s.st === SST.ATTACK && s.moveF >= oMove.startup - 6 && s.moveHit === 0;
    if (beam) {
      if (me.light >= 300 && L >= 3 && this.r() < 0.05 * L) { out.strike = this.power(POWER.STRIKELIGHT); return out; }
      if (this.r() < 0.06 * L) { out.act = this.r() < 0.5 ? SACT.DASH_L : SACT.DASH_R; return out; }
      out.guard = this.r() < 0.5 + 0.08 * L;
      return out;
    }
    if (threat) {
      if (L >= 3 && me.edge >= SKY.vanishCost && this.r() < 0.03 * L) { out.act = SACT.VANISH; return out; }
      if (this.wantGuard <= 0 && this.r() < 0.05 + 0.1 * L) this.wantGuard = 20 + Math.floor(this.r() * 20);
    }
    if (this.wantGuard > 0) { this.wantGuard--; out.guard = true; if (L >= 4 && o.guarding === 0 && d < 2.4 && s.st !== SST.ATTACK && this.r() < 0.3) { this.wantGuard = 0; out.guard = false; out.strike = this.tap(); } return out; }

    // offence
    const free = s.st === SST.FLY || s.st === SST.CHARGE || s.st === SST.RECOIL || s.st === SST.GUARDBREAK || s.st === SST.TRAPPED;
    const pace = 0.012 + 0.012 * L;
    if (free && this.r() < pace * (d < 3 ? 3 : 1)) {
      if (me.light >= 300 && (s.st === SST.TRAPPED || s.st === SST.RECOIL || s.st === SST.GUARDBREAK || (d > 6 && this.r() < 0.45))) out.strike = this.power(POWER.STRIKELIGHT);
      else if (d < 2.8 && o.guarding && this.r() < 0.4) out.strike = this.swipe(this.r() < 0.5 ? SK.GRAB : SK.HOOK);
      else if (d < 2.8) out.strike = this.r() < 0.75 ? this.tap() : this.swipe(SK.HORIZ);
      else if (d < 30 && this.r() < 0.5) out.strike = this.tap();
      else if (me.light >= 140 && me.light < 260 && this.r() < 0.25) out.strike = this.power(POWER.STORM);
      else if (me.light >= 60 && me.light < 200 && this.r() < 0.6) out.strike = this.power(POWER.SPARK);
      else out.act = SACT.DASH_IN;
      if (out.strike || out.act) return out;
    }
    // far off: gather Light toward the beam (the better bots save for it)
    if (d > 13 && me.light < 300 && this.r() < 0.012 * L) { out.charge = true; return out; }
    if (me.st === SST.CHARGE && me.light < 300 && d > 10) { out.charge = true; return out; }

    // fly: circle, change direction now and then, keep near their height, close in from far off
    if (--this.strafeT <= 0) { this.strafe = this.r() < 0.5 ? -1 : 1; this.strafeT = 40 + Math.floor(this.r() * 90); this.alt = (this.r() - 0.5) * 4; }
    out.mx = this.strafe * (40 + 12 * L);
    const dy = s.y + this.alt - me.y;
    out.my = Math.max(-100, Math.min(100, dy * 30));
    // hold a middle distance and pick a moment: close in from far off, give ground when there's nothing to do up close
    // (the better bots more surely), so the fight has room to fly round in rather than only contact or none
    if (d > 22 && this.r() < 0.03) out.act = SACT.DASH_IN;
    else if (d > 11 && this.r() < 0.008) out.act = SACT.DASH_IN;
    if (d < 3 && s.st !== SST.ATTACK && this.r() < 0.012 + 0.006 * L) out.act = SACT.DASH_OUT;
    return out;
  }
}
