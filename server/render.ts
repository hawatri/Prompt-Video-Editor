import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { cpus } from "node:os";
import path from "node:path";
import { makeCancelSignal, openBrowser, renderMedia, renderStill } from "@remotion/renderer";
import type { VideoConfig } from "remotion";
import { type Project, projectDuration, range, uid } from "../shared/model.ts";
import { pauseCache } from "./cache.ts";
import { exec } from "./media.ts";
import { handOff } from "./handoff.ts";
import { peopleDone, peoplePending } from "./people.ts";
import { toEdl, toSrt } from "../shared/interchange.ts";
import { ROOT, dir, emit, getProject } from "./store.ts";
import { kept } from "./web.ts";

const base = () => `http://127.0.0.1:${process.env.EDITOR_PORT}`;
let bundled: Promise<string> | undefined;
export const getBundle = () => (bundled ??= kept("renderer", ["src/remotion", "shared"], async (outDir) => { const { bundle } = await import("@remotion/bundler"); await bundle({ entryPoint: path.join(ROOT, "src", "remotion", "index.ts"), publicDir: null, rootDir: ROOT, outDir }); })
  .catch((e) => { bundled = undefined; throw e; }));

let browser: ReturnType<typeof openBrowser> | undefined;
// Laptops have two graphics chips, and Windows gives background programs the weak built-in one.
// This asks the NVIDIA driver for the real card. It does nothing on computers without one.
if (process.platform === "win32" && process.env.EDITOR_GPU !== "default") process.env.SHIM_MCCOMPAT ??= "0x800000001";
// Draw with the graphics card: several times faster than the software default. EDITOR_GL=swangle turns it off.
const chromiumOptions = { gl: (process.env.EDITOR_GL ?? (process.platform === "linux" ? "swangle" : "angle")) as "angle" };
const getBrowser = () => (browser ??= openBrowser("chrome", { chromiumOptions }).catch((e) => { browser = undefined; throw e; }));

const setup = (project: Project, quality: "proxy" | "source" = "source") => {
  const inputProps = { project, mediaBase: base(), quality };
  const composition: VideoConfig = {
    id: "Timeline", width: project.width, height: project.height, fps: project.fps, durationInFrames: projectDuration(project),
    defaultProps: {}, props: inputProps, defaultCodec: "h264", defaultOutName: null, defaultVideoImageFormat: null, defaultPixelFormat: null,
    defaultProResProfile: null, defaultSampleRate: null,
  } as VideoConfig;
  return { inputProps, composition };
};

// Frames for agents to look at. Light copies are plenty at this size, several can be made at
// once, and the same frame of the same edit is never rendered twice.
const seen = new Map<string, Promise<Buffer>>();
let active = 0;
const line: (() => void)[] = [];
const MANY = Math.max(2, Math.min(4, Math.floor(cpus().length / 6)));
export function renderFrame(project: Project, frame: number, longEdge = 720, format: "jpeg" | "png" = "jpeg"): Promise<Buffer> {
  const at = Math.max(0, Math.min(projectDuration(project) - 1, Math.round(frame)));
  const key = createHash("sha1").update(JSON.stringify([at, longEdge, format, { ...project, updatedAt: 0, markers: 0, name: "", assets: project.assets.map((a) => [a.id, a.proxy, a.transcript?.words, a.people]) }])).digest("hex");
  const had = seen.get(key);
  if (had) return had;
  const job = (async () => {
    if (active >= MANY) await new Promise<void>((ok) => line.push(ok)); else active++;
    try {
      const [serveUrl, puppeteerInstance] = await Promise.all([getBundle(), getBrowser()]);
      const r = await renderStill({
        ...setup(project, format === "png" ? "source" : "proxy"), serveUrl, puppeteerInstance, imageFormat: format, ...(format === "jpeg" ? { jpegQuality: 80 } : {}), logLevel: "error",
        frame: at, timeoutInMilliseconds: 60000, scale: Math.min(1, longEdge / Math.max(project.width, project.height)),
      });
      return r.buffer!;
    } finally { const n = line.shift(); if (n) n(); else active--; }
  })();
  seen.set(key, job);
  job.catch(() => seen.delete(key));
  if (seen.size > 120) seen.delete(seen.keys().next().value!);
  return job;
}

