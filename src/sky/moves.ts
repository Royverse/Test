// SKYBREAK's moves: what a fighter can do in the open sky, frame by frame. The same swipes as the ground fight, read for
// flight: a tap is the rush (keep tapping for a five-hit string that flies in to reach them), a swipe toward or away
// blasts them away, up launches them, down spikes them into the water, a bent swipe crushes a guard, a swipe back
// toward yourself up close is a throw. The power buttons throw Light blasts and each fighter's special; the bolt (or
// a drawn zigzag) is the beam super. Startup is the first active frame; numbers are frames at 60 a second.
import { ROSTER } from '../fighters';

export type SkyKind = 'rush' | 'smash' | 'blast' | 'special' | 'beam' | 'burst' | 'throw' | 'chase';

export interface SkyMove {
  id: string;
  name: string;
  kind: SkyKind;
  startup: number; active: number; recovery: number;
  dmg: number;
  hitstun: number; blockstun: number; hitstop: number;
  /** chest to chest, metres: inside this the blow lands */
  reach: number;
  /** blasted: which way, and how fast (m/frame) */
  launch?: 'away' | 'up' | 'down';
  launchV?: number;
  /** guard stamina (edge) it takes on block */
  edge: number;
  /** Light it costs */
  cost?: number;
  /** breaks a guard outright */
  crush?: boolean;
  unblockable?: boolean;
  /** the rush string: a tap while this one connects (hit or block) throws the next */
  next?: string;
  /** out of reach: fly in at this speed (m/frame) for at most closeMax frames, then strike */
  close?: number; closeMax?: number;
  /** frames (from the first active frame) at which a multi-hit move hits again */
  every?: number;
  note: string;
}

const m = (d: SkyMove): SkyMove => d;

