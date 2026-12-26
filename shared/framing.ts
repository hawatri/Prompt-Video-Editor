// Which part of a picture is in frame when it is larger than the frame (fit "cover"), and a camera
// operator that keeps somebody in it. panX and panY run from -1 (left, top) to 1 (right, bottom).
import { type Asset, type Clip, type Keyframe, type Project, clipEnd, sourceTime, valueAt } from "./model.ts";

/** Size of a covering picture, as a multiple of the frame. */
export function coverSize(a: Pick<Asset, "width" | "height"> | undefined, W: number, H: number): { w: number; h: number } | null {
  if (!a?.width || !a.height) return null;
  const k = Math.max(W / a.width, H / a.height);
  return { w: (a.width * k) / W, h: (a.height * k) / H };
}
export const isPanned = (c: Clip) => (c.kind === "video" || c.kind === "image") && c.fit !== "contain" && !!(c.panX || c.panY || c.keyframes?.panX?.length || c.keyframes?.panY?.length);

/** Where the picture's box lies, in shares of the frame, at a clip-relative frame. Null: simply centred. */
export function panBox(c: Clip, a: Asset | undefined, W: number, H: number, f: number) {
  const s = isPanned(c) ? coverSize(a, W, H) : null;
  if (!s) return null;
  const at = (over: number, pan: number) => -(over / 2) * (1 + Math.max(-1, Math.min(1, pan)));
  return { w: s.w, h: s.h, x: at(s.w - 1, valueAt(c, "panX", f)), y: at(s.h - 1, valueAt(c, "panY", f)) };
}

/** People seen at one moment of the footage: centre of the head, width and area, all in shares of the picture. */
export type Seen = { t: number; who: { x: number; y: number; w: number; a: number }[] };

/** The point to keep in frame at each moment. With two people close enough to share the frame, it is between them. */
export function subject(seen: Seen[], room: number): { t: number; x: number; y: number }[] {
  let last: { x: number; y: number } | null = null;
  return seen.flatMap((s) => {
    if (!s.who.length) return [];
    const big = Math.max(...s.who.map((q) => q.a)), real = s.who.filter((q) => q.a > big * 0.45);
    const l = Math.min(...real.map((q) => q.x - q.w / 2)), r = Math.max(...real.map((q) => q.x + q.w / 2));
    let p: { x: number; y: number };
    if (real.length > 1 && r - l <= room * 0.92) p = { x: (l + r) / 2, y: Math.min(...real.map((q) => q.y)) };
    else { const from = last; p = from && real.length > 1 ? real.reduce((a, b) => (Math.abs(b.x - from.x) < Math.abs(a.x - from.x) ? b : a)) : real.reduce((a, b) => (b.a > a.a ? b : a)); }
    last = { x: p.x, y: p.y };
    return [{ t: s.t, ...last }];
  });
}

type Hold = { from: number; to: number; at: number };
/** Like a person at the camera: hold still while the subject is near the middle, then one calm move.
 *  `slack` is how far the subject may drift from the middle, `l` the wanted centres over time. */
export function holds(l: { t: number; v: number }[], slack: number): Hold[] {
  // the middle of five: one wrong measurement must not move the camera
  const calm = l.map((x, i) => ({ t: x.t, v: l.slice(Math.max(0, i - 2), i + 3).map((y) => y.v).sort((a, b) => a - b)[Math.floor((Math.min(l.length, i + 3) - Math.max(0, i - 2)) / 2)] }));
  const out: (Hold & { lo: number; hi: number })[] = [];
  for (const x of calm) {
    const h = out.at(-1);
    if (h && Math.max(h.hi, x.v) - Math.min(h.lo, x.v) <= slack * 2) { h.lo = Math.min(h.lo, x.v); h.hi = Math.max(h.hi, x.v); h.to = x.t; }
    else out.push({ from: x.t, to: x.t, at: 0, lo: x.v, hi: x.v });
  }
  return out.map(({ from, to, lo, hi }) => ({ from, to, at: (lo + hi) / 2 }));
}

