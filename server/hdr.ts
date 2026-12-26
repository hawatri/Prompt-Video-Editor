// HDR export (HLG, BT.2020, 10 bit). Everything the editor draws goes through a browser, which only knows normal
// brightness. So the HDR recordings that lie at the bottom are cut and placed straight from the original files,
// and all the rest (titles, graphics, other clips) is drawn see-through and laid over them, white at 203 nits.
import path from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { coverSize, panBox } from "../shared/framing.ts";
import { type Asset, type Clip, NEUTRAL, type Project, clipEnd, transitionInto } from "../shared/model.ts";
import { EditError } from "../shared/ops.ts";
import { exec, mediaPath } from "./media.ts";

const PLAIN: Record<string, unknown> = { ...NEUTRAL, opacity: 1, rotation: 0 };
/** Why this clip cannot keep its full range, or null when it can. */
export function hinders(p: Project, c: Clip): string | null {
  const a = p.assets.find((x) => x.id === c.assetId), layer = (x: Clip) => p.tracks.findIndex((t) => t.id === x.trackId), meets = (x: Clip) => x.id !== c.id && !x.disabled && !p.tracks[layer(x)]?.hidden && x.start < clipEnd(c) && clipEnd(x) > c.start;
  if (c.kind !== "video" || !a?.hdr) return "not HDR";
  if (c.keyframes && Object.entries(c.keyframes).some(([k, l]) => k !== "volume" && l?.length)) return "it moves";
  if (c.lut || c.curves || c.hsl || c.input || c.fx || c.areas?.length || (c.look && c.look !== "none") || Object.entries(PLAIN).some(([k, v]) => (c as never)[k] !== undefined && (c as never)[k] !== v) || [c.lift, c.gamma, c.gain].some((w) => w?.some(Boolean)) || (c as { shadows?: number }).shadows || (c as { highlights?: number }).highlights) return "it is graded";
  if (c.mask || c.corners || c.flipX || c.flipY || c.bars || (c.blend && c.blend !== "normal") || (c.crop && (c.crop.l || c.crop.r || c.crop.t || c.crop.b)) || (c as { chroma?: unknown }).chroma || c.behind) return "it is cut out or mixed";
  if (c.fadeIn > 0 || c.fadeOut > 0 || (c.transition && c.transition !== "none") || (c.out && c.out !== "none") || p.clips.some((x) => transitionInto(p, x)?.prev.id === c.id)) return "it has a transition or fade";
  if (p.clips.some((x) => meets(x) && ((x.kind === "adjust" && layer(x) > layer(c)) || (x.kind !== "audio" && x.kind !== "adjust" && layer(x) < layer(c)) || (x.behind && layer(x) > layer(c))))) return "something lies under it or works on it";
  return null;
}
/** Where the picture lands in the frame, in px, whole and even. */
export function lands(p: Project, c: Clip, a: Asset, W: number, H: number) {
  const s = coverSize(a, p.width, p.height) ?? { w: 1, h: 1 }, fit = c.fit === "contain" ? 1 / Math.max(s.w, s.h) : 1, b = panBox(c, a, p.width, p.height, 0) ?? { w: s.w * fit, h: s.h * fit, x: (1 - s.w * fit) / 2, y: (1 - s.h * fit) / 2 }, k = W / p.width, even = (v: number) => Math.max(2, Math.round(v / 2) * 2);
  const w = even(b.w * c.scale * W), h = even(b.h * c.scale * H), x = W / 2 + c.x * k + (b.x + b.w / 2 - 0.5) * c.scale * W - w / 2, y = H / 2 + c.y * k + (b.y + b.h / 2 - 0.5) * c.scale * H - h / 2;
  return { w, h, x: Math.round(x / 2) * 2, y: Math.round(y / 2) * 2 };
}
/** Split the timeline: what stays HDR, and the project that is drawn over it. Its sound stays complete. */
export function split(p: Project): { keep: Clip[]; over: Project; others: number } {
  const shows = (c: Clip) => !c.disabled && !p.tracks.find((t) => t.id === c.trackId)?.hidden, hdr = p.clips.filter((c) => shows(c) && c.kind === "video" && p.assets.find((a) => a.id === c.assetId)?.hdr), keep = hdr.filter((c) => !hinders(p, c)).sort((a, b) => a.start - b.start), ids = new Set(keep.map((c) => c.id));
  return { keep, others: hdr.length - keep.length, over: { ...p, clips: p.clips.map((c) => (ids.has(c.id) ? { ...c, opacity: 0 } : c)) } };
}
export async function renderHdr(p: Project, out: string, o: { from: number; to: number; scale: number; quality: "draft" | "good" | "best"; gpu: boolean; level: (file: string) => Promise<string[]> }, draw: (over: Project, to: string) => Promise<unknown>, tick: (progress: number, stage: string) => void, stopped: () => boolean): Promise<string[]> {
  const { keep, over, others } = split(p);
  if (!keep.length) throw new EditError(others ? "No HDR recording can keep its range here: they are all graded, moving, faded or under something. Export as H.265 instead, or take that off one of them" : "There is no HDR recording on the timeline. HDR export needs footage that was recorded in HDR");
  const mine = keep.filter((c) => c.start < o.to && clipEnd(c) > o.from);
  if (mine.length > 40) throw new EditError("HDR export works with up to 40 HDR clips at a time. Mark a shorter range");
  const work = await mkdtemp(out + ".parts-"), top = path.join(work, "over.mov"), W = Math.round((p.width * o.scale) / 2) * 2, H = Math.round((p.height * o.scale) / 2) * 2, fps = p.fps, total = (o.to - o.from) / fps;
  try {
    await draw(over, top);
    if (stopped()) throw new Error("Cancelled");
    tick(0.86, "Laying it over the HDR footage");
    const inputs: string[] = [], chain: string[] = [`color=black:s=${W}x${H}:r=${fps}:d=${total.toFixed(5)},format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc:range=tv[v0]`];
    for (const [i, c] of mine.entries()) {
      const a = p.assets.find((x) => x.id === c.assetId)!, from = Math.max(c.start, o.from), to = Math.min(clipEnd(c), o.to), src = c.srcIn + ((from - c.start) / fps) * c.speed, len = (to - from) / fps, r = lands(p, c, a, W, H);
      inputs.push("-ss", src.toFixed(5), "-t", (len * c.speed + 0.2).toFixed(5), "-i", mediaPath(p.id, a.file));
      // PQ (HDR10, Dolby Vision's base) becomes HLG; HLG only changes its size
      chain.push(`[${i}:v:0]setpts=(PTS-STARTPTS)/${c.speed},fps=${fps},trim=end_frame=${to - from},zscale=w=${r.w}:h=${r.h}:f=bicubic:t=arib-std-b67:p=bt2020:m=bt2020nc:r=tv:npl=1000,format=yuv420p10le,setpts=PTS+${((from - o.from) / fps).toFixed(5)}/TB[c${i}]`, `[v${i}][c${i}]overlay=x=${r.x}:y=${r.y}:format=yuv420p10:eof_action=pass:enable='between(t,${((from - o.from - 0.4) / fps).toFixed(5)},${((to - o.from - 0.6) / fps).toFixed(5)})'[v${i + 1}]`);
    }
    const n = mine.length;
    chain.push(`[${n}:v:0]format=yuva444p12le,split[t0][t1]`, "[t1]alphaextract,format=gray10le[al]", "[t0]format=yuv444p12le,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv,zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt2020:t=arib-std-b67:m=bt2020nc:r=tv:npl=203,format=yuv444p10le[co]", "[co][al]alphamerge,format=yuva420p10le[top]", `[v${n}][top]overlay=format=yuv420p10:alpha=straight:eof_action=pass,format=${o.gpu ? "p010le" : "yuv420p10le"},setparams=color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc:range=tv[out]`);
    const q = { best: 17, good: 21, draft: 28 }[o.quality], tags = ["-color_primaries", "bt2020", "-color_trc", "arib-std-b67", "-colorspace", "bt2020nc", "-color_range", "tv", "-tag:v", "hvc1"];
    await exec("ffmpeg", ["-v", "error", "-y", ...inputs, "-i", top, "-filter_complex", chain.join(";"), "-map", "[out]", "-map", `${n}:a:0?`, "-t", total.toFixed(5), ...(o.gpu ? ["-c:v", "hevc_nvenc", "-profile:v", "main10", "-preset", "p6", "-rc", "vbr", "-cq", String(q + 2), "-b:v", "0"] : ["-c:v", "libx265", "-preset", o.quality === "best" ? "medium" : "fast", "-crf", String(q), "-x265-params", "log-level=error:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc:repeat-headers=1"]), ...tags, ...(await o.level(top)), "-c:a", "aac", "-b:a", "320k", "-ar", "48000", "-movflags", "+faststart", out]);
    return others ? [`${others} HDR clip${others > 1 ? "s are" : " is"} in normal range, because ${others > 1 ? "they are" : "it is"} graded, moving, faded or under something`] : [];
  } finally { await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {}); }
}
