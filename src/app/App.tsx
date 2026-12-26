/** @jsxImportSource #ui */
import { ChevronRight, Copy, Film, Image, LoaderCircle, Rows3, Settings as Gear, Share, SlidersHorizontal, Sparkles, Trash2, X } from "lucide-react";
import { type DragEvent, type ReactNode, Suspense, lazy, useEffect, useRef, useState } from "react";
import type { Project } from "../../shared/model.ts";
import { AgentCursors } from "./AgentCursors.tsx";
import { AgentPanel } from "./AgentPanel.tsx";
import { Bin } from "./Bin.tsx";
import { ContextMenu, Dialogs, Pages, PaneBar, Rail, Split, TopBar } from "./Chrome.tsx";
import { onKey, run } from "./commands.ts";
import { PANES, type Pane, solo } from "./link.ts";
import { Welcome } from "./Settings.tsx";
import { Inspector } from "./Inspector.tsx";
import { Preview } from "./Preview.tsx";
import { Troubles } from "./Trouble.tsx";
import { TimelinePanel } from "./TimelinePanel.tsx";
import { api, ask, attempt, connect, disconnect, get, importFiles, loadConfig, set, timecode, useStore } from "./store.ts";

const FORMATS = [["9:16", 1080, 1920, "Reels, Shorts"], ["16:9", 1920, 1080, "YouTube"], ["1:1", 1080, 1080, "Square"], ["4:5", 1080, 1350, "Feed"]] as const;

type Recent = { id: string; name: string; updatedAt: number; width: number; height: number; seconds: number; cover: string | null; from?: Project["from"]; damaged?: boolean };
const ago = (t: number) => { const d = new Date(t), days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 864e5); return days < 1 ? d.toLocaleTimeString(undefined, { timeStyle: "short" }) : days === 1 ? "Yesterday" : d.toLocaleDateString(undefined, { day: "numeric", month: "short", ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) }); };

