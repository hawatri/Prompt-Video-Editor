// Who is speaking: the people heard on the timeline, and cameras that follow them.
import { type CaptionWord, timelineWords } from "./captions.ts";
import { type Asset, type Clip, type Project, clipEnd, sourceTime, speakerColor, speakerName } from "./model.ts";
import type { Op } from "./ops.ts";

/** One voice of one file. `key` names it across files. */
export type Voice = { key: string; assetId: string; who: number; name: string; color: string; seconds: number; first: number };
export const voiceKey = (w: Pick<CaptionWord, "assetId" | "who">) => (w.who === undefined ? null : `${w.assetId}:${w.who}`);

/** The people heard on the timeline, longest first. */
export function voicesOn(p: Project): Voice[] {
  const by = new Map<string, Voice>();
  for (const w of timelineWords(p)) {
    const key = voiceKey(w);
    if (!key) continue;
    const a = p.assets.find((x) => x.id === w.assetId), v = by.get(key) ?? by.set(key, { key, assetId: w.assetId, who: w.who!, name: speakerName(a, w.who!), color: speakerColor(a, w.who!), seconds: 0, first: w.from }).get(key)!;
    v.seconds += (w.to - w.from) / p.fps;
  }
  return [...by.values()].sort((a, b) => b.seconds - a.seconds);
}

/** A list of speakers per word, as the shortest list of stretches. */
export function stretches(who: (number | null)[]): [number, number, number | null][] {
  const out: [number, number, number | null][] = [];
  who.forEach((x, i) => { const last = out.at(-1); if (last && last[2] === x) last[1] = i; else out.push([i, i, x]); });
  return out;
}

/** Stretches of an asset's words given to a speaker, new ones included: `name` may be somebody not in the list yet. */
export function assign(a: Asset, from: number, to: number, name: string): Op {
  const names = a.speakers ? [...a.speakers] : [], at = names.findIndex((s) => s.name.toLowerCase() === name.trim().toLowerCase());
  return at >= 0 ? { type: "speakers", assetId: a.id, who: [[from, to, at]] } : { type: "speakers", assetId: a.id, names: [...names, { name }], who: [[from, to, names.length]] };
}

/** All pieces of the multicam clip that `c` is a part of. */
export const camPieces = (p: Project, c: Clip): Clip[] => { const k = JSON.stringify(c.angles); return p.clips.filter((x) => x.trackId === c.trackId && x.angles && JSON.stringify(x.angles) === k).sort((a, b) => a.start - b.start); };

/** When to show which camera: `cams` says which file shows each voice; "" is the camera that is there already, for people without one. No shot is shorter than `least` seconds, so a quick "yes" does not cut. */
export function shotsFor(p: Project, from: number, to: number, cams: Record<string, string>, least: number): { from: number; cam: string }[] {
  type Turn = { from: number; cam: string };
  let turns: Turn[] = [], end = -Infinity;
  for (const w of timelineWords(p)) {
    const key = voiceKey(w), cam = key ? cams[key] ?? "" : null;
    if (w.from >= to || w.to <= from) continue;
    // Cut in the pause before the new voice, just ahead of it.
    if (cam !== null && turns.at(-1)?.cam !== cam) turns.push({ cam, from: turns.length ? Math.round(w.from - Math.max(0, Math.min((w.from - end) / 2, p.fps * 0.15))) : from });
    end = Math.max(end, w.to);
  }
  const join = () => { turns = turns.filter((t, i) => !i || turns[i - 1].cam !== t.cam); };
  for (;;) {
    const long = turns.map((t, i) => (turns[i + 1]?.from ?? to) - t.from), short = Math.min(...long);
    if (turns.length < 2 || short >= least * p.fps) return turns;
    const i = long.indexOf(short);
    if (i === 0) turns[1].from = turns[0].from;
    turns.splice(i, 1);
    join();
  }
}

/** Cut a multicam clip to whoever speaks. Works from the last cut to the first, so every edit can name the clip it started with. */
export function followSpeakers(p: Project, id: string, cams: Record<string, string>, least = 1.5): Op[] {
  const c0 = p.clips.find((c) => c.id === id);
  if (!c0?.angles) return [];
  const all = camPieces(p, c0), shots = shotsFor(p, all[0].start, clipEnd(all.at(-1)!), cams, least), ops: Op[] = [], few = Math.round(p.fps * 0.3);
  for (const c of all) {
    const now = c.angles!.find((a) => a.assetId === c.assetId);
    if (!now) continue;
    const films = (cam: string, f: number) => { const g = c.angles!.find((a) => a.assetId === cam), a = p.assets.find((x) => x.id === cam); if (!g || !a) return false; const t = sourceTime(c, f, p.fps) - now.at + g.at; return t >= 0 && t < a.duration - 0.1; };
    const mine: { from: number; cam: string }[] = [];
    for (const s of shots) {
      const from = s.from - c.start < few ? c.start : s.from;
      if (from > clipEnd(c) - few && from > c.start) continue;
      const cam = s.cam && films(s.cam, from) ? s.cam : c.assetId!; // a camera that was not running then cannot be shown
      if (from === c.start) mine.splice(0, mine.length, { from, cam }); else if ((mine.at(-1)?.cam ?? c.assetId) !== cam) mine.push({ from, cam });
    }
    for (const s of mine.reverse()) if (s.cam !== c.assetId) ops.push({ type: "angle", id: c.id, assetId: s.cam, frame: s.from }); else if (s.from > c.start) ops.push({ type: "split", ids: [c.id], frame: s.from });
  }
  return ops;
}
