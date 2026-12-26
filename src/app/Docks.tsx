/** @jsxImportSource #ui */
import { useEffect, useMemo, useRef, useState } from "react";
import { langName } from "../../shared/scripts.ts";
import { languagesOf } from "../../shared/translate.ts";
import { type RGB, type Track, clipEnd, fadeAt, isMedia, trackSilent, valueAt } from "../../shared/model.ts";
import type { Op } from "../../shared/ops.ts";
import { ADJUST, Slider } from "./Inspector.tsx";
import { Deep } from "./Extras.tsx";
import { run } from "./commands.ts";
import { peaksOf } from "./TimelinePanel.tsx";
import { type Export, api, attempt, edit, get, getFrame, preview, saveExport, shown, span, useFrame, useStore } from "./store.ts";
import { Folder, Mic, X } from "lucide-react";

/* ---------- colour page ---------- */
const toXY = ([r, g, b]: RGB) => ({ x: r - (g + b) / 2, y: ((g - b) * Math.sqrt(3)) / 2 });
const toRGB = (x: number, y: number, m: number): RGB => [m + x * 0.667, m - x * 0.333 + y * 0.577, m - x * 0.333 - y * 0.577].map((v) => +Math.max(-1, Math.min(1, v)).toFixed(3)) as RGB;

function Wheel({ label, value, onLive, onSet }: { label: string; value: RGB; onLive: (v: RGB) => void; onSet: (v: RGB) => void }) {
  const [live, setLive] = useState<RGB | null>(null), ref = useRef<HTMLDivElement>(null);
  const v = live ?? value, m = (v[0] + v[1] + v[2]) / 3, { x, y } = toXY(v);
  const move = (n: RGB) => { setLive(n); onLive(n); };
  return <div className="wheel"><span>{label}</span>
    <div className="disc" ref={ref} role="img" aria-label={`${label} colour`} onDoubleClick={() => onSet([0, 0, 0])} onPointerDown={(e) => {
      const r = ref.current!.getBoundingClientRect(), x0 = e.clientX, y0 = e.clientY;
      let last: RGB = v;
      const mv = (ev: PointerEvent) => { const fine = ev.shiftKey ? 0.25 : 1; last = toRGB(x + ((ev.clientX - x0) / r.width) * fine, y - ((ev.clientY - y0) / r.height) * fine, m); move(last); };
      const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); if (last !== v) onSet(last); setLive(null); };
      addEventListener("pointermove", mv); addEventListener("pointerup", up);
    }}><i style={{ left: `${50 + Math.max(-0.5, Math.min(0.5, x)) * 100}%`, top: `${50 - Math.max(-0.5, Math.min(0.5, y)) * 100}%` }} /></div>
    <input type="range" aria-label={`${label} level`} min={-100} max={100} value={Math.round(m * 100)} onChange={(e) => move(toRGB(x, y, +e.target.value / 100))} onPointerUp={() => { if (live) { onSet(live); setLive(null); } }} onKeyUp={() => { if (live) { onSet(live); setLive(null); } }} />
    <output>{v.map((n) => n.toFixed(2)).join("  ")}</output></div>;
}

export function ColourDock() {
  const p = useStore(shown), selection = useStore((s) => s.selection), f = useFrame();
  const picked = p.clips.filter((c) => selection.includes(c.id) && c.kind !== "audio");
  const under = [...p.tracks].reverse().filter((t) => t.kind === "visual" && !t.hidden).map((t) => p.clips.find((c) => c.trackId === t.id && ["video", "image", "adjust"].includes(c.kind) && f >= c.start && f < clipEnd(c))).find(Boolean);
  const cs = picked.length ? picked : under ? [under] : [], c = cs[0];
  const ops = (patch: object): Op[] => [{ type: "updateMany", ids: cs.map((x) => x.id), patch }];
  return <div className="dock colourdock">
    {c ? <><div className="wheels">{([["lift", "Shadows"], ["gamma", "Midtones"], ["gain", "Highlights"]] as const).map(([k, label]) => <Wheel key={k} label={label} value={c[k] ?? [0, 0, 0]} onLive={(v) => preview(ops({ [k]: v }))} onSet={(v) => void edit(ops({ [k]: v }), label)} />)}</div>
      <div className="adjusts"><p className="dim">{cs.length > 1 ? `${cs.length} clips` : c.text?.split("\n")[0] || c.name}{picked.length ? "" : " (under the playhead)"}</p><ADJUST clips={cs} compact /></div><div className="adjusts deep"><Deep clips={cs} /></div></>
      : <p className="dim pad">Move the playhead over a clip, or select one, to grade it.</p>}
    <Scopes />
  </div>;
}

