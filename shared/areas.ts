// Parts of a picture that are hidden. Positions are shares of the source picture, so an area stays on the
// face or number plate it covers whatever is done to the framing. With `path` it moves, by source seconds.
export const HIDES = ["pixelate", "blur", "black"] as const;
export type Area = { x: number; y: number; w: number; h: number; how: (typeof HIDES)[number]; round?: boolean; path?: [t: number, x: number, y: number, w: number, h: number][] };
export const MOST_AREAS = 6;

/** Where an area is at a second of the source: x, y is its middle. Null while what it follows is not in the picture. */
export function areaAt(a: Area, t: number): { x: number; y: number; w: number; h: number } | null {
  const p = a.path;
  if (!p?.length) return a;
  const i = p.findLastIndex((k) => k[0] <= t), from = p[Math.max(0, i)], to = p[Math.min(p.length - 1, Math.max(0, i) + 1)];
  if (t < p[0][0] - 0.3 || t > p.at(-1)![0] + 0.3) return null;
  if (to[0] - from[0] > 1 && t > from[0] + 0.5 && t < to[0] - 0.5) return null; // it was lost here
  const k = to[0] > from[0] ? Math.min(1, Math.max(0, (t - from[0]) / (to[0] - from[0]))) : 0, m = (n: number) => from[n] + (to[n] - from[n]) * k;
  return { x: m(1), y: m(2), w: m(3), h: m(4) };
}