/** Can the NVIDIA card encode video here? Tried once, for real. */
let canEncode: Promise<boolean> | undefined;
export const gpuEncodes = () => (canEncode ??= process.env.EDITOR_GPU === "default" ? Promise.resolve(false)
  : exec("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=black:s=256x256:d=0.1", "-c:v", "h264_nvenc", "-f", "null", "-"]).then(() => true, () => false));
/** Remotion only offers a fixed bitrate for the card; ask for constant quality instead. */
const nvenc = (settings: string[]) => ({ args }: { type: string; args: string[] }) => {
  if (!args.some((x) => /_nvenc$/.test(x))) return args;
  const kept = args.filter((x, i) => x !== "-b:v" && args[i - 1] !== "-b:v");
  return [...kept.slice(0, -1), ...settings, kept.at(-1)!];
};

/** One stretch of the smooth preview: picture without sound, or the whole sound mix. */
export async function renderPiece(project: Project, out: string, frames: [number, number], cancelSignal: ReturnType<typeof makeCancelSignal>["cancelSignal"], what: "picture" | "sound") {
  const scale = Math.min(1, 1280 / Math.max(project.width, project.height));
  const even = (n: number) => Math.round((n * scale) / 2) * 2, exact = even(project.width) / project.width; // H.264 needs even sizes
  const often = ["-g", "15", "-bf", "0"]; // frequent key frames: scrubbing answers at once
  const encode = (await gpuEncodes()) ? { hardwareAcceleration: "required" as const, ffmpegOverride: nvenc(["-preset", "p4", "-rc", "vbr", "-cq", "23", "-b:v", "0", ...often]) }
    : { crf: 21, x264Preset: "veryfast" as const, ffmpegOverride: ({ args }: { type: string; args: string[] }) => (args.includes("libx264") ? [...args.slice(0, -1), ...often, args.at(-1)!] : args) };
  await renderMedia({
    ...setup(project, "proxy"), serveUrl: await getBundle(), puppeteerInstance: await getBrowser(), outputLocation: out, frameRange: frames, cancelSignal, logLevel: "error", overwrite: true,
    concurrency: 1, // consecutive frames in one page: videos are decoded once, in order
    ...(what === "sound" ? { codec: "wav" as const } : { codec: "h264" as const, muted: true, imageFormat: "jpeg" as const, jpegQuality: 82, pixelFormat: "yuv420p" as const, colorSpace: "bt709" as const, scale: exact, ...encode }),
  });
}
/** How many pieces or pages to render side by side. More than this only makes them fight over the decoder. */
export const LANES = Math.max(1, Math.min(4, Math.floor(cpus().length / 4)));

export type Export = { id: string; name: string; status: "running" | "done" | "error" | "cancelled"; progress: number; stage: string; error?: string; seconds?: number; folder?: boolean };
const exportsByProject = new Map<string, Export[]>();
const cancels = new Map<string, () => void>();
export const listExports = (pid: string) => exportsByProject.get(pid) ?? [];
export const cancelExport = (id: string) => cancels.get(id)?.();

export const FORMATS = {
  mp4: { ext: "mp4", codec: "h264" }, hevc: { ext: "mp4", codec: "h265" }, webm: { ext: "webm", codec: "vp9" }, prores: { ext: "mov", codec: "prores" }, alpha: { ext: "mov", codec: "prores" },
  gif: { ext: "gif", codec: "gif" }, wav: { ext: "wav", codec: "wav" }, mp3: { ext: "mp3", codec: "mp3" },
} as const;
export type Format = keyof typeof FORMATS | "srt" | "edl" | "premiere" | "resolve";
export type ExportOptions = { format: Format; quality: "draft" | "good" | "best"; scale: number; fps?: number; range: boolean; captions: boolean };

type Signal = ReturnType<typeof makeCancelSignal>["cancelSignal"];
type Tick = (progress: number, stage: string) => void;