export const SKY_MOVES: SkyMove[] = [
  // ---------------------------------------------------------------- the rush: tap, keep tapping
  m({ id: 'rush1', name: 'Rush', kind: 'rush', startup: 7, active: 3, recovery: 12, dmg: 38, hitstun: 22, blockstun: 14, hitstop: 4, reach: 2.2, edge: 6, next: 'rush2', close: 0.8, closeMax: 20,
    note: 'Tap. Out of reach, you fly in first (up to 12 m); further off, fly closer or throw Light.' }),
  m({ id: 'rush2', name: 'Rush', kind: 'rush', startup: 7, active: 3, recovery: 12, dmg: 40, hitstun: 22, blockstun: 14, hitstop: 4, reach: 2.2, edge: 6, next: 'rush3', close: 0.6, closeMax: 8,
    note: 'Tap again as the first one lands.' }),
  m({ id: 'rush3', name: 'Rush', kind: 'rush', startup: 8, active: 3, recovery: 12, dmg: 45, hitstun: 22, blockstun: 14, hitstop: 5, reach: 2.2, edge: 7, next: 'rush4', close: 0.6, closeMax: 8,
    note: 'Third tap.' }),
  m({ id: 'rush4', name: 'Rush', kind: 'rush', startup: 8, active: 3, recovery: 13, dmg: 50, hitstun: 24, blockstun: 14, hitstop: 5, reach: 2.2, edge: 8, next: 'rush5', close: 0.6, closeMax: 8,
    note: 'Fourth tap. Any swipe from here finishes the string with a smash.' }),
  m({ id: 'rush5', name: 'Rush Breaker', kind: 'rush', startup: 11, active: 3, recovery: 18, dmg: 70, hitstun: 30, blockstun: 16, hitstop: 8, reach: 2.3, edge: 12, launch: 'away', launchV: 0.7, close: 0.6, closeMax: 8,
    note: 'Fifth tap: knocks them off you.' }),
  // ---------------------------------------------------------------- smashes: a swipe
  m({ id: 'blastaway', name: 'Blastaway', kind: 'smash', startup: 17, active: 3, recovery: 22, dmg: 120, hitstun: 0, blockstun: 20, hitstop: 11, reach: 2.4, edge: 30, launch: 'away', launchV: 1.45, close: 0.9, closeMax: 14,
    note: 'Swipe toward or away. Sends them flying: tap as they go to chase.' }),
  m({ id: 'launcher', name: 'Skyward', kind: 'smash', startup: 16, active: 3, recovery: 22, dmg: 110, hitstun: 0, blockstun: 20, hitstop: 10, reach: 2.4, edge: 28, launch: 'up', launchV: 1.25, close: 0.9, closeMax: 14,
    note: 'Swipe up. Launches them straight up.' }),
  m({ id: 'spike', name: 'Meteor Drop', kind: 'smash', startup: 18, active: 3, recovery: 24, dmg: 115, hitstun: 0, blockstun: 20, hitstop: 11, reach: 2.4, edge: 28, launch: 'down', launchV: 1.4, close: 0.9, closeMax: 14,
    note: 'Swipe down. Spikes them into the water.' }),
  m({ id: 'crusher', name: 'Guard Crusher', kind: 'smash', startup: 22, active: 3, recovery: 26, dmg: 90, hitstun: 30, blockstun: 0, hitstop: 10, reach: 2.4, edge: 100, crush: true, close: 0.8, closeMax: 14,
    note: 'Bend the swipe. Slow, and it breaks any guard.' }),
  m({ id: 'throw', name: 'Sky Throw', kind: 'throw', startup: 8, active: 3, recovery: 26, dmg: 110, hitstun: 0, blockstun: 0, hitstop: 6, reach: 1.9, edge: 0, unblockable: true, launch: 'down', launchV: 1.1,
    note: 'Swipe back toward yourself, up close. Beats a guard.' }),
  m({ id: 'chase', name: 'Chase', kind: 'chase', startup: 4, active: 3, recovery: 16, dmg: 75, hitstun: 0, blockstun: 16, hitstop: 9, reach: 2.6, edge: 20, launch: 'up', launchV: 1.2,
    note: 'Tap while they fly from a smash: vanish into their path and hit them again (twice a combo).' }),
  // ---------------------------------------------------------------- Light
  m({ id: 'blast', name: 'Light Blast', kind: 'blast', startup: 9, active: 1, recovery: 12, dmg: 34, hitstun: 14, blockstun: 10, hitstop: 3, reach: 0.9, edge: 5, cost: 25,
    note: 'Blast button. A homing orb of Light (a quarter of a cell).' }),
  m({ id: 'comet', name: 'Comet Dive', kind: 'special', startup: 12, active: 30, recovery: 24, dmg: 32, hitstun: 26, blockstun: 12, hitstop: 4, reach: 2.4, edge: 10, cost: 100, launch: 'up', launchV: 1.3, close: 1.6, closeMax: 34, every: 7,
    note: 'Vela’s special: she dives as a comet, homing from far off, and hits four times before she flings them up.' }),
  m({ id: 'cage', name: 'Grid Cage', kind: 'special', startup: 14, active: 1, recovery: 20, dmg: 50, hitstun: 20, blockstun: 12, hitstop: 6, reach: 1.6, edge: 20, cost: 100,
    note: 'Roy’s special: a cube of circuit grid that homes in and locks them where they are for over a second.' }),
  m({ id: 'dawnline', name: 'DAWNLINE', kind: 'beam', startup: 52, active: 64, recovery: 30, dmg: 400, hitstun: 0, blockstun: 40, hitstop: 0, reach: 1.2, edge: 60, cost: 300, launch: 'away', launchV: 1.6,
    note: 'Vela’s beam: the lantern in her chest opens into a line of dawn light. Three cells.' }),
  m({ id: 'stormbow', name: 'STORMBOW VOLLEY', kind: 'beam', startup: 48, active: 60, recovery: 30, dmg: 420, hitstun: 0, blockstun: 40, hitstop: 0, reach: 1.1, edge: 60, cost: 300, launch: 'away', launchV: 1.6,
    note: 'Roy’s beam: he draws the bow of lightning and looses an arrow that never stops. Three cells.' }),
  m({ id: 'burstrush', name: 'Burst Rush', kind: 'burst', startup: 10, active: 26, recovery: 20, dmg: 150, hitstun: 0, blockstun: 22, hitstop: 12, reach: 2.4, edge: 40, cost: 200, launch: 'away', launchV: 1.5, close: 1.4, closeMax: 26,
    note: 'Burst button in the open: two cells for a charge that takes hits without flinching.' }),
];

