import { renderHdr } from "./hdr.ts";
import { soundsDone, soundsPending } from "./sounds.ts";
import { type FileCheck, checkFile } from "./quality.ts";
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, statfs, utimes, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { cpus } from "node:os";
import path from "node:path";
import { makeCancelSignal, openBrowser, renderMedia, renderStill } from "@remotion/renderer";
import type { VideoConfig } from "remotion";
import { type Project, allClips, clipEnd, projectDuration, range, uid } from "../shared/model.ts";
import { EditError } from "../shared/ops.ts";
import { pauseCache, pieceKey, soundKey } from "./cache.ts";
import { exec } from "./media.ts";
import { handOff } from "./handoff.ts";
import { peopleDone, peoplePending } from "./people.ts";
import { toEdl, toSrt, toVtt } from "../shared/interchange.ts";
import { ROOT, dir, emit, getProject } from "./store.ts";
import { plain, readSafe, replaceFile, swap } from "./safe.ts";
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
  const key = createHash("sha1").update(JSON.stringify([at, longEdge, format, { ...project, updatedAt: 0, markers: 0, name: "", assets: project.assets.map((a) => [a.id, a.proxy, a.transcript?.words, a.people, a.translations]) }])).digest("hex");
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

export type Export = {
  id: string; name: string; status: "running" | "done" | "error" | "cancelled" | "stopped"; progress: number; stage: string; error?: string; seconds?: number; folder?: boolean;
  auto?: boolean; // made by itself after the agents finished
  left?: number; // seconds to go, once there is something to judge by
  reused?: number; // 0..1, how much of the picture came from earlier exports
  size?: number; at?: number;
  check?: FileCheck; // what a look at the finished file found
  options?: ExportOptions; // how it was asked for, to start it again
};
const exportsByProject = new Map<string, Export[]>();
const cancels = new Map<string, () => void>();
export const listExports = (pid: string) => exportsByProject.get(pid) ?? [];
export const cancelExport = (id: string) => cancels.get(id)?.();
/* Exports under way are written down, so one that is cut off by a crash or by closing the editor can be started again. */
const noted = new Map<string, Promise<void>>();
const noteExports = (pid: string) => replaceFile(dir(pid, "exports.json"), JSON.stringify(listExports(pid).filter((x) => (x.status === "running" || x.status === "stopped") && x.options).map(({ id, name, folder, auto, at, options }) => ({ id, name, folder, auto, at, options })))).catch((e) => console.error("Could not note the export:", e.message));
function earlier(pid: string) {
  let job = noted.get(pid);
  if (!job) noted.set(pid, (job = (async () => {
    const old = (await readSafe<Export[]>(dir(pid, "exports.json"), Array.isArray)).value ?? [];
    const cut = old.filter((x) => x?.name && x.options && !existsSync(dir(pid, "exports", path.basename(x.name)))).map((x): Export => ({ ...x, status: "stopped", progress: 0, stage: "Stopped when the editor closed" })); // a file only gets its name when it is finished
    if (cut.length) exportsByProject.set(pid, [...listExports(pid), ...cut.slice(0, 5)]);
  })().catch(() => {})));
  return job;
}
const drop = async (pid: string, id: string) => {
  await earlier(pid);
  const x = listExports(pid).find((y) => y.id === id);
  if (!x || x.status === "running" || x.status === "done") throw new EditError("That export is no longer there");
  exportsByProject.set(pid, listExports(pid).filter((y) => y !== x));
  return x;
};
/** Export again, as it was asked for then, with the video as it is now. Stretches that were finished are not drawn again. */
export async function restartExport(pid: string, id: string): Promise<Export> {
  const x = await drop(pid, id), again = await startExport(await getProject(pid), x.options!).catch((e) => { exportsByProject.set(pid, [x, ...listExports(pid)]); throw e; });
  emit(pid, { type: "exports", exports: await allExports(pid) });
  return again;
}
export async function dismissExport(pid: string, id: string) { await drop(pid, id); await noteExports(pid); emit(pid, { type: "exports", exports: await allExports(pid) }); }
/** Exports of this session, then the files earlier sessions left in the exports folder. */
export async function allExports(pid: string): Promise<Export[]> {
  await earlier(pid);
  const now = listExports(pid), known = new Set(now.map((x) => x.name));
  const old = await Promise.all((await readdir(dir(pid, "exports"), { withFileTypes: true }).catch(() => [])).filter((e) => !known.has(e.name) && !/^\.|\.parts-/.test(e.name)).map(async (e): Promise<Export | null> => {
    const s = await stat(dir(pid, "exports", e.name)).catch(() => null);
    return s && { id: "old_" + e.name, name: e.name, status: "done", progress: 1, stage: "Done", at: s.mtimeMs, ...(e.isDirectory() ? { folder: true } : { size: s.size }) };
  }));
  return [...now, ...old.filter((x) => x !== null).sort((a, b) => b.at! - a.at!).slice(0, 50)];
}

