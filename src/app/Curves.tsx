// The curve editor under the timeline: one property of the selected clip, drawn over its length.
import { Diamond, Trash2, X as Close } from "lucide-react";
import { type PointerEvent as RPointerEvent, useEffect, useRef, useState } from "react";
import { ANIMATABLE, type Animatable, type Ease, type Keyframe, valueAt } from "../../shared/model.ts";
import { edit, get, getFrame, preview, seek, set, shown, useFrame, useStore } from "./store.ts";

const NAMES: Partial<Record<Animatable, string>> = { x: "Position X", y: "Position Y", scale: "Size", panX: "Pan X", panY: "Pan Y" };
const label = (k: Animatable) => NAMES[k] ?? k[0].toUpperCase() + k.slice(1);
const PERCENT = ["scale", "opacity", "volume", "brightness", "contrast", "saturation", "vignette", "grain", "sharpen", "temperature", "tint", "panX", "panY"];
const LIMITS: Partial<Record<Animatable, [number, number]>> = { opacity: [0, 1], volume: [0, 2], scale: [0, 20], brightness: [0, 3], contrast: [0, 3], saturation: [0, 3], blur: [0, 200], temperature: [-1, 1], tint: [-1, 1], hue: [-360, 360], vignette: [0, 1], grain: [0, 1], sharpen: [0, 1] };
const EASES: Record<Ease, string> = { inOut: "Smooth", linear: "Straight", in: "Start slow", out: "End slow", hold: "Jump" };
const H = 132, PAD = 12;

