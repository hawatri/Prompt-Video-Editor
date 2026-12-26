/** @jsxImportSource #ui */
// While a cut is being trimmed: the last picture before it and the first one after it, side by side.
import { useEffect, useRef } from "react";
import { type Asset, type Clip, type Project, clipEnd, sourceTime } from "../../shared/model.ts";
import { useStore } from "./store.ts";

export type Shot = { asset: string; t: number } | null;
export const shotOf = (p: Project, c: Clip | undefined, frame: number): Shot => (c?.assetId && c.kind !== "audio" ? { asset: c.assetId, t: c.kind === "image" ? 0 : sourceTime(c, frame, p.fps) } : null);
export const shotsAt = (p: Project, c: Clip, edge: "start" | "end"): [Shot, Shot] => {
  const at = edge === "start" ? c.start : clipEnd(c), near = p.clips.find((x) => x.trackId === c.trackId && x.id !== c.id && (edge === "start" ? clipEnd(x) === at : x.start === at));
  const [l, r] = edge === "start" ? [near, c] : [c, near];
  return [shotOf(p, l, at - 1), shotOf(p, r, at)];
};

function Picture({ pid, a, t, label }: { pid: string; a?: Asset; t: number; label: string }) {
  const v = useRef<HTMLVideoElement>(null), want = useRef(t);
  want.current = t + 0.001;
  // Ask for the newest picture only once the last one has arrived, or the video never shows any.
  const go = () => { const el = v.current; if (el && !el.seeking && el.readyState > 0 && Math.abs(el.currentTime - want.current) > 0.004) el.currentTime = want.current; };
  useEffect(go, [t]);
  return <figure>{!a ? null : a.kind === "image" ? <img alt="" src={`/media/${pid}/${a.file}`} /> : <video ref={v} src={`/media/${pid}/${a.proxy ?? a.file}`} muted playsInline preload="auto" onLoadedMetadata={go} onSeeked={go} />}<figcaption>{label}</figcaption></figure>;
}
export function TwoUp() {
  const s = useStore((x) => x.twoUp), p = useStore((x) => x.project);
  if (!s || !p || (!s[0] && !s[1])) return null;
  const of = (x: Shot) => p.assets.find((a) => a.id === x?.asset);
  return <div className="twoup"><Picture key={`l${s[0]?.asset}`} pid={p.id} a={of(s[0])} t={s[0]?.t ?? 0} label="Last frame before the cut" /><Picture key={`r${s[1]?.asset}`} pid={p.id} a={of(s[1])} t={s[1]?.t ?? 0} label="First frame after" /></div>;
}
