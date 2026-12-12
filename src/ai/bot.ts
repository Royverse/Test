// A bot that fights through the same input layer as a player: it sends gesture events (strikes with a band and a
// speed, refines, body state, flicks) into its own InputFrame. It sees its opponent only after a human reaction delay
// (about 300 ms on the easiest level, 150 ms on the hardest), so it can't block what a person couldn't.
// It draws its randomness from its own seeded PRNG, so bot-vs-bot matches replay exactly.
import { ROSTER, moveOf } from '../fighters';
import { TUNE, shotOf, ringOf } from '../sim/match';
import { frameData } from '../sim/framedata';
import { rand } from '../sim/rng';
import { ACT, BAND, LV, PH, POWER, REFINE, SK, SPEED, ST, type FrameInput, type Match } from '../sim/types';
import { InputFrame } from '../input/frame';

export interface BotLevel {
  reaction: number; // frames
  block: number; // chance to respond to a strike it saw coming
  read: number; // chance to pick the right guard height (lows, overheads)
  punish: number; // chance to punish a whiff or an unsafe block
  aggression: number; // chance to attack when a neutral decision comes up in range
  breakGrab: number;
  slip: number;
  combo: number; // follows up launchers and knockdown setups
  heavy: number; // share of strikes drawn long
  power: number; // chance to spend Light when a power fits: Flashstep through a heavy, STRIKELIGHT to punish or cash a hit
  perfect: number; // chance to time a Perfect Guard (guard goes up just before the hit) instead of guarding early
}

export const LEVELS: BotLevel[] = [
  // 0 unused so levels are 1..5
  { reaction: 18, block: 0.2, read: 0.3, punish: 0.1, aggression: 0.3, breakGrab: 0.1, slip: 0, combo: 0.15, heavy: 0.2, power: 0, perfect: 0 },
  { reaction: 18, block: 0.25, read: 0.3, punish: 0.15, aggression: 0.35, breakGrab: 0.15, slip: 0, combo: 0.2, heavy: 0.25, power: 0.04, perfect: 0 },
  { reaction: 15, block: 0.45, read: 0.5, punish: 0.35, aggression: 0.45, breakGrab: 0.3, slip: 0.04, combo: 0.4, heavy: 0.3, power: 0.15, perfect: 0 },
  { reaction: 13, block: 0.62, read: 0.65, punish: 0.55, aggression: 0.52, breakGrab: 0.45, slip: 0.08, combo: 0.6, heavy: 0.32, power: 0.3, perfect: 0.12 },
  { reaction: 11, block: 0.76, read: 0.78, punish: 0.72, aggression: 0.58, breakGrab: 0.6, slip: 0.12, combo: 0.8, heavy: 0.35, power: 0.45, perfect: 0.25 },
  { reaction: 9, block: 0.86, read: 0.88, punish: 0.85, aggression: 0.62, breakGrab: 0.7, slip: 0.16, combo: 0.92, heavy: 0.38, power: 0.6, perfect: 0.4 },
];

interface Seen { st: number; stF: number; move: number; moveF: number; u: number; py: number; crouch: number; guarding: number; frame: number }

export class Bot {
  readonly input = new InputFrame();
  readonly lv: BotLevel;
  private rng: { s: number };
  private seen: Seen[] = [];
  private nextDecision = 0;
  /** the combo hit count the Burst roll was made at (-1: not yet this combo) */
  private burstRolled = -1;
  private walkHold = 0;
  /** in neutral: this decision steps inside the opponent's reach instead of holding its edge */
  private stepIn = false;
  private guardUntil = 0;
  private guardCrouch = false;
  /** a Perfect Guard being timed: the guard stays down (and the bot open) until this frame, then goes up */
  private guardAt = 0;
  private respondedTo = -1;
  private pendingRefine: { at: number; how: number } | null = null;
  private chargeUntil = 0;
  private lastGrabSeen = -1;
  private pendingAct: { at: number; act: number } | null = null;
  private cashedHit = -1;
  private chainMove = -1;
  private sawSpark = -1;
  private sawStorm = -1;
  /** counts of what it chose, for the balance runner */
  usage: Record<string, number> = {};
  oppBlocks = 0;

  constructor(readonly p: number, level: number, seed: number) {
    this.lv = LEVELS[Math.max(1, Math.min(5, level))];
    this.rng = { s: (seed ^ (p * 0x9e3779b9)) | 0 };
  }