export function Curves() {
  const p = useStore(shown), selection = useStore((s) => s.selection), box = useRef<HTMLDivElement>(null), [w, setW] = useState(600);
  const c = selection.length === 1 ? p.clips.find((x) => x.id === selection[0]) : undefined;
  const [prop, setProp] = useState<Animatable>("scale"), [at, setAt] = useState<number | null>(null), [frozen, setFrozen] = useState<[number, number] | null>(null);
  const can = c ? ANIMATABLE.filter((k) => (c.kind === "audio" ? k === "volume" : c.kind === "video" || k !== "volume")) : [];
  const now: Animatable = can.includes(prop) ? prop : can[0] ?? "scale";
  useEffect(() => { const first = c && can.find((k) => c.keyframes?.[k]?.length); if (first) setProp(first); setAt(null); }, [c?.id]);
  useEffect(() => { const el = box.current; if (!el) return; const o = new ResizeObserver(([e]) => setW(e.contentRect.width)); o.observe(el); return () => o.disconnect(); }, [!!c]);
  const close = <button className="icon" title="Close the curve editor" aria-label="Close the curve editor" onClick={() => set({ curves: false })}><Close /></button>;
  if (!c) return <div className="curves"><header><p className="dim">Select one clip to see how its settings move over time.</p>{close}</header></div>;

  const ks = c.keyframes?.[now] ?? [], vs = ks.length ? ks.map((k) => k.v) : [valueAt(c, now, 0)], lo0 = Math.min(...vs), hi0 = Math.max(...vs);
  const least = now === "x" || now === "y" ? 100 : now === "rotation" || now === "hue" ? 30 : now === "blur" ? 10 : 0.5, room = Math.max(least, (hi0 - lo0) * 0.3);
  const lim = LIMITS[now] ?? [-1e5, 1e5], [lo, hi] = frozen ?? (now === "opacity" || now === "volume" ? lim : [Math.max(lim[0], lo0 - room), Math.min(lim[1], hi0 + room)]);
  const X = (f: number) => PAD + (f / c.duration) * (w - 2 * PAD), Y = (v: number) => PAD + (1 - (v - lo) / (hi - lo || 1)) * (H - 2 * PAD);
  const F = (x: number) => Math.max(0, Math.min(c.duration, Math.round(((x - PAD) / (w - 2 * PAD)) * c.duration))), V = (y: number) => Math.max(lim[0], Math.min(lim[1], lo + (1 - (y - PAD) / (H - 2 * PAD)) * (hi - lo)));
  const show = (v: number) => (PERCENT.includes(now) ? `${Math.round(v * 100)}%` : `${Math.round(v * 10) / 10}${now === "rotation" || now === "hue" ? "°" : " px"}`);
  const op = (list: Keyframe[]) => [{ type: "update" as const, id: c.id, patch: { ...(list.length ? {} : { [now]: ks[0]?.v }), keyframes: { ...c.keyframes, [now]: list } } }];
  const save = (list: Keyframe[], what = `Animate ${label(now).toLowerCase()}`) => void edit(op(list), what);
  const key = ks.find((k) => k.f === at);
  const drag = (e: RPointerEvent, k: Keyframe, rest: Keyframe[], fresh: boolean) => {
    if (e.button) return;
    e.preventDefault(); e.stopPropagation();
    const r = box.current!.getBoundingClientRect(), x0 = e.clientX, y0 = e.clientY;
    let list: Keyframe[] | null = fresh ? [...rest, k] : null, moved = false;
    setFrozen([lo, hi]); setAt(k.f);
    if (list) preview(op(list));
    const mv = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 3) return;
      moved = true;
      const f = ev.shiftKey ? k.f : F(ev.clientX - r.left), v = V(ev.clientY - r.top);
      list = [...rest.filter((o) => o.f !== f), { ...k, f, v }];
      setAt(f);
      preview(op(list));
      seek(c.start + Math.min(f, c.duration - 1));
    };
    const end = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", done); removeEventListener("pointercancel", stop); removeEventListener("keydown", esc, true); setFrozen(null); };
    const done = () => { end(); if (list) save(list); else seek(c.start + Math.min(k.f, c.duration - 1)); };
    const stop = () => { end(); set({ draft: null }); };
    const esc = (ev: KeyboardEvent) => { if (ev.key === "Escape") { ev.preventDefault(); ev.stopImmediatePropagation(); stop(); } };
    addEventListener("pointermove", mv); addEventListener("pointerup", done); addEventListener("pointercancel", stop); addEventListener("keydown", esc, true);
  };
  let d = "";
  for (let x = PAD; x <= w - PAD; x += 2) d += `${d ? "L" : "M"}${x} ${Y(valueAt(c, now, ((x - PAD) / (w - 2 * PAD)) * c.duration)).toFixed(1)}`;
  return (
    <div className="curves">
      <header>
        <select aria-label="Property" value={now} onChange={(e) => { setProp(e.target.value as Animatable); setAt(null); }}>{can.map((k) => <option key={k} value={k}>{c.keyframes?.[k]?.length ? "◆ " : ""}{label(k)}</option>)}</select>
        <button title="Add a keyframe at the playhead" onClick={() => { const f = Math.max(0, Math.min(c.duration, getFrame() - c.start)); setAt(f); save([...ks.filter((k) => k.f !== f), { f, v: valueAt(c, now, f) }]); }}><Diamond />Add here</button>
        {key ? <><span>{show(key.v)}</span><select aria-label="How it gets to this keyframe" title="How it gets to this keyframe" value={key.ease ?? "inOut"} onChange={(e) => save(ks.map((k) => (k === key ? { ...k, ease: e.target.value as Ease } : k)), "Keyframe easing")}>{Object.entries(EASES).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>
          <button className="icon" title="Remove this keyframe" aria-label="Remove this keyframe" onClick={() => save(ks.filter((k) => k !== key), "Remove keyframe")}><Trash2 /></button></>
          : <p className="dim">Click the graph to add a point. Drag points, double-click to remove.</p>}
        {close}
      </header>
      <div ref={box} className="graph"><svg width={w} height={H} onPointerDown={(e) => { const r = e.currentTarget.getBoundingClientRect(), f = F(e.clientX - r.left); if (!get().project!.tracks.find((t) => t.id === c.trackId)?.locked) drag(e, { f, v: V(e.clientY - r.top) }, ks.filter((k) => k.f !== f), true); }}>
        {[hi, (hi + lo) / 2, lo].map((v, i) => <g key={i}><path className="grid" d={`M${PAD} ${Y(v)}H${w - PAD}`} /><text x={PAD + 3} y={Y(v) - 3}>{show(v)}</text></g>)}
        <path className="line" d={d} />
        <Now start={c.start} length={c.duration} X={X} />
        {ks.map((k) => <circle key={k.f} className={k.f === at ? "on" : ""} cx={X(k.f)} cy={Y(k.v)} r={5} onPointerDown={(e) => drag(e, k, ks.filter((o) => o !== k), false)} onDoubleClick={() => save(ks.filter((o) => o.f !== k.f), "Remove keyframe")}><title>{show(k.v)}</title></circle>)}
      </svg></div>
    </div>
  );
}
function Now({ start, length, X }: { start: number; length: number; X: (f: number) => number }) {
  const f = useFrame() - start;
  return f >= 0 && f <= length ? <path className="now" d={`M${X(f)} 0V${H}`} /> : null;
}
