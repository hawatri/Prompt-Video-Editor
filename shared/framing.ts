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
