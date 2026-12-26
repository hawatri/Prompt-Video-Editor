/** @jsxImportSource #ui */
// B-roll: real stock clips and photos, pictures drawn by AI, or let the agents choose.
import { LoaderCircle, Plus, Search, Sparkles } from "lucide-react";
import { useRef, useState } from "react";
import type { Stock } from "../../server/stock.ts";
import { api, attempt, get, getFrame, set, useStore, working } from "./store.ts";

const ASKS = ["Add B-roll where the talking gets long, matched to what is being said", "Cover my jump cuts with fitting B-roll", "Add animated graphics that explain the key points"];
const at = () => getFrame() / get().project!.fps;

export default function Broll() {
  const [q, setQ] = useState(""), [kind, setKind] = useState<"video" | "photo">("video"), [list, setList] = useState<Stock[] | null>(null), [page, setPage] = useState(1), [busy, setBusy] = useState(false), [prompt, setPrompt] = useState(""), [adding, setAdding] = useState<string | null>(null);
  const latest = useRef(0), pid = useStore((s) => s.project!.id), makers = useStore((s) => s.config?.makers.length ?? 0), rich = useStore((s) => !!(s.config?.settings.have.pexels || s.config?.settings.have.pixabay));
  const find = async (k = kind, n = 1) => {
    if (!q.trim()) return;
    const me = ++latest.current;
    setBusy(true);
    const r = await attempt(api<Stock[]>(`/projects/${pid}/stock?q=${encodeURIComponent(q)}&kind=${k}&page=${n}`));
    if (me !== latest.current) return;
    setBusy(false);
    if (r) { setList(n > 1 && list ? [...list, ...r.filter((x) => !list.some((y) => y.id === x.id))] : r); setPage(n); }
  };
  const add = async (s: Stock) => { setAdding(s.id); const r = await attempt(api<{ id: string }>(`/projects/${pid}/stock`, { item: s.id, at: at() })); setAdding(null); if (r) set({ selection: [r.id] }); };
  return <div className="broll">
    <form onSubmit={(e) => { e.preventDefault(); void find(); }}><label className="search"><Search /><input aria-label="Search stock footage" placeholder="Search stock footage" value={q} onChange={(e) => setQ(e.target.value)} /></label></form>
    <div className="chips pad-x">{(["video", "photo"] as const).map((k) => <button key={k} aria-pressed={kind === k} onClick={() => { setKind(k); setList(null); void find(k); }}>{k === "video" ? "Videos" : "Photos"}</button>)}{busy ? <LoaderCircle className="spin" /> : null}</div>
    <div className="stock">{list?.map((s) => <figure key={s.id} onPointerEnter={(e) => { const v = e.currentTarget.querySelector("video"); if (v) { v.src ||= s.preview; void v.play().catch(() => {}); } }} onPointerLeave={(e) => e.currentTarget.querySelector("video")?.pause()}>
      {s.kind === "video" && s.preview ? <video muted loop playsInline preload="none" poster={s.thumb} /> : <img alt="" loading="lazy" src={s.thumb} />}
      <button aria-label={`Add ${s.title}`} title={`${s.title}. Add at the playhead`} disabled={!!adding} onClick={() => add(s)}>{adding === s.id ? <LoaderCircle className="spin" /> : <Plus />}</button>
      <figcaption title={`${s.title}, by ${s.by}. ${s.license}`}>{s.seconds ? `${Math.round(s.seconds)}s, ` : ""}{s.source}</figcaption></figure>)}</div>
    {list ? list.length ? <button className="more" disabled={busy} onClick={() => find(kind, page + 1)}>More</button> : <p className="dim pad-x">Nothing found. Try one simple word, such as “ocean”.</p> : null}
    <section className="group"><h3>Draw a picture with AI</h3>
      <textarea rows={2} aria-label="What the picture shows" placeholder="A crowded night market in the rain, wide shot" value={prompt} onChange={(e) => setPrompt(e.target.value)} />
      <button disabled={!makers || !prompt.trim()} onClick={async () => { const r = await working("Drawing the picture, about a minute…", api<{ id: string }>(`/projects/${pid}/image`, { prompt, at: at() })); if (r) { setPrompt(""); set({ selection: [r.id] }); } }}><Sparkles />Create at the playhead</button>
      {makers ? null : <p className="dim">Sign in to Codex, or add an OpenAI or Google key in <button className="link" onClick={() => set({ dialog: "settings" })}>Settings</button>.</p>}</section>
    <section className="group"><h3>Let the agents do it</h3><div className="ideas">{ASKS.map((a) => <button key={a} onClick={() => set({ compose: a })}>{a}</button>)}</div></section>
    <p className="dim pad-x small">{rich ? "Free for commercial use." : <>From Wikimedia Commons. Add a free Pexels or Pixabay key in <button className="link" onClick={() => set({ dialog: "settings" })}>Settings</button> for far more footage.</>} Search words go to those sites.</p>
  </div>;
}
