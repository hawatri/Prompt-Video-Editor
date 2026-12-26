/** @jsxImportSource #ui */
// Dialogs: versions, brand kits, voice-over, many videos from a table, files from a phone, AI clips, posting, shortcuts.
import { Globe, LoaderCircle, Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { Brand } from "../../shared/brand.ts";
import { parseTable, slots } from "../../shared/bulk.ts";
import { langName } from "../../shared/scripts.ts";
import type { Version } from "../../server/versions.ts";
import type { Voice } from "../../server/voices.ts";
import type { Maker } from "../../server/makers.ts";
import { COMMANDS, comboOf, keyNow, setKey } from "./commands.ts";
import { FontPick } from "./Extras.tsx";
import { api, ask, attempt, edit, get, getFrame, notify, set, timecode, useStore, working } from "./store.ts";

const pid = () => get().project!.id, close = () => set({ dialog: null });
const Box = ({ title, children, wide }: { title: string; children: ReactNode; wide?: boolean }) => <div className={`dialog ${wide ? "wide" : "mid"}`} role="dialog" aria-modal="true" aria-label={title}><h2>{title}</h2>{children}</div>;

export function Versions() {
  const [l, setL] = useState<Version[] | null>(null), [name, setName] = useState(""), load = () => attempt(api<Version[]>(`/projects/${pid()}/versions`)).then((r) => r && setL(r));
  useEffect(() => { void load(); }, []);
  const row = (v: Version) => <li key={v.id}><div><b>{v.name}</b><small className="dim">{new Date(v.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}, {timecode(v.seconds, 1).slice(0, -3)}, {v.clips} clips</small></div><button onClick={async () => { if (await attempt(api(`/projects/${pid()}/versions/${v.id}/restore`, {}))) { close(); notify("Brought back. Undo returns to what you had"); } }}><RotateCcw />Bring back</button><button className="icon" aria-label={`Delete ${v.name}`} onClick={async () => { await attempt(api(`/projects/${pid()}/versions/${v.id}/delete`, {})); void load(); }}><Trash2 /></button></li>;
  return <Box title="Versions"><p className="dim">Keep the video as it is now under a name. One is also kept by itself before each request to the agents.</p>
    <form className="line2" onSubmit={async (e) => { e.preventDefault(); if (await attempt(api(`/projects/${pid()}/versions`, { name: name || "Version" }))) { setName(""); void load(); } }}><input aria-label="Name of the version" placeholder="Name, for example: before the client's changes" value={name} onChange={(e) => setName(e.target.value)} /><button className="primary">Keep this version</button></form>
    {l ? <>{l.some((v) => !v.auto) ? <ul className="rows">{l.filter((v) => !v.auto).map(row)}</ul> : null}{l.some((v) => v.auto) ? <details open={!l.some((v) => !v.auto)}><summary>Kept by itself ({l.filter((v) => v.auto).length})</summary><ul className="rows">{l.filter((v) => v.auto).map(row)}</ul></details> : null}</> : <p className="dim">Loading…</p>}</Box>;
}

const COLORS = { main: "Main", second: "Second", accent: "Accent", text: "Text", back: "Background" } as const;
export function Brands() {
  const now = useStore((s) => s.project!.brand), [l, setL] = useState<Brand[] | null>(null), [on, setOn] = useState<string | null>(null), [url, setUrl] = useState(""), [busy, setBusy] = useState(false), file = useRef<HTMLInputElement>(null);
  const load = async (pick?: string) => { const r = await attempt(api<Brand[]>("/brands")); if (r) { setL(r); setOn(pick ?? on ?? now ?? r[0]?.id ?? null); } };
  useEffect(() => { void load(); }, []);
  const b = l?.find((x) => x.id === on), save = async (patch: Partial<Brand>) => { const r = await attempt(api<Brand>("/brands", { id: b?.id, ...patch })); if (r) void load(r.id); };
  return <Box title="Brand kits" wide><div className="brands"><aside>{l?.map((x) => <button key={x.id} aria-pressed={x.id === on} onClick={() => setOn(x.id)}><span className="dots5">{Object.values(x.colors).slice(0, 3).map((c, i) => <i key={i} style={{ background: c }} />)}</span>{x.name}{x.id === now ? <small>in use</small> : null}</button>)}
    <button onClick={() => void save({ id: "", name: "New brand" } as Partial<Brand>)}><Plus />New kit</button>
    <form onSubmit={async (e) => { e.preventDefault(); if (!url.trim()) return; setBusy(true); const r = await attempt(api<Brand>("/brands/site", { url })); setBusy(false); if (r) { setUrl(""); void load(r.id); } }}><label>From a website<input value={url} placeholder="yoursite.com" onChange={(e) => setUrl(e.target.value)} /></label><button disabled={busy || !url.trim()}>{busy ? <LoaderCircle className="spin" /> : <Globe />}Read it</button></form></aside>
    {b ? <div key={b.id} className="brand"><label className="line"><span>Name</span><input defaultValue={b.name} onBlur={(e) => e.target.value !== b.name && void save({ name: e.target.value })} /></label>
      <div className="swatches">{(Object.keys(COLORS) as (keyof typeof COLORS)[]).map((k) => <label key={k}><input type="color" key={b.colors[k]} defaultValue={b.colors[k]} onBlur={(e) => e.target.value !== b.colors[k] && void save({ colors: { ...b.colors, [k]: e.target.value } })} />{COLORS[k]}</label>)}</div>
      <FontPick label="Titles" value={b.fonts.title} onSet={(title) => void save({ fonts: { ...b.fonts, title } })} /><FontPick label="Text" value={b.fonts.body} onSet={(body) => void save({ fonts: { ...b.fonts, body } })} />
      <div className="logo">{b.logo ? <img alt="Logo" src={`/api/brand-logo/${b.logo}`} /> : <span className="dim">No logo</span>}<button onClick={() => file.current?.click()}>Choose a logo</button><input ref={file} type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={async (e) => { const f = e.target.files?.[0]; if (f && (await attempt(fetch(`/api/brands/${b.id}/logo`, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: f }).then(async (r) => { if (!r.ok) throw new Error((await r.json()).error); return true; })))) void load(b.id); }} /></div>
      <label>How it sounds<textarea rows={2} defaultValue={b.voice} placeholder="Friendly, short sentences, no jargon" onBlur={(e) => e.target.value !== (b.voice ?? "") && void save({ voice: e.target.value })} /></label><label>Always and never<textarea rows={2} defaultValue={b.rules} placeholder="Never put text on the logo. Always end on the website address" onBlur={(e) => e.target.value !== (b.rules ?? "") && void save({ rules: e.target.value })} /></label>
      <div className="end"><button onClick={async () => { if ((await ask(`Type DELETE to remove “${b.name}”`))?.toUpperCase() === "DELETE") { await attempt(api(`/brands/${b.id}/delete`, {})); setOn(null); void load(); set({ dialog: "brands" }); } }}>Delete</button><button className="primary" onClick={async () => { if (await attempt(api(`/projects/${pid()}/brand`, { brand: b.id === now ? null : b.id }))) { close(); notify(b.id === now ? "No brand kit any more" : `The agents use “${b.name}” from now on`); } }}>{b.id === now ? "Stop using it here" : "Use in this project"}</button></div></div>
      : <p className="dim">{l ? "Colours, fonts, a logo and rules that the agents follow in every video." : "Loading…"}</p>}</div></Box>;
}

const LANGS = ["en", "es", "fr", "de", "it", "pt", "hi", "bn", "ur", "ar", "zh", "ja", "ko", "ru", "tr", "nl", "pl", "id", "vi", "ta", "te"];
export function VoiceOver() {
  const [text, setText] = useState(() => (get().project!.board ?? []).map((s) => s.say).filter(Boolean).join(" ")), [lang, setLang] = useState(localStorage.getItem("sayLang") ?? "en"), [voices, setVoices] = useState<Voice[] | null>(null), [voice, setVoice] = useState(""), [busy, setBusy] = useState(false), v = voices?.find((x) => x.id === voice);
  useEffect(() => { setVoices(null); localStorage.setItem("sayLang", lang); void attempt(api<Voice[]>(`/voices-for?lang=${lang}`)).then((r) => { setVoices(r ?? []); setVoice(r?.[0]?.id ?? ""); }); }, [lang]);
  return <Box title="Voice-over from text"><p className="dim">A voice reads your text at the playhead. It knows its words, so captions fit at once.</p><textarea autoFocus rows={7} aria-label="What the voice says" value={text} onChange={(e) => setText(e.target.value)} />
    <label className="line"><span>Language</span><select value={lang} onChange={(e) => setLang(e.target.value)}>{LANGS.map((l) => <option key={l} value={l}>{langName(l)}</option>)}</select></label>
    <label className="line"><span>Voice</span>{voices?.length ? <select value={voice} onChange={(e) => setVoice(e.target.value)}>{voices.map((x) => <option key={x.id} value={x.id}>{x.name}, {x.note}</option>)}</select> : <span className="dim">{voices ? `No voice on this computer speaks ${langName(lang)}. Add one in your system's language settings` : "Looking for voices…"}</span>}</label>
    <p className="dim">{v?.from === "online" ? "This voice is billed to your key. " : ""}Tell your viewers that the voice is synthetic.</p>
    <div className="end"><button onClick={close}>Cancel</button><button className="primary" disabled={!text.trim() || !voice || busy} onClick={async () => { setBusy(true); const r = await working("Speaking…", api<{ id: string }>(`/projects/${pid()}/say`, { text, lang, voice, at: getFrame() / get().project!.fps })); setBusy(false); if (r) { set({ selection: [r.id] }); close(); } }}>{busy ? "Speaking…" : "Speak it"}</button></div></Box>;
}

export function Many() {
  const p = useStore((s) => s.project!), want = useMemo(() => slots(p), [p]), [table, setTable] = useState(() => (slots(get().project!).join(", ") || "name, photo") + "\n"), [bad, setBad] = useState<string[]>([]), rows = useMemo(() => { try { return parseTable(table); } catch { return []; } }, [table]);
  return <Box title="Many videos from a table"><p className="dim">Write <code>{"{{name}}"}</code> in a text or a graphic setting where the videos should differ. Rename a clip to <code>{"{{photo}}"}</code> to swap its file for the one named in that column.</p>
    <p>{want.length ? <>This project asks for: <b>{want.join(", ")}</b></> : "There are no such places in this project yet."}</p>
    <textarea className="code" rows={9} aria-label="Table" spellCheck={false} placeholder="Paste from a spreadsheet, headings in the first row" value={table} onChange={(e) => { setTable(e.target.value); setBad([]); }} />
    <label className="btn">Open a CSV file<input type="file" accept=".csv,.tsv,.txt" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f) setTable(await f.text()); }} /></label>
    {bad.length ? <ul className="bad">{bad.map((x) => <li key={x}>{x}</li>)}</ul> : null}
    <div className="end"><button onClick={close}>Close</button><button className="primary" disabled={!rows.length || !want.length} onClick={async () => { const r = await attempt(api<{ videos: number; problems: string[] }>(`/projects/${pid()}/many`, { table })); if (!r) return; setBad(r.problems); if (r.videos) { set({ dialog: null, workspace: "deliver" }); notify(`Making ${r.videos} video${r.videos > 1 ? "s" : ""}, one after the other`); } }}>Make {rows.length || ""} video{rows.length === 1 ? "" : "s"}</button></div></Box>;
}

