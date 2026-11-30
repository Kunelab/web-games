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
 *
 * And it is a machine, not a tone: combustion varies a lot from one firing to the next at idle
 * (now and then one is weak) and less under load; the idle wanders a few rpm; each pulse has a
 * sharp edge and a reflected bark; the exhaust is not linear, so loud pulses come out coarser; a
 * three-cylinder rocks once a turn, a throb under the note; the valves clatter on every firing.
 */

// The AudioWorklet global scope, which the DOM types leave out.
declare const sampleRate: number;
declare function registerProcessor(name: string, processor: unknown): void;
declare class AudioWorkletProcessor {
  constructor();
}

const CYLINDERS = 3;
/** Each cylinder's strength and timing (fraction of the firing interval): never quite equal. */
const STRENGTH = [1, 0.8, 0.9];
const TIMING = [0, 0.045, -0.03];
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
  private readonly valves = new Biquad();
  /** The turbulence's own softening: combustion roars, it does not hiss. */
  private hiss = 0;
  /** The crank's angle (turns), for the once-a-turn rock; the idle's slow wander; the valves' click. */
  private crank = 0;
  private wander = 0;
  private wanderTo = 0;
  private click = 0;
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
    // At idle the governor never quite holds the revs: a slow wander of a few rpm.
    if (this.noise() > 0.97) this.wanderTo = this.noise() * 18;
    this.wander += (this.wanderTo - this.wander) * 0.02;
    const idle = Math.max(0, 1 - (s.rpm - 850) / 1500);
    const rps = Math.max(s.rpm + this.wander * idle, 1) / 60;
    const load = s.load;
    // How rough the combustion is: most at idle and off the throttle, least pulling hard.
    const rough = 0.1 + 0.12 * idle + 0.06 * (1 - load);
    // The silencer opens with the load and a little with the revs; the intake roars higher with the revs.
    for (const f of this.silencer) f.set('low', 170 + 380 * load + rps * 2, 0.7);
    this.intake.set('band', 320 + rps * 4, 1.2);
    this.valves.set('band', 2600, 2.5);
    const interval = (2 / CYLINDERS / rps) * sampleRate;
    const loudness = (0.6 + 0.4 * load) * (0.7 + 0.3 * Math.min(rps / 110, 1));

    for (let k = 0; k < out.length; k++) {
      if (--this.untilFire <= 0) {
        const c = this.cylinder;
        this.cylinder = (c + 1) % CYLINDERS;
        const next = (this.cylinder + CYLINDERS - 1) % CYLINDERS;
        this.untilFire += interval * (1 + TIMING[this.cylinder]! - TIMING[next]! + this.noise() * rough * 0.2);
        // Now and then, at idle, a firing burns weakly.
        const weak = idle > 0.5 && this.noise() > 0.94 ? 0.45 : 1;
        this.pulses.push({ t: 0, amp: STRENGTH[c]! * weak * (1 + this.noise() * rough * 1.6) * (0.55 + 0.45 * load), rise: 0.0009 + 0.0006 * (1 - load), hiss: 0.1 + 0.2 * load });
        this.click = 1;
        if (this.pulses.length > 6) this.pulses.shift();
      }
      // The pressure pulses in the pipe now, and their envelope for the intake.
      let x = 0;
      let envelope = 0;
      const dt = 1 / sampleRate;
      this.hiss += (this.noise() - this.hiss) * 0.12;
      for (const p of this.pulses) {
        const u = p.t / p.rise;
        // The blowdown's sharp push, then the pipe's pull back after it: a bark, not a puff.
        const shape = u * Math.exp(1 - u) - 0.35 * Math.max(0, u - 2.2) * Math.exp(2.2 - u + 1) * 0.5;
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
      // The exhaust is not linear: loud pulses come out coarser than soft ones, more on one side.
      const coarse = y > 0 ? Math.tanh(y * 1.8) / 1.8 : y * 0.85;
      let v = this.silencer[1]!.run(this.silencer[0]!.run(coarse)) * 1.5 + this.intake.run(this.hiss * envelope) * 0.14 * load;
      // A three-cylinder rocks end to end once a turn: a throb under the note.
      this.crank += rps / sampleRate;
      v += Math.sin(this.crank * 2 * Math.PI) * 0.06 * (0.6 + 0.4 * load);
      // The valves: a short tick on every firing, brighter and louder with the revs.
      this.click *= 0.985;
      v += this.valves.run(this.noise() * this.click) * (0.012 + 0.03 * Math.min(rps / 110, 1));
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
