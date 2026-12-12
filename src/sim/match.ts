// The fight itself: a fixed 60 Hz step, deterministic, with no three.js and no DOM.
//
// Space: fighters stand on the floor plane (px, pz) and jump in y. The fight axis (ax, az) is the unit vector between
// them; "u" is distance along it and "w" across it. Walking, dashing and strikes move along the axis; a slip moves
// across it, and the axis follows, so the pair circles the way a Tekken sidestep does.
//
// Order of a frame: intro/hitstop gates -> each fighter thinks (input, state machine) in fixed order 0 then 1 ->
// movement and collision -> hits are detected for both, then applied -> throws -> round logic.
import { ROSTER, moveIndex, moveOf, totalFrames } from '../fighters';
import type { MoveDef } from '../fighters/types';
import { abs, clamp, segSegDist2 } from './fmath';
import {
  ACT, POWER, BAND, LV, NO_INPUT, PH, REFINE, SK, SPEED, ST, decodeStrike, encodeStrike,
  type FrameInput, type Fighter, type Match, type MatchConfig, type SimEvent,
} from './types';

// ------------------------------------------------------------------ tuning (all in metres and frames)
export const TUNE = {
  arenaX: 6.6, arenaZ: 4.2,
  startGap: 1.5,
  minSep: 0.52,
  gravity: 0.0056,
  jumpVy: 0.106, jumpVu: 0.036, prejump: 4, landRec: 4,
  // walking has weight (Swink, Game Feel: Mario speeds up and slows down over a few frames; Donkey Kong's instant
  // full speed reads as stiff): full speed in walkRamp frames, a stop in walkBrake. A tap of the thumb is a short
  // careful step, a held slide a walk; out of a dash the speed bleeds off instead of snapping to nothing
  walkRamp: 6, walkBrake: 4,
  // a dash commits for dashGuardFrom frames, then any guard (a held thumb, back, crouch) stops it short, as Virtua
  // Fighter's forward dash cancels into a block. A backdash is a commitment all the way (VF's can't be cancelled at
  // all); only another flick takes it on early, into a second backdash or anything else
  dashFrames: 16, dashV: 0.082, dashStrikeFrom: 6, dashGuardFrom: 12,
  backdashFrames: 20, backdashV: 0.072, backdashGuardFrom: 15,
  // a slip is a step round them, on a circle about them (the gap stays what it was); a second slip flicked from
  // slipChainFrom on runs straight on into the next, so flick, flick, flick circles them (Tekken's sidewalk, Soul
  // Calibur's 8-way run, on a trackpad)
  slipFrames: 18, slipV: 0.07, slipStrikeFrom: 10, slipChainFrom: 9, slipChainV: 0.05,
  buffer: 8, refineWindow: 8,
  // a flick (jump, dash, backdash, slip) drawn a moment early, in recovery, blockstun, a landing or a freeze, waits
  // this long for the first frame it can go, the newest one winning (Thorson's Celeste buffering; ~120 ms is the
  // usual window). A strike drawn after it replaces it
  actBuffer: 7,
  superBuffer: 30, // STRIKELIGHT, drawn while it can't go yet (stunned, down, mid-dash), waits this long for its moment
  lateralTol: 0.36, trackingTol: 1.1,
  knockdownFrames: 30, getupFrames: 18, getupInvul: 18,
  sweptVy: 0.042, sweptVu: 0.022, // a sweep's knockdown: about 12 frames off the floor, hardly any travel
  slamVy: 0.026, slamVu: 0.014, // an overhead's knockdown: driven into the floor where they stand, a bounce, not a launch
  guardMax: 100, guardRegen: 0.3, guardRegenDelay: 45, guardBreakFrames: 46, guardAfterBreak: 45,
  meterMax: 300,
  // Light: what fills it (per point of damage dealt / taken, per point of guard drained) and what it buys
  // (twice what it was: a round now fills two or three cells, so a power is a choice every exchange, not once a round)
  meterHit: 0.3, meterHurt: 0.22, meterBlockA: 1.4, meterBlockD: 0.9,
  // and it gathers on its own while the fight is on (a cell in about 25 seconds), faster walking in; a round opens with
  // a cell already lit
  meterTrickle: 0.065, meterWalk: 0.05, meterStart: 100,
  // Burst: two cells while being hit or blocking (in a combo, in the air, under pressure). Untouchable for all of it;
  // the shockwave breaks out on frame burstWave and throws anyone within burstR off; it ends level (both free at once)
  burstCost: 200, burstFrames: 30, burstWave: 7, burstR: 1.75, burstPush: 0.16, burstStun: 24,
  flashCost: 100, flashWindow: 20, flashVanish: 14, flashRecover: 8, flashStrikeFrom: 3, flashBehind: 0.7, fadeDist: 2.6,
  sparkV: 0.105, sparkLife: 44, sparkR: 0.2, // the Lantern Spark: metres a frame, frames in flight, its radius
  stormDelay: 28, stormR: 0.62, // the Stormcall: frames from the ring to the lightning, the ring's radius
  backHit: 1.15, // a strike that lands on someone's back
  chargeMax: 48, chargeFull: 28,
  stunDecay: 0.8, // pushback velocity decays by this each frame
  juggleGravity: 0.12, // each juggle hit makes gravity this much heavier: every combo ends
  comboScale: 0.15, comboFloor: 0.3,
  counterDamage: 1.2, counterStun: 6,
  // a hit on a strike's recovery (a whiff, or one that was blocked): a PUNISH
  punishDamage: 1.2, punishStun: 8,
  // a heavy that lands as a counter or a punish crumples them: hittable for this long, standing for the first part.
  // A heavy's own recovery is ~25 frames, so standing until 44 leaves time for any strike to follow it up; after
  // that they're on their knees and only a mid or a low reaches them
  crumpleFrames: 60, crumpleKneel: 44, crumplePush: 0.2,
  // Perfect Guard: the guard set (a press, or a switch of height) within this many frames of the hit. No chip, no
  // drain, a little shield and Light back, the attacker's advantage cut, and a long freeze so it reads
  perfectWindow: 5, perfectStun: 8, perfectShield: 12, perfectMeter: 25, perfectStop: 12,
  koFrames: 170, roundEndFrames: 70,
} as const;

const RISE_FRAMES = TUNE.getupFrames;

/** A projectile's flight: its own (an Arc Bolt, an arrow), or the Lantern Spark's. */
export interface Shot { v: number; life: number; r: number; clear: number; pierce?: boolean }
const SPARK_SHOT: Shot = { v: TUNE.sparkV, life: TUNE.sparkLife, r: TUNE.sparkR, clear: 0.55 };
export const shotOf = (mv: MoveDef | undefined): Shot => mv?.shot ?? SPARK_SHOT;
/** A called strike's ring: its own (Grid Lock), or the Stormcall's. */
const STORM_RING = { delay: TUNE.stormDelay, r: TUNE.stormR };
export const ringOf = (mv: MoveDef | undefined): { delay: number; r: number } => mv?.ring ?? STORM_RING;

// ------------------------------------------------------------------ construction
export function defaultConfig(seed = 1, chars: [number, number] = [0, 0]): MatchConfig {
  return { chars, roundFrames: 60 * 60, roundsToWin: 2, introFrames: 96, seed };
}

function newFighter(id: number, char: number): Fighter {
  const def = ROSTER[char];
  return {
    id, char, px: 0, pz: 0, py: 0, vu: 0, vw: 0, vy: 0, facing: id === 0 ? 1 : -1,
    hp: def.hp, guard: TUNE.guardMax, meter: 0,
    st: ST.IDLE, stF: 0, stun: 0, move: -1, moveF: 0, moveHit: 0, speed: 0, dmgMul: 1, windF: 0, chargeF: 0,
    atkX: 1, atkZ: 0, crouch: 0, guarding: 0, guardF: 99, guardV: 0, held: 0, juggle: 0, comboHits: 0, comboDmg: 0,
    buf: 0, bufF: 0, supF: 0, bufRefine: 0, grabF: 0, sinceBlock: 999, invul: 0, slipDir: 0, walk: 0, wall: -1, flashDir: 0, flashX: 0, flashZ: 0,
    airAttacked: 0, knockdowns: 0, actB: 0, actF: 0, slipR: 0, lastHitBy: -1, hitDir: 0, jdir: 0,
    sparkF: 0, sparkX: 0, sparkZ: 0, sparkDX: 0, sparkDZ: 0, stormF: 0, stormX: 0, stormZ: 0, sparkMove: -1, stormMove: -1,
  };
}

