/** @jsxImportSource #ui */
import { ArrowUp, Check, CircleAlert, Film, LoaderCircle, Play, Plus, Square, X } from "lucide-react";
import { type DragEvent, memo, useEffect, useMemo, useRef, useState } from "react";
import { FIRST_EDIT, MEMES, MOST_AGENTS, pickCrew, taskOf } from "../../shared/crew.ts";
import { wantsShorts } from "../../shared/shorts.ts";
import { CURSOR_COLORS } from "../../shared/cursor.ts";
import { AIMS, type Asset, clipEnd } from "../../shared/model.ts";
import { AimPick, Asked, MentionBox, TemplateButton } from "./Mention.tsx";
import { ModelPick } from "./Settings.tsx";
import { ChangeList, Proposal, Queue, openChanges } from "./Marks.tsx";
import { type Run, api, attempt, chooseFiles, edit, get, getFrame, importFiles, notify, saveExport, set, timecode, useFrame, useStore } from "./store.ts";

const IDEAS = ["Make a rough cut: keep the best takes and remove the pauses", "Add captions with the spoken word highlighted", "Tighten the pacing, it feels slow", "Cut the shots to the beat of the music", "Design an animated title for the first 2 seconds"];
const STILL = ["Design a finished thumbnail from the strongest moment", "Cut out the person and put them in front of a bold background", "Make the text bigger and shorter", "Give me stronger contrast and one clear focus"];
const STYLED = ["Edit my clips in the style of the references", "Match the pacing and captions of the references, 30 seconds long"];