export const FORMATS = {
  mp4: { ext: "mp4", codec: "h264" }, hevc: { ext: "mp4", codec: "h265" }, webm: { ext: "webm", codec: "vp9" }, prores: { ext: "mov", codec: "prores" }, alpha: { ext: "mov", codec: "prores" },
  hdr: { ext: "mp4", codec: "h265" }, gif: { ext: "gif", codec: "gif" }, wav: { ext: "wav", codec: "wav" }, mp3: { ext: "mp3", codec: "mp3" },
} as const;
export type Format = keyof typeof FORMATS | "srt" | "vtt" | "edl" | "premiere" | "resolve" | "finalcut" | "capcut";
export type ExportOptions = { format: Format; quality: "draft" | "good" | "best"; scale: number; fps?: number; range: boolean; captions: boolean; level?: boolean; looks?: boolean; lang?: string }; // lang: subtitles in a translation
/** Is an export of this project using its kept pieces right now? */
export const exporting = (pid: string) => listExports(pid).some((x) => x.status === "running");

// Finished stretches of picture are kept, named after everything that is on screen in them and how
// they were encoded. The next export only draws the stretches that changed.
const STRETCH = 2, SPARE = 1e9; // seconds; bytes kept beyond what the last export used
const sha = (x: unknown) => createHash("sha1").update(JSON.stringify(x)).digest("hex").slice(0, 20);
/** Size and date of every media file, in case an original was changed outside the editor. */
async function stamps(p: Project) {
  const all = await Promise.all(p.assets.map(async (a) => { const s = await stat(dir(p.id, "media", a.file)).catch(() => null); return [a.id, `${s?.size} ${Math.round(s?.mtimeMs ?? 0)}`] as const; }));
  const of = new Map(all), reach = Math.max(0, ...p.clips.map((c) => c.transitionFrames ?? 0));
  return (from: number, to: number) => [...new Set(allClips(p.clips.filter((c) => c.start < to && clipEnd(c) + reach > from)).map((c) => c.assetId))].map((id) => id && of.get(id));
}
async function tidy(folder: string, used: Set<string>) {
  const files = await Promise.all((await readdir(folder)).filter((f) => !used.has(f)).map(async (f) => ({ f: path.join(folder, f), s: await stat(path.join(folder, f)).catch(() => null) })));
  let size = 0;
  for (const { f, s } of files.filter((x) => x.s).sort((a, b) => b.s!.mtimeMs - a.s!.mtimeMs)) if ((size += s!.size) > SPARE || /^(tmp|list)-/.test(path.basename(f))) await rm(f, { force: true }).catch(() => {});
}

/** Gain that brings a mix to the loudness phones and streaming sites play at (-14 LUFS), with peaks held under full scale. */
export async function levelling(wav: string): Promise<string[]> {
  const out = (await exec("ffmpeg", ["-v", "error", "-i", wav, "-af", "ebur128=metadata=1,ametadata=mode=print:key=lavfi.r128.I:file=-", "-f", "null", "-"])).toString();
  const now = Number(/.*lavfi\.r128\.I=(-?[\d.]+)/s.exec(out)?.[1]);
  if (!Number.isFinite(now) || now <= -60) return []; // silent
  return ["-af", `volume=${Math.min(20, -14 - now).toFixed(2)}dB,alimiter=limit=0.84:level=false:latency=true,aresample=48000`];
}

/** Bytes an export may take, on the safe side. */
function roughSize(p: Project, o: ExportOptions): number {
  const s = projectDuration(p) / p.fps, px = p.width * p.height * o.scale ** 2 * p.fps;
  return s * px * (({ prores: 0.55, alpha: 1.1, mp4: 0.035, hevc: 0.03, hdr: 1.2, webm: 0.03, gif: 0.2 } as Record<string, number>)[o.format] ?? 0) + s * 200_000;
}
type Signal = ReturnType<typeof makeCancelSignal>["cancelSignal"];
type Tick = (progress: number, stage: string) => void;