export function createMatch(cfg: MatchConfig): Match {
  const m: Match = {
    frame: 0, seed: cfg.seed, rng: { s: cfg.seed | 0 }, ax: 1, az: 0,
    f: [newFighter(0, cfg.chars[0]), newFighter(1, cfg.chars[1])],
    phase: PH.INTRO, phaseF: 0, round: 1, wins: [0, 0], timer: cfg.roundFrames,
    hitstop: 0, slowmo: 0, winner: -1, roundWinner: -1, cfg, events: [],
  };
  resetRound(m);
  return m;
}

function resetRound(m: Match): void {
  m.ax = 1; m.az = 0;
  for (const f of m.f) {
    const keepMeter = f.meter;
    Object.assign(f, newFighter(f.id, f.char));
    f.meter = Math.max(keepMeter, TUNE.meterStart);
    f.px = f.id === 0 ? -TUNE.startGap / 2 : TUNE.startGap / 2;
    f.facing = f.id === 0 ? 1 : -1;
  }
  m.phase = PH.INTRO; m.phaseF = 0; m.timer = m.cfg.roundFrames; m.hitstop = 0; m.slowmo = 0; m.roundWinner = -1;
  m.events.push({ t: 'round', n: m.round });
}

// ------------------------------------------------------------------ geometry helpers
/** distance along the axis from a to b */
function du(m: Match, a: Fighter, b: Fighter): number {
  return (b.px - a.px) * m.ax + (b.pz - a.pz) * m.az;
}
function isGrounded(f: Fighter): boolean {
  return f.py <= 0 && f.vy <= 0;
}

// ------------------------------------------------------------------ the step
export function step(m: Match, in0: FrameInput, in1: FrameInput): void {
  m.events.length = 0;
  m.frame++;
  if (m.slowmo > 0) m.slowmo--;

  if (m.phase === PH.MATCH_END) { m.phaseF++; return; }
  if (m.phase === PH.INTRO) {
    m.phaseF++;
    for (const f of m.f) { f.stF++; }
    if (m.phaseF >= m.cfg.introFrames) { m.phase = PH.FIGHT; m.phaseF = 0; m.events.push({ t: 'fight' }); }
    return;
  }
  const live = m.phase === PH.FIGHT;
  const inputs = live ? [in0, in1] : [NO_INPUT, NO_INPUT];

  if (m.hitstop > 0) {
    // the world is frozen, but what the thumbs draw now is kept for the moment it thaws
    m.hitstop--;
    for (let i = 0; i < 2; i++) bufferInput(m.f[i], inputs[i]);
    return;
  }

  for (let i = 0; i < 2; i++) think(m, m.f[i], m.f[1 - i], inputs[i]);
  integrate(m);
  resolveHits(m);
  powersStep(m);
  for (let i = 0; i < 2; i++) throwStep(m, m.f[i], m.f[1 - i]);
  roundLogic(m);
}

// ------------------------------------------------------------------ input buffering
function bufferInput(f: Fighter, inp: FrameInput): void {
  if (inp.strike) { f.buf = inp.strike; f.bufF = TUNE.buffer; f.bufRefine = 0; f.actB = 0; f.actF = 0; }
  else if (inp.act) { f.actB = inp.act; f.actF = TUNE.actBuffer + 1; }
  if (inp.refine) {
    if (!applyRefine(f, inp.refine) && f.bufF > 0) f.bufRefine = inp.refine;
  }
}

const STRIKELIGHT_CODE = encodeStrike({ kind: SK.SUPER, band: BAND.MID, dir: 1, speed: POWER.STRIKELIGHT });
const isStrikelight = (code: number): boolean => {
  const c = decodeStrike(code);
  return c.kind === SK.SUPER && c.speed === POWER.STRIKELIGHT;
};

/** STRIKELIGHT is drawn in a moment of need: under pressure, knocked down, mid-dash. The ordinary buffer would lose it
 *  (8 frames, and a hit clears it), so a drawn bolt stays armed for half a second, through hits, stun and a knockdown,
 *  and is put back in the buffer each frame it could go: it fires at the first moment it legally can (a reversal out
 *  of blockstun or hitstun, on waking, out of a dash, or cancelling a strike). Any other strike drawn disarms it. */
function armStrikelight(f: Fighter, inp: FrameInput): void {
  if (inp.strike) f.supF = isStrikelight(inp.strike) ? TUNE.superBuffer : 0;
  if (f.supF <= 0) return;
  f.supF--;
  const sup = ROSTER[f.char].moves.find((x) => x.kind === 'super');
  if (!sup || f.meter < (sup.meterCost ?? 0)) return;
  if (f.st === ST.GRABBED || f.st === ST.THROW || f.st === ST.KO || f.st === ST.WIN ||
    f.st === ST.JUMP || f.st === ST.PREJUMP || f.st === ST.AIR) return;
  f.buf = STRIKELIGHT_CODE; f.bufF = Math.max(f.bufF, 1);
}

function applyRefine(f: Fighter, how: number): boolean {
  if (f.st !== ST.ATTACK || f.move < 0 || f.moveHit !== 0) return false;
  if (f.moveF > TUNE.refineWindow) return false;
  const mv = moveOf(f.char, f.move);
  const target = how === REFINE.HEAVY ? mv.heavy : how === REFINE.HOOK ? mv.hook : undefined;
  if (!target) return false;
  const next = moveIndex(ROSTER[f.char], target);
  if (moveOf(f.char, next).startup <= f.moveF) return false;
  f.move = next;
  return true;
}

/** The flick buffer: a flick that arrives while it can't go is kept for TUNE.actBuffer frames, newest first, and
 *  offered again each frame as this frame's act until something takes it (useAct) or it runs out. A strike drawn
 *  after it clears it: what the thumbs did last is what they meant. */
function actBuffered(f: Fighter, inp: FrameInput): FrameInput {
  if (f.actF > 0 && --f.actF === 0) f.actB = 0;
  if (inp.strike) { f.actB = 0; f.actF = 0; return inp; }
  if (inp.act) { f.actB = inp.act; f.actF = TUNE.actBuffer; return inp; }
  return f.actF > 0 ? { ...inp, act: f.actB } : inp;
}
function useAct(f: Fighter): void { f.actB = 0; f.actF = 0; }

