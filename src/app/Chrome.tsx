/** @jsxImportSource #ui */
// The window around the panels: menus, right-click menu, command search, prompts, splitters.
import { ChevronDown, ChevronLeft, CloudOff, Minus, PictureInPicture2, Redo2, Undo2, LoaderCircle, Search } from "lucide-react";
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { COMMANDS, type Command, keyNow, run } from "./commands.ts";
import { PANES, type Pane, solo } from "./link.ts";
import { type Layout, PANE_KEY, type Workspace, api, attempt, bringBack, detach, edit, get, redo, set, setLayout, span, undo, useStore } from "./store.ts";

const MENUS = ["File", "Edit", "Clip", "Timeline", "Insert", "Transition", "Camera", "Animate", "Layout", "Audio", "Play", "View", "Help"];

const Items = ({ list, onPick }: { list: Command[]; onPick: () => void }) => <>{list.map((c) => <div key={c.id}>{c.sep ? <hr /> : null}
  <button role="menuitem" disabled={c.when ? !c.when() : false} onClick={() => { onPick(); run(c.id); }}><span>{c.label}</span>{keyNow(c) ? <kbd>{keyNow(c)}</kbd> : null}</button></div>)}</>;

export function TopBar() {
  const p = useStore((s) => s.project!), connected = useStore((s) => s.connected), busy = useStore((s) => s.busy), ex = useStore((s) => s.exports.find((x) => x.status === "running"));
  const task = useStore((s) => s.tasks.find((t) => t.progress !== null && !t.error)), cutting = useStore((s) => Object.values(s.people).find((x) => !x.error));
  const [open, setOpen] = useState<string | null>(null), [name, setName] = useState(p.name);
  const bar = useRef<HTMLElement>(null);
  useEffect(() => setName(p.name), [p.name]);
  useEffect(() => {
    if (!open) return;
    const f = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === "Escape" : !bar.current?.contains(e.target as Node)) setOpen(null); };
    addEventListener("pointerdown", f); addEventListener("keydown", f);
    return () => { removeEventListener("pointerdown", f); removeEventListener("keydown", f); };
  }, [open]);
  return (
    <header className="top">
      {p.still ? <a href={`#${p.still.of ?? ""}`} className="icon" title="Back to the video"><ChevronLeft />Video</a> : <a href="#" className="icon" aria-label="All projects" title="All projects"><ChevronLeft /></a>}
      {p.from ? <button className="icon from" title={p.from.kind === "short" ? `A short from “${p.from.name}”. Shows all of them` : `Another opening for “${p.from.name}”. Compare them and keep one`} onClick={() => set({ dialog: p.from!.kind === "short" ? "shorts" : "openings" })}>{p.from.kind === "short" ? "All shorts" : "Compare"}</button> : null}
      <span className="quick"><button className="icon" aria-label="Undo" onClick={undo}><Undo2 /></button><button className="icon" aria-label="Redo" onClick={redo}><Redo2 /></button></span>
      <nav ref={bar} role="menubar">{MENUS.filter((m) => !p.still || !["Timeline", "Transition", "Camera", "Animate", "Audio", "Play"].includes(m)).map((m) => (
        <div key={m}><button role="menuitem" aria-haspopup="menu" aria-expanded={open === m} onClick={() => setOpen(open === m ? null : m)} onPointerEnter={() => open && setOpen(m)}>{m}</button>
          {open === m ? <div className="menu" role="menu"><Items list={COMMANDS.filter((c) => c.menu === m || (m === "Edit" && c.menu === "Tools"))} onPick={() => setOpen(null)} /></div> : null}</div>
      ))}</nav>
      <input className="title" aria-label="Project name" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
        onBlur={() => (name.trim() && name !== p.name ? void edit([{ type: "project", patch: { name: name.trim() } }], "Rename") : setName(p.name))} />
      <span className="state">{busy ? <><LoaderCircle className="spin" />{busy}</> : ex ? <><LoaderCircle className="spin" /><span title={ex.name}>{ex.auto ? "Auto export" : ex.stage} {Math.round(ex.progress * 100)}%{ex.left ? `, ${span(ex.left)} left` : ""}</span></> : cutting ? <span title={`Cutting out the person in ${cutting.name}. The words move behind them when it is done`}><LoaderCircle className="spin" />Cutting out the person {Math.round(cutting.progress * 100)}%</span> : task ? <><LoaderCircle className="spin" />{task.label}{task.progress ? ` ${Math.round(task.progress * 100)}%` : ""}{task.stop ? <button className="link" onClick={() => void attempt(api("/tasks/stop", { id: task.id }))}>Stop</button> : null}</> : connected ? null : <><CloudOff />Reconnecting…</>}</span>
      <button className="find" aria-label="Search commands" onClick={() => set({ dialog: "palette" })}><Search /><span>Search commands</span><kbd>Ctrl+K</kbd></button>
    </header>
  );
}

