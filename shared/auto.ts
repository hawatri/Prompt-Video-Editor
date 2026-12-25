// One-click edits, worked out from what is on the timeline. Used by the menus and by agents.
import { timelineWords } from "./captions.ts";
import { type Clip, type Keyframe, type Project, clipEnd, sourceTime } from "./model.ts";
import type { Op } from "./ops.ts";

/** Lower music while someone speaks, with short ramps. */
export function duck(p: Project, ids: string[], low = 0.12, high = 0.6): Op[] {
  const words = timelineWords({ ...p, clips: p.clips.filter((c) => !ids.includes(c.id)) });
  const gap = p.fps * 0.9, ramp = Math.round(p.fps * 0.25), talk: [number, number][] = [];
  for (const w of words) {
    const last = talk.at(-1);
    if (last && w.from - last[1] < gap) last[1] = Math.max(last[1], w.to); else talk.push([w.from, w.to]);
  }
  return ids.map((id) => {
    const c = p.clips.find((x) => x.id === id)!;
    const ks: Keyframe[] = [];
    const put = (f: number, v: number) => { const r = Math.round(Math.max(0, Math.min(c.duration, f - c.start))); if (ks.length && ks.at(-1)!.f >= r) { if (ks.at(-1)!.f === r) ks.at(-1)!.v = v; return; } ks.push({ f: r, v, ease: "inOut" }); };
    for (const [a, b] of talk) {
      if (b < c.start || a > clipEnd(c)) continue;
      if (a - ramp > c.start) put(a - ramp, high);
      put(a, low);
      put(b, low);
      if (b + ramp < clipEnd(c)) put(b + ramp, high);
    }
    return { type: "update", id, patch: { keyframes: { ...c.keyframes, volume: ks }, volume: ks.length ? c.volume : high } } as Op;
  });
}

/** Timeline frames of the beats heard in a clip. */
export function beatFrames(p: Project, c: Clip): number[] {
  const a = p.assets.find((x) => x.id === c.assetId), end = sourceTime(c, clipEnd(c), p.fps);
  return (a?.beats ?? []).filter((b) => b >= c.srcIn && b < end).map((b) => Math.round(c.start + ((b - c.srcIn) / c.speed) * p.fps));
}

export const ANIMATIONS = ["fade in", "slide in left", "slide in right", "slide in up", "zoom in", "pop in", "spin in", "fade out", "slide out left", "slide out down", "zoom out", "slow push in", "slow pull out", "pan left", "pan right", "shake", "pulse", "float"] as const;

/** Ready-made movement, as ordinary keyframes that can be adjusted afterwards. */
export function animation(p: Project, c: Clip, name: string): Op[] {
  const n = Math.min(Math.round(p.fps * 0.5), Math.floor(c.duration / 2)), d = c.duration, W = p.width, H = p.height;
  type K = NonNullable<Clip["keyframes"]>;
  const into = (from: number, to: number): Keyframe[] => [{ f: 0, v: from }, { f: n, v: to, ease: "out" }];
  const out = (from: number, to: number): Keyframe[] => [{ f: d - n, v: from }, { f: d, v: to, ease: "in" }];
  const s = c.scale, over = Math.max(s, 1.12);
  const wave = (base: number, amp: number, every: number): Keyframe[] => Array.from({ length: Math.min(200, Math.floor(d / every) + 1) }, (_, i) => ({ f: i * every, v: base + (i % 2 ? amp : -amp), ease: "inOut" as const }));
  const all: Record<string, K> = {
    "fade in": { opacity: into(0, c.opacity) }, "slide in left": { x: into(c.x - W, c.x) }, "slide in right": { x: into(c.x + W, c.x) }, "slide in up": { y: into(c.y + H * 0.6, c.y), opacity: into(0, c.opacity) },
    "zoom in": { scale: into(s * 0.4, s), opacity: into(0, c.opacity) }, "spin in": { rotation: into(c.rotation - 180, c.rotation), scale: into(0.01, s) },
    "pop in": { scale: [{ f: 0, v: s * 0.3 }, { f: Math.round(n * 0.6), v: s * 1.12, ease: "out" }, { f: n, v: s, ease: "inOut" }] },
    "fade out": { opacity: out(c.opacity, 0) }, "slide out left": { x: out(c.x, c.x - W) }, "slide out down": { y: out(c.y, c.y + H * 0.8) }, "zoom out": { scale: out(s, s * 0.3), opacity: out(c.opacity, 0) },
    "slow push in": { scale: [{ f: 0, v: s }, { f: d, v: s * 1.15, ease: "linear" }] }, "slow pull out": { scale: [{ f: 0, v: s * 1.15 }, { f: d, v: s, ease: "linear" }] },
    "pan left": { x: [{ f: 0, v: W * 0.05 }, { f: d, v: -W * 0.05, ease: "linear" }], scale: [{ f: 0, v: over }] }, "pan right": { x: [{ f: 0, v: -W * 0.05 }, { f: d, v: W * 0.05, ease: "linear" }], scale: [{ f: 0, v: over }] },
    shake: { x: wave(c.x, W * 0.008, 2), y: wave(c.y, H * 0.004, 3), scale: [{ f: 0, v: Math.max(s, 1.04) }] }, pulse: { scale: wave(s * 1.03, s * 0.03, Math.round(p.fps / 4)) }, float: { y: wave(c.y, H * 0.012, Math.round(p.fps * 0.8)) },
  };
  return all[name] ? [{ type: "update", id: c.id, patch: { keyframes: { ...c.keyframes, ...all[name] } } }] : [];
}

