/** @jsxImportSource #ui */
// Thumbnails: made by the agents or by hand, each one a small project of its own that belongs to the video.
import { Download, ImagePlus, LoaderCircle, Pencil, Sparkles, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { MentionBox } from "./Mention.tsx";
import { api, attempt, get, getFrame, notify, useStore, working } from "./store.ts";

type Item = { id: string; name: string; updatedAt: number; width: number; height: number; busy: boolean };
const FORMATS: [string, string][] = [["youtube", "YouTube, 16:9"], ["vertical", "Reel cover, 9:16"], ["square", "Square"], ["portrait", "Feed, 4:5"]];

export default function Thumbs() {
  const p = useStore((s) => s.project!), [list, setList] = useState<Item[] | null>(null), [format, setFormat] = useState(p.height > p.width ? "vertical" : "youtube"), [brief, setBrief] = useState(""), [count, setCount] = useState(3), [sending, setSending] = useState(false);
  const load = useCallback(() => api<Item[]>(`/projects/${p.id}/thumbnails`).then(setList, () => setList((l) => l ?? [])), [p.id]);
  useEffect(() => { void load(); }, [load]);
  const busy = !!list?.some((x) => x.busy);
  useEffect(() => { if (!busy) return; const t = setInterval(() => { if (!document.hidden) void load(); }, 2500); return () => clearInterval(t); }, [busy, load]);
  const empty = !p.clips.some((c) => c.kind === "video" || c.kind === "image");
  const design = async () => { setSending(true); if (await attempt(api(`/projects/${p.id}/thumbnails`, { format, count, brief, ai: true }))) notify(count > 1 ? `${count} designers are working` : "A designer is working"); await load(); setSending(false); };
  const start = async () => { const r = await working("Taking the frame…", api<{ id: string }[]>(`/projects/${p.id}/thumbnails`, { format, at: getFrame() / get().project!.fps })); if (r) location.hash = r[0].id; };
  return <div className="panel thumbs">    <section>
      <label className="line"><span>Format</span><select value={format} onChange={(e) => setFormat(e.target.value)}>{FORMATS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      <MentionBox aria-label="What the thumbnail should say or show" placeholder="What should it say or show? Leave empty and the agents decide from the video. Type @ for a template" value={brief} onText={setBrief} />
      <div className="row2"><button className="primary" disabled={empty || sending} onClick={design}>{sending ? <LoaderCircle className="spin" /> : <Sparkles />}Design with AI</button>
        <select aria-label="How many options" value={count} onChange={(e) => setCount(+e.target.value)}>{[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n} option{n > 1 ? "s" : ""}</option>)}</select></div>
      <button disabled={empty} title="Move the playhead to the moment you want first" onClick={start}><ImagePlus />Start from this frame yourself</button>
      {empty ? <p className="dim">Add clips to the video first.</p> : null}
    </section>
    <div className="thumbgrid">{list?.map((x) => <article key={x.id}>
      <a href={"#" + x.id} title="Open and edit" style={{ aspectRatio: `${x.width}/${x.height}` }}><img alt={x.name} loading="lazy" src={`/api/projects/${x.id}/frame/18?w=480&v=${x.updatedAt}`} />{x.busy ? <span><LoaderCircle className="spin" />Designing</span> : null}</a>
      <div><b title={x.name}>{x.name}</b><a className="icon" href={"#" + x.id} aria-label={`Edit ${x.name}`} title="Edit"><Pencil /></a>
        <a className="icon" href={`/api/projects/${x.id}/frame/18?format=jpg`} download={`${x.name}.jpg`} aria-label={`Save ${x.name}`} title="Save as JPG, under 2 MB"><Download /></a>
        <button className="icon" aria-label={`Delete ${x.name}`} title="Delete" onClick={async () => { if (confirm(`Delete “${x.name}”? This cannot be undone.`) && (await attempt(api(`/projects/${x.id}/delete`, {})))) void load(); }}><Trash2 /></button></div></article>)}</div>
    {list && !list.length ? <p className="dim">Finished thumbnails appear here. Open one to change its text, pictures and colours.</p> : null}
  </div>;
}