const MODES = ["Waveform", "Parade", "Vectorscope", "Histogram"] as const;
/** Reads the graded picture from the preview: the video frames plus the filters on top of them. */
function Scopes() {
  const ref = useRef<HTMLCanvasElement>(null), [mode, setMode] = useState<(typeof MODES)[number]>("Waveform");
  useEffect(() => {
    const src = Object.assign(document.createElement("canvas"), { width: 160, height: 160 }), g = src.getContext("2d", { willReadFrequently: true })!;
    const draw = () => {
      const out = ref.current;
      if (!out) return;
      g.filter = "none"; g.fillStyle = "#000"; g.fillRect(0, 0, 160, 160);
      for (const el of document.querySelectorAll<HTMLCanvasElement | HTMLImageElement | HTMLVideoElement>(".screen canvas, .screen img, .screen video")) {
        if (!el.getClientRects().length || ("width" in el && !el.width)) continue;
        const chain: string[] = [];
        let seen = true;
        for (let n: HTMLElement | null = el; n && !n.classList.contains("screen"); n = n.parentElement) { if (n.style.filter && n.style.filter !== "none") chain.push(n.style.filter.replace(/"/g, "")); if (n.style.opacity === "0" || n.style.visibility === "hidden") seen = false; }
        if (!seen) continue;
        g.filter = chain.filter((x) => !x.includes("blur")).join(" ") || "none";
        try { g.drawImage(el, 0, 0, 160, 160); } catch { /* not decoded yet */ }
      }
      const d = g.getImageData(0, 0, 160, 160).data, W = out.width, H = out.height, c = out.getContext("2d")!, img = c.createImageData(W, H), o = img.data;
      const dot = (x: number, y: number, r: number, gg: number, b: number, k = 34) => { const i = ((y | 0) * W + (x | 0)) * 4; if (i < 0 || i >= o.length) return; o[i] = Math.min(255, o[i] + r * k); o[i + 1] = Math.min(255, o[i + 1] + gg * k); o[i + 2] = Math.min(255, o[i + 2] + b * k); };
      for (let i = 3; i < o.length; i += 4) o[i] = 255;
      const line = (y: number) => { for (let x = 0; x < W; x++) dot(x, y, 1, 1, 1.1, 30); };
      if (mode === "Histogram") {
        const bins = [0, 1, 2].map(() => new Float32Array(128));
        for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) bins[k][d[i + k] >> 1]++;
        const max = Math.max(1, ...bins.flatMap((b) => [...b.subarray(2, 126)]));
        for (let x = 0; x < W; x++) for (let k = 0; k < 3; k++) for (let h = Math.min(1, bins[k][Math.floor((x / W) * 128)] / max) * (H - 4), y = 0; y < h; y++) dot(x, H - 1 - y, +(k === 0), +(k === 1), +(k === 2), 150);
      } else if (mode === "Vectorscope") {
        const R = Math.min(W, H) / 2 - 3;
        for (let a = 0; a < 720; a++) { dot(W / 2 + R * Math.cos(a), H / 2 + R * Math.sin(a), 1, 1, 1, 60); }
        for (let r = 0; r < R; r++) dot(W / 2 + r * Math.cos((-123 * Math.PI) / 180), H / 2 + r * Math.sin((-123 * Math.PI) / 180), 1, 0.8, 0.6, 60); // skin tone line
        for (let i = 0; i < d.length; i += 4) { const [r, gg, b] = [d[i], d[i + 1], d[i + 2]], y = 0.2126 * r + 0.7152 * gg + 0.0722 * b; dot(W / 2 + ((b - y) / 237) * 2 * R * 0.8, H / 2 - ((r - y) / 201) * R * 0.9, r / 255 + 0.3, gg / 255 + 0.3, b / 255 + 0.3, 60); }
      } else {
        for (let q = 0; q <= 4; q++) line(2 + (q * (H - 5)) / 4);
        for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) {
          const i = (y * 160 + x) * 4, Y = (v: number) => H - 3 - (v / 255) * (H - 6);
          if (mode === "Waveform") dot((x / 160) * W, Y(0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]), 0.8, 1, 0.85, 40);
          else for (let k = 0; k < 3; k++) dot(((x / 160 + k) * W) / 3, Y(d[i + k]), +(k === 0) + 0.15, +(k === 1) + 0.15, +(k === 2) + 0.15, 75);
        }
      }
      c.putImageData(img, 0, 0);
    };
    const t = setInterval(draw, 160);
    draw();
    return () => clearInterval(t);
  }, [mode]);
  return <div className="scopes"><select aria-label="Scope" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>{MODES.map((m) => <option key={m}>{m}</option>)}</select><canvas ref={ref} width={300} height={190} /></div>;
}

