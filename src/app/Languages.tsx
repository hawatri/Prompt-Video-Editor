/** @jsxImportSource #ui */
// Captions in other languages, and a synthetic voice that speaks them.
import { LoaderCircle, Play, Square } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { DubReport } from "../../server/dub.ts";
import type { Voice } from "../../server/voices.ts";
import { type Project, projectDuration, uid } from "../../shared/model.ts";
import type { Op } from "../../shared/ops.ts";
import { dubState } from "../../shared/dub.ts";
import { LANGUAGES, isRtl, langName, sameLang } from "../../shared/scripts.ts";
import { type Task, languagesOf, showLanguage, spokenLang, toTranslate, units } from "../../shared/translate.ts";
import { api, attempt, edit, get, goInside, notify, seek, set, timecode, useStore, working } from "./store.ts";

const close = () => set({ dialog: null });
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const root = () => useStore((s) => s.root ?? s.project!);
const remembered = (k: string, d: string) => localStorage.getItem(k) ?? d;

type Row = { key: string; at: number; src: string; t: string; why?: Task["why"]; assetId: string; from: number; to: number };
/** Every phrase on the timeline with its translation, and the ones that still wait for one. */
function rows(p: Project, lang: string): Row[] {
  const todo = toTranslate(p, lang), out = new Map<string, Row>();
  for (const u of units(p, lang).units) if (!u.seg.own) { const key = `${u.assetId}:${u.seg.from}-${u.seg.to}`; if (!out.has(key)) out.set(key, { key, at: u.from, src: u.seg.src, t: u.seg.t, assetId: u.assetId, from: u.seg.from, to: u.seg.to }); }
  for (const t of todo) out.set(t.id, { key: t.id, at: t.at * p.fps, src: t.src, t: t.why === "changed" ? t.was! : "", why: t.why, assetId: t.assetId, from: t.from, to: t.to });
  return [...out.values()].sort((a, b) => a.at - b.at);
}
function Phrase({ r, lang, fps }: { r: Row; lang: string; fps: number }) {
  const [t, setT] = useState(r.t);
  useEffect(() => setT(r.t), [r.t, r.key]);
  const save = () => { const v = t.trim(); if (!v) return setT(r.t); if (v !== r.t) void edit([{ type: "translate", assetId: r.assetId, lang, segs: [{ from: r.from, to: r.to, t: v }] }], `Translate to ${langName(lang)}`); };
  const keep = () => void edit([{ type: "translate", assetId: r.assetId, lang, segs: [{ from: r.from, to: r.to, t: r.t }] }], "Keep translation");
  return <li><button className="quiet" title="Go there" onClick={() => { if (get().inside.length) goInside([]); seek(r.at); }}><time>{timecode(r.at, fps)}</time></button>
    <label><span>{r.src}{r.why ? <em>{{ new: "To translate", changed: "Words were corrected", cut: "Phrase was cut" }[r.why]}</em> : null}{r.why === "changed" ? <button className="link" title="The translation is still right" onClick={(e) => { e.preventDefault(); keep(); }}>Keep it</button> : null}</span>
      <textarea rows={Math.max(1, Math.ceil(t.length / 52))} dir={isRtl(t) ? "rtl" : undefined} lang={lang} value={t} onChange={(e) => setT(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.currentTarget.blur(); } }} /></label></li>;
}
export function TranslateDialog() {
  const p = root(), spoken = spokenLang(p), have = languagesOf(p), busy = useStore((s) => s.runs.some((r) => r.status === "running" && r.role === "Translator"));
  const list = useMemo(() => [...new Set([...have, ...LANGUAGES])].filter((l) => !sameLang(spoken, l)).sort((a, b) => langName(a).localeCompare(langName(b))), [have.join(), spoken]);
  const [lang, setLang] = useState(() => { const l = remembered("lang", ""); return have.includes(l) ? l : have[0] ?? (list.includes(l) ? l : list.includes("es") ? "es" : list[0]); });
  const [how, setHow] = useState<"under" | "replace" | "none">("under"), [starting, setStarting] = useState(false);
  const all = useMemo(() => rows(p, lang), [p, lang]), todo = all.filter((r) => r.why).length, shown = p.clips.some((c) => c.lang === lang && !c.disabled), done = all.length > 0 && !todo;
  const start = async () => {
    localStorage.setItem("lang", lang);
    setStarting(true);
    if (done) { if (get().inside.length) goInside([]); if ((await edit(showLanguage(p, lang, how === "replace" ? "replace" : "under", projectDuration(p), uid("c")), `Show ${langName(lang)} captions`)).length) close(); }
    else if (await attempt(api(`/projects/${p.id}/translate`, { lang, show: how }))) { close(); notify(`Translating ${many(todo, "phrase")} to ${langName(lang)}. The captions appear when they are ready`); }
    setStarting(false);
  };
  const forget = () => { if (get().inside.length) goInside([]); void edit(p.assets.filter((a) => a.translations?.[lang]).map((a): Op => ({ type: "translate", assetId: a.id, lang, segs: null })).concat(p.clips.filter((c) => c.lang === lang).map((c): Op => (p.clips.some((x) => x.kind === "captions" && !x.lang) ? { type: "delete", ids: [c.id] } : { type: "update", id: c.id, patch: { lang: "", name: "Captions" } }))), `Remove ${langName(lang)}`); };
  return <div className="dialog mid languages" role="dialog" aria-modal="true" aria-label="Translate captions"><h2>Translate captions</h2>
    <p className="dim">{all.length ? <>The AI you chose in Settings translates what is said{spoken ? ` in ${langName(spoken)}` : ""}. The captions keep following every cut.</> : "Nobody speaks on the timeline yet, or the speech is still being transcribed."}</p>
    <label className="line"><span>Language</span><select value={lang} onChange={(e) => setLang(e.target.value)}>{list.map((l) => <option key={l} value={l}>{langName(l)}{have.includes(l) ? " (translated)" : ""}</option>)}</select></label>
    {shown ? null : <label className="line"><span>Show them</span><select value={how} onChange={(e) => setHow(e.target.value as typeof how)}><option value="under">Below the captions there are</option><option value="replace">Instead of the captions there are</option>{done ? null : <option value="none">Not on screen, only for subtitle files or a dub</option>}</select></label>}
    {have.includes(lang) && all.length ? <section><h3>{langName(lang)}</h3><p className="dim">{many(all.length, "phrase")}{todo ? `, ${todo} to translate or update` : ", all translated"}. Change any of them here.</p>
      <ul className="phrases">{all.map((r) => <Phrase key={r.key} r={r} lang={lang} fps={p.fps} />)}</ul></section> : null}
    <div className="end">{have.includes(lang) ? <button onClick={forget}>Remove {langName(lang)}</button> : null}<button onClick={close}>Close</button>
      {done && shown ? null : <button className="primary" disabled={!all.length || starting || busy} onClick={() => void start()}>{starting || busy ? <LoaderCircle className="spin" /> : null}{busy ? "Translating…" : done ? "Show on screen" : `Translate ${many(todo, "phrase")}`}</button>}</div></div>;
}

