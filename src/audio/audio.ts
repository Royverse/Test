// Every sound is synthesised: no samples to download, and each one is shaped by what caused it (how heavy the hit,
// which height, a counter, a block). A rooftop in the rain: the bus runs through a short plate reverb and a soft
// compressor; rain and the city's hum sit under everything; the music is a slow pulse that leans in as the fight
// gets close and drops away for a knockout.
type Bus = 'sfx' | 'music' | 'amb';

export class Audio {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private buses!: Record<Bus, GainNode>;
  private verb!: ConvolverNode;
  private verbSend!: GainNode;
  private noise!: AudioBuffer;
  private duck!: GainNode;
  private musicOn = false;
  private nextBeat = 0;
  private beat = 0;
  private intensity = 0.3;
  private musicFilter!: BiquadFilterNode;
  private rain: { src: AudioBufferSourceNode; g: GainNode; hum: GainNode } | null = null;
  private place: 'roof' | 'lake' = 'roof';
  enabled = true;
  volume = 0.9;

  /** Browsers start audio only from a gesture: call this from the first tap/click/key. */
  unlock(): void {
    if (this.ctx) { if (this.ctx.state !== 'running') void this.ctx.resume(); return; }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC({ latencyHint: 'interactive' });
    this.ctx = ctx;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 10; comp.ratio.value = 4; comp.attack.value = 0.002; comp.release.value = 0.18;
    this.master = ctx.createGain();
    this.master.gain.value = this.enabled ? this.volume : 0;
    this.master.connect(comp).connect(ctx.destination);
    this.duck = ctx.createGain();
    this.duck.connect(this.master);
    this.buses = { sfx: ctx.createGain(), music: ctx.createGain(), amb: ctx.createGain() };
    this.buses.sfx.gain.value = 1;
    this.buses.music.gain.value = 0.34;
    this.buses.amb.gain.value = 0.5;
    this.buses.sfx.connect(this.master);
    this.buses.music.connect(this.duck);
    this.buses.amb.connect(this.duck);
    // reverb: an impulse of decaying filtered noise, a little brighter on one side (open sky to the left)
    this.verb = ctx.createConvolver();
    this.verb.buffer = this.impulse(2.2, 2.8);
    this.verbSend = ctx.createGain();
    this.verbSend.gain.value = 0.3;
    this.verbSend.connect(this.verb).connect(this.master);
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.musicFilter = ctx.createBiquadFilter();
    this.musicFilter.type = 'lowpass';
    this.musicFilter.frequency.value = 2400;
    this.musicFilter.connect(this.buses.music);
    this.startRain();
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (this.ctx) this.master.gain.setTargetAtTime(on ? this.volume : 0, this.ctx.currentTime, 0.05);
  }