/* ---------- audio page ---------- */
function level(t: Track, f: number): number {
  const p = get().project;
  if (!p || trackSilent(p, t)) return 0;
  let sum = 0;
  for (const c of p.clips) {
    if (c.trackId !== t.id || c.disabled || !isMedia(c) || f < c.start || f >= clipEnd(c)) continue;
    const k = peaksOf(p.id, p.assets.find((a) => a.id === c.assetId));
    if (!k) continue;
    const at = Math.floor((c.srcIn + ((f - c.start) / p.fps) * c.speed) * 100);
    let m = 0;
    for (let i = at; i < at + 4; i++) m = Math.max(m, k[i] ?? 0);
    sum += (m / 255) * valueAt(c, "volume", f - c.start) * fadeAt(c, f - c.start);
  }
  return sum * (t.volume ?? 1);
}
const db = (v: number) => (v <= 0.0001 ? -60 : Math.max(-60, 20 * Math.log10(v)));
function Meter({ read, wide }: { read: (f: number) => number; wide?: boolean }) {
  const bar = useRef<HTMLElement>(null), hold = useRef<HTMLElement>(null), fn = useRef(read);
  fn.current = read;
  useEffect(() => {
    let raf = 0, v = 0, top = 0, last = -1;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const f = getFrame(), now = get().playing || f !== last ? fn.current(f) : 0;
      last = f;
      v = Math.max(now, v * 0.88); top = Math.max(now, top * 0.985);
      if (bar.current) bar.current.style.clipPath = `inset(${(100 * -db(v)) / 60}% 0 0 0)`;
      if (hold.current) { hold.current.style.bottom = `${100 + (100 * db(top)) / 60}%`; hold.current.style.background = top >= 1 ? "#ff5b4a" : "#fff"; }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  return <div className={wide ? "meter wide" : "meter"}><i ref={bar} /><b ref={hold} /></div>;
}
export const MasterMeter = () => <div className="master" title="Output level, dB"><Meter wide read={(f) => (get().project?.tracks ?? []).reduce((n, t) => n + level(t, f), 0)} /><span>0</span><span>-15</span><span>-30</span><span>-45</span><span>-60</span></div>;

export function MixerDock() {
  const p = useStore(shown), recording = useStore((s) => s.recording);
  const tracks = [...p.tracks.filter((t) => t.kind === "visual" && p.clips.some((c) => c.trackId === t.id && c.kind === "video")), ...p.tracks.filter((t) => t.kind === "audio")];
  const up = (t: Track, patch: Partial<Track>, label: string) => void edit([{ type: "track", id: t.id, patch }], label);
  return <div className="dock mixer">{tracks.map((t) => <Strip key={t.id} t={t} up={up} />)}
    <div className="strip out"><b>Output</b><div className="fader"><Meter wide read={(f) => get().project!.tracks.reduce((n, t) => n + level(t, f), 0)} /></div><small>Mix</small></div>
    <div className="desk"><h3>Tools</h3><button className={recording ? "rec on" : "rec"} onClick={() => run("record")}><Mic />{recording ? "Stop recording" : "Record voice-over"}</button><button onClick={() => run("duck")}>Lower music under speech</button><button onClick={() => run("snd_voice")}>Enhance voice</button><button onClick={() => run("snd_denoise")}>Reduce noise</button><button onClick={() => run("snd_normalize")}>Normalise loudness</button><button onClick={() => run("detach")}>Detach audio</button></div></div>;
}
function Strip({ t, up }: { t: Track; up: (t: Track, p: Partial<Track>, l: string) => void }) {
  const [live, setLive] = useState<number | null>(null), v = live ?? t.volume ?? 1;
  const done = () => { if (live !== null) { up(t, { volume: live }, "Track volume"); setLive(null); } };
  return <div className="strip"><b title={t.name}>{t.name}</b>
    <div className="ms"><button aria-pressed={!!t.muted} className={t.muted ? "m on" : "m"} title="Mute" onClick={() => up(t, { muted: !t.muted }, "Mute track")}>M</button><button aria-pressed={!!t.solo} className={t.solo ? "s on" : "s"} title="Solo" onClick={() => up(t, { solo: !t.solo }, "Solo track")}>S</button></div>
    <div className="fader"><input type="range" aria-label={`${t.name} volume`} min={0} max={200} value={Math.round(v * 100)} onDoubleClick={() => up(t, { volume: 1 }, "Track volume")} onChange={(e) => { setLive(+e.target.value / 100); preview([{ type: "track", id: t.id, patch: { volume: +e.target.value / 100 } }]); }} onPointerUp={done} onKeyUp={done} /><Meter read={(f) => level(t, f)} /></div>
    <small>{v <= 0 ? "-∞" : `${v > 1 ? "+" : ""}${(20 * Math.log10(v)).toFixed(1)}`} dB</small></div>;
}

/* ---------- deliver page ---------- */
const FORMATS: [string, string, string, string][] = [
  ["mp4", "MP4 (H.264)", "Plays everywhere. Instagram, YouTube, WhatsApp", "Video"], ["hevc", "MP4 (H.265)", "Same quality, smaller file", "Video"],
  ["hdr", "MP4 in HDR (HLG)", "For footage recorded in HDR, such as iPhone clips", "Video"], ["prores", "ProRes 422 HQ", "Near-lossless master for more editing", "Video"], ["alpha", "ProRes 4444 transparent", "Keeps see-through areas, for overlays", "Video"], ["webm", "WebM (VP9)", "For websites", "Video"], ["gif", "Animated GIF", "Silent, short loops", "Video"],
  ["wav", "WAV audio", "Uncompressed sound mix", "Audio and text"], ["mp3", "MP3 audio", "Small sound file", "Audio and text"], ["srt", "Subtitles (SRT)", "Upload next to your video", "Audio and text"], ["vtt", "Subtitles (VTT)", "For web players", "Audio and text"],
  ["premiere", "Premiere Pro project folder", "Timeline XML, media, graphics as transparent clips", "Other editors"], ["resolve", "DaVinci Resolve project folder", "Timeline XML, media, graphics as transparent clips", "Other editors"], ["finalcut", "Final Cut Pro project folder", "FCPXML, media, graphics as transparent clips", "Other editors"], ["capcut", "CapCut project", "Experimental: CapCut does not publish its format", "Other editors"], ["edl", "EDL cut list", "Main track cuts only", "Other editors"],
];
const SIZES = [0.25, 0.5, 0.75, 1, 1.5, 2], LEVELLED = ["mp4", "hevc", "hdr", "prores", "alpha"];
export function DeliverPanel() {
  const p = useStore((s) => s.project!), list = useStore((s) => s.exports), o = useStore((s) => s.config?.settings.export), [ranged, setRanged] = useState(true), [all, setAll] = useState(false), [sub, setSub] = useState(""), langs = useMemo(() => languagesOf(p), [p.assets]);
  if (!o) return <div className="panel deliver"><p className="dim">Loading…</p></div>;
  const { format, quality, scale } = o, hasRange = p.inPoint != null || p.outPoint != null, [, label, , group] = FORMATS.find((x) => x[0] === format)!, video = group === "Video";
  const px = (n: number) => Math.round((n * scale) / 2) * 2, size = `${px(p.width)}×${px(p.height)}`;
  return <div className="panel deliver">
    <section className="auto"><label className="check"><input type="checkbox" checked={o.auto} onChange={(e) => void saveExport({ auto: e.target.checked })} /><b>Export after every build</b></label>
      <p className="dim">{o.auto ? `Each time the agents finish, the whole video is saved as ${label}${video ? `, ${size}` : ""}, with the settings below. Only the parts that changed are rendered again.` : "Saves the whole video by itself each time the agents finish an edit."}</p>
      {o.auto ? <label className="check" title="Only removes files that auto export made. Your own exports always stay"><input type="checkbox" checked={o.newest} onChange={(e) => void saveExport({ newest: e.target.checked })} />Keep only the newest auto export</label> : null}</section>
    {list.length ? <section><h3>Exports</h3><div>{list.slice(0, all ? undefined : 3).map((x) => <Job key={x.id} x={x} pid={p.id} />)}</div>{list.length > 3 ? <button className="quiet" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${list.length}`}</button> : null}</section> : null}
    {["Video", "Audio and text", "Other editors"].map((g) => <section key={g}><h3>{g}</h3>{FORMATS.filter((x) => x[3] === g).map(([id, name, note]) => <label key={id} className={id === format ? "fmt on" : "fmt"}><input type="radio" name="fmt" checked={id === format} onChange={() => void saveExport({ format: id })} /><b>{name}</b><small>{note}</small></label>)}</section>)}
    <section><h3>Settings</h3>
      {video ? <><div className="field"><label><span>Size</span><select value={scale} onChange={(e) => void saveExport({ scale: +e.target.value })}>{SIZES.map((s) => <option key={s} value={s}>{Math.round((p.width * s) / 2) * 2}×{Math.round((p.height * s) / 2) * 2}</option>)}</select></label></div>
        {["mp4", "hevc", "hdr", "webm"].includes(format) ? <div className="field"><label><span>Quality</span><select value={quality} onChange={(e) => void saveExport({ quality: e.target.value as typeof quality })}><option value="best">Best</option><option value="good">Good, smaller</option><option value="draft">Draft, fastest</option></select></label></div> : null}
        <label className="check"><input type="checkbox" checked={o.captions} onChange={(e) => void saveExport({ captions: e.target.checked })} />Burn in captions</label>
        {LEVELLED.includes(format) ? <label className="check" title="Brings the whole mix to -14 LUFS, what YouTube, Instagram and TikTok play at"><input type="checkbox" checked={o.level} onChange={(e) => void saveExport({ level: e.target.checked })} />Even out loudness for social media</label> : null}</> : null}
      {(format === "srt" || format === "vtt") && langs.length ? <div className="field"><label><span>Language</span><select value={langs.includes(sub) ? sub : ""} onChange={(e) => setSub(e.target.value)}><option value="">As spoken</option>{langs.map((l) => <option key={l} value={l}>{langName(l)}</option>)}</select></label></div> : null}
      {hasRange && (video || format === "wav" || format === "mp3") ? <label className="check"><input type="checkbox" checked={ranged} onChange={(e) => setRanged(e.target.checked)} />Only the marked in/out range</label> : null}
      {["premiere", "resolve", "finalcut", "capcut"].includes(format) ? <><label className="check" title="Clips with looks, LUTs, masks or effects come as finished pictures; the originals are in the folder too"><input type="checkbox" checked={o.looks} onChange={(e) => void saveExport({ looks: e.target.checked })} />Keep looks and effects</label><p className="dim">Cuts, sizes, positions, speed, volume and markers carry over. Transitions do not; the folder's READ ME lists what to redo.</p></> : null}
      {list.some((x) => x.status === "done" && /\.mp4$/i.test(x.name)) ? <button onClick={() => run("post")}>Post the video…</button> : null}{p.clips.length ? null : <p className="dim">Add clips to the timeline first.</p>}</section>
    <div className="go"><button className="primary" disabled={!p.clips.length} onClick={() => attempt(api(`/projects/${p.id}/export`, { format, quality, scale, captions: o.captions, level: o.level, looks: o.looks, range: hasRange && ranged, ...((format === "srt" || format === "vtt") && langs.includes(sub) ? { lang: sub } : {}) }))}>Export{video ? ` ${size}` : ""}</button></div>
  </div>;
}
const weight = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
/** What there is to say about a finished file, most useful first. */
const facts = (x: Export) => [x.auto ? "Auto" : "", x.size ? weight(x.size) : "", x.seconds ? `made in ${span(x.seconds)}` : x.at ? new Date(x.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "", x.check?.ok ? "checked" : "", x.reused && x.reused > 0.005 ? `${Math.round(x.reused * 100)}% reused` : ""].filter(Boolean).join(", ") || "Done";
const Job = ({ x, pid }: { x: Export; pid: string }) => <div className="job">{x.check?.notes.length ? <ul className="found">{x.check.notes.map((n) => <li key={n}>{n}</li>)}</ul> : null}{x.status === "done" && !x.folder ? <a href={`/exports/${pid}/${encodeURIComponent(x.name)}`} download>{x.name}</a> : <span>{x.name}</span>}
  {x.status === "running" ? <><progress value={x.progress} /><small>{x.stage} {Math.round(x.progress * 100)}%{x.left ? `, ${span(x.left)} left` : ""}</small><button className="icon" title="Cancel" aria-label="Cancel export" onClick={() => attempt(api(`/exports/${x.id}/cancel`, {}))}><X /></button></> : <><small className={x.status === "error" ? "bad" : ""}>{x.error ?? (x.status === "done" ? facts(x) : x.stage)}</small>{x.options && x.status !== "done" ? <span className="acts"><button title="Exports the video as it is now. Parts that were finished are used again" onClick={() => attempt(api(`/exports/${x.id}/restart`, { project: pid }))}>{x.status === "stopped" ? "Continue" : "Try again"}</button><button className="icon" title="Remove from this list" aria-label={`Remove ${x.name} from this list`} onClick={() => attempt(api(`/exports/${x.id}/dismiss`, { project: pid }))}><X /></button></span> : null}{x.status === "done" ? <button className="icon" title="Show in folder" aria-label="Show in folder" onClick={() => attempt(api(`/projects/${pid}/reveal`, { name: x.name }))}><Folder /></button> : null}</>}</div>;
