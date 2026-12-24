import { projectDuration } from "../../shared/model.ts";
import { shown, timecode, useFrame, useStore } from "./store.ts";

export function Clock() {
  const f = useFrame(), p = useStore(shown);
  return <div className="clock" title="Playhead: time and frame"><strong>{timecode(f, p.fps, true)}</strong><span>{f} / {p.clips.length ? projectDuration(p) : 0}</span></div>;
}
