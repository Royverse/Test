// The synthesised sounds, run against a stand-in Web Audio graph (there is no audio device here): every sound the
// fight makes builds without throwing, and every value it schedules is a real number, with exponential ramps only
// to positive targets (a browser throws on a ramp to 0 or below, and a NaN silences the node).
import { describe, expect, it } from 'vitest';

const bad: string[] = [];
const param = (name: string, v = 1) => ({
  value: v, defaultValue: v,
  setValueAtTime(x: number, t: number) { if (!Number.isFinite(x) || !Number.isFinite(t)) bad.push(`${name}.set ${x}@${t}`); this.value = x; return this; },
  linearRampToValueAtTime(x: number, t: number) { if (!Number.isFinite(x) || !Number.isFinite(t)) bad.push(`${name}.lin ${x}@${t}`); return this; },
  exponentialRampToValueAtTime(x: number, t: number) { if (!(x > 0) || !Number.isFinite(x) || !Number.isFinite(t)) bad.push(`${name}.exp ${x}@${t}`); return this; },
  setTargetAtTime(x: number, t: number, c: number) { if (![x, t, c].every(Number.isFinite)) bad.push(`${name}.target`); return this; },
  cancelScheduledValues() { return this; },
});
const node = (extra: Record<string, unknown> = {}) => ({
  connect(n: unknown) { return n; }, disconnect() {},
  ...extra,
});
class FakeCtx {
  currentTime = 1; sampleRate = 8000; state = 'running'; destination = node();
  resume() { return Promise.resolve(); }
  createGain() { return node({ gain: param('gain') }); }
  createBiquadFilter() { return node({ type: 'lowpass', frequency: param('freq', 350), Q: param('Q'), gain: param('fgain', 0) }); }
  createDynamicsCompressor() { return node({ threshold: param('th'), knee: param('kn'), ratio: param('ra'), attack: param('at'), release: param('re') }); }
  createConvolver() { return node({ buffer: null }); }
  createWaveShaper() { return node({ curve: null, oversample: 'none' }); }
  createStereoPanner() { return node({ pan: param('pan', 0) }); }
  createOscillator() { return node({ type: 'sine', frequency: param('ofreq', 440), detune: param('det', 0), start() {}, stop() {} }); }
  createBufferSource() { return node({ buffer: null, loop: false, playbackRate: param('rate'), start() {}, stop() {} }); }
  createBuffer(ch: number, n: number) { const d = Array.from({ length: ch }, () => new Float32Array(n)); return { getChannelData: (c: number) => d[c], length: n }; }
}

describe('audio', () => {
  it('builds every fight sound with real, rampable values', async () => {
    (globalThis as unknown as { window: unknown }).window = { AudioContext: FakeCtx };
    const { Audio } = await import('../src/audio/audio');
    const a = new Audio();
    a.unlock();
    expect(a.ctx).not.toBeNull();
    for (let i = 0; i < 40; i++) {
      a.impact(Math.random(), i % 4, i % 3 === 0, Math.random() * 2 - 1, i % 12);
      a.block(Math.random(), 0.3);
      a.whoosh(Math.random(), -0.2, 0.01);
    }
    a.perfectGuard(); a.punish(); a.crumple(); a.guardBreak(); a.land(true); a.land(false);
    a.ko(0.1);
    a.sparkThrow(); a.sparkBurst(1); a.superCharge(); a.superStrike(); a.stormCall(); a.stormStrike();
    expect(bad).toEqual([]);
  });
});
