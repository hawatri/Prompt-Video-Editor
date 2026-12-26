/** @jsxImportSource #ui */
// Which AI edits, and the owner's own keys. Keys go to this computer's settings file and never come back.
import { LANGS, lang } from "./ui/lang.ts";
import { Check, LoaderCircle, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { Taste } from "./Taste.tsx";
import { api, attempt, loadConfig, notify, saveConfig, set, useStore } from "./store.ts";

const PROVIDERS: [string, string][] = [["anthropic", "Anthropic (Claude)"], ["openai", "OpenAI"], ["openrouter", "OpenRouter"], ["google", "Google Gemini"], ["custom", "Other, or a local model"]];
const NAMES: Record<string, string> = { api: "Your own API key", opus: "Opus, best", sonnet: "Sonnet, faster", haiku: "Haiku, tweaks" };

/** Paste, save, forget: the field empties itself and only says that a key exists. */
function KeyField({ id, label, note }: { id: string; label: string; note?: string }) {
  const have = useStore((s) => !!(s.config?.settings.have as Record<string, boolean> | undefined)?.[id]);
  const [v, setV] = useState(""), [busy, setBusy] = useState(false);
  const save = async (key: string) => { setBusy(true); if (await saveConfig({ keys: { [id]: key } })) { setV(""); notify(key ? "Key saved on this computer" : "Key removed"); } setBusy(false); };
  return <form className="keyrow" onSubmit={(e) => { e.preventDefault(); if (v.trim()) void save(v.trim()); }}>
    <label><span>{label}{have ? <em><Check />Saved</em> : null}</span><input type="password" autoComplete="off" spellCheck={false} placeholder={have ? "Paste a new key to replace it" : "Paste your key"} value={v} onChange={(e) => setV(e.target.value)} /></label>
    {v.trim() ? <button className="primary" disabled={busy}>Save</button> : have ? <button type="button" disabled={busy} onClick={() => save("")}>Remove</button> : null}
    {note ? <small>{note}</small> : null}</form>;
}

/** The model of the chosen AI. Short lists are a menu, long ones a searchable field. */
export function ModelPick() {
  const c = useStore((s) => s.config), id = c?.settings.engine ?? "claude", e = c?.engines.find((x) => x.id === id), have = JSON.stringify(c?.settings.have), provider = c?.settings.provider;
  const [mine, setMine] = useState<string[]>([]), now = c?.settings.models[id] ?? "", [text, setText] = useState(now);
  useEffect(() => setText(now), [now, id]);
  useEffect(() => { if (id === "api" && e?.ready) void api<string[]>("/models").then(setMine, () => setMine([])); }, [id, e?.ready, have, provider]);
  if (!c || !e) return null;
  const list = id === "api" ? mine : e.models, save = (v: string) => void saveConfig({ models: { [id]: v } });
  if (list.length <= 14) return <select aria-label="Model" title={`Model for ${NAMES[id] ?? e.name}`} value={now || e.def} onChange={(x) => save(x.target.value)}>
    {e.def ? null : <option value="">Default model</option>}{[...new Set([...list, ...(now ? [now] : [])])].map((m) => <option key={m} value={m}>{NAMES[m] ?? m}</option>)}</select>;
  return <><input aria-label="Model" title="Type to search the models" list="models" placeholder="Default model" value={text} onChange={(x) => { setText(x.target.value); if (list.includes(x.target.value)) save(x.target.value); }} onBlur={() => { if (text !== now) save(text.trim()); }} />
    <datalist id="models">{list.map((m) => <option key={m} value={m} />)}</datalist></>;
}

function Engines() {
  const c = useStore((s) => s.config)!, on = c.settings.engine, [busy, setBusy] = useState(false), [base, setBase] = useState(c.settings.customBase);
  return <>
    <div className="engines" role="radiogroup" aria-label="Which AI edits">{c.engines.map((e) => <label key={e.id} className={`engine${on === e.id ? " on" : ""}${e.ready ? "" : " off"}`}>
      <input type="radio" name="engine" checked={on === e.id} disabled={!e.ready && e.id !== "api"} onChange={() => void saveConfig({ engine: e.id })} />
      <b>{NAMES[e.id] ?? e.name}</b><small>{e.note}</small></label>)}</div>
    {on === "api" ? <div className="own">
      <label className="line"><span>Provider</span><select value={c.settings.provider} onChange={(e) => void saveConfig({ provider: e.target.value })}>{PROVIDERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      {c.settings.provider === "custom" ? <label className="line"><span>Address</span><input value={base} spellCheck={false} onChange={(e) => setBase(e.target.value)} onBlur={() => base !== c.settings.customBase && void saveConfig({ customBase: base })} /></label> : null}
      <KeyField key={c.settings.provider} id={c.settings.provider} label="Key" note={c.settings.provider === "custom" ? "Any service that speaks the OpenAI format. Local models such as Ollama need no key." : "Billed by the provider for what the agents use."} /></div> : null}
    {on ? <label className="line"><span>Model</span><ModelPick /></label> : null}
    <button className="quiet" disabled={busy} onClick={async () => { setBusy(true); await loadConfig(true); setBusy(false); }}>{busy ? <LoaderCircle className="spin" /> : <RefreshCw />}Check this computer again</button>
  </>;
}

/** Shown once, before the first edit. */
export function Welcome() {
  const c = useStore((s) => s.config)!, best = c.engines.find((e) => e.ready)?.id;
  const [ok, setOk] = useState(false);
  useEffect(() => { if (best && !c.settings.engine) void saveConfig({ engine: best }); }, []);
  const e = c.engines.find((x) => x.id === c.settings.engine);
  return ok ? null : <div className="veil"><div className="dialog mid" role="dialog" aria-modal="true" aria-label="Which AI should edit?"><h2>Which AI should edit?</h2>
    <p className="dim">The agents use the AI you pick here. You can change it any time in File, Settings.</p>
    <Engines />
    <div className="end"><button className="primary" disabled={!e?.ready} onClick={() => { void saveConfig({ asked: true }); setOk(true); set({ welcome: false }); }}>Start editing</button></div></div></div>;
}

/** Models that run on this computer. */
function Models() {
  const [l, setL] = useState<{ id: string; label: string; mb: number; license: string; ready: boolean }[]>([]), [busy, setBusy] = useState(""), load = () => attempt(api<typeof l>("/models/local")).then((r) => r && setL(r));
  useEffect(() => { void load(); }, []);
  return <section><h3>Models on this computer</h3>{l.map((m) => <div key={m.id} className="keyrow"><span>{m.label}<small className="dim"> {m.mb} MB, {m.license}</small></span>{m.ready ? <em><Check />Installed</em> : <button disabled={!!busy} onClick={async () => { setBusy(m.id); await attempt(api(`/models/local/${m.id}`, {})); setBusy(""); void load(); }}>{busy === m.id ? "Downloading…" : "Install"}</button>}</div>)}</section>;
}
/** The door for the person's own AI programs. */
function Guests() {
  const g = useStore((s) => s.config!.settings.guests), url = `${location.origin}/mcp/guest/${g.key}`, copy = (t: string) => void navigator.clipboard?.writeText(t).then(() => notify("Copied"));
  const lines: [string, string][] = [["Claude Code", `claude mcp add --transport http video-editor ${url}`], ["Codex", `codex mcp add video-editor --url ${url}`], ["Other programs", url]];
  return <section><h3>Your own AI programs</h3><label className="check"><input type="checkbox" checked={g.on} onChange={(e) => void saveConfig({ guests: e.target.checked })} />Let my own AI work in the editor</label>
    {g.on ? <><p className="dim">Run one of these once. The program can then open your projects, edit and export; you see its cursor and can undo what it did. Only programs on this computer can connect, and only with this key.</p>{lines.map(([l, t]) => <div key={l} className="copyline"><b>{l}</b><code>{t}</code><button onClick={() => copy(t)}>Copy</button></div>)}<button className="quiet" onClick={() => void saveConfig({ guests: "new" })}>Make a new key</button></> : <p className="dim">For Claude Code, Codex and other programs that speak MCP. Off, nothing can connect.</p>}</section>;
}

export default function SettingsDialog() {
  const c = useStore((s) => s.config);
  useEffect(() => { void loadConfig(); }, []);
  return <div className="dialog mid" role="dialog" aria-label="Settings"><h2>Settings</h2>{c ? <>
    <section><h3>AI for editing</h3><Engines /></section>
    <Taste />
    <section><h3>Pictures by AI</h3><p className="dim">{c.makers.length ? `Ready: ${c.makers.map((m) => m.name).join(", ")}.` : "Sign in to Codex, or add an OpenAI or Google key."}</p>
      {c.settings.engine === "api" && c.settings.provider === "openai" ? null : <KeyField id="openai" label="OpenAI" />}{c.settings.engine === "api" && c.settings.provider === "google" ? null : <KeyField id="google" label="Google Gemini" />}</section>
    <section><h3>Stock footage and sounds</h3><p className="dim">Works without keys from Wikimedia Commons. These free keys open much larger libraries.</p>
      <KeyField id="pexels" label="Pexels" note="Free at pexels.com/api" /><KeyField id="pixabay" label="Pixabay" note="Free at pixabay.com/api/docs" /><KeyField id="freesound" label="Freesound" note="Free at freesound.org/apiv2/apply" /></section>
    <section><h3>Video and music by AI, posting</h3><p className="dim">Only used when you press the button for it. Each service bills your key.</p><KeyField id="fal" label="fal.ai" note="Video and music models, fal.ai/dashboard/keys" /><KeyField id="uploadpost" label="Upload-Post" note="Posts to several places, upload-post.com" /></section>
    <Models />
    <section><h3>Names and terms</h3><p className="dim">Words that speech recognition should know in every project, separated by commas.</p><textarea rows={2} aria-label="Names and terms" defaultValue={c.settings.terms.join(", ")} onBlur={(e) => void saveConfig({ terms: e.target.value.split(/[,\n]/) })} /></section>
    <Guests />
    <section><h3>This device</h3><label className="line"><span>Language</span><select value={lang} onChange={(e) => { localStorage.setItem("lang", e.target.value); location.reload(); }}>{Object.entries(LANGS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label><label className="line"><span>Light mode</span><select value={c.settings.light} onChange={(e) => void attempt(saveConfig({ light: e.target.value }))}><option value="auto">Automatic</option><option value="on">Always on</option><option value="off">Off</option></select></label>
      <p className="dim">Light mode only plays finished video and never draws layers live, for phones and older laptops.</p></section></> : <p className="dim">Loading…</p>}</div>;
}
