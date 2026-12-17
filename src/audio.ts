/**
 * All sound is synthesized with Web Audio: zero asset loading, sub-10ms latency.
 * SFX fire straight from the keydown handler; music is a look-ahead step sequencer
 * whose layers fade in as the streak grows.
 */

const PENTA = [0, 3, 5, 7, 10];
const hz = (semisFromA4: number) => 440 * Math.pow(2, semisFromA4 / 12);
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

type Layer = 'kick' | 'hat' | 'bass' | 'snare' | 'arp';

function driveCurve(k: number): Float32Array {
  const n = 1024;
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = ((1 + k) * x) / (1 + k * Math.abs(x));
  }
  return c;
}

const BPM = 116;
const STEP = 60 / BPM / 4;
// Bar roots relative to A: A, F, C, G
const ROOTS = [0, -4, 3, -2];

export class Sound {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfx!: GainNode;
  private music!: GainNode;
  private verbIn!: GainNode;
  private bassIn!: BiquadFilterNode;
  private noise!: AudioBuffer;
  private rumble!: AudioBuffer;
  private drive!: WaveShaperNode;
  private layers = {} as Record<Layer, GainNode>;
  private muted = false;
  private timer = 0;
  private step = 0;
  private nextT = 0;
  private intensity = 0;

  get isMuted(): boolean {
    return this.muted;
  }

  /** Must be called from a user gesture (keydown/click). */
  unlock(): void {
    if (!this.ctx) this.init();
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
  }

