// A clip fitted onto four corners, such as a picture on the screen of a filmed phone.
import type { Clip } from "./model.ts";

/** x and y of the corners as shares of the frame: top left, top right, bottom right, bottom left. */
export type Quad = [number, number, number, number, number, number, number, number];
export type Corners = { q: Quad; path?: [number, Quad][] }; // the path by clip frame, when the screen moves
export const MIDDLE: Quad = [0.25, 0.3, 0.75, 0.3, 0.75, 0.7, 0.25, 0.7];

export function quadAt(c: Pick<Clip, "corners">, f: number): Quad {
  const p = c.corners!.path;
  if (!p?.length) return c.corners!.q;
  let i = p.findIndex(([at]) => at > f);
  if (i === 0) return p[0][1];
  if (i < 0) return p.at(-1)![1];
  const [a, x] = p[i - 1], [b, y] = p[i], k = (f - a) / (b - a);
  return x.map((v, j) => v + (y[j] - v) * k) as Quad;
}
/** Four corners that go round once without crossing, or the picture would fold over itself. */
export function sound(q: Quad): boolean {
  if (q.length !== 8 || !q.every((v) => Number.isFinite(v) && Math.abs(v) < 20)) return false;
  const turn = [0, 1, 2, 3].map((i) => { const [a, b, c] = [i, (i + 1) % 4, (i + 2) % 4].map((k) => [q[k * 2], q[k * 2 + 1]]); return (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]); });
  return turn.every((t) => t > 1e-6) || turn.every((t) => t < -1e-6);
}
/** The CSS transform that lays a box of w by h onto the corners. Its origin is the top left. */
export function pinMatrix(q: Quad, w: number, h: number): string {
  const [x0, y0, x1, y1, x2, y2, x3, y3] = q.map((v, i) => v * (i % 2 ? h : w)), dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2, sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3, d = dx1 * dy2 - dx2 * dy1 || 1e-9;
  const g = (sx * dy2 - dx2 * sy) / d, k = (dx1 * sy - sx * dy1) / d;
  const m = [(x1 - x0 + g * x1) / w, (y1 - y0 + g * y1) / w, 0, g / w, (x3 - x0 + k * x3) / h, (y3 - y0 + k * y3) / h, 0, k / h, 0, 0, 1, 0, x0, y0, 0, 1];
  return `matrix3d(${m.map((v) => +v.toFixed(9)).join(",")})`;
}
/** Move one corner now, and by the same amount wherever the path goes. */
export function moveCorner(k: Corners, f: number, i: number, x: number, y: number): Corners {
  const now = quadAt({ corners: k }, f), dx = x - now[i * 2], dy = y - now[i * 2 + 1], shift = (q: Quad) => q.map((v, j) => +(j === i * 2 ? v + dx : j === i * 2 + 1 ? v + dy : v).toFixed(5)) as Quad;
  return { q: shift(k.path ? now : k.q), ...(k.path ? { path: k.path.map(([at, q]) => [at, shift(q)] as [number, Quad]) } : {}) };
}
