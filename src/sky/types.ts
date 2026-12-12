// SKYBREAK: the open-sky mode's simulation types. Plain numbers only, so a match can be hashed, cloned and replayed,
// like the ground fight's (src/sim). Metres and frames (60 a second); y is up, the water is y = 0.

/** what a fighter is doing */
export const SST = {
  FLY: 0, // free flight, locked on: strafe round them, climb and sink; hold still to guard
  DASH: 1, // a burst of speed: in, out or sideways
  ATTACK: 2, // a move from SKY_MOVES (rush, smash, blast, special, beam, burst rush, throw, chase)
  BLOCKSTUN: 3,
  HITSTUN: 4,
  TUMBLE: 5, // blasted away: flying out of control until they right themselves (or hit a spire or the water)
  VANISH: 6, // gone into light; reappears to the side, or behind an attacker whose blow it slipped (an Afterimage)
  CHARGE: 7, // gathering Light in the open
  BURST: 8, // two cells spent while being hit: untouchable, a shockwave throws the attacker off
  GUARDBREAK: 9,
  RECOVER: 10, // righting themselves after a tumble: briefly untouchable
  TRAPPED: 11, // held in Roy's Grid Cage
  THROWN: 12,
  CLASH: 13, // two beams met: both hold and push
  KO: 14,
  WIN: 15,
  RECOIL: 16, // a blow met by a Perfect Guard: thrown off balance
} as const;
export const SST_NAME = Object.keys(SST) as (keyof typeof SST)[];

export const SPH = { INTRO: 0, FIGHT: 1, KO: 2, ROUND_END: 3, MATCH_END: 4 } as const;

/** the body thumb's one-shot actions */
export const SACT = { NONE: 0, DASH_IN: 1, DASH_OUT: 2, DASH_L: 3, DASH_R: 4, VANISH: 5 } as const;

/** one frame of input: what the thumbs (or keys, a pad, a bot) ask for */
export interface SkyInput {
  /** -100..100: strafe round the opponent (+ = screen right) and climb (+ = up) */
  mx: number; my: number;
  /** guarding (the body thumb down and still, or the guard key) */
  guard: boolean;
  act: number; // SACT
  strike: number; // an encoded StrikeCmd (sim/types encodeStrike), 0 none: the same swipes as the ground fight
  charge: boolean; // gather Light (held)
  burst: boolean; // one-shot
}
export const NO_SKY: SkyInput = Object.freeze({ mx: 0, my: 0, guard: false, act: 0, strike: 0, charge: false, burst: false });

export interface SkyFighter {
  id: number; char: number;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  /** where they look (unit, on the floor plane): turns toward the opponent at a limited rate, so a vanish can get behind */
  fx: number; fz: number;
  hp: number;
  light: number; // 0..300: three cells, as on the ground
  edge: number; // 0..100: the guard's and the vanish's stamina
  st: number; stF: number;
  move: number; moveF: number; moveHit: number; // the move (SKY_MOVES index), its frame (1-based), 0 / 1 hit / 2 blocked
  closeF: number; // frames spent closing the distance before the move proper (a rush that has to fly in first)
  stun: number;
  invul: number; // frames untouchable
  armor: number; // 1 while a move takes hits without flinching (Burst Rush)
  guarding: number; guardF: number; // guarding now; frames since the guard went up
  combo: number; comboDmg: number; // hits taken in the current combo, and their damage
  chases: number; // chases spent on the current combo (by the attacker)
  dashX: number; dashY: number; dashZ: number;
  tumbleV: number; // the tumble's speed when it started (for crashes)
  lastHitBy: number; // the move that last hit them
  vanishSide: number; // -1/+1: which way a plain vanish steps
  afterimage: number; // 1 when this vanish slipped a blow: it reappears behind them
  beamX: number; beamY: number; beamZ: number; beamDX: number; beamDY: number; beamDZ: number; beamLen: number; // a beam in flight
  beamHit: number; // frames of beam still pouring into them
  trapF: number; // frames left in a cage
  holdF: number; // frames of a throw
  clashTaps: number; // taps during a beam clash
  intent: number; // the strike command waiting for the move to be allowed (a short buffer), and its frames
  intentF: number;
  /** a burst or a body action pressed during a hitstop, kept for the first frame after it */
  pendBurst: number; pendAct: number;
  stats: number; // hits landed (for the results)
  maxCombo: number;
}

export interface Shot {
  owner: number; kind: number; // 0 a Light blast, 1 a Grid Cage
  x: number; y: number; z: number; vx: number; vy: number; vz: number;
  life: number;
}

export interface SkyConfig {
  chars: [number, number];
  roundFrames: number;
  roundsToWin: number;
  introFrames: number;
  seed: number;
  training?: boolean;
}

export interface SkyMatch {
  frame: number;
  rng: { s: number };
  f: [SkyFighter, SkyFighter];
  shots: Shot[];
  phase: number; phaseF: number;
  round: number; wins: [number, number];
  timer: number;
  hitstop: number;
  /** presentation: frames of slow motion (a finisher, a clash won) */
  slowmo: number;
  winner: number; roundWinner: number;
  /** a beam clash: frames in, and how far it has been pushed (-1 player 1's beam home, +1 player 2's) */
  clashF: number; clashPush: number;
  cfg: SkyConfig;
  events: SkyEvent[];
}

export type SkyEvent =
  | { t: 'start'; p: number; move: number }
  | { t: 'close'; p: number } // a rush flying in
  | { t: 'hit'; a: number; d: number; move: number; dmg: number; x: number; y: number; z: number; power: number; combo: number; back: boolean; ko: boolean; launch: boolean }
  | { t: 'block'; a: number; d: number; move: number; x: number; y: number; z: number; power: number; perfect: boolean }
  | { t: 'guardbreak'; p: number }
  | { t: 'whiff'; p: number; move: number }
  | { t: 'dash'; p: number; dir: number }
  | { t: 'vanish'; p: number; x: number; y: number; z: number; after: boolean }
  | { t: 'appear'; p: number; x: number; y: number; z: number; after: boolean }
  | { t: 'chase'; p: number; n: number }
  | { t: 'tumble'; p: number; vx: number; vy: number; vz: number }
  | { t: 'crash'; p: number; x: number; y: number; z: number; water: boolean; power: number }
  | { t: 'recover'; p: number }
  | { t: 'shot'; p: number; kind: number; x: number; y: number; z: number }
  | { t: 'shotEnd'; p: number; kind: number; x: number; y: number; z: number; how: 'hit' | 'block' | 'fizzle' }
  | { t: 'trap'; p: number; x: number; y: number; z: number }
  | { t: 'charge'; p: number; on: boolean }
  | { t: 'cell'; p: number; cells: number } // a cell of Light filled
  | { t: 'burst'; p: number; x: number; y: number; z: number; rush: boolean }
  | { t: 'burstWave'; p: number; hit: boolean }
  | { t: 'beamCharge'; p: number }
  | { t: 'beamFire'; p: number; x: number; y: number; z: number; dx: number; dy: number; dz: number }
  | { t: 'beamEnd'; p: number }
  | { t: 'clash'; x: number; y: number; z: number }
  | { t: 'clashEnd'; winner: number }
  | { t: 'throw'; a: number; d: number }
  | { t: 'ko'; p: number; x: number; y: number; z: number }
  | { t: 'round'; n: number } | { t: 'fight' } | { t: 'timeup' }
  | { t: 'roundEnd'; winner: number; perfect: boolean } | { t: 'matchEnd'; winner: number };