export async function renderVideo(project: Project, out: string, o: ExportOptions & { transparent?: boolean }, tick: Tick, cancelSignal?: Signal, keep?: { folder: string; note: (reused: number) => void }) {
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
  const work = await mkdtemp(out + ".parts-"), total = b - a, size = keep ? Math.round(p.fps * STRETCH) : Math.max(Math.round(p.fps * 2), Math.ceil(total / (LANES * 2)));
  const gpu = f.codec !== "prores" && (await gpuEncodes());
  const encode = f.codec === "prores" ? { proResProfile: alpha ? "4444" as const : "hq" as const } : gpu
    ? { hardwareAcceleration: "required" as const, ffmpegOverride: nvenc(["-preset", "p6", "-tune", "hq", "-rc", "vbr", "-cq", String({ h264: { best: 17, good: 22, draft: 29 }, h265: { best: 19, good: 25, draft: 32 } }[f.codec][o.quality]), "-b:v", "0", "-spatial-aq", "1"]) }
    : { crf: { h264: { best: 16, good: 20, draft: 27 }, h265: { best: 18, good: 23, draft: 30 } }[f.codec][o.quality], ...(f.codec === "h264" ? { x264Preset: o.quality === "best" ? "medium" as const : o.quality === "good" ? "fast" as const : "veryfast" as const } : {}) };
  // the sound pass skips everything that makes no sound
  const silent = (c: Project["clips"][number]) => c.kind !== "nest" && ((c.kind !== "audio" && c.kind !== "video") || (c.volume === 0 && !c.keyframes?.volume && !c.transition));
  const heard = { ...inputProps, project: { ...p, clips: p.clips.filter((c) => !silent(c)) } };
  if (keep) await mkdir(keep.folder, { recursive: true });
  const home = keep?.folder ?? work, me = uid("t"), stamp = keep && (await stamps(p));
  const made = keep && [await readFile(path.join(common.serveUrl, ".made"), "utf8").catch(() => me), f.codec, gpu, o.quality, o.scale, alpha]; // the renderer's own code, and the encoding
  // Stretches start on whole multiples, so the same moment is always cut the same way.
  const parts: { from: number; to: number; file: string; done: number }[] = [];
  for (let from = a; from < b; ) { const to = Math.min(b, keep ? (Math.floor(from / size) + 1) * size : from + size); parts.push({ from, to: to - 1, file: made ? `${sha([made, pieceKey(p, from, to), stamp!(from, to)])}.${f.ext}` : `${parts.length}.${f.ext}`, done: 0 }); from = to; }
  const sound = made ? `${sha([made[0], soundKey(p), a, b, stamp!(a, b)])}.wav` : "sound.wav", at = (n: string) => path.join(home, n), list = at(`list-${me}.txt`);
  const report = () => tick((0.97 * parts.reduce((n, x) => n + x.done, 0)) / total, "Rendering");
  /** Make a file under a passing name, so a cancelled one is never taken for a finished one. */
  const make = async (name: string, how: (tmp: string) => Promise<unknown>) => { const tmp = at(`tmp-${me}-${name}`); await how(tmp); await rename(tmp, at(name)).catch((e) => { if (!existsSync(at(name))) throw e; }); }; // another export may just have made the same one
  try {
    const missing = parts.filter((x) => !keep || !existsSync(at(x.file))), page = await getBrowser(), now = new Date();
    for (const x of parts) if (!missing.includes(x)) { x.done = x.to - x.from + 1; await utimes(at(x.file), now, now).catch(() => {}); }
    keep?.note(1 - missing.reduce((n, x) => n + x.to - x.from + 1, 0) / total);
    report();
    // When only a few stretches are missing they are shared out over all lanes in shorter ones.
    const share = Math.max(1, Math.floor(LANES / Math.max(1, missing.length)));
    const todo = missing.flatMap((x) => {
      const len = x.to - x.from + 1, n = Math.min(share, Math.max(1, Math.floor(len / 12))), cut = (k: number) => x.from + Math.round((len * k) / n), whole = { x, left: n, bits: [] as string[] };
      return Array.from({ length: n }, (_, k) => { whole.bits.push(n > 1 ? `tmp-${me}-${k}-${x.file}` : x.file); return { whole, k, from: cut(k), to: cut(k + 1) - 1, done: 0 }; });
    });
    await Promise.all([
      keep && existsSync(at(sound)) ? null : make(sound, (tmp) => renderMedia({ ...common, inputProps: heard, composition: { ...composition, props: heard }, scale: 1, puppeteerInstance: page, codec: "wav", outputLocation: tmp, frameRange: [a, b - 1], concurrency: 2 })),
      ...Array.from({ length: LANES }, async () => {
        for (let job = todo.shift(); job; job = todo.shift()) {
          const { whole, k, from, to } = job, mine = job, { x, bits } = whole;
          await make(bits[k], (tmp) => renderMedia({ ...common, ...picture, ...encode, puppeteerInstance: page, codec: f.codec as "h264" | "h265" | "prores", muted: true, colorSpace: "bt709", outputLocation: tmp, frameRange: [from, to], concurrency: 1,
            onProgress: ({ renderedFrames }) => { x.done += renderedFrames - mine.done; mine.done = renderedFrames; report(); } }));
          if (--whole.left || bits.length < 2) continue;
          const own = at(`list-${me}-${x.file}.txt`);
          await writeFile(own, bits.map((n) => `file '${n}'`).join("\n"));
          await make(x.file, (tmp) => exec("ffmpeg", ["-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", own, "-c", "copy", tmp]));
        }
      }),
    ]);
    tick(0.98, "Finishing");
    await writeFile(list, parts.map((x) => `file '${x.file}'`).join("\n"));
    const whole = path.join(work, `whole.${f.ext}`);
    await exec("ffmpeg", ["-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", list, "-i", at(sound), "-map", "0:v", "-map", "1:a", "-c:v", "copy", ...(f.codec === "h265" ? ["-tag:v", "hvc1"] : []), ...(o.level ? await levelling(at(sound)) : []),
      ...(f.codec === "prores" ? ["-c:a", "pcm_s16le"] : ["-c:a", "aac", "-b:a", "320k", "-movflags", "+faststart"]), whole]);
    await swap(whole, out);
    return new Set([sound, ...parts.map((x) => x.file)]);
  } finally {
    if (keep) for (const n of await readdir(home).catch(() => [] as string[])) if (/^(tmp|list)-/.test(n) && n.includes(me)) await rm(at(n), { force: true }).catch(() => {}); await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {}); }
}