// ------------------------------------------------------------------ the state machine
function think(m: Match, f: Fighter, o: Fighter, inp: FrameInput): void {
  f.stF++;
  if (f.invul > 0) f.invul--;
  if (f.bufF > 0) { f.bufF--; if (f.bufF === 0) { f.buf = 0; f.bufRefine = 0; } }
  inp = actBuffered(f, inp);
  const hadRefine = inp.refine;
  if (inp.strike) { f.buf = inp.strike; f.bufF = TUNE.buffer; f.bufRefine = 0; }
  if (hadRefine && !applyRefine(f, hadRefine) && f.bufF > 0) f.bufRefine = hadRefine;
  armStrikelight(f, inp);
  if (canBurst(m, f)) startBurst(m, f);
  // the Light gathers on its own while the fight is on
  if (m.phase === PH.FIGHT && f.st !== ST.BURST) f.meter = Math.min(TUNE.meterMax, f.meter + TUNE.meterTrickle);
  f.sinceBlock++;
  if (f.sinceBlock > TUNE.guardRegenDelay && f.guard < TUNE.guardMax) f.guard = Math.min(TUNE.guardMax, f.guard + TUNE.guardRegen);

  const def = ROSTER[f.char];
  switch (f.st) {
    case ST.IDLE: case ST.WALK: case ST.CROUCH:
      neutral(m, f, o, inp);
      break;
    case ST.PREJUMP:
      f.vu = 0;
      if (f.stF >= TUNE.prejump) {
        setState(f, ST.JUMP);
        f.vy = TUNE.jumpVy;
        f.vu = f.jdir * TUNE.jumpVu;
        f.airAttacked = 0;
        m.events.push({ t: 'jump', p: f.id });
      }
      break;
    case ST.JUMP:
      f.vy -= TUNE.gravity;
      if (f.bufF > 0 && !f.airAttacked && f.py > 0.15) startStrike(m, f, o, f.buf);
      break;
    case ST.LAND:
      f.vu = 0; f.vw = 0;
      if (f.stF >= TUNE.landRec) neutral(m, f, o, inp);
      break;
    case ST.DASH: {
      // a second flick the same way, with a cell of Light: Flashstep, behind them
      if (inp.act && f.stF <= TUNE.flashWindow && dashWay(inp.act, f.facing) === 1 && f.meter >= TUNE.flashCost) { useAct(f); startFlash(m, f, o, 1); break; }
      const k = 1 - f.stF / (TUNE.dashFrames + 2);
      f.vu = f.facing * TUNE.dashV * k;
      if (f.stF >= TUNE.dashStrikeFrom && f.bufF > 0) { startStrike(m, f, o, f.buf); break; }
      // from dashGuardFrom on, a guard (the thumb held, back, crouch) or the next flick stops it short
      if (f.stF >= TUNE.dashFrames || (f.stF >= TUNE.dashGuardFrom && (inp.act || inp.crouch || inp.hold))) neutral(m, f, o, inp);
      break;
    }
    case ST.BACKDASH: {
      // a second flick back: Fade, out of reach
      if (inp.act && f.stF <= TUNE.flashWindow && dashWay(inp.act, f.facing) === -1 && f.meter >= TUNE.flashCost) { useAct(f); startFlash(m, f, o, -1); break; }
      const k = 1 - f.stF / (TUNE.backdashFrames + 2);
      f.vu = -f.facing * TUNE.backdashV * k;
      if (f.stF >= TUNE.backdashFrames || (f.stF >= TUNE.backdashGuardFrom && inp.act)) neutral(m, f, o, inp);
      break;
    }
    case ST.SLIP: {
      // a second slip flicked late in this one runs straight on into the next, at a run's pace, not a fresh burst
      if (f.stF >= TUNE.slipChainFrom && (inp.act === ACT.SLIP_L || inp.act === ACT.SLIP_R)) {
        useAct(f);
        startSlip(m, f, inp.act, true);
      }
      const k = 1 - f.stF / (TUNE.slipFrames + 1);
      f.vw = f.slipDir * (f.slipR ? TUNE.slipChainV * Math.min(1, 0.55 + k) : TUNE.slipV * k);
      f.vu = 0;
      if (f.stF >= TUNE.slipStrikeFrom && f.bufF > 0) { f.vw = 0; startStrike(m, f, o, f.buf); break; }
      if (f.stF >= TUNE.slipFrames) { f.vw = 0; neutral(m, f, o, inp); }
      break;
    }
    case ST.ATTACK:
      advanceAttack(m, f, o, inp);
      break;
    case ST.FLASH:
      f.vu = 0; f.vw = 0; f.vy = 0;
      if (f.stF === TUNE.flashVanish) {
        // behind them as they are now, not where they were when she vanished
        if (f.flashDir > 0) { const t = flashTarget(m, f, o, 1); f.flashX = t[0]; f.flashZ = t[1]; }
        f.px = f.flashX; f.pz = f.flashZ;
        const d = du(m, f, o);
        if (abs(d) > 0.02) f.facing = d > 0 ? 1 : -1;
        m.events.push({ t: 'appear', p: f.id, x: f.px, z: f.pz });
      }
      if (f.stF >= TUNE.flashVanish + TUNE.flashStrikeFrom && f.bufF > 0) { startStrike(m, f, o, f.buf); break; }
      if (f.stF >= TUNE.flashVanish + TUNE.flashRecover) neutral(m, f, o, inp);
      break;
    case ST.HITSTUN: case ST.BLOCKSTUN: case ST.GUARDBREAK: case ST.TECH:
      f.vu *= TUNE.stunDecay;
      if (f.st === ST.BLOCKSTUN) f.guarding = inp.hold ? (inp.crouch ? 2 : 1) : f.guarding;
      // stun N means N frames after the impact frame; the fighter acts on the frame after that
      if (f.stun <= 0) {
        if (f.st === ST.HITSTUN || f.st === ST.GUARDBREAK) endCombo(f);
        neutral(m, f, o, inp);
      } else f.stun--;
      break;
    case ST.AIR:
      f.vy -= TUNE.gravity * (1 + TUNE.juggleGravity * f.juggle);
      f.vu *= 0.985;
      break;
    case ST.KNOCKDOWN:
      f.vu *= 0.85;
      if (--f.stun <= 0) { setState(f, ST.GETUP); f.invul = TUNE.getupInvul; }
      break;
    case ST.GETUP:
      if (f.stF >= RISE_FRAMES) { endCombo(f); neutral(m, f, o, inp); }
      break;
    case ST.KO:
      f.vu *= 0.9;
      if (!isGrounded(f)) f.vy -= TUNE.gravity;
      break;
    case ST.WIN:
      f.vu = 0;
      break;
    case ST.BURST:
      // the Light breaks out of them: they hang where they are (in the air, they drift down), then are free
      f.vu = 0; f.vw = 0;
      if (f.py > 0) f.vy -= TUNE.gravity;
      if (f.stF === TUNE.burstWave) burstWave(m, f, o);
      if (f.stF >= TUNE.burstFrames && f.py <= 0) neutral(m, f, o, inp);
      break;
    case ST.CRUMPLE:
      // they stagger, sink to their knees and fold to the floor; if nothing else lands, it ends as a knockdown
      f.vu *= TUNE.stunDecay;
      if (--f.stun <= 0) {
        setState(f, ST.KNOCKDOWN); f.stun = TUNE.knockdownFrames; f.knockdowns++;
        m.events.push({ t: 'knockdown', p: f.id });
      }
      break;
    default:
      break; // THROW / GRABBED run in throwStep
  }
  trackGuard(f, inp);
  void def;
}

/** How long the guard has been up as it is: a fresh press (the thumb put down, back pressed) or a switch of height
 *  starts the count again. In blockstun the guard can't drop, so lifting and pressing again is what restarts it: a
 *  string can be perfect-guarded hit by hit. */
function trackGuard(f: Fighter, inp: FrameInput): void {
  const press = inp.hold && !f.held;
  f.held = inp.hold ? 1 : 0;
  if (f.guarding !== f.guardV || (press && f.guarding)) { f.guardV = f.guarding; f.guardF = 0; }
  else if (f.guardF < 99) f.guardF++;
}

/** +1 if a dash act goes toward the opponent, -1 away, 0 if it isn't a dash. */
function dashWay(act: number, facing: number): number {
  if (act === ACT.DASH_R) return facing > 0 ? 1 : -1;
  if (act === ACT.DASH_L) return facing < 0 ? 1 : -1;
  return 0;
}

/** A Burst: a power drawn (Spark or Stormcall) while being hit, juggled, crumpled or blocking, with two cells lit. */
function canBurst(m: Match, f: Fighter): boolean {
  if (m.phase !== PH.FIGHT || f.bufF <= 0 || f.meter < TUNE.burstCost || f.hp <= 0) return false;
  const st = f.st;
  if (st !== ST.HITSTUN && st !== ST.BLOCKSTUN && st !== ST.AIR && st !== ST.CRUMPLE) return false;
  const c = decodeStrike(f.buf);
  return c.kind === SK.SUPER && (c.speed === POWER.SPARK || c.speed === POWER.STORM);
}

function startBurst(m: Match, f: Fighter): void {
  f.meter -= TUNE.burstCost;
  endCombo(f);
  setState(f, ST.BURST);
  f.vu = 0; f.vw = 0; f.vy = f.py > 0.01 ? 0.03 : 0; f.crouch = 0; f.guarding = 0; f.stun = 0;
  f.buf = 0; f.bufF = 0; f.supF = 0; f.bufRefine = 0;
  f.invul = TUNE.burstFrames + 2;
  m.events.push({ t: 'burst', p: f.id, x: f.px, z: f.pz });
  m.hitstop = Math.max(m.hitstop, 6);
}

/** the shockwave: whoever is close (and can be touched) is thrown off, out of whatever they were doing */
function burstWave(m: Match, f: Fighter, o: Fighter): void {
  const d = du(m, f, o), away = d >= 0 ? 1 : -1;
  const nx = m.az, nz = -m.ax;
  const lateral = abs((o.px - f.px) * nx + (o.pz - f.pz) * nz);
  const touchable = o.invul === 0 && !ghost(o) && o.st !== ST.KO && o.st !== ST.WIN && o.st !== ST.KNOCKDOWN &&
    o.st !== ST.GETUP && o.st !== ST.GRABBED && o.st !== ST.THROW && o.st !== ST.BURST;
  const hit = touchable && abs(d) < TUNE.burstR && lateral < 1;
  if (hit) {
    if (o.py > 0.01) { setState(o, ST.AIR); o.vy = Math.max(o.vy, 0.05); o.vu = away * 0.06; o.juggle = Math.max(o.juggle, 3); }
    else { setState(o, ST.HITSTUN); o.stun = TUNE.burstStun; o.vu = away * TUNE.burstPush; }
    o.crouch = 0; o.guarding = 0; o.buf = 0; o.bufF = 0; o.chargeF = 0;
  }
  m.events.push({ t: 'burstWave', p: f.id, x: f.px, z: f.pz, hit });
  m.hitstop = Math.max(m.hitstop, hit ? 10 : 4);
}

/** Vanish into light: invulnerable while gone, back a moment later behind them (or, for a Fade, well away). */
function startFlash(m: Match, f: Fighter, o: Fighter, dir: number): void {
  f.meter -= TUNE.flashCost;
  setState(f, ST.FLASH);
  f.flashDir = dir; f.vu = 0; f.vw = 0; f.vy = 0; f.crouch = 0; f.guarding = 0;
  f.invul = TUNE.flashVanish + 2;
  const t = flashTarget(m, f, o, dir);
  f.flashX = t[0]; f.flashZ = t[1];
  m.events.push({ t: 'flash', p: f.id, dir, x: f.px, z: f.pz, tx: f.flashX, tz: f.flashZ });
}