export function Phone() {
  const [r, setR] = useState<{ url: string; code: boolean[][] } | null>(null), n = useStore((s) => s.project!.assets.length), [first] = useState(n);
  useEffect(() => { let gone = false; void attempt(api<{ url: string; code: boolean[][] }>(`/projects/${pid()}/phone`, {})).then((x) => { if (!gone) x ? setR(x) : close(); }); return () => { gone = true; void api("/phone/close", {}).catch(() => {}); }; }, []);
  return <Box title="Files from your phone">{r ? <><svg className="qr" viewBox={`-3 -3 ${r.code.length + 6} ${r.code.length + 6}`} shapeRendering="crispEdges" role="img" aria-label="Code to scan"><rect x={-3} y={-3} width="100%" height="100%" fill="#fff" /><path fill="#000" d={r.code.flatMap((l, y) => l.map((b, x) => (b ? `M${x} ${y}h1v1h-1z` : ""))).join("")} /></svg>
    <p>Scan this with your phone's camera, or open <b className="path">{r.url}</b>.</p><p className="dim">Phone and computer must be in the same network. The address works only while this window is open. If the page does not load, your firewall is asking or blocking: allow the editor (Node.js) in private networks.</p>{n > first ? <p>{n - first} file{n - first > 1 ? "s" : ""} arrived.</p> : null}</> : <p className="dim">Opening…</p>}<div className="end"><button className="primary" onClick={close}>Done</button></div></Box>;
}

export function Make() {
  const start = useStore((s) => s.making), p = useStore((s) => s.project!), [l, setL] = useState<Maker[] | null>(null), [pick, setPick] = useState(0), [prompt, setPrompt] = useState(start?.prompt ?? ""), [seconds, setSeconds] = useState(5), [model, setModel] = useState(""), [from, setFrom] = useState(""), m = l?.[pick];
  useEffect(() => { void attempt(api<Maker[]>("/makers")).then((r) => setL(r ?? [])); }, []);
  const go = async () => { if (!m) return; const { shot, card } = start ?? {}; close(); notify("It is being made. You can go on working"); const a = await attempt(api<{ id: string; name: string }>(`/projects/${p.id}/make`, { by: m.id, kind: m.kind, prompt, seconds, model, from: from || undefined })); if (!a) return; if (shot) void edit([{ type: "shot", id: shot, patch: { assetId: a.id, srcIn: 0 } }], "Footage for a shot"); if (card) void edit([{ type: "card", id: "n_" + a.id, patch: { kind: "media", assetId: a.id, x: Math.round(card.x), y: Math.round(card.y) } }], "Put it on the board"); notify(`“${a.name}” is in Media`); };
  return <Box title="Make a clip or music with AI">{l?.length ? <><label className="line"><span>With</span><select value={pick} onChange={(e) => setPick(+e.target.value)}>{l.map((x, i) => <option key={i} value={i}>{x.name}, {x.kind}</option>)}</select></label>
    <textarea autoFocus rows={5} aria-label="Describe it" placeholder={m?.kind === "music" ? "Calm piano with soft drums, hopeful, no singing" : "What happens, how the camera moves, the light"} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
    <label className="line"><span>Seconds</span><input type="number" min={4} max={m?.kind === "music" ? 180 : 10} value={seconds} onChange={(e) => setSeconds(+e.target.value)} /></label>
    {m?.kind === "video" ? <label className="line"><span>Start from</span><select value={from} onChange={(e) => setFrom(e.target.value)}><option value="">The description only</option>{p.assets.filter((a) => a.kind === "image" && !a.role).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label> : null}
    {m?.id === "fal" ? <label className="line"><span>Model</span><input value={model} placeholder={m.model} spellCheck={false} onChange={(e) => setModel(e.target.value)} /></label> : null}
    <p className="dim">This costs money: {m?.name} bills it to your key, at the price on their website. Do not make videos of real people without their consent.</p>
    <div className="end"><button onClick={close}>Cancel</button><button className="primary" disabled={!prompt.trim()} onClick={() => void go()}>Make it, billed to my key</button></div></>
    : l ? <><p className="dim">Add a Google Gemini or fal.ai key in Settings. Each clip is billed by them to your key; the editor adds nothing.</p><div className="end"><button className="primary" onClick={() => set({ dialog: "settings" })}>Open Settings</button></div></> : <p className="dim">Loading…</p>}</Box>;
}

const TO = { youtube: "YouTube", tiktok: "TikTok", instagram: "Instagram", facebook: "Facebook", linkedin: "LinkedIn", x: "X", threads: "Threads", pinterest: "Pinterest", bluesky: "Bluesky" };
const SITES: Record<string, string> = { YouTube: "https://studio.youtube.com", TikTok: "https://www.tiktok.com/upload", Instagram: "https://www.instagram.com", Facebook: "https://www.facebook.com/reels/create", LinkedIn: "https://www.linkedin.com/feed/", X: "https://x.com/compose/post" };
export function Post() {
  const p = useStore((s) => s.project!), all = useStore((s) => s.exports), files = all.filter((x) => x.status === "done" && /\.mp4$/i.test(x.name)), have = useStore((s) => !!(s.config?.settings.have as Record<string, boolean> | undefined)?.uploadpost), [name, setName] = useState(files[0]?.name ?? ""), [title, setTitle] = useState(p.name), [text, setText] = useState(""), [to, setTo] = useState<string[]>([]), [user, setUser] = useState(localStorage.getItem("postAs") ?? ""), [sure, setSure] = useState(false), [busy, setBusy] = useState(false);
  if (!files.length) return <Box title="Post the video"><p className="dim">Export the video as MP4 first.</p><div className="end"><button className="primary" onClick={() => set({ dialog: null, workspace: "deliver" })}>Go to Deliver</button></div></Box>;
  return <Box title="Post the video"><label className="line"><span>File</span><select value={name} onChange={(e) => setName(e.target.value)}>{files.map((x) => <option key={x.name}>{x.name}</option>)}</select></label>
    <label>Title<input value={title} maxLength={2200} onChange={(e) => { setTitle(e.target.value); setSure(false); }} /></label><label>Description<textarea rows={4} value={text} onChange={(e) => { setText(e.target.value); setSure(false); }} /></label>
    {have ? <><div className="chips">{Object.entries(TO).map(([k, l]) => <button key={k} aria-pressed={to.includes(k)} onClick={() => { setTo(to.includes(k) ? to.filter((x) => x !== k) : [...to, k]); setSure(false); }}>{l}</button>)}</div><label className="line"><span>Profile</span><input value={user} placeholder="Your profile name in Upload-Post" onChange={(e) => { setUser(e.target.value); setSure(false); }} /></label>
      {sure ? <p><b>This becomes public.</b> “{title}” goes to {to.map((k) => TO[k as "x"]).join(", ")} as {user}, through upload-post.com.</p> : null}
      <div className="end"><button onClick={close}>Cancel</button>{sure ? <button className="primary" disabled={busy} onClick={async () => { setBusy(true); localStorage.setItem("postAs", user); const r = await attempt(api<{ id: string }>(`/projects/${p.id}/post`, { name, title, text, to, user })); setBusy(false); if (r) { close(); notify("Handed over to Upload-Post. It shows there when it is public"); } }}>{busy ? "Sending…" : "Yes, post it"}</button> : <button className="primary" disabled={!to.length || !user.trim() || !title.trim()} onClick={() => setSure(true)}>Post…</button>}</div></>
      : <><p className="dim">Open the site, choose the file there and paste the text. With an Upload-Post key in Settings the editor can post to several places at once.</p><div className="chips">{Object.entries(SITES).map(([l, u]) => <a key={l} className="btn" href={u} target="_blank" rel="noreferrer" onClick={() => { void navigator.clipboard?.writeText(`${title}\n\n${text}`.trim()).then(() => notify("Title and description are copied")); void attempt(api(`/projects/${p.id}/reveal`, { name })); }}>{l}</a>)}</div><div className="end"><button onClick={close}>Close</button></div></>}</Box>;
}

export function Shortcuts() {
  const [q, setQ] = useState(""), [on, setOn] = useState<string | null>(null), [, again] = useState(0), l = COMMANDS.filter((c) => `${c.menu} ${c.label}`.toLowerCase().includes(q.toLowerCase()) && (q || keyNow(c)));
  useEffect(() => {
    if (!on) return;
    const f = (e: KeyboardEvent) => {
      e.preventDefault(); e.stopImmediatePropagation();
      if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return;
      if (e.key === "Escape") return setOn(null);
      const k = e.key === "Backspace" || e.key === "Delete" ? "" : comboOf(e).replace(/(^|\+)([a-z])/g, (_, x, y) => x + y.toUpperCase()), had = k && COMMANDS.find((c) => c.id !== on && keyNow(c)?.toLowerCase() === k.toLowerCase());
      if (had) { setKey(had.id, ""); notify(`“${had.label}” had this key and has none now`); }
      setKey(on, k); setOn(null); again((n) => n + 1);
    };
    addEventListener("keydown", f, true);
    return () => removeEventListener("keydown", f, true);
  }, [on]);
  return <Box title="Change shortcuts" wide><p className="dim">Click a key, then press the new one. Backspace removes it.</p><input placeholder="Search all commands" aria-label="Search all commands" value={q} onChange={(e) => setQ(e.target.value)} />
    <div className="keyedit">{l.map((c) => <div key={c.id}><span>{c.label}<small className="dim"> {c.menu}</small></span><button className={on === c.id ? "on" : ""} onClick={() => setOn(c.id)}>{on === c.id ? "Press a key…" : keyNow(c) || <Pencil />}</button></div>)}</div>
    <div className="end"><button onClick={() => { localStorage.removeItem("keys"); again((n) => n + 1); }}>All back to normal</button><button className="primary" onClick={close}>Done</button></div></Box>;
}

export function Site() {
  const [url, setUrl] = useState(""), [want, setWant] = useState("a 20 second launch video"), [busy, setBusy] = useState(false);
  const go = async (then: "board" | "agents") => { setBusy(true); const r = await working("Looking at the page…", api<{ title: string; pictures: unknown[] }>(`/projects/${pid()}/site`, { url })); setBusy(false); if (!r) return; set({ dialog: null, ...(then === "board" ? { workspace: "board" as const } : { compose: `Make ${want.trim() || "a short video"} about ${r.title} (${url.trim()}). Its pictures and words are on the board. Use only what the page really says.` }) }); notify(`${r.pictures.length} pictures and the texts of the page are on the board`); };
  return <Box title="Video from a website"><form onSubmit={(e) => { e.preventDefault(); void go("agents"); }}><label>Address<input autoFocus value={url} placeholder="yoursite.com/product" spellCheck={false} onChange={(e) => setUrl(e.target.value)} /></label><label>What it should become<input value={want} onChange={(e) => setWant(e.target.value)} /></label>
    <p className="dim">The editor opens the page in a hidden browser on this computer, takes pictures of its parts and reads its texts. Use pages that are yours, or that you may show.</p>
    <div className="end"><button type="button" onClick={close}>Cancel</button><button type="button" disabled={busy || !url.trim()} onClick={() => void go("board")}>Only onto the board</button><button className="primary" disabled={busy || !url.trim()}>{busy ? "Looking…" : "Prepare the request"}</button></div></form></Box>;
}
