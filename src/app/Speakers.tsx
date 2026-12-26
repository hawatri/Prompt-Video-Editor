/** @jsxImportSource #ui */
// Who is speaking: find the voices, name them, colour their captions, and let multicam cameras follow them.
import { LoaderCircle, Play } from "lucide-react";
import { useMemo, useState } from "react";
import { type Asset, allClips, speakerColor } from "../../shared/model.ts";
import type { Op } from "../../shared/ops.ts";
import { followSpeakers, voicesOn } from "../../shared/speakers.ts";
import { multicamAt } from "./Angles.tsx";
import { api, attempt, edit, getFrame, notify, player, seek, set, span, useStore } from "./store.ts";

type Found = { name: string; speakers: number; sure: number }[];
export default function SpeakersDialog() {
  const p = useStore((s) => s.project!), root = useStore((s) => s.root ?? s.project!), selection = useStore((s) => s.selection);
  const [busy, setBusy] = useState(false), [found, setFound] = useState<Found | null>(null), [count, setCount] = useState(0), [cams, setCams] = useState<Record<string, string>>({}), [least, setLeast] = useState(1.5);
  const voices = useMemo(() => voicesOn(p), [p]), caps = p.clips.filter((c) => c.kind === "captions"), cam = multicamAt(p, getFrame(), selection) ?? p.clips.find((c) => c.angles);
  const used = new Set(allClips(root.clips).map((c) => c.assetId)), files = root.assets.filter((a) => used.has(a.id) && a.transcript?.words.length), many = new Set(voices.map((v) => v.assetId)).size > 1;
  const find = async () => { setBusy(true); const r = await attempt(api<Found>(`/projects/${root.id}/speakers`, { count })); setBusy(false); if (r) setFound(r); };
  const change = (assetId: string, who: number, patch: { name?: string; color?: string }, label: string) => { const a = root.assets.find((x) => x.id === assetId) as Asset; void edit([{ type: "speakers", assetId, names: a.speakers!.map((s, i) => (i === who ? { ...s, ...patch } : s)) }], label); };
  const follow = async () => {
    const map = Object.fromEntries(Object.entries(cams).filter(([k, v]) => v && voices.some((x) => x.key === k))), ops: Op[] = followSpeakers(p, cam!.id, map, least);
    if (!ops.length) return notify("The cameras already follow the speakers");
    if ((await edit(ops, "Cameras follow the speaker")).length) { set({ dialog: null }); notify(`${ops.length} camera changes made. Undo takes them all back`); }
  };
  return <div className="dialog mid who" role="dialog" aria-modal="true" aria-label="Who is speaking"><h2>Who is speaking</h2>
    {files.length ? <>
      <p className="dim">Voices are compared on this computer. The result is a suggestion: similar voices can be taken for one. In the Transcript panel you can select words and say whose they are.</p>
      <div className="line"><label>People <select value={count} onChange={(e) => setCount(+e.target.value)}><option value={0}>Work it out</option>{[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
        <button className={voices.length ? "" : "primary"} disabled={busy} onClick={() => void find()}>{busy ? <><LoaderCircle className="spin" />Comparing voices…</> : voices.length ? "Find again" : "Find who is speaking"}</button></div>
      {found && !busy ? <p>{found.map((x) => `${found.length > 1 ? x.name + ": " : ""}${x.speakers === 1 ? "one voice" : `${x.speakers} voices${x.sure < 0.8 && !count ? ", not certain" : ""}`}`).join(". ")}.{found.some((x) => x.speakers === 1) && !count ? " If more people speak, choose how many and find again." : ""}</p> : null}
    </> : <p className="dim">There are no transcribed words on the timeline yet. Wait for “Transcribed” on your clip, then open this again.</p>}
    {voices.length ? <section><h3>Speakers</h3><ul>{voices.map((v) => <li key={v.key}>
      <input type="color" aria-label={`Colour of ${v.name}`} defaultValue={v.color} key={v.color} onBlur={(e) => { if (e.target.value !== v.color) change(v.assetId, v.who, { color: e.target.value }, "Speaker colour"); }} />
      <input aria-label="Name" key={v.name} defaultValue={v.name} maxLength={40} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} onBlur={(e) => { const name = e.target.value.trim(); if (name && name !== v.name) change(v.assetId, v.who, { name }, `Name ${name}`); else e.target.value = v.name; }} />
      <small className="dim">{span(v.seconds)}{many ? ` in ${root.assets.find((a) => a.id === v.assetId)?.name}` : ""}</small>
      <button className="icon" aria-label={`Play ${v.name}`} title="Go to where they first speak and play" onClick={() => { seek(v.first); player.current?.play(); }}><Play /></button></li>)}</ul>
      {caps.length ? <label className="check"><input type="checkbox" checked={caps.every((c) => c.speakerColors)} onChange={(e) => void edit([{ type: "updateMany", ids: caps.map((c) => c.id), patch: { speakerColors: e.target.checked } }], "Colour captions by speaker")} />Colour the captions by speaker</label> : null}
    </section> : null}
    {voices.length && cam ? <section><h3>Switch cameras to who is speaking</h3>
      {voices.map((v) => <label key={v.key} className="line"><span><i style={{ background: speakerColor(root.assets.find((a) => a.id === v.assetId), v.who) }} />{v.name}</span><select value={cams[v.key] ?? ""} onChange={(e) => setCams({ ...cams, [v.key]: e.target.value })}><option value="">Leave as it is</option>{cam.angles!.map((g, i) => <option key={g.assetId} value={g.assetId}>{i + 1}. {p.assets.find((a) => a.id === g.assetId)?.name}</option>)}</select></label>)}
      <label className="line"><span>Shortest shot, seconds</span><input type="number" min={0.3} max={20} step={0.1} value={least} onChange={(e) => setLeast(Math.max(0.3, Math.min(20, +e.target.value || 1.5)))} /></label>
      <button disabled={!voices.some((v) => cams[v.key])} title="Choose a camera for at least one speaker" onClick={() => void follow()}>Switch cameras</button></section> : null}
    <div className="end"><button className={voices.length ? "primary" : ""} onClick={() => set({ dialog: null })}>Close</button></div></div>;
}
