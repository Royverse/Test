// SKYBREAK's simulation: two fighters in the open sky over the lake, fixed 60 Hz, deterministic, no three.js and no DOM.
// Positions are each fighter's chest. Everything that happens is written to m.events for the renderer and the sound.
//
// The loop of it (docs/SKYBREAK.md):
//  - locked on: each fighter faces the other (turning at a limited rate, so a vanish can get behind); the body thumb
//    strafes round them and climbs or sinks, and flicks dash in, out or sideways
//  - the rush flies in from up to 12 m and strings five hits; any swipe in a rush finishes it with a smash that blasts
//    them away (toward / away), up, or down into the water; a tap while they fly chases them (twice a combo)
//  - a hit that sends someone into a spire or the water is a crash: more damage, and a bounce
//  - a vanish slips a blow if it is timed (an Afterimage: you reappear behind them); a Perfect Guard throws them off
//  - Light (three cells) pays for blasts, the special, the Burst (out of a combo, or a charge that shrugs off hits) and
//    the beam; two beams that meet clash, and the one who taps faster pushes theirs through
import { rand } from '../sim/rng';
import { POWER, SK, decodeStrike } from '../sim/types';
import { SKY, SKY_MOVES, SPIRES, sky, skyDef, skyTotal, type SkyMove } from './moves';
import { NO_SKY, SACT, SPH, SST, type SkyConfig, type SkyFighter, type SkyInput, type SkyMatch, type SkyEvent, type Shot } from './types';

export function defaultSkyConfig(seed: number, chars: [number, number] = [0, 1]): SkyConfig {
  return { chars, roundFrames: SKY.roundFrames, roundsToWin: 2, introFrames: 110, seed };
}

function newFighter(id: number, char: number): SkyFighter {
  const s = id === 0 ? -1 : 1;
  return {
    id, char, x: s * 7, y: 9, z: 0, vx: 0, vy: 0, vz: 0, fx: -s, fz: 0,
    hp: skyDef(char).hp, light: SKY.cell, edge: 100, st: SST.FLY, stF: 0, move: -1, moveF: 0, moveHit: 0, closeF: 0,
    stun: 0, invul: 0, armor: 0, guarding: 0, guardF: 0, combo: 0, comboDmg: 0, chases: 0,
    dashX: 0, dashY: 0, dashZ: 0, tumbleV: 0, lastHitBy: -1, vanishSide: 1, afterimage: 0,
    beamX: 0, beamY: 0, beamZ: 0, beamDX: 0, beamDY: 0, beamDZ: 0, beamLen: 0, beamHit: 0,
    trapF: 0, holdF: 0, clashTaps: 0, intent: 0, intentF: 0, pendBurst: 0, pendAct: 0, stats: 0, maxCombo: 0,
  };
}

export function createSkyMatch(cfg: SkyConfig): SkyMatch {
  return {
    frame: 0, rng: { s: cfg.seed | 0 || 1 }, f: [newFighter(0, cfg.chars[0]), newFighter(1, cfg.chars[1])], shots: [],
    phase: SPH.INTRO, phaseF: 0, round: 1, wins: [0, 0], timer: cfg.roundFrames, hitstop: 0, slowmo: 0, winner: -1, roundWinner: -1,
    clashF: 0, clashPush: 0, cfg, events: [{ t: 'round', n: 1 }],
  };
}

// ---------------------------------------------------------------- small vector helpers (no trig in the sim)
const len3 = (x: number, y: number, z: number) => Math.sqrt(x * x + y * y + z * z);
const clampN = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
function dist(a: SkyFighter, b: SkyFighter): number { return len3(b.x - a.x, b.y - a.y, b.z - a.z); }
/** unit vector from a to b (falls back to a's facing when they share a point) */
function dirTo(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }, out: number[]): number[] {
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, l = len3(dx, dy, dz);
  if (l < 1e-6) { out[0] = 1; out[1] = 0; out[2] = 0; return out; }
  out[0] = dx / l; out[1] = dy / l; out[2] = dz / l; return out;
}
const _d = [0, 0, 0], _e = [0, 0, 0];

const mv = (i: number): SkyMove => SKY_MOVES[i];
const isMelee = (k: SkyMove) => k.kind === 'rush' || k.kind === 'smash' || k.kind === 'throw' || k.kind === 'chase' || k.kind === 'burst' || k.id === 'comet';
/** states in which nothing can touch them */
function untouchable(f: SkyFighter): boolean {
  return f.invul > 0 || f.st === SST.KO || f.st === SST.RECOVER || f.st === SST.BURST || (f.st === SST.VANISH && f.stF < SKY.vanishInvul);
}
const canAct = (f: SkyFighter) => f.st === SST.FLY || f.st === SST.CHARGE || (f.st === SST.DASH && f.stF >= 3);
const hurt = (f: SkyFighter) => f.st === SST.HITSTUN || f.st === SST.TUMBLE || f.st === SST.BLOCKSTUN || f.st === SST.TRAPPED || f.st === SST.GUARDBREAK || f.st === SST.THROWN;

function setSt(f: SkyFighter, st: number): void { f.st = st; f.stF = 0; }
function toFly(m: SkyMatch, f: SkyFighter): void {
  setSt(f, SST.FLY); f.move = -1; f.moveF = 0; f.moveHit = 0; f.armor = 0; f.closeF = 0;
  if (f.combo) { f.combo = 0; f.comboDmg = 0; m.f[1 - f.id].chases = 0; }
}

function addLight(m: SkyMatch, f: SkyFighter, n: number): void {
  const before = Math.floor(f.light / SKY.cell);
  f.light = clampN(f.light + n, 0, SKY.lightMax);
  const after = Math.floor(f.light / SKY.cell);
  if (after > before) m.events.push({ t: 'cell', p: f.id, cells: after });
}

// ---------------------------------------------------------------- starting things
function startMove(m: SkyMatch, f: SkyFighter, id: string): void {
  const i = sky(id), k = mv(i);
  setSt(f, SST.ATTACK); f.move = i; f.moveF = 0; f.moveHit = 0; f.closeF = 0; f.armor = k.kind === 'burst' ? 1 : 0;
  f.guarding = 0;
  if (k.cost) f.light -= k.cost;
  m.events.push({ t: 'start', p: f.id, move: i });
  if (k.kind === 'beam') m.events.push({ t: 'beamCharge', p: f.id });
}

