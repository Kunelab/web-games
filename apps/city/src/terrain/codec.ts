/**
 * The small binary files' codec (roads, walls): a magic number and a version, then numbers as
 * zigzag varints (small either way stays one byte), series of positions as differences from the
 * previous value, quantised to a step. Gzipped by the build; the viewer inflates (format.ts).
 */

export class Writer {
  private bytes: number[] = [];

  constructor(magic: number, version: number) {
    this.uint(magic);
    this.uint(version);
  }

  /** A non-negative integer. */
  uint(v: number): this {
    let z = v >>> 0;
    while (z >= 0x80) {
      this.bytes.push((z & 0x7f) | 0x80);
      z >>>= 7;
    }
    this.bytes.push(z);
    return this;
  }

  /** A signed integer, zigzagged. */
  int(v: number): this {
    return this.uint(((v << 1) ^ (v >> 31)) >>> 0);
  }

  /** Values quantised to `step`, each as its difference from the one before (one running series). */
  series(values: ArrayLike<number>, step: number): this {
    let prev = 0;
    for (let k = 0; k < values.length; k++) {
      const q = Math.round(values[k]! / step);
      this.int(q - prev);
      prev = q;
    }
    return this;
  }

  finish(): Uint8Array {
    return Uint8Array.from(this.bytes);
  }
}

export class Reader {
  private at = 0;

  constructor(
    private readonly bytes: Uint8Array,
    magic: number,
    version: number,
    what: string
  ) {
    if (this.uint() !== magic) throw new Error(`not a ${what} file`);
    const v = this.uint();
    if (v !== version) throw new Error(`${what} file version ${v}: this viewer reads ${version}`);
  }

  uint(): number {
    let v = 0;
    let shift = 0;
    for (;;) {
      const b = this.bytes[this.at++]!;
      v += (b & 0x7f) * 2 ** shift;
      if (b < 0x80) return v;
      shift += 7;
    }
  }

  int(): number {
    const z = this.uint();
    return z % 2 === 1 ? -(z + 1) / 2 : z / 2;
  }

  series(count: number, step: number): Float64Array {
    const out = new Float64Array(count);
    // Divided by a whole inverse where there is one (0.01: by 100), so 452 reads 4.52, not 4.5200000000000005.
    const inverse = Math.round(1 / step);
    const whole = Math.abs(inverse * step - 1) < 1e-12;
    let q = 0;
    for (let k = 0; k < count; k++) {
      q += this.int();
      out[k] = whole ? q / inverse : q * step;
    }
    return out;
  }
}
