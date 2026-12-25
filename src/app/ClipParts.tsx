// What can be grabbed on a clip itself: the volume line, fades, keyframes and the transition into it.
import { type PointerEvent as RPointerEvent, memo } from "react";
import { type Animatable, type Clip, type Keyframe, valueAt } from "../../shared/model.ts";

export type Part = { kind: "fadeIn" } | { kind: "fadeOut" } | { kind: "volume" } | { kind: "transition" } | { kind: "volumeKey"; f: number } | { kind: "keys"; f: number };
export type OnPart = (e: RPointerEvent, c: Clip, part: Part, height: number) => void;
export type OnPartOff = (c: Clip, part: Part, at?: number) => void;

const y = (v: number, h: number) => 1 + (1 - Math.min(2, v) / 2) * (h - 2);
/** Frames that hold keyframes, leaving out the volume, which has its own line. */
export const keyFrames = (c: Clip, sound: boolean) => [...new Set(Object.entries(c.keyframes ?? {}).filter(([k]) => !sound || k !== "volume").flatMap(([, l]) => (l as Keyframe[]).map((k) => k.f)))];
/** Move every keyframe at one moment to another. A key already there gives way. */
export function moveKeys(c: Clip, from: number, to: number | null, sound: boolean): Clip["keyframes"] {
  return Object.fromEntries(Object.entries(c.keyframes ?? {}).map(([k, l]) => {
    const list = l as Keyframe[], mine = list.find((x) => x.f === from);
    return [k as Animatable, !mine || (sound && k === "volume") ? list : [...list.filter((x) => x !== mine && x.f !== to), ...(to === null ? [] : [{ ...mine, f: to }])]];
  }));
}

export const ClipParts = memo(({ c, px, height: h, from, to, sound, trans, selected, onPart, off }: { c: Clip; px: number; height: number; from: number; to: number; sound: boolean; trans: number; selected: boolean; onPart: OnPart; off: OnPartOff }) => {
  const width = c.duration * px, w = to - from, ks = c.keyframes?.volume, line = sound && h >= 26 && width > 24;
  const grab = (part: Part) => ({ onPointerDown: (e: RPointerEvent) => onPart(e, c, part, h), onDoubleClick: (e: React.MouseEvent) => { e.stopPropagation(); off(c, part); } });
  let path = "";
  if (line) {
    if (!ks?.length) path = `M0 ${y(c.volume, h)}H${w}`;
    else for (let x = 0; x <= w; x += Math.max(1, Math.min(6, w))) path += `${x ? "L" : "M"}${x} ${y(valueAt(c, "volume", (from + x) / px), h).toFixed(1)}`;
  }
  const a = c.fadeIn * px, b = c.fadeOut * px;
  return <>
    {a > 1 ? <svg className="fade" style={{ left: 0, width: a, height: h }} viewBox="0 0 1 1" preserveAspectRatio="none"><path d="M0 0H1L0 1Z" /></svg> : null}
    {b > 1 ? <svg className="fade" style={{ right: 0, width: b, height: h }} viewBox="0 0 1 1" preserveAspectRatio="none"><path d="M0 0H1V1Z" /></svg> : null}
    {line ? <svg className="volume" style={{ left: from, width: w, height: h }}>
      <path className="grab" d={path} onPointerDown={(e) => onPart(e, c, { kind: "volume" }, h)}
        onDoubleClick={(e) => { e.stopPropagation(); off(c, { kind: "volume" }, Math.round((from + e.clientX - e.currentTarget.ownerSVGElement!.getBoundingClientRect().left) / px)); }}><title>Volume. Drag up or down, double-click to add a point</title></path>
      <path className="line" d={path} />
      {ks?.map((k) => { const x = k.f * px - from; return x >= -6 && x <= w + 6 ? <circle key={k.f} cx={x} cy={y(k.v, h)} r={4} {...grab({ kind: "volumeKey", f: k.f })}><title>{`${Math.round(k.v * 100)}%. Drag to move, double-click to remove`}</title></circle> : null; })}
    </svg> : null}
    {selected ? keyFrames(c, sound).map((f) => <b key={f} className="kf" style={{ left: f * px }} title="Keyframe. Drag to move, click to go there, double-click to remove" {...grab({ kind: "keys", f })} />) : null}
    {trans ? <div className="trans" style={{ width: trans * px }}><i title={`Transition: ${c.transition}. Drag to change its length, double-click to remove`} {...grab({ kind: "transition" })} /></div> : null}
    {width > 44 && h >= 26 ? <><i className="fadeknob" style={{ left: Math.min(width - 14, Math.max(10, a)) }} title="Fade in: drag to the right" {...grab({ kind: "fadeIn" })} />
      <i className="fadeknob" style={{ left: Math.max(14, width - Math.max(10, b)) }} title="Fade out: drag to the left" {...grab({ kind: "fadeOut" })} /></> : null}
  </>;
});
