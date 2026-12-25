// Nested clips taken apart again, for everything that thinks in plain clips: words, other editors' files.
import { type Clip, type Project, type Track, clipEnd, inner, trackSilent } from "./model.ts";
import { trimHead } from "./ops.ts";

/** The same video without nested clips. Their contents land where they are heard and seen; effects on the nested clip itself are left out. */
export function flat(p: Project): Project {
  if (!p.clips.some((c) => c.nest)) return p;
  const tracks: Track[] = [], clips = p.clips.filter((c) => !c.nest);
  for (const t of p.tracks) {
    tracks.push(t);
    for (const c of p.clips) if (c.nest && c.trackId === t.id && !c.disabled) {
      const q = flat(inner(p, c)), from = Math.round(c.srcIn * p.fps), to = from + c.duration, host = q.tracks.find((x) => x.kind === "visual")?.id;
      for (const u of q.tracks) {
        const mine = q.clips.filter((x) => x.trackId === u.id && x.start < to && clipEnd(x) > from).map((x): Clip => {
          const n = { ...structuredClone(x), id: `${c.id}/${x.id}` };
          if (clipEnd(n) > to) n.duration = to - n.start;
          if (n.start < from) trimHead(p, n, from);
          n.start += c.start - from;
          n.volume *= c.volume * (u.id === host && t.volume !== undefined ? 1 : t.volume ?? 1);
          if (trackSilent(q, u)) { n.volume = 0; if (n.keyframes) delete n.keyframes.volume; }
          return n;
        });
        if (!mine.length || (u.kind === "visual" && u.hidden)) continue;
        // Its main track has this stretch of the outer track to itself, so it can go straight there.
        const id = u.id === host ? t.id : `${c.id}/${u.id}`;
        if (u.id !== host) tracks.push({ ...u, id, sync: true, muted: t.muted || (t.hidden && t.kind === "visual"), solo: t.solo, hidden: t.hidden });
        clips.push(...mine.map((x) => ({ ...x, trackId: id })));
      }
    }
  }
  return { ...p, tracks, clips: clips.sort((a, b) => a.start - b.start) };
}