function Start() {
  const [list, setList] = useState<Recent[] | null>(null), [q, setQ] = useState(""), [copying, setCopying] = useState<string | null>(null);
  const [name, setName] = useState(""), [format, setFormat] = useState(0), [fps, setFps] = useState(30), [opening, setOpening] = useState(false);
  const load = () => attempt(api<Recent[]>("/projects")).then((l) => setList((old) => l ?? old ?? []));
  useEffect(() => { void load(); }, []);
  // Shorts and openings stay with the video they came from, unless it is gone or somebody is searching.
  const word = q.trim().toLowerCase(), [unfolded, setUnfolded] = useState<string[]>([]), ids = new Set(list?.map((p) => p.id)), kidsOf = (id: string) => list!.filter((x) => x.from?.id === id).sort((a, b) => a.from!.at - b.from!.at);
  const found = word ? list?.filter((p) => p.name.toLowerCase().includes(word) || p.from?.name.toLowerCase().includes(word)) ?? [] : list?.filter((p) => !p.from || !ids.has(p.from.id)).flatMap((p) => [p, ...(unfolded.includes(p.id) ? kidsOf(p.id) : [])]) ?? [];
  const many = (p: Recent) => { const k = kidsOf(p.id), s = k.filter((x) => x.from!.kind === "short").length, o = k.length - s; return [s && `${s} short${s > 1 ? "s" : ""}`, o && `${o} opening${o > 1 ? "s" : ""}`].filter(Boolean).join(", "); };
  const copy = async (p: Recent) => { setCopying(p.id); if (await attempt(api(`/projects/${p.id}/duplicate`, {}))) await load(); setCopying(null); };
  const remove = async (p: Recent) => { const v = await ask(`Type DELETE to permanently delete “${p.name}” and its files`); if (v?.trim().toUpperCase() === "DELETE" && (await attempt(api(`/projects/${p.id}/delete`, {})))) setList((l) => l!.filter((x) => x.id !== p.id)); };
  return (
    <main className="start">
      <form onSubmit={async (e) => {
        e.preventDefault();
        const p = await attempt(api<Project>("/projects", { name: name.trim() || "Untitled", width: FORMATS[format][1], height: FORMATS[format][2], fps }));
        if (p) location.hash = p.id;
      }}>
        <h1>New video</h1>
        <label>Name<input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Untitled" /></label>
        <fieldset><legend>Format</legend>
          {FORMATS.map(([r, w, h, use], i) => (
            <label key={r} className={i === format ? "format on" : "format"}>
              <input type="radio" name="format" checked={i === format} onChange={() => setFormat(i)} />
              <i style={{ aspectRatio: `${w}/${h}`, [w >= h ? "width" : "height"]: 44 }} /><b>{r}</b><small>{use}</small>
            </label>
          ))}
        </fieldset>
        <label>Frame rate<select value={fps} onChange={(e) => setFps(+e.target.value)}>{[24, 25, 30, 50, 60].map((f) => <option key={f} value={f}>{f} fps ({(1000 / f).toFixed(1)} ms per frame)</option>)}</select></label>
        <button className="primary">Create</button>
        <label className="btn">{opening ? "Opening…" : "Open a project file"}<input type="file" accept=".pvproject" hidden disabled={opening} onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; setOpening(true); const r = await attempt(fetch("/api/open", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: f }).then(async (x) => { const j = await x.json(); if (!x.ok) throw new Error(j.error); return j as { id: string }; })); setOpening(false); if (r) location.hash = r.id; }} /></label>
      </form>
      <section>
        <header><h2>Recent</h2>{list && list.length > 6 ? <input type="search" aria-label="Search projects" placeholder="Search projects" value={q} onChange={(e) => setQ(e.target.value)} /> : null}<button className="icon" onClick={() => { void loadConfig(); set({ dialog: "settings" }); }}><Gear />Settings</button></header>
        {list === null ? <p className="dim">Loading…</p> : found.length ? <ul className="projects">{found.map((p) => (
          <li key={p.id} className={p.from ? "kid" : undefined}><a href={"#" + p.id}>
            <span className="cover" style={p.cover ? { background: `var(--panel) url("${encodeURI(p.cover)}") ${p.cover.endsWith(".strip.jpg") ? "left center / auto 100%" : "center / cover"} no-repeat` } : undefined}>{p.cover ? null : <Film />}{p.seconds ? <small>{timecode(p.seconds, 1).slice(0, -3)}</small> : null}</span>
            <b title={p.name}>{p.name}</b><time dateTime={new Date(p.updatedAt).toISOString()} title={new Date(p.updatedAt).toLocaleString()}>{ago(p.updatedAt)}{p.damaged ? <em className="bad">, file damaged</em> : p.seconds ? "" : ", empty"}</time>{p.from ? <small className="origin" title={p.from.name}>{p.from.kind === "short" ? "Short from" : "Opening for"} {p.from.name}</small> : null}</a>
            {!word && many(p) ? <button className="kids" aria-expanded={unfolded.includes(p.id)} onClick={() => setUnfolded((u) => (u.includes(p.id) ? u.filter((x) => x !== p.id) : [...u, p.id]))}><ChevronRight />{many(p)}</button> : null}
            <div><button className="icon" aria-label={`Duplicate ${p.name}`} title="Duplicate project" disabled={!!copying || p.damaged} onClick={() => void copy(p)}>{copying === p.id ? <LoaderCircle className="spin" /> : <Copy />}</button><button className="icon" aria-label={`Delete ${p.name}`} title="Delete project" onClick={() => void remove(p)}><Trash2 /></button></div></li>
        ))}</ul> : <p className="dim">{list.length ? "No project has that name." : "Projects you create will show up here."}</p>}
      </section>
    </main>
  );
}

const ColourDock = lazy(() => import("./Docks.tsx").then((m) => ({ default: m.ColourDock }))), MixerDock = lazy(() => import("./Docks.tsx").then((m) => ({ default: m.MixerDock })));
const DeliverPanel = lazy(() => import("./Docks.tsx").then((m) => ({ default: m.DeliverPanel }))), MasterMeter = lazy(() => import("./Docks.tsx").then((m) => ({ default: m.MasterMeter })));
const Thumbs = lazy(() => import("./Thumbs.tsx"));
const width = () => document.documentElement.clientWidth;

const RecordBar = lazy(() => import("./Record.tsx").then((m) => ({ default: m.RecordBar })));
const Board = lazy(() => import("./Board.tsx").then((m) => ({ default: m.Board })));
/** The right-hand column: what it shows depends on the page. */
function Side() {
  const w = useStore((s) => (s.project!.still ? "edit" : s.workspace));
  return <Suspense fallback={null}>{w === "deliver" ? <DeliverPanel /> : w === "thumbs" ? <Thumbs /> : <Inspector />}</Suspense>;
}

