// ROY, the Technomancer. A heavy hitter who fights at range with lightning.
// His arms are as long as Vela's and his shoulders broader, so his fists reach about as far as hers; his legs are two
// thirds of hers, so his sweeps and kicks are shorter and step in further. He hits a little harder, takes a little
// more, and has the best ranged game in the roster: a fast Arc Bolt, Grid Lock (a low that comes up out
// of the floor where his opponent stands), and STORMBOW, a bow of lightning drawn in the left hand with the string
// at his jaw, whose arrow goes through anything in its way. Signature glyph: a bolt.
//
// Frame data notes: startup is the first active frame. Advantage on hit/block is computed (src/sim/framedata.ts),
// never typed here. Every startup is >= 10 so every tell is on screen for at least 10 frames.
import { LV } from '../sim/types';
import type { FighterDef, MoveDef } from './types';

const m = (d: MoveDef): MoveDef => d;

const moves: MoveDef[] = [
  // ---------------------------------------------------------------- tap
  m({
    id: 'jab', name: 'Static Jab', kind: 'jab', weight: 'light', level: LV.HIGH,
    startup: 11, active: 2, recovery: 11, damage: 45, chip: 0, guardDmg: 5,
    hitstun: 16, blockstun: 12, pushHit: 0.1, pushBlock: 0.14, hitstop: 5,
    limb: 'handL', windup: [0.2, 1.36], from: [0.45, 1.42], to: [0.84, 1.42], r: 0.1, advance: 0.1,
    cancel: [13, 22], chain: 'arc_cross', clip: 'jab',
    note: 'The poke. A beat slower than Vela’s, and harder. Keep tapping for the Circuit.',
  }),
  m({
    id: 'crouch_jab', name: 'Toe Tap', kind: 'crouch', weight: 'light', level: LV.LOW,
    startup: 11, active: 2, recovery: 13, damage: 38, chip: 0, guardDmg: 4,
    hitstun: 15, blockstun: 11, pushHit: 0.1, pushBlock: 0.12, hitstop: 5,
    limb: 'footL', windup: [0.12, 0.3], from: [0.43, 0.24], to: [0.78, 0.16], r: 0.11, advance: 0.1,
    note: 'Tap while crouching. A short kick at the shins.',
  }),
  // ---------------------------------------------------------------- keep tapping: the Circuit
  m({
    id: 'arc_cross', name: 'Arc Cross', kind: 'straight', weight: 'light', level: LV.HIGH,
    startup: 12, active: 3, recovery: 15, damage: 62, chip: 2, guardDmg: 7,
    hitstun: 18, blockstun: 12, pushHit: 0.12, pushBlock: 0.16, hitstop: 6,
    limb: 'handR', windup: [0.02, 1.38], from: [0.36, 1.44], to: [0.8, 1.44], r: 0.11, advance: 0.12,
    cancel: [14, 26], chain: 'coil_hook', clip: 'cross', link: true,
    note: 'Tap again after the jab. The rear straight.',
  }),
  m({
    id: 'coil_hook', name: 'Coil Hook', kind: 'hook', weight: 'light', level: LV.HIGH,
    startup: 14, active: 3, recovery: 17, damage: 72, chip: 3, guardDmg: 9,
    hitstun: 20, blockstun: 12, pushHit: 0.14, pushBlock: 0.18, hitstop: 7,
    limb: 'handL', windup: [0.08, 1.4], from: [0.28, 1.44], to: [0.72, 1.42], r: 0.13, advance: 0.1,
    tracking: true, cancel: [16, 28], chain: 'thunderclap', link: true,
    note: 'Third tap (or a tap after the Live Cross). The lead hook; it curls round a slip.',
  }),
  m({
    id: 'thunderclap', name: 'Thunderclap', kind: 'overhead', weight: 'heavy', level: LV.OVERHEAD,
    startup: 18, active: 3, recovery: 26, damage: 115, chip: 5, guardDmg: 16,
    hitstun: 0, blockstun: 12, pushHit: 0.4, pushBlock: 0.3, hitstop: 12,
    both: true, limb: 'handR', windup: [0.1, 2.0], from: [0.5, 1.75], to: [0.8, 1.1], r: 0.15, advance: 0.25,
    knockdown: true, link: true,
    note: 'Fourth tap. Both fists come down like a hammer: an overhead at the end of a string of highs, so a crouch guard loses it. Very unsafe if blocked.',
  }),
  // ---------------------------------------------------------------- swipe toward: straights by band
  m({
    id: 'straight_high_l', name: 'Live Cross', kind: 'straight', weight: 'light', level: LV.HIGH,
    startup: 12, active: 3, recovery: 14, damage: 72, chip: 2, guardDmg: 8,
    hitstun: 18, blockstun: 12, pushHit: 0.18, pushBlock: 0.2, hitstop: 7,
    limb: 'handR', windup: [0.02, 1.38], from: [0.44, 1.44], to: [0.92, 1.44], r: 0.11, advance: 0.16,
    heavy: 'straight_high_h', hook: 'hook_high_l', cancel: [15, 24], chain: 'coil_hook',
    clip: 'cross', note: 'Upper-third swipe toward. A fast high.',
  }),
  m({
    id: 'straight_mid_l', name: 'Body Current', kind: 'straight', weight: 'light', level: LV.MID,
    startup: 13, active: 3, recovery: 15, damage: 68, chip: 2, guardDmg: 8,
    hitstun: 19, blockstun: 11, pushHit: 0.18, pushBlock: 0.2, hitstop: 7,
    limb: 'handR', windup: [0.02, 1.1], from: [0.46, 1.12], to: [0.90, 1.1], r: 0.12, advance: 0.16,
    heavy: 'straight_mid_h', hook: 'hook_mid_l', cancel: [16, 25],
    clip: 'cross', clipDip: 0.12, note: 'Middle-third swipe toward. A body blow that hits crouchers.',
  }),
  m({
    id: 'straight_low_l', name: 'Shin Breaker', kind: 'straight', weight: 'light', level: LV.LOW,
    startup: 14, active: 3, recovery: 17, damage: 58, chip: 2, guardDmg: 7,
    hitstun: 16, blockstun: 10, pushHit: 0.16, pushBlock: 0.16, hitstop: 6,
    limb: 'footR', windup: [0.08, 0.38], from: [0.49, 0.28], to: [0.86, 0.18], r: 0.12, advance: 0.16,
    heavy: 'straight_low_h', hook: 'hook_low_l',
    clip: 'kickLow', note: 'Lower-third swipe toward. A stamp at the shin; crouch guard stops it.',
  }),
  m({
    id: 'straight_high_h', name: 'Capacitor', kind: 'straight', weight: 'heavy', level: LV.HIGH,
    startup: 18, active: 3, recovery: 20, damage: 140, chip: 6, guardDmg: 20,
    hitstun: 24, blockstun: 12, pushHit: 0.6, pushBlock: 0.34, hitstop: 11,
    limb: 'handR', windup: [-0.25, 1.44], from: [0.53, 1.44], to: [1.04, 1.44], r: 0.13, advance: 0.42,
    chargeable: true, clip: 'lunge', note: 'Long upper sweep. He stores it up and lets it go in one lunging cross; a full charge breaks guard.',
  }),
  m({
    id: 'straight_mid_h', name: 'Dynamo', kind: 'hook', weight: 'heavy', level: LV.MID,
    startup: 19, active: 4, recovery: 22, damage: 130, chip: 6, guardDmg: 18,
    hitstun: 30, blockstun: 14, pushHit: 0.8, pushBlock: 0.36, hitstop: 11,
    limb: 'handR', windup: [-0.05, 0.98], from: [0.60, 1.05], to: [1.10, 1.08], r: 0.14, advance: 0.32,
    chargeable: true, note: 'Long middle sweep. A turning shovel hook to the body that sends them flying back.',
  }),
  m({
    id: 'straight_low_h', name: 'Breaker Sweep', kind: 'straight', weight: 'heavy', level: LV.LOW,
    startup: 20, active: 4, recovery: 24, damage: 115, chip: 5, guardDmg: 16,
    hitstun: 0, blockstun: 10, pushHit: 0.3, pushBlock: 0.2, hitstop: 10,
    limb: 'footR', windup: [-0.2, 0.3], from: [0.45, 0.16], to: [0.94, 0.12], r: 0.14, advance: 0.24,
    knockdown: true, chargeable: true, spin: 0.5, note: 'Long lower sweep. Takes the legs: knockdown, but very unsafe on block.',
  }),
  // ---------------------------------------------------------------- swipe up: rising (always mid)
  m({
    id: 'rising_l', name: 'Uppercut', kind: 'rising', weight: 'light', level: LV.MID,
    startup: 13, active: 3, recovery: 16, damage: 74, chip: 2, guardDmg: 8,
    hitstun: 20, blockstun: 10, pushHit: 0.14, pushBlock: 0.16, hitstop: 7,
    limb: 'handR', windup: [0.2, 1.08], from: [0.45, 1.2], to: [0.56, 1.88], r: 0.13, advance: 0.12,
    heavy: 'rising_h', hook: 'hook_mid_l',
    note: 'Swipe up. Anti-air; always mid.',
  }),
  m({
    id: 'rising_h', name: 'Lightning Rod', kind: 'rising', weight: 'heavy', level: LV.MID,
    startup: 17, active: 4, recovery: 26, damage: 125, chip: 5, guardDmg: 16,
    hitstun: 0, blockstun: 12, pushHit: 0.1, pushBlock: 0.2, hitstop: 11,
    limb: 'handR', windup: [0.12, 0.98], from: [0.45, 1.1], to: [0.6, 2.05], r: 0.15, advance: 0.22,
    launchVy: 0.15, chargeable: true, note: 'Long swipe up. The launcher: a rising fist that throws them into the air for a juggle.',
  }),
  // ---------------------------------------------------------------- swipe down: overheads
  m({
    id: 'overhead_l', name: 'Hammer Fist', kind: 'overhead', weight: 'light', level: LV.OVERHEAD,
    startup: 18, active: 3, recovery: 14, damage: 78, chip: 3, guardDmg: 10,
    hitstun: 18, blockstun: 12, pushHit: 0.16, pushBlock: 0.18, hitstop: 8,
    limb: 'handR', windup: [0.2, 1.95], from: [0.5, 1.72], to: [0.74, 1.05], r: 0.13, advance: 0.2,
    heavy: 'overhead_h', hook: 'hook_high_l',
    note: 'Swipe down. Beats crouch guard; stand to block it.',
  }),
  m({
    id: 'overhead_h', name: 'Ground Fault', kind: 'overhead', weight: 'heavy', level: LV.OVERHEAD,
    startup: 24, active: 3, recovery: 18, damage: 150, chip: 6, guardDmg: 20,
    hitstun: 0, blockstun: 14, pushHit: 0.2, pushBlock: 0.22, hitstop: 12,
    limb: 'handR', windup: [0.3, 2.2], from: [0.64, 1.9], to: [0.94, 0.95], r: 0.16, advance: 0.28,
    knockdown: true, chargeable: true, note: 'Long swipe down. Both fists from overhead, all his weight behind them; it floors them.',
  }),
  // ---------------------------------------------------------------- curved swipe: hooks (homing)
  m({
    id: 'hook_high_l', name: 'Wide Hook', kind: 'hook', weight: 'light', level: LV.HIGH,
    startup: 15, active: 4, recovery: 16, damage: 88, chip: 3, guardDmg: 10,
    hitstun: 21, blockstun: 12, pushHit: 0.2, pushBlock: 0.2, hitstop: 8,
    limb: 'handR', windup: [0.0, 1.4], from: [0.35, 1.44], to: [0.84, 1.44], r: 0.13, advance: 0.14,
    tracking: true, heavy: 'hook_high_h', note: 'Curved upper swipe. A wide hook that catches slips.',
  }),
  m({
    id: 'hook_mid_l', name: 'Liver Coil', kind: 'hook', weight: 'light', level: LV.MID,
    startup: 16, active: 4, recovery: 17, damage: 82, chip: 3, guardDmg: 10,
    hitstun: 21, blockstun: 11, pushHit: 0.2, pushBlock: 0.2, hitstop: 8,
    limb: 'handL', windup: [0.0, 1.0], from: [0.44, 1.08], to: [0.92, 1.1], r: 0.14, advance: 0.12,
    tracking: true, heavy: 'hook_mid_h', note: 'Curved middle swipe. A lead hook to the ribs; catches slips.',
  }),
  m({
    id: 'hook_low_l', name: 'Ground Wire', kind: 'hook', weight: 'light', level: LV.LOW,
    startup: 17, active: 4, recovery: 18, damage: 72, chip: 3, guardDmg: 9,
    hitstun: 18, blockstun: 10, pushHit: 0.18, pushBlock: 0.16, hitstop: 7,
    limb: 'footR', windup: [-0.1, 0.25], from: [0.43, 0.2], to: [0.86, 0.16], r: 0.14, advance: 0.14,
    tracking: true, heavy: 'hook_low_h', note: 'Curved lower swipe. A low roundhouse that catches slips.',
  }),
  m({
    id: 'hook_high_h', name: 'Live Wire', kind: 'hook', weight: 'heavy', level: LV.HIGH,
    startup: 21, active: 5, recovery: 22, damage: 145, chip: 6, guardDmg: 20,
    hitstun: 0, blockstun: 13, pushHit: 0.3, pushBlock: 0.3, hitstop: 12,
    limb: 'handR', windup: [-0.4, 1.46], from: [0.27, 1.48], to: [1.00, 1.46], r: 0.15, advance: 0.34,
    tracking: true, knockdown: true, chargeable: true, spin: 1, note: 'Long curved upper swipe. A spinning backfist; knockdown.',
  }),
  m({
    id: 'hook_mid_h', name: 'Turbine', kind: 'hook', weight: 'heavy', level: LV.MID,
    startup: 22, active: 5, recovery: 24, damage: 135, chip: 6, guardDmg: 20,
    hitstun: 32, blockstun: 14, pushHit: 0.85, pushBlock: 0.34, hitstop: 12,
    limb: 'handL', windup: [-0.3, 1.1], from: [0.44, 1.12], to: [1.06, 1.1], r: 0.15, advance: 0.32,
    tracking: true, chargeable: true, spin: 1, note: 'Long curved middle swipe. He turns all the way round into a body blow; huge knockback.',
  }),
  m({
    id: 'hook_low_h', name: 'Short Circuit', kind: 'hook', weight: 'heavy', level: LV.LOW,
    startup: 22, active: 5, recovery: 24, damage: 118, chip: 5, guardDmg: 16,
    hitstun: 0, blockstun: 10, pushHit: 0.3, pushBlock: 0.2, hitstop: 11,
    limb: 'footR', windup: [-0.3, 0.2], from: [0.34, 0.15], to: [0.94, 0.12], r: 0.15, advance: 0.2,
    tracking: true, knockdown: true, chargeable: true, spin: 1, note: 'Long curved lower swipe. A spinning sweep; knockdown.',
  }),
  // ---------------------------------------------------------------- swipe back: grab
  m({
    id: 'grab', name: 'Jumper Cables', kind: 'grab', weight: 'light', level: LV.THROW,
    startup: 16, active: 2, recovery: 26, damage: 135, chip: 0, guardDmg: 0,
    hitstun: 0, blockstun: 0, pushHit: 0, pushBlock: 0, hitstop: 6,
    limb: 'handL', windup: [0.2, 1.25], from: [0.41, 1.25], to: [0.76, 1.25], r: 0.16, advance: 0.1,
    throwFrames: 42, breakWindow: 16,
    note: 'Swipe back toward yourself. He takes hold and puts the current through them. Beats guard; loses to strikes.',
  }),
  // ---------------------------------------------------------------- in the air
  m({
    id: 'air_kick', name: 'Power Line', kind: 'air', weight: 'light', level: LV.MID,
    startup: 10, active: 8, recovery: 8, damage: 82, chip: 3, guardDmg: 10,
    hitstun: 18, blockstun: 12, pushHit: 0.2, pushBlock: 0.2, hitstop: 8,
    limb: 'footR', windup: [0.1, 0.5], from: [0.47, 0.4], to: [0.82, 0.12], r: 0.13, advance: 0,
    air: true, note: 'Any swipe in the air. A short diving kick; landing ends it.',
  }),
  m({
    id: 'air_axe', name: 'Thunder Drop', kind: 'air', weight: 'heavy', level: LV.OVERHEAD,
    startup: 12, active: 6, recovery: 10, damage: 100, chip: 4, guardDmg: 12,
    hitstun: 20, blockstun: 12, pushHit: 0.2, pushBlock: 0.2, hitstop: 10,
    limb: 'footR', windup: [0.3, 1.2], from: [0.53, 0.9], to: [0.72, 0.0], r: 0.15, advance: 0,
    air: true, note: 'Swipe down in the air. A heel drop: an overhead.',
  }),
  // ---------------------------------------------------------------- Light powers
  m({
    id: 'spark', name: 'Arc Bolt', kind: 'power', weight: 'light', level: LV.MID,
    startup: 13, active: 1, recovery: 18, damage: 65, chip: 8, guardDmg: 14,
    hitstun: 20, blockstun: 14, pushHit: 0.3, pushBlock: 0.25, hitstop: 7,
    limb: 'handR', windup: [-0.05, 1.2], from: [0.3, 1.3], to: [0.58, 1.32], r: 0.2, advance: 0.04,
    meterCost: 100, projectile: true, shot: { v: 0.17, life: 34, r: 0.22, clear: 0.55 },
    note: 'One cell of Light: tap the spark button. He throws a bolt of lightning down the line, much faster than a Lantern Spark. Jump it or guard it.',
  }),
  m({
    id: 'storm', name: 'Grid Lock', kind: 'power', weight: 'heavy', level: LV.LOW,
    startup: 16, active: 1, recovery: 20, damage: 100, chip: 10, guardDmg: 26,
    hitstun: 0, blockstun: 16, pushHit: 0.1, pushBlock: 0.15, hitstop: 12,
    limb: 'handL', windup: [0.1, 1.2], from: [0.3, 0.4], to: [0.45, 0.1], r: 0.6, advance: 0,
    launchVy: 0.12, meterCost: 200, call: true, ring: { delay: 22, r: 0.7 },
    note: 'Two cells: tap the storm button. He slaps the floor and a grid lights up under them; a moment later it comes up out of the floor and throws them into the air. It is a low: crouch to guard it, or get out of the grid.',
  }),
  // ---------------------------------------------------------------- with full Light
  m({
    id: 'strikelight', name: 'STORMBOW', kind: 'super', weight: 'heavy', level: LV.MID,
    startup: 14, active: 1, recovery: 34, damage: 260, chip: 40, guardDmg: 60,
    hitstun: 0, blockstun: 22, pushHit: 0.3, pushBlock: 0.5, hitstop: 16,
    limb: 'handR', windup: [-0.1, 1.42], from: [-0.14, 1.42], to: [-0.12, 1.42], r: 0.3, advance: 0,
    knockdown: true, meterCost: 300, superFreeze: 34,
    projectile: true, shot: { v: 0.5, life: 18, r: 0.3, clear: 0.95, pierce: true },
    note: 'Draw a lightning bolt (a zigzag) with full Light, or tap your full Light. A bow of lightning forms in his left hand; he draws the string to his jaw and looses an arrow that crosses the roof in a few frames and goes straight through any shot in its way. Invulnerable until it flies; guard it.',
  }),
];