/** Picture-in-picture and split-screen positions. */
export const LAYOUTS: Record<string, (W: number, H: number) => Partial<Clip>> = {
  "Full frame": () => ({ x: 0, y: 0, scale: 1, crop: { l: 0, t: 0, r: 0, b: 0 } }),
  "Top half": (_W, H) => ({ x: 0, y: -H / 4, scale: 1, crop: { l: 0, r: 0, t: 0.25, b: 0.25 } }),
  "Bottom half": (_W, H) => ({ x: 0, y: H / 4, scale: 1, crop: { l: 0, r: 0, t: 0.25, b: 0.25 } }),
  "Left half": (W) => ({ x: -W / 4, y: 0, scale: 1, crop: { t: 0, b: 0, l: 0.25, r: 0.25 } }),
  "Right half": (W) => ({ x: W / 4, y: 0, scale: 1, crop: { t: 0, b: 0, l: 0.25, r: 0.25 } }),
  "Corner top right": (W, H) => ({ x: W * 0.31, y: -H * 0.31, scale: 0.32, crop: { l: 0, t: 0, r: 0, b: 0 } }),
  "Corner bottom right": (W, H) => ({ x: W * 0.31, y: H * 0.31, scale: 0.32, crop: { l: 0, t: 0, r: 0, b: 0 } }),
  "Corner bottom left": (W, H) => ({ x: -W * 0.31, y: H * 0.31, scale: 0.32, crop: { l: 0, t: 0, r: 0, b: 0 } }),
};

/** Speed ramps to start from. `at` is a share of the footage. */
export const RAMPS: Record<string, { at: number; speed: number }[]> = {
  "Speed up": [{ at: 0, speed: 1 }, { at: 1, speed: 3 }],
  "Slow down": [{ at: 0, speed: 3 }, { at: 1, speed: 1 }],
  "Hero moment": [{ at: 0, speed: 2.5 }, { at: 0.35, speed: 0.5 }, { at: 0.65, speed: 0.5 }, { at: 1, speed: 2.5 }],
  "Rush through": [{ at: 0, speed: 1 }, { at: 0.3, speed: 4 }, { at: 0.7, speed: 4 }, { at: 1, speed: 1 }],
};

/** How many seconds later the same sound comes in `b` than in `a`, from their loudness (100 values a second).
 *  Null when the two do not clearly match. */
export function soundOffset(a: Uint8Array, b: Uint8Array): number | null {
  // Rises in loudness match between microphones; the level itself does not.
  const rises = (x: Uint8Array, step: number) => {
    const n = Math.floor(x.length / step), l = Array.from({ length: n }, (_, i) => { let s = 0; for (let k = 0; k < step; k++) s += x[i * step + k]; return Math.log(1 + s / step); });
    const r = l.map((v, i) => (i ? Math.max(0, v - l[i - 1]) : 0)), mean = r.reduce((s, v) => s + v, 0) / Math.max(1, n);
    return Float32Array.from(r, (v) => v - mean);
  };
  const best = (x: Float32Array, y: Float32Array, from: number, to: number, least: number) => {
    let top = { lag: 0, score: 0, n: 1 };
    for (let lag = from; lag <= to; lag++) {
      let xy = 0, xx = 0, yy = 0;
      const i0 = Math.max(0, -lag), i1 = Math.min(x.length, y.length - lag);
      if (i1 - i0 < least) continue;
      for (let i = i0; i < i1; i++) { const u = x[i], v = y[i + lag]; xy += u * v; xx += u * u; yy += v * v; }
      const score = xx && yy ? xy / Math.sqrt(xx * yy) : 0;
      if (score > top.score) top = { lag, score, n: i1 - i0 };
    }
    return top;
  };
  const step = Math.max(5, Math.ceil(Math.max(a.length, b.length) / 12000)), ca = rises(a, step), cb = rises(b, step), least = Math.max(10, Math.min(ca.length, cb.length) * 0.25);
  const coarse = best(ca, cb, -ca.length, cb.length, least);
  if (coarse.score < Math.max(0.2, 5 / Math.sqrt(coarse.n))) return null; // chance alone can look a little alike
  const c = coarse.lag * step;
  return best(rises(a, 1), rises(b, 1), c - 2 * step, c + 2 * step, 50).lag / 100;
}
