/**
 * Road signs and painted symbols, drawn once into one texture (an atlas of 8 × 4 squares): the
 * French signs (STOP, Cédez le passage, the pedestrian crossing, the roundabout ahead, speed
 * limits) and the symbols painted on the road (the bike, lane arrows, the give-way triangle, STOP).
 * Painted symbols are white on nothing; signs are their shape on nothing. Their up is the way you
 * read them (for a painted symbol, the way traffic goes).
 */
import * as THREE from 'three';

export const enum Glyph {
  Stop = 0,
  Yield = 1,
  Crossing = 2,
  Roundabout = 3,
  Limit30 = 4,
  Limit50 = 5,
  Limit70 = 6,
  Limit80 = 7,
  Limit90 = 8,
  Limit110 = 9,
  Limit130 = 10,
  Bike = 16,
  Straight = 17,
  Left = 18,
  Right = 19,
  StraightLeft = 20,
  StraightRight = 21,
  LeftRight = 22,
  All = 23,
  YieldPaint = 24,
  StopPaint = 25
}

const LIMITS: Record<number, Glyph> = { 30: Glyph.Limit30, 50: Glyph.Limit50, 70: Glyph.Limit70, 80: Glyph.Limit80, 90: Glyph.Limit90, 110: Glyph.Limit110, 130: Glyph.Limit130 };
/** The speed-limit sign for a limit, the nearest drawn. */
export const limitGlyph = (kmh: number): Glyph => LIMITS[[30, 50, 70, 80, 90, 110, 130].reduce((b, v) => (Math.abs(v - kmh) < Math.abs(b - kmh) ? v : b), 50)]!;

const COLS = 8;
const ROWS = 4;
const CELL = 128;

/** A glyph's square in the atlas: u0, v0, u1, v1. */
export function glyphUV(g: Glyph): [number, number, number, number] {
  const col = g % COLS;
  const row = Math.floor(g / COLS);
  const pad = 1 / (CELL * COLS);
  return [col / COLS + pad, 1 - (row + 1) / ROWS + pad, (col + 1) / COLS - pad, 1 - row / ROWS - pad];
}

let atlas: THREE.CanvasTexture | null = null;

