import { flat } from "./nest.ts";
import { panBox } from "./framing.ts";
import { captionLines } from "./captions.ts";
import { joinText } from "./scripts.ts";
import { twoRows } from "./translate.ts";
import { type Asset, type Clip, type Project, type Word, clipEnd, isMedia, projectDuration, valueAt } from "./model.ts";

const pad = (n: number, w = 2) => String(Math.floor(n)).padStart(w, "0");
const captionsClip = (p: Project, lang?: string): Clip => p.clips.find((c) => c.kind === "captions" && c.lang === lang) ?? ((lang ? { lang } : { wordsPerLine: 7 }) as Clip);

/** Subtitles as spoken, or in one of the languages the video was translated to. */
export function toSrt(p: Project, lang?: string): string {
  const t = (f: number) => { const s = Math.max(0, f) / p.fps; return `${pad(s / 3600)}:${pad((s / 60) % 60)}:${pad(s % 60)},${pad((s % 1) * 1000 + 0.0001, 3)}`; };
  return captionLines(p, captionsClip(p, lang)).map((l, i) => `${i + 1}\n${t(l.from)} --> ${t(l.to)}\n${lang ? twoRows(joinText(l.words.map((w) => w.t)), lang) : joinText(l.words.map((w) => w.t))}\n`).join("\n");
}

/** The same for web pages. */
export const toVtt = (p: Project, lang?: string) => "WEBVTT\n\n" + toSrt(p, lang).replace(/(\d\d:\d\d:\d\d),(\d{3})/g, "$1.$2");
/** Words with evenly spread times, from a subtitle file (SRT or VTT). */
export function fromSrt(s: string): Word[] {
  const out: Word[] = [];
  const sec = (h: string, m: string, x: string, ms: string) => +h * 3600 + +m * 60 + +x + +ms.padEnd(3, "0") / 1000;
  // VTT leaves the hours out below one hour
  s = s.replace(/^(?:(\d\d:\d\d)[.,](\d{3})) --> /gm, "00:$1.$2 --> ").replace(/--> (\d\d:\d\d)[.,](\d{3})/gm, "--> 00:$1.$2");
  for (const block of s.replace(/\r/g, "").replace(/^\ufeff/, "").split(/\n\s*\n/)) {
    const m = /(\d+):(\d+):(\d+)[,.](\d+)\s*-->\s*(\d+):(\d+):(\d+)[,.](\d+)[^\n]*\n([\s\S]*)/.exec(block);
    if (!m) continue;
    const a = sec(m[1], m[2], m[3], m[4]), b = sec(m[5], m[6], m[7], m[8]), words = m[9].replace(/<[^>]+>/g, "").split(/\s+/).filter(Boolean);
    const total = words.reduce((n, w) => n + w.length + 1, 0) || 1;
    let at = a;
    for (const [i, w] of words.entries()) { const d = ((b - a) * (w.length + 1)) / total; out.push({ t: w, s: +at.toFixed(3), e: +(at + d).toFixed(3), ...(i ? {} : { b: true }) }); at += d; }
  }
  return out;
}

const tc = (f: number, fps: number) => { const r = Math.round(fps), s = Math.floor(f / r); return `${pad(s / 3600)}:${pad((s / 60) % 60)}:${pad(s % 60)}:${pad(f % r)}`; };

