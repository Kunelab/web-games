/**
 * The car heard: the engine's firing note (two pulses a turn for four cylinders) through a filter
 * that opens with the load, and the tyres' squeal when they slip. Web Audio, started on the first
 * key or click (browsers keep sound off until then).
 */
export class EngineSound {
  private ctx: AudioContext | null = null;
  private engine: { a: OscillatorNode; b: OscillatorNode; filter: BiquadFilterNode; gain: GainNode } | null = null;
  private squeal: { gain: GainNode; filter: BiquadFilterNode } | null = null;
  private master: GainNode | null = null;
  muted = false;

  /** Call from a user gesture. */
  start(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);
    this.master = master;

    const a = ctx.createOscillator();
    a.type = 'sawtooth';
    const b = ctx.createOscillator();
    b.type = 'triangle';
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 3;
    const gain = ctx.createGain();
    gain.gain.value = 0.15;
    a.connect(filter);
    b.connect(filter);
    filter.connect(gain).connect(master);
    a.start();
    b.start();
    this.engine = { a, b, filter, gain };

    // Squeal: noise through a narrow band.
    const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let k = 0; k < data.length; k++) data[k] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 1100;
    band.Q.value = 6;
    const sGain = ctx.createGain();
    sGain.gain.value = 0;
    src.connect(band).connect(sGain).connect(master);
    src.start();
    this.squeal = { gain: sGain, filter: band };
  }

  /** `on` while driving; rpm, throttle 0–1, the worst tyre slip (0 none, 1 and over sliding). */
  update(on: boolean, rpm: number, throttle: number, slip: number): void {
    if (!this.ctx || !this.engine || !this.squeal || !this.master) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(on && !this.muted ? 0.5 : 0, t, 0.15);
    const firing = (rpm / 60) * 2;
    this.engine.a.frequency.setTargetAtTime(firing, t, 0.03);
    this.engine.b.frequency.setTargetAtTime(firing / 2, t, 0.03);
    this.engine.filter.frequency.setTargetAtTime(250 + firing * (2 + 6 * throttle), t, 0.05);
    this.engine.gain.gain.setTargetAtTime(0.08 + 0.12 * throttle, t, 0.05);
    const squeal = Math.min(Math.max(slip - 0.6, 0) / 0.8, 1);
    this.squeal.gain.gain.setTargetAtTime(squeal * 0.12, t, 0.05);
    this.squeal.filter.frequency.setTargetAtTime(900 + 500 * squeal, t, 0.1);
  }
}
