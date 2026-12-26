/** @jsxImportSource #ui */
// Projects made from this one: shorts cut out of a long video, and other openings to compare side by side.
import { CircleAlert, CircleCheck, Download, FolderOpen, LoaderCircle, Play, Share, Sparkles, Square, Trash2 } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { type Asset, allClips } from "../../shared/model.ts";
import { MOST_SHORTS } from "../../shared/shorts.ts";
import type { Item, MadeFrom } from "../../server/shorts.ts";
import { api, attempt, loadConfig, notify, set, timecode, useStore, working } from "./store.ts";

const BUSY = ["framing", "working", "waiting"];
const STATE: Record<Item["state"], string> = { framing: "Looking for the person", working: "An agent is at work", waiting: "Waiting for a free agent", paused: "Interrupted by a restart", problem: "Hit a problem", stopped: "Stopped", ready: "Ready" };
const time = (s: number) => timecode(Math.round(s), 1).slice(0, -3);
const leave = (id: string) => { set({ dialog: null }); location.hash = id; };

/** What was made from a project, asked for again while something is going on. */
function useMade(pid: string, films = false) {
  const [m, setM] = useState<MadeFrom | null>(null), [bad, setBad] = useState(""), going = useStore((s) => s.runs.filter((r) => r.status === "running").length);
  const load = useCallback(() => api<MadeFrom>(`/projects/${pid}/made${films ? "?films=1" : ""}`).then((x) => { setM(x); setBad(""); }, (e: Error) => setBad(e.message)), [pid, films]);
  useEffect(() => { void load(); }, [load, going]);
  const all = m ? [...m.shorts, ...m.openings] : [], busy = !!m && (m.search?.status === "running" || m.original.filming !== null || (films && m.openings.length > 0 && !m.original.film) || all.some((x) => BUSY.includes(x.state) || x.filming !== null || ["running", "waiting"].includes(x.exported?.status ?? "")));
  useEffect(() => { if (!busy && !bad) return; const t = setInterval(() => { if (!document.hidden) void load(); }, 2000); return () => clearInterval(t); }, [busy, bad, load]);
  return { m, bad, load };
}
const remove = async (x: Item, load: () => unknown) => { if (confirm(`Delete “${x.name}” with everything in it, your own changes too? This cannot be undone.`) && (await attempt(api(`/projects/${x.id}/delete`, {})))) void load(); };

/** One line about how far it is, and the button that belongs to it. */
function Progress({ x, load, idle }: { x: Item; load: () => unknown; idle?: ReactNode }) {
  const again = async (stop = false) => { if (await attempt(api(x.run && stop ? `/runs/${x.run}/stop` : `/projects/${x.id}/polish`, { stop }))) void load(); };
  const busy = BUSY.includes(x.state);
  return <div className="progress"><span className={x.state === "problem" ? "bad" : "dim"} title={x.note}>{busy ? <LoaderCircle className={x.state === "waiting" ? "" : "spin"} /> : x.state === "problem" ? <CircleAlert /> : null}{x.state === "working" && x.note ? x.note : x.state === "problem" && x.note ? x.note : x.state === "ready" && x.polished && x.hook ? "Ready, polished" : STATE[x.state]}</span>
    {x.state === "working" || x.state === "waiting" ? <button onClick={() => void again(true)}><Square />Stop</button> : x.state === "paused" ? <><button onClick={() => void again()}>Continue</button><button onClick={() => void again(true)}>Leave it</button></> : busy ? null : x.state === "ready" ? idle ?? null : <button onClick={() => void again()}>Try again</button>}</div>;
}