  private r(): number { return rand(this.rng); }

  /** Call once per frame before taking input. */
  think(m: Match): FrameInput {
    const me = m.f[this.p], op = m.f[1 - this.p];
    const u = (op.px - me.px) * m.ax + (op.pz - me.pz) * m.az; // + if the opponent is toward +axis
    this.seen.push({ st: op.st, stF: op.stF, move: op.move, moveF: op.moveF, u, py: op.py, crouch: op.crouch, guarding: op.guarding, frame: m.frame });
    if (this.seen.length > 40) this.seen.shift();
    if (m.phase !== PH.FIGHT || m.hitstop > 0) return this.input.take();
    // strings: on the last active frame of a link, decide whether to tap on into the next (more often when it landed)
    if (me.st === ST.ATTACK && me.move >= 0) {
      const mv = ROSTER[me.char].moves[me.move];
      if (mv.chain && me.moveF >= mv.startup + mv.active - 1 && this.chainMove !== me.move) {
        this.chainMove = me.move;
        const want = me.moveHit === 1 ? this.lv.combo : me.moveHit ? this.lv.combo * 0.4 : this.lv.aggression * 0.25;
        if (this.r() < want) this.input.push({ k: 'strike', cmd: { kind: SK.TAP, band: BAND.MID, dir: me.facing, speed: SPEED.NORMAL } });
      }
    } else this.chainMove = -1;

    const view = this.seen[Math.max(0, this.seen.length - 1 - this.lv.reaction)];
    const dist = Math.abs(u);
    const fwd = me.facing; // screen direction toward the opponent
    const now = m.frame;

    if (this.pendingRefine && now >= this.pendingRefine.at) {
      this.input.push({ k: 'refine', how: this.pendingRefine.how });
      this.pendingRefine = null;
    }
    if (this.pendingAct && now >= this.pendingAct.at) {
      this.input.push({ k: 'act', act: this.pendingAct.act });
      this.pendingAct = null;
    }
    if (this.chargeUntil && now >= this.chargeUntil) { this.input.push({ k: 'charge', on: false }); this.chargeUntil = 0; }

    // grabbed: break it if it was seen in time
    if (me.st === ST.GRABBED) {
      if (this.lastGrabSeen < 0) this.lastGrabSeen = now;
      if (now - this.lastGrabSeen === Math.min(this.lv.reaction, 14) && this.r() < this.lv.breakGrab) {
        this.strike(SK.GRAB, BAND.MID, -fwd, SPEED.NORMAL, 'break');
      }
      return this.input.take();
    }
    this.lastGrabSeen = -1;

    const actionable = me.st === ST.IDLE || me.st === ST.WALK || me.st === ST.CROUCH || (me.st === ST.LAND && me.stF >= 3);
    const inBlockstun = me.st === ST.BLOCKSTUN;

    // a hit just landed and the Light is full: cash it into STRIKELIGHT (its own hit: no delay)
    if (me.st === ST.ATTACK && me.moveHit && me.meter >= TUNE.meterMax && me.move >= 0 && this.cashedHit !== me.stF - me.moveF) {
      this.cashedHit = me.stF - me.moveF;
      if (this.r() < this.lv.power) { this.strike(SK.SUPER, BAND.MID, fwd, SPEED.NORMAL, 'super_cancel'); return this.input.take(); }
    }

    // a crumple it caused (its own hit: no delay): hit them while they fold. Early, a string; once they're on their
    // knees, a high would pass over them, so a heavy to the body
    if (actionable && op.st === ST.CRUMPLE && dist < 1.3 && this.r() < this.lv.combo) {
      if (op.stF < TUNE.crumpleKneel - 12) this.strike(SK.TAP, BAND.MID, fwd, SPEED.NORMAL, 'crumple_string');
      else this.strike(SK.HORIZ, BAND.MID, fwd, SPEED.NORMAL, 'crumple_heavy', true);
      return this.input.take();
    }
    // juggle and knockdown follow-ups (it saw its own hit: no delay)
    if (actionable && view && (op.st === ST.AIR) && op.py > 0.25 && dist < 1.25 && this.r() < this.lv.combo * 0.35) {
      this.strike(op.py > 0.9 ? SK.UP : SK.TAP, BAND.MID, fwd, SPEED.FAST, 'juggle');
      return this.input.take();
    }

    // a shot coming at it (a Spark, a bolt, an arrow): jump it, guard it, or Flashstep through it (once per shot, as it gets close)
    if (op.sparkF > 0 && this.sawSpark !== op.sparkF + now) {
      const shot = shotOf(moveOf(op.char, op.sparkMove));
      const sx = me.px - op.sparkX, sz = me.pz - op.sparkZ;
      const along = sx * op.sparkDX + sz * op.sparkDZ;
      const frames = along / shot.v;
      if (along > 0 && frames < 16 + this.lv.reaction && frames > this.lv.reaction * 0.5) {
        this.sawSpark = op.sparkF + now;
        if ((actionable || inBlockstun) && this.r() < this.lv.block) {
          const r = this.r();
          if (actionable && r < 0.3 && frames > 6 && shot.clear < 0.7) {
            this.input.push({ k: 'act', act: fwd > 0 ? ACT.JUMP_R : ACT.JUMP_L });
            this.usage.jumpSpark = (this.usage.jumpSpark ?? 0) + 1;
            return this.input.take();
          }
          if (actionable && r < 0.45 && me.meter >= TUNE.flashCost && me.meter < TUNE.meterMax && this.r() < this.lv.power) {
            const act = fwd > 0 ? ACT.DASH_R : ACT.DASH_L;
            this.input.push({ k: 'act', act });
            this.pendingAct = { at: now + 2, act };
            this.usage.flashstep = (this.usage.flashstep ?? 0) + 1;
            return this.input.take();
          }
          this.guardCrouch = false;
          this.guardUntil = now + Math.ceil(frames) + 6; this.guardAt = 0;
        }
      }
    } else if (op.sparkF <= 0) this.sawSpark = -1;
    // caught in a combo with two cells lit: Burst out of it (once a combo, decided as the second hit lands)
    if ((me.st === ST.HITSTUN || me.st === ST.AIR || me.st === ST.CRUMPLE) && me.comboHits >= 2 && me.hp > 0 && me.meter >= TUNE.burstCost && this.burstRolled !== me.comboHits) {
      const first = this.burstRolled < 0;
      this.burstRolled = me.comboHits;
      if (first && this.r() < this.lv.power * 0.45) {
        this.strike(SK.SUPER, BAND.MID, fwd, POWER.SPARK, 'burst');
        return this.input.take();
      }
    }
    if (me.comboHits === 0) this.burstRolled = -1;
    // a Stormcall's ring around it: get out (forward, at the caller, or back), or guard it
    if (op.stormF > 0 && this.sawStorm !== op.stormX * 1000 + op.stormZ) {
      const ring = ringOf(moveOf(op.char, op.stormMove));
      const dx = me.px - op.stormX, dz = me.pz - op.stormZ;
      if (dx * dx + dz * dz < (ring.r + 0.2) ** 2 && op.stormF < ring.delay - this.lv.reaction) {
        this.sawStorm = op.stormX * 1000 + op.stormZ;
        if (actionable && this.r() < this.lv.read + 0.2) {
          const toward = this.r() < 0.6;
          this.input.push({ k: 'act', act: (fwd > 0) === toward ? ACT.DASH_R : ACT.DASH_L });
          this.usage.dodgeStorm = (this.usage.dodgeStorm ?? 0) + 1;
          return this.input.take();
        }
        if (actionable || inBlockstun) { this.guardCrouch = false; this.guardUntil = now + op.stormF + 4; this.guardAt = 0; }
      }
    }

    // what it saw coming
    if (view && view.st === ST.ATTACK && view.move >= 0) {
      const mv = moveOf(op.char, view.move);
      const reach = Math.abs(view.u) < mv.to[0] + 0.55 + mv.advance;
      const startupLeft = mv.startup - view.moveF;
      if (reach && startupLeft > -mv.active && this.respondedTo !== view.frame - view.moveF) {
        this.respondedTo = view.frame - view.moveF;
        if (this.r() < this.lv.block && (actionable || inBlockstun)) {
          if (mv.level === LV.THROW) {
            if (this.r() < 0.6) this.strike(SK.TAP, BAND.MID, fwd, SPEED.NORMAL, 'antigrab');
            else { this.guardUntil = now + 18; this.guardCrouch = true; this.guardAt = 0; }
          } else if (actionable && mv.weight === 'heavy' && startupLeft >= 4 && me.meter >= TUNE.flashCost && !this.pendingAct &&
            this.r() < this.lv.power) {
            // Flashstep through the heavy and out behind it; or, a third of the time (and saving the super's cells), Fade
            // right out of its reach
            const away = me.meter < TUNE.meterMax && this.r() < 0.35;
            const act = (fwd > 0) !== away ? ACT.DASH_R : ACT.DASH_L;
            this.input.push({ k: 'act', act });
            this.pendingAct = { at: now + 2, act };
            if (away) this.usage.fade = (this.usage.fade ?? 0) + 1;
            else this.usage.flashstep = (this.usage.flashstep ?? 0) + 1;
          } else if (!mv.tracking && mv.weight === 'heavy' && this.r() < this.lv.slip * 3) {
            this.input.push({ k: 'act', act: this.r() < 0.5 ? ACT.SLIP_L : ACT.SLIP_R });
            this.usage.slip = (this.usage.slip ?? 0) + 1;
          } else {
            const right = this.r() < this.lv.read;
            const low = mv.level === LV.LOW;
            const high = mv.level === LV.HIGH;
            this.guardCrouch = right ? (low || (high && this.r() < 0.35)) : this.r() < 0.4;
            this.guardUntil = now + mv.active + Math.max(0, startupLeft) + 8;
            // a Perfect Guard: leave the guard down and put it up a couple of frames before the hit. It knows the
            // move's timing from the tell, not the frame it's on now, so a charge or a slow stroke can catch it open
            const left = startupLeft - this.lv.reaction;
            this.guardAt = actionable && left > 2 && this.r() < this.lv.perfect ? now + left - 2 : 0;
          }
        }
      }
    }

    // punish: it saw a whiff or a blocked unsafe move
    if (actionable && view && view.st === ST.ATTACK && view.move >= 0) {
      const mv = moveOf(op.char, view.move);
      const recovering = view.moveF > mv.startup + mv.active - 1;
      const fd = frameData(mv);
      const left = mv.startup - 1 + mv.active + mv.recovery - view.moveF - this.lv.reaction;
      if (recovering && left > 10 && dist < 1.35 && this.r() < this.lv.punish * 0.5) {
        this.punish(dist, left, fwd, me.meter);
        return this.input.take();
      }
      void fd;
    }
    if (me.st === ST.BLOCKSTUN && me.stun <= 2 && op.st === ST.ATTACK && op.move >= 0) {
      const fd = frameData(moveOf(op.char, op.move));
      if (fd.onBlock !== null && fd.onBlock <= -10 && dist < 1.3 && this.r() < this.lv.punish) {
        this.punish(dist, -fd.onBlock, fwd, me.meter);
        return this.input.take();
      }
    }

    // anti-air
    if (actionable && view && (view.st === ST.JUMP) && dist < 1.6 && view.py > 0.3 && this.r() < this.lv.block * 0.2) {
      this.strike(SK.UP, BAND.MID, fwd, SPEED.NORMAL, 'antiair');
      return this.input.take();
    }

    // guard stance it committed to (held off until the moment, for a Perfect Guard)
    if (now < this.guardUntil) {
      const up = now >= this.guardAt;
      this.input.push({ k: 'body', walk: 0, hold: up, crouch: up && this.guardCrouch });
      return this.input.take();
    }

    if (!actionable) return this.input.take();

    // they are down: a storm waiting for them as they stand (it lands after they're up and hittable again)
    if (op.st === ST.KNOCKDOWN && me.meter >= 200 && me.sparkF <= 0 && me.stormF <= 0 && op.stF === 4 && this.r() < this.lv.power * 0.5) {
      this.strike(SK.SUPER, BAND.MID, fwd, POWER.STORM, 'storm_meaty');
      return this.input.take();
    }

    // neutral decisions, a few times a second
    if (now >= this.nextDecision) {
      this.nextDecision = now + 6 + Math.floor(this.r() * 12);
      // footsies (Maj, Footsies Handbook; the Pokken primer): the fight in neutral is over the edge of each other's
      // reach. Hold just outside theirs, and poke the moment they walk into yours: a stride in is a commitment the
      // other can stuff. 'Stepped in' is judged from what it has seen, so it still needs its reaction time.
      // The line is drawn from both reaches alike: hover outside the longer, poke inside the shorter, so a few
      // centimetres of arm don't decide the matchup.
      const ra = reachOf(op.char), rb = reachOf(me.char);
      const edge = Math.max(ra, rb) + 0.08, mine = Math.min(ra, rb) - 0.06;
      const before = this.seen[Math.max(0, this.seen.length - 1 - this.lv.reaction - 8)];
      const closing = view && before ? Math.abs(before.u) - Math.abs(view.u) : 0;
      const inRange = dist < Math.max(1.32, mine - 0.04);
      if (view && view.st === ST.WALK && closing > 0.12 && dist < mine && dist > 1.0 && this.r() < this.lv.punish * 0.9 + 0.1) {
        this.strike(SK.HORIZ, BAND.MID, fwd, SPEED.FAST, 'poke_in');
        return this.input.take();
      }
      // they walked in and it let the poke go: give the ground back with a backdash, out past their reach (a walk
      // back is slower than their walk in; the Pokkén primer), rather than be walked into the corner
      if (view && view.st === ST.WALK && closing > 0.1 && dist < edge && dist > 1.0 && me.wall < 0 && this.r() < 0.06 + this.lv.read * 0.14) {
        this.input.push({ k: 'act', act: fwd > 0 ? ACT.DASH_L : ACT.DASH_R });
        this.usage.giveGround = (this.usage.giveGround ?? 0) + 1;
        this.walkHold = 0;
        return this.input.take();
      }
      // holding the edge, now and then it steps round them, a slip or two (Tekken's sidewalk), to come at them along
      // a new line; never from inside their reach, where a step is a guess against a strike
      if (!this.stepIn && dist > mine && dist < edge + 0.45 && (op.st === ST.IDLE || op.st === ST.WALK) && this.r() < this.lv.slip * 1.5) {
        const act = this.r() < 0.5 ? ACT.SLIP_L : ACT.SLIP_R;
        this.input.push({ k: 'act', act });
        if (this.r() < 0.5) this.pendingAct = { at: now + TUNE.slipChainFrom + 1, act };
        this.usage.circle = (this.usage.circle ?? 0) + 1;
        this.walkHold = 0;
        return this.input.take();
      }
      if (me.meter >= TUNE.meterMax && dist < 2.0 && this.r() < this.lv.power * 0.2) {
        this.strike(SK.SUPER, BAND.MID, fwd, SPEED.NORMAL, 'super_raw');
        return this.input.take();
      }
      if (inRange && this.r() < this.lv.aggression) {
        this.attack(dist, fwd, view?.guarding ?? 0, view?.crouch ?? 0);
        return this.input.take();
      }
      // at range, the Light reaches where fists can't: a Spark down the line, or the storm called down on them
      const busy = me.sparkF > 0 || me.stormF > 0;
      if (!busy && dist > 1.8 && me.meter >= 200 && (op.st === ST.WALK || op.st === ST.IDLE || op.st === ST.CROUCH) && this.r() < this.lv.power * 0.4) {
        this.strike(SK.SUPER, BAND.MID, fwd, POWER.STORM, 'storm');
        return this.input.take();
      }
      if (!busy && dist > 1.7 && me.meter >= 100 && op.py < 0.1 && this.r() < this.lv.power * 0.7) {
        this.strike(SK.SUPER, BAND.MID, fwd, POWER.SPARK, 'spark');
        return this.input.take();
      }
      // spacing
      // hover at the edge of their reach, and now and then take a step inside it and back out (bait a whiff,
      // or make them guard), so there is room to move and a moment to pick, not a wall of contact
      this.stepIn = this.r() < 0.4 + this.lv.aggression * 0.35;
      const want = this.stepIn ? mine - 0.1 - this.r() * 0.15 : edge + this.r() * 0.25;
      if (dist > 2.6 && this.r() < 0.25) { this.input.push({ k: 'act', act: fwd > 0 ? ACT.DASH_R : ACT.DASH_L }); this.usage.dash = (this.usage.dash ?? 0) + 1; }
      else if (dist > 2.2 && this.r() < 0.04) { this.input.push({ k: 'act', act: fwd > 0 ? ACT.JUMP_R : ACT.JUMP_L }); this.usage.jump = (this.usage.jump ?? 0) + 1; }
      else if (dist < 0.95 && this.r() < 0.12) {
        this.input.push({ k: 'act', act: fwd > 0 ? ACT.DASH_L : ACT.DASH_R }); this.usage.backdash = (this.usage.backdash ?? 0) + 1;
        // a spare cell of Light (the super's cells are saved) and pressure on the guard, or a whim: Fade right out of it
        if (me.meter >= TUNE.flashCost && me.meter < TUNE.meterMax && (me.guard < 80 || this.r() < 0.35) && this.r() < this.lv.power) {
          this.pendingAct = { at: now + 3, act: fwd > 0 ? ACT.DASH_L : ACT.DASH_R };
          this.usage.fade = (this.usage.fade ?? 0) + 1;
        }
      }
      this.walkHold = dist > want + 0.15 ? fwd * (60 + this.r() * 40) : dist < want - 0.2 ? -fwd * (50 + this.r() * 40) : 0;
    }
    const hold = this.walkHold * fwd <= 0; // guard while still or backing off
    this.input.push({ k: 'body', walk: this.walkHold, hold, crouch: false });
    return this.input.take();
  }