/** Keyframes that keep the people in `seen` in frame. `cuts` are the source times where the shot changes. */
export function follow(p: Project, c: Clip, a: Asset, seen: Seen[], cuts: number[]): Partial<Clip> | null {
  const s = coverSize(a, p.width, p.height);
  if (!s) return null;
  const across = s.w >= s.h, room = 1 / (across ? s.w : s.h);
  if (room > 0.985) return null; // the whole picture fits already
  const end = sourceTime(c, clipEnd(c), p.fps), frame = (t: number) => Math.max(0, Math.min(c.duration, Math.round(((t - c.srcIn) / c.speed) * p.fps)));
  // Across, the head goes to the middle; up and down, a little above it.
  const pan = (v: number) => Math.max(-1, Math.min(1, ((v - room * (across ? 0.5 : 0.38)) / (1 - room)) * 2 - 1));
  const marks = [c.srcIn, ...cuts.filter((t) => t > c.srcIn + 0.05 && t < end - 0.05), end], keys: Keyframe[] = [];
  const people = subject(seen, room);
  if (!people.length) return null;
  for (let i = 1; i < marks.length; i++) {
    const [from, to] = [marks[i - 1], marks[i]], mine = people.filter((x) => x.t >= from - 0.01 && x.t < to);
    if (!mine.length) { if (i === 1) keys.push({ f: 0, v: 0 }); else keys.push({ f: frame(from), v: 0, ease: "hold" }); continue; }
    const hs = holds(mine.map((x) => ({ t: x.t, v: across ? x.x : x.y })), room * 0.13);
    keys.push({ f: frame(from), v: pan(hs[0].at), ...(i > 1 ? { ease: "hold" as const } : {}) });
    for (let k = 1; k < hs.length; k++) {
      const a0 = hs[k - 1], b0 = hs[k], mid = (a0.to + b0.from) / 2, half = (h: Hold) => Math.min(0.4 * c.speed, Math.max(0, (h.to - h.from) / 2));
      const f0 = Math.max(keys.at(-1)!.f + 1, frame(mid - half(a0))), f1 = Math.max(f0 + 1, frame(mid + half(b0)));
      const walking = a0.to - a0.from < 1.2 || b0.to - b0.from < 1.2;
      if (f0 > keys.at(-1)!.f + 1) keys.push({ f: f0, v: pan(a0.at), ease: "linear" });
      if (f1 < c.duration) keys.push({ f: f1, v: pan(b0.at), ease: walking ? "linear" : "inOut" });
    }
  }
  const tidy = keys.map((k) => ({ ...k, v: +k.v.toFixed(3) })).filter((k, i, l) => !(i && l[i - 1].f >= k.f)).filter((k, i, l) => !(i && l[i - 1].v === k.v && (i === l.length - 1 || l[i + 1].v === k.v || l[i + 1].ease === "hold")));
  const prop = across ? "panX" : "panY", still = tidy.every((k) => Math.abs(k.v - tidy[0].v) < 0.02), { panX: _x, panY: _y, ...rest } = c.keyframes ?? {};
  return { fit: "cover", panX: 0, panY: 0, [prop]: tidy[0].v, keyframes: { ...rest, ...(still ? {} : { [prop]: tidy }) } };
}

