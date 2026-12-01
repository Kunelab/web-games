/**
 * What the ground is made of where a person painted it (the editor's Terrain type tool): a code
 * every metre, in the hand edits' 64 m tiles (edits.ts), over the build's own classes (format.ts:
 * sea bed, shore, land, steep) where nothing is painted. The shader colours it (materials.ts), the
 * car's tyres feel it (vehicle/surfaces.ts), and the build replays the strokes that painted it
 * into a file of its own (scripts/terrain/strokes.ts, surface-format.ts).
 */

export const enum SurfaceCode {
  /** Nothing painted: whatever lies under (the last build's paint, else the class). */
  None = 0,
  /** Painted back to the build's own class. */
  Auto = 1,
  Grass = 2,
  Field = 3,
  Sand = 4,
  Mud = 5,
  Rock = 6,
  Gravel = 7,
  Concrete = 8,
  Tarmac = 9
}

export interface SurfaceType {
  code: SurfaceCode;
  label: string;
  hint: string;
  /** Its colour in the palette, about as it looks in daylight. */
  swatch: string;
}

/** The palette, in the editor's order (its keys 1–9). */
export const SURFACES: SurfaceType[] = [
  { code: SurfaceCode.Auto, label: 'Auto', hint: "The build's own: sea bed, shore, land or steep, from the relief", swatch: 'conic-gradient(#4d5e38 0 25%, #948a73 0 50%, #544c42 0 75%, #6a6662 0)' },
  { code: SurfaceCode.Grass, label: 'Grass', hint: 'Lawns, verges, meadows', swatch: '#4d5e38' },
  { code: SurfaceCode.Field, label: 'Field', hint: 'Ploughed or dry farmland', swatch: '#6b6b4a' },
  { code: SurfaceCode.Sand, label: 'Sand', hint: 'Beaches and dunes', swatch: '#948a73' },
  { code: SurfaceCode.Mud, label: 'Mud', hint: 'Mudflats and marsh', swatch: '#544c42' },
  { code: SurfaceCode.Rock, label: 'Rock', hint: 'Bare rock and cliffs', swatch: '#6a6662' },
  { code: SurfaceCode.Gravel, label: 'Gravel', hint: 'Gravel, yards and loose ground', swatch: '#877f73' },
  { code: SurfaceCode.Concrete, label: 'Concrete', hint: 'Quaysides, slabs, hard standing', swatch: '#757369' },
  { code: SurfaceCode.Tarmac, label: 'Tarmac', hint: 'Car parks, squares, aprons', swatch: '#525254' }
];

export const surfaceType = (code: number): SurfaceType | undefined => (code > SurfaceCode.Auto ? SURFACES.find((s) => s.code === code) : undefined);

/** The painted surfaces' colours (linear), for the terrain shader: `p` area metres. */
export const surfaceGLSL = /* glsl */ `
vec3 surfaceColor(int c, vec2 p, float slope) {
  float fine = gradientNoise(p / 1.7, 12u);
  float broad = gradientNoise(p / 37.0, 13u);
  vec3 color;
  if (c == ${SurfaceCode.Grass}) color = vec3(0.075, 0.115, 0.04) * (1.0 + 0.25 * broad + 0.08 * fine);
  else if (c == ${SurfaceCode.Field}) color = vec3(0.15, 0.15, 0.07) * (1.0 + 0.2 * broad + 0.1 * fine);
  else if (c == ${SurfaceCode.Sand}) color = vec3(0.30, 0.25, 0.17) * (1.0 + 0.08 * broad + 0.05 * fine);
  else if (c == ${SurfaceCode.Mud}) color = vec3(0.09, 0.075, 0.055) * (1.0 + 0.15 * broad + 0.1 * fine);
  else if (c == ${SurfaceCode.Rock}) color = vec3(0.14, 0.135, 0.13) * (1.0 + 0.2 * fine + 0.1 * broad);
  else if (c == ${SurfaceCode.Gravel}) color = vec3(0.24, 0.21, 0.17) * (0.85 + 0.3 * gradientNoise(p / 0.6, 14u));
  else if (c == ${SurfaceCode.Concrete}) {
    // Slabs 4 m square, a dark joint between them, as on the decks (walls.ts).
    vec2 slab = abs(fract(p / 4.0) - 0.5);
    color = vec3(0.18, 0.17, 0.15) * (0.93 + 0.07 * smoothstep(0.47, 0.485, 0.97 - max(slab.x, slab.y))) * (1.0 + 0.06 * fine);
  } else color = vec3(0.085, 0.085, 0.09) * (0.92 + 0.16 * gradientNoise(p / 2.7, 11u));
  // Soft ground darkens on a slope, as the classes do; laid surfaces do not.
  return c <= ${SurfaceCode.Mud} ? color * mix(1.0, 0.75, smoothstep(0.15, 0.5, slope)) : color;
}
`;
