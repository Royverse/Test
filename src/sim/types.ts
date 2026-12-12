// Simulation types. Everything here is plain numbers so a Match can be hashed, cloned for rollback and replayed.

export const LV = { HIGH: 0, MID: 1, LOW: 2, OVERHEAD: 3, THROW: 4 } as const;
export type Level = (typeof LV)[keyof typeof LV];
export const LEVEL_NAME = ['high', 'mid', 'low', 'overhead', 'throw'] as const;

/** Fighter states. */
export const ST = {
  IDLE: 0, WALK: 1, CROUCH: 2, PREJUMP: 3, JUMP: 4, LAND: 5, DASH: 6, BACKDASH: 7, SLIP: 8,
  ATTACK: 9, HITSTUN: 10, BLOCKSTUN: 11, AIR: 12, KNOCKDOWN: 13, GETUP: 14,
  THROW: 15, GRABBED: 16, TECH: 17, GUARDBREAK: 18, KO: 19, WIN: 20,
  FLASH: 21, // Flashstep / Fade: vanished into light, then reappearing
  CRUMPLE: 22, // a heavy that landed as a counter or a punish: they stagger, sink to their knees and fold to the floor
  BURST: 23, // two cells of Light spent while being hit or blocking: untouchable, a shockwave throws the attacker off
} as const;
export type State = (typeof ST)[keyof typeof ST];
export const STATE_NAME = Object.keys(ST) as (keyof typeof ST)[];

/** Match phases. */
export const PH = { INTRO: 0, FIGHT: 1, KO: 2, ROUND_END: 3, MATCH_END: 4 } as const;

export interface Fighter {
  id: number; // 0 or 1
  char: number; // roster index
  // world position: floor plane (px, pz) and height py; metres
  px: number; pz: number; py: number;
  vu: number; // velocity along the fight axis (world units, + = +axis)
  vw: number; // velocity across it (+ = into the screen)
  vy: number; // vertical velocity
  facing: number; // +1: the opponent is toward +axis
  hp: number; guard: number;
  meter: number; // Light: 0..300, three cells. Spent on Flashstep (one cell) and STRIKELIGHT (all three)
  st: number; stF: number; // state and frames spent in it
  stun: number; // frames of stun left
  move: number; moveF: number; // current move (index into the roster's move table, -1 none) and its frame (1-based)
  moveHit: number; // 0 nothing yet, 1 hit, 2 blocked
  speed: number; // 0 normal, 1 fast, 2 slow (how the stroke was drawn)
  dmgMul: number;
  windF: number; // slow-stroke wind-up frames left
  chargeF: number; // frames held in charge
  atkX: number; atkZ: number; // the attack's direction in the world (set at startup; tracking moves re-aim)
  crouch: number; // 1 while crouching
  guarding: number; // 0 none, 1 standing guard, 2 crouch guard
  guardF: number; // frames since the guard was last set (pressed, or switched to this height): under TUNE.perfectWindow, a Perfect Guard
  guardV: number; // the guard that guardF counts from
  held: number; // 1 while the guard (a body thumb, back, a stick) was held last frame: a fresh press restarts guardF
  juggle: number; // juggle hits taken in the current combo
  comboHits: number; comboDmg: number;
  buf: number; bufF: number; // buffered strike command and frames it stays alive
  supF: number; // a drawn STRIKELIGHT stays armed this many frames more, through hits and stun (see think())
  bufRefine: number; // a refine that arrived with/just after the buffered strike
  grabF: number; // frames into a throw sequence
  sinceBlock: number; // frames since this fighter last blocked (guard regenerates after a while)
  invul: number; // frames of full invulnerability
  slipDir: number; // -1 toward the camera, +1 away
  walk: number; // last walk intent, -1..1 along the axis (for animation)
  wall: number; // frames since touching a wall, or -1
  airAttacked: number; // 1 once an air move has been used this jump
  knockdowns: number;
  actB: number; actF: number; // a buffered flick (an ACT) and the frames it stays alive (see actBuffered in match.ts)
  slipR: number; // 1 while this slip ran on from the last one (a circle run, not a fresh step)
  lastHitBy: number; // move index of the last hit taken (for animation reactions)
  hitDir: number; // world-axis direction of the last hit taken (+1/-1)
  jdir: number; // jump direction on the screen (-1, 0, +1)
  flashDir: number; // the current Flashstep: +1 behind the opponent, -1 a Fade away
  flashX: number; flashZ: number; // where it reappears (the glint shows there from the moment it vanishes)
  sparkF: number; sparkX: number; sparkZ: number; sparkDX: number; sparkDZ: number; // a shot in flight (a Lantern Spark, an Arc Bolt, an arrow): frames left, where, which way
  sparkMove: number; // the move that threw it (its shot: speed, reach, height; its damage)
  stormF: number; stormX: number; stormZ: number; // a called strike (the Stormcall, Grid Lock): frames until it comes down, and where
  stormMove: number; // the move that called it (its ring)
}

