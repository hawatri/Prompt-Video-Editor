// Smaller jobs that each need a little server work: opening foreign timelines, voice-overs, many videos from a
// table, music that fits, and the parts of a song.
import { createWriteStream } from "node:fs";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { changes } from "./reframe.ts";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { type Row, fill, slots } from "../shared/bulk.ts";
import { type Foreign, readTimeline, rebuild } from "../shared/exchange.ts";
import { type Asset, type Word, uid } from "../shared/model.ts";
import { type Section, fitMusic, sections } from "../shared/music.ts";
import { EditError, type Op } from "../shared/ops.ts";
import { gpuEncodes, listExports, startExport, type ExportOptions } from "./render.ts";
import { exec, importFile, importPath, levels } from "./media.ts";
import { type Author, commit, getProject, patchAsset } from "./store.ts";
import { findVoice, speak } from "./voices.ts";
import { keepVersion } from "./versions.ts";

/* ---- timelines of other programs ---- */
export async function openTimeline(pid: string, text: string, author: Author): Promise<{ clips: number; missing: string[]; lost: string[] }> {
  let f: Foreign;
  const p = await getProject(pid);
  try { f = readTimeline(text, p.fps); } catch (e) { throw new EditError((e as Error).message); }
  if (!f.pieces.length) throw new EditError("There are no clips in this timeline");
  const same = (a: string, b: string) => a.toLowerCase().replace(/\.\w+$/, "") === b.toLowerCase().replace(/\.\w+$/, ""), have = () => getProject(pid).then((q) => q.assets);
  // files it points to are linked in, where they really are on this computer
  for (const x of new Map(f.pieces.filter((y) => y.path).map((y) => [y.path!, y])).values()) if (!(await have()).some((a) => same(a.name, x.file)) && path.isAbsolute(x.path!) && /\.(mp4|mov|mkv|webm|avi|m4v|mts|mxf|mp3|wav|m4a|aac|flac|ogg|png|jpe?g|webp|gif|heic|tiff?)$/i.test(x.path!) && existsSync(x.path!)) await importPath(pid, x.path!).catch((e) => console.warn(x.file, e.message));
  const until = Date.now() + 60_000, busy = async () => (await have()).some((a) => a.status === "processing" && !a.duration && f.pieces.some((x) => same(a.name, x.file)));
  while (Date.now() < until && (await busy())) await new Promise((r) => setTimeout(r, 200));
  const now = await getProject(pid), { from, missing } = rebuild(now, f, (x) => now.assets.find((a) => a.name.toLowerCase() === x.file.toLowerCase()) ?? now.assets.find((a) => same(a.name, x.file)));
  if (!from.clips.length) throw new EditError(`None of its files are here. Import them first: ${missing.slice(0, 8).join(", ")}`);
  if (now.clips.length) await keepVersion(pid, "Before opening another timeline", true);
  await commit(pid, [{ type: "timeline", from }], `Open “${f.name}”`, author);
  return { clips: from.clips.length, missing, lost: f.lost };
}

