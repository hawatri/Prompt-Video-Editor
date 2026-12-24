import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { bundle } from "@remotion/bundler";
import { makeCancelSignal, openBrowser, renderMedia, renderStill } from "@remotion/renderer";
import type { VideoConfig } from "remotion";
import { type Project, projectDuration, range, uid } from "../shared/model.ts";
import { handOff } from "./handoff.ts";
import { toEdl, toSrt } from "../shared/interchange.ts";
import { ROOT, dir, emit } from "./store.ts";

const base = () => `http://127.0.0.1:${process.env.EDITOR_PORT}`;
let bundled: Promise<string> | undefined;
export const getBundle = () => (bundled ??= bundle({ entryPoint: path.join(ROOT, "src", "remotion", "index.ts"), publicDir: null, rootDir: ROOT })
  .catch((e) => { bundled = undefined; throw e; }));

let browser: ReturnType<typeof openBrowser> | undefined;
const getBrowser = () => (browser ??= openBrowser("chrome").catch((e) => { browser = undefined; throw e; }));

const setup = (project: Project) => {
  const inputProps = { project, mediaBase: base(), quality: "source" as const };
  const composition: VideoConfig = {
    id: "Timeline", width: project.width, height: project.height, fps: project.fps, durationInFrames: projectDuration(project),
    defaultProps: {}, props: inputProps, defaultCodec: "h264", defaultOutName: null, defaultVideoImageFormat: null, defaultPixelFormat: null,
    defaultProResProfile: null, defaultSampleRate: null,
  } as VideoConfig;
  return { inputProps, composition };
};

let still: Promise<unknown> = Promise.resolve();
export function renderFrame(project: Project, frame: number, longEdge = 720, format: "jpeg" | "png" = "jpeg"): Promise<Buffer> {
  const job = still.then(async () => {
    const [serveUrl, puppeteerInstance] = await Promise.all([getBundle(), getBrowser()]);
    const r = await renderStill({
      ...setup(project), serveUrl, puppeteerInstance, imageFormat: format, ...(format === "jpeg" ? { jpegQuality: 80 } : {}), logLevel: "error",
      frame: Math.max(0, Math.min(projectDuration(project) - 1, Math.round(frame))), timeoutInMilliseconds: 45000,
      scale: Math.min(1, longEdge / Math.max(project.width, project.height)),
    });
    return r.buffer!;
  });
  still = job.catch(() => {});
  return job;
}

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
  const f = FORMATS[o.format as keyof typeof FORMATS], alpha = o.format === "alpha" || o.transparent, audioOnly = f.codec === "wav" || f.codec === "mp3";
  const p: Project = o.captions ? project : { ...project, clips: project.clips.filter((c) => c.kind !== "captions") };
  const s = setup(p), [a, b] = o.range ? range(p) : [0, projectDuration(p)];
  const inputProps = { ...s.inputProps, transparent: alpha };
  const lossy = f.codec === "h264" || f.codec === "h265" || f.codec === "vp9";
  const crf = { h264: { best: 16, good: 20, draft: 27 }, h265: { best: 18, good: 23, draft: 30 }, vp9: { best: 24, good: 32, draft: 42 } }[f.codec as "h264"]?.[o.quality];
  await renderMedia({
    ...s, inputProps, composition: { ...s.composition, props: inputProps }, serveUrl: await getBundle(), codec: f.codec, outputLocation: out, frameRange: [a, b - 1],
    ...(lossy ? { crf } : {}), ...(f.codec === "h264" ? { x264Preset: o.quality === "best" ? "medium" as const : o.quality === "good" ? "fast" as const : "veryfast" as const } : {}),
    ...(f.codec === "prores" ? { proResProfile: alpha ? "4444" as const : "hq" as const } : {}), ...(alpha ? { imageFormat: "png" as const, pixelFormat: "yuva444p10le" as const } : audioOnly ? {} : { imageFormat: "jpeg" as const, jpegQuality: o.quality === "best" ? 95 : 85 }),
    ...(f.codec === "gif" ? { everyNthFrame: Math.max(1, Math.round(p.fps / 15)), numberOfGifLoops: null } : audioOnly ? {} : { colorSpace: "bt709" as const }),
    ...(f.codec === "h264" || f.codec === "h265" ? { audioCodec: "aac" as const, audioBitrate: "320k" as const } : {}),
    scale: audioOnly ? 1 : o.scale, cancelSignal, logLevel: "error", onProgress: ({ progress, stitchStage }) => tick(progress, stitchStage === "muxing" ? "Finishing" : "Rendering"),
  });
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
  void (async () => {
    await mkdir(dir(project.id, "exports"), { recursive: true });
    if (o.format === "srt") await writeFile(out, "\ufeff" + toSrt(project), "utf8");
    else if (o.format === "edl") await writeFile(out, toEdl(project));
    else if (handoff) await handOff(project, out, tick, cancelSignal, () => stopped);
    else await renderVideo(project, out, o, tick, cancelSignal);
    Object.assign(x, { status: "done", progress: 1, stage: "Done", seconds: Math.max(1, Math.round((Date.now() - t0) / 1000)) });
  })().catch((e) => {
    Object.assign(x, stopped ? { status: "cancelled", stage: "Cancelled" } : { status: "error", stage: "Failed", error: String(e.message ?? e).slice(0, 600) });
  }).finally(() => { cancels.delete(x.id); send(); });
  return x;
}

export async function closeRenderer() {
  if (browser) await (await browser.catch(() => null))?.close({ silent: true });
}