/** Where a Flashstep lands (just behind them) or a Fade ends (well back). Facing is frozen while she is gone. */
function flashTarget(m: Match, f: Fighter, o: Fighter, dir: number): [number, number] {
  const sx = m.ax * f.facing, sz = m.az * f.facing; // toward the opponent
  let tx: number, tz: number;
  if (dir > 0) {
    tx = o.px + sx * TUNE.flashBehind; tz = o.pz + sz * TUNE.flashBehind;
    // their back is to the wall: there is no behind, so arrive right in front of them instead
    if (abs(clamp(tx, -TUNE.arenaX, TUNE.arenaX) - tx) + abs(clamp(tz, -TUNE.arenaZ, TUNE.arenaZ) - tz) > 0.15) {
      tx = o.px - sx * 0.9; tz = o.pz - sz * 0.9;
    }
  } else {
    tx = f.px - sx * TUNE.fadeDist; tz = f.pz - sz * TUNE.fadeDist;
  }
  return [clamp(tx, -TUNE.arenaX, TUNE.arenaX), clamp(tz, -TUNE.arenaZ, TUNE.arenaZ)];
}

/** Out of the push boxes: vanished, or a pass-through strike on its way through. */
function ghost(f: Fighter): boolean {
  if (f.st === ST.FLASH) return f.stF < TUNE.flashVanish;
  if (f.st !== ST.ATTACK || f.move < 0) return false;
  const mv = moveOf(f.char, f.move);
  return !!mv.passThrough && f.moveF <= mv.startup + mv.active + 4;
}

function setState(f: Fighter, st: number): void {
  f.st = st; f.stF = 0;
  if (st !== ST.ATTACK) { f.move = f.st === ST.THROW ? f.move : -1; }
}

function endCombo(f: Fighter): void {
  f.comboHits = 0; f.comboDmg = 0; f.juggle = 0;
}

/** Standing, walking or crouching: the left thumb steers, the right thumb strikes. */
function neutral(m: Match, f: Fighter, o: Fighter, inp: FrameInput): void {
  const def = ROSTER[f.char];
  // momentum carries on only out of a walk or a dash; anything else (a stun's slide, a landing) stops dead here
  if (f.st !== ST.IDLE && f.st !== ST.WALK && f.st !== ST.DASH && f.st !== ST.BACKDASH) f.vu = 0;
  f.vw = 0; f.vy = 0; f.slipR = 0;
  if (f.bufF > 0) { startStrike(m, f, o, f.buf); return; }
  if (inp.act) {
    const a = inp.act;
    useAct(f);
    if (a === ACT.JUMP_UP || a === ACT.JUMP_R || a === ACT.JUMP_L) {
      setState(f, ST.PREJUMP);
      f.jdir = a === ACT.JUMP_R ? 1 : a === ACT.JUMP_L ? -1 : 0;
      f.crouch = 0; f.guarding = 0;
      return;
    }
    if (a === ACT.DASH_R || a === ACT.DASH_L) {
      const dir = a === ACT.DASH_R ? 1 : -1;
      setState(f, dir === f.facing ? ST.DASH : ST.BACKDASH);
      f.crouch = 0; f.guarding = 0;
      m.events.push({ t: 'dash', p: f.id, dir: dir === f.facing ? 1 : -1 });
      return;
    }
    if (a === ACT.SLIP_L || a === ACT.SLIP_R) {
      startSlip(m, f, a, false);
      return;
    }
  }
  if (inp.crouch) {
    if (f.st !== ST.CROUCH) setState(f, ST.CROUCH);
    f.crouch = 1; f.vu = 0; f.walk = 0;
    f.guarding = inp.hold ? 2 : 0;
    return;
  }
  f.crouch = 0;
  const intent = clamp(inp.walk / 100, -1, 1);
  const moving = intent > 0.04 || intent < -0.04;
  const toward = moving && (intent > 0 ? 1 : -1) === f.facing;
  f.vu = walkSpeed(f.vu, moving ? intent * (toward ? def.walkFwd : def.walkBack) : 0, def.walkFwd);
  if (moving || abs(f.vu) > 0.0005) {
    if (f.st !== ST.WALK) setState(f, ST.WALK);
    // the walk the body is actually doing (for the feet), + forward
    f.walk = clamp(f.vu * f.facing / def.walkFwd, -1, 1);
    f.guarding = inp.hold && !toward ? 1 : 0;
    if (toward) f.meter = Math.min(TUNE.meterMax, f.meter + TUNE.meterWalk);
  } else {
    f.vu = 0; f.walk = 0;
    if (f.st !== ST.IDLE) setState(f, ST.IDLE);
    f.guarding = inp.hold ? 1 : 0;
  }
}

/** One frame of walking: speed up to the target over TUNE.walkRamp frames, slow down (or stop, or turn) over
 *  TUNE.walkBrake. Speeds are along the axis, signed. */
export function walkSpeed(v: number, target: number, top: number): number {
  const up = top / TUNE.walkRamp, down = top / TUNE.walkBrake;
  if (v !== 0 && Math.sign(v) !== Math.sign(target)) return abs(v) <= down ? 0 : v - Math.sign(v) * down;
  if (abs(target) > abs(v)) return Math.sign(target) * Math.min(abs(target), abs(v) + up);
  return Math.sign(target) * Math.max(abs(target), abs(v) - down);
}

function startSlip(m: Match, f: Fighter, a: number, chained: boolean): void {
  setState(f, ST.SLIP);
  // the fighter on the left turns the view left by stepping toward the camera; the one on the right, by stepping away
  f.slipDir = (a === ACT.SLIP_L ? -1 : 1) * f.facing;
  f.slipR = chained ? 1 : 0;
  f.crouch = 0; f.guarding = 0;
  m.events.push({ t: 'slip', p: f.id, dir: f.slipDir });
}

/** Which move a stroke means, here and now. */
export function resolveStrike(f: Fighter, code: number): MoveDef | null {
  const c = decodeStrike(code);
  const def = ROSTER[f.char];
  const id = (s: string) => def.moves[moveIndex(def, s)];
  const airborne = f.st === ST.JUMP;
  if (c.kind === SK.SUPER && c.speed !== POWER.STRIKELIGHT) {
    // a cell's worth of Light: the Spark (one in flight at a time) or the Stormcall (one storm at a time)
    const pw = def.moves.find((x) => x.kind === 'power' && (c.speed === POWER.SPARK ? x.projectile : x.call));
    const busy = c.speed === POWER.SPARK ? f.sparkF > 0 : f.stormF > 0;
    return pw && !airborne && !busy && f.meter >= (pw.meterCost ?? 0) ? pw : null;
  }
  if (c.kind === SK.SUPER) {
    const sup = def.moves.find((x) => x.kind === 'super');
    return sup && !airborne && f.meter >= (sup.meterCost ?? 0) ? sup : null;
  }
  if (airborne) return c.kind === SK.DOWN ? id('air_axe') : id('air_kick');
  const band = c.band === BAND.HIGH ? 'high' : c.band === BAND.LOW ? 'low' : 'mid';
  switch (c.kind) {
    case SK.TAP: {
      if (f.crouch) return id('crouch_jab');
      // a tap during a string's strike throws its next link
      const cur = f.st === ST.ATTACK && f.move >= 0 ? def.moves[f.move] : null;
      return cur?.chain ? id(cur.chain) : id('jab');
    }
    case SK.HORIZ: return c.dir === f.facing ? id(`straight_${band}_l`) : id('grab');
    case SK.UP: return id('rising_l');
    case SK.DOWN: return id('overhead_l');
    case SK.HOOK: return id(`hook_${band}_l`);
    case SK.GRAB: return id('grab');
    default: return null;
  }
}