export function ShortsDialog() {
  const p = useStore((s) => s.root ?? s.project!), person = useStore((s) => s.config?.person), pid = p.from?.kind === "short" ? p.from.id : p.id, own = pid === p.id, { m, bad, load } = useMade(pid);
  const long = p.assets.filter((a) => a.kind === "video" && !a.role && !a.madeBy && a.hasAudio && a.duration >= 20).sort((a, b) => b.duration - a.duration), filled = p.clips.length > 0;
  const [media, setMedia] = useState(filled ? "" : long[0]?.id ?? ""), [count, setCount] = useState(5), [length, setLength] = useState(40), [captions, setCaptions] = useState(true), [polish, setPolish] = useState(false), [wish, setWish] = useState(""), [sending, setSending] = useState(false);
  useEffect(() => { if (person === undefined) void loadConfig(); }, [person]);
  const words = (a?: Asset) => !!a && (!!a.transcript?.words.length || a.transcriptStatus === "queued" || a.transcriptStatus === "running" || a.status === "processing");
  const heard = media ? words(p.assets.find((a) => a.id === media)) : allClips(p.clips).some((c) => words(p.assets.find((a) => a.id === c.assetId)));
  const find = async () => { setSending(true); if (await attempt(api(`/projects/${pid}/shorts`, { count, length, captions, polish, wish, media: media || undefined }))) notify("An agent is reading what is said"); await load(); setSending(false); };
  const send = async (only?: string) => { const r = await attempt(api<{ started: number; busy: number }>(`/projects/${pid}/shorts/export`, { only })); if (r) notify(r.started ? `Exporting ${r.started} short${r.started > 1 ? "s" : ""}, one after another${r.busy ? `. ${r.busy} still being worked on` : ""}` : r.busy ? "The shorts are still being worked on" : "Everything is exported already"); await load(); };
  const looking = m?.search?.status === "running", list = m?.shorts ?? [];
  return <div className="dialog mid made" role="dialog" aria-modal="true" aria-label="Shorts from this video"><h2>{own ? "Shorts from this video" : `Shorts from “${p.from!.name}”`}</h2>
    {own ? <form onSubmit={(e) => { e.preventDefault(); void find(); }}>
      <label className="line"><span>From</span><select value={media} onChange={(e) => setMedia(e.target.value)}>{filled ? <option value="">The video on the timeline</option> : null}{long.map((a) => <option key={a.id} value={a.id}>{a.name}, {time(a.duration)}</option>)}{!filled && !long.length ? <option value="">Nothing to cut from yet</option> : null}</select></label>
      <label className="line"><span>How many</span><select value={count} onChange={(e) => setCount(+e.target.value)}>{Array.from({ length: MOST_SHORTS }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select></label>
      <label className="line"><span>Length</span><input type="range" min={20} max={90} step={5} value={length} onChange={(e) => setLength(+e.target.value)} /><output>about {length} s</output></label>
      <textarea rows={2} aria-label="What the shorts should be about" placeholder="Optional: what should they be about, or who are they for?" value={wish} onChange={(e) => setWish(e.target.value)} />
      <label className="check"><input type="checkbox" checked={captions} onChange={(e) => setCaptions(e.target.checked)} />Captions</label>
      <label className="check" title="Two work at a time. Uses more of your plan or credit"><input type="checkbox" checked={polish} onChange={(e) => setPolish(e.target.checked)} />Send an agent to polish each short afterwards</label>
      {person === false ? <p className="dim">Wide footage will show its middle. To follow the person instead, install the model first: search commands for “Keep the person in frame”.</p> : null}
      {!heard && (filled || long.length) ? <p className="dim">No spoken words were found there. Shorts are chosen by what is said.</p> : null}
      <button className="primary" disabled={sending || looking || !heard}>{sending || looking ? <LoaderCircle className="spin" /> : <Sparkles />}{looking ? "Looking for moments" : `Find ${count} short${count > 1 ? "s" : ""}`}</button>
    </form> : null}
    {bad ? <p className="bad">{bad}</p> : null}
    {m?.search && (looking || m.search.status === "error" || !m.search.found) ? <p className={m.search.status === "error" ? "bad" : "dim"}>{looking ? m.search.note : m.search.status === "stopped" ? "The search was stopped." : `The last search made no shorts. ${m.search.note}`}</p> : null}
    {list.length ? <section><header><h3>{list.length} short{list.length > 1 ? "s" : ""}</h3><button onClick={() => void send()}><Share />Export all</button></header>
      <ul>{list.map((x) => <Short key={x.id} x={x} load={load} send={send} here={x.id === p.id} />)}</ul></section> : m && !looking && !own ? <p className="dim">None left.</p> : null}
    <div className="end"><button onClick={() => set({ dialog: null })}>Close</button></div></div>;
}

function Short({ x, load, send, here }: { x: Item; load: () => unknown; send: (id: string) => unknown; here: boolean }) {
  const [play, setPlay] = useState(false), e = x.exported, exporting = e?.status === "running" || e?.status === "waiting";
  const watch = async () => { setPlay(true); if (!x.film) { await attempt(api(`/projects/${x.id}/film`, {})); void load(); } };
  return <li><div className="shot">{play && x.film ? <video src={x.film} controls autoPlay playsInline /> : <button aria-label={`Play ${x.name}`} title="Play" disabled={x.filming !== null || BUSY.includes(x.state)} onClick={() => void watch()} style={x.cover ? { backgroundImage: `url("${x.cover}")` } : undefined}>{x.filming !== null ? <span><LoaderCircle className="spin" />{Math.round(x.filming * 100)}%</span> : <Play />}</button>}</div>
    <div className="about"><b title={x.name}>{x.name}</b><small>{time(x.seconds)}{x.range ? `, from ${time(x.range[0])} to ${time(x.range[1])}` : ""}</small>{x.reason ? <p>{x.reason}</p> : null}
      <Progress x={x} load={load} idle={x.polished ? undefined : <button title="An agent checks the words, the title and the framing" onClick={async () => { if (await attempt(api(`/projects/${x.id}/polish`, {}))) void load(); }}><Sparkles />Polish</button>} />
      <div className="row2">{here ? null : <button onClick={() => leave(x.id)}>Open</button>}
        {e?.status === "done" && e.fresh && !exporting ? e.folder ? <button onClick={() => void attempt(api(`/projects/${x.id}/reveal`, { name: e.name }))}><FolderOpen />Show export</button> : <a className="btn" href={`/exports/${x.id}/${encodeURIComponent(e.name)}`} download={e.name}><Download />Save video</a>
          : <button disabled={exporting || BUSY.includes(x.state)} title={e?.status === "error" ? e.error : e?.status === "done" ? "Changed since the last export" : undefined} onClick={() => void send(x.id)}>{exporting ? <LoaderCircle className="spin" /> : <Share />}{e?.status === "running" ? `Exporting ${Math.round(e.progress * 100)}%` : e?.status === "waiting" ? "Waiting to export" : e?.status === "error" ? "Export failed, try again" : e ? "Export again" : "Export"}</button>}
        {here ? null : <button className="icon" aria-label={`Delete ${x.name}`} title="Delete" disabled={BUSY.includes(x.state) || exporting} onClick={() => void remove(x, load)}><Trash2 /></button>}</div></div></li>;
}

const COUNTS = [["2", "Two openings"], ["3", "Three openings"], ["4", "Four openings"]];
export function OpeningsDialog() {
  const p = useStore((s) => s.root ?? s.project!), pid = p.from?.kind === "opening" ? p.from.id : p.id, own = pid === p.id, { m, bad, load } = useMade(pid, true), [count, setCount] = useState(3), [wish, setWish] = useState(""), [sending, setSending] = useState(false), box = useRef<HTMLDivElement>(null);
  const start = async () => { setSending(true); if (await attempt(api(`/projects/${pid}/openings`, { count, wish }))) { notify("The copies are made. Two agents work at a time"); setWish(""); } await load(); setSending(false); };
  const keep = async (x: Item) => {
    if (x.changed && !confirm(`“${m!.original.name}” was changed after this version was made. Keeping this one replaces its whole timeline, those changes too. You can undo it. Continue?`)) return;
    if (!(await working("Bringing it in…", api(`/projects/${x.id}/keep`, { anyway: !!x.changed })))) return;
    notify(`The video now starts with “${x.idea ?? x.name}”. Undo brings the old one back`);
    if (own) void load(); else leave(pid);
  };
  const alone = (v: HTMLVideoElement) => box.current?.querySelectorAll("video").forEach((o) => { if (o !== v) o.pause(); });
  const film = (x: { film: string | null; filming: number | null; width: number; height: number }, wait: string, poster?: string | null) => <div className="shot" style={{ aspectRatio: `${x.width}/${x.height}` }}>{x.film ? <video src={x.film} controls playsInline preload="metadata" poster={poster ?? undefined} onPlay={(e) => alone(e.currentTarget)} /> : <span>{x.filming !== null ? <><LoaderCircle className="spin" />Preview {Math.round(x.filming * 100)}%</> : wait}</span>}</div>;
  const list = m?.openings ?? [];
  return <div className="dialog wide made" role="dialog" aria-modal="true" aria-label="Try other openings" ref={box}><h2>Try other openings</h2>
    {bad ? <p className="bad">{bad}</p> : null}
    {list.length ? <div className="versions"><article>{film(m!.original, "No preview", `/api/projects/${pid}/frame/${Math.min(p.fps, Math.floor(m!.original.seconds * p.fps) - 1)}?w=480`)}<b>The video as it is</b></article>
      {list.map((x) => <article key={x.id}>{film(x, BUSY.includes(x.state) ? "Being made" : "No preview yet", x.cover)}<b title={x.name}>{x.idea ?? x.name}</b>
        <Progress x={x} load={load} idle={<></>} />
        {x.later ? <small className="dim" title="Asked to change only the opening, but the rest is not the same as in the original">Also changed something later in the video</small> : null}
        {x.kept ? <span className="kept"><CircleCheck />In your video now</span> : <button disabled={BUSY.includes(x.state) || (!x.polished && !x.changed)} title={!x.polished && !BUSY.includes(x.state) ? "Nothing was changed in this one yet" : undefined} onClick={() => void keep(x)}>Keep this one</button>}
        <div className="row2">{x.id === p.id ? null : <button onClick={() => leave(x.id)}>Open</button>}{x.id === p.id ? null : <button className="icon" aria-label={`Delete ${x.name}`} title="Delete" disabled={BUSY.includes(x.state)} onClick={() => void remove(x, load)}><Trash2 /></button>}</div></article>)}</div> : null}
    {own ? <form onSubmit={(e) => { e.preventDefault(); void start(); }}>
      {list.length ? null : <p className="dim">Agents make copies of this video and give each one different first seconds. You watch them side by side and keep the best; the video itself is not touched until then.</p>}
      <textarea rows={2} aria-label="What the opening should do" placeholder="Optional: what should the opening do?" value={wish} onChange={(e) => setWish(e.target.value)} />
      <div className="row2"><button className={list.length ? "" : "primary"} disabled={sending || !p.clips.length}>{sending ? <LoaderCircle className="spin" /> : <Sparkles />}{list.length ? "Try more" : "Make them"}</button><select aria-label="How many openings" value={count} onChange={(e) => setCount(+e.target.value)}>{COUNTS.map(([n, l]) => <option key={n} value={n}>{l}</option>)}</select></div>
    </form> : null}
    <div className="end">{own ? null : <button onClick={() => leave(pid)}>Go to the original</button>}<button onClick={() => set({ dialog: null })}>Close</button></div></div>;
}