const SettingsDialog = lazy(() => import("./Settings.tsx")), TemplatesDialog = lazy(() => import("./Templates.tsx")), CheckDialog = lazy(() => import("./Check.tsx"));
const ShortsDialog = lazy(() => import("./Shorts.tsx").then((m) => ({ default: m.ShortsDialog }))), OpeningsDialog = lazy(() => import("./Shorts.tsx").then((m) => ({ default: m.OpeningsDialog })));
const TranslateDialog = lazy(() => import("./Languages.tsx").then((m) => ({ default: m.TranslateDialog }))), DubDialog = lazy(() => import("./Languages.tsx").then((m) => ({ default: m.DubDialog })));
const More = Object.fromEntries((["Versions", "Phone", "Many", "Brands", "Post", "VoiceOver", "Make", "Shortcuts", "Site"] as const).map((k) => [k, lazy(() => import("./More.tsx").then((m) => ({ default: m[k] })))])), MORE: Record<string, string> = { versions: "Versions", phone: "Phone", many: "Many", brands: "Brands", post: "Post", say: "VoiceOver", make: "Make", shortcuts: "Shortcuts", site: "Site" };
const Record = lazy(() => import("./Record.tsx").then((m) => ({ default: m.Record })));
const CleanupDialog = lazy(() => import("./Cleanup.tsx")), SpeakersDialog = lazy(() => import("./Speakers.tsx"));

/** Every panel can shrink to a thin strip or move to a window of its own. */
export function PaneButtons({ pane }: { pane: Pane }) {
  if (solo) return <button className="icon" title="Close this window and put the panel back" aria-label="Put the panel back" onClick={() => window.close()}><PictureInPicture2 /></button>;
  return <span className="panebtns"><button className="icon" title="Open in its own window (Shift-click: in a tab)" aria-label={`Open ${PANES[pane]} in its own window`} onClick={(e) => detach(pane, e.shiftKey)}><PictureInPicture2 /></button>
    <button className="icon" title="Collapse" aria-label={`Collapse ${PANES[pane]}`} onClick={() => setLayout({ [PANE_KEY[pane]]: false })}><Minus /></button></span>;
}
export const PaneBar = ({ pane, title }: { pane: Pane; title?: string }) => <div className="bar"><span>{title ?? PANES[pane]}</span><PaneButtons pane={pane} /></div>;
/** What is left of a panel while it is collapsed or in another window. */
export function Rail({ pane, row }: { pane: Pane; row?: boolean }) {
  const out = useStore((s) => !!s.out[pane]);
  return <button className={`rail${row ? " row" : ""}${out ? " away" : ""}`} title={out ? "In its own window. Click to bring it back" : `Show ${PANES[pane]}`} onClick={() => (out ? bringBack(pane) : setLayout({ [PANE_KEY[pane]]: true }))}>{out ? <PictureInPicture2 /> : <ChevronDown />}<span>{PANES[pane]}{out ? ", in its own window" : ""}</span></button>;
}

const PAGES: [Workspace, string][] = [["board", "Board"], ["edit", "Edit"], ["colour", "Colour"], ["audio", "Audio"], ["thumbs", "Thumbnails"], ["deliver", "Deliver"]];
export function Pages() {
  const w = useStore((s) => s.workspace), p = useStore((s) => s.project!), runs = useStore((s) => s.runs.filter((r) => r.status === "running").length);
  return <footer className="pages">
    <span>{p.width}×{p.height}{p.still ? "" : `, ${p.fps} fps`}</span>
    {p.still ? <nav><a className="btn" href={`#${p.still.of ?? ""}`}>Back to the video</a></nav> : <nav role="tablist" aria-label="Pages">{PAGES.map(([id, label]) => <button key={id} role="tab" aria-selected={w === id} onClick={() => run("ws_" + id)}>{label}</button>)}</nav>}
    <span>{runs ? `${runs} agent${runs > 1 ? "s" : ""} working` : p.still ? `${p.clips.length} layers` : `${p.clips.length} clips on ${p.tracks.length} tracks`}</span>
  </footer>;
}

