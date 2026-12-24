import { ArrowUp, Check, CircleAlert, Film, LoaderCircle, Plus, Square, X } from "lucide-react";
import { type DragEvent, memo, useEffect, useMemo, useRef, useState } from "react";
import { FIRST_EDIT, MOST_AGENTS, pickCrew } from "../../shared/crew.ts";
import { CURSOR_COLORS } from "../../shared/cursor.ts";
import { type Asset, clipEnd } from "../../shared/model.ts";
import { type Run, api, attempt, chooseFiles, edit, get, getFrame, importFiles, notify, set, timecode, useFrame, useStore } from "./store.ts";

const IDEAS = ["Make a rough cut: keep the best takes and remove the pauses", "Add captions with the spoken word highlighted", "Tighten the pacing, it feels slow", "Cut the shots to the beat of the music", "Design an animated title for the first 2 seconds"];
const STYLED = ["Edit my clips in the style of the reference", "Match the reference's pacing and captions, 30 seconds long"];

function context(): string {
  const { project: p, selection } = get();
  const f = getFrame(), s = (n: number) => (n / p!.fps).toFixed(3) + "s";
  const sel = p!.clips.filter((c) => selection.includes(c.id)), refs = p!.assets.filter((a) => a.role);
  return `Playhead: ${s(f)}. ` + (sel.length ? `Selected clips: ${sel.map((c) => `${c.id} "${c.name}" on ${c.trackId} ${s(c.start)}-${s(clipEnd(c))}`).join("; ")}.` : "No clip selected.") +
    (refs.length ? ` Style reference: ${refs.map((a) => `${a.id} "${a.name}"`).join(", ")}.` : "");
}

function Chip() {
  const f = useFrame(), p = useStore((s) => s.project!), sel = useStore((s) => s.selection);
  const c = sel.length === 1 ? p.clips.find((x) => x.id === sel[0]) : null;
  return <span className="dim" title="The agents are told about this, so you can say “this clip” or “here”">{c ? `“${(c.text || c.name).slice(0, 22)}”` : sel.length ? `${sel.length} clips` : "No clip"} at {timecode(f, p.fps, true)}</span>;
}

const Dot = ({ run }: { run: Run }) => <i className={run.status === "running" ? "dot live" : "dot"} style={{ background: CURSOR_COLORS[run.slot ?? 0] }} />;
const doing = (r: Run) => {
  if (r.status !== "running") return r.status === "done" ? (r.edits ? `Done, ${r.edits} edit${r.edits > 1 ? "s" : ""}` : "Done, nothing needed") : r.status === "stopped" ? "Stopped" : "Hit a problem";
  const e = r.events.at(-1);
  return e?.kind === "tool" && e.status === "running" ? e.label : e ? "Thinking" : "Starting";
};

const Log = ({ run }: { run: Run }) => <>{run.events.map((e, i) => e.kind === "text" ? <p key={i} className="say">{e.text}</p> : (
  <div key={i} className={`act ${e.status}`} title={e.detail}>{e.status === "running" ? <LoaderCircle className="spin" /> : e.status === "ok" ? <Check /> : <CircleAlert />}<span>{e.label}</span></div>
))}{run.error ? <p className="bad">{run.error}</p> : null}</>;

/** One line per specialist; click to see everything it did. */
const Member = memo(({ run }: { run: Run }) => <details className="member"><summary><Dot run={run} /><b>{run.name ?? run.role}</b><span>{doing(run)}</span></summary><div><Log run={run} /></div></details>);