/** what a swipe (or a button) asks for, in the open */
function strikeFor(f: SkyFighter, o: SkyFighter, cmd: number): string | null {
  const c = decodeStrike(cmd);
  const def = skyDef(f.char);
  switch (c.kind) {
    case SK.TAP: return 'rush1';
    case SK.HORIZ: return 'blastaway';
    case SK.UP: return 'launcher';
    case SK.DOWN: return 'spike';
    case SK.HOOK: return 'crusher';
    case SK.GRAB: return dist(f, o) < 3 ? 'throw' : 'blastaway';
    case SK.SUPER:
      if (c.speed === POWER.SPARK) return f.light >= (mv(sky('blast')).cost ?? 0) ? 'blast' : null;
      if (c.speed === POWER.STORM) return f.light >= 100 ? def.special : null;
      return f.light >= 300 ? def.beam : null;
  }
  return null;
}

function tryVanish(m: SkyMatch, f: SkyFighter, o: SkyFighter): boolean {
  if (f.edge < SKY.vanishCost) return false;
  if (!(canAct(f) || f.st === SST.BLOCKSTUN || f.st === SST.DASH)) return false;
  f.edge -= SKY.vanishCost;
  setSt(f, SST.VANISH); f.afterimage = 0; f.guarding = 0; f.move = -1;
  f.vanishSide = rand(m.rng) < 0.5 ? -1 : 1;
  m.events.push({ t: 'vanish', p: f.id, x: f.x, y: f.y, z: f.z, after: false });
  void o;
  return true;
}

function tryBurst(m: SkyMatch, f: SkyFighter, o: SkyFighter): boolean {
  if (f.light < SKY.burstCost) return false;
  if (hurt(f)) {
    // out of a combo: untouchable, and a shockwave throws them off
    f.light -= SKY.burstCost;
    setSt(f, SST.BURST); f.stun = 0; f.trapF = 0; f.vx *= 0.2; f.vy *= 0.2; f.vz *= 0.2;
    m.events.push({ t: 'burst', p: f.id, x: f.x, y: f.y, z: f.z, rush: false });
    void o;
    return true;
  }
  if (canAct(f)) { startMove(m, f, 'burstrush'); m.events.push({ t: 'burst', p: f.id, x: f.x, y: f.y, z: f.z, rush: true }); return true; }
  return false;
}

function startChase(m: SkyMatch, f: SkyFighter, o: SkyFighter): void {
  f.chases++;
  setSt(f, SST.VANISH); f.afterimage = 2; f.move = -1; f.guarding = 0;
  m.events.push({ t: 'vanish', p: f.id, x: f.x, y: f.y, z: f.z, after: false });
  m.events.push({ t: 'chase', p: f.id, n: f.chases });
  void o;
}

// ---------------------------------------------------------------- per frame: input to intent
function think(m: SkyMatch, f: SkyFighter, o: SkyFighter, inp: SkyInput): void {
  // (inp may be replaced below by a copy carrying a buffered action)
  // face them (a limited turn: someone who vanishes behind you is behind you for a moment)
  if (f.st !== SST.VANISH && f.st !== SST.KO) {
    dirTo(f, o, _d);
    const hx = _d[0], hz = _d[2], hl = Math.sqrt(hx * hx + hz * hz);
    if (hl > 1e-4) {
      const k = f.st === SST.TUMBLE ? 0.06 : SKY.turn;
      let nx = f.fx + (hx / hl - f.fx) * k, nz = f.fz + (hz / hl - f.fz) * k;
      const nl = Math.sqrt(nx * nx + nz * nz) || 1;
      nx /= nl; nz /= nl; f.fx = nx; f.fz = nz;
    }
  }
  if (f.invul > 0) f.invul--;
  if (f.intentF > 0) { f.intentF--; if (!f.intentF) f.intent = 0; }
  if (inp.strike) { f.intent = inp.strike; f.intentF = 8; }
  addLight(m, f, SKY.passive);
  if (f.st !== SST.VANISH && f.st !== SST.DASH && !f.guarding && f.st !== SST.BLOCKSTUN) f.edge = Math.min(100, f.edge + SKY.edgeRegen);
  if (m.phase !== SPH.FIGHT) return;

  const burst = inp.burst || f.pendBurst > 0, act = inp.act || f.pendAct;
  f.pendBurst = 0; f.pendAct = 0;
  if (act !== inp.act) inp = { ...inp, act };
  if (burst && tryBurst(m, f, o)) return;
  if (inp.act === SACT.VANISH && tryVanish(m, f, o)) return;

  // a tap while they fly from your smash: chase them
  if (f.intent && o.st === SST.TUMBLE && o.stF >= SKY.chaseFrom && o.stF <= SKY.chaseTo && f.chases < SKY.chaseMax && decodeStrike(f.intent).kind === SK.TAP) {
    const fromHit = f.st === SST.ATTACK && f.moveHit === 1;
    if (fromHit || canAct(f)) { f.intent = 0; f.intentF = 0; startChase(m, f, o); return; }
  }

  switch (f.st) {
    case SST.FLY: case SST.CHARGE: case SST.DASH: {
      if (f.st === SST.CHARGE && (!inp.charge || inp.act || f.intent)) { m.events.push({ t: 'charge', p: f.id, on: false }); setSt(f, SST.FLY); }
      if (f.st === SST.FLY && inp.charge && !f.intent) { setSt(f, SST.CHARGE); f.guarding = 0; m.events.push({ t: 'charge', p: f.id, on: true }); return; }
      if (f.intent && canAct(f)) {
        const id = strikeFor(f, o, f.intent);
        f.intent = 0; f.intentF = 0;
        if (id) { if (f.st === SST.CHARGE) m.events.push({ t: 'charge', p: f.id, on: false }); startMove(m, f, id); return; }
      }
      if (f.st !== SST.DASH && inp.act >= SACT.DASH_IN && inp.act <= SACT.DASH_R) {
        dirTo(f, o, _d);
        let x = 0, y = 0, z = 0;
        if (inp.act === SACT.DASH_IN) { x = _d[0]; y = _d[1]; z = _d[2]; }
        else if (inp.act === SACT.DASH_OUT) { x = -_d[0]; y = -_d[1] * 0.5 + 0.15; z = -_d[2]; }
        else { const s = inp.act === SACT.DASH_R ? 1 : -1, hl = Math.sqrt(_d[0] * _d[0] + _d[2] * _d[2]) || 1; x = -_d[2] / hl * s; z = _d[0] / hl * s; }
        const l = len3(x, y, z) || 1;
        f.dashX = x / l; f.dashY = y / l; f.dashZ = z / l;
        setSt(f, SST.DASH); f.guarding = 0;
        m.events.push({ t: 'dash', p: f.id, dir: inp.act });
        return;
      }
      if (f.st === SST.FLY) {
        const want = inp.guard ? 1 : 0;
        if (want && !f.guarding) f.guardF = 0;
        f.guarding = want;
        if (f.guarding) f.guardF++;
      }
      return;
    }
    case SST.ATTACK: {
      const k = mv(f.move);
      if (!f.intent) return;
      const c = decodeStrike(f.intent);
      // the rush string: a tap as one connects throws the next; any swipe finishes it with a smash
      if (k.kind === 'rush' && f.moveHit > 0 && f.moveF >= k.startup) {
        if (c.kind === SK.TAP && k.next) { f.intent = 0; startMove(m, f, k.next); return; }
        if (c.kind !== SK.TAP && c.kind !== SK.SUPER) { const id = strikeFor(f, o, f.intent); f.intent = 0; if (id) startMove(m, f, id); return; }
      }
      // a connected smash or rush cancels into the special or the beam
      if (f.moveHit === 1 && c.kind === SK.SUPER && f.moveF >= k.startup + k.active - 1) {
        const id = strikeFor(f, o, f.intent);
        if (id && id !== 'blast') { f.intent = 0; startMove(m, f, id); }
      }
      return;
    }
    case SST.TUMBLE:
      if (f.stF >= SKY.tumbleMaxF || (f.stF >= SKY.tumbleMinF && (inp.act || inp.guard || Math.abs(inp.mx) > 30 || Math.abs(inp.my) > 30 || inp.strike))) {
        setSt(f, SST.RECOVER); f.invul = SKY.recoverF; f.vx *= 0.3; f.vy *= 0.3; f.vz *= 0.3;
        m.events.push({ t: 'recover', p: f.id });
      }
      return;
    case SST.CLASH:
      if (inp.strike || inp.act) f.clashTaps++;
      return;
  }
}

