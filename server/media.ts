import { settings } from "./settings.ts";
import { spawn } from "node:child_process";
import { createWriteStream, existsSync } from "node:fs";
import { copyFile, link, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { constants, setPriority } from "node:os";
import path from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { type Asset, uid } from "../shared/model.ts";
import { EditError } from "../shared/ops.ts";
import { type Levels, alignWords, analyseWav } from "./analysis.ts";
import { PYTHON, SETUP } from "./python.ts";
import { plain, swap } from "./safe.ts";
import { ROOT, dir, getProject, patchAsset } from "./store.ts";

/** Heavy work runs at lower priority, so the browser and everything else stay responsive. */
export const calm = (pid?: number) => { try { if (pid) setPriority(pid, constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* already finished */ } };

export function exec(cmd: string, args: string[], opts: { env?: NodeJS.ProcessEnv; cwd?: string } = {}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const c = spawn(cmd, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env: opts.env, cwd: opts.cwd });
    calm(c.pid);
    const out: Buffer[] = [];
    let err = "";
    c.stdout.on("data", (d) => out.push(d));
    c.stderr.on("data", (d) => (err = (err + d).slice(-4000)));
    c.on("error", (e: NodeJS.ErrnoException) => reject(new Error(e.code === "ENOENT" ? `${cmd} is not installed or not on PATH` : e.message)));
    c.on("close", (code) => (code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(`${cmd} failed: ${err.trim().split("\n").slice(-4).join(" ")}`))));
  });
}

const queue = (width: number) => {
  let active = 0;
  const waiting: { go: () => void; id: string }[] = [];
  const run = async <T>(fn: () => Promise<T>, id = ""): Promise<T> => {
    if (active >= width) await new Promise<void>((r) => waiting.push({ go: r, id }));
    else active++;
    try { return await fn(); } finally {
      const next = waiting.shift();
      if (next) next.go();
      else active--;
    }
  };
  /** Move one job to the front of the line. */
  run.first = (id: string) => { const i = waiting.findIndex((w) => w.id === id); if (i > 0) waiting.unshift(...waiting.splice(i, 1)); };
  return run;
};
const transcode = queue(2);
const speech = queue(1);
const frames = queue(4);

export const mediaPath = (pid: string, ...f: string[]) => dir(pid, "media", ...f);

/** The small sound-only copy used for waveforms and speech. Never the same name as an imported file. */
export const workWav = (id: string) => id + ".listen.wav";

async function probe(file: string) {
  const j = JSON.parse((await exec("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", file])).toString());
  const v = j.streams.find((s: any) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const a = j.streams.find((s: any) => s.codec_type === "audio");
  if (!v && !a) throw new EditError("This file has no picture or sound");
  const still = v && !a && (/^(png|mjpeg|webp|bmp|tiff|gif)$/.test(v.codec_name) && !(Number(j.format.duration) > 0.2));
  const [n, d] = (v?.avg_frame_rate ?? "0/1").split("/").map(Number);
  const rot = Math.abs(Number(v?.side_data_list?.find((s: any) => s.rotation !== undefined)?.rotation ?? 0)) % 180 === 90;
  return {
    kind: (still ? "image" : v ? "video" : "audio") as Asset["kind"],
    duration: still ? 0 : Number(j.format.duration) || Number(v?.duration ?? a?.duration) || 0,
    width: v ? (rot ? v.height : v.width) : undefined,
    height: v ? (rot ? v.width : v.height) : undefined,
    fps: n && d ? +(n / d).toFixed(3) : undefined,
    hasAudio: !!a,
    ...(v && !still && /^(smpte2084|arib-std-b67)$/.test(v.color_transfer ?? "") ? { hdr: true } : {}),
  };
}

