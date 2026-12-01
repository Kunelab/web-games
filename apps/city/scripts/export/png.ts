/**
 * Grey PNGs, 8 or 16 bit, written without a library: rows "Sub"-filtered (each byte less the
 * same byte of the pixel to its left) so smooth images pack small.
 */
import { deflateSync } from 'node:zlib';

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/** `samples` row-major from the top row, `bits` 8 or 16. */
export function greyPng(width: number, height: number, bits: 8 | 16, samples: ArrayLike<number>): Buffer {
  const bpp = bits / 8;
  const stride = width * bpp;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (stride + 1);
    raw[row] = 1; // Sub
    for (let x = 0; x < width; x++) {
      const v = samples[y * width + x]!;
      const at = row + 1 + x * bpp;
      if (bits === 16) raw.writeUInt16BE(v, at);
      else raw[at] = v;
    }
    // Right to left, so each byte is taken from its left neighbour's original value; the first
    // pixel has none.
    for (let i = stride; i > bpp; i--) raw[row + i] = (raw[row + i]! - raw[row + i - bpp]!) & 0xff;
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = bits;
  ihdr[9] = 0; // grey
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 6 })),
    chunk('IEND', new Uint8Array(0))
  ]);
}
