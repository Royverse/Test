// The phone pass (docs/research/ui.md): vibration shaping, the power buttons' hit circles, the first-steps drill.
import { describe, expect, it } from 'vitest';
import { TouchControls, hapticSpan, shapeHaptic } from '../src/ui/touch';
import { DRILL, DrillLogic, type DrillState } from '../src/ui/drill';
import { ROSTER, moveIndex } from '../src/fighters';
import { ST } from '../src/sim/types';

describe('haptics', () => {
  it('keeps pulses short and clear, a few beats, never ending on a pause', () => {
    expect(shapeHaptic(8, false)).toEqual([8]);
    expect(shapeHaptic([80, 40, 140], false)).toEqual([50, 40, 50]);
    expect(shapeHaptic([20, 30, 20, 30, 60], false)).toEqual([20, 30, 20, 30, 50]);
    expect(shapeHaptic([20, 30, 20, 30], false)).toEqual([20, 30, 20]);
    expect(shapeHaptic(0, false)).toEqual([]);
  });
  it('is softer and shorter with reduced motion', () => {
    const p = shapeHaptic([80, 40, 140, 40, 60], true);
    expect(p.length).toBe(3);
    expect(Math.max(...p.filter((_, i) => i % 2 === 0))).toBeLessThanOrEqual(30);
  });
  it('the worst pattern in the game buzzes far less than before', () => {
    const before = hapticSpan([80, 40, 140]).on, after = hapticSpan(shapeHaptic([80, 40, 140], false)).on;
    expect(before).toBe(220);
    expect(after).toBe(100);
  });
});

describe('power buttons', () => {
  it('are at least 52 px across to the thumb however small they are drawn', () => {
    for (const w of [30, 44, 50, 58, 66, 74]) expect(2 * TouchControls.hitRadius(w)).toBeGreaterThanOrEqual(Math.max(52, w + 20));
  });
});

describe('first steps', () => {
  const vela = 0;
  const mk = (frame: number, f: Partial<DrillState['f'][0]>): DrillState => ({ frame, f: [{ st: ST.IDLE, guarding: 0, move: -1, char: vela, ...f }] });
  const atk = (id: string) => ({ st: ST.ATTACK, move: moveIndex(ROSTER[vela], id) });
  it('ticks each step off from what the fighter does, in order', () => {
    const d = new DrillLogic();
    let fr = 0;
    // walking for half a second
    for (let i = 0; i < 31; i++) d.feed(mk(fr++, { st: ST.WALK }));
    expect(d.current?.id).toBe('guard');
    // a jab doesn't count for guarding
    d.feed(mk(fr++, atk('jab')));
    expect(d.current?.id).toBe('guard');
    for (let i = 0; i < 46; i++) d.feed(mk(fr++, { guarding: 1 }));
    expect(d.current?.id).toBe('dash');
    d.feed(mk(fr++, { st: ST.DASH }));
    d.feed(mk(fr++, { st: ST.JUMP }));
    d.feed(mk(fr++, atk('jab')));
    expect(d.current?.id).toBe('straight');
    // the string's second tap is a straight by kind but not a swipe: it doesn't pass
    d.feed(mk(fr++, atk('one_two')));
    expect(d.current?.id).toBe('straight');
    d.feed(mk(fr++, atk('straight_mid_l')));
    d.feed(mk(fr++, atk('straight_mid_l')));
    expect(d.current?.id).toBe('low');
    d.feed(mk(fr++, atk('straight_low_l')));
    d.feed(mk(fr++, atk('straight_high_h')));
    expect(d.done).toBe(true);
  });
  it('counts sim frames, not drawn frames (a paused or slow draw adds nothing)', () => {
    const d = new DrillLogic();
    for (let i = 0; i < 100; i++) d.feed(mk(5, { st: ST.WALK }));
    expect(d.step).toBe(0);
    d.feed(mk(40, { st: ST.WALK }));
    expect(d.current?.id).toBe('guard');
  });
  it('every step has words for thumbs, keys and pads, and a demonstration', () => {
    for (const s of DRILL) { expect(s.say.touch && s.say.keys && s.say.pad).toBeTruthy(); expect(s.demo.path.length).toBeGreaterThan(0); }
  });
});