export async function renderVideo(project: Project, out: string, o: ExportOptions & { transparent?: boolean }, tick: Tick, cancelSignal?: Signal) {
  const f = FORMATS[o.format as keyof typeof FORMATS], alpha = o.format === "alpha" || !!o.transparent, audioOnly = f.codec === "wav" || f.codec === "mp3";
  const p: Project = o.captions ? project : { ...project, clips: project.clips.filter((c) => c.kind !== "captions") };
  const s = setup(p), [a, b] = o.range ? range(p) : [0, projectDuration(p)];
  const inputProps = { ...s.inputProps, transparent: alpha }, composition = { ...s.composition, props: inputProps };
  const common = { ...s, inputProps, composition, serveUrl: await getBundle(), scale: audioOnly ? 1 : o.scale, cancelSignal, logLevel: "error" as const };
  const picture = alpha ? { imageFormat: "png" as const, pixelFormat: "yuva444p10le" as const } : { imageFormat: "jpeg" as const, jpegQuality: o.quality === "best" ? 95 : 85 };

  // GIF, WebM and sound files are made in one go.
  if (f.codec !== "h264" && f.codec !== "h265" && f.codec !== "prores") {
    await renderMedia({
      ...common, chromiumOptions, concurrency: LANES, codec: f.codec, outputLocation: out, frameRange: [a, b - 1], ...(audioOnly ? {} : picture),
      ...(f.codec === "vp9" ? { crf: { best: 24, good: 32, draft: 42 }[o.quality], colorSpace: "bt709" as const } : f.codec === "gif" ? { everyNthFrame: Math.max(1, Math.round(p.fps / 15)), numberOfGifLoops: null } : {}),
      onProgress: ({ progress, stitchStage }) => tick(progress, stitchStage === "muxing" ? "Finishing" : "Rendering"),
    });
    return;
  }

  // Everything else: several stretches side by side, each drawn in order by its own page, so every
  // video is decoded once and forwards. Then the stretches are joined without encoding again.
  const work = await mkdtemp(out + ".parts-"), total = b - a, size = Math.max(Math.round(p.fps * 2), Math.ceil(total / (LANES * 2)));
  const parts = Array.from({ length: Math.ceil(total / size) }, (_, i) => ({ from: a + i * size, to: Math.min(b, a + (i + 1) * size) - 1, file: path.join(work, `${i}.${f.ext}`), done: 0 }));
  const gpu = f.codec !== "prores" && (await gpuEncodes()), sound = path.join(work, "sound.wav");
  const encode = f.codec === "prores" ? { proResProfile: alpha ? "4444" as const : "hq" as const } : gpu
    ? { hardwareAcceleration: "required" as const, ffmpegOverride: nvenc(["-preset", "p6", "-tune", "hq", "-rc", "vbr", "-cq", String({ h264: { best: 17, good: 22, draft: 29 }, h265: { best: 19, good: 25, draft: 32 } }[f.codec][o.quality]), "-b:v", "0", "-spatial-aq", "1"]) }
    : { crf: { h264: { best: 16, good: 20, draft: 27 }, h265: { best: 18, good: 23, draft: 30 } }[f.codec][o.quality], ...(f.codec === "h264" ? { x264Preset: o.quality === "best" ? "medium" as const : o.quality === "good" ? "fast" as const : "veryfast" as const } : {}) };
  // the sound pass skips everything that makes no sound
  const silent = (c: Project["clips"][number]) => c.kind !== "nest" && ((c.kind !== "audio" && c.kind !== "video") || (c.volume === 0 && !c.keyframes?.volume && !c.transition));
  const heard = { ...inputProps, project: { ...p, clips: p.clips.filter((c) => !silent(c)) } };
  const report = () => tick((0.97 * parts.reduce((n, x) => n + x.done, 0)) / total, "Rendering");
  try {
    const todo = [...parts], page = await getBrowser();
    await Promise.all([
      renderMedia({ ...common, inputProps: heard, composition: { ...composition, props: heard }, scale: 1, puppeteerInstance: page, codec: "wav", outputLocation: sound, frameRange: [a, b - 1], concurrency: 2 }),
      ...Array.from({ length: LANES }, async () => {
        for (let x = todo.shift(); x; x = todo.shift()) {
          const me = x;
          await renderMedia({ ...common, ...picture, ...encode, puppeteerInstance: page, codec: f.codec, muted: true, colorSpace: "bt709", outputLocation: me.file, frameRange: [me.from, me.to], concurrency: 1,
            onProgress: ({ renderedFrames }) => { me.done = renderedFrames; report(); } });
        }
      }),
    ]);
    tick(0.98, "Finishing");
    const list = path.join(work, "list.txt");
    await writeFile(list, parts.map((x) => `file '${path.basename(x.file)}'`).join("\n"));
    await exec("ffmpeg", ["-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", list, "-i", sound, "-map", "0:v", "-map", "1:a", "-c:v", "copy", ...(f.codec === "h265" ? ["-tag:v", "hvc1"] : []),
      ...(f.codec === "prores" ? ["-c:a", "pcm_s16le"] : ["-c:a", "aac", "-b:a", "320k", "-movflags", "+faststart"]), out]);
  } finally { await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {}); }
}

