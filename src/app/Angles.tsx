/** @jsxImportSource #ui */
// The cameras of a multicam clip, while the playhead is on one. Click, or press 1 to 9, to cut to a camera.
import { type Clip, type Project, clipEnd, sourceTime } from "../../shared/model.ts";
import { edit, get, getFrame, notify, useFrame, useStore } from "./store.ts";

export const multicamAt = (p: Project, f: number, selection: string[]): Clip | undefined => {
  const on = p.clips.filter((c) => c.angles && c.start <= f && clipEnd(c) > f);
  return on.find((c) => selection.includes(c.id)) ?? on.at(-1);
};
export function toCamera(i: number) {
  const p = get().draft ?? get().project!, f = getFrame(), c = multicamAt(p, f, get().selection), a = c?.angles?.[i];
  if (!c) return notify("Put the playhead on a multicam clip first");
  if (a && a.assetId !== c.assetId) return edit([{ type: "angle", id: c.id, assetId: a.assetId, frame: f }], `Camera ${i + 1}`);
}
export function Angles() {
  const p = useStore((s) => s.draft ?? s.project!), selection = useStore((s) => s.selection), f = useFrame(), c = multicamAt(p, f, selection);
  if (!c) return null;
  const now = c.angles!.find((a) => a.assetId === c.assetId)!, t = sourceTime(c, f, p.fps) - now.at;
  return <div className="angles" role="group" aria-label="Cameras">{c.angles!.map((g, i) => {
    const a = p.assets.find((x) => x.id === g.assetId), s = t + g.at, on = g === now, has = !!a && s >= 0 && s < a.duration;
    if (!a) return null;
    const n = Math.max(1, Math.min(100, Math.ceil(a.duration))), w = Math.round((46 * (a.width ?? 16)) / (a.height ?? 9));
    return <button key={g.assetId} aria-pressed={on} disabled={!has} title={has ? `Cut to ${a.name} (${i + 1})` : `${a.name} was not recording here`} onClick={() => void toCamera(i)}>
      <i style={{ width: w, backgroundImage: has ? `url(/media/${p.id}/${a.id}.strip.jpg)` : undefined, backgroundSize: `${w * n}px 46px`, backgroundPosition: `${-Math.max(0, Math.min(n - 1, Math.floor((s / a.duration) * n))) * w}px 0` }} /><span><kbd>{i + 1}</kbd>{a.name}</span></button>;
  })}</div>;
}