  private punish(dist: number, framesLeft: number, fwd: number, meter = 0): void {
    if (meter >= TUNE.meterMax && framesLeft >= 8 && dist < 2.2 && this.r() < this.lv.power) {
      this.strike(SK.SUPER, BAND.MID, fwd, SPEED.NORMAL, 'super');
    } else if (framesLeft >= 20 && dist < 1.2) {
      this.strike(SK.UP, BAND.MID, fwd, SPEED.NORMAL, 'punish');
      this.pendingRefine = { at: 0, how: REFINE.HEAVY };
    } else if (dist < 1.0) this.strike(SK.TAP, BAND.MID, fwd, SPEED.NORMAL, 'punish');
    else this.strike(SK.HORIZ, BAND.MID, fwd, SPEED.FAST, 'punish');
  }

  private attack(dist: number, fwd: number, oppGuard: number, oppCrouch: number): void {
    const r = this.r();
    const heavy = this.r() < this.lv.heavy;
    const speed = this.r() < 0.25 ? SPEED.FAST : this.r() < 0.12 ? SPEED.SLOW : SPEED.NORMAL;
    // grab a turtle, low a stander, overhead a croucher
    if (oppGuard === 1 && !oppCrouch && r < 0.16 && dist < 1.0) { this.strike(SK.HORIZ, BAND.MID, -fwd, SPEED.NORMAL, 'grab'); return; }
    if (oppCrouch && r < 0.3) { this.strike(SK.DOWN, BAND.MID, fwd, speed, 'overhead', heavy); return; }
    if (dist < 0.95 && r < 0.32) { this.strike(SK.TAP, BAND.MID, fwd, SPEED.NORMAL, 'jab'); return; }
    const band = r < 0.42 ? BAND.MID : r < 0.66 ? BAND.HIGH : BAND.LOW;
    const pick = this.r();
    if (pick < 0.55) this.strike(SK.HORIZ, band, fwd, speed, 'straight', heavy);
    else if (pick < 0.7) this.strike(SK.HOOK, band, fwd, speed, 'hook', heavy);
    else if (pick < 0.85) this.strike(SK.UP, BAND.MID, fwd, speed, 'rising', heavy);
    else this.strike(SK.DOWN, BAND.MID, fwd, speed, 'overhead', heavy);
  }

