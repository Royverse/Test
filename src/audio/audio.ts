// Every sound is synthesised: no samples to download, and each one is shaped by what caused it (how heavy the hit,
// which height, a counter, a block). A rooftop in the rain: rain and the city's hum sit under everything; the music is
// a slow pulse that leans in as the fight gets close and drops away for a knockout.
//
// Depth (docs/RESEARCH_CONTACT.md, "Sound with depth"): a hit is built the way impact sounds are layered for film and games, a
// transient (the click of contact, a few milliseconds), a body (the thwack, a band of noise and a pitched knock that
// drops fast), a sub (a sine falling from ~90 Hz, pushed through a saturator so its overtones carry on a phone's
// speaker, which can't play the fundamental itself) and a tail (a short dense room for weight and a long dark hall).
// The bus is warmed below and softened above, glued by a slow compressor that lets the transients through, and
// caught by a limiter. Nothing rings high and thin any more: the Light's shimmer sits an octave or two lower.
type Bus = 'sfx' | 'music' | 'amb';

export class Audio {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private buses!: Record<Bus, GainNode>;
  private verb!: ConvolverNode;
  private verbSend!: GainNode;
  private room!: ConvolverNode;
  private roomSend!: GainNode;
  private curves = new Map<number, Float32Array>();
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
    // the master: warmth under (a low shelf), the harsh top softened, a slow glue compressor that lets each transient
    // through before it acts, then a limiter so a pile of hits can't clip
    const warm = ctx.createBiquadFilter(); warm.type = 'lowshelf'; warm.frequency.value = 150; warm.gain.value = 3.5;
    const soft = ctx.createBiquadFilter(); soft.type = 'highshelf'; soft.frequency.value = 6500; soft.gain.value = -3;
    const glue = ctx.createDynamicsCompressor();
    glue.threshold.value = -18; glue.knee.value = 8; glue.ratio.value = 3; glue.attack.value = 0.012; glue.release.value = 0.22;
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -2.5; limit.knee.value = 0; limit.ratio.value = 20; limit.attack.value = 0.001; limit.release.value = 0.08;
    this.master = ctx.createGain();
    this.master.gain.value = this.enabled ? this.volume : 0;
    this.master.connect(warm).connect(soft).connect(glue).connect(limit).connect(ctx.destination);
    this.duck = ctx.createGain();
    this.duck.connect(this.master);
    this.buses = { sfx: ctx.createGain(), music: ctx.createGain(), amb: ctx.createGain() };
    this.buses.sfx.gain.value = 1;
    this.buses.music.gain.value = 0.34;
    this.buses.amb.gain.value = 0.5;
    this.buses.sfx.connect(this.master);
    this.buses.music.connect(this.duck);
    this.buses.amb.connect(this.duck);
    // the hall: a long, dark tail (open sky and the towers round the roof); the room: short and dense, the weight
    // that makes a hit sound like it happened somewhere
    this.verb = ctx.createConvolver();
    this.verb.buffer = this.impulse(2.8, 3.2, 0.022, 0.42);
    this.verbSend = ctx.createGain();
    this.verbSend.gain.value = 0.32;
    this.verbSend.connect(this.verb).connect(this.master);
    this.room = ctx.createConvolver();
    this.room.buffer = this.impulse(0.42, 2.2, 0.004, 0.7);
    this.roomSend = ctx.createGain();
    this.roomSend.gain.value = 0.5;
    this.roomSend.connect(this.room).connect(this.master);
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