function startStrike(m: Match, f: Fighter, o: Fighter, code: number): void {
  const mv = resolveStrike(f, code);
  f.buf = 0; f.bufF = 0;
  if (!mv) return;
  const c = decodeStrike(code);
  const idx = moveIndex(ROSTER[f.char], mv.id);
  if (mv.kind === 'super') f.supF = 0;
  const wasJump = f.st === ST.JUMP;
  f.st = ST.ATTACK; f.stF = 0;
  f.move = idx; f.moveHit = 0; f.chargeF = 0; f.windF = 0;
  f.crouch = mv.kind === 'crouch' ? 1 : 0;
  f.guarding = 0;
  // how the stroke was drawn: fast strokes start sooner but land softer, slow ones wind up bigger
  const canSpeed = !mv.link && mv.kind !== 'power' && mv.kind !== 'jab' && mv.kind !== 'crouch' && mv.kind !== 'air' && mv.kind !== 'grab' && mv.kind !== 'super';
  f.speed = canSpeed ? c.speed : SPEED.NORMAL;
  f.moveF = f.speed === SPEED.FAST ? 3 : 1;
  f.windF = f.speed === SPEED.SLOW ? 3 : 0;
  f.dmgMul = f.speed === SPEED.FAST ? 0.88 : f.speed === SPEED.SLOW ? 1.12 : 1;
  f.atkX = m.ax * f.facing; f.atkZ = m.az * f.facing;
  if (wasJump) f.airAttacked = 1;
  else { f.vu = 0; f.vy = 0; }
  f.vw = 0;
  if (mv.meterCost && mv.kind === 'power') {
    f.meter -= mv.meterCost;
    m.events.push({ t: 'power', p: f.id, move: idx });
  } else if (mv.meterCost) {
    // the light gathers: everything freezes, and she can't be touched until the strike is through
    f.meter -= mv.meterCost;
    f.invul = mv.startup + mv.active + 1;
    m.hitstop = Math.max(m.hitstop, mv.superFreeze ?? 0);
    m.events.push({ t: 'super', p: f.id });
  }
  m.events.push({ t: 'start', p: f.id, move: idx });
  if (f.bufRefine) { const r = f.bufRefine; f.bufRefine = 0; if (applyRefine(f, r)) m.events.push({ t: 'refine', p: f.id, move: f.move, how: r === REFINE.HEAVY ? 'heavy' : 'hook' }); }
  void o;
}

function advanceAttack(m: Match, f: Fighter, o: Fighter, inp: FrameInput): void {
  let mv = moveOf(f.char, f.move);
  if (inp.refine && f.moveHit === 0) {
    // (applied in think(); report it here so audio and the trail overlay know)
  }
  const inAir = mv.air;
  if (inAir) {
    f.vy -= TUNE.gravity;
  } else {
    f.vy = 0;
  }
  if (f.windF > 0) { f.windF--; return; }
  const chargeAt = mv.startup - 5;
  if (mv.chargeable && f.moveF === chargeAt && inp.charge && f.chargeF < TUNE.chargeMax) {
    f.chargeF++;
    f.vu = 0;
    return;
  }
  f.moveF++;
  mv = moveOf(f.char, f.move);
  const total = totalFrames(mv);
  // the step into the strike goes where the strike was aimed (not where the axis has turned since): a slip
  // that has stepped off the line stays off it
  if (!inAir) {
    // a pass-through strike stands still while it gathers, then the whole distance goes in the active frames: a streak
    const first = mv.passThrough ? mv.startup : 1, last = mv.startup + mv.active - 1;
    f.vu = 0;
    if (f.moveF >= first && f.moveF <= last) { const s = mv.advance / (last - first + 1); f.px += f.atkX * s; f.pz += f.atkZ * s; }
  }
  // homing strikes keep finding their target until they're out
  if (mv.tracking && f.moveF < mv.startup) {
    const dx = o.px - f.px, dz = o.pz - f.pz;
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d > 0.05) { f.atkX = dx / d; f.atkZ = dz / d; }
  }
  // STRIKELIGHT cancels any strike on the ground, at any point: full Light and a bolt always answer
  if (mv.projectile && f.moveF === mv.startup) throwSpark(m, f, f.move);
  if (mv.call && f.moveF === mv.startup) callStorm(m, f, o, f.move);
  if (f.bufF > 0 && !mv.air && mv.kind !== 'super' && decodeStrike(f.buf).kind === SK.SUPER && decodeStrike(f.buf).speed === POWER.STRIKELIGHT && resolveStrike(f, f.buf)) {
    startStrike(m, f, o, f.buf);
    return;
  }
  // cancel into the next strike of a string once this one has connected
  if (mv.cancel && f.moveHit && f.bufF > 0 && f.moveF >= mv.cancel[0] && f.moveF <= mv.cancel[1]) {
    startStrike(m, f, o, f.buf);
    return;
  }
  // a string flows on even when a link whiffs, once its active frames are over: a whiffed string still ends unsafe
  if (mv.chain && mv.cancel && !f.moveHit && f.bufF > 0 && decodeStrike(f.buf).kind === SK.TAP &&
    f.moveF >= mv.startup + mv.active && f.moveF <= mv.cancel[1]) {
    startStrike(m, f, o, f.buf);
    return;
  }
  if (f.moveF > total) {
    if (f.moveHit === 0) m.events.push({ t: 'whiff', p: f.id, move: f.move });
    setState(f, inp.crouch ? ST.CROUCH : ST.IDLE);
    f.crouch = inp.crouch ? 1 : 0;
    f.vu = 0;
  }
}

// ------------------------------------------------------------------ movement and collision
function integrate(m: Match): void {
  const nx = m.az, nz = -m.ax; // into the screen
  const r0x = m.f[1].px - m.f[0].px, r0z = m.f[1].pz - m.f[0].pz, r0 = Math.sqrt(r0x * r0x + r0z * r0z);
  for (const f of m.f) {
    f.px += m.ax * f.vu + nx * f.vw;
    f.pz += m.az * f.vu + nz * f.vw;
    f.py += f.vy;
    if (f.py <= 0 && f.vy <= 0 && (f.py < 0 || f.vy < 0)) land(m, f);
    if (f.py < 0) f.py = 0;
  }
  // a slip steps round them, not off the line and away: it keeps to the circle it started on
  for (let i = 0; i < 2; i++) {
    const f = m.f[i], o = m.f[1 - i];
    if (f.st !== ST.SLIP || f.vw === 0 || r0 < 0.3) continue;
    const dx = f.px - o.px, dz = f.pz - o.pz, r = Math.sqrt(dx * dx + dz * dz);
    if (r > 1e-6) { f.px = o.px + dx * r0 / r; f.pz = o.pz + dz * r0 / r; }
  }
  // push boxes: grounded fighters can't overlap along the axis (an airborne one can pass over)
  const a = m.f[0], b = m.f[1];
  const d = du(m, a, b);
  const lateral = abs((b.px - a.px) * nx + (b.pz - a.pz) * nz);
  const overlapY = a.py < 0.7 && b.py < 0.7;
  const solid = !ghost(a) && !ghost(b);
  if (solid && overlapY && lateral < 0.45 && abs(d) < TUNE.minSep) {
    const s = d === 0 ? a.facing : d > 0 ? 1 : -1;
    const push = (TUNE.minSep - abs(d)) / 2;
    a.px -= m.ax * push * s; a.pz -= m.az * push * s;
    b.px += m.ax * push * s; b.pz += m.az * push * s;
  }
  for (const f of m.f) {
    const cx = clamp(f.px, -TUNE.arenaX, TUNE.arenaX), cz = clamp(f.pz, -TUNE.arenaZ, TUNE.arenaZ);
    const hitWall = cx !== f.px || cz !== f.pz;
    f.px = cx; f.pz = cz;
    if (hitWall) { if (f.wall < 0) m.events.push({ t: 'wall', p: f.id }); f.wall = 0; } else if (f.wall >= 0) f.wall = f.wall > 30 ? -1 : f.wall + 1;
  }
  // a wall stops one fighter: make sure the other can't stand inside them
  const d2 = du(m, a, b);
  if (solid && overlapY && abs(d2) < TUNE.minSep - 0.02 && lateral < 0.45) {
    const s = d2 === 0 ? a.facing : d2 > 0 ? 1 : -1;
    const fix = TUNE.minSep - abs(d2);
    const mover = a.wall === 0 ? b : a;
    const dir = mover === a ? -s : s;
    mover.px += m.ax * fix * dir; mover.pz += m.az * fix * dir;
  }
  // the axis follows the pair (that is what makes a slip circle round); it never flips
  const dx = b.px - a.px, dz = b.pz - a.pz;
  const hd = Math.sqrt(dx * dx + dz * dz);
  if (hd > 0.3) {
    let ux = dx / hd, uz = dz / hd;
    if (ux * m.ax + uz * m.az < 0) { ux = -ux; uz = -uz; }
    m.ax = ux; m.az = uz;
  }
  // auto-face when free to turn
  for (let i = 0; i < 2; i++) {
    const f = m.f[i], o = m.f[1 - i];
    const canTurn = f.st === ST.IDLE || f.st === ST.WALK || f.st === ST.CROUCH || f.st === ST.LAND ||
      f.st === ST.HITSTUN || f.st === ST.BLOCKSTUN || f.st === ST.GETUP || f.st === ST.PREJUMP || f.st === ST.KNOCKDOWN;
    const d3 = du(m, f, o);
    if (canTurn && abs(d3) > 0.04) f.facing = d3 > 0 ? 1 : -1;
  }
}