export function signAtlas(): THREE.CanvasTexture {
  if (atlas) return atlas;
  const canvas = document.createElement('canvas');
  canvas.width = CELL * COLS;
  canvas.height = CELL * ROWS;
  const c = canvas.getContext('2d')!;
  const at = (g: Glyph, draw: () => void) => {
    c.save();
    c.translate((g % COLS) * CELL, Math.floor(g / COLS) * CELL);
    draw();
    c.restore();
  };
  const red = '#c8102e';
  const blue = '#1f5fa8';
  const poly = (pts: [number, number][]) => {
    c.beginPath();
    pts.forEach(([x, y], k) => (k === 0 ? c.moveTo(x, y) : c.lineTo(x, y)));
    c.closePath();
  };
  const text = (t: string, size: number, color: string, y = 64) => {
    c.fillStyle = color;
    c.font = `700 ${size}px Arial, Helvetica, sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(t, 64, y);
  };
  const octagon = (r: number) => poly(Array.from({ length: 8 }, (_, k) => [64 + r * Math.cos(((k + 0.5) * Math.PI) / 4), 64 + r * Math.sin(((k + 0.5) * Math.PI) / 4)]));
  at(Glyph.Stop, () => {
    octagon(62);
    c.fillStyle = '#fff';
    c.fill();
    octagon(56);
    c.fillStyle = red;
    c.fill();
    text('STOP', 38, '#fff');
  });
  at(Glyph.Yield, () => {
    poly([[4, 10], [124, 10], [64, 120]]);
    c.fillStyle = red;
    c.fill();
    poly([[24, 22], [104, 22], [64, 96]]);
    c.fillStyle = '#fff';
    c.fill();
  });
  at(Glyph.Crossing, () => {
    c.fillStyle = blue;
    c.fillRect(6, 6, 116, 116);
    poly([[64, 18], [112, 110], [16, 110]]);
    c.fillStyle = '#fff';
    c.fill();
    // A walker, and the stripes under them.
    c.fillStyle = '#111';
    c.beginPath();
    c.arc(66, 48, 7, 0, Math.PI * 2);
    c.fill();
    c.lineWidth = 6;
    c.strokeStyle = '#111';
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(64, 58);
    c.lineTo(60, 80);
    c.lineTo(50, 98);
    c.moveTo(60, 80);
    c.lineTo(72, 98);
    c.moveTo(63, 64);
    c.lineTo(50, 74);
    c.moveTo(63, 64);
    c.lineTo(76, 72);
    c.stroke();
    c.fillStyle = '#111';
    for (let k = 0; k < 4; k++) c.fillRect(34 + k * 16, 101, 9, 5);
  });
  at(Glyph.Roundabout, () => {
    poly([[64, 6], [124, 116], [4, 116]]);
    c.fillStyle = red;
    c.fill();
    poly([[64, 26], [106, 104], [22, 104]]);
    c.fillStyle = '#fff';
    c.fill();
    // Three arrows chasing round, anticlockwise.
    c.strokeStyle = '#111';
    c.fillStyle = '#111';
    c.lineWidth = 5;
    for (let k = 0; k < 3; k++) {
      const a0 = (k * 2 * Math.PI) / 3 - Math.PI / 2;
      c.beginPath();
      c.arc(64, 78, 15, a0 + 0.5, a0 + 1.7);
      c.stroke();
      const tip = a0 + 0.45;
      const x = 64 + 15 * Math.cos(tip);
      const y = 78 + 15 * Math.sin(tip);
      poly([[x + 7 * Math.cos(tip), y + 7 * Math.sin(tip)], [x - 7 * Math.cos(tip), y - 7 * Math.sin(tip)], [x + 8 * Math.sin(tip), y - 8 * Math.cos(tip)]]);
      c.fill();
    }
  });
  for (const [kmh, g] of Object.entries(LIMITS)) {
    at(g, () => {
      c.beginPath();
      c.arc(64, 64, 62, 0, Math.PI * 2);
      c.fillStyle = red;
      c.fill();
      c.beginPath();
      c.arc(64, 64, 49, 0, Math.PI * 2);
      c.fillStyle = '#fff';
      c.fill();
      text(kmh, kmh.length > 2 ? 40 : 52, '#111', 67);
    });
  }
  // Painted symbols: white, drawn long and narrow (stretched along the road when laid).
  const white = '#f4f4f0';
  at(Glyph.Bike, () => {
    c.strokeStyle = white;
    c.lineWidth = 7;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    for (const x of [34, 94]) {
      c.beginPath();
      c.arc(x, 92, 20, 0, Math.PI * 2);
      c.stroke();
    }
    c.beginPath();
    c.moveTo(34, 92);
    c.lineTo(56, 60);
    c.lineTo(84, 60);
    c.lineTo(94, 92);
    c.moveTo(56, 60);
    c.lineTo(64, 92);
    c.lineTo(84, 60);
    c.moveTo(50, 52);
    c.lineTo(62, 52);
    c.moveTo(84, 60);
    c.lineTo(80, 46);
    c.stroke();
    // The chevron ahead of it.
    c.beginPath();
    c.moveTo(44, 26);
    c.lineTo(64, 8);
    c.lineTo(84, 26);
    c.stroke();
  });
  const arrow = (left: boolean, straight: boolean, right: boolean) => () => {
    c.fillStyle = white;
    c.strokeStyle = white;
    c.lineWidth = 12;
    c.lineCap = 'butt';
    c.lineJoin = 'miter';
    c.beginPath();
    c.moveTo(64, 126);
    c.lineTo(64, straight ? 30 : 64);
    c.stroke();
    if (straight) {
      poly([[64, 2], [86, 34], [42, 34]]);
      c.fill();
    }
    for (const [on, s] of [[left, -1], [right, 1]] as const) {
      if (!on) continue;
      c.beginPath();
      c.moveTo(64, 78);
      c.quadraticCurveTo(64, 56, 64 + s * 26, 54);
      c.stroke();
      poly([[64 + s * 50, 54], [64 + s * 26, 36], [64 + s * 26, 72]]);
      c.fill();
    }
  };
  at(Glyph.Straight, arrow(false, true, false));
  at(Glyph.Left, arrow(true, false, false));
  at(Glyph.Right, arrow(false, false, true));
  at(Glyph.StraightLeft, arrow(true, true, false));
  at(Glyph.StraightRight, arrow(false, true, true));
  at(Glyph.LeftRight, arrow(true, false, true));
  at(Glyph.All, arrow(true, true, true));
  at(Glyph.YieldPaint, () => {
    // The triangle points back at the driver.
    poly([[8, 8], [120, 8], [64, 124]]);
    c.fillStyle = white;
    c.fill();
    poly([[30, 20], [98, 20], [64, 92]]);
    c.globalCompositeOperation = 'destination-out';
    c.fill();
    c.globalCompositeOperation = 'source-over';
  });
  at(Glyph.StopPaint, () => {
    c.save();
    c.translate(0, 64);
    c.scale(1, 2.2);
    text('STOP', 44, white, 0);
    c.restore();
  });
  atlas = new THREE.CanvasTexture(canvas);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.anisotropy = 8;
  return atlas;
}