export interface Match {
  frame: number;
  seed: number;
  rng: { s: number };
  ax: number; az: number; // the fight axis, a unit vector on the floor plane
  f: [Fighter, Fighter];
  phase: number; phaseF: number;
  round: number;
  wins: [number, number];
  timer: number; // frames left in the round
  hitstop: number;
  slowmo: number; // presentation hint: frames of slow motion left (the sim itself never slows)
  winner: number; // -1 none, 0/1, 2 draw
  roundWinner: number;
  cfg: MatchConfig;
  events: SimEvent[]; // what happened this frame (for rendering and audio); never hashed
}

export interface MatchConfig {
  chars: [number, number];
  roundFrames: number;
  roundsToWin: number;
  introFrames: number;
  seed: number;
  /** Training: no timer, health refills. */
  training?: boolean;
}

export type SimEvent =
  | { t: 'start'; p: number; move: number }
  | { t: 'refine'; p: number; move: number; how: 'heavy' | 'hook' }
  | { t: 'hit'; a: number; d: number; move: number; level: number; dmg: number; counter: boolean; back: boolean; x: number; y: number; z: number; power: number; launch: boolean; kd: boolean; ko: boolean; combo: number;
      /** it caught them recovering from a strike (a whiff, or one they had blocked) */
      punish: boolean;
      /** a heavy counter or punish: they crumple */
      crumple: boolean }
  | { t: 'flash'; p: number; dir: number; x: number; z: number; tx: number; tz: number }
  | { t: 'appear'; p: number; x: number; z: number }
  | { t: 'super'; p: number }
  | { t: 'power'; p: number; move: number }
  | { t: 'spark'; p: number; x: number; z: number; dx: number; dz: number; move: number }
  | { t: 'sparkEnd'; p: number; x: number; z: number; how: 'hit' | 'block' | 'fizzle' | 'clash' }
  | { t: 'storm'; p: number; x: number; z: number; move: number }
  | { t: 'stormStrike'; p: number; x: number; z: number; hit: boolean }
  /** a Burst: the Light gathers (start), then breaks out as a shockwave (wave), throwing off whoever is close */
  | { t: 'burst'; p: number; x: number; z: number }
  | { t: 'burstWave'; p: number; x: number; z: number; hit: boolean }
  | { t: 'block'; a: number; d: number; move: number; level: number; x: number; y: number; z: number; power: number;
      /** guarded within TUNE.perfectWindow of the guard going up: no chip, no drain, and the turn is theirs */
      perfect: boolean }
  | { t: 'guardbreak'; p: number; x: number; y: number; z: number }
  | { t: 'whiff'; p: number; move: number }
  | { t: 'jump'; p: number } | { t: 'land'; p: number; hard: boolean }
  | { t: 'dash'; p: number; dir: number } | { t: 'slip'; p: number; dir: number }
  | { t: 'grab'; a: number; d: number } | { t: 'tech'; a: number; d: number; x: number; y: number; z: number }
  | { t: 'throw'; a: number; d: number; dmg: number; x: number; y: number; z: number }
  | { t: 'knockdown'; p: number } | { t: 'wall'; p: number }
  | { t: 'ko'; p: number; x: number; y: number; z: number }
  | { t: 'round'; n: number } | { t: 'fight' } | { t: 'timeup' }
  | { t: 'roundEnd'; winner: number; perfect: boolean } | { t: 'matchEnd'; winner: number };