async function take(pid: string, name: string, role: Asset["role"], bring: (to: string) => Promise<unknown>): Promise<Asset> {
  await getProject(pid);
  const id = uid("m");
  const file = id + path.extname(name).toLowerCase().replace(/[^.a-z0-9]/g, "").slice(0, 8);
  await mkdir(mediaPath(pid), { recursive: true });
  const full = mediaPath(pid, file), coming = mediaPath(pid, "part-" + file); // half a file never has a real name, see recover.ts
  try {
    await bring(coming);
    await swap(coming, full);
    if (HEIC.test(file)) return await fromPhone(pid, id, name, full, role);
    const asset: Asset = { id, name: path.basename(name), file, status: "processing", ...(role ? { role } : {}), ...(await probe(full)) };
    if (asset.kind === "image") asset.status = "ready";
    await patchAsset(pid, asset);
    if (asset.kind !== "image") prepareSoon(pid, asset);
    return asset;
  } catch (e) {
    await rm(coming, { force: true }).catch(() => {});
    await rm(full, { force: true }).catch(() => {});
    throw e instanceof EditError ? e : new EditError(`Could not read ${name}: ${plain(e, name)}`);
  }
}
const HEIC = /\.(heic|heif)$/;
/** iPhone photos: browsers cannot show them, so a JPEG is made of each. */
async function fromPhone(pid: string, id: string, name: string, full: string, role: Asset["role"]): Promise<Asset> {
  const file = id + ".jpg", out = mediaPath(pid, file);
  try {
    if (process.platform === "darwin") await exec("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "95", full, "--out", out]);
    else await exec(PYTHON, ["-c", "import sys;from pillow_heif import register_heif_opener as r;r();from PIL import Image,ImageOps;ImageOps.exif_transpose(Image.open(sys.argv[1])).convert('RGB').save(sys.argv[2],quality=95)", full, out]).catch(() => exec("ffmpeg", ["-v", "error", "-y", "-i", full, "-frames:v", "1", "-q:v", "2", out]));
  } catch { throw new EditError(`${name} is an iPhone photo (HEIC) that could not be read here. ${SETUP} Or save it as JPEG on the phone.`); }
  await rm(full, { force: true });
  const asset: Asset = { id, name: path.basename(name).replace(HEIC, "") + ".jpg", file, status: "ready", ...(role ? { role } : {}), ...(await probe(out)) };
  await patchAsset(pid, asset);
  return asset;
}
/** A file arriving from the browser. */
export const importStream = (pid: string, name: string, body: Readable, role?: Asset["role"]) => take(pid, name, role, (to) => pipeline(body, createWriteStream(to)));
/** A file already on this computer: linked on the same drive (instant, no extra space), copied otherwise. */
export const importPath = (pid: string, from: string, role?: Asset["role"]) => take(pid, path.basename(from), role, (to) => link(from, to).catch(() => copyFile(from, to)));
export const importFile = (pid: string, name: string, from: string) => take(pid, name, undefined, (to) => link(from, to).catch(() => copyFile(from, to)));

/** Register a file made from another one (reversed, cleaned up...). Sound-only changes keep the transcript. */
export async function finishDerived(pid: string, from: Asset, id: string, file: string, madeBy: string, name: string, keepsWords: boolean): Promise<Asset> {
  const info = await probe(mediaPath(pid, file));
  const a: Asset = { id, name, file, status: "processing", madeBy, ...info, ...(keepsWords ? { transcript: from.transcript, ...(from.speakers ? { speakers: from.speakers } : {}), transcriptStatus: from.transcriptStatus, ...(from.translations ? { translations: from.translations } : {}) } : {}) };
  await patchAsset(pid, a);
  try { await prepare(pid, a); } catch (e) { await patchAsset(pid, { id, status: "error", error: String((e as Error).message) }); throw e; }
  return (await getProject(pid)).assets.find((x) => x.id === id)!;
}

/** HDR to a normal picture: linear light, highlights rolled off, then the colours of a normal screen. */
const TONE = "zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=mobius:param=0.3:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p";
/** Two light copies in one pass: about 960 px for normal viewing, about 400 px for clips shown small.
 *  Never above 30 fps, with frequent key frames so scrubbing and cuts land instantly. */
async function makeCopies(src: string, proxy: string, mini: string, fps: number, hdr = false) {
  const fit = (n: number) => `scale='if(gt(iw,ih),min(${n},iw),-2)':'if(gt(iw,ih),-2,min(${n},ih))',pad=ceil(iw/2)*2:ceil(ih/2)*2,format=yuv420p`;
  const rate = fps > 31 ? "fps=30," : "";
  const sound = ["-map", "0:a:0?", "-c:a", "aac", "-b:a", "128k", "-ac", "2", "-ar", "48000"];
  const run = (input: string[], enc: (q: number) => string[]) => exec("ffmpeg", ["-v", "error", "-y", ...input, "-i", src,
    "-filter_complex", `[0:v:0]${rate}${hdr ? TONE + "," : ""}${fit(960)},split[a][b];[b]${fit(400)}[c]`,
    "-map", "[a]", ...sound, ...enc(26), "-g", "15", "-fps_mode", "vfr", "-movflags", "+faststart", proxy,
    "-map", "[c]", ...sound, ...enc(29), "-g", "15", "-fps_mode", "vfr", "-movflags", "+faststart", mini]);
  const gpu = (q: number) => ["-c:v", "h264_nvenc", "-preset", "p4", "-cq", String(q), "-bf", "0"], cpu = (q: number) => ["-c:v", "libx264", "-preset", "veryfast", "-crf", String(q - 2), "-bf", "0"];
  await run(["-hwaccel", "cuda"], gpu).catch(() => run([], gpu)).catch(() => run([], cpu));
}

async function lightCopies(pid: string, a: Asset) {
  const proxy = a.id + ".view.mp4", mini = a.id + ".mini.mp4", out = mediaPath(pid, proxy);
  await makeCopies(mediaPath(pid, a.file), out, mediaPath(pid, mini), a.fps ?? 30, a.hdr);
  if (a.hdr && !a.sdr) {
    // Exports take their picture from this one. The original stays as it is.
    const sdr = a.id + ".sdr.mp4", part = mediaPath(pid, "part-" + sdr), tail = ["-map", "0:a:0?", "-c:a", "aac", "-b:a", "320k", "-ar", "48000", "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", "-g", "30", "-movflags", "+faststart", part], head = ["-v", "error", "-y", "-i", mediaPath(pid, a.file), "-map", "0:v:0", "-vf", TONE];
    await exec("ffmpeg", [...head, "-c:v", "h264_nvenc", "-preset", "p6", "-rc", "vbr", "-cq", "15", "-b:v", "0", ...tail]).catch(() => exec("ffmpeg", [...head, "-c:v", "libx264", "-preset", "fast", "-crf", "14", ...tail]));
    await swap(part, mediaPath(pid, sdr));
    await patchAsset(pid, { id: a.id, sdr });
  }
  const n = Math.max(1, Math.min(100, Math.ceil(a.duration)));
  await exec("ffmpeg", ["-v", "error", "-y", "-i", mediaPath(pid, mini), "-vf", `fps=${n}/${a.duration},scale=-2:80,tile=${n}x1`, "-frames:v", "1", "-q:v", "5", mediaPath(pid, a.id + ".strip.jpg")])
    .catch((e) => console.warn("No filmstrip for", a.name, e.message));
  await patchAsset(pid, { id: a.id, proxy, mini, status: "ready" });
}

const upgrading = new Set<string>();
/** Projects made by older versions have one heavy preview copy per clip; replace those with the light pair. */
export async function upgradeCopies(pid: string) {
  if (upgrading.has(pid)) return;
  upgrading.add(pid);
  try {
    for (const a of (await getProject(pid)).assets) {
      // Earlier versions named the working copy like an imported .wav, which made those imports fail.
      if (a.kind === "audio" && a.status === "error" && existsSync(mediaPath(pid, a.file))) {
        await patchAsset(pid, { id: a.id, status: "processing", error: undefined });
        await prepare(pid, a).catch((e) => patchAsset(pid, { id: a.id, status: "error", error: String(e.message ?? e) }));
      }
      if (a.file !== a.id + ".wav") await rm(mediaPath(pid, a.id + ".wav"), { force: true }).catch(() => {});
    }
    await Promise.all((await getProject(pid)).assets.filter((a) => a.kind === "video" && !a.mini && a.status === "ready").map((a) => transcode(async () => {
      const old = a.proxy;
      await lightCopies(pid, a);
      if (old && old !== a.file) setTimeout(() => void rm(mediaPath(pid, old), { force: true }).catch(() => {}), 60_000).unref();
    }).catch((e) => console.error("Could not refresh the preview of", a.name, e.message))));
  } finally { upgrading.delete(pid); }
}

const preparing = new Map<string, Promise<void>>();
function prepare(pid: string, a: Asset, what = { picture: true, sound: true }): Promise<void> {
  const key = pid + a.id, now = preparing.get(key);
  if (now) return now;
  const job = prepareNow(pid, a, what).finally(() => preparing.delete(key));
  preparing.set(key, job);
  return job;
}
const prepareSoon = (pid: string, a: Asset, what?: { picture: boolean; sound: boolean }) => void prepare(pid, a, what).then(() => patchReady(pid, a.id), (e) => patchAsset(pid, { id: a.id, status: "error", error: plain(e, a.name) })).catch(() => {}); // the project may have been deleted meanwhile
const patchReady = async (pid: string, id: string) => { if ((await getProject(pid)).assets.find((x) => x.id === id)?.status === "processing") await patchAsset(pid, { id, status: "ready" }); };

const GONE = "The file is missing. Import it again.";
/** Pick up what was being prepared when the editor was closed or killed. Only does the part that is missing. */
export async function resumeMedia(pid: string) {
  for (const a of (await getProject(pid)).assets) {
    if (preparing.has(pid + a.id) || a.status === "error") continue;
    const busy = a.status === "processing", has = (e: string) => existsSync(mediaPath(pid, a.id + e));
    const picture = busy && a.kind === "video" && !(a.mini && a.proxy), sound = a.hasAudio && a.kind !== "image" && !a.silences && (busy || !has(".db"));
    const listening = a.transcriptStatus === "queued" || a.transcriptStatus === "running";
    if (!busy && !sound && !listening) continue;
    if (!existsSync(mediaPath(pid, a.file))) { await patchAsset(pid, busy ? { id: a.id, status: "error", error: GONE } : { id: a.id, transcriptStatus: "error" }); continue; }
    if (busy || sound) prepareSoon(pid, a, { picture, sound });
    if (listening) void transcribe(pid, a.id).catch(() => {});
  }
}
/** Try a file again that could not be prepared, for example because the disk was full. */
export async function retryMedia(pid: string, id: string) {
  const a = (await getProject(pid)).assets.find((x) => x.id === id);
  if (!a || a.status !== "error") throw new EditError("There is nothing to try again");
  if (!existsSync(mediaPath(pid, a.file))) throw new EditError(GONE);
  await patchAsset(pid, { id, status: a.kind === "image" ? "ready" : "processing", error: undefined });
  if (a.kind !== "image") prepareSoon(pid, a);
}

async function prepareNow(pid: string, a: Asset, what: { picture: boolean; sound: boolean }) {
  const src = mediaPath(pid, a.file);
  const jobs: Promise<unknown>[] = [];
  if (a.kind === "video" && what.picture) {
    jobs.push(transcode(() => lightCopies(pid, a)));
  }
  if (a.hasAudio && what.sound) {
    jobs.push((async () => {
      const wav = mediaPath(pid, workWav(a.id));
      await exec("ffmpeg", ["-v", "error", "-y", "-i", src, "-map", "0:a:0", "-af", "aresample=16000:async=1:first_pts=0", "-ac", "1", "-c:a", "pcm_s16le", wav]);
      const { levels, silences, beats, bpm } = await analyseWav(wav);
      await writeFile(mediaPath(pid, a.id + ".peaks"), levels.peak);
      await writeFile(mediaPath(pid, a.id + ".db"), Buffer.from(levels.db.buffer));
      await patchAsset(pid, { id: a.id, silences, beats, bpm, ...(a.kind === "audio" ? { status: "ready" as const } : {}) });
      if (a.kind === "video" && !a.madeBy) void transcribe(pid, a.id).catch(() => {});
    })());
  }
  await Promise.all(jobs);
}

// Loading the speech model takes longer than using it, so one process stays up while there is work.
let ears: { child: ReturnType<typeof spawn>; idle?: NodeJS.Timeout } | null = null;
function listen(wav: string, language: string, terms: string[] = []): Promise<{ language: string; words: { t: string; s: number; e: number }[] }> {
  if (!ears) {
    const child = spawn(PYTHON, [path.join(ROOT, "server", "transcribe.py"), process.env.WHISPER_MODEL ?? "small"], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
    calm(child.pid);
    const me = (ears = { child });
    child.on("close", () => { if (ears === me) ears = null; });
    child.on("error", () => { if (ears === me) ears = null; });
    child.stdin!.on("error", () => {});
  }
  const { child } = ears;
  clearTimeout(ears.idle);
  return new Promise((resolve, reject) => {
    let out = "", err = "";
    const end = (f: () => void) => {
      child.stdout!.off("data", data); child.stderr!.off("data", bad); child.off("close", gone); child.off("error", gone);
      if (ears) ears.idle = setTimeout(() => { ears?.child.kill(); ears = null; }, 90_000).unref();
      f();
    };
    const data = (d: Buffer) => {
      out += d.toString("latin1");
      const m = /@@JSON@@([^\n]*)\n/.exec(out);
      if (m) { const j = JSON.parse(Buffer.from(m[1], "latin1").toString("utf8")); end(() => (j.error ? reject(new Error(j.error)) : resolve(j))); }
    };
    const bad = (d: Buffer) => { err = (err + d).slice(-1500); };
    const gone = () => end(() => reject(new Error("The speech model stopped: " + (err.trim().split("\n").at(-1) ?? `is speech recognition installed? ${SETUP}`))));
    child.stdout!.on("data", data); child.stderr!.on("data", bad); child.on("close", gone); child.on("error", gone);
    child.stdin!.write(JSON.stringify({ wav, language: language || null, terms }) + "\n");
  });
}

/** Someone needs this file's words now: do it next. */
export const hurry = (id: string) => speech.first(id);

const running = new Map<string, Promise<void>>();
export function transcribe(pid: string, id: string, language = ""): Promise<void> {
  const key = pid + id;
  const now = running.get(key);
  if (now) return now;
  const job = (async () => {
    await patchAsset(pid, { id, transcriptStatus: "queued" });
    try {
      await speech(async () => {
        await patchAsset(pid, { id, transcriptStatus: "running" });
        const wav = mediaPath(pid, workWav(id)), a = (await getProject(pid)).assets.find((x) => x.id === id)!;
        if (!existsSync(wav)) await exec("ffmpeg", ["-v", "error", "-y", "-i", mediaPath(pid, a.file), "-map", "0:a:0", "-af", "aresample=16000:async=1:first_pts=0", "-ac", "1", "-c:a", "pcm_s16le", wav]);
        const t = await listen(wav, language, [...new Set([...((await getProject(pid)).terms ?? []), ...(await settings()).terms])].slice(0, 120));
        await rm(wav, { force: true }); // easily made again
        const silences = (await getProject(pid)).assets.find((a) => a.id === id)?.silences ?? [];
        await patchAsset(pid, { id, transcript: { ...t, words: alignWords(t.words, silences) }, speakers: undefined, transcriptStatus: "done" });
      }, id);
    } catch (e) {
      console.error("Transcription failed:", (e as Error).message);
      await patchAsset(pid, { id, transcriptStatus: "error" });
      throw e;
    }
  })().finally(() => running.delete(key));
  running.set(key, job);
  return job;
}

const levelCache = new Map<string, Levels>();
export async function levels(pid: string, id: string): Promise<Levels | null> {
  const key = pid + id;
  if (levelCache.has(key)) return levelCache.get(key)!;
  try {
    const [p, d] = await Promise.all([readFile(mediaPath(pid, id + ".peaks")), readFile(mediaPath(pid, id + ".db"))]);
    const l = { peak: new Uint8Array(p), db: new Float32Array(new Uint8Array(d).buffer) };
    levelCache.set(key, l);
    return l;
  } catch { return null; }
}

/** One JPEG of the source at a time, for agents to look at. */
export const sourceFrame = (pid: string, a: Asset, t: number) => frames(() =>
  exec("ffmpeg", ["-v", "error", ...(a.kind === "image" ? [] : ["-ss", String(Math.max(0, Math.min(t, a.duration - 0.05)))]), "-i", mediaPath(pid, a.proxy ?? a.file),
    "-frames:v", "1", "-vf", "scale='if(gt(iw,ih),480,-2)':'if(gt(iw,ih),-2,480)'", "-f", "image2pipe", "-c:v", "mjpeg", "-q:v", "5", "-"]));