  /** a reverb's impulse: decaying noise, darker as it dies (the air takes the highs first), each side its own (width),
   *  after a pre-delay so the dry hit stays clear in front of it. bright: how open the start is (0..1) */
  private impulse(sec: number, decay: number, pre = 0, bright = 0.5): AudioBuffer {
    const ctx = this.ctx!;
    const n = Math.floor(ctx.sampleRate * sec), p0 = Math.floor(ctx.sampleRate * pre);
    const b = ctx.createBuffer(2, n + p0, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < n; i++) {
        const t = i / n;
        lp += ((Math.random() * 2 - 1) - lp) * Math.max(0.04, bright - t * bright * 0.85);
        d[p0 + i] = lp * Math.pow(1 - t, decay) * (c ? 1 : 0.92);
      }
    }
    return b;
  }

  /** a soft saturator (tanh): gives a low sine the overtones a small speaker can play */
  private shaper(drive: number, out: AudioNode): WaveShaperNode {
    const ctx = this.ctx!;
    const k = Math.round(drive * 10);
    let c = this.curves.get(k);
    if (!c) {
      c = new Float32Array(1024);
      const norm = Math.tanh(drive);
      for (let i = 0; i < c.length; i++) { const x = (i / (c.length - 1)) * 2 - 1; c[i] = Math.tanh(x * drive) / norm; }
      this.curves.set(k, c);
    }
    const w = ctx.createWaveShaper();
    w.curve = c as Float32Array<ArrayBuffer>; w.oversample = '2x';
    w.connect(out);
    return w;
  }

  /** the sub: a sine falling f0 to f1, driven, under an envelope; into the room so it has a space round it */
  private sub(t: number, f0: number, f1: number, dur: number, peak: number, out: AudioNode, drive = 2.4, room = 0.25, verb = 0.15): void {
    const g = this.env(peak, t, 0.003, dur, out, verb);
    if (room > 0) { const r = this.ctx!.createGain(); r.gain.value = room; g.connect(r).connect(this.roomSend); }
    this.osc('sine', f0, f1, t, dur + 0.05, this.shaper(drive, g));
  }

  /** a send to the short room */
  private toRoom(g: AudioNode, amt: number): void {
    const r = this.ctx!.createGain(); r.gain.value = amt; g.connect(r).connect(this.roomSend);
  }

  private get t(): number { return this.ctx ? this.ctx.currentTime : 0; }

  /** variation, so the twentieth hit of a fight doesn't sound like the first (the machine-gun effect): each sound is
   *  nudged in pitch (a ratio within ±cents) and in level (within ±dB), and never twice the same way in a row */
  private lastVary = 0;
  private vary(cents: number, db: number): { f: number; g: number } {
    let r = Math.random() * 2 - 1;
    if (Math.abs(r - this.lastVary) < 0.3) r = r > 0 ? r - 0.6 : r + 0.6;
    this.lastVary = r;
    return { f: Math.pow(2, (r * cents) / 1200), g: Math.pow(10, ((Math.random() * 2 - 1) * db) / 20) };
  }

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
    const v = this.vary(120, 2);
    const dur = (0.13 + power * 0.16) / Math.sqrt(v.f);
    const out = this.pan(x, this.buses.sfx);
    // the cut: a band of noise that sweeps up as the limb comes through and falls away behind it (lower than it was:
    // a body moving, not a whistle)
    const g = this.env((0.2 + power * 0.22) * v.g, t, dur * 0.5, dur * 0.65, out, 0.12);
    const bp = this.filter('bandpass', 500, 1.1, g);
    bp.frequency.setValueAtTime((260 + power * 120) * v.f, t);
    bp.frequency.exponentialRampToValueAtTime((1300 + power * 900) * v.f, t + dur * 0.5);
    bp.frequency.exponentialRampToValueAtTime(380, t + dur * 1.1);
    this.noiseSrc(t, dur * 1.3, bp);
    // and the air it shoves: a low push under a heavy
    if (power > 0.3) {
      const g2 = this.env(0.16 + power * 0.22, t + dur * 0.2, dur * 0.3, dur * 0.6, out);
      this.noiseSrc(t, dur * 1.2, this.filter('lowpass', 260 + power * 120, 0.9, g2), 0.6);
    }
  }

  /** a strike lands: the body's thump, the crack of the contact, and obsidian ringing like struck glass */
  impact(power: number, level: number, counter: boolean, x = 0, combo = 0): void {
    if (!this.ctx) return;
    const t = this.t;
    const out = this.pan(x, this.buses.sfx);
    // each hit its own: a little higher or lower, louder or softer; and up a step with each hit of a combo (to a
    // third up), so a long one climbs
    const v = this.vary(70, 1.5);
    const F = v.f * Math.pow(2, Math.min(4, Math.max(0, combo - 1)) * 0.75 / 12);
    const P = (0.55 + power * 0.6) * v.g;
    // 1. the transient: the click of contact, a few milliseconds
    const g1 = this.env(0.28 + power * 0.18, t, 0.0008, 0.018 + power * 0.01, out);
    this.noiseSrc(t, 0.05, this.filter('bandpass', (3000 - power * 900) * F, 0.8, g1), 1.1);
    // 2. the body: the thwack, a band of noise falling through the mids, and a pitched knock that drops fast (a low
    //    hit, to the legs, knocks lower)
    const g2 = this.env(0.5 * P, t, 0.0015, 0.07 + power * 0.09, out, 0.18);
    this.toRoom(g2, 0.45);
    const bp = this.filter('bandpass', 900, 0.9, g2);
    bp.frequency.setValueAtTime((1100 - level * 120) * F, t);
    bp.frequency.exponentialRampToValueAtTime(260, t + 0.09 + power * 0.08);
    this.noiseSrc(t, 0.25, bp, 0.85);
    const g3 = this.env(0.55 * P, t, 0.002, 0.085 + power * 0.07, out, 0.1);
    this.toRoom(g3, 0.3);
    this.osc('triangle', (230 + power * 50 - level * 25) * F, 75 * F, t, 0.12 + power * 0.08, this.filter('lowpass', 1400, 0.7, g3));
    // 3. the sub: felt more than heard; its overtones are what the phone plays
    this.sub(t, (95 - level * 8 + power * 10) * Math.sqrt(F), 36, 0.26 + power * 0.32, 0.85 * P, out, 2.2 + power * 1.4, 0.3, 0.2);
    // 4. the tail: a heavy's weight settling, low noise into the room and the hall
    if (power > 0.45) {
      const g4 = this.env(0.3 * power, t + 0.01, 0.01, 0.3 + power * 0.25, out, 0.6);
      this.toRoom(g4, 0.6);
      this.noiseSrc(t, 0.6, this.filter('lowpass', 320, 0.8, g4), 0.5);
    }
    if (counter) {
      // a counter: the Light cracks in them, a dark struck metal (low, inharmonic, short) and a deeper drop
      const base = 196 + Math.random() * 8;
      for (const [r, a, d] of [[1, 0.16, 0.7], [2.76, 0.07, 0.45], [5.4, 0.03, 0.3]] as const) {
        const g = this.env(a, t + 0.006, 0.002, d, out, 0.7);
        this.osc('sine', base * r, base * r * 0.996, t, d + 0.1, g);
      }
      this.sub(t + 0.015, 70, 26, 0.6, 0.7, out, 3, 0.35, 0.4);
    }
    if (power > 0.6) this.duckFor(0.12 + power * 0.1, 0.35);
  }

  /** blocked: a hard shield clack, no body */
  block(power: number, x = 0): void {
    if (!this.ctx) return;
    const t = this.t;
    const out = this.pan(x, this.buses.sfx);
    // forearms taking it: a dull clack (no ring), the thud through them into the stance, a little of the room
    const v = this.vary(90, 1.5);
    const g = this.env((0.34 + power * 0.22) * v.g, t, 0.001, 0.05 + power * 0.03, out, 0.2);
    this.toRoom(g, 0.5);
    this.noiseSrc(t, 0.1, this.filter('bandpass', 1500 * v.f, 1.6, g), 1.1 * v.f);
    const g2 = this.env((0.4 + power * 0.25) * v.g, t, 0.002, 0.09 + power * 0.06, out, 0.1);
    this.osc('triangle', (180 + power * 30) * v.f, 80 * v.f, t, 0.14, this.filter('lowpass', 900, 0.7, g2));
    this.sub(t, 85, 45, 0.14 + power * 0.12, 0.45 + power * 0.3, out, 1.8, 0.2, 0.05);
  }

  guardBreak(x = 0): void {
    if (!this.ctx) return;
    const t = this.t;
    const out = this.pan(x, this.buses.sfx);
    // the guard shatters: shards, lower and darker than glass, over a heavy drop
    for (let i = 0; i < 7; i++) {
      const tt = t + i * 0.02 + Math.random() * 0.02;
      const g = this.env(0.08, tt, 0.001, 0.2 + Math.random() * 0.25, out, 0.6);
      this.osc('triangle', 700 + Math.random() * 1600, 600 + Math.random() * 1200, tt, 0.5, this.filter('lowpass', 2600, 0.7, g));
    }
    const g = this.env(0.55, t, 0.002, 0.3, out, 0.4);
    this.toRoom(g, 0.5);
    this.noiseSrc(t, 0.4, this.filter('bandpass', 1100, 0.7, g));
    this.sub(t, 100, 30, 0.55, 0.95, out, 3, 0.4, 0.3);
    this.duckFor(0.3, 0.6);
  }

  grab(x = 0): void {
    if (!this.ctx) return;
    const t = this.t;
    const out = this.pan(x, this.buses.sfx);
    const g = this.env(0.45, t, 0.002, 0.12, out, 0.15);
    this.toRoom(g, 0.4);
    this.noiseSrc(t, 0.15, this.filter('lowpass', 700, 1, g));
    this.sub(t, 150, 70, 0.16, 0.5, out, 2, 0.2, 0);
  }

  land(hard: boolean, x = 0): void {
    if (!this.ctx) return;
    const t = this.t;
    const out = this.pan(x, this.buses.sfx);
    // wet: a splash of filtered noise, then the body meeting the roof
    const g = this.env(hard ? 0.45 : 0.18, t, 0.004, hard ? 0.32 : 0.16, out, 0.2);
    const f = this.filter('bandpass', 1500, 0.8, g);
    f.frequency.setValueAtTime(2200, t);
    f.frequency.exponentialRampToValueAtTime(500, t + 0.3);
    this.noiseSrc(t, 0.4, f);
    if (hard) {
      const g3 = this.env(0.35, t, 0.003, 0.2, out, 0.3);
      this.toRoom(g3, 0.6);
      this.noiseSrc(t, 0.3, this.filter('lowpass', 380, 0.8, g3), 0.6);
    }
    this.sub(t, hard ? 90 : 120, hard ? 30 : 45, hard ? 0.38 : 0.14, hard ? 1.0 : 0.4, out, hard ? 3 : 2, hard ? 0.45 : 0.15, 0.15);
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
    const t0 = this.t;
    const out = this.pan(x, this.buses.sfx);
    // the beat: the hit's own sound is cut, and for a moment there is nothing, the world held; then the boom (the
    // picture holds still the same moment, main.ts beat.hold)
    const gap = 0.12;
    this.buses.sfx.gain.cancelScheduledValues(t0);
    this.buses.sfx.gain.setValueAtTime(this.buses.sfx.gain.value, t0);
    this.buses.sfx.gain.linearRampToValueAtTime(0.08, t0 + 0.02);
    this.buses.sfx.gain.setValueAtTime(0.08, t0 + gap - 0.005);
    this.buses.sfx.gain.linearRampToValueAtTime(1, t0 + gap);
    const t = t0 + gap;
    // a crack on the instant of the cut, bright and dry, so the cut reads as a blow and not a dropout
    const crack = this.env(0.5, t0, 0.0005, 0.03, this.master);
    this.noiseSrc(t0, 0.05, this.filter('highpass', 2500, 0.7, crack), 1.3);
    this.sub(t, 85, 22, 1.8, 1.1, out, 3.2, 0.5, 0.9);
    const g2 = this.env(0.55, t, 0.002, 0.5, out, 1);
    this.toRoom(g2, 0.5);
    this.noiseSrc(t, 0.6, this.filter('lowpass', 1400, 0.7, g2));
    // the Light going out of them: a low struck chord, long into the hall
    for (let i = 0; i < 5; i++) {
      const tt = t + 0.02 + i * 0.05;
      const r = [1, 1.5, 2, 2.76, 3][i];
      const ge = this.env(0.07, tt, 0.002, 1.4, out, 1);
      this.osc('sine', 220 * r, 218 * r, tt, 1.5, ge);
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
    const g = this.env(0.45 * power + 0.2, t, 0.001, 0.22, out, 0.7);
    this.toRoom(g, 0.4);
    this.noiseSrc(t, 0.3, this.filter('bandpass', 1400, 0.6, g), 1.2);
    this.sub(t, 110, 34, 0.35 + power * 0.2, 0.6 * power + 0.3, out, 2.8, 0.35, 0.4);
    const g3 = this.env(0.09, t + 0.01, 0.002, 0.6, out, 1);
    this.osc('triangle', 1200, 600, t, 0.6, this.filter('lowpass', 2200, 0.7, g3));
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
    const g = this.env(0.9, t, 0.001, 0.28, out, 1);
    this.toRoom(g, 0.5);
    this.noiseSrc(t, 0.35, this.filter('highpass', 500, 0.5, g), 1.5);
    this.sub(t, 90, 26, 0.9, 1.1, out, 3.4, 0.45, 0.7);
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
    this.toRoom(g, 0.5);
    this.noiseSrc(t, 0.3, this.filter('highpass', 700, 0.5, g), 1.6);
    this.sub(t, 95, 22, 1.1, 1.2, out, 3.6, 0.5, 0.8);
    // the bolt's ring: struck dark metal, not glass
    for (let i = 0; i < 4; i++) {
      const r = [1, 2.76, 5.4, 8.93][i];
      const ge = this.env(0.12 / (i + 1), t + 0.01, 0.002, 1.2, out, 1);
      this.osc('sine', 330 * r, 322 * r, t, 1.3, ge);
    }
    this.thunder(1, 0.05);
    this.duckFor(0.8, 0.25);
  }

  /** a Burst gathers: the air pulled in (a reversed swell), a low drone rising under it */
  burstGather(x = 0): void {
    if (!this.ctx) return;
    const t = this.t;
    const out = this.pan(x, this.buses.sfx);
    const g = this.env(0.4, t, 0.1, 0.03, out, 0.5);
    const bp = this.filter('bandpass', 600, 1.2, g);
    bp.frequency.setValueAtTime(300, t);
    bp.frequency.exponentialRampToValueAtTime(2600, t + 0.12);
    this.noiseSrc(t, 0.16, bp, 1.2);
    const g2 = this.env(0.35, t, 0.1, 0.05, out, 0.4);
    this.osc('sawtooth', 48, 96, t, 0.16, this.filter('lowpass', 420, 3, this.shaper(2, g2)));
    this.duckFor(0.25, 0.4);
  }

  /** ...and breaks out: the biggest boom in the game that isn't a knockout, the blast through the room and the hall */
  burstWave(power: number, x = 0): void {
    if (!this.ctx) return;
    const t = this.t;
    const out = this.pan(x, this.buses.sfx);
    const g = this.env(0.75 * power + 0.2, t, 0.001, 0.4, out, 0.9);
    this.toRoom(g, 0.6);
    const bp = this.filter('bandpass', 2000, 0.6, g);
    bp.frequency.setValueAtTime(2600, t);
    bp.frequency.exponentialRampToValueAtTime(240, t + 0.45);
    this.noiseSrc(t, 0.5, bp, 1);
    this.sub(t, 80, 24, 1.0, 1.15, out, 3.4, 0.5, 0.8);
    for (const [f, a] of [[146.8, 0.1], [220, 0.07], [293.7, 0.05]] as const) {
      const ge = this.env(a, t + 0.01, 0.004, 1.1, out, 1);
      this.osc('triangle', f, f * 0.98, t, 1.2, this.filter('lowpass', 1600, 0.7, ge));
    }
    this.duckFor(0.5, 0.3);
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
