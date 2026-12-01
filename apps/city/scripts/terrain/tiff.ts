/**
 * Just enough TIFF to read what IGN and EMODnet send: one band of uncompressed 32-bit floats,
 * in strips or tiles, either byte order, with the GeoTIFF placement tags. Anything else throws
 * rather than returning a wrong grid.
 */

export interface Raster {
  width: number;
  height: number;
  /** Row-major from the top (north) row. */
  data: Float32Array;
  noData: number | null;
  /** Model coordinates of the top-left corner of the top-left pixel, and the pixel size. */
  origin: { x: number; y: number } | null;
  pixel: { x: number; y: number } | null;
}

const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 11: 4, 12: 8, 16: 8 };

export function readTiff(buf: Uint8Array): Raster {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const order = String.fromCharCode(buf[0]!, buf[1]!);
  if (order !== 'II' && order !== 'MM') throw new Error('not a TIFF');
  const le = order === 'II';
  if (view.getUint16(2, le) !== 42) throw new Error('BigTIFF or unknown TIFF version');

  const ifd = view.getUint32(4, le);
  const count = view.getUint16(ifd, le);
  const tags = new Map<number, number[] | string>();
  for (let k = 0; k < count; k++) {
    const at = ifd + 2 + 12 * k;
    const tag = view.getUint16(at, le);
    const type = view.getUint16(at + 2, le);
    const n = view.getUint32(at + 4, le);
    const size = (TYPE_SIZE[type] ?? 0) * n;
    const base = size <= 4 ? at + 8 : view.getUint32(at + 8, le);
    if (type === 2) {
      tags.set(tag, new TextDecoder().decode(buf.subarray(base, base + n)).replace(/\0+$/, ''));
      continue;
    }
    const values: number[] = [];
    for (let v = 0; v < n; v++) {
      const p = base + v * (TYPE_SIZE[type] ?? 0);
      if (type === 3) values.push(view.getUint16(p, le));
      else if (type === 4) values.push(view.getUint32(p, le));
      else if (type === 11) values.push(view.getFloat32(p, le));
      else if (type === 12) values.push(view.getFloat64(p, le));
      else if (type === 16) values.push(Number(view.getBigUint64(p, le)));
      else if (type === 1) values.push(buf[p]!);
    }
    tags.set(tag, values);
  }
  const num = (tag: number): number[] | undefined => {
    const v = tags.get(tag);
    return Array.isArray(v) ? v : undefined;
  };

  const width = num(256)![0]!;
  const height = num(257)![0]!;
  if ((num(258)?.[0] ?? 0) !== 32 || (num(339)?.[0] ?? 1) !== 3) throw new Error('expected 32-bit float samples');
  if ((num(259)?.[0] ?? 1) !== 1) throw new Error('compressed TIFF not supported');
  if ((num(277)?.[0] ?? 1) !== 1) throw new Error('expected a single band');

  const data = new Float32Array(width * height);
  const readBlock = (offset: number, bw: number, bh: number, x0: number, y0: number) => {
    for (let y = 0; y < bh; y++) {
      const row = y0 + y;
      if (row >= height) break;
      for (let x = 0; x < bw; x++) {
        const col = x0 + x;
        if (col >= width) continue;
        data[row * width + col] = view.getFloat32(offset + (y * bw + x) * 4, le);
      }
    }
  };
  const stripOffsets = num(273);
  if (stripOffsets) {
    const rowsPerStrip = num(278)?.[0] ?? height;
    stripOffsets.forEach((offset, s) => readBlock(offset, width, rowsPerStrip, 0, s * rowsPerStrip));
  } else {
    const tw = num(322)![0]!;
    const th = num(323)![0]!;
    const across = Math.ceil(width / tw);
    num(324)!.forEach((offset, k) => readBlock(offset, tw, th, (k % across) * tw, Math.floor(k / across) * th));
  }

  const noDataTag = tags.get(42113);
  const noData = typeof noDataTag === 'string' && noDataTag.trim() !== '' ? Number(noDataTag) : null;

  let origin: Raster['origin'] = null;
  let pixel: Raster['pixel'] = null;
  const tie = num(33922);
  const scale = num(33550);
  const matrix = num(34264);
  if (tie && scale) {
    origin = { x: tie[3]! - tie[0]! * scale[0]!, y: tie[4]! + tie[1]! * scale[1]! };
    pixel = { x: scale[0]!, y: scale[1]! };
  } else if (matrix) {
    origin = { x: matrix[3]!, y: matrix[7]! };
    pixel = { x: matrix[0]!, y: -matrix[5]! };
  }
  return { width, height, data, noData, origin, pixel };
}