  private strike(kind: number, band: number, dir: number, speed: number, tag: string, heavy = false): void {
    this.input.push({ k: 'body', walk: 0, hold: false, crouch: false });
    this.input.push({ k: 'strike', cmd: { kind, band, dir, speed } });
    if (heavy) {
      this.input.push({ k: 'refine', how: REFINE.HEAVY });
      if (this.r() < 0.15) { this.input.push({ k: 'charge', on: true }); this.chargeUntil = this.seen[this.seen.length - 1].frame + 8 + Math.floor(this.r() * 30); }
    }
    const key = tag + (heavy ? '_h' : '');
    this.usage[key] = (this.usage[key] ?? 0) + 1;
  }
}

/** How far a fighter's longest quick poke (startup 14 or under, powers aside) reaches, centre to centre. */
const REACH = new Map<string, number>();
function reachOf(char: number): number {
  const def = ROSTER[char];
  let r = REACH.get(def.id);
  if (r === undefined) {
    r = 1.3;
    for (const m of def.moves) if (m.startup <= 14 && !m.projectile && !m.call && m.to[0] < 3) r = Math.max(r, m.to[0] + 0.55 + (m.advance ?? 0));
    REACH.set(def.id, r);
  }
  return r;
}

export function botRoster(): string[] { return ROSTER.map((d) => d.id); }