const Card = memo(({ run, kids }: { run: Run; kids: Run[] }) => {
  const undoRun = useStore((s) => s.undoRun), pid = useStore((s) => s.project!.id);
  const team = [run, ...kids], busy = team.filter((r) => r.status === "running").length;
  const canUndo = !busy && !!undoRun && team.some((r) => r.id === undoRun);
  return (
    <article data-run={run.id} className="run">
      <p className="ask">{run.prompt}</p>
      {kids.length ? <div className="crew">{kids.map((k) => <div key={k.id} data-run={k.id}><Member run={k} /></div>)}</div> : null}
      <Log run={run} />
      {run.status === "stopped" ? <p className="dim">Stopped</p> : null}
      <footer>
        {busy ? <><Dot run={team.find((r) => r.status === "running")!} /><span className="dim">{busy > 1 ? `${busy} agents are working` : `${team.find((r) => r.status === "running")!.name ?? "Editor"} is working`}</span><button onClick={() => attempt(api(`/runs/${run.id}/stop`, {}))}><Square />Stop{busy > 1 ? " all" : ""}</button></>
          : canUndo ? <button onClick={() => attempt(api(`/projects/${pid}/runs/${run.id}/undo`, {}))}>Undo this edit</button> : null}
      </footer>
    </article>
  );
}, (a, b) => a.run === b.run && a.kids.length === b.kids.length && a.kids.every((k, i) => k === b.kids[i]));

const Thumb = ({ a, pid, onRemove }: { a: Asset; pid: string; onRemove?: () => void }) => <span className="mini" title={`${a.name}${a.status === "processing" ? " (preparing)" : ""}`}
  style={a.kind === "image" ? { backgroundImage: `url(/media/${pid}/${a.file})` } : a.proxy ? { backgroundImage: `url(/media/${pid}/${a.id}.strip.jpg)` } : undefined}>
  {a.status === "processing" ? <LoaderCircle className="spin" /> : a.kind === "audio" || (!a.proxy && a.kind === "video") ? <Film /> : null}
  {onRemove ? <button aria-label={`Stop using ${a.name} as a reference`} title="Use as a normal clip instead" onClick={onRemove}><X /></button> : null}</span>;