type Info = { lang: string; phrases: number; missing: number; dubbed: boolean; voices: Voice[]; note: string };
export function DubDialog() {
  const p = root(), spoken = spokenLang(p), have = languagesOf(p), state = useMemo(() => dubState(p), [p]);
  const [lang, setLang] = useState(state?.lang ?? (have.includes(remembered("lang", "")) ? remembered("lang", "") : have[0] ?? "")), [voice, setVoice] = useState(remembered("voice", "")), [level, setLevel] = useState(() => Math.round((p.clips.find((c) => c.dubbed !== undefined)?.dubbed ?? 0.1) * 100));
  const [info, setInfo] = useState<Info | null>(null), [bad, setBad] = useState(""), [playing, setPlaying] = useState<"wait" | "on" | null>(null), sound = useRef<HTMLAudioElement | null>(null);
  useEffect(() => { let gone = false; setInfo(null); setBad(""); api<Info>(`/projects/${p.id}/dub?lang=${lang}`).then((x) => { if (!gone) setInfo(x); }, (e: Error) => { if (!gone) setBad(e.message); }); return () => { gone = true; }; }, [p.id, p.updatedAt, lang]);
  const hush = () => { sound.current?.pause(); sound.current = null; setPlaying(null); };
  useEffect(() => () => { sound.current?.pause(); sound.current = null; }, []);
  const mine = info?.voices.find((v) => v.id === voice) ?? info?.voices[0], groups = [["This computer", "computer"], ["Online", "online"]] as const;
  const listen = async () => {
    if (playing) return hush();
    setPlaying("wait");
    const r = await attempt(api<{ file: string }>(`/projects/${p.id}/voice`, { lang, voice: mine!.id }));
    if (!r) return setPlaying(null);
    const a = (sound.current = new Audio(`/api/voices/${r.file}`));
    a.onended = hush;
    setPlaying("on");
    void a.play().catch(hush);
  };
  const make = async () => {
    hush();
    localStorage.setItem("voice", mine!.id);
    if (lang) localStorage.setItem("lang", lang);
    close();
    const r = await working(`Speaking ${many(info!.phrases, "phrase")}…`, api<DubReport>(`/projects/${p.id}/dub`, { lang, voice: mine!.id, level: level / 100 }));
    if (r) notify([`${many(r.phrases, "phrase")} spoken by ${r.voice}`, r.late ? `${r.late} ${r.late > 1 ? "start" : "starts"} late, shorter text would help` : "", r.cut.length ? `${r.cut.length} did not fit before the end` : "", r.missing ? "some speech has no translation and stays silent" : ""].filter(Boolean).join(". "), r.cut.length > 0);
  };
  return <div className="dialog mid languages" role="dialog" aria-modal="true" aria-label="Dub the voice"><h2>Dub the voice</h2>
    <p className="dim">A synthetic voice speaks every phrase at its own moment, on a track of its own.</p>
    <label className="line"><span>Words</span><select value={lang} onChange={(e) => { hush(); setLang(e.target.value); }}><option value="">As spoken{spoken ? ` (${langName(spoken)})` : ""}</option>{have.map((l) => <option key={l} value={l}>{langName(l)}</option>)}</select></label>
    {have.length ? null : <p className="dim">For another language, <button className="link" onClick={() => set({ dialog: "translate" })}>translate the captions</button> first.</p>}
    {bad ? <p className="bad">{bad}</p> : !info ? <p className="dim"><LoaderCircle className="spin" /> Looking for voices…</p> : info.voices.length ? <>
      <div className="line voice"><span id="voice">Voice</span><div><select aria-labelledby="voice" value={mine!.id} onChange={(e) => { hush(); setVoice(e.target.value); }}>{groups.map(([title, from]) => { const l = info.voices.filter((v) => v.from === from); return l.length ? <optgroup key={from} label={title}>{l.map((v) => <option key={v.id} value={v.id}>{v.name}, {v.note}</option>)}</optgroup> : null; })}</select>
        <button disabled={!info.phrases || playing === "wait"} onClick={() => void listen()}>{playing === "wait" ? <LoaderCircle className="spin" /> : playing ? <Square /> : <Play />}{playing === "on" ? "Stop" : "Sample"}</button></div></div>
      <label className="line"><span>Original voice</span><div className="level"><input type="range" min={0} max={100} step={5} value={level} onChange={(e) => setLevel(+e.target.value)} /><output>{level ? `${level}%` : "Muted"}</output></div></label>
      {mine!.from === "online" ? <p className="dim">The text is sent to this service, and it may cost money.</p> : null}
    </> : <p className="bad">{info.note}</p>}
    {info && !info.phrases ? <p className="bad">{lang ? "Nothing on the timeline is translated to this language yet." : "Nobody speaks on the timeline yet, or the speech is still being transcribed."}</p> : info?.missing && info.phrases ? <p className="bad">Some of the speech has no translation. It would stay silent.</p> : null}
    {state?.wrong ? <p className="dim">The dub on the timeline no longer matches the edit. Making it again only speaks what changed.</p> : null}
    <p className="dim">Viewers should know it is not a real person: many platforms ask you to label synthetic voices.</p>
    <div className="end">{info?.dubbed ? <button onClick={async () => { if (await attempt(api(`/projects/${p.id}/undub`, {}))) close(); }}>Remove the dub</button> : null}<button onClick={close}>Close</button><button className="primary" disabled={!info?.phrases || !mine} onClick={() => void make()}>{info?.dubbed ? "Make the dub again" : "Make the dub"}</button></div></div>;
}