type Rect = { x: number; y: number; w: number; h: number }; // the middle and the size
/** Where the whole source picture lies, in shares of the frame, before the clip's own move and size. */
function picture(c: Clip, a: Asset | undefined, W: number, H: number, f: number) {
  const pan = panBox(c, a, W, H, f);
  if (pan || !a?.width || !a.height) return pan ?? { x: 0, y: 0, w: 1, h: 1 };
  const k = (c.fit === "contain" ? Math.min : Math.max)(W / a.width, H / a.height), w = (a.width * k) / W, h = (a.height * k) / H;
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}
/** A place on screen, as a place in the footage. Both in shares, by their middle. Turned clips are taken as straight. */
export function toSource(p: Project, c: Clip, a: Asset | undefined, r: Rect, f: number): Rect {
  const s = Math.max(0.001, valueAt(c, "scale", f)), b = picture(c, a, p.width, p.height, f);
  const u = ((r.x - 0.5 - valueAt(c, "x", f) / p.width) / s) * (c.flipX ? -1 : 1) + 0.5, v = ((r.y - 0.5 - valueAt(c, "y", f) / p.height) / s) * (c.flipY ? -1 : 1) + 0.5;
  return { x: (u - b.x) / b.w, y: (v - b.y) / b.h, w: r.w / s / b.w, h: r.h / s / b.h };
}
/** The other way round. */
export function toFrame(p: Project, c: Clip, a: Asset | undefined, r: Rect, f: number): Rect {
  const s = valueAt(c, "scale", f), b = picture(c, a, p.width, p.height, f), u = b.x + r.x * b.w, v = b.y + r.y * b.h;
  return { x: (u - 0.5) * (c.flipX ? -1 : 1) * s + 0.5 + valueAt(c, "x", f) / p.width, y: (v - 0.5) * (c.flipY ? -1 : 1) * s + 0.5 + valueAt(c, "y", f) / p.height, w: r.w * b.w * s, h: r.h * b.h * s };
}
/** Only the keys that matter: the rest lies on the straight line between them, within `off`. */
export function thin(l: Keyframe[], off: number): Keyframe[] {
  if (l.length < 3) return l;
  const a = l[0], b = l.at(-1)!;
  let worst = 0, at = 0;
  for (let i = 1; i < l.length - 1; i++) { const d = Math.abs(l[i].v - (a.v + ((b.v - a.v) * (l[i].f - a.f)) / (b.f - a.f || 1))); if (d > worst) { worst = d; at = i; } }
  return worst <= off ? [a, b] : [...thin(l.slice(0, at + 1), off).slice(0, -1), ...thin(l.slice(at), off)];
}
type Box = [t: number, x: number, y: number, w: number, h: number];
/** Keyframes that make `c` go with a tracked thing in the clip `on`, keeping the distance it has at `from`. */
export function rideOn(p: Project, c: Clip, on: Clip, a: Asset, boxes: Box[], from: number, size: boolean): Clip["keyframes"] {
  const spots = boxes.flatMap(([t, x, y, w, h]) => { const f = Math.round(on.start + ((t - on.srcIn) / on.speed) * p.fps); return w > 0 && f >= Math.max(c.start, on.start) && f < Math.min(clipEnd(c), clipEnd(on)) ? [{ f, ...toFrame(p, on, a, { x, y, w, h }, f - on.start) }] : []; });
  if (!spots.length) return undefined;
  // three moments averaged: what is followed trembles a little, and that shows on still letters
  const calm = spots.map((s, i) => { const l = i && i < spots.length - 1 ? spots.slice(i - 1, i + 2) : [s], m = (k: "x" | "y" | "w" | "h") => l.reduce((n, q) => n + q[k], 0) / l.length; return { f: s.f, x: m("x"), y: m("y"), w: m("w"), h: m("h") }; });
  const home = calm.reduce((b, s) => (Math.abs(s.f - from) < Math.abs(b.f - from) ? s : b)), rel = home.f - c.start, x0 = valueAt(c, "x", rel), y0 = valueAt(c, "y", rel), s0 = valueAt(c, "scale", rel), big = (s: typeof home) => Math.sqrt((s.w * s.h) / (home.w * home.h));
  const key = (v: (s: typeof home) => number): Keyframe[] => calm.filter((s, i, l) => !i || s.f > l[i - 1].f).map((s) => ({ f: s.f - c.start, v: +v(s).toFixed(3), ease: "linear" }));
  // the distance grows with the thing, so a label beside a face stays beside it when it comes closer
  const k = (s: typeof home) => (size ? big(s) : 1), hx = (home.x - 0.5) * p.width, hy = (home.y - 0.5) * p.height;
  return { ...c.keyframes, x: thin(key((s) => (s.x - 0.5) * p.width + (x0 - hx) * k(s)), p.width * 0.0015), y: thin(key((s) => (s.y - 0.5) * p.height + (y0 - hy) * k(s)), p.height * 0.0015), ...(size ? { scale: thin(key((s) => s0 * big(s)), 0.008) } : {}) };
}