function land(m: Match, f: Fighter): void {
  f.py = 0;
  const vy = f.vy;
  f.vy = 0;
  if (f.st === ST.JUMP || (f.st === ST.ATTACK && moveOf(f.char, f.move).air)) {
    setState(f, ST.LAND); f.vu = 0; f.move = -1;
    m.events.push({ t: 'land', p: f.id, hard: false });
  } else if (f.st === ST.AIR) {
    if (f.hp <= 0) { setState(f, ST.KO); }
    else { setState(f, ST.KNOCKDOWN); f.stun = TUNE.knockdownFrames; f.knockdowns++; m.events.push({ t: 'knockdown', p: f.id }); }
    m.events.push({ t: 'land', p: f.id, hard: vy < -0.05 });
  }
}

// ------------------------------------------------------------------ hurtboxes and hitboxes
// capsules in fighter-local space: [u0, y0, u1, y1, r]; u is forward
type Cap = [number, number, number, number, number];
const HURT_STAND: Cap[] = [[0, 0.1, 0.02, 0.86, 0.16], [0.02, 0.95, 0.03, 1.38, 0.2], [0.04, 1.58, 0.04, 1.6, 0.13]];
const HURT_CROUCH: Cap[] = [[0, 0.1, 0.06, 0.45, 0.2], [0.1, 0.55, 0.14, 0.9, 0.22], [0.18, 1.04, 0.18, 1.06, 0.13]];
const HURT_AIR: Cap[] = [[0, 0.3, 0.02, 0.9, 0.2], [0.02, 0.95, 0.03, 1.32, 0.2], [0.04, 1.48, 0.04, 1.5, 0.13]];
const HURT_LYING: Cap[] = [[-0.7, 0.14, 0.6, 0.14, 0.16]];
/** a crumple's second part: down on the knees, folding forward (a high passes over the head) */
const HURT_KNEEL: Cap[] = [[0, 0.1, 0.06, 0.5, 0.2], [0.12, 0.6, 0.16, 0.95, 0.22], [0.2, 1.08, 0.2, 1.1, 0.13]];

export function hurtboxes(f: Fighter): Cap[] {
  if (f.st === ST.KNOCKDOWN || f.st === ST.KO) return HURT_LYING;
  if (f.st === ST.CRUMPLE) return f.stF >= TUNE.crumpleKneel ? HURT_KNEEL : HURT_STAND;
  if (f.st === ST.JUMP || f.st === ST.AIR || f.py > 0.2) return HURT_AIR;
  if (f.crouch) return HURT_CROUCH;
  const base = HURT_STAND;
  // the extended limb is part of you: whiff it and it can be hit
  if (f.st === ST.ATTACK && f.move >= 0) {
    const mv = moveOf(f.char, f.move);
    const end = mv.startup + mv.active + Math.floor(mv.recovery * 0.6);
    if (f.moveF >= mv.startup && f.moveF <= end) {
      const [ax, ay] = limbAnchor(mv);
      const tx = ax + (mv.to[0] - ax) * 0.85, ty = ay + (mv.to[1] - ay) * 0.85;
      return [...base, [ax, ay, tx, ty, 0.08]];
    }
  }
  return base;
}

export function limbAnchor(mv: MoveDef): [number, number] {
  return mv.limb === 'handL' || mv.limb === 'handR' ? [0.04, 1.4] : [0.0, 0.92];
}

/** The strike's tip at a given move frame (fighter-local), or null outside the active frames. */
export function hitTip(mv: MoveDef, moveF: number): [number, number] | null {
  if (moveF < mv.startup || moveF > mv.startup + mv.active - 1) return null;
  const t = mv.active > 1 ? (moveF - mv.startup) / (mv.active - 1) : 1;
  return [mv.from[0] + (mv.to[0] - mv.from[0]) * t, mv.from[1] + (mv.to[1] - mv.from[1]) * t];
}

interface PendingHit {
  a: Fighter; d: Fighter; mv: MoveDef; tipU: number; tipY: number; du: number;
  /** a power hitting on its own (a Spark or the storm): where, which way it pushes, and its move */
  at?: { x: number; y: number; z: number; away: number; move: number };
}

function detect(m: Match, a: Fighter, d: Fighter): PendingHit | null {
  if (a.st !== ST.ATTACK || a.move < 0 || a.moveHit) return null;
  const mv = moveOf(a.char, a.move);
  if (mv.projectile || mv.call) return null; // the power does the hitting, not her hand
  const tip = hitTip(mv, a.moveF);
  if (!tip) return null;
  if (d.invul > 0 || d.st === ST.GRABBED || d.st === ST.THROW || d.st === ST.KO) return null;
  const dx = d.px - a.px, dz = d.pz - a.pz;
  const along = dx * a.atkX + dz * a.atkZ;
  const across = dx * a.atkZ - dz * a.atkX;
  const tol = mv.tracking ? TUNE.trackingTol : TUNE.lateralTol;
  if (abs(across) > tol + mv.r) return null;
  if (mv.level === LV.THROW) {
    if (along > mv.to[0] + 0.32 || along < 0) return null;
    const throwable = isGrounded(d) && !d.crouch && d.st !== ST.HITSTUN && d.st !== ST.BLOCKSTUN &&
      d.st !== ST.AIR && d.st !== ST.KNOCKDOWN && d.st !== ST.GETUP && d.st !== ST.JUMP && d.st !== ST.PREJUMP && d.st !== ST.TECH &&
      d.st !== ST.CRUMPLE;
    return throwable ? { a, d, mv, tipU: tip[0], tipY: tip[1], du: along } : null;
  }
  // highs pass over a crouching fighter
  if (mv.level === LV.HIGH && d.crouch && isGrounded(d)) return null;
  // a streak sweeps everything it went through this frame, not only what is ahead of it now
  if (mv.passThrough && d.py < 0.8) {
    const stepLen = mv.advance / mv.active;
    if (along >= -stepLen - 0.25 && along <= 0.3) return { a, d, mv, tipU: tip[0], tipY: tip[1], du: along };
  }
  const [ax, ay] = limbAnchor(mv);
  // defender's capsules in the attacker's frame: the defender faces back toward the attacker
  const dFacesA = (d.facing * m.ax) * -a.atkX + (d.facing * m.az) * -a.atkZ >= 0 ? 1 : -1;
  const yOff = d.py - a.py;
  for (const c of hurtboxes(d)) {
    const u0 = along - c[0] * dFacesA, u1 = along - c[2] * dFacesA;
    const dist2 = segSegDist2(ax, ay, tip[0], tip[1], u0, c[1] + yOff, u1, c[3] + yOff);
    const rr = mv.r + c[4];
    if (dist2 <= rr * rr) return { a, d, mv, tipU: tip[0], tipY: tip[1], du: along };
  }
  return null;
}

function resolveHits(m: Match): void {
  const h0 = detect(m, m.f[0], m.f[1]);
  const h1 = detect(m, m.f[1], m.f[0]);
  // both are decided before either lands, so a trade is symmetric
  if (h0) applyHit(m, h0);
  if (h1) applyHit(m, h1);
}

