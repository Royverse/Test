// Move data: what a fighter can do, frame by frame. One file per fighter; the sim reads only this.
import type { Level } from '../sim/types';

export type Limb = 'handL' | 'handR' | 'footL' | 'footR';

export interface MoveDef {
  id: string;
  name: string;
  /** what drew it: jab (tap), straight, rising, overhead, hook, grab, air */
  kind: 'jab' | 'straight' | 'rising' | 'overhead' | 'hook' | 'grab' | 'air' | 'crouch' | 'super' | 'power';
  weight: 'light' | 'heavy';
  level: Level;
  /** first active frame (the tell is visible for startup-1 frames before it) */
  startup: number;
  active: number;
  recovery: number;
  damage: number;
  /** health lost through a block (never kills) */
  chip: number;
  /** guard shield drained on block */
  guardDmg: number;
  hitstun: number;
  blockstun: number;
  /** metres the defender is pushed on hit / block */
  pushHit: number;
  pushBlock: number;
  hitstop: number;
  limb: Limb;
  /** The striking limb's tip, fighter-local (u forward, y up), at the first and last active frame. */
  from: [number, number];
  to: [number, number];
  /** Where the limb is drawn back to during startup: the tell travels windup -> from -> to. */
  windup: [number, number];
  /** hitbox radius around the tip and along the limb */
  r: number;
  /** metres the fighter steps forward over startup + active */
  advance: number;
  launchVy?: number;
  knockdown?: boolean;
  /** both fists: a two-handed blow, the free fist riding beside the striking one from the wind-up to the recovery */
  both?: boolean;
  /** homing: re-aims during startup, catches slips */
  tracking?: boolean;
  /** charge window: a held stroke pauses here (frames before the first active frame) */
  chargeable?: boolean;
  /** frames (inclusive) where another strike may cancel this one once it has connected */
  cancel?: [number, number];
  /** a string: a tap during this move's cancel window (on hit, on block, or once it has whiffed) throws this next */
  chain?: string;
  /** a link of a string: reached only by tapping on, never drawn on its own (so never sped up by a fast stroke) */
  link?: boolean;
  /** refine targets: a longer stroke upgrades to `heavy`, a bent stroke to `hook` */
  heavy?: string;
  hook?: string;
  air?: boolean;
  counterBonus?: number;
  /** throw: frames of the throw sequence and when it can still be broken */
  throwFrames?: number;
  breakWindow?: number;
  /** Light it costs (STRIKELIGHT costs the whole meter) */
  meterCost?: number;
  /** frames the whole fight freezes while the light gathers: the super's own tell */
  superFreeze?: number;
  /** strikes through: no push boxes while active, and the defender is flung back the way the attacker came */
  passThrough?: boolean;
  /** a motion-capture clip (src/render/clips.gen.json) the animator fits to this move, and how far it dips the body: visual only */
  clip?: string;
  clipDip?: number;
  /** a Light power: the strike's own limb never hits; it throws something down the line, or calls the storm down on them */
  projectile?: boolean;
  call?: boolean;
  /** what a projectile does once it is thrown (default: the Lantern Spark's, TUNE.spark*): metres a frame, frames in
   *  flight, its reach along its path, how high a body must be to clear it, and whether it goes on through a Spark */
  shot?: { v: number; life: number; r: number; clear: number; pierce?: boolean };
  /** a called strike's ring (default: the Stormcall's, TUNE.storm*): frames from the ring to the strike, its radius */
  ring?: { delay: number; r: number };
  /** body spin for animation (turns of the torso over the move), purely visual */
  spin?: number;
  /** the description shown in training and MOVES.md */
  note?: string;
}

/** How the renderer draws a fighter and its Light (never read by the sim). */
export interface FighterArt {
  /** the model and rig files: public/assets/<model>.glb and <model>_rig.json */
  model: string;
  /** night-glass veined with light (one material for the whole body), or a baked atlas (skin and clothes) */
  skin: 'glass' | 'baked';
  /** a ribbon of light from the back of the head */
  ribbon: boolean;
  /** what the projectile looks like, what the called strike looks like, and what the super is */
  shot: 'orb' | 'bolt';
  call: 'runes' | 'grid';
  super: 'streak' | 'bow';
  /** the animator's stance for this body: feet (u, w) and how far the guard sits up and out from where Vela's does */
  stance?: { footL: [number, number]; footR: [number, number]; guardUp: number; guardOut: number; guardFwd: number };
  /** re-blend the skin at the knees and elbows over this band (metres either side of the joint): rig.ts tightenHinges */
  hinge?: { knee: number; elbow: number };
  /** draw the skin's front faces only (its triangles turned outward first): for a body whose inner shells showed */
  cull?: boolean;
  /** how this body moves, where it differs from the animator's own (Vela's) way (render/anim.ts MOTION) */
  motion?: Partial<MotionStyle>;
}

/** How a fighter carries their weight: the animator's defaults are Vela's (light, quick, up on her toes). */
export interface MotionStyle {
  /** the idle: a bounce (rate in Hz, height in metres), a breath (rate, the chest's pitch), a rock from foot to foot
   *  (rate, how far the hips roll) */
  bounceHz: number; bounce: number; breathHz: number; breath: number; rockHz: number; rock: number;
  /** how much taller than Vela's the stance stands, and the crouch (metres of her hip height: the knees bend less) */
  stand: number; crouch: number;
  /** how much of the animator's knee drop (in strikes and stuns) this body takes, after its leg length (1: all) */
  hipDrop?: number;
  /** how far the knees point out to the sides (1: Vela's; less: forward over the toes) */
  knees: number;
  /** walking: step rate, how far the body drops as each foot lands, how far it rolls onto the standing foot; how
   *  long a step is (x Vela's: shorter legs take shorter, quicker steps) */
  walkRate: number; walkBob: number; walkSway: number; stride: number;
  /** hits: how far one moves the body (1: Vela's), how long the body takes to settle (the springs' time, x Vela's) */
  impact: number; settle: number;
  /** strikes: how much the hips and shoulders turn and drive behind them (x Vela's) */
  torque: number;
  /** a body with poses of its own: the intro and the win ('roy': pushes his glasses up; arms crossed to win) */
  poses: 'none' | 'roy';
}

export interface FighterDef {
  id: string;
  name: string;
  title: string;
  glyph: string;
  /** signature hue (linear RGB 0..1) and the alternate colourway for mirror matches */
  hue: [number, number, number];
  altHue: [number, number, number];
  hp: number;
  walkFwd: number; // metres per frame
  walkBack: number;
  height: number;
  /** how the renderer draws them (the sim never reads it) */
  art: FighterArt;
  moves: MoveDef[];
}
