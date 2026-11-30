/**
 * The car heard: the engine (engine-worklet.ts: a small three-cylinder, firing pulse by pulse
 * through its exhaust) and the tyres' squeal when they slip. Web Audio, started on the first key
 * or click (browsers keep sound off until then).
 */
import workletUrl from './engine-worklet.ts?worker&url';

export class EngineSound {
  private ctx: AudioContext | null = null;
  private engine: AudioWorkletNode | null = null;
  private squeal: { gain: GainNode; filter: BiquadFilterNode } | null = null;
  private master: GainNode | null = null;
  /** How hard the engine pulls, smoothed: the pedal, and a little more while the revs climb. */
  private load = 0;
  private lastRpm = 0;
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

    void ctx.audioWorklet
      ?.addModule(workletUrl)
      .then(() => {
        const node = new AudioWorkletNode(ctx, 'engine', { numberOfInputs: 0, outputChannelCount: [1] });
        const gain = ctx.createGain();
        gain.gain.value = 0.6;
        node.connect(gain).connect(master);
        this.engine = node;
      })
      .catch((error: unknown) => console.warn('engine sound:', error));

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
    if (!this.ctx || !this.squeal || !this.master) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(on && !this.muted ? 0.5 : 0, t, 0.15);
    // Climbing revs pull harder than the pedal alone says; falling ones, off the pedal, are the engine braking.
    const climbing = Math.max(rpm - this.lastRpm, 0) / 60;
    this.lastRpm = rpm;
    this.load += (Math.min(throttle + climbing, 1) - this.load) * 0.25;
    if (this.engine) {
      this.engine.parameters.get('rpm')!.setTargetAtTime(rpm, t, 0.02);
      this.engine.parameters.get('load')!.setTargetAtTime(this.load, t, 0.04);
    }
    const squeal = Math.min(Math.max(slip - 0.6, 0) / 0.8, 1);
    this.squeal.gain.gain.setTargetAtTime(squeal * 0.12, t, 0.05);
    this.squeal.filter.frequency.setTargetAtTime(900 + 500 * squeal, t, 0.1);
  }
}
