// Timelines of other programs, in and out: Final Cut Pro (FCPXML), Premiere and Resolve (FCP 7 XML) and EDL lists.
import { type Asset, type Clip, type Project, type Track, clipEnd, isMedia, projectDuration, uid } from "./model.ts";
import type { Source } from "./interchange.ts";
import type { Op } from "./ops.ts";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");

/* ---- out: Final Cut Pro ---- */
/** Everything hangs on one long gap, each track in its own lane, so nothing moves when somebody edits. */
export function toFcpxml(p: Project, source: (c: Clip, sound: boolean) => Source | null): string {
  const fps = Math.round(p.fps), drop = Math.abs(p.fps - fps) > 0.001, num = drop ? 1001 : 1, den = drop ? fps * 1000 : fps, t = (f: number) => (f ? `${Math.round(f) * num}/${den}s` : "0s"), total = projectDuration(p), HOUR = fps * 3600;
  const res = new Map<string, string>(), refs = new Map<string, string>(), name = (n: number) => `r${n}`;
  const ref = (s: Source) => {
    const had = refs.get(s.url);
    if (had) return had;
    const id = name(refs.size + 2), a = s.asset, still = a?.kind === "image", len = a?.duration ? Math.floor(a.duration * p.fps) : total;
    refs.set(s.url, id);
    res.set(id, `<asset id="${id}" name="${esc(s.name)}" start="0s" duration="${still ? "0s" : t(len)}" hasVideo="${a?.kind === "audio" ? 0 : 1}"${a?.kind === "audio" ? "" : ` format="r1"`} hasAudio="${a?.hasAudio ? 1 : 0}"${a?.hasAudio ? ` audioSources="1" audioChannels="2" audioRate="48000"` : ""}><media-rep kind="original-media" src="${esc(s.url)}"/></asset>`);
    return id;
  };
  const visual = p.tracks.filter((x) => x.kind === "visual"), audio = p.tracks.filter((x) => x.kind === "audio");
  const one = (c: Clip, lane: number, sound: boolean) => {
    const s = source(c, sound);
    if (!s) return "";
    const src = !s.baked && isMedia(c) ? Math.round((c.srcIn / c.speed) * p.fps) : 0, off = t(HOUR + c.start), still = s.asset?.kind === "image" && !s.baked;
    const speed = c.speed !== 1 && !s.baked && isMedia(c) ? `<timeMap><timept time="0s" value="0s" interp="linear"/><timept time="${t(1e5)}" value="${t(1e5 * c.speed)}" interp="linear"/></timeMap>` : "";
    const place = !s.baked && !sound ? `<adjust-conform type="${c.fit === "contain" ? "fit" : "fill"}"/>${c.x || c.y || c.scale !== 1 || c.rotation ? `<adjust-transform position="${((c.x / p.height) * 100).toFixed(3)} ${((-c.y / p.height) * 100).toFixed(3)}" scale="${c.scale} ${c.scale}" rotation="${-c.rotation}"/>` : ""}${c.opacity !== 1 ? `<adjust-blend amount="${c.opacity}"/>` : ""}` : "";
    const db = sound && c.volume !== 1 ? `<adjust-volume amount="${c.volume <= 0 ? -96 : (20 * Math.log10(c.volume)).toFixed(1)}dB"/>` : "", on = c.disabled ? ` enabled="0"` : "", at = `lane="${lane}" offset="${off}" name="${esc(c.text?.split("\n")[0] || c.name)}" duration="${t(c.duration)}"${on}`;
    return still ? `<video ref="${ref(s)}" ${at} start="${t(HOUR)}">${place}</video>` : `<asset-clip ref="${ref(s)}" ${at} start="${t(src)}"${sound ? ` audioRole="dialogue"` : ""}${sound || !c.volume ? ` srcEnable="${sound ? "audio" : "video"}"` : ` srcEnable="video"`}>${speed}${place}${db}</asset-clip>`;
  };
  const items = [...visual.flatMap((k, i) => p.clips.filter((c) => c.trackId === k.id && !k.hidden).map((c) => one(c, i + 1, false))), ...[...visual, ...audio].flatMap((k, i) => p.clips.filter((c) => c.trackId === k.id && !k.muted && isMedia(c) && c.volume > 0 && p.assets.find((a) => a.id === c.assetId)?.hasAudio).map((c) => one(c, -i - 1, true)))].join("");
  const marks = (p.markers ?? []).map((m) => `<marker start="${t(HOUR + m.frame)}" duration="${t(1)}" value="${esc(m.name || "Marker")}"/>`).join("");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE fcpxml>\n<fcpxml version="1.10"><resources><format id="r1" frameDuration="${num}/${den}s" width="${p.width}" height="${p.height}"/>${[...res.values()].join("")}</resources><library><event name="${esc(p.name)}"><project name="${esc(p.name)}"><sequence format="r1" duration="${t(total)}" tcStart="0s" tcFormat="NDF"><spine><gap name="Gap" offset="0s" start="${t(HOUR)}" duration="${t(total)}">${items}${marks}</gap></spine></sequence></project></event></library></fcpxml>`;
}

/* ---- in ---- */
export type Node = { tag: string; at: Record<string, string>; kids: Node[]; text: string };
/** Enough of XML for these files. No outside entities, so a file cannot make the editor read anything else. */
export function parseXml(s: string): Node {
  const un = (t: string) => t.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (m, d, h, n) => (d ? String.fromCodePoint(+d) : h ? String.fromCodePoint(parseInt(h, 16)) : ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" } as Record<string, string>)[n] ?? m));
  const root: Node = { tag: "", at: {}, kids: [], text: "" }, open = [root], re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>[]*(?:\[[\s\S]*?\])?[^>]*>|<\/([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    const top = open.at(-1)!;
    if (m[1] !== undefined) top.text += m[1];
    else if (m[2]) { if (open.length > 1 && top.tag === m[2]) open.pop(); }
    else if (m[3]) { const n: Node = { tag: m[3], at: Object.fromEntries([...m[4].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((a) => [a[1], un(a[2] ?? a[3])])), kids: [], text: "" }; top.kids.push(n); if (!m[5]) open.push(n); if (open.length > 200) throw new Error("This file is nested too deeply"); }
    else if (m[6]) top.text += un(m[6]).trim() ? un(m[6]).trim() : "";
  }
  return root;
}
const kid = (n: Node | undefined, tag: string) => n?.kids.find((k) => k.tag === tag), kids = (n: Node | undefined, tag: string) => n?.kids.filter((k) => k.tag === tag) ?? [], find = (n: Node, tag: string): Node | undefined => { for (const k of n.kids) { if (k.tag === tag) return k; const r = find(k, tag); if (r) return r; } return undefined; }, num = (n?: Node) => Number(n?.text) || 0;
export type Piece = { kind: "visual" | "audio"; lane: number; start: number; end: number; srcIn: number; speed: number; name: string; file: string; path?: string; disabled?: boolean; volume?: number; scale?: number; link?: string }; // seconds
export type Foreign = { name: string; width?: number; height?: number; fps?: number; pieces: Piece[]; markers: { at: number; name: string }[]; lost: string[] };
const toPath = (u: string) => { try { const x = decodeURIComponent(u.replace(/^file:\/\/(localhost)?/, "")); return /^\/[A-Za-z]:/.test(x) ? x.slice(1) : x; } catch { return u; } };
const base = (p: string) => p.split(/[\\/]/).at(-1) ?? p;

function fromXmeml(root: Node): Foreign {
  const seq = find(root, "sequence");
  if (!seq) throw new Error("There is no sequence in this file");
  const rate = (n?: Node) => { const r = kid(n, "rate"), b = num(kid(r, "timebase")); return b ? (/true/i.test(kid(r, "ntsc")?.text ?? "") ? (b * 1000) / 1001 : b) : 0; }, fps = rate(seq) || 30, files = new Map<string, Node>(), lost = new Set<string>(), pieces: Piece[] = [];
  const media = kid(seq, "media"), shape = find(kid(media, "video") ?? root, "samplecharacteristics");
  for (const kind of ["video", "audio"] as const) kids(kid(media, kind), "track").forEach((tr, lane) => {
    if (kind === "audio" && kid(tr, "outputchannelindex") && num(kid(tr, "outputchannelindex")) % 2 === 0) return; // the right half of a stereo pair
    for (const x of kids(tr, "generatoritem")) lost.add(`the generator “${kid(x, "name")?.text ?? "title"}”`);
    if (kids(tr, "transitionitem").length) lost.add("transitions");
    const l = kids(tr, "clipitem");
    l.forEach((c, i) => {
      const f0 = kid(c, "file"), id = f0?.at.id ?? "";
      if (f0?.kids.length) files.set(id, f0);
      const f = files.get(id), inn = num(kid(c, "in")), out = num(kid(c, "out"));
      let start = num(kid(c, "start")), end = num(kid(c, "end"));
      // -1 means "under a transition": the clip begins or ends with its neighbour
      if (start < 0) start = end >= 0 ? end - (out - inn) : num(kid(l[i - 1], "end"));
      if (end < 0) end = start + (out - inn);
      let speed = 1, volume: number | undefined, scale: number | undefined;
      for (const e of kids(c, "filter").map((x) => kid(x, "effect"))) { const ef = kid(e, "effectid")?.text, par = (n: string) => kids(e, "parameter").find((q) => kid(q, "parameterid")?.text === n); if (ef === "timeremap") speed = num(kid(par("speed"), "value")) / 100 || 1; else if (ef === "audiolevels") volume = num(kid(par("level"), "value")); else if (ef === "basic") scale = num(kid(par("scale"), "value")) / 100 || undefined; else if (e) lost.add(`the effect “${kid(e, "name")?.text ?? ef}”`); }
      const url = kid(f, "pathurl")?.text, name = kid(f, "name")?.text ?? kid(c, "name")?.text ?? "clip";
      if (!f) { lost.add(`“${name}”, which has no file`); return; }
      if (speed < 0) { lost.add("reversed clips"); speed = -speed; }
      if (end > start) pieces.push({ kind: kind === "video" ? "visual" : "audio", lane, start: start / fps, end: end / fps, srcIn: (inn / fps) * speed, speed, name: kid(c, "name")?.text ?? name, file: url ? base(toPath(url)) : name, path: url ? toPath(url) : undefined, disabled: /false/i.test(kid(c, "enabled")?.text ?? ""), volume, scale });
    });
  });
  return { name: kid(seq, "name")?.text ?? "Timeline", fps, width: num(kid(shape, "width")) || undefined, height: num(kid(shape, "height")) || undefined, pieces, markers: kids(seq, "marker").map((m) => ({ at: num(kid(m, "in")) / fps, name: kid(m, "name")?.text ?? "" })), lost: [...lost] };
}
function fromFcpxml(root: Node): Foreign {
  const sec = (s?: string) => { const m = /^(-?[\d.]+)(?:\/([\d.]+))?s$/.exec(s ?? ""); return m ? +m[1] / +(m[2] ?? 1) : 0; }, res = find(root, "resources"), seq = find(root, "sequence"), spine = kid(seq, "spine");
  if (!spine) throw new Error("There is no project in this file");
  const fm = kids(res, "format").find((f) => f.at.id === seq!.at.format) ?? kid(res, "format"), assets = new Map(kids(res, "asset").map((a) => [a.at.id, a])), pieces: Piece[] = [], lost = new Set<string>(), markers: Foreign["markers"] = [];
  const zero = sec(seq!.at.tcStart), KINDS = ["asset-clip", "clip", "video", "audio", "gap", "ref-clip", "sync-clip", "mc-clip", "title"];
  // `at`: where this element begins on the timeline; what hangs on it counts from its own `start`
  const walk = (n: Node, at: number, lane: number) => {
    const start = sec(n.at.start), dur = sec(n.at.duration), a = assets.get(n.at.ref ?? kid(n, "video")?.at.ref ?? kid(n, "audio")?.at.ref ?? "");
    if (n.tag === "title") lost.add(`the title “${n.at.name ?? ""}”`); else if (["ref-clip", "sync-clip", "mc-clip"].includes(n.tag)) lost.add(`the compound clip “${n.at.name ?? ""}”`);
    else if (n.tag !== "gap" && a) {
      const url = kid(a, "media-rep")?.at.src ?? a.at.src, vol = /(-?[\d.]+)dB/.exec(kid(n, "adjust-volume")?.at.amount ?? "")?.[1], tp = kids(kid(n, "timeMap"), "timept"), speed = tp.length > 1 ? Math.abs((sec(tp.at(-1)!.at.value) - sec(tp[0].at.value)) / (sec(tp.at(-1)!.at.time) - sec(tp[0].at.time) || 1)) || 1 : 1;
      const only = n.at.srcEnable, base0 = { lane, start: at, end: at + dur, srcIn: a.at.duration === "0s" ? 0 : Math.max(0, start - sec(a.at.start)) * speed, speed, name: n.at.name ?? a.at.name ?? "clip", file: url ? base(toPath(url)) : a.at.name ?? "", path: url ? toPath(url) : undefined, disabled: n.at.enabled === "0", volume: only === "video" ? 0 : vol ? 10 ** (+vol / 20) : undefined };
      if (dur > 0) pieces.push({ ...base0, kind: only === "audio" || a.at.hasVideo === "0" || n.tag === "audio" ? "audio" : "visual" });
    }
    if (n.kids.some((k) => k.tag.startsWith("filter-"))) lost.add("effects");
    for (const m of kids(n, "marker")) markers.push({ at: at + sec(m.at.start) - start, name: m.at.value ?? "" });
    for (const k of n.kids) if (KINDS.includes(k.tag) && k.at.lane) walk(k, at + sec(k.at.offset) - start, +k.at.lane);
  };
  for (const k of spine.kids) if (KINDS.includes(k.tag)) walk(k, sec(k.at.offset) - zero, 0); else if (k.tag === "transition") lost.add("transitions");
  return { name: find(root, "project")?.at.name ?? "Timeline", fps: fm?.at.frameDuration ? 1 / sec(fm.at.frameDuration) : undefined, width: +(fm?.at.width ?? 0) || undefined, height: +(fm?.at.height ?? 0) || undefined, pieces, markers, lost: [...lost] };
}
function fromEdl(s: string, fps: number): Foreign {
  const tc = (t: string) => { const [h, m, x, f] = t.split(/[:;]/).map(Number); return h * 3600 + m * 60 + x + f / Math.round(fps); }, pieces: Piece[] = [], lost = new Set<string>();
  const T = "(\\d\\d[:;]\\d\\d[:;]\\d\\d[:;]\\d\\d)", re = new RegExp(`^(\\d+)\\s+(\\S+)\\s+(\\S+)\\s+(\\S+)(?:\\s+\\d+)?\\s+${T}\\s+${T}\\s+${T}\\s+${T}`);
  for (const l of s.split(/\r?\n/)) {
    const m = re.exec(l), n = /^\*\s*(?:FROM CLIP NAME|SOURCE FILE):\s*(.+)$/i.exec(l), sp = /^M2\s+\S+\s+(-?[\d.]+)/.exec(l);
    if (m) { if (m[4] !== "C") lost.add("transitions"); if (m[2] !== "BL") pieces.push({ kind: /^A/.test(m[3]) ? "audio" : "visual", lane: 0, srcIn: tc(m[5]), start: tc(m[7]), end: tc(m[8]), speed: 1, name: m[2], file: m[2], volume: m[3] === "V" ? 0 : undefined }); }
    else if (n && pieces.length) { pieces.at(-1)!.name = n[1].trim(); pieces.at(-1)!.file = n[1].trim(); }
    else if (sp && pieces.length) pieces.at(-1)!.speed = Math.abs(+sp[1]) / fps || 1;
  }
  if (!pieces.length) throw new Error("There are no cuts in this list");
  const first = Math.min(...pieces.map((x) => x.start)), hour = Math.floor(first / 3600) * 3600;
  for (const x of pieces) { x.start -= hour; x.end -= hour; }
  return { name: /^TITLE:\s*(.+)$/m.exec(s)?.[1].trim() ?? "Timeline", pieces, markers: [], lost: [...lost] };
}
export function readTimeline(text: string, fps = 30): Foreign {
  if (!/^\s*(\ufeff)?\s*</.test(text)) return fromEdl(text, fps);
  const root = parseXml(text);
  if (find(root, "fcpxml")) return fromFcpxml(root);
  if (find(root, "xmeml")) return fromXmeml(root);
  throw new Error("This is not a timeline of Final Cut Pro, Premiere or Resolve");
}
/** The edits that rebuild it here. `file` says which media a piece uses; pieces without one are named in `missing`. */
export function rebuild(p: Project, f: Foreign, file: (x: Piece) => Asset | undefined): { from: Pick<Project, "tracks" | "clips" | "markers" | "width" | "height" | "fps">; missing: string[] } {
  const fps = f.fps && f.fps >= 1 && f.fps <= 120 ? +f.fps.toFixed(3) : p.fps, missing = new Set<string>(), clips: Clip[] = [], lanes = { visual: [...new Set(f.pieces.filter((x) => x.kind === "visual").map((x) => x.lane))].sort((a, b) => a - b), audio: [...new Set(f.pieces.filter((x) => x.kind === "audio").map((x) => x.lane))].sort((a, b) => Math.abs(a) - Math.abs(b)) };
  const tracks: Track[] = [...(lanes.visual.length ? lanes.visual : [0]).map((_, i): Track => ({ id: `V${i + 1}`, name: i ? `Video ${i + 1}` : "Main", kind: "visual", sync: true })), ...["Graphics", "Captions"].map((name, i): Track => ({ id: `V${Math.max(1, lanes.visual.length) + i + 1}`, name, kind: "visual", sync: true })), ...(lanes.audio.length ? lanes.audio : [0]).map((_, i): Track => ({ id: `A${i + 1}`, name: `Audio ${i + 1}`, kind: "audio", sync: true }))];
  for (const x of f.pieces) {
    const a = file(x), start = Math.round(x.start * fps), end = Math.round(x.end * fps);
    if (!a) { missing.add(x.file || x.name); continue; }
    if (x.kind === "visual" && a.kind === "audio") continue;
    const room = a.kind === "image" ? Infinity : Math.floor(((a.duration - x.srcIn) / x.speed) * fps + 0.02), duration = Math.min(end - start, room);
    if (duration < 1) continue;
    const twin = x.kind === "visual" && f.pieces.some((y) => y.kind === "audio" && y.file === x.file && Math.abs(y.start - x.start) < 0.5 / fps);
    clips.push({ id: uid("c"), trackId: `${x.kind === "audio" ? "A" : "V"}${lanes[x.kind].indexOf(x.lane) + 1}`, kind: x.kind === "audio" ? "audio" : a.kind as "video" | "image", name: x.name, assetId: a.id, start, duration, srcIn: a.kind === "image" ? 0 : x.srcIn, speed: a.kind === "image" ? 1 : x.speed, volume: twin ? 0 : Math.min(2, x.volume ?? 1), fadeIn: 0, fadeOut: 0, x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, fit: "cover", ...(x.disabled ? { disabled: true } : {}) });
  }
  // two clips on one track may touch, never overlap
  for (const t of tracks) { const l = clips.filter((c) => c.trackId === t.id).sort((a, b) => a.start - b.start); l.forEach((c, i) => { if (l[i + 1] && clipEnd(c) > l[i + 1].start) c.duration = Math.max(1, l[i + 1].start - c.start); }); }
  return { from: { tracks, clips, markers: f.markers.map((m) => ({ id: uid("k"), frame: Math.max(0, Math.round(m.at * fps)), name: m.name, color: "#5aa9ff" })), width: f.width ?? p.width, height: f.height ?? p.height, fps }, missing: [...missing] };
}
export type { Op };
