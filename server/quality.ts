// A look at the finished file, not at the plan of it: is it as long as it should be, does it go black, stand
// still or fall silent where it should not, is it too loud?
import { type Project, clipEnd, trackSilent } from "../shared/model.ts";
import { exec } from "./media.ts";

export type FileCheck = { ok: boolean; notes: string[]; lufs?: number; peak?: number };
type Range = [number, number];
const read = (log: string, a: RegExp, b: RegExp, end: number): Range[] => { const s = [...log.matchAll(a)].map((m) => +m[1]), e = [...log.matchAll(b)].map((m) => +m[1]); return s.map((x, i) => [x, e[i] ?? end]); };
const at = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;

/** Compare what was measured with what the timeline says should be there. Pure, so it can be tested. */
export function judge(p: Project, from: number, to: number, m: { seconds: number; black: Range[]; still: Range[]; quiet: Range[]; lufs?: number; peak?: number }): FileCheck {
  const notes: string[] = [], want = (to - from) / p.fps, f = (s: number) => from + s * p.fps, on = p.clips.filter((c) => !c.disabled);
  const seen = (s: number, e: number, kinds: string[]) => { const mid = f((s + e) / 2); return on.some((c) => kinds.includes(c.kind) && !p.tracks.find((t) => t.id === c.trackId)?.hidden && c.start <= mid && clipEnd(c) > mid && c.opacity > 0.05); };
  const heard = (s: number, e: number) => { const mid = f((s + e) / 2); return on.some((c) => { const t = p.tracks.find((x) => x.id === c.trackId), a = p.assets.find((x) => x.id === c.assetId); return t && !trackSilent(p, t) && a?.hasAudio && c.volume > 0.05 && !c.keyframes?.volume && c.start <= mid && clipEnd(c) > mid && !(a.silences ?? []).some(([x, y]) => { const q = c.srcIn + ((mid - c.start) / p.fps) * c.speed; return q >= x && q <= y; }); }); };
  if (Math.abs(m.seconds - want) > Math.max(0.15, 2 / p.fps)) notes.push(`The file is ${m.seconds.toFixed(1)} s long instead of ${want.toFixed(1)} s`);
  for (const [s, e] of m.black) if (e - s > 0.15 && seen(s, e, ["video", "image", "nest"])) notes.push(`Black from ${at(s)} to ${at(e)}`);
  for (const [s, e] of m.still) if (e - s > 2 && seen(s, e, ["video"]) && !seen(s, e, ["image", "motion", "nest"])) notes.push(`The picture stands still from ${at(s)} to ${at(e)}`);
  for (const [s, e] of m.quiet) if (e - s > 1.5 && heard(s, e)) notes.push(`No sound from ${at(s)} to ${at(e)}`);
  if (m.peak !== undefined && m.peak > 0.5) notes.push(`The sound is too loud and may crackle (${m.peak.toFixed(1)} dB over the limit)`);
  if (m.lufs !== undefined && m.lufs < -28 && m.lufs > -69) notes.push(`The whole video is very quiet (${m.lufs.toFixed(0)} LUFS). Even out loudness would help`);
  return { ok: !notes.length, notes, lufs: m.lufs, peak: m.peak };
}
export async function checkFile(file: string, p: Project, from: number, to: number): Promise<FileCheck> {
  const info = JSON.parse((await exec("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_type", "-of", "json", file])).toString()), sound = info.streams.some((s: { codec_type: string }) => s.codec_type === "audio");
  const log = (await exec("ffmpeg", ["-v", "error", "-i", file, "-filter_complex", `[0:v:0]scale=256:-2,blackdetect=d=0.1:pix_th=0.06,freezedetect=n=-62dB:d=2,metadata=mode=print:file=-[v]${sound ? ";[0:a:0]silencedetect=n=-55dB:d=1.5,ebur128=peak=true:metadata=1,ametadata=mode=print:file=-[a]" : ""}`, "-map", "[v]", ...(sound ? ["-map", "[a]"] : []), "-f", "null", "-"])).toString(), seconds = Number(info.format.duration) || 0;
  const last = (r: RegExp) => { const l = [...log.matchAll(r)].at(-1); return l && Number.isFinite(+l[1]) ? +l[1] : undefined; }, peaks = [...log.matchAll(/true_peaks_ch\d=([\d.]+)/g)].reduce((n, m) => Math.max(n, +m[1]), 0);
  return judge(p, from, to, { seconds, black: read(log, /black_start=([\d.]+)/g, /black_end=([\d.]+)/g, seconds), still: read(log, /freeze_start=([\d.]+)/g, /freeze_end=([\d.]+)/g, seconds), quiet: read(log, /silence_start(?:\.\d+)?=(-?[\d.]+)/g, /silence_end(?:\.\d+)?=([\d.]+)/g, seconds), lufs: last(/lavfi\.r128\.I=(-?[\d.]+)/g), peak: peaks > 0 ? 20 * Math.log10(peaks) : undefined });
}
