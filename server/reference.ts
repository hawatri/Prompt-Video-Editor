// What makes a reference video feel the way it does, measured: cut rhythm, sound, speech and colour.
import { AIMS, type Asset } from "../shared/model.ts";
import { exec, mediaPath } from "./media.ts";

/** Times (source seconds) where the shot changes. */
export async function shotChanges(pid: string, a: Asset): Promise<number[]> {
  const out = (await exec("ffmpeg", ["-v", "error", "-i", mediaPath(pid, a.proxy ?? a.file), "-vf", "scale=320:-2,scdet=t=9:s=1,metadata=print:key=lavfi.scd.time:file=-", "-an", "-f", "null", "-"])).toString();
  return [...out.matchAll(/lavfi\.scd\.time=([\d.]+)/g)].map((m) => +m[1]);
}

export type Style = { cuts: number[]; text: string; frames: number[]; shot?: number; words?: number };
/** One line per reference, so several can be weighed against each other. */
export const compareStyles = (l: { a: Asset; s: Style }[]) => l.map(({ a, s }, i) => `${i + 1}. ${a.id} "${a.name}"${a.aim ? ` for its ${AIMS[a.aim].toLowerCase()}` : ""}: ${[s.shot ? `median shot ${s.shot}s` : "", s.words ? `${s.words} words a minute` : "", a.bpm ? `${a.bpm} bpm` : ""].filter(Boolean).join(", ") || a.kind}`).join("\n");
const cache = new Map<string, Promise<Style>>();

export function studyStyle(pid: string, a: Asset): Promise<Style> {
  const key = pid + a.id + (a.transcript ? "t" : "") + (a.proxy ?? "");
  let job = cache.get(key);
  if (!job) cache.set(key, (job = measure(pid, a).catch((e) => { cache.delete(key); throw e; })));
  return job;
}

async function measure(pid: string, a: Asset): Promise<Style> {
  const n = (x: number, d = 2) => +x.toFixed(d), src = mediaPath(pid, a.proxy ?? a.file);
  const picture = a.kind !== "audio", video = a.kind === "video";
  const [cuts, stats] = await Promise.all([
    video ? shotChanges(pid, a) : Promise.resolve([]),
    picture ? exec("ffmpeg", ["-v", "error", "-i", src, "-vf", `${video ? "fps=2," : ""}scale=160:-2,format=yuv444p,signalstats,metadata=print:file=-`, "-an", "-f", "null", "-"]).then(String) : Promise.resolve(""),
  ]);
  const out: string[] = [`Reference "${a.name}"${a.width ? `, ${a.width}x${a.height}` : ""}${a.duration ? `, ${n(a.duration)}s` : ""}`];
  const edges = [0, ...cuts.filter((c) => c > 0.1 && c < a.duration - 0.1), a.duration], shots = edges.slice(1).map((e, i) => e - edges[i]);
  if (video) {
    const sorted = [...shots].sort((x, y) => x - y), open = cuts.filter((c) => c <= 3).length;
    out.push(`Rhythm: ${shots.length} shots, average ${n(a.duration / shots.length)}s, median ${n(sorted[sorted.length >> 1])}s, shortest ${n(sorted[0])}s, longest ${n(sorted.at(-1)!)}s. ${open} cuts in the first 3 seconds.`);
    out.push(`Shot lengths in order: ${shots.slice(0, 80).map((s) => n(s)).join(", ")}${shots.length > 80 ? " ..." : ""}`);
  }
  const mean = (k: string) => { const v = [...stats.matchAll(new RegExp(`signalstats\\.${k}=([\\d.]+)`, "g"))].map((m) => +m[1]); return v.length ? v.reduce((x, y) => x + y, 0) / v.length : NaN; };
  if (stats) {
    const y = mean("YAVG"), lo = mean("YLOW"), hi = mean("YHIGH"), warm = mean("VAVG") - mean("UAVG");
    out.push(`Picture: brightness ${n(y / 2.55, 0)}/100, contrast range ${n(lo / 2.55, 0)}-${n(hi / 2.55, 0)}, saturation ${n(mean("SATAVG"), 0)} (0 = grey, about 30 is natural, over 60 is vivid), ${warm > 6 ? "warm" : warm < -6 ? "cool" : "neutral"} balance.`);
  }
  if (a.bpm && a.beats?.length) {
    const near = cuts.filter((c) => a.beats!.some((b) => Math.abs(b - c) < 0.08)).length;
    out.push(`Music: ${a.bpm} bpm${cuts.length ? `, ${near} of ${cuts.length} cuts land on a beat` : ""}.`);
  }
  const words = a.transcript?.words.length ?? 0;
  if (words) out.push(`Speech: ${words} words, ${n((words / a.duration) * 60, 0)} per minute${a.silences ? `, ${a.silences.filter(([s, e]) => e - s > 0.45).length} pauses over 0.45s left in` : ""}. Opening words: "${a.transcript!.words.slice(0, 18).map((w) => w.t).join(" ")}"`);
  else if (a.hasAudio) out.push("No speech.");
  // one frame from the middle of evenly picked shots, the opening always included
  const mids = edges.slice(1).map((e, i) => (e + edges[i]) / 2), take = Math.min(9, mids.length);
  let frames = Array.from({ length: take }, (_, i) => n(mids[Math.floor((i * mids.length) / take)]));
  if (video && frames.length < 6) frames = Array.from({ length: 6 }, (_, i) => n(((i + 0.5) * a.duration) / 6));
  const sorted = [...shots].sort((x, y) => x - y);
  return { cuts, ...(video ? { shot: n(sorted[sorted.length >> 1]) } : {}), ...(words ? { words: n((words / a.duration) * 60, 0) } : {}), text: out.join("\n"), frames: picture ? (video ? frames : [0]) : [] };
}