  private impulse(sec: number, decay: number): AudioBuffer {
    const ctx = this.ctx!;
    const n = Math.floor(ctx.sampleRate * sec);
    const b = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < n; i++) {
        const t = i / n;
        lp += ((Math.random() * 2 - 1) - lp) * (0.5 - t * 0.35);
        d[i] = lp * Math.pow(1 - t, decay) * (c ? 1 : 0.9);
      }
    }
    return b;
  }

  private get t(): number { return this.ctx ? this.ctx.currentTime : 0; }

  /** an envelope'd gain node at time t: attack a, then exponential decay to silence over d */
  private env(peak: number, t: number, a: number, d: number, dest: AudioNode, verb = 0): GainNode {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
    g.connect(dest);
    if (verb > 0) {
      const s = ctx.createGain();
      s.gain.value = verb;
      g.connect(s).connect(this.verbSend);
    }
    return g;
  }

  private osc(type: OscillatorType, f0: number, f1: number, t: number, dur: number, out: AudioNode): OscillatorNode {
    const o = this.ctx!.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    o.connect(out);
    o.start(t);
    o.stop(t + dur + 0.05);
    return o;
  }

  private noiseSrc(t: number, dur: number, out: AudioNode, rate = 1): AudioBufferSourceNode {
    const s = this.ctx!.createBufferSource();
    s.buffer = this.noise;
    s.playbackRate.value = rate;
    s.loop = true;
    s.connect(out);
    s.start(t, Math.random() * 1.5);
    s.stop(t + dur + 0.05);
    return s;
  }

  private filter(type: BiquadFilterType, f: number, q: number, out: AudioNode): BiquadFilterNode {
    const b = this.ctx!.createBiquadFilter();
    b.type = type; b.frequency.value = f; b.Q.value = q;
    b.connect(out);
    return b;
  }

  private pan(x: number, out: AudioNode): AudioNode {
    const ctx = this.ctx!;
    if (!ctx.createStereoPanner) return out;
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-0.8, Math.min(0.8, x));
    p.connect(out);
    return p;
  }

  // ---------------------------------------------------------------- the fight's sounds
  /** air cut by a limb: a band of noise sweeping up then down. speed: 0 light .. 1 heavy */
  whoosh(power: number, x = 0, delay = 0): void {
    if (!this.ctx) return;
    const t = this.t + delay;
    const dur = 0.12 + power * 0.14;
    const out = this.pan(x, this.buses.sfx);
    const g = this.env(0.22 + power * 0.25, t, dur * 0.45, dur * 0.7, out, 0.15);
    const bp = this.filter('bandpass', 600, 1.4, g);
    bp.frequency.setValueAtTime(500 + power * 200, t);
    bp.frequency.exponentialRampToValueAtTime(2400 + power * 1800, t + dur * 0.45);
    bp.frequency.exponentialRampToValueAtTime(700, t + dur * 1.1);
    this.noiseSrc(t, dur * 1.3, bp);
  }

  /** a strike lands: the body's thump, the crack of the contact, and obsidian ringing like struck glass */
  impact(power: number, level: number, counter: boolean, x = 0): void {
    if (!this.ctx) return;
    const t = this.t;
    const out = this.pan(x, this.buses.sfx);
    // thump: a falling sine
    const g1 = this.env(0.9 * (0.55 + power * 0.6), t, 0.003, 0.16 + power * 0.22, out, 0.25);
    this.osc('sine', 150 + power * 40 - level * 15, 42, t, 0.22 + power * 0.2, g1);
    // crack: bright noise, very short
    const g2 = this.env(0.5 + power * 0.35, t, 0.001, 0.05 + power * 0.04, out, 0.3);
    this.noiseSrc(t, 0.12, this.filter('highpass', 1800 - power * 600, 0.7, g2), 1.2);
    // body: mid noise with a little resonance
    const g3 = this.env(0.35 + power * 0.3, t, 0.002, 0.09 + power * 0.06, out, 0.2);
    this.noiseSrc(t, 0.2, this.filter('bandpass', 420 + level * 120, 1.2, g3), 0.8);
    // the glass: inharmonic partials that ring past the hit
    const base = 1250 + (2 - Math.min(2, level)) * 260 + Math.random() * 60;
    const parts = counter ? [1, 2.76, 5.4, 8.93] : [1, 2.76, 5.4];
    for (let i = 0; i < parts.length; i++) {
      const g = this.env((0.07 + power * 0.06) / (i + 1) * (counter ? 1.6 : 1), t + 0.004, 0.002, 0.35 + power * 0.5 - i * 0.06, out, 0.6);
      this.osc('sine', base * parts[i], base * parts[i] * 0.995, t, 1, g);
    }
    if (counter) {
      // a counter: a high, bright ping over a sub drop
      const g = this.env(0.22, t + 0.01, 0.002, 0.6, out, 0.8);
      this.osc('triangle', 2640, 2600, t, 0.8, g);
      const s = this.env(0.7, t, 0.005, 0.5, this.buses.sfx);
      this.osc('sine', 80, 30, t, 0.55, s);
    }
    if (power > 0.6) this.duckFor(0.12 + power * 0.1, 0.35);
  }

  /** blocked: a hard shield clack, no body */
  block(power: number, x = 0): void {
    if (!this.ctx) return;
    const t = this.t;
    const out = this.pan(x, this.buses.sfx);
    const g = this.env(0.35 + power * 0.25, t, 0.001, 0.08, out, 0.35);
    this.noiseSrc(t, 0.1, this.filter('bandpass', 2600, 3, g), 1.4);
    const g2 = this.env(0.16 + power * 0.08, t, 0.001, 0.18, out, 0.4);
    this.osc('square', 920, 880, t, 0.2, this.filter('lowpass', 3000, 0.7, g2));
    const g3 = this.env(0.14, t, 0.001, 0.12, out);
    this.osc('triangle', 1840, 1790, t, 0.15, g3);
  }

  guardBreak(x = 0): void {
    if (!this.ctx) return;
    const t = this.t;
    const out = this.pan(x, this.buses.sfx);
    for (let i = 0; i < 9; i++) {
      const tt = t + i * 0.018 + Math.random() * 0.02;
      const g = this.env(0.12, tt, 0.001, 0.25 + Math.random() * 0.3, out, 0.7);
      this.osc('sine', 1800 + Math.random() * 3200, 1700 + Math.random() * 2600, tt, 0.6, g);
    }
    const g = this.env(0.6, t, 0.002, 0.35, out, 0.4);
    this.noiseSrc(t, 0.4, this.filter('highpass', 900, 0.7, g));
    const s = this.env(0.7, t, 0.003, 0.4, out);
    this.osc('sine', 110, 38, t, 0.45, s);
    this.duckFor(0.3, 0.6);
  }

  grab(x = 0): void {
    if (!this.ctx) return;
    const t = this.t;
    const out = this.pan(x, this.buses.sfx);
    const g = this.env(0.45, t, 0.002, 0.12, out, 0.2);
    this.noiseSrc(t, 0.15, this.filter('lowpass', 700, 1, g));
    const g2 = this.env(0.4, t, 0.002, 0.14, out);
    this.osc('sine', 180, 90, t, 0.16, g2);
  }

  land(hard: boolean, x = 0): void {
    if (!this.ctx) return;
    const t = this.t;
    const out = this.pan(x, this.buses.sfx);
    // wet: a splash of filtered noise, then the thud
    const g = this.env(hard ? 0.5 : 0.2, t, 0.004, hard ? 0.35 : 0.18, out, 0.25);
    const f = this.filter('bandpass', 1500, 0.8, g);
    f.frequency.setValueAtTime(2600, t);
    f.frequency.exponentialRampToValueAtTime(700, t + 0.3);
    this.noiseSrc(t, 0.4, f);
    const g2 = this.env(hard ? 0.9 : 0.35, t, 0.003, hard ? 0.3 : 0.12, out, 0.2);
    this.osc('sine', hard ? 110 : 140, 40, t, hard ? 0.32 : 0.14, g2);
  }

  step(x = 0): void {
    if (!this.ctx) return;
    const t = this.t;
    const g = this.env(0.06, t, 0.002, 0.06, this.pan(x, this.buses.sfx));
    this.noiseSrc(t, 0.08, this.filter('bandpass', 2200 + Math.random() * 800, 1.5, g));
  }

  /** a knockout: the boom, a long tail into the reverb, and the music falling away */
  ko(x = 0): void {
    if (!this.ctx) return;
    const t = this.t;
    const out = this.pan(x, this.buses.sfx);
    const g = this.env(1.0, t, 0.004, 1.6, out, 0.9);
    this.osc('sine', 120, 24, t, 1.7, g);
    const g2 = this.env(0.6, t, 0.002, 0.5, out, 1);
    this.noiseSrc(t, 0.6, this.filter('lowpass', 2200, 0.7, g2));
    for (let i = 0; i < 6; i++) {
      const tt = t + 0.02 + i * 0.05;
      const ge = this.env(0.08, tt, 0.002, 1.2, out, 1);
      this.osc('sine', 880 * [1, 1.5, 2, 2.76, 3, 4.1][i], 870 * [1, 1.5, 2, 2.76, 3, 4.1][i], tt, 1.4, ge);
    }
    this.duckFor(1.6, 0.15);
    if (this.musicFilter) {
      this.musicFilter.frequency.cancelScheduledValues(t);
      this.musicFilter.frequency.setValueAtTime(2400, t);
      this.musicFilter.frequency.exponentialRampToValueAtTime(180, t + 0.4);
      this.musicFilter.frequency.exponentialRampToValueAtTime(2400, t + 3.2);
    }
  }

  // ---------------------------------------------------------------- Light
  /** thunder: a crack if it was close, then the long roll, lower and longer the further away */
  thunder(power: number, delay = 0): void {
    if (!this.ctx) return;
    const t = this.t + delay;
    const out = this.buses.sfx;
    const near = power > 0.9;
    if (near) {
      const c = this.env(0.7, t, 0.001, 0.35, out, 0.9);
      this.noiseSrc(t, 0.4, this.filter('highpass', 1400, 0.6, c), 1.3);
    }
    const roll = 1.6 + (1 - power) * 1.6;
    const g = this.env(0.55 * power + 0.15, t + (near ? 0.03 : 0), 0.08 + (1 - power) * 0.25, roll, out, 0.7);
    const lp = this.filter('lowpass', 260 + power * 380, 0.8, g);
    lp.frequency.setValueAtTime(320 + power * 520, t);
    lp.frequency.exponentialRampToValueAtTime(90, t + roll);
    this.noiseSrc(t, roll + 0.3, lp, 0.5);
    // the rumble wobbles: a second, slower layer
    const g2 = this.env(0.35 * power + 0.1, t + 0.2, 0.3, roll * 0.9, out, 0.8);
    this.noiseSrc(t + 0.2, roll, this.filter('lowpass', 120, 1.6, g2), 0.35);
  }

  /** Flashstep / Fade: the body unmade into light, a rising shimmer */
  vanish(x = 0): void {
    if (!this.ctx) return;
    const t = this.t;
    const out = this.pan(x, this.buses.sfx);
    const g = this.env(0.32, t, 0.004, 0.22, out, 0.6);
    const bp = this.filter('bandpass', 1800, 2.2, g);
    bp.frequency.setValueAtTime(900, t);
    bp.frequency.exponentialRampToValueAtTime(7200, t + 0.2);
    this.noiseSrc(t, 0.26, bp, 1.4);
    const g2 = this.env(0.12, t, 0.002, 0.3, out, 0.9);
    this.osc('sine', 1320, 3960, t, 0.3, g2);
  }

  /** ... and made again somewhere else: a snap and a falling ring */
  appear(x = 0): void {
    if (!this.ctx) return;
    const t = this.t;
    const out = this.pan(x, this.buses.sfx);
    const g = this.env(0.5, t, 0.001, 0.06, out, 0.5);
    this.noiseSrc(t, 0.08, this.filter('highpass', 3000, 0.7, g), 1.6);
    const g2 = this.env(0.16, t + 0.005, 0.002, 0.45, out, 0.9);
    this.osc('triangle', 2900, 1450, t, 0.45, g2);
    const g3 = this.env(0.4, t, 0.003, 0.14, out);
    this.osc('sine', 180, 60, t, 0.16, g3);
  }

  /** a cell of Light spent: a short rising chime */
  powerUp(x = 0): void {
    if (!this.ctx) return;
    const t = this.t;
    const out = this.pan(x, this.buses.sfx);
    const g = this.env(0.14, t, 0.01, 0.35, out, 0.8);
    this.osc('triangle', 660, 1320, t, 0.3, g);
    const g2 = this.env(0.08, t + 0.05, 0.01, 0.3, out, 0.8);
    this.osc('sine', 990, 1980, t + 0.05, 0.3, g2);
  }

  /** a Lantern Spark leaves her hand: a crackling throw with a falling whistle */
  sparkThrow(x = 0): void {
    if (!this.ctx) return;
    const t = this.t;
    const out = this.pan(x, this.buses.sfx);
    const g = this.env(0.45, t, 0.002, 0.18, out, 0.5);
    const bp = this.filter('bandpass', 3200, 1.4, g);
    bp.frequency.setValueAtTime(5200, t);
    bp.frequency.exponentialRampToValueAtTime(1400, t + 0.18);
    this.noiseSrc(t, 0.22, bp, 1.6);
    const g2 = this.env(0.16, t, 0.004, 0.5, out, 0.9);
    this.osc('sawtooth', 880, 220, t, 0.5, this.filter('lowpass', 2200, 3, g2));
    const g3 = this.env(0.3, t, 0.002, 0.12, out);
    this.osc('sine', 160, 70, t, 0.14, g3);
  }

  /** ...and bursts on a body, a guard, or another Spark */
  sparkBurst(power: number, x = 0): void {
    if (!this.ctx) return;
    const t = this.t;
    const out = this.pan(x, this.buses.sfx);
    const g = this.env(0.55 * power + 0.2, t, 0.001, 0.25, out, 0.8);
    this.noiseSrc(t, 0.3, this.filter('highpass', 1600, 0.7, g), 1.4);
    const g2 = this.env(0.5 * power + 0.2, t, 0.002, 0.3, out, 0.5);
    this.osc('sine', 220, 50, t, 0.3, g2);
    const g3 = this.env(0.1, t + 0.01, 0.002, 0.6, out, 1);
    this.osc('triangle', 2400, 1200, t, 0.6, g3);
  }

  sparkFizzle(x = 0): void {
    if (!this.ctx) return;
    const t = this.t;
    const out = this.pan(x, this.buses.sfx);
    const g = this.env(0.12, t, 0.01, 0.3, out, 0.9);
    this.noiseSrc(t, 0.35, this.filter('bandpass', 4200, 3, g), 1.2);
  }

  /** Stormcall: she calls it, and the clouds answer with a growl */
  stormCall(x = 0): void {
    if (!this.ctx) return;
    const t = this.t;
    const out = this.pan(x, this.buses.sfx);
    const g = this.env(0.3, t, 0.01, 0.3, out, 0.7);
    const bp = this.filter('bandpass', 2000, 3, g);
    bp.frequency.setValueAtTime(800, t);
    bp.frequency.exponentialRampToValueAtTime(7000, t + 0.3);
    this.noiseSrc(t, 0.35, bp, 2);
    // the charge: a low drone that swells for the count
    const g2 = this.env(0.22, t + 0.05, 0.4, 0.15, out, 0.8);
    this.osc('sawtooth', 55, 110, t + 0.05, 0.55, this.filter('lowpass', 500, 4, g2));
    this.thunder(0.5, 0.15);
  }

  /** ...and the lightning comes down in the ring */
  stormStrike(x = 0): void {
    if (!this.ctx) return;
    const t = this.t;
    const out = this.pan(x, this.buses.sfx);
    const g = this.env(1.0, t, 0.001, 0.3, out, 1);
    this.noiseSrc(t, 0.35, this.filter('highpass', 700, 0.5, g), 1.7);
    const g2 = this.env(0.9, t, 0.002, 0.7, out, 0.7);
    this.osc('sine', 95, 30, t, 0.8, g2);
    this.thunder(1, 0.05);
    this.duckFor(0.35, 0.35);
  }

  /** STRIKELIGHT: the world holds its breath (the charge), then the bolt */
  superCharge(x = 0): void {
    if (!this.ctx) return;
    const t = this.t;
    const out = this.pan(x, this.buses.sfx);
    // a crackle that tightens and rises over the freeze
    const g = this.env(0.42, t, 0.4, 0.25, out, 0.6);
    const bp = this.filter('bandpass', 2400, 4, g);
    bp.frequency.setValueAtTime(1200, t);
    bp.frequency.exponentialRampToValueAtTime(6000, t + 0.5);
    this.noiseSrc(t, 0.7, bp, 2.2);
    const g2 = this.env(0.2, t, 0.45, 0.1, out, 0.8);
    this.osc('sawtooth', 110, 880, t, 0.55, this.filter('lowpass', 2600, 2, g2));
    this.duckFor(0.6, 0.2);
    if (this.musicFilter) {
      this.musicFilter.frequency.cancelScheduledValues(t);
      this.musicFilter.frequency.setValueAtTime(2400, t);
      this.musicFilter.frequency.exponentialRampToValueAtTime(260, t + 0.15);
      this.musicFilter.frequency.exponentialRampToValueAtTime(2400, t + 1.4);
    }
  }

  superStrike(x = 0): void {
    if (!this.ctx) return;
    const t = this.t;
    const out = this.pan(x, this.buses.sfx);
    const g = this.env(1.0, t, 0.001, 0.22, out, 1);
    this.noiseSrc(t, 0.3, this.filter('highpass', 900, 0.5, g), 1.8);
    const g2 = this.env(1.0, t, 0.002, 0.9, out, 0.7);
    this.osc('sine', 110, 28, t, 1, g2);
    for (let i = 0; i < 4; i++) {
      const ge = this.env(0.1 / (i + 1), t + 0.01, 0.002, 1.2, out, 1);
      this.osc('sine', 1760 * [1, 2.76, 5.4, 8.93][i], 1700 * [1, 2.76, 5.4, 8.93][i], t, 1.3, ge);
    }
    this.thunder(1, 0.05);
    this.duckFor(0.8, 0.25);
  }

  /** announcer stingers: no voice, a chord that says it */
  sting(kind: 'round' | 'fight' | 'ko' | 'win' | 'lose' | 'perfect' | 'time'): void {
    if (!this.ctx) return;
    const t = this.t;
    const chord: Record<string, number[]> = {
      round: [220, 330, 440], fight: [196, 293.7, 392, 587.3], ko: [110, 164.8, 220], win: [261.6, 329.6, 392, 523.3],
      lose: [207.7, 246.9, 311.1], perfect: [293.7, 370, 440, 587.3, 740], time: [233, 277, 349],
    };
    const notes = chord[kind];
    const long = kind === 'win' || kind === 'lose' || kind === 'perfect' ? 2.2 : kind === 'fight' ? 1.1 : 0.9;
    notes.forEach((f, i) => {
      const tt = t + (kind === 'round' ? i * 0.07 : 0);
      const g = this.env(0.12, tt, 0.01, long, this.buses.sfx, 0.8);
      const lp = this.filter('lowpass', 3200, 0.6, g);
      this.osc('sawtooth', f, f, tt, long + 0.1, lp);
      this.osc('sawtooth', f * 1.006, f * 1.006, tt, long + 0.1, lp);
    });
    if (kind === 'fight') {
      const g = this.env(0.6, t, 0.003, 0.5, this.buses.sfx, 0.5);
      this.osc('sine', 90, 35, t, 0.55, g);
      const g2 = this.env(0.3, t, 0.002, 0.2, this.buses.sfx, 0.3);
      this.noiseSrc(t, 0.25, this.filter('highpass', 1200, 0.7, g2));
    }
  }

  ui(kind: 'move' | 'select' | 'back'): void {
    if (!this.ctx) return;
    const t = this.t;
    const g = this.env(kind === 'select' ? 0.16 : 0.07, t, 0.002, kind === 'select' ? 0.25 : 0.08, this.buses.sfx, 0.3);
    const f = kind === 'select' ? 1320 : kind === 'back' ? 520 : 990;
    this.osc('triangle', f, kind === 'back' ? f * 0.8 : f, t, 0.3, g);
    if (kind === 'select') this.osc('sine', f * 1.5, f * 1.5, t + 0.05, 0.25, g);
  }

  // ---------------------------------------------------------------- reads and rewards
  /** a Perfect Guard: a struck bell, clean and high, over the block's own crack. It should sound like you did it right */
  perfectGuard(x = 0): void {
    if (!this.ctx) return;
    const t = this.t;
    const out = this.pan(x, this.buses.sfx);
    const tick = this.env(0.3, t, 0.001, 0.05, out, 0.2);
    this.noiseSrc(t, 0.06, this.filter('highpass', 5000, 0.7, tick), 1.6);
    // a bell's partials are not harmonic: that is what makes it ring rather than buzz
    for (const [f, a, d] of [[1568, 0.2, 0.9], [1568 * 2.76, 0.07, 0.5], [1568 * 5.4, 0.035, 0.3], [784, 0.08, 1.1]] as const) {
      const g = this.env(a, t, 0.002, d, out, 0.9);
      this.osc('sine', f, f * 0.998, t, d + 0.1, g);
    }
    this.duckFor(0.12, 0.75);
  }

  /** a PUNISH: a low stab under the hit, the sound of a mistake being paid for */
  punish(x = 0): void {
    if (!this.ctx) return;
    const t = this.t + 0.02;
    const out = this.pan(x, this.buses.sfx);
    const g = this.env(0.2, t, 0.004, 0.32, out, 0.5);
    const lp = this.filter('lowpass', 1400, 1.2, g);
    for (const f of [98, 146.8, 196]) { this.osc('sawtooth', f, f * 0.94, t, 0.38, lp); this.osc('sawtooth', f * 1.008, f * 0.95, t, 0.38, lp); }
    const sub = this.env(0.5, t, 0.002, 0.3, out);
    this.osc('sine', 70, 40, t, 0.32, sub);
  }

  /** a crumple: they fold. A falling tone and a slow body thud */
  crumple(x = 0): void {
    if (!this.ctx) return;
    const t = this.t;
    const out = this.pan(x, this.buses.sfx);
    const g = this.env(0.16, t + 0.05, 0.03, 0.7, out, 0.7);
    this.osc('triangle', 520, 130, t + 0.05, 0.75, this.filter('lowpass', 1800, 0.8, g));
    const thud = this.env(0.45, t + 0.32, 0.004, 0.35, out, 0.3);
    this.osc('sine', 95, 42, t + 0.32, 0.4, thud);
    this.noiseSrc(t + 0.32, 0.2, this.filter('lowpass', 500, 0.7, this.env(0.25, t + 0.32, 0.003, 0.18, out)));
  }

  /** a combo's grade, NICE (0) to STRIKELIGHT (4): an arpeggio that climbs higher and longer the better it was */
  grade(tier: number): void {
    if (!this.ctx || tier < 0) return;
    const t = this.t;
    const scale = [523.3, 587.3, 659.3, 784, 880, 1046.5, 1174.7, 1318.5]; // C major pentatonic, up an octave
    const n = 2 + tier;
    for (let i = 0; i < n; i++) {
      const f = scale[Math.min(scale.length - 1, i + tier)];
      const tt = t + i * 0.055;
      const g = this.env(0.07 + tier * 0.012, tt, 0.004, 0.35 + (i === n - 1 ? 0.5 : 0), this.buses.sfx, 0.7);
      this.osc('triangle', f, f, tt, 0.9, g);
      if (i === n - 1) this.osc('sine', f * 2, f * 2, tt, 0.9, g);
    }
    if (tier >= 4) {
      // STRIKELIGHT: the whole chord rings out under a crack of thunder
      for (const f of [261.6, 392, 523.3, 659.3]) {
        const g = this.env(0.06, t + 0.25, 0.02, 1.6, this.buses.sfx, 0.9);
        this.osc('sawtooth', f, f, t + 0.25, 1.7, this.filter('lowpass', 2400, 0.6, g));
      }
      this.thunder(0.5, 0.2);
    }
  }

  /** the results screen: an XP tick, a level gained, a thing unlocked, a challenge done */
  reward(kind: 'tick' | 'level' | 'unlock' | 'challenge'): void {
    if (!this.ctx) return;
    const t = this.t;
    if (kind === 'tick') {
      const g = this.env(0.035, t, 0.001, 0.04, this.buses.sfx);
      this.osc('sine', 2200 + Math.random() * 300, 2200, t, 0.06, g);
      return;
    }
    const chords: Record<string, number[]> = {
      level: [392, 493.9, 587.3, 740, 880], unlock: [523.3, 659.3, 784, 1046.5, 1318.5], challenge: [587.3, 740, 880],
    };
    chords[kind].forEach((f, i) => {
      const tt = t + i * (kind === 'unlock' ? 0.07 : 0.045);
      const g = this.env(0.08, tt, 0.006, kind === 'level' ? 1.4 : 0.9, this.buses.sfx, 0.8);
      this.osc('triangle', f, f, tt, 1.5, g);
      this.osc('sine', f * 2.01, f * 2.01, tt, 0.8, this.env(0.02, tt, 0.004, 0.6, this.buses.sfx, 0.8));
    });
  }

  private duckFor(sec: number, to: number): void {
    const t = this.t;
    const g = this.duck.gain;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(to, t, 0.01);
    g.setTargetAtTime(1, t + sec, 0.4);
  }

  // ---------------------------------------------------------------- ambience
  private startRain(): void {
    const ctx = this.ctx!;
    // rain: pinkish noise through a high shelf, and a slow swell
    const n = ctx.sampleRate * 4;
    const b = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < n; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99765 * b0 + w * 0.099; b1 = 0.963 * b1 + w * 0.2965; b2 = 0.57 * b2 + w * 1.0527;
        d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.12;
        // drops: sparse clicks
        if (Math.random() < 0.0009) d[i] += (Math.random() - 0.5) * 0.9;
      }
      // a crossfade at the loop point
      const f = 2000;
      for (let i = 0; i < f; i++) { const k = i / f; d[i] = d[i] * k + d[n - f + i] * (1 - k); }
    }
    const src = ctx.createBufferSource();
    src.buffer = b; src.loop = true; src.loopEnd = (n - 2000) / ctx.sampleRate;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 380;
    const sh = ctx.createBiquadFilter(); sh.type = 'highshelf'; sh.frequency.value = 5000; sh.gain.value = -6;
    const g = ctx.createGain(); g.gain.value = 0.0001;
    g.gain.setTargetAtTime(this.place === 'lake' ? 0.1 : 0.55, ctx.currentTime, 1.2);
    src.connect(hp).connect(sh).connect(g).connect(this.buses.amb);
    src.start();
    // the city: a low drone with a slow beat to it
    const hum = ctx.createOscillator(); hum.type = 'sawtooth'; hum.frequency.value = 55;
    const hum2 = ctx.createOscillator(); hum2.type = 'sawtooth'; hum2.frequency.value = 55.4;
    const hl = ctx.createBiquadFilter(); hl.type = 'lowpass'; hl.frequency.value = 160;
    const hg = ctx.createGain(); hg.gain.value = this.place === 'lake' ? 0 : 0.05;
    hum.connect(hl); hum2.connect(hl); hl.connect(hg).connect(this.buses.amb);
    hum.start(); hum2.start();
    this.rain = { src, g, hum: hg };
  }

  /** where the fight is: the rooftop's rain and city hum, or the lake's hush (the same noise, barely there, no city) */
  setPlace(place: 'roof' | 'lake'): void {
    this.place = place;
    if (!this.ctx || !this.rain) return;
    const t = this.ctx.currentTime;
    this.rain.g.gain.setTargetAtTime(place === 'lake' ? 0.1 : 0.55, t, 0.8);
    this.rain.hum.gain.setTargetAtTime(place === 'lake' ? 0 : 0.05, t, 0.8);
  }

  // ---------------------------------------------------------------- music
  /** a slow, dark pulse in D minor; `intensity` 0..1 (from the fight's closeness) opens it up */
  music(on: boolean): void {
    if (!this.ctx) return;
    this.musicOn = on;
    if (on) { this.nextBeat = Math.max(this.nextBeat, this.t + 0.1); }
  }

  setIntensity(v: number): void { this.intensity = Math.max(0, Math.min(1, v)); }

  /** call every frame: schedules the next beats a little ahead */
  tick(): void {
    if (!this.ctx || !this.musicOn) return;
    const bpm = 96 + this.intensity * 12;
    const spb = 60 / bpm / 2; // eighth notes
    const BASS = [38, 38, 50, 38, 41, 38, 45, 43, 34, 34, 46, 34, 36, 36, 48, 41];
    const CHORDS = [[62, 65, 69], [58, 62, 65], [60, 64, 67], [57, 60, 64]];
    while (this.nextBeat < this.t + 0.2) {
      const t = this.nextBeat;
      const i = this.beat % 16;
      const bar = Math.floor(this.beat / 16) % 4;
      const midi = (n: number) => 440 * Math.pow(2, (n - 69) / 12);
      // bass: a short plucked saw through a lowpass that opens with intensity
      const bn = BASS[(i + bar * 4) % 16] - (bar === 1 ? 2 : 0);
      const g = this.env(0.22, t, 0.004, spb * 1.6, this.musicFilter);
      const lp = this.filter('lowpass', 260 + this.intensity * 900, 4, g);
      this.osc('sawtooth', midi(bn), midi(bn), t, spb * 1.8, lp);
      // kick on 1 and the "and" of 3; a hat that fills in as intensity rises
      if (i % 8 === 0 || (i % 8 === 5 && this.intensity > 0.45)) {
        const k = this.env(0.55, t, 0.002, 0.28, this.musicFilter);
        this.osc('sine', 120, 38, t, 0.3, k);
      }
      if (i % 2 === 1 || this.intensity > 0.6) {
        const h = this.env(0.03 + this.intensity * 0.04, t, 0.001, 0.04, this.musicFilter);
        this.noiseSrc(t, 0.06, this.filter('highpass', 7000, 0.7, h));
      }
      if (i % 8 === 4) {
        const s = this.env(0.08 + this.intensity * 0.06, t, 0.002, 0.16, this.musicFilter, 0.6);
        this.noiseSrc(t, 0.2, this.filter('bandpass', 1800, 0.9, s));
      }
      // pad: a chord per bar, swelling
      if (i === 0) {
        for (const n of CHORDS[bar]) {
          const pg = this.ctx.createGain();
          pg.gain.setValueAtTime(0.0001, t);
          pg.gain.linearRampToValueAtTime(0.03 + this.intensity * 0.02, t + spb * 6);
          pg.gain.linearRampToValueAtTime(0.0001, t + spb * 16);
          const pl = this.filter('lowpass', 1400, 0.5, pg);
          pg.connect(this.musicFilter);
          const s = this.ctx.createGain(); s.gain.value = 0.7; pg.connect(s).connect(this.verbSend);
          this.osc('sawtooth', midi(n), midi(n), t, spb * 16, pl);
          this.osc('sawtooth', midi(n) * 1.004, midi(n) * 1.004, t, spb * 16, pl);
        }
      }
      // an arpeggio that only plays when it's close
      if (this.intensity > 0.55 && i % 2 === 0) {
        const ch = CHORDS[bar];
        const n = ch[(i / 2) % 3] + 12;
        const ag = this.env(0.04, t, 0.003, spb * 1.2, this.musicFilter, 0.5);
        this.osc('square', midi(n), midi(n), t, spb * 1.3, this.filter('lowpass', 2200, 1, ag));
      }
      this.nextBeat += spb;
      this.beat++;
    }
  }
}
