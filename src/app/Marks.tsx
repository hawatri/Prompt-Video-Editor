/** @jsxImportSource #ui */
// What is waiting for the agents: marked changes, requests in line, proposals to choose from, and the comments.
import { Check, CircleCheck, CornerDownRight, ListPlus, Play, RotateCcw, Scissors, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { MEMES, roleFor } from "../../shared/crew.ts";
import type { Mark } from "../../shared/marks.ts";
import { type Run, api, attempt, edit, get, getFrame, notify, seek, set, timecode, useStore } from "./store.ts";

export const openChanges = (marks: Mark[] | undefined) => (marks ?? []).filter((m) => m.kind === "change" && !m.done && !m.run);
/** Marks and cut words that go out together with the next request. */
export function ChangeList() {
  const p = useStore((s) => s.root ?? s.project!), l = openChanges(p.marks), all = p.marks ?? [];
  if (!l.length) return null;
  const who = new Set(l.map((m) => m.role ?? roleFor(m)).filter(Boolean));
  return <section className="changes" aria-label="Changes to send"><header><b>{l.length} change{l.length > 1 ? "s" : ""} to send</b><span className="dim">{who.size > 1 ? `${who.size + (l.some((m) => !(m.role ?? roleFor(m))) ? 1 : 0)} agents share them` : ""}</span></header>
    <ul>{l.map((m) => <li key={m.id}><button className="pin change" title="Go there" onClick={() => seek(m.from)}>{all.indexOf(m) + 1}</button>
      <input aria-label="What should change" defaultValue={m.cut ? `Cut “${m.words?.slice(0, 60)}”` : m.text} disabled={m.cut} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } }} onBlur={(e) => { const t = e.target.value.trim(); if (!m.cut && t && t !== m.text) void edit([{ type: "mark", mark: { ...m, text: t } }], "Change a mark"); }} />
      <small title="Who does it">{MEMES[m.role ?? roleFor(m) ?? ""]?.[0] ?? ""}</small><button type="button" className="icon" aria-label="Drop this change" title="Drop it" onClick={() => void edit([{ type: "unmark", ids: [m.id] }], "Drop a mark")}><X /></button></li>)}</ul></section>;
}
/** Requests that wait until the agents are done. */
export function Queue() {
  const q = useStore((s) => s.queue), pid = useStore((s) => s.project!.id), busy = useStore((s) => s.runs.some((r) => r.status === "running" && !r.guest));
  return q.length ? <section className="changes" aria-label="Next requests"><header><b>Next</b>{busy ? null : <button type="button" className="icon" title="Start the first one now" onClick={() => attempt(api(`/projects/${pid}/queue/next`, {}))}><Play />Start</button>}</header><ul>{q.map((w) => <li key={w.id} className="wait"><ListPlus /><span title={w.prompt}>{w.prompt}</span><button type="button" className="icon" aria-label="Take it out" onClick={() => attempt(api(`/projects/${pid}/queue/${w.id}/drop`, {}))}><X /></button></li>)}</ul></section> : null;
}
/** The changes an agent made on a copy: look, tick, take over. */
export function Proposal({ run }: { run: Run }) {
  const pid = useStore((s) => s.project!.id), fps = useStore((s) => s.project!.fps), version = useStore((s) => s.project!.updatedAt), steps = run.steps ?? [], [off, setOff] = useState<number[]>([]), [look, setLook] = useState<number | null>(null), [busy, setBusy] = useState(false), done = run.status !== "running";
  if (run.taken) return <p className="dim">{run.edits ? `You took over ${run.edits} change${run.edits > 1 ? "s" : ""}.` : "Not used."}</p>;
  if (!steps.length) return done ? <p className="dim">It proposes no changes.</p> : <p className="dim">Trying it out on a copy. Your video stays as it is.</p>;
  const picks = steps.map((_, i) => i).filter((i) => !off.includes(i));
  const take = async () => { setBusy(true); const r = await attempt(api<{ taken: number; skipped: string[] }>(`/projects/${pid}/runs/${run.id}/take`, { steps: picks })); setBusy(false); if (r) notify(`${r.taken} change${r.taken === 1 ? "" : "s"} taken over${r.skipped.length ? `. Did not fit without the others: ${r.skipped.join("; ")}` : ""}`, r.skipped.length > 0); };
  const at = look !== null ? steps[look] : null;
  return <div className="proposal"><ul>{steps.map((s, i) => <li key={i}><label className="check"><input type="checkbox" checked={!off.includes(i)} disabled={!done} onChange={() => setOff(off.includes(i) ? off.filter((x) => x !== i) : [...off, i])} /><span>{s.label}</span></label><button className="icon" aria-expanded={look === i} title="Compare before and after" onClick={() => { setLook(look === i ? null : i); seek(s.at); }}>{timecode(s.at, fps).slice(0, -3)}</button></li>)}</ul>
    {at && done ? <div className="compare"><figure><img alt="Now" src={`/api/projects/${pid}/frame/${at.at}?w=480&v=${version}`} /><figcaption>Now</figcaption></figure><figure><img alt="With all changes" src={`/api/projects/${run.projectId}/frame/${at.at}?w=480&v=${run.endedAt ?? 0}`} /><figcaption>With all changes</figcaption></figure></div> : null}
    {done ? <div className="row2"><button className="primary" disabled={!picks.length || busy} onClick={() => void take()}><Check />Take over {picks.length === steps.length ? "all" : picks.length}</button><button disabled={busy} onClick={() => attempt(api(`/projects/${pid}/runs/${run.id}/drop`, {}))}>Discard</button></div> : null}
    {done && off.length ? <p className="dim">A change that builds on one you left out cannot be taken over alone.</p> : null}</div>;
}
export function Comments() {
  const p = useStore((s) => s.root ?? s.project!), [text, setText] = useState(""), [old, setOld] = useState(false), [answer, setAnswer] = useState<string | null>(null), [reply, setReply] = useState("");
  const l = useMemo(() => (p.marks ?? []).filter((m) => m.kind === "comment" || m.run).sort((a, b) => a.from - b.from), [p.marks]), seen = l.filter((m) => old || !m.done), closed = l.length - l.filter((m) => !m.done).length, change = (m: Mark, patch: Partial<Mark>, label: string) => edit([{ type: "mark", mark: { ...m, ...patch } }], label);
  useEffect(() => setReply(""), [answer]);
  const ask = (m: Mark) => attempt(api<Run>(`/projects/${p.id}/prompt`, { prompt: "", marks: [m.id] })).then((r) => { if (r && !get().runs.some((x) => x.id === r.id) && r.id) set({ runs: [...get().runs, r] }); });
  return <div className="media comments"><form onSubmit={(e) => { e.preventDefault(); if (!text.trim()) return; const f = getFrame(); void edit([{ type: "mark", mark: { id: "k_" + Math.random().toString(36).slice(2, 8), kind: "comment", text: text.trim(), at: Date.now(), from: f, to: f } }], "Comment"); setText(""); }}><textarea aria-label="Comment at the playhead" rows={2} placeholder="Comment at the playhead" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.currentTarget.form!.requestSubmit(); } }} /></form>
    {seen.map((m) => <article key={m.id} className={m.done ? "note done" : "note"}><header><button className="link" onClick={() => seek(m.from)}>{timecode(m.from, p.fps).slice(0, -3)}</button><span>
      {m.done ? null : <button className="icon" title="Let an agent do it" aria-label="Let an agent do it" onClick={() => void ask(m)}><CornerDownRight /></button>}<button className="icon" title={m.done ? "Open again" : "Close"} aria-label={m.done ? "Open again" : "Close"} onClick={() => void change(m, { done: !m.done }, m.done ? "Open a comment" : "Close a comment")}>{m.done ? <RotateCcw /> : <CircleCheck />}</button><button className="icon" title="Delete" aria-label="Delete comment" onClick={() => void edit([{ type: "unmark", ids: [m.id] }], "Delete a comment")}><Trash2 /></button></span></header>
      <p>{m.cut ? <><Scissors /> Cut “{m.words}”</> : m.text}</p>{m.replies?.map((r, i) => <p key={i} className="dim"><b>{r.by === "agent" ? "Agent" : "You"}:</b> {r.text}</p>)}
      {answer === m.id ? <input autoFocus aria-label="Answer" value={reply} onChange={(e) => setReply(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setAnswer(null); if (e.key === "Enter" && reply.trim()) { void change(m, { replies: [...(m.replies ?? []), { by: "you", text: reply.trim(), at: Date.now() }] }, "Answer a comment"); setAnswer(null); } }} /> : m.done ? null : <button className="quiet" onClick={() => setAnswer(m.id)}>Answer</button>}</article>)}
    {l.length ? null : <p className="dim">Notes for yourself, for others who open this project, or for the agents. Use the Comment tool under the picture to pin one to a place.</p>}
    {closed ? <button className="quiet" onClick={() => setOld(!old)}>{old ? "Hide closed ones" : `Show ${closed} closed`}</button> : null}</div>;
}
