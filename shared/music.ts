// What a piece of music is made of, and making it as long as the picture.
import { type Asset, type Clip, type Project, clipEnd, sourceTime, uid } from "./model.ts";
import type { Op } from "./ops.ts";

export type Section = { from: number; to: number; name: "Intro" | "Calm" | "Build" | "Main" | "Peak" | "Outro"; energy: number }; // seconds; energy 0..1
/** Parts of a song from its loudness (one value per 10 ms, dB) and its beats, in blocks of eight beats. */
export function sections(db: ArrayLike<number>, beats: number[]): Section[] {
  if (beats.length < 24) return [];
  const edges = beats.filter((_, i) => i % 8 === 0), end = db.length * 0.01;
  if (edges[0] > 0.5) edges.unshift(0);
  edges.push(end);
  const blocks = edges.slice(0, -1).map((a, i) => { let s = 0, n = 0; for (let k = Math.floor(a * 100); k < Math.min(db.length, edges[i + 1] * 100); k++) { s += 10 ** (Math.max(-70, db[k]) / 10); n++; } return { from: a, to: edges[i + 1], db: 10 * Math.log10(s / Math.max(1, n) + 1e-9) }; }).filter((b) => b.to - b.from > 0.2);
  const sorted = blocks.map((b) => b.db).sort((a, b) => a - b), lo = sorted[Math.floor(sorted.length * 0.05)], hi = sorted[Math.floor(sorted.length * 0.95)], span = Math.max(3, hi - lo);
  const out: (Section & { n: number })[] = [];
  for (const b of blocks) {
    const energy = Math.min(1, Math.max(0, (b.db - hi) / span + 1)), last = out.at(-1);
    if (last && Math.abs(last.energy - energy) < 0.2) { last.energy = (last.energy * last.n + energy) / (last.n + 1); last.n++; last.to = b.to; } else out.push({ from: b.from, to: b.to, name: "Main", energy, n: 1 });
  }
  out.forEach((s, i) => {
    const next = out[i + 1], prev = out[i - 1];
    s.name = i === 0 && next && s.energy < next.energy - 0.15 ? "Intro" : i === out.length - 1 && prev && s.energy < prev.energy - 0.15 ? "Outro" : next && prev && next.energy > s.energy + 0.15 && s.energy > prev.energy + 0.1 ? "Build" : s.energy > 0.85 ? "Peak" : s.energy < 0.4 ? "Calm" : "Main";
  });
  return out.map(({ n: _n, ...s }) => ({ ...s, from: +s.from.toFixed(2), to: +s.to.toFixed(2), energy: +s.energy.toFixed(2) }));
}

/** Make a music clip end with the picture: cut it shorter with a fade, or repeat its middle on the beat. */
export function fitMusic(p: Project, c: Clip, a: Asset, until: number): Op[] {
  const want = until - c.start, fade = Math.min(Math.round(p.fps * 1.5), Math.floor(want / 3));
  if (want < p.fps) return [];
  const clear: Op[] = [], room = Math.floor(((a.duration - c.srcIn) / c.speed) * p.fps);
  const whole = { ...c, duration: Math.min(want, room) };
  if (room >= want) return [{ type: "trim", id: c.id, edge: "end", frame: until }, { type: "update", id: c.id, patch: { fadeOut: fade } }];
  // the loop runs between two beats well inside the song, a whole number of bars apart
  const end = sourceTime(whole, clipEnd(whole), p.fps), b = (a.beats ?? []).filter((x) => x > c.srcIn && x < end), len = end - c.srcIn, i = b.findIndex((x) => x > c.srcIn + len * 0.15);
  let j = b.findLastIndex((x) => x < c.srcIn + len * 0.85);
  if (i >= 0) j -= (((j - i) % 4) + 4) % 4;
  const from = i >= 0 && j > i + 3 ? b[i] : c.srcIn, to = i >= 0 && j > i + 3 ? b[j] : end, f = (s: number) => (s / c.speed) * p.fps, ops: Op[] = clear;
  let at = c.start + Math.round(f(to - c.srcIn));
  ops.push({ type: "trim", id: c.id, edge: "end", frame: Math.min(at, until) });
  const { id: _i, keyframes: _k, transition: _t, transitionFrames: _tf, ...look } = c;
  // cut points are counted from the beat, not added up, so rounding never drifts
  for (let n = 1; at < until && n < 200; n++) {
    const start = at, last = until - start <= f(to - from), tail = last ? until - start : Math.round(f(to - c.srcIn) + f(to - from) * n) + c.start - start;
    if (tail < 1) break;
    ops.push({ type: "add", clip: { ...look, id: uid("c"), start, duration: tail, srcIn: from, fadeIn: 0, fadeOut: last ? Math.min(fade, tail - 1) : 0, transition: "dissolve", transitionFrames: 2 } });
    at = start + tail;
  }
  if (ops.length === 1) ops.push({ type: "update", id: c.id, patch: { fadeOut: fade } });
  return ops;
}