/** Dropping files anywhere, cursors, menus: the same around every layout. */
function Shell({ className, children }: { className: string; children: ReactNode }) {
  const recording = useStore((s) => s.recording), [over, setOver] = useState(false), ask = useStore((s) => !solo && s.welcome && !!s.config && !s.config.settings.asked), asked = useRef(false);
  if (ask) asked.current = true;
  useEffect(() => { if (!get().config) void loadConfig(); }, []);
  useEffect(() => { const f = () => setOver(false); addEventListener("dropped", f); return () => removeEventListener("dropped", f); }, []);
  const files = (e: DragEvent) => e.dataTransfer.types.includes("Files");
  return (
    <div className={className} onDragOver={(e) => { if (files(e)) { e.preventDefault(); setOver(true); } }}
      onDragLeave={(e) => { if (!e.relatedTarget) setOver(false); }}
      onDrop={(e) => { if (files(e)) { e.preventDefault(); setOver(false); set({ bin: "media" }); void importFiles([...e.dataTransfer.files]); } }}>
      {children}
      <AgentCursors />
      {recording ? <Suspense fallback={null}><RecordBar /></Suspense> : null}
      <ContextMenu />
      {asked.current ? <Welcome /> : null}
      {over ? <div className="drop">Drop to import</div> : null}
    </div>
  );
}

function Editor() {
  const [wide, setWide] = useState(width), [high, setHigh] = useState(innerHeight);
  useEffect(() => { const o = new ResizeObserver(() => { setWide(width()); if (!document.activeElement?.matches("input, textarea")) setHigh(innerHeight); }); o.observe(document.documentElement); return () => o.disconnect(); }, []);
  return wide < 700 || (high < 480 && wide < 1000) ? <Phone /> : <Desk wide={wide} />;
}

function Desk({ wide }: { wide: number }) {
  const l = useStore((s) => s.layout), still = useStore((s) => !!s.project!.still), w = useStore((s) => (s.project!.still ? "edit" : s.workspace)), out = useStore((s) => s.out);
  // Smaller windows share columns: first agent + media, then the inspector takes turns with them.
  const narrow = wide < 1320, tiny = wide < 860, selected = useStore((s) => s.selection.length > 0), page = w === "deliver" || w === "thumbs", board = w === "board";
  const side = !board && !out.side && (page || (l.showSide && (!tiny || selected))), agent = l.showAgent && !out.agent, bin = !out.bin && l.showBin && !(tiny && side);
  const shot = l.showPreview && !out.preview, time = !still && l.showTime && !out.time;
  useEffect(() => { if (narrow && !get().out.agent) set({ bin: "agent" }); }, [narrow]);
  const dock = w === "colour" ? 290 : w === "audio" ? 270 : 0, sideW = narrow ? Math.min(l.side, tiny ? 230 : 250) : l.side;
  return <Shell className={`editor ws-${w}${shot ? "" : " noshot"}`}>
    <TopBar />
    <div className="body">
      {narrow ? null : agent ? <><aside className="left" style={{ width: l.agent }}><PaneBar pane="agent" /><AgentPanel /></aside><Split of="agent" dir={1} /></> : <Rail pane="agent" />}
      <div className="work">
        <div className="upper">
          {bin ? <><aside className="bin" style={{ width: narrow ? Math.min(l.bin, tiny ? 230 : 270) : l.bin }}><PaneBar pane="bin" title={narrow && !out.agent ? "Agent and media" : undefined} /><Bin agent={narrow && !out.agent} /></aside><Split of="bin" dir={1} /></> : tiny && side && !out.bin ? null : <Rail pane="bin" />}
          {board ? <Suspense fallback={null}><Board /></Suspense> : shot ? <Preview onImport={() => run("import")} /> : <Rail pane="preview" />}
          {side ? <>{shot ? <Split of="side" dir={-1} /> : null}<aside className="right" style={{ width: page && w === "thumbs" ? Math.max(sideW, tiny ? 260 : 320) : sideW }}><PaneBar pane="side" title={w === "deliver" ? "Export" : w === "thumbs" ? "Thumbnails" : undefined} /><Side /></aside></> : board || (tiny && !out.side && l.showSide) ? null : <Rail pane="side" />}
        </div>
        {still || board ? null : time ? <><Split of="time" dir={-1} /><div className="lower" style={shot ? { height: dock || w === "deliver" ? Math.min(l.time, 210) : l.time } : undefined}><TimelinePanel />{out.preview ? null : <Suspense fallback={null}><MasterMeter /></Suspense>}</div></> : <Rail pane="time" row />}
        {dock ? <div style={{ height: dock }} className="dockbox"><Suspense fallback={null}>{w === "colour" ? <ColourDock /> : <MixerDock />}</Suspense></div> : null}
      </div>
    </div>
    <Pages />
  </Shell>;
}