// ---------------------------------------------------------------- per frame: movement and moves
function fly(f: SkyFighter, o: SkyFighter, inp: SkyInput, speedK: number): void {
  // the stick works in the lock's own frame: across is round them, up is up, and in or out only by a dash
  const ux0 = o.x - f.x, uz0 = o.z - f.z, hl = Math.sqrt(ux0 * ux0 + uz0 * uz0) || 1e-3;
  const ux = ux0 / hl, uz = uz0 / hl; // toward them, on the floor plane
  const rx = -uz, rz = ux; // screen right, round them
  const def = skyDef(f.char);
  const sp = SKY.fly * def.fly * speedK;
  const d = dist(f, o);
  // circling close is an arc you can follow: the strafe's turn round them is capped (orbitMax)
  const wt = (inp.mx / 100) * Math.min(sp, SKY.orbitMax * hl);
  const wy = (inp.my / 100) * SKY.climb * def.fly * speedK;
  // two chests that end up close drift apart to give each other room
  const wr = d < SKY.space ? -SKY.spaceV * (SKY.space - d) / (SKY.space - SKY.minRange * 0.9) : 0;
  // the velocity in the lock's frame; a strafe's momentum turns with the bearing (it bends in by v^2/r), so
  // circling holds the distance you chose instead of drifting off at a tangent
  let vr = f.vx * ux + f.vz * uz, vt = f.vx * rx + f.vz * rz, vy = f.vy;
  vr += (vt * vt) / hl;
  // weight (Swink): quick to answer the stick, slow to let go, slower still to turn back on yourself
  const k = (w: number, v: number) => (Math.abs(w) < 1e-4 ? SKY.accelDown : w * v < 0 ? SKY.accelTurn : Math.abs(w) >= Math.abs(v) ? SKY.accelUp : SKY.accelDown * 1.6);
  vr += (wr - vr) * k(wr, vr);
  vt += (wt - vt) * k(wt, vt);
  vy += (wy - vy) * k(wy, vy);
  f.vx = ux * vr + rx * vt; f.vz = uz * vr + rz * vt; f.vy = vy;
}

/** a dash's speed over its frames, 0..1 of the peak: a launch, a hold, then an ease-out into a glide that flight
 * takes over from (the momentum carries into the next move instead of stopping dead) */
export function dashCurve(stF: number): number {
  const t = stF / SKY.dashF;
  if (t < 0.12) return 0.55 + 0.45 * (t / 0.12);
  if (t < 0.5) return 1;
  const u = Math.min(1, (t - 0.5) / 0.5);
  return 0.22 + 0.78 * (1 - u) * (1 - u);
}

function homeTo(f: SkyFighter, o: SkyFighter, speed: number, stopAt: number): boolean {
  const d = dist(f, o);
  if (d <= stopAt) { f.vx *= 0.5; f.vy *= 0.5; f.vz *= 0.5; return true; }
  dirTo(f, o, _d);
  const s = Math.min(speed, d - stopAt);
  f.vx = _d[0] * s; f.vy = _d[1] * s; f.vz = _d[2] * s;
  return false;
}

interface PendingHit { a: SkyFighter; d: SkyFighter; move: number; back: boolean; last: boolean }

function attackStep(m: SkyMatch, f: SkyFighter, o: SkyFighter, hits: PendingHit[]): void {
  const k = mv(f.move);
  // out of reach: fly in first (the rush's reach is the whole sky, nearly)
  if (f.moveF === 0) {
    const d = dist(f, o);
    if (k.close && d > k.reach * 0.85 && f.closeF < (k.closeMax ?? 0) && o.st !== SST.VANISH) {
      if (f.closeF === 0) m.events.push({ t: 'close', p: f.id });
      f.closeF++;
      // a launch that builds over a few frames, then a brake into the blow, so the arrival reads before the strike
      const stopAt = Math.max(SKY.minRange + 0.05, k.reach * SKY.strikeAt);
      const sp = Math.min(k.close * Math.min(1, (f.closeF + 1) / 4), 0.1 + (d - stopAt) * 0.5);
      homeTo(f, o, sp, stopAt);
      return;
    }
    f.moveF = 1;
  } else f.moveF++;
  const mf = f.moveF, end = k.startup + k.active - 1;
  if (mf < k.startup) {
    // tracking through the startup, so a blow comes from where they are
    if (k.kind !== 'beam' && k.kind !== 'blast' && k.id !== 'cage') homeTo(f, o, 0.22, Math.max(SKY.minRange + 0.05, k.reach * SKY.strikeAt));
    else { f.vx *= 0.8; f.vy *= 0.8; f.vz *= 0.8; }
  }
  if (k.kind === 'blast' || k.id === 'cage') {
    if (mf === k.startup) spawnShot(m, f, o, k.id === 'cage' ? 1 : 0);
  } else if (k.kind === 'beam') beamStep(m, f, o, k);
  else if (mf >= k.startup && mf <= end) {
    if (k.id === 'comet') homeTo(f, o, 0.7, SKY.minRange + 0.1);
    else if (k.kind === 'burst') homeTo(f, o, 0.5, SKY.minRange + 0.1);
    const multi = k.every ?? 0;
    const due = multi ? (mf - k.startup) % multi === 0 : f.moveHit === 0;
    if (due && !(f.moveHit === 2 && !multi) && dist(f, o) <= k.reach + 0.25 && !untouchable(o)) {
      dirTo(o, f, _d);
      const back = _d[0] * o.fx + _d[2] * o.fz < -0.25;
      const last = !multi || mf + multi > end;
      hits.push({ a: f, d: o, move: f.move, back, last });
    } else if (due && o.st === SST.VANISH && o.stF <= 9 && dist(f, o) <= k.reach + 0.6 && isMelee(k) && o.afterimage === 0) {
      // the blow went through where they were: their vanish slipped it
      o.afterimage = 1;
    }
  }
  if (mf === end && f.moveHit === 0 && k.kind !== 'blast' && k.id !== 'cage' && k.kind !== 'beam') m.events.push({ t: 'whiff', p: f.id, move: f.move });
  if (mf > end) { f.vx *= 0.85; f.vy *= 0.85; f.vz *= 0.85; f.armor = 0; }
  if (mf >= skyTotal(k) && f.st === SST.ATTACK) toFly(m, f);
}

