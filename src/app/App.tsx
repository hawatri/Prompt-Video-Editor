import { FolderOpen, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { Project } from "../../shared/model.ts";
import { AgentCursors } from "./AgentCursors.tsx";
import { AgentPanel } from "./AgentPanel.tsx";
import { Bin } from "./Bin.tsx";
import { ContextMenu, Dialogs, Pages, Split, TopBar } from "./Chrome.tsx";
import { onKey, run } from "./commands.ts";
import { ColourDock, DeliverPanel, MasterMeter, MixerDock } from "./Docks.tsx";
import { Inspector } from "./Inspector.tsx";
import { Preview } from "./Preview.tsx";
import { TimelinePanel } from "./TimelinePanel.tsx";
import { api, ask, attempt, connect, disconnect, importFiles, set, useStore } from "./store.ts";

const FORMATS = [["9:16", 1080, 1920, "Reels, Shorts"], ["16:9", 1920, 1080, "YouTube"], ["1:1", 1080, 1080, "Square"], ["4:5", 1080, 1350, "Feed"]] as const;

function Start() {
  const [list, setList] = useState<{ id: string; name: string; updatedAt: number }[] | null>(null);
  const [name, setName] = useState(""), [format, setFormat] = useState(0), [fps, setFps] = useState(30);
  useEffect(() => { void attempt(api<NonNullable<typeof list>>("/projects")).then((l) => setList(l ?? [])); }, []);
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
      </form>
      <section>
        <h2>Recent</h2>
        {list === null ? <p className="dim">Loading…</p> : list.length ? <ul>{list.map((p) => (
          <li key={p.id}><a href={"#" + p.id}><FolderOpen /><span>{p.name}</span><time>{new Date(p.updatedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</time></a><button className="icon" aria-label={`Delete ${p.name}`} title="Delete project" onClick={async () => { const v = await ask(`Type DELETE to permanently delete “${p.name}” and its files`); if (v?.trim().toUpperCase() === "DELETE" && (await attempt(api(`/projects/${p.id}/delete`, {})))) setList((l) => l!.filter((x) => x.id !== p.id)); }}><Trash2 /></button></li>
        ))}</ul> : <p className="dim">Projects you create will show up here.</p>}
      </section>
    </main>
  );
}

function Editor() {
  const l = useStore((s) => s.layout), w = useStore((s) => s.workspace);
  const [over, setOver] = useState(false), [wide, setWide] = useState(innerWidth);
  // Smaller windows share columns: first agent + media, then the inspector takes turns with them.
  const narrow = wide < 1320, tiny = wide < 860, selected = useStore((s) => s.selection.length > 0);
  const side = w === "deliver" || (l.showSide && (!tiny || selected)), bin = (l.showBin || narrow) && !(tiny && side);
  useEffect(() => { const o = new ResizeObserver(() => setWide(document.documentElement.clientWidth)); o.observe(document.documentElement); return () => o.disconnect(); }, []);
  useEffect(() => { if (narrow) set({ bin: "agent" }); }, [narrow]);
  useEffect(() => { const f = () => setOver(false); addEventListener("dropped", f); return () => removeEventListener("dropped", f); }, []);
  const files = (e: React.DragEvent) => e.dataTransfer.types.includes("Files");
  const dock = w === "colour" ? 290 : w === "audio" ? 270 : 0;
  return (
    <div className={`editor ws-${w}`} onDragOver={(e) => { if (files(e)) { e.preventDefault(); setOver(true); } }}
      onDragLeave={(e) => { if (!e.relatedTarget) setOver(false); }}
      onDrop={(e) => { if (files(e)) { e.preventDefault(); setOver(false); set({ bin: "media" }); void importFiles([...e.dataTransfer.files]); } }}>
      <TopBar />
      <div className="body">
        {l.showAgent && !narrow ? <><aside className="left" style={{ width: l.agent }}><div className="bar">Agent</div><AgentPanel /></aside><Split of="agent" dir={1} /></> : null}
        <div className="work">
          <div className="upper">
            {bin ? <><aside className="bin" style={{ width: narrow ? Math.min(l.bin, tiny ? 230 : 270) : l.bin }}><Bin agent={narrow} /></aside><Split of="bin" dir={1} /></> : null}
            <Preview onImport={() => run("import")} />
            {side ? <><Split of="side" dir={-1} /><aside className="right" style={{ width: narrow ? Math.min(l.side, tiny ? 230 : 250) : l.side }}>{w === "deliver" ? <DeliverPanel /> : <Inspector />}</aside></> : null}
          </div>
          <Split of="time" dir={-1} />
          <div className="lower" style={{ height: dock ? Math.min(l.time, 210) : l.time }}><TimelinePanel /><MasterMeter /></div>
          {dock ? <div style={{ height: dock }} className="dockbox">{w === "colour" ? <ColourDock /> : <MixerDock />}</div> : null}
        </div>
      </div>
      <Pages />
      <AgentCursors />
      <ContextMenu />
      {over ? <div className="drop">Drop to import</div> : null}
    </div>
  );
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
    {!id ? <Start /> : ready ? <Editor key={id} /> : <main className="start"><p className="dim">Opening…</p></main>}
    {notice ? <div role="status" className={notice.bad ? "notice bad" : "notice"}>{notice.text}<button className="icon" aria-label="Dismiss" onClick={() => set({ notice: null })}><X /></button></div> : null}
  </>;
}