function applyHit(m: Match, h: PendingHit): void {
  const { a, d, mv } = h;
  const toward = du(m, a, d) >= 0 ? 1 : -1; // +axis direction from attacker to defender
  // a strike that goes straight through flings them back the way the attacker came
  const travel = a.atkX * m.ax + a.atkZ * m.az >= 0 ? 1 : -1;
  const away = h.at ? h.at.away : mv.passThrough ? -travel : toward;
  const back = !h.at && !mv.passThrough && d.facing * du(m, d, a) < 0; // the attacker is behind them
  const iu = Math.min(h.tipU, h.du - 0.14);
  const x = h.at ? h.at.x : a.px + a.atkX * iu, z = h.at ? h.at.z : a.pz + a.atkZ * iu, y = h.at ? h.at.y : a.py + h.tipY;
  const moveIdx = h.at ? h.at.move : a.move;
  const setHit = (v: number) => { if (!h.at) a.moveHit = v; };
  const heavy = mv.weight === 'heavy';

  if (mv.level === LV.THROW) {
    a.moveHit = 1;
    setState(a, ST.THROW); a.grabF = 0; a.vu = 0;
    setState(d, ST.GRABBED); d.grabF = 0; d.vu = 0; d.vw = 0; d.crouch = 0; d.guarding = 0;
    d.buf = 0; d.bufF = 0;
    // pull them in close
    const want = 0.62;
    d.px = a.px + a.facing * m.ax * want; d.pz = a.pz + a.facing * m.az * want;
    a.move = moveIndex(ROSTER[a.char], mv.id);
    m.events.push({ t: 'grab', a: a.id, d: d.id });
    m.hitstop = Math.max(m.hitstop, mv.hitstop);
    return;
  }

  const fullCharge = mv.chargeable && a.chargeF >= TUNE.chargeFull;
  const lvl = mv.level;
  const grounded = isGrounded(d);
  const guardOK = grounded && (d.st === ST.IDLE || d.st === ST.WALK || d.st === ST.CROUCH || d.st === ST.BLOCKSTUN || d.st === ST.LAND && d.stF >= TUNE.landRec);
  const blocked = guardOK && (
    (d.guarding === 1 && (lvl === LV.HIGH || lvl === LV.MID || lvl === LV.OVERHEAD)) ||
    (d.guarding === 2 && lvl === LV.LOW)
  );

  if (blocked) {
    setHit(2);
    if (d.guardF < TUNE.perfectWindow) {
      // a Perfect Guard: timed, not held. Nothing gets through, the shield and the Light come back a little, and the
      // attacker's advantage is cut short, so the turn is theirs
      const crouched = d.guarding === 2;
      d.guard = Math.min(TUNE.guardMax, d.guard + TUNE.perfectShield);
      d.meter = Math.min(TUNE.meterMax, d.meter + TUNE.perfectMeter);
      setState(d, ST.BLOCKSTUN); d.stun = Math.max(1, mv.blockstun - TUNE.perfectStun); d.crouch = crouched ? 1 : 0;
      d.guarding = crouched ? 2 : 1;
      d.vu = away * mv.pushBlock * (1 - TUNE.stunDecay);
      d.guardF = TUNE.perfectWindow; // the next hit of a string needs a fresh press
      m.hitstop = Math.max(m.hitstop, TUNE.perfectStop);
      m.events.push({ t: 'block', a: a.id, d: d.id, move: moveIdx, level: lvl, x, y, z, power: heavy ? 0.7 : 0.35, perfect: true });
      return;
    }
    d.sinceBlock = 0;
    d.hp = Math.max(1, d.hp - mv.chip);
    d.guard -= mv.guardDmg + (fullCharge ? 999 : 0);
    a.meter = Math.min(TUNE.meterMax, a.meter + mv.guardDmg * TUNE.meterBlockA * (mv.meterCost ? 0 : 1));
    d.meter = Math.min(TUNE.meterMax, d.meter + mv.guardDmg * TUNE.meterBlockD);
    if (d.guard <= 0) {
      d.guard = TUNE.guardAfterBreak;
      setState(d, ST.GUARDBREAK); d.stun = TUNE.guardBreakFrames; d.guarding = 0; d.crouch = 0;
      d.vu = away * 0.06;
      m.events.push({ t: 'guardbreak', p: d.id, x, y, z });
      m.hitstop = Math.max(m.hitstop, 12);
      return;
    }
    const crouched = d.guarding === 2;
    setState(d, ST.BLOCKSTUN); d.stun = mv.blockstun; d.crouch = crouched ? 1 : 0;
    d.guarding = crouched ? 2 : 1;
    d.vu = away * mv.pushBlock * (1 - TUNE.stunDecay);
    m.hitstop = Math.max(m.hitstop, Math.max(4, mv.hitstop - 3));
    m.events.push({ t: 'block', a: a.id, d: d.id, move: moveIdx, level: lvl, x, y, z, power: heavy ? 0.7 : 0.35, perfect: false });
    return;
  }

  // it lands
  setHit(1);
  // what they were doing: starting a strike (a counter), or recovering from one that whiffed or was blocked (a punish)
  const dMv = !h.at && d.st === ST.ATTACK && d.move >= 0 ? moveOf(d.char, d.move) : null;
  const counter = !!dMv && d.moveF < dMv.startup;
  const punish = !!dMv && d.moveF >= dMv.startup + dMv.active;
  const comboing = d.st === ST.HITSTUN || d.st === ST.AIR || d.st === ST.GUARDBREAK || d.st === ST.CRUMPLE;
  if (!comboing) { d.comboHits = 0; d.comboDmg = 0; d.juggle = 0; }
  const scale = d.comboHits === 0 ? 1 : Math.max(TUNE.comboFloor, 1 - TUNE.comboScale * d.comboHits);
  let dmg = mv.damage * a.dmgMul * scale * (counter ? TUNE.counterDamage : punish ? TUNE.punishDamage : 1) * (back ? TUNE.backHit : 1);
  dmg = Math.floor(dmg + 0.5);
  d.hp = Math.max(0, d.hp - dmg);
  d.comboHits++; d.comboDmg += dmg;
  d.lastHitBy = moveIdx; d.hitDir = away;
  if (!mv.meterCost) a.meter = Math.min(TUNE.meterMax, a.meter + dmg * TUNE.meterHit);
  d.meter = Math.min(TUNE.meterMax, d.meter + dmg * TUNE.meterHurt);
  d.crouch = 0; d.guarding = 0; d.buf = 0; d.bufF = 0;
  const ko = d.hp <= 0;
  const airborne = !grounded || d.st === ST.AIR;
  let launch = false, kd = false, crumple = false;
  if (ko) {
    setState(d, ST.AIR);
    d.vy = Math.max(0.085, mv.launchVy ?? 0); d.vu = away * 0.07; d.py = Math.max(d.py, 0.01);
    launch = true;
  } else if (mv.launchVy && !airborne) {
    setState(d, ST.AIR);
    d.vy = mv.launchVy; d.vu = away * 0.012; d.py = 0.01; d.juggle = 1;
    launch = true;
  } else if (airborne) {
    // juggle: each hit pops them less, and gravity grows, so every combo ends
    setState(d, ST.AIR);
    d.juggle++;
    d.vy = Math.max(0.03, 0.078 - 0.01 * d.juggle);
    d.vu = away * (0.012 + mv.pushHit * 0.03);
    d.py = Math.max(d.py, 0.01);
    launch = true;
  } else if (mv.knockdown) {
    setState(d, ST.AIR);
    // a sweep takes the legs from under them, and a blow from above drives them down: both a short, low drop where
    // they stood, not a launch
    const swept = lvl === LV.LOW, slam = lvl === LV.OVERHEAD;
    d.vy = swept ? TUNE.sweptVy : slam ? TUNE.slamVy : 0.062;
    d.vu = away * (swept ? TUNE.sweptVu : slam ? TUNE.slamVu : 0.045); d.py = 0.01; d.juggle = 2;
    kd = true;
  } else if ((counter || punish) && heavy && mv.kind !== 'super') {
    // a heavy read: they stagger and fold, hittable all the way down (once a combo: they were attacking, so it's a
    // fresh combo by definition, and a crumpled fighter is never attacking)
    setState(d, ST.CRUMPLE);
    d.stun = TUNE.crumpleFrames;
    d.vu = away * mv.pushHit * TUNE.crumplePush * (1 - TUNE.stunDecay); // they fold where they stand: close enough to follow up
    crumple = true;
  } else {
    setState(d, ST.HITSTUN);
    d.stun = mv.hitstun + (counter ? TUNE.counterStun : punish ? TUNE.punishStun : 0);
    d.vu = away * mv.pushHit * (1 - TUNE.stunDecay);
  }
  const read = counter || punish;
  const power = Math.min(1, (heavy ? 0.75 : 0.42) + (read ? 0.15 : 0) + (launch || kd || crumple ? 0.15 : 0) + (ko ? 0.4 : 0));
  m.hitstop = Math.max(m.hitstop, mv.hitstop + (read ? 2 : 0) + (crumple ? 2 : 0) + (ko ? 6 : 0));
  m.events.push({ t: 'hit', a: a.id, d: d.id, move: moveIdx, level: lvl, dmg, counter, back, x, y, z, power, launch, kd, ko, combo: d.comboHits, punish, crumple });
}

// ------------------------------------------------------------------ Light powers: the Spark and the storm
function throwSpark(m: Match, f: Fighter, move: number): void {
  // a super's shot takes the place of one already in flight (that one goes out)
  if (f.sparkF > 0) m.events.push({ t: 'sparkEnd', p: f.id, x: f.sparkX, z: f.sparkZ, how: 'fizzle' });
  f.sparkMove = move;
  f.sparkF = shotOf(moveOf(f.char, move)).life;
  f.sparkDX = f.atkX; f.sparkDZ = f.atkZ;
  f.sparkX = f.px + f.atkX * 0.55; f.sparkZ = f.pz + f.atkZ * 0.55;
  m.events.push({ t: 'spark', p: f.id, x: f.sparkX, z: f.sparkZ, dx: f.sparkDX, dz: f.sparkDZ, move });
}

function callStorm(m: Match, f: Fighter, o: Fighter, move: number): void {
  // the ring lands where they stand now; the lightning follows the ring, not them
  f.stormMove = move;
  f.stormF = ringOf(moveOf(f.char, move)).delay;
  f.stormX = o.px; f.stormZ = o.pz;
  m.events.push({ t: 'storm', p: f.id, x: f.stormX, z: f.stormZ, move });
}

