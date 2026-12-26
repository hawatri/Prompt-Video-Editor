/** @jsxImportSource #ui */
// The extra tools of a thumbnail: its layers, and ways to bring pictures in and out.
import { ArrowDown, ArrowUp, Captions, Eye, EyeOff, Film, Image, Scissors, Shapes, Sparkles, Trash2, Type } from "lucide-react";
import { useState } from "react";
import type { Clip } from "../../shared/model.ts";
import { api, ask, attempt, edit, get, loadConfig, notify, seek, set, stillFrame, timecode, useStore, working } from "./store.ts";

const ICON: Record<string, typeof Type> = { text: Type, image: Image, video: Film, motion: Shapes, captions: Captions, adjust: Sparkles };
export const cutOutSelected = async () => {
  const p = get().project!, c = p.clips.find((x) => x.id === get().selection[0]);
  if (c?.kind !== "image") return notify("Select a picture first");
  if (!get().config?.cutout && !confirm("The first time, this downloads a free background-removal model (about 170 MB) and keeps it on this computer. Continue?")) return;
  if (await working("Removing the background…", api(`/projects/${p.id}/cutout`, { clip: c.id }))) void loadConfig();
};

export function Layers() {
  const p = useStore((s) => s.draft ?? s.project!), sel = useStore((s) => s.selection), tracks = p.tracks.filter((t) => t.kind === "visual"), order = [...tracks].reverse();
  const layers = order.flatMap((t) => p.clips.filter((c) => c.trackId === t.id));
  /** Swap with the layer above or below. */
  const shift = (c: Clip, by: 1 | -1) => {
    let n = 0;
    for (let i = tracks.findIndex((t) => t.id === c.trackId) + by; tracks[i]; i += by) { n++; if (p.clips.some((x) => x.trackId === tracks[i].id)) { void edit(Array.from({ length: n }, () => ({ type: "moveTrack" as const, id: c.trackId, by })), by > 0 ? "Bring forward" : "Send back"); return; } }
  };
  return <section className="layers" aria-label="Layers"><h3>Layers</h3>{layers.map((c) => { const I = ICON[c.kind] ?? Image; return <div key={c.id} className={sel.includes(c.id) ? "on" : ""}>
    <button className="name" aria-pressed={sel.includes(c.id)} onClick={() => set({ selection: [c.id] })}><I /><span>{c.text?.split("\n")[0] || c.name}</span></button>
    {sel.includes(c.id) ? <><button className="icon" title="Bring forward" aria-label="Bring forward" onClick={() => shift(c, 1)}><ArrowUp /></button><button className="icon" title="Send back" aria-label="Send back" onClick={() => shift(c, -1)}><ArrowDown /></button>
      <button className="icon" title="Delete" aria-label="Delete layer" onClick={() => edit([{ type: "delete", ids: [c.id] }], "Delete layer")}><Trash2 /></button></> : null}
    <button className="icon" title={c.disabled ? "Show" : "Hide"} aria-label={c.disabled ? "Show layer" : "Hide layer"} onClick={() => edit([{ type: "update", id: c.id, patch: { disabled: !c.disabled } }], c.disabled ? "Show layer" : "Hide layer")}>{c.disabled ? <EyeOff /> : <Eye />}</button></div>; })}
    {layers.length ? null : <p className="dim">Empty. Add a frame, text or a picture below the preview.</p>}</section>;
}

export function StillBar({ children }: { children?: React.ReactNode }) {
  const p = useStore((s) => s.project!), sel = useStore((s) => s.selection), makers = useStore((s) => s.config?.makers.length ?? 0), of = p.still?.of, [open, setOpen] = useState(false);
  const picture = p.clips.some((c) => sel.includes(c.id) && c.kind === "image");
  const text = async () => set({ selection: await edit([{ type: "add", clip: { kind: "text", text: "YOUR TITLE", start: 0, duration: p.fps, trackId: p.clips.some((c) => c.trackId === "V3") ? undefined : "V3", textStyle: "bold", fontSize: Math.round(Math.min(p.width, p.height) * 0.16) } as Clip }], "Add text") });
  const draw = async () => { const prompt = await ask("What should the picture show?"); if (!prompt?.trim()) return; const r = await working("Drawing the picture, about a minute…", api<{ id: string }>(`/projects/${p.id}/image`, { prompt })); if (r) set({ selection: [r.id] }); };
  return <><div className="stillbar">
    <button onClick={text}><Type />Text</button>{of ? <button aria-expanded={open} onClick={() => setOpen(!open)}><Film />From the video</button> : null}
    <button disabled={!makers} title={makers ? "Draw a picture with AI" : "Sign in to Codex, or add an OpenAI or Google key in Settings"} onClick={draw}><Sparkles />AI picture</button>
    <button disabled={!picture} title={picture ? "Keep only the subject of the selected picture" : "Select a picture first"} onClick={cutOutSelected}><Scissors />Cut out</button>
    <span />
    <a className="btn primary" href={`/api/projects/${p.id}/frame/${stillFrame(p)}?format=jpg`} download={`${p.name}.jpg`}>Save JPG</a><a className="btn" href={`/api/projects/${p.id}/frame/${stillFrame(p)}`} download={`${p.name}.png`}>PNG</a>{children}</div>
    {open && of ? <Frames of={of} done={() => setOpen(false)} /> : null}</>;
}

/** Pick a moment of the video by eye. */
function Frames({ of, done }: { of: string; done: () => void }) {
  const p = useStore((s) => s.project!), [v, setV] = useState<{ length: number; fps: number; at: number } | null>(null), [f, setF] = useState(0), [shot, setShot] = useState(0);
  useState(() => { void attempt(api<{ length: number; fps: number; updatedAt: number }>(`/projects/${of}/size`)).then((r) => { if (r) { setV({ ...r, at: r.updatedAt }); setF(Math.floor(r.length / 3)); setShot(Math.floor(r.length / 3)); } }); });
  if (!v) return <div className="frames dim">Loading…</div>;
  const back = !p.clips.some((c) => c.trackId === "V1");
  return <div className="frames"><img alt="Chosen frame" src={`/api/projects/${of}/frame/${shot}?w=480&v=${v.at}`} />
    <div><label>{timecode(f, v.fps, true)}<input type="range" min={0} max={Math.max(0, v.length - 1)} value={f} onChange={(e) => setF(+e.target.value)} onPointerUp={() => setShot(f)} onKeyUp={() => setShot(f)} /></label>
      <div className="row2">{([["V1", back ? "Use as background" : "Replace background"], ["V2", "Add on top"]] as const).map(([track, label]) => <button key={track} onClick={async () => { const r = await working("Taking the frame…", api<{ id: string }>(`/projects/${p.id}/grab`, { at: f / v.fps, track })); if (r) { set({ selection: [r.id] }); seek(0); done(); } }}>{label}</button>)}</div></div></div>;
}
