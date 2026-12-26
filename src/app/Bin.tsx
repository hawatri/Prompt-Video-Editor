/** @jsxImportSource #ui */
import { Comments } from "./Marks.tsx";
import { FindFootage, Plan } from "./Plan.tsx";
import { Clapperboard, MessageSquare, AudioLines, Blocks, Captions, Flag, Film, History, Library, MonitorPlay, Pause, Play, Plus, Search, Sparkles, Trash2, WandSparkles } from "lucide-react";
import { type FC, type ReactNode, Suspense, lazy, useEffect, useRef, useState } from "react";
import type { Sound } from "../../server/sfx.ts";
import type { Saved } from "../../server/library.ts";
import { ANIMATIONS, LAYOUTS } from "../../shared/auto.ts";
import { LOOKS, lookFilter } from "../../shared/looks.ts";
import { TRANSITIONS } from "../../shared/model.ts";
import { LookFilter } from "../remotion/Look.tsx";
import { addElement } from "./actions.ts";
import { animate, process, run, transition } from "./commands.ts";
import { AgentPanel } from "./AgentPanel.tsx";
import { MediaPanel } from "./MediaPanel.tsx";
import { api, attempt, edit, get, getFrame, loadElements, notify, seek, set, timecode, useStore, working } from "./store.ts";
const TranscriptPanel = lazy(() => import("./TranscriptPanel.tsx").then((m) => ({ default: m.TranscriptPanel })));

const TABS: [string, string, FC][] = [["media", "Media", Film], ["broll", "B-roll", MonitorPlay], ["elements", "Titles", Blocks], ["effects", "Effects", WandSparkles], ["sounds", "Sounds", AudioLines], ["saved", "Saved", Library], ["words", "Transcript", Captions], ["markers", "Markers", Flag], ["plan", "Plan", Clapperboard], ["comments", "Comments", MessageSquare], ["history", "History", History]];

/** In a narrow window the agent shares this column instead of having its own. */
export function Bin({ agent }: { agent?: boolean }) {
  const chosen = useStore((s) => s.bin), still = useStore((s) => !!s.project!.still), hasMedia = useStore((s) => s.project!.assets.length > 0), mine = still ? TABS.filter(([id]) => ["media", "elements", "effects", "saved", "history"].includes(id)) : TABS, tabs = agent ? [["agent", "Agent", Sparkles] as (typeof TABS)[number], ...mine] : mine;
  const tab = tabs.some(([id]) => id === chosen) ? chosen : "media";
  const body: Record<string, ReactNode> = { media: <>{still || !hasMedia ? null : <FindFootage />}<MediaPanel /></>, broll: <Suspense fallback={null}><Broll /></Suspense>, elements: <Elements />, effects: <Effects />, sounds: <Sounds />, saved: <SavedItems />, words: <Suspense fallback={null}><TranscriptPanel /></Suspense>, markers: <Markers />, plan: <Plan />, comments: <Comments />, history: <HistoryList /> };
  return <><nav className={agent ? "tabs three" : "tabs"} role="tablist">{tabs.map(([id, label, Icon]) => <button key={id} role="tab" aria-selected={tab === id} title={label} onClick={() => set({ bin: id })}><Icon />{label}</button>)}</nav>{agent ? <div className="agentbox" hidden={tab !== "agent"}><AgentPanel /></div> : null}{tab === "agent" ? null : <div className="panel" key={tab}>{body[tab]}</div>}</>;
}