const powerHittable = (d: Fighter) => d.invul === 0 && d.st !== ST.GRABBED && d.st !== ST.THROW && d.st !== ST.KO &&
  d.st !== ST.KNOCKDOWN && d.st !== ST.GETUP;

function powersStep(m: Match): void {
  const [f0, f1] = m.f;
  // two shots that meet put each other out (one that pierces goes on through the other)
  if (f0.sparkF > 0 && f1.sparkF > 0) {
    const s0 = shotOf(moveOf(f0.char, f0.sparkMove)), s1 = shotOf(moveOf(f1.char, f1.sparkMove));
    const dx = f1.sparkX - f0.sparkX, dz = f1.sparkZ - f0.sparkZ;
    if (dx * dx + dz * dz < (s0.r + s1.r) ** 2) {
      for (const [f, own, other] of [[f0, s0, s1], [f1, s1, s0]] as const) {
        if (own.pierce && !other.pierce) continue;
        m.events.push({ t: 'sparkEnd', p: f.id, x: f.sparkX, z: f.sparkZ, how: 'clash' }); f.sparkF = 0;
      }
    }
  }
  for (let i = 0; i < 2; i++) {
    const a = m.f[i], d = m.f[1 - i];
    if (a.sparkF > 0) {
      const shot = shotOf(moveOf(a.char, a.sparkMove));
      a.sparkF--;
      a.sparkX += a.sparkDX * shot.v; a.sparkZ += a.sparkDZ * shot.v;
      const dx = d.px - a.sparkX, dz = d.pz - a.sparkZ;
      const along = dx * a.sparkDX + dz * a.sparkDZ, across = dx * a.sparkDZ - dz * a.sparkDX;
      // its reach along its path, and back over any of this frame's flight it would otherwise have jumped over
      const reach = shot.r + 0.18, behind = reach + Math.max(0, shot.v - 2 * reach);
      // it flies at chest height: a jump clears it (high enough, for the faster ones)
      if (along < reach && along > -behind && abs(across) < 0.45 && d.py < shot.clear && powerHittable(d)) {
        const mv = moveOf(a.char, a.sparkMove);
        const away = a.sparkDX * m.ax + a.sparkDZ * m.az >= 0 ? 1 : -1;
        const before = m.events.length;
        applyHit(m, { a, d, mv, tipU: 0, tipY: 0, du: 0, at: { x: a.sparkX, y: 1.25 + d.py, z: a.sparkZ, away, move: a.sparkMove } });
        const blocked = m.events.slice(before).some((e) => e.t === 'block' || e.t === 'guardbreak');
        m.events.push({ t: 'sparkEnd', p: a.id, x: a.sparkX, z: a.sparkZ, how: blocked ? 'block' : 'hit' });
        a.sparkF = 0;
      } else if (a.sparkF === 0) m.events.push({ t: 'sparkEnd', p: a.id, x: a.sparkX, z: a.sparkZ, how: 'fizzle' });
    }
    if (a.stormF > 0) {
      a.stormF--;
      if (a.stormF === 0) {
        const ring = ringOf(moveOf(a.char, a.stormMove));
        const dx = d.px - a.stormX, dz = d.pz - a.stormZ;
        const inRing = dx * dx + dz * dz < ring.r * ring.r && d.py < 1.4 && powerHittable(d);
        m.events.push({ t: 'stormStrike', p: a.id, x: a.stormX, z: a.stormZ, hit: inRing });
        if (inRing) {
          const away = du(m, a, d) >= 0 ? 1 : -1;
          applyHit(m, { a, d, mv: moveOf(a.char, a.stormMove), tipU: 0, tipY: 0, du: 0, at: { x: d.px, y: 1.2 + d.py, z: d.pz, away, move: a.stormMove } });
        }
      }
    }
  }
}

// ------------------------------------------------------------------ throws
function throwStep(m: Match, a: Fighter, d: Fighter): void {
  if (a.st !== ST.THROW || d.st !== ST.GRABBED) {
    if (a.st === ST.THROW) {
      a.grabF++;
      if (a.grabF > 56) setState(a, ST.IDLE);
    }
    return;
  }
  const mv = moveOf(a.char, a.move);
  a.grabF++; d.grabF++;
  // break: the same gesture (a swipe back toward yourself) inside the window
  if (d.bufF > 0 && d.grabF <= (mv.breakWindow ?? 14)) {
    const c = decodeStrike(d.buf);
    if (c.kind === SK.GRAB || (c.kind === SK.HORIZ && c.dir !== d.facing)) {
      d.buf = 0; d.bufF = 0;
      setState(a, ST.TECH); a.stun = 18; a.vu = -a.facing * 0.075 * (1 - TUNE.stunDecay) * 5;
      setState(d, ST.TECH); d.stun = 18; d.vu = -d.facing * 0.075 * (1 - TUNE.stunDecay) * 5;
      a.move = -1;
      m.hitstop = 8;
      m.events.push({ t: 'tech', a: a.id, d: d.id, x: (a.px + d.px) / 2, y: 1.2, z: (a.pz + d.pz) / 2 });
      return;
    }
  }
  const tf = mv.throwFrames ?? 40;
  if (d.grabF >= tf) {
    const dmg = Math.floor(mv.damage * (d.comboHits ? 0.6 : 1));
    d.hp = Math.max(0, d.hp - dmg);
    a.meter = Math.min(TUNE.meterMax, a.meter + dmg * TUNE.meterHit);
    const away = du(m, a, d) >= 0 ? 1 : -1;
    setState(d, ST.AIR); d.vy = 0.07; d.vu = away * 0.06; d.py = 0.01; d.juggle = 3;
    d.comboHits = 1; d.comboDmg = dmg; d.lastHitBy = a.move; d.hitDir = away;
    a.grabF = tf; // THROW lingers in throwStep's first branch as recovery
    m.hitstop = 10;
    m.events.push({ t: 'throw', a: a.id, d: d.id, dmg, x: d.px, y: 1.1, z: d.pz });
    if (d.hp <= 0) m.events.push({ t: 'hit', a: a.id, d: d.id, move: a.move, level: LV.THROW, dmg, counter: false, back: false, x: d.px, y: 1.1, z: d.pz, power: 1, launch: true, kd: false, ko: true, combo: 1, punish: false, crumple: false });
  }
}

// ------------------------------------------------------------------ rounds
function roundLogic(m: Match): void {
  const [a, b] = m.f;
  if (m.phase === PH.FIGHT) {
    if (m.cfg.training) {
      // health and Light refill whenever a fighter is standing free: practice the powers and the routes, not the grind
      for (const f of m.f) if (f.st === ST.IDLE && f.comboHits === 0) { f.hp = ROSTER[f.char].hp; f.meter = TUNE.meterMax; }
      return;
    }
    m.timer--;
    const koA = a.hp <= 0, koB = b.hp <= 0;
    if (koA || koB || m.timer <= 0) {
      let w: number;
      if (koA && koB) w = 2;
      else if (koA) w = 1;
      else if (koB) w = 0;
      else {
        const ra = a.hp / ROSTER[a.char].hp, rb = b.hp / ROSTER[b.char].hp;
        w = ra > rb ? 0 : rb > ra ? 1 : 2;
        m.events.push({ t: 'timeup' });
      }
      m.roundWinner = w;
      if (w === 0 || w === 2) m.wins[0]++;
      if (w === 1 || w === 2) m.wins[1]++;
      if (koA) m.events.push({ t: 'ko', p: 0, x: a.px, y: 1, z: a.pz });
      if (koB) m.events.push({ t: 'ko', p: 1, x: b.px, y: 1, z: b.pz });
      m.phase = PH.KO; m.phaseF = 0;
      m.slowmo = koA || koB ? 54 : 0;
      const perfect = w < 2 && m.f[w].hp >= ROSTER[m.f[w].char].hp;
      m.events.push({ t: 'roundEnd', winner: w, perfect });
    }
    return;
  }
  if (m.phase === PH.KO) {
    m.phaseF++;
    if (m.phaseF === 70 && m.roundWinner < 2) {
      const w = m.f[m.roundWinner];
      if (w.hp > 0 && (w.st === ST.IDLE || w.st === ST.WALK || w.st === ST.CROUCH)) setState(w, ST.WIN);
    }
    if (m.phaseF >= TUNE.koFrames) {
      const need = m.cfg.roundsToWin;
      if (m.wins[0] >= need || m.wins[1] >= need) {
        m.phase = PH.MATCH_END; m.phaseF = 0;
        m.winner = m.wins[0] >= need && m.wins[1] >= need ? 2 : m.wins[0] >= need ? 0 : 1;
        m.events.push({ t: 'matchEnd', winner: m.winner });
      } else {
        m.round++;
        resetRound(m);
      }
    }
  }
}

export { ST, PH } from './types';
