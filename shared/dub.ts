// A dubbed voice: one sound per phrase, laid out so that nothing overlaps and nobody has to talk too fast.
import { type Clip, type Project, allClips, clipEnd, inner, isMedia } from "./model.ts";
import type { Op } from "./ops.ts";
import { units } from "./translate.ts";

export const FASTEST = 1.25;
/** Sounds made for a dub are marked, so they are never taken for music or for the person's own files. */
export const isDub = (a?: { madeBy?: string }) => !!a?.madeBy?.startsWith("dub:");
export const dubLang = (a?: { madeBy?: string }) => (isDub(a) ? (a!.madeBy!.endsWith(":own") ? "" : a!.madeBy!.split(":")[1]) : undefined);

export type Said = { from: number; to: number; seconds: number }; // where the original phrase is, in frames, and how long the voice takes at its own speed
export type Fit = { start: number; frames: number; tempo: number; late: number; cut: number }; // cut: frames that do not fit before the end of the video
/** Place phrases one after another. A long one may run on into the silence after it, then speeds up, then starts a
 *  little early, and only then pushes the next one back, which catches up as soon as it can. */
export function fitDub(list: Said[], total: number, fps: number, most = FASTEST): Fit[] {
  const gap = Math.max(1, Math.round(fps * 0.06)), out: Fit[] = [];
  let free = 0;
  list.forEach((x, i) => {
    const want = Math.max(0, Math.round(x.from)), end = i + 1 < list.length ? Math.min(total, Math.max(Math.round(list[i + 1].from) - gap, want)) : total, long = (t: number) => Math.max(1, Math.ceil((x.seconds / t) * fps - 1e-6));
    let start = Math.max(free, want);
    const over = start + long(most) - end;
    if (over > 0) start = Math.max(free, Math.min(start, want - Math.min(over, Math.round(fps * 0.4))));
    const room = end - start, tempo = long(1) <= room ? 1 : Math.min(most, room > 0 ? Math.ceil(((x.seconds * fps) / room) * 100) / 100 : most), frames = long(tempo);
    out.push({ start, frames, tempo, late: Math.max(0, start - want), cut: Math.max(0, Math.min(frames, start + frames - total)) });
    free = start + frames + gap;
  });
  return out;
}

const loud = (c: Clip, by: number): Partial<Clip> => {
  const keys = c.keyframes?.volume;
  return { volume: +(c.volume * by).toFixed(5), ...(keys ? { keyframes: { ...c.keyframes, volume: keys.map((k) => ({ ...k, v: +(k.v * by).toFixed(5) })) } } : {}) };
};
/** Edits that set how loud the original voice stays (1 = as before), measured from what it was before any dub.
 *  Muted is a thousandth, not nothing: captions come from the clips that can be heard. */
export function voiceLevel(p: Project, level: number): Op[] {
  const to = level >= 1 ? 1 : Math.max(0.001, level);
  return p.clips.flatMap((c): Op[] => {
    if (c.nest) { const ops = voiceLevel(inner(p, c), level); return ops.length ? [{ type: "inside", id: c.id, ops }] : []; }
    const words = isMedia(c) ? p.assets.find((a) => a.id === c.assetId)?.transcript?.words : undefined, end = c.srcIn + (c.duration / p.fps) * c.speed, was = c.dubbed ?? 1;
    const speaks = !!words?.some((w) => (w.s + w.e) / 2 >= c.srcIn && (w.s + w.e) / 2 < end) && (c.volume > 0 || !!c.keyframes?.volume);
    if (p.tracks.find((t) => t.id === c.trackId)?.locked || (!speaks && c.dubbed === undefined) || was === to) return [];
    return [{ type: "update", id: c.id, patch: { ...loud(c, to / was), dubbed: to === 1 ? undefined : to } }];
  });
}
export const dubClips = (p: Project) => p.clips.filter((c) => isDub(p.assets.find((a) => a.id === c.assetId)));

/** Does the dub on the timeline still say what the edit says, at the right moments? */
export function dubState(p: Project): { lang: string; wrong: number } | null {
  const cs = dubClips(p), lang = dubLang(p.assets.find((a) => a.id === cs[0]?.assetId));
  if (lang === undefined) return null;
  const us = units(p, lang).units, spare = [...cs];
  const lost = us.filter((u) => { const i = spare.findIndex((c) => c.text === u.text && c.start < u.to + p.fps * 1.5 && clipEnd(c) > u.from - p.fps * 0.5); if (i >= 0) spare.splice(i, 1); return i < 0; }).length;
  return { lang, wrong: lost + spare.length };
}
/** Removes the dub and gives the original voice its loudness back. */
export function undub(p: Project): Op[] {
  const used = new Set(dubClips(p).map((c) => c.id)), ops = voiceLevel(p, 1);
  const drop = p.assets.filter((a) => isDub(a) && !allClips(p.clips).some((c) => c.assetId === a.id && !used.has(c.id)));
  const own = p.tracks.filter((t) => t.name === "Dub" && t.kind === "audio" && !t.locked && p.clips.some((c) => c.trackId === t.id) && p.clips.every((c) => c.trackId !== t.id || used.has(c.id)));
  return [...ops, ...(used.size ? [{ type: "delete", ids: [...used] } as Op] : []), ...drop.map((a): Op => ({ type: "deleteAsset", id: a.id })), ...own.map((t): Op => ({ type: "deleteTrack", id: t.id }))];
}
