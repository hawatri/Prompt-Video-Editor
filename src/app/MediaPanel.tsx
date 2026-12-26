/** @jsxImportSource #ui */
import { AudioLines, Film, Image, Plus, Replace, RotateCw, Scissors, Star, Upload, Video } from "lucide-react";
import { useState } from "react";
import type { Asset } from "../../shared/model.ts";
import { isDub } from "../../shared/dub.ts";
import { AimPick } from "./Mention.tsx";
import { run } from "./commands.ts";
import { addAsset } from "./actions.ts";
import { isMedia } from "../../shared/model.ts";
import { Source } from "./Source.tsx";
import { set, api, attempt, chooseFiles, edit, useStore } from "./store.ts";

const words = (a: Asset) => a.status === "processing" ? "Preparing preview…" : a.status === "error" ? (a.error?.startsWith("The file is missing") ? a.error : "This file could not be prepared") : a.transcriptStatus === "queued" ? "Waiting to transcribe" : a.transcriptStatus === "running" ? "Transcribing…"
  : a.transcriptStatus === "error" ? "Transcription failed" : a.transcript ? (a.transcript.words.length ? "Transcribed" : "No speech found") : a.bpm ? `${a.bpm} bpm` : "";

export function MediaPanel() {
  const p = useStore((s) => s.project!), uploads = useStore((s) => s.uploads);
  const open = useStore((s) => s.source), marks = useStore((s) => s.marks), src = p.assets.find((a) => a.id === open && a.status === "ready");
  const one = useStore((s) => (s.selection.length === 1 ? s.project!.clips.find((c) => c.id === s.selection[0]) : undefined));
  const fits = (a: Asset) => !!one && one.assetId !== a.id && a.status === "ready" && !a.role && (one.kind === "audio" ? a.hasAudio : (isMedia(one) || one.kind === "image" || one.kind === "nest") && a.kind !== "audio");
  const [q, setQ] = useState(""), [kind, setKind] = useState("all");
  const list = p.assets.filter((a) => !isDub(a) && (kind === "all" || a.kind === kind) && a.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="media">
      {src ? <Source key={src.id} a={src} /> : null}
      <div className="row2"><button onClick={() => chooseFiles()}><Upload />Import files</button>{p.still ? null : <button title="Screen, camera and microphone" onClick={() => run("recordAll")}><Video />Record</button>}</div>
      {p.assets.length > 3 ? <><input aria-label="Search media" placeholder="Search media" value={q} onChange={(e) => setQ(e.target.value)} /><div className="chips">{["all", "video", "audio", "image"].map((k) => <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{k[0].toUpperCase() + k.slice(1)}</button>)}</div></> : null}
      {uploads.map((u) => <div key={u.name} className="asset"><span>{u.name}</span><progress value={u.progress} /></div>)}
      {list.map((a) => (
        <div key={a.id} data-asset={a.id} className="asset" draggable onDragStart={(e) => { e.dataTransfer.setData("text/asset", a.id); e.dataTransfer.effectAllowed = "copy"; }} onDoubleClick={() => addAsset(a)}>
          <div className="thumb" style={a.kind === "image" ? { backgroundImage: `url(/media/${p.id}/${a.file})` } : a.proxy ? { backgroundImage: `url(/media/${p.id}/${a.id}.strip.jpg)`, backgroundSize: "auto 100%" } : undefined}>
            {a.kind === "audio" ? <AudioLines /> : a.kind === "video" && !a.proxy ? <Film /> : a.kind === "image" ? null : null}{a.kind === "image" ? <Image className="tiny" /> : null}
          </div>
          <div><b title={a.name}>{a.role ? <em className="ref">Reference</em> : null}{a.name}</b>
            <small className={a.status === "error" ? "bad" : ""} title={a.error}>{[a.duration ? (marks[a.id] ? `${(marks[a.id][1] - marks[a.id][0]).toFixed(1)}s of ${a.duration.toFixed(1)}s` : `${a.duration.toFixed(1)}s`) : "", words(a)].filter(Boolean).join(" · ")}</small>
            {a.role ? <AimPick a={a} /> : null}
            {a.hasAudio && a.status === "ready" && a.transcriptStatus !== "queued" && a.transcriptStatus !== "running" ? <select aria-label={`Transcribe ${a.name}`} value="" onChange={(e) => attempt(api(`/projects/${p.id}/transcribe/${a.id}`, { language: e.target.value === "auto" ? "" : e.target.value }))}>
              <option value="" disabled>{a.transcript ? "Transcribe again" : "Transcribe"}</option><option value="auto">Detect language</option><option value="en">English</option><option value="hi">Hindi</option><option value="es">Spanish</option></select> : null}
          </div>
          <span className="pair">{a.status === "error" ? <button className="icon" aria-label={`Prepare ${a.name} again`} title={`Try again. ${a.error ?? ""}`} onClick={() => attempt(api(`/projects/${p.id}/retry/${a.id}`, {}))}><RotateCw /></button> : null}{fits(a) ? <button className="icon" aria-label={`Replace the selected clip with ${a.name}`} title="Replace the selected clip with this, keeping its length and effects" onClick={() => edit([{ type: "replace", id: one!.id, assetId: a.id, srcIn: marks[a.id]?.[0] }], `Replace with ${a.name}`)}><Replace /></button> : null}{a.kind !== "image" && a.status === "ready" && !a.role ? <button className={`icon${open === a.id ? " on" : ""}`} aria-label={`Look at ${a.name} and choose a part`} title="Look at it and choose the part to use" onClick={() => set({ source: open === a.id ? null : a.id })}><Scissors /></button> : null}{a.kind !== "audio" ? <button className={`icon${a.role ? " on" : ""}`} aria-pressed={!!a.role} aria-label={`Use ${a.name} as a style reference`} title={a.role ? "Stop using as style reference" : "Use as style reference"} onClick={() => edit([{ type: "assetRole", id: a.id, role: a.role ? null : "reference" }], a.role ? "Use as clip" : "Use as reference")}><Star /></button> : null}
          <button className="icon" aria-label={`Add ${a.name} to the timeline`} title="Add to the timeline" onClick={() => addAsset(a)}><Plus /></button></span>
        </div>
      ))}
      {!p.assets.length && !uploads.length ? <p className="dim">Files from the same drive are linked into the project folder, so they take no extra space. Nothing is uploaded anywhere, except the frames and transcripts an agent looks at, which go to the AI you chose in Settings.</p> : null}
    </div>
  );
}
