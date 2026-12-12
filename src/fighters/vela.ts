// VELA, the Lantern Dancer. All-rounder; she teaches the game.
// A boxer-dancer: fast hands, long legs, a ribbon of light from her mask. Signature glyph: a star.
//
// Frame data notes: startup is the first active frame. Advantage on hit/block is computed (src/sim/framedata.ts),
// never typed here. Every startup is >= 10 so every tell is on screen for at least 10 frames.
import { LV } from '../sim/types';
import type { FighterDef, MoveDef } from './types';

const m = (d: MoveDef): MoveDef => d;

const moves: MoveDef[] = [
  // ---------------------------------------------------------------- tap
  m({
    id: 'jab', name: 'Spark Jab', kind: 'jab', weight: 'light', level: LV.HIGH,
    startup: 10, active: 2, recovery: 10, damage: 40, chip: 0, guardDmg: 4,
    hitstun: 16, blockstun: 12, pushHit: 0.1, pushBlock: 0.14, hitstop: 5,
    limb: 'handL', windup: [0.22, 1.36], from: [0.42, 1.45], to: [0.86, 1.47], r: 0.09, advance: 0.08,
    cancel: [12, 21], chain: 'one_two', clip: 'jab', note: 'The poke. Fastest move; chains into anything on hit or block. Keep tapping for the Lantern String.',
  }),
  m({
    id: 'crouch_jab', name: 'Shin Flick', kind: 'crouch', weight: 'light', level: LV.LOW,
    startup: 11, active: 2, recovery: 13, damage: 35, chip: 0, guardDmg: 4,
    hitstun: 15, blockstun: 11, pushHit: 0.1, pushBlock: 0.12, hitstop: 5,
    limb: 'footL', windup: [0.15, 0.35], from: [0.4, 0.28], to: [0.92, 0.2], r: 0.1, advance: 0.05,
    note: 'Tap while crouching. A quick low that keeps standing guards honest.',
  }),
  // ---------------------------------------------------------------- keep tapping: the Lantern String
  m({
    id: 'one_two', name: 'Second Spark', kind: 'straight', weight: 'light', level: LV.HIGH,
    startup: 11, active: 3, recovery: 14, damage: 55, chip: 2, guardDmg: 6,
    hitstun: 18, blockstun: 12, pushHit: 0.12, pushBlock: 0.16, hitstop: 6,
    limb: 'handR', windup: [0.05, 1.42], from: [0.4, 1.48], to: [0.92, 1.5], r: 0.1, advance: 0.1,
    cancel: [13, 25], chain: 'lantern_hook', clip: 'cross', link: true,
    note: 'Tap again after the jab. The rear straight; the hips turn over behind it.',
  }),
  m({
    id: 'lantern_hook', name: 'Lantern Hook', kind: 'hook', weight: 'light', level: LV.HIGH,
    startup: 13, active: 3, recovery: 16, damage: 65, chip: 3, guardDmg: 8,
    hitstun: 20, blockstun: 12, pushHit: 0.14, pushBlock: 0.18, hitstop: 7,
    limb: 'handL', windup: [0.1, 1.42], from: [0.3, 1.47], to: [0.8, 1.45], r: 0.12, advance: 0.1,
    tracking: true, cancel: [15, 27], chain: 'comet_spin', link: true,
    note: 'Third tap (or a tap after the Lantern Cross). The lead hook, elbow up; it curls round a slip.',
  }),
  m({
    id: 'comet_spin', name: 'Comet Spin', kind: 'hook', weight: 'heavy', level: LV.HIGH,
    startup: 16, active: 4, recovery: 24, damage: 105, chip: 5, guardDmg: 16,
    hitstun: 0, blockstun: 12, pushHit: 0.4, pushBlock: 0.3, hitstop: 12,
    limb: 'handR', windup: [-0.3, 1.5], from: [0.2, 1.52], to: [0.98, 1.5], r: 0.14, advance: 0.3,
    knockdown: true, spin: 1, link: true,
    note: 'Fourth tap. She turns all the way round into a backfist that floors them; very unsafe if blocked.',
  }),
  // ---------------------------------------------------------------- swipe toward: straights by band
  m({
    id: 'straight_high_l', name: 'Lantern Cross', kind: 'straight', weight: 'light', level: LV.HIGH,
    startup: 12, active: 3, recovery: 14, damage: 70, chip: 2, guardDmg: 8,
    hitstun: 18, blockstun: 12, pushHit: 0.18, pushBlock: 0.2, hitstop: 7,
    limb: 'handR', windup: [0.05, 1.42], from: [0.4, 1.48], to: [0.95, 1.5], r: 0.1, advance: 0.16,
    heavy: 'straight_high_h', hook: 'hook_high_l', cancel: [15, 24], chain: 'lantern_hook',
    clip: 'cross', note: 'Upper-third swipe toward. A fast high; ducks under it lose to its follow-ups.',
  }),
  m({
    id: 'straight_mid_l', name: 'Heartline', kind: 'straight', weight: 'light', level: LV.MID,
    startup: 13, active: 3, recovery: 15, damage: 65, chip: 2, guardDmg: 8,
    hitstun: 19, blockstun: 11, pushHit: 0.18, pushBlock: 0.2, hitstop: 7,
    limb: 'handR', windup: [0.05, 1.12], from: [0.4, 1.15], to: [0.93, 1.13], r: 0.11, advance: 0.16,
    heavy: 'straight_mid_h', hook: 'hook_mid_l', cancel: [16, 25],
    clip: 'cross', clipDip: 0.12, note: 'Middle-third swipe toward. A body blow that hits crouchers.',
  }),
  m({
    id: 'straight_low_l', name: 'Ankle Flick', kind: 'straight', weight: 'light', level: LV.LOW,
    startup: 14, active: 3, recovery: 17, damage: 55, chip: 2, guardDmg: 7,
    hitstun: 16, blockstun: 10, pushHit: 0.16, pushBlock: 0.16, hitstop: 6,
    limb: 'footR', windup: [0.1, 0.42], from: [0.45, 0.32], to: [1.02, 0.17], r: 0.11, advance: 0.1,
    heavy: 'straight_low_h', hook: 'hook_low_l',
    clip: 'kickLow', note: 'Lower-third swipe toward. A kick at the ankles; crouch guard stops it.',
  }),
  m({
    id: 'straight_high_h', name: 'Comet Cross', kind: 'straight', weight: 'heavy', level: LV.HIGH,
    startup: 18, active: 3, recovery: 20, damage: 130, chip: 6, guardDmg: 18,
    hitstun: 24, blockstun: 12, pushHit: 0.55, pushBlock: 0.32, hitstop: 10,
    limb: 'handR', windup: [-0.25, 1.5], from: [0.4, 1.5], to: [1.08, 1.52], r: 0.12, advance: 0.38,
    chargeable: true, clip: 'lunge', note: 'Long upper sweep. Lunging cross; a full charge breaks guard.',
  }),
  m({
    id: 'straight_mid_h', name: 'Spine Kick', kind: 'straight', weight: 'heavy', level: LV.MID,
    startup: 19, active: 4, recovery: 22, damage: 125, chip: 6, guardDmg: 18,
    hitstun: 30, blockstun: 14, pushHit: 0.75, pushBlock: 0.36, hitstop: 11,
    limb: 'footR', windup: [-0.1, 0.95], from: [0.4, 1.0], to: [1.18, 1.02], r: 0.13, advance: 0.3,
    chargeable: true, clip: 'kickMid', note: 'Long middle sweep. A side kick that sends them flying back.',
  }),
  m({
    id: 'straight_low_h', name: 'Floor Sweep', kind: 'straight', weight: 'heavy', level: LV.LOW,
    startup: 20, active: 4, recovery: 24, damage: 110, chip: 5, guardDmg: 16,
    hitstun: 0, blockstun: 10, pushHit: 0.3, pushBlock: 0.2, hitstop: 10,
    limb: 'footR', windup: [-0.2, 0.3], from: [0.3, 0.16], to: [1.18, 0.12], r: 0.13, advance: 0.12,
    knockdown: true, chargeable: true, spin: 0.5, note: 'Long lower sweep. Takes the legs: knockdown, but very unsafe on block.',
  }),
  // ---------------------------------------------------------------- swipe up: rising (always mid)
  m({
    id: 'rising_l', name: 'Rising Palm', kind: 'rising', weight: 'light', level: LV.MID,
    startup: 13, active: 3, recovery: 16, damage: 70, chip: 2, guardDmg: 8,
    hitstun: 20, blockstun: 10, pushHit: 0.14, pushBlock: 0.16, hitstop: 7,
    limb: 'handR', windup: [0.24, 1.05], from: [0.48, 1.25], to: [0.62, 2.05], r: 0.12, advance: 0.12,
    heavy: 'rising_h', hook: 'hook_mid_l',
    note: 'Swipe up. Anti-air palm; always mid.',
  }),
  m({
    id: 'rising_h', name: 'Skyline', kind: 'rising', weight: 'heavy', level: LV.MID,
    startup: 17, active: 4, recovery: 26, damage: 120, chip: 5, guardDmg: 16,
    hitstun: 0, blockstun: 12, pushHit: 0.1, pushBlock: 0.2, hitstop: 11,
    limb: 'handR', windup: [0.12, 0.96], from: [0.5, 1.1], to: [0.66, 2.2], r: 0.14, advance: 0.22,
    launchVy: 0.15, chargeable: true, note: 'Long swipe up. The launcher: juggle them on the way down.',
  }),
  // ---------------------------------------------------------------- swipe down: overheads
  m({
    id: 'overhead_l', name: 'Falling Elbow', kind: 'overhead', weight: 'light', level: LV.OVERHEAD,
    startup: 18, active: 3, recovery: 14, damage: 75, chip: 3, guardDmg: 10,
    hitstun: 18, blockstun: 12, pushHit: 0.16, pushBlock: 0.18, hitstop: 8,
    limb: 'handR', windup: [0.2, 2.0], from: [0.55, 1.75], to: [0.78, 1.0], r: 0.12, advance: 0.2,
    heavy: 'overhead_h', hook: 'hook_high_l',
    note: 'Swipe down. Beats crouch guard; stand to block it.',
  }),
  m({
    id: 'overhead_h', name: 'Axe Heel', kind: 'overhead', weight: 'heavy', level: LV.OVERHEAD,
    startup: 24, active: 3, recovery: 18, damage: 140, chip: 6, guardDmg: 20,
    hitstun: 0, blockstun: 14, pushHit: 0.2, pushBlock: 0.22, hitstop: 12,
    limb: 'footR', windup: [0.3, 2.25], from: [0.62, 2.0], to: [0.98, 0.9], r: 0.14, advance: 0.26,
    knockdown: true, chargeable: true, note: 'Long swipe down. A heel from the sky that floors them.',
  }),
  // ---------------------------------------------------------------- curved swipe: hooks (homing)
  m({
    id: 'hook_high_l', name: 'Turning Hook', kind: 'hook', weight: 'light', level: LV.HIGH,
    startup: 15, active: 4, recovery: 16, damage: 85, chip: 3, guardDmg: 10,
    hitstun: 21, blockstun: 12, pushHit: 0.2, pushBlock: 0.2, hitstop: 8,
    limb: 'handR', windup: [0.02, 1.42], from: [0.3, 1.48], to: [0.85, 1.46], r: 0.13, advance: 0.14,
    tracking: true, heavy: 'hook_high_h', note: 'Curved upper swipe. Wide hook that catches slips.',
  }),
  m({
    id: 'hook_mid_l', name: 'Crescent Kick', kind: 'hook', weight: 'light', level: LV.MID,
    startup: 16, active: 4, recovery: 17, damage: 80, chip: 3, guardDmg: 10,
    hitstun: 21, blockstun: 11, pushHit: 0.2, pushBlock: 0.2, hitstop: 8,
    limb: 'footR', windup: [-0.1, 0.8], from: [0.35, 1.0], to: [0.98, 1.06], r: 0.14, advance: 0.12,
    tracking: true, heavy: 'hook_mid_h', clip: 'round', note: 'Curved middle swipe. Roundhouse to the ribs; catches slips.',
  }),
  m({
    id: 'hook_low_l', name: 'Crescent Sweep', kind: 'hook', weight: 'light', level: LV.LOW,
    startup: 17, active: 4, recovery: 18, damage: 70, chip: 3, guardDmg: 9,
    hitstun: 18, blockstun: 10, pushHit: 0.18, pushBlock: 0.16, hitstop: 7,
    limb: 'footR', windup: [-0.1, 0.25], from: [0.35, 0.2], to: [1.02, 0.15], r: 0.14, advance: 0.08,
    tracking: true, heavy: 'hook_low_h', note: 'Curved lower swipe. A low roundhouse that catches slips.',
  }),
  m({
    id: 'hook_high_h', name: 'Halo Spin', kind: 'hook', weight: 'heavy', level: LV.HIGH,
    startup: 21, active: 5, recovery: 22, damage: 140, chip: 6, guardDmg: 20,
    hitstun: 0, blockstun: 13, pushHit: 0.3, pushBlock: 0.3, hitstop: 12,
    limb: 'handR', windup: [-0.4, 1.5], from: [0.2, 1.52], to: [1.02, 1.5], r: 0.15, advance: 0.34,
    tracking: true, knockdown: true, chargeable: true, spin: 1, note: 'Long curved upper swipe. Spinning backfist; knockdown.',
  }),
  m({
    id: 'hook_mid_h', name: 'Orbit Heel', kind: 'hook', weight: 'heavy', level: LV.MID,
    startup: 22, active: 5, recovery: 24, damage: 135, chip: 6, guardDmg: 20,
    hitstun: 32, blockstun: 14, pushHit: 0.85, pushBlock: 0.34, hitstop: 12,
    limb: 'footR', windup: [-0.3, 1.1], from: [0.3, 1.2], to: [1.12, 1.12], r: 0.15, advance: 0.32,
    tracking: true, chargeable: true, spin: 1, note: 'Long curved middle swipe. Spinning heel; huge knockback.',
  }),
  m({
    id: 'hook_low_h', name: 'Low Orbit', kind: 'hook', weight: 'heavy', level: LV.LOW,
    startup: 22, active: 5, recovery: 24, damage: 115, chip: 5, guardDmg: 16,
    hitstun: 0, blockstun: 10, pushHit: 0.3, pushBlock: 0.2, hitstop: 11,
    limb: 'footR', windup: [-0.3, 0.2], from: [0.2, 0.15], to: [1.16, 0.12], r: 0.15, advance: 0.1,
    tracking: true, knockdown: true, chargeable: true, spin: 1, note: 'Long curved lower swipe. Spinning sweep; knockdown.',
  }),
  // ---------------------------------------------------------------- swipe back: grab
  m({
    id: 'grab', name: 'Lightpull', kind: 'grab', weight: 'light', level: LV.THROW,
    startup: 16, active: 2, recovery: 26, damage: 120, chip: 0, guardDmg: 0,
    hitstun: 0, blockstun: 0, pushHit: 0, pushBlock: 0, hitstop: 6,
    limb: 'handL', windup: [0.2, 1.25], from: [0.4, 1.25], to: [0.78, 1.25], r: 0.16, advance: 0.1,
    throwFrames: 40, breakWindow: 16,
    note: 'Swipe back toward yourself. Beats guard; loses to strikes. Swipe back too when grabbed to break it.',
  }),
  // ---------------------------------------------------------------- in the air
  m({
    id: 'air_kick', name: 'Falling Star', kind: 'air', weight: 'light', level: LV.MID,
    startup: 10, active: 8, recovery: 8, damage: 80, chip: 3, guardDmg: 10,
    hitstun: 18, blockstun: 12, pushHit: 0.2, pushBlock: 0.2, hitstop: 8,
    limb: 'footR', windup: [0.1, 0.55], from: [0.45, 0.4], to: [0.9, 0.12], r: 0.13, advance: 0,
    air: true, note: 'Any swipe in the air. A diving kick; landing ends it.',
  }),
  m({
    id: 'air_axe', name: 'Meteor Heel', kind: 'air', weight: 'heavy', level: LV.OVERHEAD,
    startup: 12, active: 6, recovery: 10, damage: 95, chip: 4, guardDmg: 12,
    hitstun: 20, blockstun: 12, pushHit: 0.2, pushBlock: 0.2, hitstop: 10,
    limb: 'footR', windup: [0.3, 1.2], from: [0.55, 0.9], to: [0.75, -0.05], r: 0.14, advance: 0,
    air: true, note: 'Swipe down in the air. Overhead heel drop.',
  }),
  // ---------------------------------------------------------------- Light powers
  m({
    id: 'spark', name: 'Lantern Spark', kind: 'power', weight: 'light', level: LV.MID,
    startup: 14, active: 1, recovery: 18, damage: 70, chip: 8, guardDmg: 14,
    hitstun: 20, blockstun: 14, pushHit: 0.3, pushBlock: 0.25, hitstop: 7,
    limb: 'handR', windup: [-0.05, 1.22], from: [0.35, 1.3], to: [0.62, 1.3], r: 0.2, advance: 0.04,
    meterCost: 100, projectile: true,
    note: 'One cell of Light: tap the spark button. She throws a ball of lightning along the roof; jump it or guard it.',
  }),
  m({
    id: 'storm', name: 'Stormcall', kind: 'power', weight: 'heavy', level: LV.OVERHEAD,
    startup: 16, active: 1, recovery: 20, damage: 110, chip: 12, guardDmg: 30,
    hitstun: 0, blockstun: 16, pushHit: 0.1, pushBlock: 0.15, hitstop: 12,
    limb: 'handL', windup: [0.05, 1.55], from: [0.15, 2.05], to: [0.3, 2.15], r: 0.6, advance: 0,
    launchVy: 0.13, meterCost: 200, call: true,
    note: 'Two cells: tap the storm button. A ring marks where they stand; a moment later the lightning comes down there and throws them up. Move out of the ring, or stand and guard.',
  }),
  // ---------------------------------------------------------------- with full Light
  m({
    id: 'strikelight', name: 'STRIKELIGHT', kind: 'super', weight: 'heavy', level: LV.MID,
    startup: 6, active: 8, recovery: 30, damage: 250, chip: 40, guardDmg: 60,
    hitstun: 0, blockstun: 22, pushHit: 0.3, pushBlock: 0.5, hitstop: 16,
    limb: 'handR', windup: [0.0, 1.2], from: [0.2, 1.1], to: [1.3, 1.05], r: 0.42, advance: 3.2,
    knockdown: true, meterCost: 300, superFreeze: 30, passThrough: true,
    note: 'Draw a lightning bolt (a zigzag) with full Light, or tap your full Light. She becomes the bolt and strikes straight through; invulnerable until it lands.',
  }),
];

export const VELA: FighterDef = {
  id: 'vela',
  name: 'VELA',
  title: 'the Lantern Dancer',
  glyph: 'star',
  hue: [0.5, 0.3, 1.0], // violet lantern-light (kept outside the four tell colours so a tell always reads)
  altHue: [1.0, 0.14, 0.1], // mirror-match colourway: ember crimson
  hp: 1000,
  walkFwd: 0.032,
  walkBack: 0.026,
  height: 1.74,
  art: { model: 'vela', skin: 'glass', ribbon: true, shot: 'orb', call: 'runes', super: 'streak' },
  moves,
};
