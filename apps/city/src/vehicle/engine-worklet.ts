/**
 * The engine's voice, sample by sample (an AudioWorklet): a small petrol engine, a 1.0 litre
 * three-cylinder like a Yaris's, heard from its exhaust.
 *
 * Each cylinder fires once every two turns of the crank, so three firings every 720°: a firing
 * every 240°, 21 a second at idle, 165 at the redline. Each firing sends a pressure pulse down the
 * exhaust: a quick rise and a decay of a few milliseconds, with a hiss of turbulence in it, louder
 * the harder the engine pulls. No two firings are quite alike: each cylinder has its own strength
 * and timing, and every combustion varies a little; that unevenness is what makes it sound like
 * a machine rather than a tone.
 *
 * The pulses ring in the exhaust pipe (a feedback delay, its resonances fixed in hertz whatever
 * the revs) and come out through the silencer (a low-pass that opens with the load). Under load
 * the intake adds a breathy roar. All fixed in hertz: only the firing rate follows the revs, as in
 * a real engine, so it never turns into a buzz.
 */

// The AudioWorklet global scope, which the DOM types leave out.
declare const sampleRate: number;
declare function registerProcessor(name: string, processor: unknown): void;
declare class AudioWorkletProcessor {
  constructor();
}

const CYLINDERS = 3;
/** Each cylinder's strength and timing (fraction of the firing interval): never quite equal. */
const STRENGTH = [1, 0.84, 0.93];
const TIMING = [0, 0.035, -0.02];
/** The exhaust: the pipe's round trip, its echo, the silencer. */
const PIPE = 0.0084;
const ECHO = 0.42;

/** A two-pole filter (RBJ), its coefficients set per block. */
class Biquad {
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;

  set(kind: 'low' | 'band', frequency: number, q: number): void {
    const w = (2 * Math.PI * Math.min(frequency, sampleRate * 0.45)) / sampleRate;
    const alpha = Math.sin(w) / (2 * q);
    const cos = Math.cos(w);
    const a0 = 1 + alpha;
    if (kind === 'low') {
      this.b0 = (1 - cos) / 2 / a0;
      this.b1 = (1 - cos) / a0;
      this.b2 = this.b0;
    } else {
      this.b0 = alpha / a0;
      this.b1 = 0;
      this.b2 = -alpha / a0;
    }
    this.a1 = (-2 * cos) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  run(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

interface Pulse {
  t: number;
  amp: number;
  /** Rise time and the turbulence's share, seconds and 0–1. */
  rise: number;
  hiss: number;
}

class EngineProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'rpm', defaultValue: 850, minValue: 0, maxValue: 9000, automationRate: 'k-rate' },
      { name: 'load', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' }
    ];
  }

  private untilFire = 0;
  private cylinder = 0;
  private pulses: Pulse[] = [];
  private readonly pipe = new Float32Array(Math.ceil(PIPE * sampleRate) + 1);
  private at = 0;
  private loop = 0;
  /** The silencer: two stages, steep, so what comes out is the pulses' low thud, not their edges. */
  private readonly silencer = [new Biquad(), new Biquad()];
  private readonly intake = new Biquad();
  /** The turbulence's own softening: combustion roars, it does not hiss. */
  private hiss = 0;
  private dc = 0;
  private smooth = { rpm: 850, load: 0 };
  /** A cheap noise source, the same every run. */
  private seed = 22222;

  private noise(): number {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 2147483648 - 1;
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][], parameters: Record<string, Float32Array>): boolean {
    const out = outputs[0]![0];
    if (!out) return true;
    const s = this.smooth;
    s.rpm += (parameters.rpm![0]! - s.rpm) * 0.5;
    s.load += (parameters.load![0]! - s.load) * 0.3;
    const rps = Math.max(s.rpm, 1) / 60;
    const load = s.load;
    // The silencer opens with the load and a little with the revs; the intake roars higher with the revs.
    for (const f of this.silencer) f.set('low', 170 + 380 * load + rps * 2, 0.7);
    this.intake.set('band', 320 + rps * 4, 1.2);
    const interval = (2 / CYLINDERS / rps) * sampleRate;
    const loudness = (0.6 + 0.4 * load) * (0.7 + 0.3 * Math.min(rps / 110, 1));

    for (let k = 0; k < out.length; k++) {
      if (--this.untilFire <= 0) {
        const c = this.cylinder;
        this.cylinder = (c + 1) % CYLINDERS;
        const next = (this.cylinder + CYLINDERS - 1) % CYLINDERS;
        this.untilFire += interval * (1 + TIMING[this.cylinder]! - TIMING[next]! + this.noise() * 0.012);
        this.pulses.push({ t: 0, amp: STRENGTH[c]! * (1 + this.noise() * 0.08) * (0.55 + 0.45 * load), rise: 0.0016 + 0.0008 * (1 - load), hiss: 0.08 + 0.17 * load });
        if (this.pulses.length > 6) this.pulses.shift();
      }
      // The pressure pulses in the pipe now, and their envelope for the intake.
      let x = 0;
      let envelope = 0;
      const dt = 1 / sampleRate;
      this.hiss += (this.noise() - this.hiss) * 0.12;
      for (const p of this.pulses) {
        const u = p.t / p.rise;
        const shape = u * Math.exp(1 - u);
        x += p.amp * shape * (1 - p.hiss + p.hiss * this.hiss * 3);
        envelope += p.amp * Math.exp(-p.t / 0.004);
        p.t += dt;
      }
      if (this.pulses.length > 0 && this.pulses[0]!.t > 0.03) this.pulses.shift();
      // The pipe: what comes back from its end, softened, joins what goes down it.
      const back = this.pipe[this.at]!;
      this.loop += (back - this.loop) * 0.45;
      const y = x + ECHO * this.loop;
      this.pipe[this.at] = -y * 0.9;
      this.at = (this.at + 1) % this.pipe.length;
      let v = this.silencer[1]!.run(this.silencer[0]!.run(y)) * 1.4 + this.intake.run(this.hiss * envelope) * 0.12 * load;
      // No drift, and a soft limit, like a speaker rather than a clipper.
      this.dc += (v - this.dc) * 0.002;
      v -= this.dc;
      out[k] = Math.tanh(v * loudness * 1.6) * 0.8;
    }
    for (let ch = 1; ch < outputs[0]!.length; ch++) outputs[0]![ch]!.set(out);
    return true;
  }
}

registerProcessor('engine', EngineProcessor);

export {};
