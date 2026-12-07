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
  /** a Light power: the strike's own limb never hits; it throws a Lantern Spark, or calls the storm down on them */
  projectile?: boolean;
  call?: boolean;
  /** body spin for animation (turns of the torso over the move), purely visual */
  spin?: number;
  /** the description shown in training and MOVES.md */
  note?: string;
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
  moves: MoveDef[];
}