const Broll = lazy(() => import("./Broll.tsx"));
const Tile = lazy(() => import("./Tile.tsx"));
function Elements() {
  const [q, setQ] = useState("");
  const all = useStore((s) => s.elements);
  useEffect(() => { if (!all) void loadElements(); }, [all]);
  const list = (all ?? []).filter((e) => `${e.name} ${e.group}`.toLowerCase().includes(q.toLowerCase()));
  return <><Find value={q} onChange={setQ} label="Search titles and shapes" /><div className="row2 pad-x"><button onClick={() => run("text")}><Plus />Text</button><button onClick={() => run("captions")}><Plus />Captions</button><button onClick={() => run("adjust")}><Plus />Adjustment</button></div>
    {all ? null : <p className="dim pad-x">Loading…</p>}{[...new Set(["My graphics", "Titles", "3D", "Lower thirds", "Data", "Lists", "Screens", "Callouts", "Endings", "Overlays", "Shapes", "Backgrounds", ...list.map((e) => e.group)])].map((g) => { const es = list.filter((e) => e.group === g); return es.length ? <section key={g} className="group"><h3>{g}</h3><div className="tiles">{es.map((e) => <Suspense key={e.name} fallback={<button className="tile" onClick={() => addElement(e)}><div />{e.name}</button>}><Tile e={e} /></Suspense>)}</div></section> : null; })}<p className="dim pad-x small">Every graphic is a file. Put your own or somebody else's into <button className="link" onClick={() => void attempt(api("/elements/folder", {}))}>this folder</button>, then <button className="link" onClick={() => void loadElements()}>look again</button>.</p></>;
}
const Find = ({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) => <label className="search"><Search /><input aria-label={label} placeholder={label} value={value} onChange={(e) => onChange(e.target.value)} /></label>;

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const SOUND_FX = [["voice", "Enhance voice"], ["denoise", "Reduce noise"], ["normalize", "Normalise loudness"], ["compress", "Compress"], ["deess", "De-ess"], ["declick", "Remove clicks"], ["bass", "Bass boost"], ["treble", "Brighten"], ["radio", "Telephone"], ["muffled", "Muffled"], ["echo", "Echo"], ["room", "Room reverb"], ["deep", "Deeper voice"], ["high", "Higher voice"]];
function Effects() {
  const [q, setQ] = useState(""), n = useStore((s) => s.selection.length);
  const m = (s: string) => s.toLowerCase().includes(q.toLowerCase());
  const grid = (title: string, items: [string, string, () => unknown][], note: string, drag?: string) => { const f = items.filter(([, l]) => m(l) || m(title)); return f.length ? <section className="group"><h3>{title}</h3><div className="chips">{f.map(([k, l, go]) => drag // Firefox does not drag real buttons
    ? <span key={k} role="button" tabIndex={0} title={note} onClick={go} onKeyDown={(e) => { if (e.key === "Enter") void go(); }} draggable onDragStart={(e) => { e.dataTransfer.setData(drag, k); e.dataTransfer.effectAllowed = "copy"; }}>{l}</span>
    : <button key={k} title={note} onClick={go}>{l}</button>)}</div></section> : null; };
  const look = (name: string) => { const p = get().project!, ids = p.clips.filter((c) => get().selection.includes(c.id) && c.kind !== "audio").map((c) => c.id); return ids.length ? edit([{ type: "updateMany", ids, patch: { look: name, lookStrength: 1 } }], `Look: ${LOOKS[name].label}`) : notify("Select a clip first"); };
  return <><Find value={q} onChange={setQ} label="Search effects" /><p className="dim pad-x">{n ? `Applies to ${n} selected clip${n > 1 ? "s" : ""}` : "Select a clip, then click an effect"}</p>
    {grid("Transitions", TRANSITIONS.filter((t) => t !== "none").map((t) => [t, cap(t), () => transition(t)]), "Drag it onto a cut, or click to add it to the selected clip", "text/transition")}
    {grid("Movement", ANIMATIONS.map((a) => [a, cap(a), () => animate(a)]), "Adds keyframes you can adjust")}
    {Object.entries(LOOKS).some(([, l]) => m(l.label) || m("looks")) ? <section className="group"><h3>Looks</h3><div className="looks">{Object.entries(LOOKS).filter(([, l]) => m(l.label) || m("looks")).map(([k, l]) => <button key={k} onClick={() => look(k)}><i style={{ backgroundImage: "linear-gradient(120deg, #23415f, #c98f6b 45%, #e9d3b4 70%, #3f6b4a)", filter: lookFilter(k) ? `url(#bin-${k})` : undefined }} />{l.label}<LookFilter id={`bin-${k}`} look={k} /></button>)}</div></section> : null}
    {grid("Video", [["stabilize", "Stabilise", () => run("stabilize")], ["reverse", "Reverse", () => run("reverse")], ["smooth", "Smooth slow motion", () => run("smooth")], ["freeze", "Freeze frame", () => run("freeze")], ["scenes", "Cut at shot changes", () => run("scenes")]], "Makes a processed copy; the original stays")}
    {grid("Sound", SOUND_FX.map(([k, l]) => [k, l, () => process(k, l)]), "Makes a processed copy; the original stays")}
    {grid("Split screen", Object.keys(LAYOUTS).map((k, i) => [k, k, () => run("layout" + i)]), "Positions the selected clip")}</>;
}

const IDEAS = ["whoosh", "pop", "click", "riser", "impact", "camera shutter", "notification", "applause", "cash register", "typing", "glitch", "rain"];
function Sounds() {
  const [q, setQ] = useState(""), [list, setList] = useState<Sound[] | null>(null), [page, setPage] = useState(1), [busy, setBusy] = useState(false), [on, setOn] = useState<string | null>(null), [short, setShort] = useState(true);
  const audio = useRef<HTMLAudioElement | null>(null), latest = useRef(0);
  useEffect(() => () => audio.current?.pause(), []);
  const find = async (query: string, p = 1) => {
    if (!query.trim()) return;
    const me = ++latest.current;
    setBusy(true);
    const r = await attempt(api<Sound[]>(`/sounds?q=${encodeURIComponent(query)}&page=${p}&longest=${short ? 10 : 600}`));
    if (me !== latest.current) return;
    setBusy(false);
    if (r) { setList(p > 1 && list ? [...list, ...r] : r); setPage(p); }
  };
  const listen = (s: Sound) => {
    audio.current?.pause();
    if (on === s.id) return setOn(null);
    const a = (audio.current = new Audio(s.url || `/api/sounds/${s.id}/listen`));
    a.onended = () => setOn(null);
    a.play().then(() => setOn(s.id), () => notify("That sound could not be played", true));
  };
  const add = (s: Sound) => working("Adding the sound…", api<{ id: string }>(`/projects/${get().project!.id}/sounds`, { sound: s.id, at: getFrame() / get().project!.fps })).then((r) => { if (r) set({ selection: [r.id] }); });
  return <><form onSubmit={(e) => { e.preventDefault(); void find(q); }}><Find value={q} onChange={setQ} label="Search real sound effects" /></form>
    <div className="chips pad-x">{IDEAS.map((i) => <button key={i} onClick={() => { setQ(i); void find(i); }}>{i}</button>)}</div>
    <label className="check pad-x"><input type="checkbox" checked={short} onChange={(e) => setShort(e.target.checked)} />Under 10 seconds only</label>
    {busy && !list ? <p className="dim pad-x">Searching…</p> : null}
    {list?.map((s) => <div key={s.id} className="sound"><button className="icon" aria-label={on === s.id ? "Stop" : `Listen to ${s.title}`} onClick={() => listen(s)}>{on === s.id ? <Pause /> : <Play />}</button>
      <div><b title={s.title}>{s.title}</b><small>{s.seconds.toFixed(1)}s, {s.creator}. {s.license}</small></div><button className="icon" title="Add at the playhead" aria-label={`Add ${s.title}`} onClick={() => add(s)}><Plus /></button></div>)}
    {list ? list.length ? <button className="more" disabled={busy} onClick={() => find(q, page + 1)}>More</button> : <p className="dim pad-x">Nothing found. Try a simpler word.</p> : null}
    <p className="dim pad-x small">Real recordings from Freesound and Wikimedia Commons, cleared for commercial use, plus built-in basics. Found sounds are kept on this computer. Search words go to openverse.org and wikimedia.org.</p></>;
}

function SavedItems() {
  const v = useStore((s) => s.library), [list, setList] = useState<Saved[] | null>(null);
  useEffect(() => { void attempt(api<Saved[]>("/library")).then((r) => setList(r ?? [])); }, [v]);
  const add = async (s: Saved) => { const r = await working("Adding…", api<{ ids: string[] }>(`/projects/${get().project!.id}/library/${s.id}`, { frame: getFrame(), insert: get().insert })); if (r) set({ selection: r.ids }); };
  return <div className="media"><button onClick={() => run("saveItem")}><Plus />Save selection</button>
    {list?.map((s) => <div key={s.id} className="asset" draggable onDragStart={(e) => e.dataTransfer.setData("text/saved", s.id)} onDoubleClick={() => add(s)}><div className="thumb" style={{ backgroundImage: `url(/library/${s.id}/thumb.jpg)` }} /><div><b title={s.name}>{s.name}</b><small>{cap(s.kind)}, {s.seconds.toFixed(1)}s{s.clips.length > 1 ? `, ${s.clips.length} clips` : ""}</small></div>
      <span className="pair"><button className="icon" title="Add at the playhead" aria-label={`Add ${s.name}`} onClick={() => add(s)}><Plus /></button><button className="icon" title="Remove from library" aria-label={`Remove ${s.name}`} onClick={async () => { if (await attempt(api(`/library/${s.id}/delete`, {}))) set({ library: v + 1 }); }}><Trash2 /></button></span></div>)}
    {list?.length ? null : <p className="dim">Select clips, a group or a graphic on the timeline and save it here. Saved items work in every project, and agents can use them too.</p>}</div>;
}

function Markers() {
  const p = useStore((s) => s.project!);
  return <div className="media"><button onClick={() => run("marker")}><Plus />Add at playhead</button>{(p.markers ?? []).map((m) => <div key={m.id} className="mark"><input type="color" aria-label="Marker colour" defaultValue={m.color} onBlur={(e) => e.target.value !== m.color && edit([{ type: "editMarker", id: m.id, patch: { color: e.target.value } }], "Marker colour")} /><button className="link" onClick={() => seek(m.frame)}>{timecode(m.frame, p.fps, true)}</button>
    <input aria-label="Marker name" key={m.name} defaultValue={m.name} placeholder="Name" onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} onBlur={(e) => e.target.value !== m.name && edit([{ type: "editMarker", id: m.id, patch: { name: e.target.value } }], "Rename marker")} /><button className="icon" aria-label="Remove marker" onClick={() => edit([{ type: "editMarker", id: m.id, patch: null }], "Remove marker")}><Trash2 /></button></div>)}
    {p.markers?.length ? null : <p className="dim">Press M while playing to mark a moment. Clips snap to markers, and beats of a song can be marked from the Timeline menu.</p>}</div>;
}

function HistoryList() {
  const p = useStore((s) => s.project), redo = useStore((s) => s.redo);
  const [h, setH] = useState<{ done: { label: string; author: string }[]; undone: { label: string; author: string }[] } | null>(null);
  useEffect(() => { if (p) void attempt(api<NonNullable<typeof h>>(`/projects/${p.id}/history`)).then((r) => r && setH(r)); }, [p, redo]);
  const go = (to: number) => attempt(api(`/projects/${p!.id}/history`, { to }));
  if (!h) return null;
  return <div className="history"><button className="allversions" onClick={() => set({ dialog: "versions" })}>Versions…</button><button aria-current={!h.done.length} onClick={() => go(0)}>Opened project</button>{h.done.map((e, i) => <button key={i} aria-current={i === h.done.length - 1} onClick={() => go(i + 1)}>{e.label}<small>{e.author === "agent" ? "agent" : ""}</small></button>)}{h.undone.map((e, i) => <button key={"u" + i} className="undone" onClick={() => go(h.done.length + i + 1)}>{e.label}</button>)}</div>;
}
