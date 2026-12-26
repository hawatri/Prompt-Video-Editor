/** @jsxImportSource #ui */
// Look at a file and mark the part to use, before it goes on the timeline.
import { Pause, Play, X } from "lucide-react";
import { type PointerEvent as RPointerEvent, useEffect, useRef, useState } from "react";
import type { Asset } from "../../shared/model.ts";
import { addAsset } from "./actions.ts";
import { get, getFrame, player, set, timecode, useStore } from "./store.ts";

export function Source({ a }: { a: Asset }) {
  const p = useStore((s) => s.project!), marks = useStore((s) => s.marks[a.id]), [t, setT] = useState(marks?.[0] ?? 0), [on, setOn] = useState(false);
  const v = useRef<HTMLVideoElement>(null), bar = useRef<HTMLDivElement>(null), root = useRef<HTMLDivElement>(null);
  const [i, o] = marks ?? [0, a.duration], least = 1 / p.fps, pct = (x: number) => `${(x / a.duration) * 100}%`, tc = (s: number) => timecode(Math.round(s * p.fps), p.fps, true);
  const mark = (x: number, y: number) => set({ marks: { ...get().marks, [a.id]: [Math.max(0, Math.min(x, a.duration - least)), Math.min(a.duration, Math.max(y, least))] } });
  const setIn = (s: number) => mark(s, o > s + least ? o : a.duration), setOut = (s: number) => mark(i < s - least ? i : 0, s);
  const go = (s: number) => { const x = Math.max(0, Math.min(a.duration - 0.01, s)); if (v.current) v.current.currentTime = x; setT(x); };
  const toggle = () => { const el = v.current!; if (!el.paused) return el.pause(); player.current?.pause(); if (el.currentTime >= o - 0.05 || el.currentTime < i - 0.05) el.currentTime = i; void el.play(); };
  useEffect(() => { root.current?.focus({ preventScroll: true }); root.current?.scrollIntoView({ block: "nearest" }); if (v.current) v.current.currentTime = i; }, [a.id]);
  useEffect(() => { if (!on) return; let r = 0; const f = () => { const el = v.current; if (!el) return; setT(el.currentTime); if (el.currentTime >= (get().marks[a.id]?.[1] ?? a.duration)) el.pause(); r = requestAnimationFrame(f); }; f(); return () => cancelAnimationFrame(r); }, [on, a.id]);
  const drag = (e: RPointerEvent, what: "in" | "out" | "play") => {
    if (e.button) return;
    e.preventDefault(); e.stopPropagation(); root.current?.focus({ preventScroll: true });
    v.current?.pause();
    const r = bar.current!.getBoundingClientRect(), mv = (ev: { clientX: number }) => { const s = Math.max(0, Math.min(a.duration, ((ev.clientX - r.left) / r.width) * a.duration)); if (what === "in") mark(Math.min(s, o - least), o); else if (what === "out") mark(i, Math.max(s, i + least)); go(s); };
    const end = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", end); removeEventListener("pointercancel", end); };
    addEventListener("pointermove", mv); addEventListener("pointerup", end); addEventListener("pointercancel", end);
    if (what === "play") mv(e);
  };
  const keys = (e: React.KeyboardEvent) => {
    const k = e.key.toLowerCase(), step = (e.shiftKey ? 10 : 1) / p.fps;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const f = ({ " ": toggle, i: () => setIn(t), o: () => setOut(t), arrowleft: () => go(t - step), arrowright: () => go(t + step), escape: () => set({ source: null }) } as Record<string, () => void>)[k];
    if (f && !(k === " " && (e.target as HTMLElement).tagName === "BUTTON")) { e.preventDefault(); e.stopPropagation(); f(); }
  };
  const main = a.kind === "audio" ? "A2" : "V1", src = `/media/${p.id}/${a.proxy ?? a.file}`;
  return (
    <div className="source" ref={root} tabIndex={-1} onKeyDown={keys} aria-label={`Trim ${a.name}`}>
      <header><b title={a.name}>{a.name}</b><button className="icon" title="Close" aria-label="Close" onClick={() => set({ source: null })}><X /></button></header>
      <video ref={v} src={src} className={a.kind === "audio" ? "sound" : ""} playsInline preload="auto" onPlay={() => setOn(true)} onPause={() => setOn(false)} onClick={toggle} />
      <div className="srcbar" ref={bar} onPointerDown={(e) => drag(e, "play")}><div style={{ left: pct(i), right: `${100 - (o / a.duration) * 100}%` }} /><i className="in" title="Start (I)" style={{ left: pct(i) }} onPointerDown={(e) => drag(e, "in")} /><i className="out" title="End (O)" style={{ left: pct(o) }} onPointerDown={(e) => drag(e, "out")} /><u style={{ left: pct(t) }} /></div>
      <div className="row2"><button className="icon" aria-label={on ? "Pause" : "Play"} title="Play the marked part (Space)" onClick={toggle}>{on ? <Pause /> : <Play />}</button><button title="I" onClick={() => setIn(t)}>Start here</button><button title="O" onClick={() => setOut(t)}>End here</button></div>
      <p className="dim">{tc(t)}. Using {tc(o - i)} of {tc(a.duration)}</p>
      <div className="row2"><button className="primary" title="Pushes later clips to the right" onClick={() => void addAsset(a, getFrame(), main, true)}>Insert at playhead</button><button title="Replaces what is there" onClick={() => void addAsset(a, getFrame(), main, false)}>Overwrite</button><button onClick={() => void addAsset(a)}>Add at end</button></div>
    </div>
  );
}