/**
 * One frame of input for one fighter: what the thumbs (or keys, or a bot) asked for.
 * Directions are on the SCREEN: +1 is screen-right, which the camera keeps equal to +axis. The sim works out what is
 * toward or away from the opponent, so input never needs to know which way the fighter faces.
 */
export interface FrameInput {
  walk: number; // -100..100: walk intent along the screen x (trackpad-style, 1:1 with the thumb)
  hold: boolean; // a thumb is down on the body zone (or back/down held): guard is allowed
  crouch: boolean;
  act: number; // ACT.*: one-shot body action
  strike: number; // encoded strike command (see encodeStrike), 0 = none
  refine: number; // REFINE.*: one-shot upgrade of the strike just started
  charge: boolean; // the stroke is being held still at its end
}

/** A slip is named for the way the view turns as the pair circles (the sim works out toward or away from the camera). */
export const ACT = { NONE: 0, JUMP_UP: 1, JUMP_R: 2, JUMP_L: 3, DASH_R: 4, DASH_L: 5, SLIP_L: 6, SLIP_R: 7 } as const;
export const REFINE = { NONE: 0, HEAVY: 1, HOOK: 2, FEINT: 3 } as const;
/** Strike kinds as the input layer sees them (screen-space). */
/** with SK.SUPER, the stroke's speed bits say which power: the whole meter's STRIKELIGHT, or a cell's worth */
export const POWER = { STRIKELIGHT: 0, SPARK: 1, STORM: 2 } as const;
export const SK = { NONE: 0, TAP: 1, HORIZ: 2, UP: 3, DOWN: 4, HOOK: 5, GRAB: 6, SUPER: 7 } as const;
export const BAND = { HIGH: 0, MID: 1, LOW: 2 } as const;
export const SPEED = { NORMAL: 0, FAST: 1, SLOW: 2 } as const;

export interface StrikeCmd {
  kind: number; // SK
  band: number; // BAND
  dir: number; // +1 screen right, -1 screen left (HORIZ and HOOK)
  speed: number; // SPEED
}

export function encodeStrike(c: StrikeCmd): number {
  if (!c.kind) return 0;
  return (c.kind & 7) | ((c.band & 3) << 3) | ((c.dir < 0 ? 1 : 0) << 5) | ((c.speed & 3) << 6);
}
export function decodeStrike(v: number): StrikeCmd {
  return { kind: v & 7, band: (v >> 3) & 3, dir: (v >> 5) & 1 ? -1 : 1, speed: (v >> 6) & 3 };
}

export const NO_INPUT: FrameInput = Object.freeze({ walk: 0, hold: false, crouch: false, act: 0, strike: 0, refine: 0, charge: false });

/** Pack a FrameInput into 32 bits (replays, Echoes and netcode all carry this). */
export function packInput(i: FrameInput): number {
  const walk = Math.max(-100, Math.min(100, Math.round(i.walk))) + 128; // 8 bits
  return (
    (walk & 255) |
    ((i.hold ? 1 : 0) << 8) |
    ((i.crouch ? 1 : 0) << 9) |
    ((i.act & 7) << 10) |
    ((i.strike & 255) << 13) |
    ((i.refine & 3) << 21) |
    ((i.charge ? 1 : 0) << 23)
  ) >>> 0;
}
export function unpackInput(v: number): FrameInput {
  return {
    walk: (v & 255) - 128,
    hold: !!((v >> 8) & 1),
    crouch: !!((v >> 9) & 1),
    act: (v >> 10) & 7,
    strike: (v >> 13) & 255,
    refine: (v >> 21) & 3,
    charge: !!((v >> 23) & 1),
  };
}