export async function startExport(project: Project, o: ExportOptions, auto = false): Promise<Export> {
  if (!project.clips.length) throw new EditError("There is nothing on the timeline to export yet");
  await earlier(project.id);
  const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
  const safe = project.name.replace(/[^\p{L}\p{N} _-]/gu, "").trim().slice(0, 60) || "video";
  const PROGRAMS: Partial<Record<Format, string>> = { premiere: "Premiere", resolve: "Resolve", finalcut: "Final Cut", capcut: "CapCut" }, handoff = o.format in PROGRAMS;
  const x: Export = { id: uid("x"), name: handoff ? `${safe} for ${PROGRAMS[o.format]} ${stamp}` : `${safe} ${stamp}${(o.format === "srt" || o.format === "vtt") && o.lang ? `.${o.lang}` : ""}${{ hevc: " H265", prores: " ProRes", alpha: " transparent", hdr: " HDR" }[o.format as string] ?? ""}.${o.format in FORMATS ? FORMATS[o.format as "mp4"].ext : o.format}`, status: "running", progress: 0, stage: "Preparing", folder: handoff, at: Date.now(), options: o, ...(auto ? { auto } : {}) };
  // two in the same second (a double click, or one by hand while one starts by itself) must not share a file
  for (let i = 2, n = x.name; listExports(project.id).some((y) => y.name === x.name); i++) x.name = n.replace(/(\.\w+)?$/, (e) => ` ${i}${e}`);
  exportsByProject.set(project.id, [x, ...listExports(project.id)]);
  void noteExports(project.id);
  let last = 0;
  const send = () => emit(project.id, { type: "export", export: { ...x } });
  let first: { at: number; progress: number } | null = null; // what is reused is there at once and says nothing about speed
  const tick: Tick = (progress, stage) => { x.progress = progress; x.stage = stage; if (stage !== "Rendering") first = null; else first ??= { at: Date.now(), progress };
    const gone = first ? progress - first.progress : 0; x.left = first && gone > 0.03 ? Math.round(((Date.now() - first.at) / 1000 / gone) * (1 - progress)) : undefined; if (Date.now() - last > 250) { last = Date.now(); send(); } };
  const { cancelSignal, cancel } = makeCancelSignal();
  let stopped = false, hdrNotes: string[] = [];
  cancels.set(x.id, () => { stopped = true; cancel(); });
  send();
  const t0 = Date.now(), out = dir(project.id, "exports", x.name);
  let making: string | undefined; // where files are made that are written in one go: only a finished one gets its name
  const passing = async () => path.join((making = await mkdtemp(out + ".parts-")), x.name);
  const resume = pauseCache(); // the export gets the whole machine
  void (async () => {
    await mkdir(dir(project.id, "exports"), { recursive: true });
    const disk = await statfs(dir(project.id)).catch(() => null), need = roughSize(project, o);
    if (disk && disk.bavail * disk.bsize < need * 1.3 + 3e8) throw new Error(`Not enough room on the disk: about ${Math.ceil((need * 1.3 + 3e8) / 1e9)} GB is needed, ${(disk.bavail * disk.bsize / 1e9).toFixed(1)} GB is free`);
    if (o.format in FORMATS && soundsPending(project)) { tick(0, "Preparing sound"); await soundsDone(project.id, () => stopped); if (stopped) throw new Error("Cancelled"); const now = await getProject(project.id); project = { ...project, assets: project.assets.map((a) => ({ ...a, sounds: now.assets.find((x) => x.id === a.id)?.sounds })) }; }
    if (o.format in FORMATS && peoplePending(project)) { tick(0, "Cutting out the person"); await peopleDone(project.id, 3_600_000, () => stopped); if (stopped) throw new Error("Cancelled"); const now = await getProject(project.id); project = { ...project, assets: project.assets.map((a) => ({ ...a, people: now.assets.find((x) => x.id === a.id)?.people })) }; }
    if (o.format === "srt") await replaceFile(out, "\ufeff" + toSrt(project, o.lang));
    else if (o.format === "vtt") await replaceFile(out, toVtt(project, o.lang));
    else if (o.format === "edl") await replaceFile(out, toEdl(project));
    else if (handoff) { const to = await passing(); await handOff(project, to, tick, cancelSignal, () => stopped, out, o.format === "finalcut" ? "fcpxml" : o.format === "capcut" ? "capcut" : "xml", !!o.looks); await swap(to, out); }
    else {
      const folder = dir(project.id, "parts"), keep = o.format === "mp4" || o.format === "hevc" ? { folder, note: (n: number) => { x.reused = n; } } : undefined;
      const whole = ["mp4", "hevc", "prores", "alpha"].includes(o.format), to = whole ? out : await passing();
      if (o.format === "hdr") {
        const shown = o.captions ? project : { ...project, clips: project.clips.filter((c) => c.kind !== "captions") }, [from, end] = o.range ? range(shown) : [0, projectDuration(shown)];
        hdrNotes = await renderHdr(shown, to, { from, to: end, scale: o.scale, quality: o.quality, gpu: await gpuEncodes(), level: async (f) => (o.level ? levelling(f) : []) }, (over, f) => renderVideo(over, f, { ...o, format: "alpha", captions: true }, (n, s) => tick(n * 0.85, s === "Finishing" ? "Rendering" : s), cancelSignal), tick, () => stopped);
      }
      const used = o.format === "hdr" ? undefined : await renderVideo(project, to, o, tick, cancelSignal, keep);
      if (!whole) await swap(to, out);
      if (keep && used && listExports(project.id).filter((y) => y.status === "running").length === 1) await tidy(folder, used);
    }
    if (!handoff) x.size = (await stat(out)).size;
    if (["mp4", "hevc", "webm", "prores", "hdr"].includes(o.format)) { tick(0.99, "Checking the file"); const [a, b] = o.range ? range(project) : [0, projectDuration(project)]; x.check = await checkFile(out, project, a, b).catch((e) => { console.warn("Could not check the export:", e.message); return undefined; }); if (hdrNotes.length) x.check = { ...(x.check ?? { ok: true }), ok: false, notes: [...hdrNotes, ...(x.check?.notes ?? [])] }; }
    Object.assign(x, { left: undefined, at: Date.now(), status: "done", progress: 1, stage: "Done", seconds: Math.max(1, Math.round((Date.now() - t0) / 1000)) });
  })().catch((e) => {
    Object.assign(x, stopped ? { status: "cancelled", stage: "Cancelled" } : { status: "error", stage: "Failed", error: plain(e, "a file of this export").slice(0, 600) });
  }).finally(() => { cancels.delete(x.id); void noteExports(project.id); if (making) void rm(making, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {}); resume(); send(); });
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
