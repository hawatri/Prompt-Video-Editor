import { flat } from "../shared/nest.ts";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { makeCancelSignal } from "@remotion/renderer";
import { type Source, toSrt, toVtt, toXml } from "../shared/interchange.ts";
import { toFcpxml } from "../shared/exchange.ts";
import { needsTable } from "../shared/cube.ts";
import { writeDraft } from "./capcut.ts";
import { languagesOf } from "../shared/translate.ts";
import { type Clip, type Project, clipEnd } from "../shared/model.ts";
import { place } from "./jobs.ts";
import { mediaPath } from "./media.ts";
import { renderVideo } from "./render.ts";

/** A folder another editor can open: timeline.xml, the media, and every graphic as transparent ProRes. */
export async function handOff(whole: Project, out: string, tick: (n: number, s: string) => void, signal: ReturnType<typeof makeCancelSignal>["cancelSignal"], stopped: () => boolean, final = out, to: "xml" | "fcpxml" | "capcut" = "xml", keepLooks = false) {
  const p = flat(whole), media = path.join(out, "Media"), later = (name: string) => path.join(final, "Media", name); // `out` is renamed to `final` when it is complete
  await mkdir(media, { recursive: true });
  const sources = new Map<string, Source>(), used = new Set<string>();
  const nameFor = (n: string) => {
    const e = path.extname(n), b = path.basename(n, e).replace(/[\\/:*?"<>|]/g, "_").slice(0, 80);
    let x = b + e;
    for (let i = 2; used.has(x.toLowerCase()); i++) x = `${b} ${i}${e}`;
    used.add(x.toLowerCase());
    return x;
  };
  const url = (f: string) => pathToFileURL(f).href.replace("file:///", "file://localhost/").replace(/localhost\/([A-Za-z]):/, "localhost/$1%3a");
  const files = new Map<string, Source>();
  for (const c of p.clips) {
    const a = p.assets.find((x) => x.id === c.assetId);
    if (!a) continue;
    if (!files.has(a.id)) {
      const name = nameFor(path.basename(a.name, path.extname(a.name)) + path.extname(a.file));
      await place(mediaPath(p.id, a.file), path.join(media, name));
      files.set(a.id, { url: url(later(name)), name, asset: a });
    }
    sources.set(c.id, files.get(a.id)!);
  }
  // Text and graphics only exist here, so render each one with a transparent background.
  const drawn = p.clips.filter((c) => c.kind === "text" || c.kind === "motion" || c.kind === "captions");
  for (const [i, c] of drawn.entries()) {
    if (stopped()) throw new Error("Cancelled");
    const name = nameFor((c.text?.split("\n")[0] || c.name || c.kind).trim() + ".mov"), file = path.join(media, name);
    // captions need the speech clips to know their words; keep those, invisible and silent work is done by the filter below
    const only: Project = { ...p, inPoint: c.start, outPoint: clipEnd(c), clips: c.kind === "captions" ? p.clips.map((x) => (x.id === c.id ? x : { ...x, opacity: 0, keyframes: { ...x.keyframes, opacity: undefined } })).filter((x) => x.id === c.id || x.kind === "video" || x.kind === "audio") : [{ ...c, transition: undefined } as Clip, ...pad(p, c)] };
    await renderVideo(only, file, { format: "alpha", quality: "best", scale: 1, range: true, captions: true }, (n) => tick((i + n) / (drawn.length + 1), `Rendering graphic ${i + 1} of ${drawn.length}`), signal);
    sources.set(c.id, { url: url(later(name)), name, baked: true });
  }
  // Looks and effects that the other program does not know: such clips come as finished pictures, the rest as the originals.
  const special = keepLooks ? p.clips.filter((c) => (c.kind === "video" || c.kind === "image") && !c.disabled && hasLook(c)) : [], pictures = new Map<string, Source>();
  for (const [i, c] of special.entries()) {
    if (stopped()) throw new Error("Cancelled");
    const name = nameFor(`${c.name.replace(/\.\w+$/, "")} finished.mov`), file = path.join(media, name);
    await renderVideo({ ...p, markers: [], inPoint: c.start, outPoint: clipEnd(c), clips: [{ ...c, transition: undefined, out: undefined, behind: undefined }] }, file, { format: "alpha", quality: "best", scale: 1, range: true, captions: true }, (n) => tick((i + n) / (special.length + 1), `Finishing clip ${i + 1} of ${special.length}`), signal);
    pictures.set(c.id, { url: url(later(name)), name, baked: true });
  }
  const from = (c: Clip, sound = false) => (!sound && pictures.get(c.id)) || sources.get(c.id) || null;
  if (to === "capcut") await writeDraft(p, from, out, final);
  else await writeFile(path.join(out, to === "fcpxml" ? "timeline.fcpxml" : "timeline.xml"), to === "fcpxml" ? toFcpxml(p, from) : toXml(p, from), "utf8");
  const srt = toSrt(p);
  if (srt) { await writeFile(path.join(out, "captions.srt"), "\ufeff" + srt, "utf8"); await writeFile(path.join(out, "captions.vtt"), toVtt(p), "utf8"); }
  for (const l of languagesOf(p)) { const s = toSrt(p, l); if (s) await writeFile(path.join(out, `captions.${l}.srt`), "\ufeff" + s, "utf8"); }
  const lost = keepLooks ? [["effects on a nested clip itself (what is inside is there)", (c: Clip) => c.kind === "nest"], ["transitions", (c: Clip) => c.transition && c.transition !== "none"], ["adjustment layers", (c: Clip) => c.kind === "adjust"]] as [string, (c: Clip) => unknown][] : [["effects on a nested clip itself (what is inside is there)", (c: Clip) => c.kind === "nest"], ["looks, colour, blur and other effects", (c: Clip) => (c.look && c.look !== "none") || ["brightness", "contrast", "saturation", "blur", "temperature", "tint", "hue", "vignette", "grain", "sharpen"].some((k) => (c as any)[k] !== undefined && (c as any)[k] !== (["brightness", "contrast", "saturation"].includes(k) ? 1 : 0)) || c.lift || c.gamma || c.gain],
    ["masks, crops, green screen and blend modes", (c: Clip) => c.mask || c.crop || c.chroma || (c.blend && c.blend !== "normal")], ["transitions", (c: Clip) => c.transition && c.transition !== "none"], ["adjustment layers", (c: Clip) => c.kind === "adjust"], ["moving position keyframes", (c: Clip) => c.keyframes?.x || c.keyframes?.y], ["fades", (c: Clip) => c.fadeIn || c.fadeOut]] as const;
  const behind = p.clips.some((c) => c.behind && !c.disabled) ? ["words behind the person (they are in front there)"] : [];
  const gone = lost.filter(([, f]) => whole.clips.some((c) => (c.kind === "nest" || c.kind === "video" || c.kind === "image" || c.kind === "audio" || c.kind === "adjust") && f(c))).map(([n]) => n);
  await writeFile(path.join(out, "READ ME.txt"), [
    ...(to === "fcpxml" ? ["Final Cut Pro: File > Import > XML, choose timeline.fcpxml.", "DaVinci Resolve can open it too: File > Import > Timeline."] : to === "capcut" ? ["CapCut: the project shows up on CapCut's start page. If it does not, move the folder “CapCut draft” into CapCut's drafts folder (CapCut > Settings > Draft location).", "CapCut does not publish its project format, so check the result before you go on with it."] : ["Premiere Pro: File > Import, choose timeline.xml.", "DaVinci Resolve: File > Import > Timeline, choose timeline.xml."]), "Keep this folder where it is; the timeline points to the files in Media.", "",
    "Carried over: cuts, tracks, positions, scale, rotation, opacity, volume, speed and markers. Text and graphics are finished video files with transparency.",
    gone.length + behind.length ? "Not carried over, redo these there: " + [...gone, ...behind].join("; ") + "." : "", credits(p) ? "\nSound credits\n" + credits(p) : "",
  ].join("\r\n"), "utf8");
}
/** Keeps the composition as long as the original while only one clip is drawn. */
const pad = (p: Project, c: Clip): Clip[] => [{ ...c, id: "pad", kind: "text", text: "", start: Math.max(0, clipEnd(c) - 1), duration: 1, trackId: p.tracks.find((t) => t.kind === "visual")!.id, keyframes: undefined, animation: "none" }];
export const credits = (p: Project) => p.assets.filter((a) => a.credit && /^CC BY/.test(a.credit.license) && p.clips.some((c) => c.assetId === a.id)).map((a) => `"${a.name}" by ${a.credit!.creator}, ${a.credit!.license.replace(", credit needed", "")}, ${a.credit!.url}`).join("\r\n");

/** Does a clip look different from its file in a way another editor cannot be told? */
const hasLook = (c: Clip) => !!((c.look && c.look !== "none") || needsTable(c) || c.curves || c.fx || c.areas?.length || c.mask || c.chroma || c.bars || c.crop?.l || c.crop?.r || c.crop?.t || c.crop?.b || c.lift?.some(Boolean) || c.gamma?.some(Boolean) || c.gain?.some(Boolean) || (["blur", "temperature", "tint", "hue", "vignette", "grain", "sharpen"] as const).some((k) => c[k] || c.keyframes?.[k]?.length) || (["brightness", "contrast", "saturation"] as const).some((k) => (c[k] ?? 1) !== 1 || c.keyframes?.[k]?.length));