/** Phones: the picture stays on top, one tool at a time below it, thumb-reach tabs at the bottom. */
function Phone() {
  const w = useStore((s) => s.workspace), bin = useStore((s) => s.bin), still = useStore((s) => !!s.project!.still), working = useStore((s) => s.runs.some((r) => r.status === "running"));
  const [tab, setTab] = useState("agent"), first = useRef(true);
  const tabs = ([["agent", "Agent", Sparkles], ["bin", "Media", Film], ["time", "Timeline", Rows3], ["side", still ? "Layers" : "Adjust", SlidersHorizontal], ["thumbs", "Thumbs", Image], ["deliver", "Export", Share]] as const).filter(([id]) => !still || !["time", "thumbs", "deliver"].includes(id));
  // commands that open a page or a list bring its tab forward
  useEffect(() => { if (w === "thumbs" || w === "deliver" || w === "board") setTab(w); else setTab((t) => (t === "thumbs" || t === "deliver" || t === "board" ? "time" : t)); }, [w]);
  useEffect(() => { if (first.current) { first.current = false; if (bin === "agent") set({ bin: "media" }); } else setTab("bin"); }, [bin]);
  const go = (id: string) => { setTab(id); if (!still) set({ workspace: id === "thumbs" || id === "deliver" ? id : "edit" }); };
  return <Shell className="editor phone">
    <TopBar />
    {tab === "board" ? null : <Preview phone onImport={() => run("import")} />}
    <div className="sheet">{tab === "board" ? <Suspense fallback={null}><Board /></Suspense> : tab === "agent" ? <AgentPanel /> : tab === "bin" ? <aside className="bin"><Bin /></aside> : tab === "time" ? <TimelinePanel /> : <aside className="right"><Side /></aside>}</div>
    <nav className="tabbar" role="tablist" aria-label="Tools">{tabs.map(([id, label, Icon]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => go(id)}><Icon />{label}{id === "agent" && working ? <i className="dot live" /> : null}</button>)}</nav>
  </Shell>;
}

/** A window that holds just one panel. */
function Solo({ pane }: { pane: Pane }) {
  const name = useStore((s) => s.project!.name), [quiet, setQuiet] = useState(() => pane === "preview" && navigator.userActivation?.hasBeenActive === false);
  useEffect(() => { document.title = `${PANES[pane]}: ${name}`; }, [name, pane]);
  useEffect(() => { if (!quiet) return; const f = () => setQuiet(false); addEventListener("pointerdown", f); addEventListener("keydown", f); return () => { removeEventListener("pointerdown", f); removeEventListener("keydown", f); }; }, [quiet]);
  return <Shell className={`editor solo solo-${pane}`}>
    {pane === "preview" ? <Preview onImport={() => run("import")} /> : pane === "time" ? <TimelinePanel /> : <aside className={pane === "side" ? "right" : pane === "bin" ? "bin" : "left"}><PaneBar pane={pane} title={`${PANES[pane]}, ${name}`} />{pane === "agent" ? <AgentPanel /> : pane === "bin" ? <Bin /> : <Side />}</aside>}
    {quiet ? <button className="wake">Click once to allow sound in this window</button> : null}
  </Shell>;
}

export function App() {
  const [id, setId] = useState(location.hash.slice(1));
  const ready = useStore((s) => s.project?.id === id && !!id), notice = useStore((s) => s.notice);
  useEffect(() => {
    const f = () => setId(location.hash.slice(1));
    addEventListener("hashchange", f);
    addEventListener("keydown", onKey);
    return () => { removeEventListener("hashchange", f); removeEventListener("keydown", onKey); };
  }, []);
  useEffect(() => { if (!id) return; connect(id); return disconnect; }, [id]);
  return <>
    <Dialogs />
    <Troubles />
    {!id ? <Start /> : ready ? (solo ? <Solo pane={solo} /> : <Editor key={id} />) : <main className="start"><p className="dim">Opening…</p></main>}
    {notice ? <div role="status" className={notice.bad ? "notice bad" : "notice"}>{notice.text}<button className="icon" aria-label="Dismiss" onClick={() => set({ notice: null })}><X /></button></div> : null}
  </>;
}