/** Step 1 and 2 of an edit: what it should feel like, and what it is made from. */
function Sources({ big }: { big: boolean }) {
  const p = useStore((s) => s.project!), uploads = useStore((s) => s.uploads);
  const refs = p.assets.filter((a) => a.role), mine = p.assets.filter((a) => !a.role && !a.madeBy && !a.credit);
  const slot = (role: "reference" | undefined, step: number, title: string, note: string, list: Asset[]) => {
    const up = uploads.filter((u) => u.role === role);
    const drop = (e: DragEvent) => {
      e.currentTarget.classList.remove("over");
      const id = e.dataTransfer.getData("text/asset");
      if (e.dataTransfer.files.length) { e.preventDefault(); e.stopPropagation(); void importFiles([...e.dataTransfer.files], role); dispatchEvent(new Event("dropped")); }
      else if (id) { e.preventDefault(); void edit([{ type: "assetRole", id, role: role ?? null }], role ? "Use as reference" : "Use as clip"); }
    };
    const pick = () => void chooseFiles(role);
    const spare = role ? mine.filter((a) => a.kind !== "audio" && !p.clips.some((c) => c.assetId === a.id)) : [];
    return <section className={`slot${list.length || up.length ? " filled" : ""}`} onDragOver={(e) => { e.preventDefault(); e.currentTarget.classList.add("over"); }} onDragLeave={(e) => e.currentTarget.classList.remove("over")} onDrop={drop}>
      <header><b>{big ? `${step}. ` : ""}{title}</b><button className="icon" aria-label={`Add ${title.toLowerCase()}`} title="Choose files, or drop them here" onClick={pick}><Plus /></button></header>
      {list.length || up.length ? <div className="minis">{list.slice(0, 12).map((a) => <Thumb key={a.id} a={a} pid={p.id} onRemove={role ? () => void edit([{ type: "assetRole", id: a.id, role: null }], "Use as clip") : undefined} />)}{list.length > 12 ? <small>+{list.length - 12}</small> : null}{up.map((u) => <span key={u.name} className="mini"><progress value={u.progress} /></span>)}</div>
        : <button className="add" onClick={pick}>{note}</button>}
      {role && spare.length ? <select aria-label="Use an imported clip as the reference" value="" onChange={(e) => void edit([{ type: "assetRole", id: e.target.value, role: "reference" }], "Use as reference")}><option value="" disabled>Use an imported clip</option>{spare.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select> : null}
    </section>;
  };
  return <div className={big ? "sources big" : "sources"}>
    {slot("reference", 1, "Reference", "Optional. Drop a video whose style you like", refs)}
    {slot(undefined, 2, "Your clips", "Drop your footage, music and images", mine)}
  </div>;
}

export function AgentPanel() {
  const runs = useStore((s) => s.runs), p = useStore((s) => s.project!), uploading = useStore((s) => s.uploads.length > 0);
  const [text, setText] = useState(""), [model, setModel] = useState(localStorage.getItem("model") ?? "opus"), [agents, setAgents] = useState(localStorage.getItem("agents") ?? "auto"), [busy, setBusy] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null), stick = useRef(true);
  const cards = useMemo(() => runs.filter((r) => !r.parentId).map((r) => ({ run: r, kids: runs.filter((k) => k.parentId === r.id) })), [runs]);
  useEffect(() => { if (runs.length && stick.current && list.current) list.current.scrollTop = list.current.scrollHeight; }, [runs]);
  const hasRef = p.assets.some((a) => a.role), ideas = [...(hasRef ? STYLED : []), ...IDEAS].slice(0, 5);
  const first = !p.clips.some((c) => c.kind === "video" || c.kind === "image"), size = agents === "auto" ? (first ? FIRST_EDIT : 1) : Number(agents);
  const names = pickCrew(size, text).map((c) => c.role.toLowerCase()).join(", ");
  const send = async () => {
    if (!text.trim() || busy) return;
    stick.current = true;
    if (get().uploads.length) {
      setBusy("Sends when the import finishes");
      while (get().uploads.length) await new Promise((r) => setTimeout(r, 200));
    }
    if (!get().project!.assets.some((a) => !a.role) && !get().project!.clips.length && hasRef) { setBusy(null); return notify("Add your own clips too. The reference only shows the style."); }
    setBusy("Starting the agents");
    const r = await attempt(api<Run>(`/projects/${p.id}/prompt`, { prompt: text.trim(), model, agents, context: context() }));
    setBusy(null);
    if (r) { setText(""); if (!get().runs.some((x) => x.id === r.id)) set({ runs: [...get().runs, r] }); }
  };
  return <>
    <div className="runs" ref={list} onScroll={(e) => { const t = e.currentTarget; stick.current = t.scrollHeight - t.scrollTop - t.clientHeight < 40; }}>
      {cards.length ? cards.map((c) => <Card key={c.run.id} {...c} />) : <><Sources big /><div className="ideas">
        <b>3. Say what you want</b>
        {ideas.map((i) => <button key={i} onClick={() => setText(i)}>{i}</button>)}
      </div></>}
    </div>
    <form className="composer" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      {cards.length ? <Sources big={false} /> : null}
      <Chip />
      <textarea aria-label="Tell the agents what to edit" placeholder={hasRef ? "What should the video be? The agents will follow the reference's style" : "Tell the agents what to edit"} rows={3} value={text} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} />
      {busy ? <span className="dim">{busy}…</span> : <span className="dim" title={names}>{size === 1 ? (agents === "auto" ? "One editor, who brings in others if needed" : "One editor does everything") : `Lead editor, ${names}`}</span>}
      <div><select aria-label="How many agents" title={`Auto: a crew of ${FIRST_EDIT} for the first edit, then as many as each change needs. Or choose the number yourself. More agents use more of your Claude plan.`} value={agents} onChange={(e) => { setAgents(e.target.value); localStorage.setItem("agents", e.target.value); }}>
        <option value="auto">Auto</option>{Array.from({ length: MOST_AGENTS }, (_, i) => <option key={i} value={i + 1}>{i + 1} agent{i ? "s" : ""}</option>)}</select>
        <select aria-label="Model" value={model} onChange={(e) => { setModel(e.target.value); localStorage.setItem("model", e.target.value); }}>
          <option value="opus">Opus, best</option><option value="sonnet">Sonnet, faster</option><option value="haiku">Haiku, tweaks</option></select>
        <button className="primary" disabled={!text.trim() || !!busy} aria-label="Send">{uploading && busy ? <LoaderCircle className="spin" /> : <ArrowUp />}</button></div>
    </form>
  </>;
}
