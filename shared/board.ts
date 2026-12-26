// The plan of a video before there are clips: a list of shots that a person or an agent fills, puts in order and sends to the timeline.
import { type Clip, type Project, clipEnd, mainTrack, uid } from "./model.ts";
import type { Op } from "./ops.ts";
export type Shot = { id: string; note: string; say?: string; seconds: number; assetId?: string; srcIn?: number; prompt?: string; clip?: string };

/** Shots with a picture become clips at the end of the main track, the others a card with their note. */
export function toTimeline(p: Project, ids?: string[]): Op[] {
  const track = mainTrack(p)!;
  let at = Math.max(0, ...p.clips.filter((c) => c.trackId === track).map(clipEnd));
  return (p.board ?? []).filter((s) => (!ids || ids.includes(s.id)) && !p.clips.some((c) => c.id === s.clip)).flatMap((s): Op[] => {
    const a = p.assets.find((x) => x.id === s.assetId && x.status === "ready"), id = uid("c"), from = s.srcIn ?? 0;
    const room = a && a.kind !== "image" ? (a.duration - from) * p.fps : Infinity, duration = Math.max(1, Math.floor(Math.min(room, s.seconds * p.fps))), start = at;
    at += duration;
    const clip: Partial<Clip> & Pick<Clip, "kind" | "start" | "duration"> = a && a.kind !== "audio" ? { id, kind: a.kind, assetId: a.id, srcIn: from, start, duration, trackId: track }
      : { id, kind: "text", text: s.note.slice(0, 200) || "Shot", start, duration, trackId: track, textStyle: "plain", fontSize: Math.round(Math.min(p.width, p.height) * 0.05), name: `Shot: ${s.note.slice(0, 30)}` };
    return [{ type: "add", clip }, { type: "shot", id: s.id, patch: { clip: id } }];
  });
}
