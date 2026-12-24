import { spawn } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { type Asset, uid } from "../shared/model.ts";
import { EditError } from "../shared/ops.ts";
import { type Levels, alignWords, analyseWav } from "./analysis.ts";
import { ROOT, dir, getProject, patchAsset } from "./store.ts";

export function exec(cmd: string, args: string[], opts: { env?: NodeJS.ProcessEnv; cwd?: string } = {}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const c = spawn(cmd, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env: opts.env, cwd: opts.cwd });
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
  const waiting: (() => void)[] = [];
  return async <T>(fn: () => Promise<T>): Promise<T> => {
    if (active >= width) await new Promise<void>((r) => waiting.push(r));
    else active++;
    try { return await fn(); } finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
};
const transcode = queue(2);
const speech = queue(1);
const frames = queue(4);

export const mediaPath = (pid: string, ...f: string[]) => dir(pid, "media", ...f);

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
  };
}

export async function importStream(pid: string, name: string, body: Readable, role?: Asset["role"]): Promise<Asset> {
  await getProject(pid);
  const id = uid("m");
  const ext = path.extname(name).toLowerCase().replace(/[^.a-z0-9]/g, "").slice(0, 8);
  const file = id + ext;
  await mkdir(mediaPath(pid), { recursive: true });
  const full = mediaPath(pid, file);
  try {
    await pipeline(body, createWriteStream(full));
    const asset: Asset = { id, name: path.basename(name), file, status: "processing", ...(role ? { role } : {}), ...(await probe(full)) };
    if (asset.kind === "image") asset.status = "ready";
    await patchAsset(pid, asset);
    if (asset.kind !== "image") void prepare(pid, asset).catch((e) => patchAsset(pid, { id, status: "error", error: String(e.message ?? e) }));
    return asset;
  } catch (e) {
    await rm(full, { force: true });
    throw e instanceof EditError ? e : new EditError(`Could not read ${name}: ${(e as Error).message}`);
  }
}

/** Register a file made from another one (reversed, cleaned up...). Sound-only changes keep the transcript. */
export async function finishDerived(pid: string, from: Asset, id: string, file: string, madeBy: string, name: string, keepsWords: boolean): Promise<Asset> {
  const info = await probe(mediaPath(pid, file));
  const a: Asset = { id, name, file, status: "processing", madeBy, ...info, ...(keepsWords ? { transcript: from.transcript, transcriptStatus: from.transcriptStatus } : {}) };
  await patchAsset(pid, a);
  try { await prepare(pid, a); } catch (e) { await patchAsset(pid, { id, status: "error", error: String((e as Error).message) }); throw e; }
  return (await getProject(pid)).assets.find((x) => x.id === id)!;
}
export const importFile = (pid: string, name: string, file: string) => importStream(pid, name, createReadStream(file));

async function makeProxy(src: string, out: string) {
  const vf = "scale='if(gt(iw,ih),min(1280,iw),-2)':'if(gt(iw,ih),-2,min(1280,ih))',pad=ceil(iw/2)*2:ceil(ih/2)*2,format=yuv420p";
  const run = (enc: string[]) => exec("ffmpeg", ["-v", "error", "-y", "-i", src, "-map", "0:v:0", "-map", "0:a:0?", "-vf", vf, "-fps_mode", "vfr",
    ...enc, "-g", "15", "-c:a", "aac", "-b:a", "160k", "-ac", "2", "-movflags", "+faststart", out]);
  // Short GOPs make scrubbing and cuts land instantly. Use the GPU when there is one.
  await run(["-c:v", "h264_nvenc", "-preset", "p4", "-cq", "25", "-bf", "0"])
    .catch(() => run(["-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-bf", "0"]));
}

async function prepare(pid: string, a: Asset) {
  const src = mediaPath(pid, a.file);
  const jobs: Promise<unknown>[] = [];
  if (a.kind === "video") {
    jobs.push(transcode(async () => {
      const proxy = a.id + ".proxy.mp4", out = mediaPath(pid, proxy);
      await makeProxy(src, out);
      const n = Math.max(1, Math.min(100, Math.ceil(a.duration)));
      await exec("ffmpeg", ["-v", "error", "-y", "-i", out, "-vf", `fps=${n}/${a.duration},scale=-2:80,tile=${n}x1`, "-frames:v", "1", "-q:v", "5", mediaPath(pid, a.id + ".strip.jpg")])
        .catch((e) => console.warn("No filmstrip for", a.name, e.message));
      await patchAsset(pid, { id: a.id, proxy, status: "ready" });
    }));
  }
  if (a.hasAudio) {
    jobs.push((async () => {
      const wav = mediaPath(pid, a.id + ".wav");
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
        const out = (await exec("python", [path.join(ROOT, "server", "transcribe.py"), mediaPath(pid, id + ".wav"), process.env.WHISPER_MODEL ?? "small", language],
          { env: { ...process.env, PYTHONIOENCODING: "utf-8" } })).toString("utf8");
        const t = JSON.parse(out.split("@@JSON@@")[1]);
        const silences = (await getProject(pid)).assets.find((a) => a.id === id)?.silences ?? [];
        await patchAsset(pid, { id, transcript: { ...t, words: alignWords(t.words, silences) }, transcriptStatus: "done" });
      });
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
