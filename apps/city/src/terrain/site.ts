/**
 * The place itself: constants the build, the viewer and the sky share.
 */

/** Where the sky is computed from: the Saint-Nazaire tide gauge, on the harbour's outer quay. */
export const SITE = { lat: 47.2669, lon: -2.2016 } as const;

/** Highest astronomical tide at Saint-Nazaire, IGN69 metres (Shom: 6.60 m above chart datum, at -3.16 m). */
export const HAT = 3.44;