  private init(): void {
    let ctx: AudioContext;
    try {
      ctx = new AudioContext({ latencyHint: 'interactive' });
    } catch {
      return;
    }
    this.ctx = ctx;

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 12;
    comp.ratio.value = 4;
    comp.attack.value = 0.003;
    comp.release.value = 0.2;
    comp.connect(ctx.destination);

    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.9;
    this.master.connect(comp);

    this.sfx = ctx.createGain();
    this.sfx.gain.value = 1;
    this.sfx.connect(this.master);

    // Soft-clip drive: gives booms grit so they read as explosions, not tones.
    this.drive = ctx.createWaveShaper();
    this.drive.curve = driveCurve(7);
    this.drive.oversample = '4x';
    const driveOut = ctx.createGain();
    driveOut.gain.value = 0.75;
    this.drive.connect(driveOut);
    driveOut.connect(this.sfx);

    this.music = ctx.createGain();
    this.music.gain.value = 0.34;
    this.music.connect(this.master);

    // Small synthetic room reverb
    const len = Math.floor(ctx.sampleRate * 1.6);
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.4);
    }
    const verb = ctx.createConvolver();
    verb.buffer = ir;
    const verbOut = ctx.createGain();
    verbOut.gain.value = 0.32;
    this.verbIn = ctx.createGain();
    this.verbIn.connect(verb);
    verb.connect(verbOut);
    verbOut.connect(this.master);

    this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const nd = this.noise.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;

    // Brown noise for low rumble tails
    this.rumble = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
    const rd = this.rumble.getChannelData(0);
    let last = 0;
    for (let i = 0; i < rd.length; i++) {
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      rd[i] = last * 3.5;
    }

    for (const name of ['kick', 'hat', 'bass', 'snare', 'arp'] as Layer[]) {
      const g = ctx.createGain();
      g.gain.value = 0;
      g.connect(this.music);
      this.layers[name] = g;
    }
    this.bassIn = ctx.createBiquadFilter();
    this.bassIn.type = 'lowpass';
    this.bassIn.frequency.value = 520;
    this.bassIn.Q.value = 6;
    this.bassIn.connect(this.layers.bass);
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.03);
  }

  // ---------- primitives ----------

  private tone(
    type: OscillatorType,
    f0: number,
    f1: number | null,
    t: number,
    attack: number,
    decay: number,
    peak: number,
    dest: AudioNode,
    send = 0,
  ): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + attack + decay);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    o.connect(g);
    g.connect(dest);
    if (send > 0) {
      const s = ctx.createGain();
      s.gain.value = send;
      g.connect(s);
      s.connect(this.verbIn);
    }
    o.start(t);
    o.stop(t + attack + decay + 0.05);
  }

  private hiss(
    t: number,
    attack: number,
    decay: number,
    peak: number,
    type: BiquadFilterType,
    f0: number,
    f1: number | null,
    q: number,
    dest: AudioNode,
    send = 0,
    buffer: AudioBuffer = this.noise,
  ): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    if (f1) f.frequency.exponentialRampToValueAtTime(f1, t + attack + decay);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    src.connect(f);
    f.connect(g);
    g.connect(dest);
    if (send > 0) {
      const s = ctx.createGain();
      s.gain.value = send;
      g.connect(s);
      s.connect(this.verbIn);
    }
    src.start(t, Math.random() * 0.5);
    src.stop(t + attack + decay + 0.05);
  }

  /** Per-event stereo bus, released after the sound finishes. */
  private panBus(p: number, life: number): AudioNode {
    const n = this.ctx!.createStereoPanner();
    n.pan.value = Math.max(-1, Math.min(1, p));
    n.connect(this.sfx);
    window.setTimeout(() => n.disconnect(), (life + 0.4) * 1000);
    return n;
  }

  /** Rubble: a cluster of tiny filtered noise ticks that thin out over time. */
  private grains(t: number, dur: number, count: number, peak: number, fLo: number, fHi: number, dest: AudioNode): void {
    for (let i = 0; i < count; i++) {
      const k = i / count;
      const ti = t + dur * Math.pow(k, 1.7) + rand(0, 0.012);
      const amp = peak * Math.pow(1 - k, 1.3) * rand(0.45, 1);
      const f = fLo * Math.pow(fHi / fLo, Math.random());
      this.hiss(ti, 0.0008, rand(0.006, 0.03), Math.max(0.002, amp), 'bandpass', f, null, rand(1.5, 5), dest);
    }
  }

  /** Glass/ceramic shatter: short inharmonic high partials. */
  private shards(t: number, count: number, peak: number, dest: AudioNode, send = 0): void {
    for (let i = 0; i < count; i++) {
      const f = rand(2600, 7800);
      this.tone('sine', f, null, t + rand(0, 0.07), 0.0005, rand(0.04, 0.18), peak * rand(0.4, 1), dest, send);
    }
  }

  private get now(): number | null {
    return this.ctx && this.ctx.state === 'running' ? this.ctx.currentTime : null;
  }

  // ---------- sound effects ----------

  /** Mechanical key "thock". Plays on every keypress. */
  click(): void {
    const t = this.now;
    if (t === null) return;
    const r = rand(0.88, 1.12);
    this.hiss(t, 0.001, 0.028, 0.32, 'bandpass', 3400 * r, null, 1.4, this.sfx);
    this.tone('sine', 165 * r, 70, t, 0.002, 0.07, 0.55, this.sfx);
    this.tone('triangle', 1900 * r, null, t, 0.001, 0.014, 0.08, this.sfx);
  }

  /**
   * Correct letter: a small explosion. Crack transient, gritty pitch-drop boom,
   * a blast of filtered noise, rubble ticks and a few glass shards. A quiet
   * pitched ping on top still climbs with the streak.
   * @param pan -1 (left) .. 1 (right), from the key's position.
   */
  hit(streak: number, pan = 0): void {
    const t = this.now;
    if (t === null) return;
    const out = this.panBus(pan, 0.5);
    const v = rand(0.9, 1.1);
    this.hiss(t, 0.0005, 0.016, 0.95, 'highpass', 2400 * v, null, 0.7, out);
    this.tone('sine', 200 * v, 46, t, 0.001, 0.13, 0.95, this.drive);
    this.tone('triangle', 96 * v, 38, t, 0.001, 0.1, 0.4, this.drive);
    this.hiss(t, 0.001, 0.15, 0.6, 'lowpass', 7500, 520, 0.9, out, 0.18);
    this.grains(t + 0.012, 0.17, 10, 0.38, 1100, 6800, out);
    this.shards(t + 0.004, 3, 0.05, out, 0.2);

    const i = Math.max(0, streak - 1);
    const semis = Math.min(24, PENTA[i % 5] + 12 * Math.floor(i / 5));
    this.tone('triangle', hz(3 + semis), null, t, 0.002, 0.16, 0.12, out, 0.3);
  }

  /** Whole word destroyed: big detonation with a long rubble cascade. */
  wordDone(mult: number, len: number, pan = 0): void {
    const t = this.now;
    if (t === null) return;
    const out = this.panBus(pan * 0.5, 1.4);
    this.hiss(t, 0.0005, 0.03, 1, 'highpass', 1500, null, 0.7, out);
    this.tone('sine', 150, 27, t, 0.002, 0.55, 1, this.drive);
    this.tone('sine', 72, 24, t + 0.01, 0.003, 0.75, 0.65, this.sfx);
    this.hiss(t, 0.002, 0.55, 0.9, 'lowpass', 9500, 200, 0.8, out, 0.35);
    this.hiss(t + 0.01, 0.01, 0.9, 0.6, 'lowpass', 420, 60, 0.5, this.sfx, 0, this.rumble);
    this.grains(t + 0.02, 0.65, 24 + len * 2, 0.5, 650, 7200, out);
    this.shards(t + 0.01, 9, 0.08, out, 0.4);

    const root = 3 + Math.min(12, (mult - 1) * 2);
    [0, 7, 12].forEach((s, i) => this.tone('triangle', hz(root + s), null, t + 0.02 + i * 0.03, 0.004, 0.3, 0.08, out, 0.45));
  }

  /** Wrong key: a dull dud, like a misfire. */
  miss(): void {
    const t = this.now;
    if (t === null) return;
    this.tone('sine', 130, 55, t, 0.002, 0.14, 0.7, this.drive);
    this.hiss(t, 0.001, 0.1, 0.4, 'bandpass', 520, 240, 1.4, this.sfx);
    this.tone('sawtooth', 92, 64, t, 0.003, 0.2, 0.05, this.sfx);
  }

  /** A word slams into the keyboard: metal clang, heavy slam, collapsing debris. */
  crash(pan = 0): void {
    const t = this.now;
    if (t === null) return;
    const out = this.panBus(pan * 0.6, 2.2);
    const clang: [number, number][] = [
      [211, 0.5],
      [337, 0.42],
      [523, 0.34],
      [794, 0.24],
      [1187, 0.16],
    ];
    for (const [f, a] of clang) this.tone('triangle', f, f * 0.96, t, 0.001, rand(0.35, 0.75), a * 0.5, out, 0.45);
    this.hiss(t, 0.0005, 0.045, 1, 'highpass', 900, null, 0.6, out);
    this.tone('sine', 115, 22, t, 0.002, 0.95, 1, this.drive);
    this.hiss(t, 0.002, 1.15, 0.95, 'lowpass', 6500, 85, 0.8, out, 0.4);
    this.hiss(t + 0.02, 0.02, 1.7, 0.75, 'lowpass', 320, 40, 0.5, this.sfx, 0, this.rumble);
    this.grains(t + 0.04, 1.25, 48, 0.58, 380, 5200, out);
    this.shards(t + 0.02, 12, 0.1, out, 0.5);
  }

  uiTick(): void {
    const t = this.now;
    if (t === null) return;
    this.tone('triangle', 1300 * rand(0.95, 1.05), null, t, 0.001, 0.05, 0.12, this.sfx);
  }

  uiSelect(): void {
    const t = this.now;
    if (t === null) return;
    [0, 4, 7, 12].forEach((s, i) => this.tone('triangle', hz(3 + s), null, t + i * 0.06, 0.004, 0.25, 0.18, this.sfx, 0.4));
  }

  deny(): void {
    const t = this.now;
    if (t === null) return;
    this.tone('square', 150, null, t, 0.003, 0.08, 0.09, this.sfx);
    this.tone('square', 110, null, t + 0.1, 0.003, 0.12, 0.09, this.sfx);
  }

  levelStart(): void {
    const t = this.now;
    if (t === null) return;
    this.hiss(t, 0.35, 0.3, 0.35, 'bandpass', 300, 5000, 2, this.sfx, 0.3);
    this.tone('sine', 110, 55, t + 0.6, 0.005, 0.5, 0.6, this.sfx);
  }

  surge(): void {
    const t = this.now;
    if (t === null) return;
    for (let i = 0; i < 3; i++) this.tone('sawtooth', 620, 880, t + i * 0.14, 0.005, 0.1, 0.08, this.sfx);
  }

  powerDown(): void {
    const t = this.now;
    if (t === null) return;
    this.tone('sawtooth', 320, 38, t, 0.005, 0.55, 0.14, this.sfx);
    this.hiss(t, 0.003, 0.12, 0.3, 'bandpass', 900, null, 3, this.sfx);
  }

  powerUp(): void {
    const t = this.now;
    if (t === null) return;
    this.tone('sawtooth', 60, 300, t, 0.01, 0.35, 0.1, this.sfx);
  }

  gameOver(): void {
    const t = this.now;
    if (t === null) return;
    [7, 3, 0, -5].forEach((s, i) => this.tone('triangle', hz(s - 12), null, t + 0.25 + i * 0.16, 0.005, 0.4, 0.2, this.sfx, 0.4));
  }

  win(): void {
    const t = this.now;
    if (t === null) return;
    [0, 4, 7, 12, 16, 19, 24].forEach((s, i) =>
      this.tone('triangle', hz(3 + s), null, t + i * 0.07, 0.004, 0.45, 0.17, this.sfx, 0.5),
    );
    this.tone('sine', 110, 55, t, 0.005, 0.6, 0.5, this.sfx);
  }

  // ---------- adaptive music ----------

  startMusic(): void {
    if (!this.ctx || this.timer) return;
    this.step = 0;
    this.nextT = this.ctx.currentTime + 0.08;
    this.timer = window.setInterval(() => this.schedule(), 25);
    this.setIntensity(this.intensity, true);
  }

  stopMusic(): void {
    if (this.timer) window.clearInterval(this.timer);
    this.timer = 0;
    if (!this.ctx) return;
    for (const g of Object.values(this.layers)) g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
  }

  /** 0..1, usually the streak glow. Layers fade in as it rises. */
  setIntensity(x: number, force = false): void {
    if (!force && Math.abs(x - this.intensity) < 0.01) return;
    this.intensity = x;
    if (!this.ctx || !this.timer) return;
    const t = this.ctx.currentTime;
    const set = (l: Layer, v: number) => this.layers[l].gain.setTargetAtTime(v, t, 0.35);
    set('kick', 0.85);
    set('hat', 0.55 * smooth(0.08, 0.22, x));
    set('bass', 0.7 * smooth(0.2, 0.38, x));
    set('snare', 0.6 * smooth(0.4, 0.55, x));
    set('arp', 0.5 * smooth(0.62, 0.8, x));
  }

  private schedule(): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    while (this.nextT < ctx.currentTime + 0.12) {
      this.playStep(this.step, this.nextT);
      this.nextT += STEP;
      this.step = (this.step + 1) % 64;
    }
  }

  private playStep(step: number, t: number): void {
    const s = step % 16;
    const root = ROOTS[Math.floor(step / 16) % 4];
    const L = this.layers;
    if (s % 4 === 0) this.tone('sine', 150, 44, t, 0.002, 0.24, 0.9, L.kick);
    if (s % 4 === 2) this.hiss(t, 0.001, 0.04, 0.3, 'highpass', 8000, null, 0.7, L.hat);
    else if (this.intensity > 0.55) this.hiss(t, 0.001, 0.02, 0.12, 'highpass', 9500, null, 0.7, L.hat);
    if (s === 4 || s === 12) {
      this.hiss(t, 0.002, 0.14, 0.45, 'bandpass', 1700, null, 0.8, L.snare, 0.35);
      this.tone('triangle', 210, 150, t, 0.002, 0.08, 0.25, L.snare);
    }
    if ([0, 3, 6, 10, 12, 14].includes(s)) {
      const f = hz(root - 36) * (s === 14 ? 2 : 1);
      this.tone('sawtooth', f, null, t, 0.005, STEP * 1.6, 0.5, this.bassIn);
    }
    if (s % 2 === 0) {
      const n = PENTA[(step / 2) % 5 | 0] + 12 * ((step >> 3) & 1);
      this.tone('triangle', hz(root + n), null, t, 0.003, 0.12, 0.13, L.arp, 0.4);
    }
  }
}