function context(): string {
  const { project: p, selection } = get();
  const f = getFrame(), s = (n: number) => (n / p!.fps).toFixed(3) + "s";
  const sel = p!.clips.filter((c) => selection.includes(c.id)), refs = p!.assets.filter((a) => a.role);
  return `Playhead: ${s(f)}. ` + (sel.length ? `Selected clips: ${sel.map((c) => `${c.id} "${c.name}" on ${c.trackId} ${s(c.start)}-${s(clipEnd(c))}`).join("; ")}.` : "No clip selected.") +
    (refs.length ? ` Style reference${refs.length > 1 ? "s" : ""}: ${refs.map((a) => `${a.id} "${a.name}"${a.aim ? ` (for its ${AIMS[a.aim].toLowerCase()})` : ""}`).join(", ")}.` : "");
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

const Log = ({ run }: { run: Run }) => <>{run.events.map((e, i) => e.kind === "text" ? <p key={i} className="say">{e.text.split(/\*\*(.+?)\*\*/g).map((t, n) => (n % 2 ? <b key={n}>{t}</b> : t))}</p> : (
  <div key={i} className={`act ${e.status}`} title={e.detail}>{e.status === "running" ? <LoaderCircle className="spin" /> : e.status === "ok" ? <Check /> : <CircleAlert />}<span>{e.label}</span></div>
))}{run.error ? <p className="bad">{run.error}</p> : null}</>;

/** One line per specialist; click to see everything it did. */
const Member = memo(({ run }: { run: Run }) => <details className="member"><summary><Dot run={run} /><b>{run.name ?? run.role}{taskOf(run) ? <small> ({taskOf(run)})</small> : null}</b><span>{doing(run)}</span></summary><div><Log run={run} /></div></details>);

const Card = memo(({ run, kids }: { run: Run; kids: Run[] }) => {
  const undoRun = useStore((s) => s.undoRun), pid = useStore((s) => s.project!.id), gone = useStore((s) => s.runs.some((r) => r.continues === run.id));
  const team = [run, ...kids], busy = team.filter((r) => r.status === "running").length;
  const canUndo = !busy && !!undoRun && team.some((r) => r.id === undoRun);
  return (
    <article data-run={run.id} className="run">
      <p className="ask"><Asked text={run.prompt} /></p>
      {kids.length ? <div className="crew">{kids.map((k) => <div key={k.id} data-run={k.id}><Member run={k} /></div>)}</div> : null}
      <Log run={run} />
      {run.home ? <Proposal run={run} /> : null}
      {run.status === "stopped" ? <p className="dim">{run.interrupted ? "Stopped when the editor closed. What it did until then is kept." : "Stopped"}</p> : null}
      <footer>
        {busy ? <><Dot run={team.find((r) => r.status === "running")!} /><span className="dim">{busy > 1 ? `${busy} agents are working` : `${team.find((r) => r.status === "running")!.name ?? "Editor"} is working`}</span><button onClick={() => attempt(api(`/runs/${run.id}/stop`, {}))}><Square />Stop{busy > 1 ? " all" : ""}</button></>
          : <>{!gone && (run.status === "stopped" || run.status === "error") ? <button title="Goes on with this request from what is already on the timeline" onClick={() => attempt(api(`/runs/${run.id}/continue`, { project: pid }))}><Play />Continue</button> : null}{canUndo ? <button onClick={() => attempt(api(`/projects/${pid}/runs/${run.id}/undo`, {}))}>Undo this edit</button> : null}</>}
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
      <header><b>{big ? `${step}. ` : ""}{title}</b><button className="icon" aria-label={role ? "Add reference videos" : `Add ${title.toLowerCase()}`} title="Choose files, or drop them here" onClick={pick}><Plus /></button></header>
      {list.length || up.length ? <div className="minis">{list.slice(0, 12).map((a) => <Thumb key={a.id} a={a} pid={p.id} onRemove={role ? () => void edit([{ type: "assetRole", id: a.id, role: null }], "Use as clip") : undefined} />)}{list.length > 12 ? <small>+{list.length - 12}</small> : null}{up.map((u) => <span key={u.name} className="mini"><progress value={u.progress} /></span>)}</div>
        : <button className="add" onClick={pick}>{note}</button>}
      {role && spare.length ? <select aria-label="Use an imported clip as the reference" value="" onChange={(e) => void edit([{ type: "assetRole", id: e.target.value, role: "reference" }], "Use as reference")}><option value="" disabled>Use an imported clip</option>{spare.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select> : null}
      {role && big && list.length > 1 ? <div className="aims">{list.map((a) => <div key={a.id}><span title={a.name}>{a.name}</span><AimPick a={a} /></div>)}</div> : null}
      {role && big ? <TemplateButton /> : null}
    </section>;
  };
  return <div className={big ? "sources big" : "sources"}>
    {slot("reference", 1, "Style", "Optional. Drop one or more videos whose style you like", refs)}
    {slot(undefined, 2, "Your clips", "Drop your footage, music and images", mine)}
  </div>;
}

export function AgentPanel() {
  const runs = useStore((s) => s.runs), p = useStore((s) => s.project!), uploading = useStore((s) => s.uploads.length > 0);
  const [text, setText] = useState(""), [agents, setAgents] = useState(localStorage.getItem("agents") ?? "auto"), [busy, setBusy] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null), stick = useRef(true);
  const cards = useMemo(() => runs.filter((r) => !r.parentId).map((r) => ({ run: r, kids: runs.filter((k) => k.parentId === r.id) })), [runs]);
  useEffect(() => { if (runs.length && stick.current && list.current) list.current.scrollTop = list.current.scrollHeight; }, [runs]);
  const hasRef = p.assets.some((a) => a.role), ideas = p.still ? STILL : [...(hasRef ? STYLED : []), ...IDEAS].slice(0, 5);
  const first = !wantsShorts(text) && !p.clips.some((c) => c.kind === "video" || c.kind === "image"), size = p.still ? 1 : agents === "auto" ? (first ? FIRST_EDIT : 1) : Number(agents);
  const names = pickCrew(size, text).map((c) => `${MEMES[c.role][0]} (${MEMES[c.role][1]})`).join(", ");
  const compose = useStore((s) => s.compose), box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (compose) { setText(compose); set({ compose: "" }); box.current?.focus(); } }, [compose]);
  const marks = useStore((s) => (s.root ?? s.project!).marks), waiting = openChanges(marks), working = useStore((s) => s.runs.some((r) => r.status === "running" && !r.guest && !r.home)), [when, setWhen] = useState<"instead" | "next">(() => (localStorage.getItem("whileBusy") === "next" ? "next" : "instead")), [first1, setFirst1] = useState(false);
  const still = !!p.still, auto = useStore((s) => s.config?.settings.export.auto);
  const send = async (how = when) => {
    if ((!text.trim() && !waiting.length) || busy) return;
    stick.current = true;
    if (get().uploads.length) {
      setBusy("Sends when the import finishes");
      while (get().uploads.length) await new Promise((r) => setTimeout(r, 200));
    }
    if (!get().project!.assets.some((a) => !a.role) && !get().project!.clips.length && hasRef) { setBusy(null); return notify("Add your own clips too. The reference only shows the style."); }
    setBusy("Starting the agents");
    const r = await attempt(api<Run & { waiting?: string }>(`/projects/${p.id}/prompt`, { prompt: text.trim(), agents, context: context(), marks: waiting.map((m) => m.id), propose: first1, when: working && !first1 ? how : "now" }));
    setBusy(null);
    // Only what was sent leaves the box: the next message may have been started in the meantime.
    if (r) { setText((now) => (now.startsWith(text) ? now.slice(text.length).trimStart() : now)); setFirst1(false); if (r.id && !get().runs.some((x) => x.id === r.id)) set({ runs: [...get().runs, r] }); }
  };
  return <>
    <div className="runs" ref={list} onScroll={(e) => { const t = e.currentTarget; stick.current = t.scrollHeight - t.scrollTop - t.clientHeight < 40; }}>
      {cards.length ? cards.map((c) => <Card key={c.run.id} {...c} />) : <>{still ? null : <Sources big />}<div className="ideas">
        <b>{still ? "Say what you want" : "3. Say what you want"}</b>
        {ideas.map((i) => <button key={i} onClick={() => setText(i)}>{i}</button>)}
      </div></>}
    </div>
    <form className="composer" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <Queue /><ChangeList />
      {cards.length && !still ? <Sources big={false} /> : null}
      <div className="chiprow"><Chip />{still || !cards.length ? null : <TemplateButton small />}</div>
      <MentionBox box={box} aria-label="Tell the agents what to edit" placeholder={still ? "Tell the designer what to change" : "What should the agents do? Type @ to use a template or name a file"} value={text} onText={setText} onSend={() => void send()} onOther={() => void send(when === "instead" ? "next" : "instead")} />
      {working && !first1 ? <label className="when dim" title="Ctrl+Enter does the other thing">While they work, Enter <select value={when} onChange={(e) => { const v = e.target.value as typeof when; setWhen(v); localStorage.setItem("whileBusy", v); }}><option value="instead">redirects them</option><option value="next">waits its turn</option></select></label> : null}
      {busy ? <span className="dim">{busy}…</span> : <span className="dim" title={names}>{size === 1 ? (agents === "auto" ? "Chill Guy, who brings in others if needed" : "Chill Guy does everything") : `Gigachad (lead editor), ${names}`}</span>}
      {still || auto === undefined ? null : <label className="check when" title="Saves the whole video each time the agents finish. Format and quality are chosen on the Deliver page"><input type="checkbox" checked={auto} onChange={(e) => void saveExport({ auto: e.target.checked })} />Export when done</label>}
      {still || !p.clips.length ? null : <label className="check when" title="An agent works on a copy. You compare its changes and tick the ones you want"><input type="checkbox" checked={first1} onChange={(e) => setFirst1(e.target.checked)} />Show me the changes first</label>}
      <div>{still ? null : <select aria-label="How many agents" title={`Auto: a crew of ${FIRST_EDIT} for the first edit, then as many as each change needs. Or choose the number yourself. More agents use more of your plan or credit.`} value={agents} onChange={(e) => { setAgents(e.target.value); localStorage.setItem("agents", e.target.value); }}>
        <option value="auto">Auto</option>{Array.from({ length: MOST_AGENTS }, (_, i) => <option key={i} value={i + 1}>{i + 1} agent{i ? "s" : ""}</option>)}</select>}
        <ModelPick />
        <button className="primary" disabled={(!text.trim() && !waiting.length) || !!busy} aria-label="Send">{uploading && busy ? <LoaderCircle className="spin" /> : <ArrowUp />}</button></div>
    </form>
  </>;
}
