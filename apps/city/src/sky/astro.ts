/**
 * Where the Sun and the Moon stand in the sky, from the date and the place. Low-precision
 * almanac formulas (a few hundredths of a degree for the Sun, about 0.3° for the Moon): plenty to
 * light a scene and to show the Moon's phase the night it had.
 *
 * Two clocks may drive them: the orbit's (the season, the Moon's phase and its angle from the
 * Sun) and the day's (the Earth's turn: sunrise, noon, sunset). They are one and the same in
 * real time; a game can run the orbit faster and keep its days at the clock's pace.
 */

const RAD = Math.PI / 180;
const wrap = (deg: number) => ((deg % 360) + 360) % 360;

export interface SkyPosition {
  /** Degrees from north, clockwise (east is 90). */
  azimuth: number;
  /** Degrees above the horizon. */
  altitude: number;
}

/** Days since J2000.0 (2000-01-01 12:00 TT, taken as UTC). */
const daysSinceJ2000 = (ms: number) => ms / 86_400_000 + 2_440_587.5 - 2_451_545;

/** Local sidereal time, degrees: how far the sky has turned. */
const sidereal = (d: number, lon: number) => wrap(280.46061837 + 360.98564736629 * d + lon);

/** Altitude and azimuth from an hour angle and a declination, degrees. */
function toHorizon(hourAngle: number, dec: number, lat: number): SkyPosition {
  const h = hourAngle * RAD;
  const phi = lat * RAD;
  const delta = dec * RAD;
  const altitude = Math.asin(Math.sin(phi) * Math.sin(delta) + Math.cos(phi) * Math.cos(delta) * Math.cos(h));
  const azimuth = Math.atan2(-Math.sin(h), Math.tan(delta) * Math.cos(phi) - Math.sin(phi) * Math.cos(h));
  return { azimuth: wrap(azimuth / RAD), altitude: altitude / RAD };
}

function eclipticToEquatorial(lambda: number, beta: number, d: number): { ra: number; dec: number } {
  const eps = (23.439 - 0.00000036 * d) * RAD;
  const l = lambda * RAD;
  const b = beta * RAD;
  const ra = Math.atan2(Math.sin(l) * Math.cos(eps) - Math.tan(b) * Math.sin(eps), Math.cos(l));
  const dec = Math.asin(Math.sin(b) * Math.cos(eps) + Math.cos(b) * Math.sin(eps) * Math.sin(l));
  return { ra: wrap(ra / RAD), dec: dec / RAD };
}

function sunLongitude(d: number): number {
  const g = wrap(357.529 + 0.98560028 * d) * RAD;
  const q = wrap(280.459 + 0.98564736 * d);
  return wrap(q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g));
}

/** The Sun's hour angle at the day's clock: where it stands in its daily round. */
function sunHourAngle(clockMs: number, lon: number): number {
  const dc = daysSinceJ2000(clockMs);
  return sidereal(dc, lon) - eclipticToEquatorial(sunLongitude(dc), 0, dc).ra;
}

/** The Sun: its height in the season from `ms` (the orbit), its daily round from `clockMs`. */
export function sunPosition(ms: number, lat: number, lon: number, clockMs = ms): SkyPosition {
  const d = daysSinceJ2000(ms);
  const { dec } = eclipticToEquatorial(sunLongitude(d), 0, d);
  return toHorizon(sunHourAngle(clockMs, lon), dec, lat);
}

export interface MoonState extends SkyPosition {
  /** Lit fraction of the disc, 0 (new) to 1 (full). */
  illumination: number;
  /** Before full moon. */
  waxing: boolean;
  /** Earth–Moon distance, km. */
  distance: number;
}