/** CMX 3600: the main picture track only. That is all the format can hold. */
export function toEdl(whole: Project): string {
  const p = flat(whole);
  const out = [`TITLE: ${p.name}`, "FCM: NON-DROP FRAME", ""];
  p.clips.filter((c) => c.trackId === "V1" && c.kind === "video").sort((a, b) => a.start - b.start).forEach((c, i) => {
    const a = p.assets.find((x) => x.id === c.assetId)!, si = Math.round(c.srcIn * p.fps), so = si + Math.round(c.duration * c.speed);
    out.push(`${pad(i + 1, 3)}  AX       ${a.hasAudio && c.volume > 0 ? "B" : "V"}     C        ${tc(si, p.fps)} ${tc(so, p.fps)} ${tc(c.start, p.fps)} ${tc(clipEnd(c), p.fps)}`);
    if (c.speed !== 1) out.push(`M2   AX       ${(p.fps * c.speed).toFixed(1).padStart(5, "0")}                ${tc(si, p.fps)}`);
    out.push(`* FROM CLIP NAME: ${a.name}`, "");
  });
  return out.join("\r\n");
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
/** Where the media for a clip is, as seen by the other editor. */
export type Source = { url: string; name: string; asset?: Asset; baked?: boolean };

/** Final Cut Pro 7 XML, the timeline format both Premiere and Resolve open. */
export function toXml(p: Project, source: (c: Clip, sound?: boolean) => Source | null): string {
  const base = Math.round(p.fps), ntsc = Math.abs(p.fps - base) > 0.001, total = projectDuration(p);
  const rate = `<rate><timebase>${base}</timebase><ntsc>${ntsc ? "TRUE" : "FALSE"}</ntsc></rate>`;
  const seen = new Set<string>();
  const file = (s: Source, id: string, len: number) => {
    if (seen.has(id)) return `<file id="${id}"/>`;
    seen.add(id);
    const w = s.asset?.width ?? p.width, h = s.asset?.height ?? p.height, picture = !s.asset || s.asset.kind !== "audio", sound = !!s.asset?.hasAudio;
    return `<file id="${id}"><name>${esc(s.name)}</name><pathurl>${esc(s.url)}</pathurl>${rate}<duration>${len}</duration><media>${picture ? `<video><duration>${len}</duration><samplecharacteristics>${rate}<width>${w}</width><height>${h}</height><pixelaspectratio>square</pixelaspectratio></samplecharacteristics></video>` : ""}${sound ? `<audio><samplecharacteristics><depth>16</depth><samplerate>48000</samplerate></samplecharacteristics><channelcount>2</channelcount></audio>` : ""}</media></file>`;
  };
  const param = (id: string, value: string, extra = "") => `<parameter><parameterid>${id}</parameterid><name>${id}</name>${extra}${value}</parameter>`;
  const keys = (c: Clip, prop: "scale" | "rotation" | "opacity" | "volume", k: number) => {
    const ks = c.keyframes?.[prop];
    return ks?.length ? ks.filter((x) => x.f >= 0 && x.f <= c.duration).map((x) => `<keyframe><when>${x.f + inOf(c)}</when><value>${+(x.v * k).toFixed(3)}</value></keyframe>`).join("") + `<value>${+(valueAt(c, prop, 0) * k).toFixed(3)}</value>` : `<value>${+(c[prop] * k).toFixed(3)}</value>`;
  };
  const inOf = (c: Clip) => (isMedia(c) ? Math.round((c.srcIn / c.speed) * p.fps) : 0);
  const fx = (name: string, id: string, cat: string, type: string, params: string) => `<filter><effect><name>${name}</name><effectid>${id}</effectid><effectcategory>${cat}</effectcategory><effecttype>${type}</effecttype><mediatype>${cat === "audio" ? "audio" : "video"}</mediatype>${params}</effect></filter>`;
  const item = (c: Clip, kind: "video" | "audio", ch = 0) => {
    const s = source(c, kind === "audio");
    if (!s) return "";
    const a = s.asset, fid = s.baked ? "file-" + c.id : "file-" + c.assetId;
    const len = a?.duration ? Math.max(1, Math.floor(a.duration * p.fps)) : s.baked ? c.duration : total, inn = s.baked ? 0 : inOf(c);
    const out: string[] = [];
    if (kind === "video" && !s.baked) {
      const w = a?.width ?? p.width, h = a?.height ?? p.height, cover = c.fit === "contain" ? Math.min(p.width / w, p.height / h) : Math.max(p.width / w, p.height / h), box = panBox(c, a, p.width, p.height, 0), off = box ? { x: (box.x + box.w / 2 - 0.5) * p.width * c.scale, y: (box.y + box.h / 2 - 0.5) * p.height * c.scale } : { x: 0, y: 0 };
      out.push(fx("Basic Motion", "basic", "motion", "motion", param("scale", keys(c, "scale", cover * 100)) + param("rotation", keys(c, "rotation", 1)) + param("center", `<value><horiz>${((c.x + off.x) / w).toFixed(5)}</horiz><vert>${((c.y + off.y) / h).toFixed(5)}</vert></value>`)));
      if (c.opacity !== 1 || c.keyframes?.opacity) out.push(fx("Opacity", "opacity", "motion", "motion", param("opacity", keys(c, "opacity", 100))));
    }
    if (kind === "audio" && (c.volume !== 1 || c.keyframes?.volume)) out.push(fx("Audio Levels", "audiolevels", "audio", "audiolevels", param("level", keys(c, "volume", 1), "<valuemin>0</valuemin><valuemax>3.98107</valuemax>")));
    if (!s.baked && c.speed !== 1) out.push(fx("Time Remap", "timeremap", "motion", "motion", param("variablespeed", "<value>0</value>") + param("speed", `<value>${(c.speed * 100).toFixed(2)}</value>`) + param("reverse", "<value>FALSE</value>")));
    return `<clipitem id="${c.id}-${kind}${ch || ""}"><name>${esc(c.text?.split("\n")[0] || c.name)}</name><enabled>${c.disabled ? "FALSE" : "TRUE"}</enabled><duration>${len}</duration>${rate}<start>${c.start}</start><end>${clipEnd(c)}</end><in>${inn}</in><out>${inn + c.duration}</out>${s.baked ? "<alphatype>straight</alphatype>" : ""}${file(s, fid, len)}${kind === "audio" ? `<sourcetrack><mediatype>audio</mediatype><trackindex>${ch}</trackindex></sourcetrack>` : ""}${out.join("")}</clipitem>`;
  };
  const on = (id: string) => p.clips.filter((c) => c.trackId === id).sort((a, b) => a.start - b.start);
  const video = p.tracks.filter((t) => t.kind === "visual").map((t) => `<track><enabled>${t.hidden ? "FALSE" : "TRUE"}</enabled><locked>FALSE</locked>${on(t.id).map((c) => item(c, "video")).join("")}</track>`).join("");
  const sounding = p.tracks.map((t) => ({ t, cs: on(t.id).filter((c) => isMedia(c) && p.assets.find((a) => a.id === c.assetId)?.hasAudio && (c.volume > 0 || c.keyframes?.volume)) })).filter((x) => x.cs.length);
  const audio = sounding.flatMap(({ t, cs }) => [1, 2].map((ch) => `<track><enabled>${t.muted || (t.kind === "visual" && t.hidden) ? "FALSE" : "TRUE"}</enabled><locked>FALSE</locked><outputchannelindex>${ch}</outputchannelindex>${cs.map((c) => item(c, "audio", ch)).join("")}</track>`)).join("");
  const markers = (p.markers ?? []).map((m) => `<marker><name>${esc(m.name || "Marker")}</name><comment></comment><in>${m.frame}</in><out>-1</out></marker>`).join("");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE xmeml>\n<xmeml version="5"><sequence id="sequence-1"><name>${esc(p.name)}</name><duration>${total}</duration>${rate}<timecode>${rate}<string>00:00:00:00</string><frame>0</frame><displayformat>NDF</displayformat></timecode>${markers}<media><video><format><samplecharacteristics>${rate}<width>${p.width}</width><height>${p.height}</height><pixelaspectratio>square</pixelaspectratio><fielddominance>none</fielddominance></samplecharacteristics></format>${video}</video><audio><numOutputChannels>2</numOutputChannels><format><samplecharacteristics><depth>16</depth><samplerate>48000</samplerate></samplecharacteristics></format>${audio}</audio></media></sequence></xmeml>\n`;
}