export const ROY: FighterDef = {
  id: 'roy',
  name: 'ROY',
  title: 'the Technomancer',
  glyph: 'bolt',
  hue: [0.3, 0.55, 1.0], // arc blue, the colour of his lightning (clear of the four tell colours)
  altHue: [1.0, 0.16, 0.3], // mirror-match colourway: hot crimson
  hp: 1040,
  walkFwd: 0.028,
  walkBack: 0.023,
  height: 1.75,
  art: {
    model: 'roy', skin: 'baked', ribbon: false, shot: 'bolt', call: 'grid', super: 'bow',
    // his own stance (model space, feet as (u, w)): a shorter, squarer stance on shorter legs, the guard a touch
    // higher and further out round a broader chest
    // (a big man's guard: the fists in front of his chin, under his glasses, not over his face)
    hinge: { knee: 0.045, elbow: 0.035 }, cull: true,
    stance: { footL: [0.12, 0.15], footR: [-0.15, -0.14], guardUp: -0.03, guardOut: 0.03, guardFwd: 0.08 },
    // a big man's way of moving: upright, knees over his toes; no bounce on his toes but a slow rock from foot to
    // foot, and deep slow breaths; a heavier walk that rolls onto each foot; hits move him less and he settles slower;
    // his weight goes behind every strike
    motion: {
      bounceHz: 1.1, bounce: 0.006, breathHz: 0.22, breath: 0.026, rockHz: 0.42, rock: 0.035,
      stand: 0.07, crouch: 0.12, knees: 0.3, hipDrop: 0.62, walkRate: 0.8, walkBob: 0.018, walkSway: 0.06, stride: 0.7,
      impact: 0.8, settle: 1.25, torque: 1.15, poses: 'roy',
    },
  },
  moves,
};