/** The Moon: its phase, height and angle from the Sun from `ms` (the orbit), the sky's turn from `clockMs`. */
export function moonPosition(ms: number, lat: number, lon: number, clockMs = ms): MoonState {
  const d = daysSinceJ2000(ms);
  const L = wrap(218.316 + 13.176396 * d);
  const Mm = wrap(134.963 + 13.064993 * d) * RAD;
  const F = wrap(93.272 + 13.22935 * d) * RAD;
  const D = wrap(297.85 + 12.190749 * d) * RAD;
  const Ms = wrap(357.529 + 0.98560028 * d) * RAD;
  const lambda = wrap(
    L +
      6.289 * Math.sin(Mm) +
      1.274 * Math.sin(2 * D - Mm) +
      0.658 * Math.sin(2 * D) +
      0.214 * Math.sin(2 * Mm) -
      0.186 * Math.sin(Ms) -
      0.114 * Math.sin(2 * F)
  );
  const beta =
    5.128 * Math.sin(F) + 0.281 * Math.sin(Mm + F) + 0.278 * Math.sin(Mm - F) + 0.173 * Math.sin(2 * D - F);
  const distance = 385_001 - 20_905 * Math.cos(Mm);
  const { ra, dec } = eclipticToEquatorial(lambda, beta, d);
  // It keeps its angle from the Sun (the orbit's); the sky turns them both with the clock.
  const sunRa = eclipticToEquatorial(sunLongitude(d), 0, d).ra;
  const pos = toHorizon(sunHourAngle(clockMs, lon) + sunRa - ra, dec, lat);
  // Seen from the ground, not the Earth's centre: the Moon sits up to a degree lower.
  const parallax = Math.asin(6378 / distance) / RAD;
  pos.altitude -= parallax * Math.cos(pos.altitude * RAD);

  const elongation = Math.acos(Math.cos(beta * RAD) * Math.cos((lambda - sunLongitude(d)) * RAD));
  const phaseAngle = Math.atan2(149_598_000 * Math.sin(elongation), distance - 149_598_000 * Math.cos(elongation));
  return {
    ...pos,
    illumination: (1 + Math.cos(phaseAngle)) / 2,
    waxing: wrap(lambda - sunLongitude(d)) < 180,
    distance
  };
}

/**
 * What raises the tide here: twice a lunar day as the Moon (and, less, the Sun) passes, stronger
 * near new and full moon. Returns the Moon's hour angle and its elongation from the Sun, degrees.
 */
export function tideDrivers(ms: number, lon: number, clockMs = ms): { moonHour: number; elongation: number } {
  const d = daysSinceJ2000(ms);
  const L = wrap(218.316 + 13.176396 * d);
  const Mm = wrap(134.963 + 13.064993 * d) * RAD;
  const D = wrap(297.85 + 12.190749 * d) * RAD;
  const lambda = wrap(L + 6.289 * Math.sin(Mm) + 1.274 * Math.sin(2 * D - Mm) + 0.658 * Math.sin(2 * D));
  const { ra } = eclipticToEquatorial(lambda, 0, d);
  const sunRa = eclipticToEquatorial(sunLongitude(d), 0, d).ra;
  return { moonHour: wrap(sunHourAngle(clockMs, lon) + sunRa - ra), elongation: wrap(lambda - sunLongitude(d)) };
}

/** A unit vector towards a sky position, in the scene's frame: x east, y up, z south. */
export function skyDirection(p: SkyPosition, out: { x: number; y: number; z: number }): void {
  const az = p.azimuth * RAD;
  const alt = p.altitude * RAD;
  out.x = Math.sin(az) * Math.cos(alt);
  out.y = Math.sin(alt);
  out.z = -Math.cos(az) * Math.cos(alt);
}

export function moonPhaseName(m: MoonState): string {
  const k = m.illumination;
  if (k < 0.03) return 'new moon';
  if (k > 0.97) return 'full moon';
  if (Math.abs(k - 0.5) < 0.06) return m.waxing ? 'first quarter' : 'last quarter';
  return `${m.waxing ? 'waxing' : 'waning'} ${k < 0.5 ? 'crescent' : 'gibbous'}`;
}
