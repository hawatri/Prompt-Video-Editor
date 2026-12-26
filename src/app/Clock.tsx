/** @jsxImportSource #ui */
import { projectDuration } from "../../shared/model.ts";
import { shown, smoothFile, timecode, useFrame, useStore } from "./store.ts";

export function Clock() {
  const f = useFrame(), p = useStore(shown);
  const state = useStore((s) => (!s.project?.clips.length || smoothFile(s) ? "" : s.cache && s.cache.updatedAt === s.project.updatedAt ? `Smoothing ${Math.round((100 * s.cache.ready.filter(Boolean).length) / Math.max(1, s.cache.ready.length))}%` : ""));
  return <div className="clock" title="Playhead: time and frame"><strong>{timecode(f, p.fps, true)}</strong><span>{f} / {p.clips.length ? projectDuration(p) : 0}</span>{state ? <em>{state}</em> : null}</div>;
}