export function ContextMenu() {
  const m = useStore((s) => s.menu), ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!m) return;
    const f = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) set({ menu: null }); };
    addEventListener("pointerdown", f);
    return () => removeEventListener("pointerdown", f);
  }, [m]);
  if (!m) return null;
  const ids = m.track ? ["trackUp", "trackDown", "trackName", "trackDelete", "|", "addV", "addA"] : m.clip ? ["openNest", "cut", "copy", "duplicate", "split", "rippleDelete", "|", "group", "ungroup", "nest", "unnest", "link", "unlink", "resync", "replace", "enable", "behind", "rename", "saveItem", "|", "copyGrade", "pasteGrade", "copyAttr", "pasteAttr", "selectKeys", "copyKeys", "pasteKeys", "|", "freeze", "reverse", "stabilize", "smooth", "scenes", "keepIn", "track", "hide", "autoColour", "|", "detach", "pitch", "duck", "fitMusic", "mute", "snd_voice"]
    : ["paste", "text", "captions", "adjust", "|", "marker", "in", "out", "clearRange", "pointRange", "cutRange", "|", "gaps", "addV", "addA", "fit"];
  const list: Command[] = [];
  let sep = false;
  for (const id of ids) {
    if (id === "|") { sep = list.length > 0; continue; }
    const c = COMMANDS.find((x) => x.id === id)!;
    if (c.when && !c.when()) continue;
    list.push({ ...c, sep });
    sep = false;
  }
  return <div ref={ref} className="menu context" role="menu" style={{ left: Math.min(m.x, innerWidth - 270), top: Math.max(8, Math.min(m.y, innerHeight - list.length * 27 - 60)) }}><Items list={list} onPick={() => set({ menu: null })} />
    {m.clip ? <div className="tags" role="group" aria-label="Clip colour">{["", "#c2473d", "#c98a2b", "#5b8f3a", "#2f8f8a", "#3f6fc4", "#8a55b8"].map((t) => <button key={t} aria-label={t ? "Colour label" : "No colour label"} title={t ? "Colour label" : "Default colour"} style={{ background: t || "var(--raised)" }} onClick={() => { set({ menu: null }); void edit([{ type: "updateMany", ids: get().selection, patch: { tag: t } }], "Colour label"); }} />)}</div> : null}</div>;
}

export function Dialogs() {
  const dialog = useStore((s) => s.dialog), asking = useStore((s) => s.ask);
  const [q, setQ] = useState(""), [at, setAt] = useState(0), [v, setV] = useState("");
  useEffect(() => { setQ(""); setAt(0); }, [dialog]);
  useEffect(() => setV(asking?.value ?? ""), [asking]);
  const found = useMemo(() => { const w = q.toLowerCase().split(/\s+/).filter(Boolean); return COMMANDS.filter((c) => c.id !== "palette" && w.every((x) => `${c.menu} ${c.label}`.toLowerCase().includes(x))); }, [q]);
  if (asking) return <div className="veil" onPointerDown={(e) => { if (e.target === e.currentTarget) asking.done(null); }}><form className="dialog small" role="dialog" aria-label={asking.title} onSubmit={(e) => { e.preventDefault(); asking.done(v); }}>
    <label>{asking.title}<input autoFocus value={v} onFocus={(e) => e.target.select()} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") asking.done(null); }} /></label>
    <div><button type="button" onClick={() => asking.done(null)}>Cancel</button><button className="primary">OK</button></div></form></div>;
  if (!dialog) return null;
  const close = () => set({ dialog: null });
  return <div className="veil" onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
    {dialog === "palette" ? <div className="dialog" role="dialog" aria-label="Search commands">
      <input autoFocus placeholder={`Search ${COMMANDS.length} commands`} value={q} onChange={(e) => { setQ(e.target.value); setAt(0); }} onKeyDown={(e) => {
        if (e.key === "Escape") close();
        if (e.key === "ArrowDown") { e.preventDefault(); setAt(Math.min(found.length - 1, at + 1)); }
        if (e.key === "ArrowUp") { e.preventDefault(); setAt(Math.max(0, at - 1)); }
        if (e.key === "Enter" && found[at]) { close(); run(found[at].id); }
      }} />
      <div className="results">{found.map((c, i) => <button key={c.id} ref={(el) => { if (i === at) el?.scrollIntoView({ block: "nearest" }); }} className={i === at ? "on" : ""} disabled={c.when ? !c.when() : false} onClick={() => { close(); run(c.id); }}><small>{c.menu}</small><span>{c.label}</span>{keyNow(c) ? <kbd>{keyNow(c)}</kbd> : null}</button>)}{found.length ? null : <p className="dim">No command matches.</p>}</div>
    </div> : dialog === "record" ? <Suspense fallback={null}><Record /></Suspense> : dialog in MORE ? <Suspense fallback={null}>{(() => { const D = More[MORE[dialog]]; return <D />; })()}</Suspense> : dialog === "check" ? <Suspense fallback={null}><CheckDialog /></Suspense> : dialog === "shorts" ? <Suspense fallback={null}><ShortsDialog /></Suspense> : dialog === "openings" ? <Suspense fallback={null}><OpeningsDialog /></Suspense> : dialog === "translate" ? <Suspense fallback={null}><TranslateDialog /></Suspense> : dialog === "dub" ? <Suspense fallback={null}><DubDialog /></Suspense> : dialog === "cleanup" ? <Suspense fallback={null}><CleanupDialog /></Suspense> : dialog === "speakers" ? <Suspense fallback={null}><SpeakersDialog /></Suspense> : dialog === "storage" ? <Storage /> : dialog === "templates" ? <Suspense fallback={null}><TemplatesDialog /></Suspense> : dialog === "settings" ? <Suspense fallback={null}><SettingsDialog /></Suspense> : <div className="dialog wide" role="dialog" aria-label="Keyboard shortcuts"><h2>Keyboard shortcuts</h2><div className="keys">
      {[...COMMANDS.filter((c) => keyNow(c)).map((c) => [keyNow(c)!, c.label]), ["← →", "One frame (Shift: ten)"], ["↑ ↓", "Previous or next cut"], ["Alt+← →", "Slip content 1 ms (Shift: 10)"], ["Alt+drag edge", "Move the cut only"], ["Alt+drag clip", "Slip content"], ["Shift+drag edge", "Trim the other ripple way"], ["Drag empty space", "Box select"], ["Ctrl+wheel", "Zoom timeline"]].map(([k, l]) => <div key={k + l}><kbd>{k}</kbd>{l}</div>)}
    </div></div>}
  </div>;
}