/* ---- a written voice-over ---- */
/** Speak a script, sentence by sentence, as one sound file that already knows its words, so captions fit at once. */
export async function voiceOver(pid: string, script: string, o: { lang?: string; voice?: string; at?: number; pause?: number }, author: Author, runId?: string): Promise<{ id: string; asset: string; seconds: number; voice: string }> {
  const says = script.replace(/\s+/g, " ").trim().slice(0, 20_000).match(/[^.!?…。！？।]+[.!?…。！？।]*["”’»)]*\s*/g)?.map((x) => x.trim()).filter(Boolean) ?? [];
  if (!says.length) throw new EditError("Write what the voice should say");
  const voice = await findVoice(o.voice, o.lang || "en"), files = await speak(voice, says), gap = Math.min(2, Math.max(0, o.pause ?? 0.32)), work = await mkdtemp(path.join(tmpdir(), "cve-say-"));
  try {
    const words: Word[] = [], list: string[] = [], still = path.join(work, "gap.wav");
    await exec("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono", "-t", String(gap || 0.01), "-c:a", "pcm_s16le", still]);
    let t = 0;
    for (const [i, s] of says.entries()) {
      const f = files.get(s)!, d = Number((await exec("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f])).toString()) || 0, w = s.split(/\s+/), n = w.reduce((k, x) => k + x.length + 1.5, 0);
      let at = t;
      w.forEach((x, j) => { const len = (d * (x.length + 1.5)) / n; words.push({ t: x, s: +at.toFixed(3), e: +(at + len * 0.96).toFixed(3), ...(j ? {} : { b: true }) }); at += len; });
      list.push(`file '${f.replace(/\\/g, "/").replace(/'/g, "'\\''")}'`); t += d;
      if (gap && i < says.length - 1) { list.push(`file '${still.replace(/\\/g, "/")}'`); t += gap; }
    }
    await writeFile(path.join(work, "list.txt"), list.join("\n"));
    const out = path.join(work, "voice.wav");
    await exec("ffmpeg", ["-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", path.join(work, "list.txt"), "-ar", "48000", "-c:a", "pcm_s16le", out]);
    const a = await importFile(pid, `Voice-over, ${says[0].replace(/[^\p{L}\p{N} ]/gu, "").slice(0, 30).trim()}.wav`, out);
    await patchAsset(pid, { id: a.id, madeBy: `voice:${voice.id}`, transcript: { language: (o.lang || voice.langs[0] || "en").split("-")[0], words }, transcriptStatus: "done" });
    const p = await getProject(pid), start = Math.round((o.at ?? 0) * p.fps), duration = Math.max(1, Math.floor(a.duration * p.fps)), id = uid("c"), free = p.tracks.find((k) => k.kind === "audio" && k.sync && !k.locked && !p.clips.some((c) => c.trackId === k.id && c.start < start + duration && c.start + c.duration > start))?.id;
    let n = 1; while (p.tracks.some((k) => k.id === "A" + n)) n++;
    await commit(pid, [...(free ? [] : [{ type: "addTrack", kind: "audio", id: "A" + n, name: "Voice-over" } as Op]), { type: "add", clip: { id, kind: "audio", assetId: a.id, start, duration, trackId: free ?? "A" + n } }], "Voice-over", author, runId);
    return { id, asset: a.id, seconds: +a.duration.toFixed(2), voice: voice.name };
  } finally { await rm(work, { recursive: true, force: true }).catch(() => {}); }
}

/* ---- many videos from a table ---- */
const making = new Set<string>();
export async function makeMany(pid: string, rows: Row[], o: ExportOptions): Promise<{ videos: number; problems: string[] }> {
  const p = await getProject(pid), want = slots(p);
  if (!want.length) throw new EditError("Write {{name}} in a text, or as the name of a clip, where the videos should differ");
  if (!rows.length || rows.length > 500) throw new EditError("The table needs between 1 and 500 rows below its headings");
  if (making.has(pid)) throw new EditError("The last table is still being made");
  const all = rows.map((r) => ({ r, ...fill(p, r) })), problems = all.flatMap((x, i) => x.problems.map((t) => `Row ${i + 1}: ${t}`));
  if (problems.length) return { videos: 0, problems: problems.slice(0, 40) };
  making.add(pid);
  void (async () => {
    // one after the other: each may use the whole machine, and what they share is only drawn once
    for (const { r, project } of all) { const x = await startExport({ ...project, name: Object.values(r).filter(Boolean).slice(0, 2).join(" ").replace(/\.\w+$/, "") || p.name }, o); while (listExports(pid).some((e) => e.id === x.id && e.status === "running")) await new Promise((ok) => setTimeout(ok, 400)); if (listExports(pid).find((e) => e.id === x.id)?.status === "cancelled") break; }
  })().catch((e) => console.error("Many videos:", e.message)).finally(() => making.delete(pid));
  return { videos: all.length, problems: [] };
}

/* ---- music ---- */
export async function songParts(pid: string, a: Asset): Promise<Section[]> { const l = await levels(pid, a.id); return l ? sections(l.db, a.beats ?? []) : []; }
export async function musicToPicture(pid: string, clip: string, author: Author, runId?: string) {
  const p = await getProject(pid), c = p.clips.find((x) => x.id === clip), a = p.assets.find((x) => x.id === c?.assetId);
  if (!c || c.kind !== "audio" || !a) throw new EditError("Select a music clip first");
  const until = Math.max(0, ...p.clips.filter((x) => !x.disabled && x.kind !== "audio" && x.kind !== "adjust" && x.kind !== "captions").map((x) => x.start + x.duration)), after = p.clips.filter((x) => x.trackId === c.trackId && x.id !== c.id && x.start >= c.start && x.start < until);
  if (until <= c.start) throw new EditError("There is no picture where this music plays");
  // earlier repeats of the same song are replaced, anything else in the way is not
  if (after.some((x) => x.assetId !== c.assetId)) throw new EditError("Something else is on this track after the music. Move it first");
  const ops = [...(after.length ? [{ type: "delete", ids: after.map((x) => x.id) } as Op] : []), ...fitMusic(p, c, a, until)];
  if (ops.length) await commit(pid, ops, "Fit music to the picture", author, runId);
}

/** The rhythm of a reference as a plan to fill with your own footage. Its lengths and what is said when, never its pictures. */
export async function remake(pid: string, assetId: string) {
  const p = await getProject(pid), a = p.assets.find((x) => x.id === assetId);
  if (!a || a.kind !== "video") throw new EditError("Choose a video whose structure you want");
  const cuts = [0, ...(await changes(pid, a, 0, a.duration)).filter((t) => t > 0.2 && t < a.duration - 0.2), a.duration], words = a.transcript?.words ?? [];
  if (cuts.length > 201) throw new EditError("That video has more than 200 shots. Use a shorter one");
  const shots = cuts.slice(1).map((to, i) => { const from = cuts[i], n = words.filter((w) => w.s >= from && w.s < to).length, s = to - from; return { id: uid("s"), seconds: +s.toFixed(2), note: `${i ? (to === a.duration ? "The end" : `Shot ${i + 1}`) : "The opening"}, ${s < 1 ? "very short" : s < 2.5 ? "short" : s < 6 ? "calm" : "long"}${n ? `, about ${n} words are said` : words.length ? ", nobody speaks" : ""}` }; });
  await commit(pid, shots.map(({ id, ...patch }): Op => ({ type: "shot", id, patch })), `Plan with the rhythm of ${a.name}`, "you");
  return { shots: shots.length, seconds: +a.duration.toFixed(1) };
}

/** A recording of the browser: its frames come at odd moments and it does not know its length. Make a proper file of it. */
export async function recording(pid: string, name: string, input: Readable) {
  const work = await mkdtemp(path.join(tmpdir(), "cve-record-")), raw = path.join(work, "raw.webm");
  try {
    await pipeline(input, createWriteStream(raw));
    const kinds = String(await exec("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0", raw]).catch(() => { throw new EditError("The recording is empty"); })), video = /video/.test(kinds), out = path.join(work, video ? "out.mp4" : "out.m4a"), sound = /audio/.test(kinds) ? ["-map", "0:a:0", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-af", "aresample=async=1:first_pts=0"] : [];
    const cards = video && (await gpuEncodes()) ? ["-c:v", "h264_nvenc", "-preset", "p5", "-rc", "vbr", "-cq", "19", "-b:v", "0"] : ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18"];
    await exec("ffmpeg", ["-v", "error", "-y", "-fflags", "+genpts", "-i", raw, ...(video ? ["-map", "0:v:0", "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2,fps=30", ...cards, "-pix_fmt", "yuv420p"] : []), ...sound, "-movflags", "+faststart", out]);
    const a = await importFile(pid, `${name.replace(/[\\/:*?"<>|]/g, " ").slice(0, 80) || "Recording"}${path.extname(out)}`, out);
    return { id: a.id, duration: a.duration };
  } finally { await rm(work, { recursive: true, force: true }).catch(() => {}); }
}