export async function startExport(project: Project, o: ExportOptions): Promise<Export> {
  const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
  const safe = project.name.replace(/[^\p{L}\p{N} _-]/gu, "").trim().slice(0, 60) || "video";
  const handoff = o.format === "premiere" || o.format === "resolve";
  const x: Export = { id: uid("x"), name: handoff ? `${safe} for ${o.format === "premiere" ? "Premiere" : "Resolve"} ${stamp}` : `${safe} ${stamp}${{ hevc: " H265", prores: " ProRes", alpha: " transparent" }[o.format as string] ?? ""}.${o.format in FORMATS ? FORMATS[o.format as "mp4"].ext : o.format}`, status: "running", progress: 0, stage: "Preparing", folder: handoff };
  exportsByProject.set(project.id, [x, ...listExports(project.id)]);
  let last = 0;
  const send = () => emit(project.id, { type: "export", export: { ...x } });
  const tick: Tick = (progress, stage) => { x.progress = progress; x.stage = stage; if (Date.now() - last > 250) { last = Date.now(); send(); } };
  const { cancelSignal, cancel } = makeCancelSignal();
  let stopped = false;
  cancels.set(x.id, () => { stopped = true; cancel(); });
  send();
  const t0 = Date.now(), out = dir(project.id, "exports", x.name);
  const resume = pauseCache(); // the export gets the whole machine
  void (async () => {
    await mkdir(dir(project.id, "exports"), { recursive: true });
    if (o.format in FORMATS && peoplePending(project)) { tick(0, "Cutting out the person"); await peopleDone(project.id, 3_600_000, () => stopped); if (stopped) throw new Error("Cancelled"); const now = await getProject(project.id); project = { ...project, assets: project.assets.map((a) => ({ ...a, people: now.assets.find((x) => x.id === a.id)?.people })) }; }
    if (o.format === "srt") await writeFile(out, "\ufeff" + toSrt(project), "utf8");
    else if (o.format === "edl") await writeFile(out, toEdl(project));
    else if (handoff) await handOff(project, out, tick, cancelSignal, () => stopped);
    else await renderVideo(project, out, o, tick, cancelSignal);
    Object.assign(x, { status: "done", progress: 1, stage: "Done", seconds: Math.max(1, Math.round((Date.now() - t0) / 1000)) });
  })().catch((e) => {
    Object.assign(x, stopped ? { status: "cancelled", stage: "Cancelled" } : { status: "error", stage: "Failed", error: String(e.message ?? e).slice(0, 600) });
  }).finally(() => { cancels.delete(x.id); resume(); send(); });
  return x;
}

export async function closeRenderer() {
  if (browser) await (await browser.catch(() => null))?.close({ silent: true });
}

/** A high-quality JPEG under 2 MB, YouTube's limit for thumbnails. */
export async function toJpg(png: Buffer): Promise<Buffer> {
  const { mkdtemp: tmp, readFile } = await import("node:fs/promises"), { tmpdir } = await import("node:os"), d = await tmp(path.join(tmpdir(), "cve-jpg-"));
  try {
    await writeFile(path.join(d, "a.png"), png);
    for (const q of ["2", "4", "7", "12"]) {
      await exec("ffmpeg", ["-v", "error", "-y", "-i", path.join(d, "a.png"), "-frames:v", "1", "-pix_fmt", "yuvj444p", "-q:v", q, path.join(d, "a.jpg")]);
      const b = await readFile(path.join(d, "a.jpg"));
      if (b.length < 2e6 || q === "12") return b;
    }
    throw new Error("unreachable");
  } finally { await rm(d, { recursive: true, force: true }); }
}