export const SKY_INDEX = new Map(SKY_MOVES.map((mv, i) => [mv.id, i]));
export function sky(id: string): number {
  const i = SKY_INDEX.get(id);
  if (i === undefined) throw new Error(`sky: no move ${id}`);
  return i;
}
export function skyTotal(mv: SkyMove): number { return mv.startup - 1 + mv.active + mv.recovery; }

/** each fighter in the sky: their special and their beam, how fast they fly, how hard they hit */
export interface SkyFighterDef { special: string; beam: string; fly: number; dmg: number; hp: number }
export const SKY_FIGHTERS: Record<string, SkyFighterDef> = {
  vela: { special: 'comet', beam: 'dawnline', fly: 1.1, dmg: 1.04, hp: 1000 },
  roy: { special: 'cage', beam: 'stormbow', fly: 0.97, dmg: 0.98, hp: 1010 },
};
export function skyDef(char: number): SkyFighterDef { return SKY_FIGHTERS[ROSTER[char].id] ?? SKY_FIGHTERS.vela; }

/** the numbers the sim runs on */
export const SKY = {
  fly: 0.15, // m/frame at full stick (9 m/s): slow enough to steer round them, not just in or out
  climb: 0.12,
  // flight has weight (Swink, Game Feel): the stick's speed comes on quickly from a hover (under a fifth of a second
  // to most of it), lets go slowly (a glide: you carry your momentum into the next choice), and turning back on
  // yourself costs it (a reversal is slower than a start). Shares of the gap closed per frame.
  accelUp: 0.12, accelDown: 0.05, accelTurn: 0.075,
  dash: 0.62, dashF: 18, // a dash: peak speed and frames (a launch, a hold, an ease-out that hands over to flight)
  minRange: 1.6, // two chests never come closer than this (a broad body and a reaching arm still clear)
  orbitMax: 0.024, // rad/frame: the fastest a strafe carries you round them (about 82 deg/s), so circling close is a
  // readable arc you and the camera can follow, not a spin; far off, the stick's full speed is under this anyway
  space: 2.6, spaceV: 0.035, // personal space: out of a blow's frames, two chests closer than this drift apart (m/frame)
  strikeAt: 0.8, // a blow flies you in to this share of its reach: it lands with the arm out, not chest to chest
  arenaR: 78, ceiling: 56, waterY: 0.6, // where they can fly
  turn: 0.2, // how fast a fighter turns to face the opponent (lerp per frame)
  edgeRegen: 0.55, vanishCost: 32, vanishF: 18, vanishInvul: 14, vanishAt: 10,
  perfectWindow: 6, chip: 0.12,
  tumbleDrag: 0.955, tumbleMinF: 26, tumbleMaxF: 54, recoverF: 12,
  chaseFrom: 4, chaseTo: 32, chaseMax: 2,
  burstCost: 200, burstF: 30, burstWaveAt: 7, burstR: 6.5,
  chargeRate: 2.6, lightMax: 300, cell: 100, passive: 0.12,
  gainHit: 10, gainTaken: 6, gainBlock: 4,
  scale: 0.075, minScale: 0.35, // combo scaling per hit taken
  crashDmg: 55, crashSpeed: 0.55,
  trapF: 54, guardBreakF: 46, recoilF: 20,
  shotV: 0.95, shotLife: 120, cageV: 0.62, cageLife: 150,
  beamV: 2.7, beamTrack: 0.035, beamTicks: 10, beamEvery: 3,
  clashMax: 200, clashPerTap: 0.055, clashDrift: 0.0015,
  roundFrames: 60 * 99,
};

/** the spires that stand out of the lake: x, z, radius, height (fixed, so every match is the same arena) */
export const SPIRES: [number, number, number, number][] = [
  [26, 8, 3.2, 30], [-22, 19, 4.0, 42], [10, -30, 2.8, 24], [-34, -16, 5.0, 36],
  [44, -26, 4.4, 48], [-12, 44, 3.6, 28], [52, 22, 5.5, 52], [-50, 30, 4.8, 40],
  [30, 46, 3.0, 22], [-46, -44, 6.0, 50], [16, -58, 4.2, 34], [-62, 2, 3.8, 30],
];