type Sizes = { folder: string; originals: number; previews: number; unused: number; smooth: number; exports: number };
const mb = (n: number) => (n > 1e9 ? `${(n / 1e9).toFixed(2)} GB` : `${Math.round(n / 1e6)} MB`);
function Storage() {
  const pid = useStore((s) => s.project!.id), [s, setS] = useState<Sizes | null>(null);
  useEffect(() => { void attempt(api<Sizes>(`/projects/${pid}/storage`)).then((r) => r && setS(r)); }, [pid]);
  const rows: [string, number, string][] = s ? [["Your original files", s.originals, "Linked or copied when you imported them"], ["Light copies", s.previews, "Make editing fast; needed while you work"], ["Smooth preview and pieces of exports", s.smooth, "Makes playing and exporting again fast; made again when needed"], ["Exports", s.exports, "Finished videos"], ["Left over from removed media", s.unused, "Safe to clear"]] : [];
  return <div className="dialog" role="dialog" aria-label="Storage"><h2>Storage</h2>
    {s ? <><dl className="sizes">{rows.map(([l, n, note]) => <div key={l}><dt>{l}<small>{note}</small></dt><dd>{mb(n)}</dd></div>)}</dl><p className="dim path">{s.folder}</p></> : <p className="dim">Measuring…</p>}
    <div className="row2"><button onClick={() => run("folder")}>Open project folder</button><button disabled={!s || s.smooth + s.unused < 1e6} title="Cannot undo past this point for media you removed" onClick={async () => { const r = await attempt(api<Sizes>(`/projects/${pid}/clean`, {})); if (r) setS(r); }}>Free up {s ? mb(s.smooth + s.unused) : ""}</button></div></div>;
}

export function Split({ of, dir }: { of: keyof Pick<Layout, "agent" | "bin" | "side" | "time">; dir: 1 | -1 }) {
  const row = of === "time";
  return <div className={row ? "split row" : "split"} role="separator" aria-label="Resize" onDoubleClick={() => setLayout({ [of]: { agent: 300, bin: 290, side: 290, time: 330 }[of] })} onPointerDown={(e) => {
    e.preventDefault();
    const x0 = row ? e.clientY : e.clientX, v0 = get().layout[of];
    const mv = (ev: PointerEvent) => setLayout({ [of]: Math.round(Math.max(row ? 150 : 200, Math.min(row ? innerHeight * 0.7 : 560, v0 + dir * ((row ? ev.clientY : ev.clientX) - x0)))) });
    const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); };
    addEventListener("pointermove", mv); addEventListener("pointerup", up);
  }} />;
}