function spawnShot(m: SkyMatch, f: SkyFighter, o: SkyFighter, kind: number): void {
  let n = 0;
  for (const s of m.shots) if (s.owner === f.id) n++;
  if (n >= 4) return;
  dirTo(f, o, _d);
  const v = kind === 1 ? SKY.cageV : SKY.shotV;
  // a blast leaves from a hand: offset a little to the side the shots alternate
  const side = (m.frame & 1) ? 0.35 : -0.35, hl = Math.sqrt(_d[0] * _d[0] + _d[2] * _d[2]) || 1;
  const x = f.x + _d[0] * 0.6 - _d[2] / hl * side, y = f.y + 0.05, z = f.z + _d[2] * 0.6 + _d[0] / hl * side;
  m.shots.push({ owner: f.id, kind, x, y, z, vx: _d[0] * v, vy: _d[1] * v, vz: _d[2] * v, life: kind === 1 ? SKY.cageLife : SKY.shotLife });
  m.events.push({ t: 'shot', p: f.id, kind, x, y, z });
}

function beamStep(m: SkyMatch, f: SkyFighter, o: SkyFighter, k: SkyMove): void {
  const mf = f.moveF, end = k.startup + k.active - 1;
  f.vx *= 0.7; f.vy *= 0.7; f.vz *= 0.7;
  if (mf === k.startup) {
    dirTo(f, o, _d);
    f.beamX = f.x + _d[0] * 0.5; f.beamY = f.y + _d[1] * 0.5; f.beamZ = f.z + _d[2] * 0.5;
    f.beamDX = _d[0]; f.beamDY = _d[1]; f.beamDZ = _d[2]; f.beamLen = 0;
    m.events.push({ t: 'beamFire', p: f.id, x: f.beamX, y: f.beamY, z: f.beamZ, dx: f.beamDX, dy: f.beamDY, dz: f.beamDZ });
  }
  if (mf < k.startup || mf > end) { if (mf === end + 1) { f.beamLen = 0; m.events.push({ t: 'beamEnd', p: f.id }); } return; }
  if (f.moveHit) return; // it found them: it stays on them while it pours in (o.beamHit)
  // it bends toward them a little early on, then holds its line
  if (mf - k.startup < 24) {
    dirTo({ x: f.beamX, y: f.beamY, z: f.beamZ }, o, _e);
    let dx = f.beamDX + (_e[0] - f.beamDX) * SKY.beamTrack, dy = f.beamDY + (_e[1] - f.beamDY) * SKY.beamTrack, dz = f.beamDZ + (_e[2] - f.beamDZ) * SKY.beamTrack;
    const l = len3(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l;
    f.beamDX = dx; f.beamDY = dy; f.beamDZ = dz;
  }
  f.beamLen = Math.min(f.beamLen + SKY.beamV, SKY.arenaR * 2);
  // does the line pass through them?
  const px = o.x - f.beamX, py = o.y - f.beamY, pz = o.z - f.beamZ;
  const t = clampN(px * f.beamDX + py * f.beamDY + pz * f.beamDZ, 0, f.beamLen);
  const cx = f.beamX + f.beamDX * t - o.x, cy = f.beamY + f.beamDY * t - o.y, cz = f.beamZ + f.beamDZ * t - o.z;
  if (len3(cx, cy, cz) < k.reach + 0.35 && !untouchable(o) && o.st !== SST.CLASH) {
    f.moveHit = 1;
    f.beamLen = t;
    const blocked = o.guarding > 0 && (o.st === SST.FLY || o.st === SST.BLOCKSTUN) && ((f.x - o.x) * o.fx + (f.z - o.z) * o.fz) > 0;
    o.beamHit = SKY.beamTicks * SKY.beamEvery * (blocked ? -1 : 1);
    o.lastHitBy = f.move;
    if (blocked) { setSt(o, SST.BLOCKSTUN); o.stun = k.blockstun; }
    else { setSt(o, SST.HITSTUN); o.stun = SKY.beamTicks * SKY.beamEvery + 6; o.guarding = 0; }
  }
}

/** the beam pouring into them, tick by tick; on the last, they're blown away down its line */
function beamDamage(m: SkyMatch, a: SkyFighter, d: SkyFighter): void {
  if (!d.beamHit) return;
  const blocked = d.beamHit < 0;
  const left = Math.abs(d.beamHit) - 1;
  d.beamHit = blocked ? -left : left;
  if (a.move < 0 || mv(a.move).kind !== 'beam') { d.beamHit = 0; return; }
  const k = mv(a.move);
  d.vx = a.beamDX * 0.12; d.vy = a.beamDY * 0.12; d.vz = a.beamDZ * 0.12;
  if (left % SKY.beamEvery !== 0) return;
  const per = k.dmg * skyDef(a.char).dmg / SKY.beamTicks;
  const dmg = blocked ? per * 0.25 : per * scaleOf(d);
  if (blocked) d.hp = Math.max(1, d.hp - dmg); else d.hp -= dmg;
  d.comboDmg += dmg;
  const final = left === 0;
  if (!blocked && final) { d.combo++; a.stats++; }
  m.events.push(blocked
    ? { t: 'block', a: a.id, d: d.id, move: a.move, x: d.x, y: d.y, z: d.z, power: 0.5, perfect: false }
    : { t: 'hit', a: a.id, d: d.id, move: a.move, dmg, x: d.x, y: d.y, z: d.z, power: final ? 1 : 0.45, combo: d.combo, back: false, ko: d.hp <= 0, launch: final });
  if (d.hp <= 0) { ko(m, d, a); return; }
  if (final) {
    d.beamHit = 0;
    if (blocked) { setSt(d, SST.BLOCKSTUN); d.stun = 16; d.edge = Math.max(0, d.edge - k.edge); }
    else launch(m, d, a.beamDX, a.beamDY + 0.15, a.beamDZ, k.launchV ?? 1.4);
    m.hitstop = Math.max(m.hitstop, 10);
  }
}

function scaleOf(d: SkyFighter): number { return Math.max(SKY.minScale, 1 - SKY.scale * d.combo); }

function launch(m: SkyMatch, d: SkyFighter, x: number, y: number, z: number, v: number): void {
  const l = len3(x, y, z) || 1;
  setSt(d, SST.TUMBLE); d.guarding = 0; d.stun = 0;
  d.vx = x / l * v; d.vy = y / l * v; d.vz = z / l * v; d.tumbleV = v;
  m.events.push({ t: 'tumble', p: d.id, vx: d.vx, vy: d.vy, vz: d.vz });
}

function ko(m: SkyMatch, d: SkyFighter, a: SkyFighter): void {
  if (m.phase !== SPH.FIGHT) return;
  d.hp = 0;
  setSt(d, SST.KO); d.beamHit = 0;
  m.phase = SPH.KO; m.phaseF = 0; m.roundWinner = a.id; m.slowmo = 90;
  m.events.push({ t: 'ko', p: d.id, x: d.x, y: d.y, z: d.z });
}

function applyHit(m: SkyMatch, h: PendingHit): void {
  const { a, d } = h;
  const k = mv(h.move);
  const def = skyDef(a.char);
  // guarded: in front of them, guard up, a blow a guard can take
  const canGuard = d.guarding > 0 && !h.back && !k.unblockable && (d.st === SST.FLY || d.st === SST.BLOCKSTUN);
  if (canGuard && !k.crush) {
    const perfect = d.guardF <= SKY.perfectWindow && d.st === SST.FLY && isMelee(k);
    a.moveHit = 2;
    if (perfect) {
      setSt(a, SST.RECOIL); a.stun = SKY.recoilF; a.move = -1;
      addLight(m, d, 25); d.edge = Math.min(100, d.edge + 15);
    } else {
      const chip = k.dmg * def.dmg * SKY.chip * scaleOf(d);
      d.hp = Math.max(1, d.hp - chip);
      d.edge -= k.edge;
      dirTo(a, d, _d);
      d.vx = _d[0] * 0.2; d.vy = _d[1] * 0.2; d.vz = _d[2] * 0.2;
      if (d.edge <= 0) { d.edge = 30; setSt(d, SST.GUARDBREAK); d.stun = SKY.guardBreakF; d.guarding = 0; m.events.push({ t: 'guardbreak', p: d.id }); }
      else { setSt(d, SST.BLOCKSTUN); d.stun = k.blockstun; }
      addLight(m, d, SKY.gainBlock); addLight(m, a, SKY.gainBlock);
    }
    m.hitstop = Math.max(m.hitstop, perfect ? 12 : Math.max(3, k.hitstop - 3));
    m.events.push({ t: 'block', a: a.id, d: d.id, move: h.move, x: d.x, y: d.y, z: d.z, power: Math.min(1, k.dmg / 120), perfect });
    return;
  }
  if (canGuard && k.crush) {
    d.edge = 30; setSt(d, SST.GUARDBREAK); d.stun = SKY.guardBreakF; d.guarding = 0;
    m.events.push({ t: 'guardbreak', p: d.id });
  }
  a.moveHit = 1;
  const dmg = k.dmg * def.dmg * scaleOf(d) * (h.back ? 1.15 : 1);
  d.hp -= dmg; d.combo++; d.comboDmg += dmg; a.stats++;
  a.maxCombo = Math.max(a.maxCombo, d.combo);
  d.lastHitBy = h.move;
  addLight(m, a, SKY.gainHit * (k.kind === 'smash' ? 1.5 : 1)); addLight(m, d, SKY.gainTaken);
  m.hitstop = Math.max(m.hitstop, k.hitstop);
  const launches = !!k.launch && h.last && !d.armor;
  m.events.push({ t: 'hit', a: a.id, d: d.id, move: h.move, dmg, x: d.x, y: d.y, z: d.z, power: Math.min(1, k.dmg / 130), combo: d.combo, back: h.back, ko: d.hp <= 0, launch: launches });
  if (d.hp <= 0) { ko(m, d, a); return; }
  if (d.armor) return; // a Burst Rush shrugs it off
  if (k.kind === 'throw') { setSt(d, SST.THROWN); d.stun = 24; d.holdF = 24; m.events.push({ t: 'throw', a: a.id, d: d.id }); return; }
  if (k.id === 'cage') { setSt(d, SST.TRAPPED); d.trapF = SKY.trapF; d.stun = SKY.trapF; m.events.push({ t: 'trap', p: d.id, x: d.x, y: d.y, z: d.z }); return; }
  if (launches) {
    dirTo(a, d, _d);
    let dir = k.launch!;
    if (k.id === 'chase' && a.chases >= 2) dir = 'down';
    if (dir === 'away') launch(m, d, _d[0], _d[1] * 0.6 + 0.12, _d[2], k.launchV!);
    else if (dir === 'up') launch(m, d, _d[0] * 0.25, 1, _d[2] * 0.25, k.launchV!);
    else launch(m, d, _d[0] * 0.25, -1, _d[2] * 0.25, k.launchV!);
    return;
  }
  if (d.st !== SST.GUARDBREAK) { setSt(d, SST.HITSTUN); d.stun = k.hitstun; d.guarding = 0; }
  dirTo(a, d, _d);
  d.vx = _d[0] * 0.07; d.vy = _d[1] * 0.07; d.vz = _d[2] * 0.07;
}

function stateStep(m: SkyMatch, f: SkyFighter, o: SkyFighter, inp: SkyInput, hits: PendingHit[]): void {
  f.stF++;
  switch (f.st) {
    case SST.FLY: fly(f, o, inp, f.guarding ? 0.45 : 1); break;
    case SST.CHARGE: f.vx *= 0.85; f.vy *= 0.85; f.vz *= 0.85; addLight(m, f, SKY.chargeRate); break;
    case SST.DASH: {
      const sp = SKY.dash * skyDef(f.char).fly * dashCurve(f.stF);
      f.vx = f.dashX * sp; f.vy = f.dashY * sp; f.vz = f.dashZ * sp;
      // a dash in stops short of them
      if (f.dashX * (o.x - f.x) + f.dashY * (o.y - f.y) + f.dashZ * (o.z - f.z) > 0 && dist(f, o) < SKY.minRange + 0.9) { f.vx *= 0.2; f.vy *= 0.2; f.vz *= 0.2; }
      if (f.stF >= SKY.dashF) setSt(f, SST.FLY);
      break;
    }
    case SST.ATTACK: attackStep(m, f, o, hits); break;
    case SST.HITSTUN: case SST.BLOCKSTUN: case SST.GUARDBREAK: case SST.RECOIL: case SST.TRAPPED:
      f.vx *= 0.88; f.vy *= 0.88; f.vz *= 0.88;
      if (f.st === SST.TRAPPED) { f.vx = 0; f.vy = 0; f.vz = 0; f.trapF--; }
      if (f.beamHit) break;
      if (--f.stun <= 0) toFly(m, f);
      break;
    case SST.THROWN: {
      // held in front of them, then hurled down at the water
      dirTo(o, f, _d);
      f.x = o.x + o.fx * (SKY.minRange + 0.12); f.z = o.z + o.fz * (SKY.minRange + 0.12); f.y = o.y + 0.25 - (24 - f.stun) * 0.01;
      f.vx = 0; f.vy = 0; f.vz = 0;
      if (--f.stun <= 0) launch(m, f, o.fx * 0.3, -1, o.fz * 0.3, mv(sky('throw')).launchV!);
      break;
    }
    case SST.TUMBLE: {
      f.vx *= SKY.tumbleDrag; f.vy *= SKY.tumbleDrag; f.vz *= SKY.tumbleDrag;
      break;
    }
    case SST.RECOVER: f.vx *= 0.8; f.vy *= 0.8; f.vz *= 0.8; if (f.stF >= SKY.recoverF) toFly(m, f); break;
    case SST.VANISH: {
      f.vx = 0; f.vy = 0; f.vz = 0;
      if (f.stF === SKY.vanishAt) {
        dirTo(o, f, _d);
        if (f.afterimage === 2) {
          // a chase: into their path, ahead of them, facing back at them
          const s = len3(o.vx, o.vy, o.vz) || 1;
          const px = o.x + o.vx * 7, py = o.y + o.vy * 7, pz = o.z + o.vz * 7;
          f.x = px + o.vx / s * 1.7; f.y = py + o.vy / s * 1.7 + 0.3; f.z = pz + o.vz / s * 1.7;
        } else if (f.afterimage === 1) {
          // an Afterimage: behind the one who swung
          const bx = -o.fx, bz = -o.fz;
          f.x = o.x + bx * 1.8; f.y = o.y + 0.15; f.z = o.z + bz * 1.8;
          f.fx = -bx; f.fz = -bz;
        } else {
          // a plain vanish: four metres to one side
          const hl = Math.sqrt(_d[0] * _d[0] + _d[2] * _d[2]) || 1;
          f.x += -_d[2] / hl * 4 * f.vanishSide; f.z += _d[0] / hl * 4 * f.vanishSide; f.y += 0.6;
        }
        clampArena(f);
        if (f.afterimage === 2) { dirTo(f, o, _d); const hl = Math.sqrt(_d[0] * _d[0] + _d[2] * _d[2]) || 1; f.fx = _d[0] / hl; f.fz = _d[2] / hl; }
        m.events.push({ t: 'appear', p: f.id, x: f.x, y: f.y, z: f.z, after: f.afterimage === 1 });
      }
      if (f.stF >= SKY.vanishF) {
        if (f.afterimage === 2 && o.st === SST.TUMBLE) startMove(m, f, 'chase');
        else { const was = f.afterimage; toFly(m, f); if (was === 1) f.invul = 4; }
      }
      break;
    }
    case SST.BURST: {
      f.vx *= 0.7; f.vy *= 0.7; f.vz *= 0.7;
      if (f.stF === SKY.burstWaveAt) {
        const hit = dist(f, o) < SKY.burstR && !untouchable(o);
        if (hit) {
          dirTo(f, o, _d);
          o.move = -1; o.beamLen = 0;
          launch(m, o, _d[0], _d[1] + 0.2, _d[2], 0.95);
          o.stF = 6; // a short flight: no chase off a Burst
          o.chases = SKY.chaseMax;
        }
        m.events.push({ t: 'burstWave', p: f.id, hit });
      }
      if (f.stF >= SKY.burstF) { toFly(m, f); f.combo = 0; }
      break;
    }
    case SST.KO: f.vx *= 0.96; f.vz *= 0.96; f.vy = Math.max(f.vy - 0.01, -0.12); break;
    case SST.WIN: f.vx *= 0.9; f.vy *= 0.9; f.vz *= 0.9; break;
  }
}

function clampArena(f: SkyFighter): void {
  const r = Math.sqrt(f.x * f.x + f.z * f.z);
  if (r > SKY.arenaR) { f.x *= SKY.arenaR / r; f.z *= SKY.arenaR / r; }
  f.y = clampN(f.y, SKY.waterY, SKY.ceiling);
}

/** move them, and what they hit: the water, the spires, the edge of the sky */
function integrate(m: SkyMatch, f: SkyFighter): void {
  f.x += f.vx; f.y += f.vy; f.z += f.vz;
  const tumbling = f.st === SST.TUMBLE;
  const sp = len3(f.vx, f.vy, f.vz);
  let crash = 0, water = false;
  if (f.y < SKY.waterY) {
    f.y = SKY.waterY;
    if (f.vy < 0) { if (tumbling && sp > SKY.crashSpeed) { crash = sp; water = true; } f.vy = -f.vy * (tumbling ? 0.45 : 0); }
  }
  if (f.y > SKY.ceiling) { f.y = SKY.ceiling; if (f.vy > 0) f.vy = -f.vy * 0.3; }
  const r = Math.sqrt(f.x * f.x + f.z * f.z);
  if (r > SKY.arenaR) {
    const nx = f.x / r, nz = f.z / r;
    f.x = nx * SKY.arenaR; f.z = nz * SKY.arenaR;
    const vn = f.vx * nx + f.vz * nz;
    if (vn > 0) { if (tumbling && sp > SKY.crashSpeed) crash = sp; f.vx -= nx * vn * 1.4; f.vz -= nz * vn * 1.4; }
  }
  for (const [sx, sz, sr, sh] of SPIRES) {
    if (f.y > sh + 0.6) continue;
    const dx = f.x - sx, dz = f.z - sz, d = Math.sqrt(dx * dx + dz * dz), min = sr + 0.6;
    if (d >= min || d < 1e-6) continue;
    const nx = dx / d, nz = dz / d;
    f.x = sx + nx * min; f.z = sz + nz * min;
    const vn = f.vx * nx + f.vz * nz;
    if (vn < 0) { if (tumbling && sp > SKY.crashSpeed) crash = sp; f.vx -= nx * vn * (tumbling ? 1.35 : 1); f.vz -= nz * vn * (tumbling ? 1.35 : 1); }
  }
  if (crash > 0) {
    const o = m.f[1 - f.id];
    const dmg = SKY.crashDmg * (crash / SKY.crashSpeed) * scaleOf(f);
    f.hp -= dmg; f.comboDmg += dmg;
    f.vx *= 0.5; f.vy *= 0.5; f.vz *= 0.5;
    f.stF = Math.min(f.stF, SKY.tumbleMinF - 8);
    m.hitstop = Math.max(m.hitstop, 6);
    m.events.push({ t: 'crash', p: f.id, x: f.x, y: f.y, z: f.z, water, power: Math.min(1, crash / 1.5) });
    if (f.hp <= 0) ko(m, f, o);
  }
}

function shotsStep(m: SkyMatch): void {
  for (const s of m.shots) {
    const t = m.f[1 - s.owner], a = m.f[s.owner];
    const k = mv(sky(s.kind === 1 ? 'cage' : 'blast'));
    dirTo(s, t, _d);
    const v = s.kind === 1 ? SKY.cageV : SKY.shotV, h = s.kind === 1 ? 0.12 : 0.055;
    let vx = s.vx / v * (1 - h) + _d[0] * h, vy = s.vy / v * (1 - h) + _d[1] * h, vz = s.vz / v * (1 - h) + _d[2] * h;
    const l = len3(vx, vy, vz) || 1; vx /= l; vy /= l; vz /= l;
    s.vx = vx * v; s.vy = vy * v; s.vz = vz * v;
    s.x += s.vx; s.y += s.vy; s.z += s.vz;
    s.life--;
    if (s.y < SKY.waterY) { s.life = 0; m.events.push({ t: 'shotEnd', p: s.owner, kind: s.kind, x: s.x, y: s.y, z: s.z, how: 'fizzle' }); continue; }
    let spire = false;
    for (const [sx, sz, sr, sh] of SPIRES) if (s.y < sh && (s.x - sx) ** 2 + (s.z - sz) ** 2 < sr * sr) spire = true;
    if (spire) { s.life = 0; m.events.push({ t: 'shotEnd', p: s.owner, kind: s.kind, x: s.x, y: s.y, z: s.z, how: 'fizzle' }); continue; }
    if (len3(t.x - s.x, t.y - s.y, t.z - s.z) < k.reach && !untouchable(t)) {
      s.life = 0;
      const blocked = t.guarding > 0 && t.st === SST.FLY;
      applyHit(m, { a, d: t, move: sky(s.kind === 1 ? 'cage' : 'blast'), back: false, last: true });
      m.events.push({ t: 'shotEnd', p: s.owner, kind: s.kind, x: s.x, y: s.y, z: s.z, how: blocked ? 'block' : 'hit' });
      continue;
    }
    if (s.life <= 0) m.events.push({ t: 'shotEnd', p: s.owner, kind: s.kind, x: s.x, y: s.y, z: s.z, how: 'fizzle' });
  }
  m.shots = m.shots.filter((s) => s.life > 0);
}

/** two beams in flight whose heads meet: a clash */
function clashCheck(m: SkyMatch): void {
  const [a, b] = m.f;
  if (a.st !== SST.ATTACK || b.st !== SST.ATTACK || a.move < 0 || b.move < 0) return;
  if (mv(a.move).kind !== 'beam' || mv(b.move).kind !== 'beam' || a.moveHit || b.moveHit || a.beamLen <= 0 || b.beamLen <= 0) return;
  const ax = a.beamX + a.beamDX * a.beamLen, ay = a.beamY + a.beamDY * a.beamLen, az = a.beamZ + a.beamDZ * a.beamLen;
  const bx = b.beamX + b.beamDX * b.beamLen, by = b.beamY + b.beamDY * b.beamLen, bz = b.beamZ + b.beamDZ * b.beamLen;
  const total = dist(a, b);
  if (len3(ax - bx, ay - by, az - bz) < 3.5 || a.beamLen + b.beamLen > total + 1) {
    setSt(a, SST.CLASH); setSt(b, SST.CLASH);
    a.clashTaps = 0; b.clashTaps = 0;
    m.clashF = 1; m.clashPush = 0;
    m.events.push({ t: 'clash', x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 });
  }
}

function clashStep(m: SkyMatch): void {
  const [a, b] = m.f;
  if (m.clashF <= 0 || a.st !== SST.CLASH || b.st !== SST.CLASH) return;
  m.clashF++;
  m.clashPush += (b.clashTaps - a.clashTaps) * SKY.clashPerTap;
  a.clashTaps = 0; b.clashTaps = 0;
  // the one with more Light left leans on it a little
  m.clashPush += (b.light - a.light) * SKY.clashDrift / 100;
  a.vx = a.vy = a.vz = b.vx = b.vy = b.vz = 0;
  const end = Math.abs(m.clashPush) >= 1 || m.clashF >= SKY.clashMax;
  if (!end) return;
  const winner: number = Math.abs(m.clashPush) >= 1 ? (m.clashPush > 0 ? 1 : 0) : -1;
  m.clashF = 0;
  m.events.push({ t: 'clashEnd', winner });
  m.hitstop = 14; m.slowmo = 40;
  if (winner < 0) {
    for (const f of [a, b]) {
      const o = m.f[1 - f.id];
      f.hp -= 110; f.beamLen = 0; f.move = -1;
      dirTo(o, f, _d);
      launch(m, f, _d[0], _d[1] + 0.2, _d[2], 1.1);
      if (f.hp <= 0) ko(m, f, o);
    }
    return;
  }
  const w = m.f[winner as 0 | 1], l = m.f[(1 - winner) as 0 | 1];
  const k = mv(w.move);
  const dmg = k.dmg * skyDef(w.char).dmg * 1.1;
  l.hp -= dmg; l.beamLen = 0; l.move = -1; l.combo++;
  m.events.push({ t: 'hit', a: w.id, d: l.id, move: w.move, dmg, x: l.x, y: l.y, z: l.z, power: 1, combo: l.combo, back: false, ko: l.hp <= 0, launch: true });
  w.beamLen = 0; toFly(m, w); w.invul = 20;
  if (l.hp <= 0) { ko(m, l, w); return; }
  dirTo(w, l, _d);
  launch(m, l, _d[0], _d[1] + 0.15, _d[2], 1.6);
}

function separate(m: SkyMatch): void {
  const [a, b] = m.f;
  if (a.st === SST.VANISH || b.st === SST.VANISH || a.st === SST.THROWN || b.st === SST.THROWN) return;
  const d = dist(a, b);
  if (d >= SKY.minRange) return;
  dirTo(a, b, _d);
  const push = (SKY.minRange - d) / 2;
  a.x -= _d[0] * push; a.y -= _d[1] * push; a.z -= _d[2] * push;
  b.x += _d[0] * push; b.y += _d[1] * push; b.z += _d[2] * push;
}

function resetRound(m: SkyMatch): void {
  const keep = m.f.map((f) => ({ stats: f.stats, maxCombo: f.maxCombo }));
  m.f = [newFighter(0, m.cfg.chars[0]), newFighter(1, m.cfg.chars[1])];
  m.f.forEach((f, i) => { f.stats = keep[i].stats; f.maxCombo = keep[i].maxCombo; });
  m.shots = []; m.clashF = 0; m.clashPush = 0;
  m.timer = m.cfg.roundFrames; m.phase = SPH.INTRO; m.phaseF = 0; m.roundWinner = -1;
  m.events.push({ t: 'round', n: m.round });
}

// ---------------------------------------------------------------- the frame
export function stepSky(m: SkyMatch, ia: SkyInput, ib: SkyInput): void {
  m.events = [];
  m.frame++;
  if (m.slowmo > 0) m.slowmo--;
  m.phaseF++;
  const ins = m.phase === SPH.FIGHT ? [ia, ib] : [NO_SKY, NO_SKY];
  if (m.phase === SPH.INTRO && m.phaseF >= m.cfg.introFrames) { m.phase = SPH.FIGHT; m.phaseF = 0; m.events.push({ t: 'fight' }); }
  if (m.hitstop > 0) {
    m.hitstop--;
    // in a clash the thumbs still count while the world holds
    for (let i = 0; i < 2; i++) {
      const f = m.f[i], n = ins[i];
      if (f.st === SST.CLASH && (n.strike || n.act)) f.clashTaps++;
      else {
        // a press during the freeze counts on the frame after it
        if (n.strike) { f.intent = n.strike; f.intentF = 8; }
        if (n.burst) f.pendBurst = 1;
        if (n.act) f.pendAct = n.act;
      }
    }
    return;
  }
  const [a, b] = m.f;
  // who goes first swaps every frame, so neither side is favoured; blows that land on the same frame trade
  const order = (m.frame & 1) ? [1, 0] : [0, 1];
  for (const i of order) think(m, m.f[i], m.f[1 - i], ins[i]);
  const hits: PendingHit[] = [];
  for (const i of order) stateStep(m, m.f[i], m.f[1 - i], ins[i], hits);
  for (const h of hits) applyHit(m, h);
  beamDamage(m, a, b);
  beamDamage(m, b, a);
  clashCheck(m);
  clashStep(m);
  shotsStep(m);
  if (a.st !== SST.VANISH && a.st !== SST.THROWN) integrate(m, a); else clampArena(a);
  if (b.st !== SST.VANISH && b.st !== SST.THROWN) integrate(m, b); else clampArena(b);
  separate(m);

  if (m.phase === SPH.FIGHT) {
    if (m.cfg.training) {
      for (const f of m.f) {
        const quiet = f.st === SST.FLY && m.f[1 - f.id].st === SST.FLY;
        if (quiet && f.stF > 40) { f.hp = Math.min(skyDef(f.char).hp, f.hp + 12); f.light = Math.min(SKY.lightMax, f.light + 4); }
      }
    } else if (--m.timer <= 0) {
      m.events.push({ t: 'timeup' });
      const ra = a.hp / skyDef(a.char).hp, rb = b.hp / skyDef(b.char).hp;
      m.roundWinner = ra === rb ? 2 : ra > rb ? 0 : 1;
      m.phase = SPH.KO; m.phaseF = 0;
    }
  } else if (m.phase === SPH.KO) {
    if (m.phaseF === 30 && m.roundWinner < 2) { const w = m.f[m.roundWinner]; if (w.st !== SST.KO) { setSt(w, SST.WIN); w.move = -1; w.beamLen = 0; } }
    if (m.phaseF >= 150) {
      m.phase = SPH.ROUND_END; m.phaseF = 0;
      if (m.roundWinner < 2) m.wins[m.roundWinner]++;
      const w = m.roundWinner < 2 ? m.f[m.roundWinner] : null;
      m.events.push({ t: 'roundEnd', winner: m.roundWinner, perfect: !!w && w.hp >= skyDef(w.char).hp });
    }
  } else if (m.phase === SPH.ROUND_END && m.phaseF >= 80) {
    const done = m.wins[0] >= m.cfg.roundsToWin || m.wins[1] >= m.cfg.roundsToWin;
    if (done) { m.phase = SPH.MATCH_END; m.phaseF = 0; m.winner = m.wins[0] > m.wins[1] ? 0 : m.wins[1] > m.wins[0] ? 1 : 2; m.events.push({ t: 'matchEnd', winner: m.winner }); }
    else { m.round++; resetRound(m); }
  }
}

/** hash every number of the match in a fixed order (determinism tests) */
export function hashSky(m: SkyMatch): number {
  const F64 = new Float64Array(1), U32 = new Uint32Array(F64.buffer);
  let h = 0x811c9dc5;
  const mix = (v: number) => { F64[0] = v; h = Math.imul(h ^ U32[0], 0x01000193); h = Math.imul(h ^ U32[1], 0x01000193); };
  for (const v of [m.frame, m.rng.s, m.phase, m.phaseF, m.round, m.wins[0], m.wins[1], m.timer, m.hitstop, m.clashF, m.clashPush, m.winner]) mix(v);
  for (const f of m.f) for (const k of Object.keys(f).sort()) mix((f as unknown as Record<string, number>)[k]);
  for (const s of m.shots) for (const v of [s.owner, s.kind, s.x, s.y, s.z, s.vx, s.vy, s.vz, s.life]) mix(v);
  return h >>> 0;
}

export type { SkyEvent, Shot };
