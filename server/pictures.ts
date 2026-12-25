// Pictures made for a project: AI images, cut-outs, frames from the video, and thumbnails.
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { type Asset, type Project, projectDuration, uid, type Clip } from "../shared/model.ts";
import { type Op, EditError } from "../shared/ops.ts";
import { codexImage, engines } from "./engines.ts";
import { exec, importFile, mediaPath } from "./media.ts";
import { renderFrame } from "./render.ts";
import { PYTHON } from "./python.ts";
import { type KeyName, keyFor } from "./settings.ts";
import { type Author, commit, createProject, getProject, listProjects, patchAsset } from "./store.ts";

/** Run something with a scratch folder that is always removed. */
async function scratch<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const d = await mkdtemp(path.join(tmpdir(), "cve-"));
  try { return await fn(d); } finally { await rm(d, { recursive: true, force: true }).catch(() => {}); }
}

/* ---- AI images ---- */
export type Shape = "wide" | "tall" | "square";
const SIZE: Record<Shape, string> = { wide: "1536x1024", tall: "1024x1536", square: "1024x1024" }, RATIO: Record<Shape, string> = { wide: "16:9", tall: "9:16", square: "1:1" };
export const shapeOf = (p: { width: number; height: number }): Shape => (p.width > p.height * 1.15 ? "wide" : p.height > p.width * 1.15 ? "tall" : "square");
const fail = async (who: string, r: Response) => { let t = await r.text(); try { t = JSON.parse(t).error?.message ?? t; } catch { /* plain */ } return new EditError(r.status === 401 || r.status === 403 ? `${who} did not accept that key` : `${who}: ${t.slice(0, 300)}`); };

async function openai(prompt: string, shape: Shape, key: string): Promise<Buffer> {
  const auth = { Authorization: `Bearer ${key}` }, list = await fetch("https://api.openai.com/v1/models", { headers: auth, signal: AbortSignal.timeout(12000) });
  if (!list.ok) throw await fail("OpenAI", list);
  // whichever full image model is newest on this account
  const model = ((await list.json()).data as { id: string; created: number }[]).filter((m) => /^gpt-image/.test(m.id) && !/mini/.test(m.id)).sort((a, b) => b.created - a.created)[0]?.id ?? "gpt-image-1";
  const r = await fetch("https://api.openai.com/v1/images/generations", { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ model, prompt, size: SIZE[shape], n: 1 }), signal: AbortSignal.timeout(240_000) });
  if (!r.ok) throw await fail("OpenAI", r);
  return Buffer.from((await r.json()).data[0].b64_json, "base64");
}
async function google(prompt: string, shape: Shape, key: string): Promise<Buffer> {
  const base = "https://generativelanguage.googleapis.com/v1beta", headers = { "x-goog-api-key": key, "Content-Type": "application/json" };
  const list = await fetch(`${base}/models?pageSize=200`, { headers, signal: AbortSignal.timeout(12000) });
  if (!list.ok) throw await fail("Google", list);
  const model = ((await list.json()).models as { name: string; supportedGenerationMethods?: string[] }[]).filter((m) => /image/.test(m.name) && m.supportedGenerationMethods?.includes("generateContent")).map((m) => m.name).sort().at(-1);
  if (!model) throw new EditError("This Google key has no image model");
  const r = await fetch(`${base}/${model}:generateContent`, { method: "POST", headers, body: JSON.stringify({ contents: [{ parts: [{ text: `${prompt}\n\nAspect ratio ${RATIO[shape]}.` }] }], generationConfig: { responseModalities: ["TEXT", "IMAGE"] } }), signal: AbortSignal.timeout(240_000) });
  if (!r.ok) throw await fail("Google", r);
  const part = (await r.json()).candidates?.[0]?.content?.parts?.find((x: any) => x.inlineData?.data);
  if (!part) throw new EditError("Google did not return a picture. It may have declined the request.");
  return Buffer.from(part.inlineData.data, "base64");
}

export async function imageMakers(): Promise<{ id: string; name: string }[]> {
  const out: { id: string; name: string }[] = [];
  if ((await engines()).find((e) => e.id === "codex")?.ready) out.push({ id: "codex", name: "ChatGPT sign-in" });
  if (await keyFor("openai")) out.push({ id: "openai", name: "OpenAI key" });
  if (await keyFor("google")) out.push({ id: "google", name: "Google key" });
  return out;
}
const NO_MAKER = "Nothing can make pictures yet. Sign in to Codex, or add an OpenAI or Google key in Settings.";
/** Make a picture and put it in the project's media. */
export async function makeImage(pid: string, prompt: string, shape: Shape, by?: string): Promise<Asset> {
  const can = await imageMakers(), pick = can.find((m) => m.id === by) ?? can[0];
  if (!pick) throw new EditError(NO_MAKER);
  if (!prompt.trim()) throw new EditError("Describe the picture");
  return scratch(async (d) => {
    let file: string;
    if (pick.id === "codex") file = await codexImage(`${prompt}\n\nShape: ${shape === "wide" ? "landscape, 16:9" : shape === "tall" ? "portrait, 9:16" : "square"}.`);
    else await writeFile((file = path.join(d, "image.png")), await (pick.id === "openai" ? openai : google)(prompt, shape, (await keyFor(pick.id as KeyName))!));
    const a = await importFile(pid, `${prompt.replace(/[^\p{L}\p{N} ]/gu, "").trim().slice(0, 40) || "AI picture"}${path.extname(file)}`, file);
    await patchAsset(pid, { id: a.id, madeBy: "ai:" + pick.id });
    return { ...a, madeBy: "ai:" + pick.id };
  });
}

/* ---- cut-outs ---- */
const MODEL = process.env.EDITOR_CUTOUT_MODEL ?? "isnet-general-use";
/** The first cut-out downloads its model (about 170 MB) from the rembg project. */
export const cutoutReady = () => existsSync(path.join(process.env.U2NET_HOME ?? path.join(homedir(), ".u2net"), MODEL + ".onnx"));
export async function cutOut(pid: string, id: string): Promise<Asset> {
  const p = await getProject(pid), a = p.assets.find((x) => x.id === id);
  if (a?.kind !== "image") throw new EditError("Choose a picture. For a video, take a frame first.");
  const had = p.assets.find((x) => x.madeBy === "cutout:" + id);
  if (had) return had;
  return scratch(async (d) => {
    const out = path.join(d, "cut.png");
    await exec(PYTHON, [path.join(import.meta.dirname, "cutout.py"), mediaPath(pid, a.file), out, MODEL]).catch((e) => {
      const m = String(e.message);
      throw new EditError(/No module named/.test(m) ? "Cut-outs are not installed yet. Run: npm run setup" : /No clear subject/.test(m) ? "No clear subject was found in that picture" : `The cut-out failed: ${m.slice(-200)}`);
    });
    const c = await importFile(pid, a.name.replace(/\.[^.]+$/, "") + " cut-out.png", out);
    await patchAsset(pid, { id: c.id, madeBy: "cutout:" + id });
    return { ...c, madeBy: "cutout:" + id };
  });
}

/* ---- thumbnails ---- */
export const STILLS = { youtube: { name: "YouTube", width: 1280, height: 720 }, vertical: { name: "Reel cover", width: 1080, height: 1920 }, square: { name: "Square", width: 1080, height: 1080 }, portrait: { name: "Feed", width: 1080, height: 1350 } } as const;
export type StillFormat = keyof typeof STILLS;

/** The clean picture of the video at a moment: no captions, titles or graphics on it. */
async function cleanFrame(video: Project, seconds: number): Promise<Buffer> {
  const bare = (cs: Clip[]): Clip[] => cs.filter((c) => !["captions", "text", "motion"].includes(c.kind)).map((c) => (c.nest ? { ...c, nest: { ...c.nest, clips: bare(c.nest.clips) } } : c));
  const clips = bare(video.clips);
  if (!clips.length) throw new EditError("The video has no picture yet");
  return renderFrame({ ...video, clips }, Math.min(projectDuration(video) - 1, Math.round(seconds * video.fps)), 99999, "png");
}
/** Bring a frame into a thumbnail: a moment of the edited video, or of one source clip. */
export async function grabFrame(still: string, seconds: number, media?: string): Promise<Asset> {
  const of = (await getProject(still)).still?.of;
  if (!of) throw new EditError("This thumbnail does not belong to a video");
  const v = await getProject(of);
  return scratch(async (d) => {
    const f = path.join(d, "frame.png"), a = media ? v.assets.find((x) => x.id === media) : undefined;
    if (media && (!a || a.kind === "audio")) throw new EditError(`No picture "${media}". Available: ${v.assets.filter((x) => x.kind !== "audio").map((x) => `${x.id} (${x.name})`).join(", ")}`);
    if (a) await exec("ffmpeg", ["-v", "error", "-y", ...(a.kind === "video" ? ["-ss", String(Math.max(0, Math.min(seconds, a.duration - 0.05)))] : []), "-i", mediaPath(of, a.file), "-frames:v", "1", f]);
    else await writeFile(f, await cleanFrame(v, seconds));
    return importFile(still, `Frame ${seconds.toFixed(1)}s.png`, f);
  });
}
export async function createStill(of: string, format: StillFormat, name?: string, at?: number): Promise<Project> {
  const v = await getProject(of), s = STILLS[format] ?? STILLS.youtube, n = (await stillsOf(of)).length + 1;
  const p = await createProject(name || `${v.name} thumbnail ${n}`, { width: s.width, height: s.height, still: { of }, tracks: [{ id: "V1", name: "Background", kind: "visual", sync: true }, { id: "V2", name: "Subject", kind: "visual", sync: true }, { id: "V3", name: "Text", kind: "visual", sync: true }] });
  if (at !== undefined) {
    const a = await grabFrame(p.id, at);
    await commit(p.id, [{ type: "add", clip: { kind: "image", assetId: a.id, start: 0, duration: p.fps, trackId: "V1", name: "Background" } }], "Start from a frame", "you");
  }
  return getProject(p.id);
}
export async function stillsOf(pid: string) {
  const all = await listProjects(true);
  return all.filter((x) => x.of === pid);
}

export async function placePicture(pid: string, a: Asset, at: number, seconds: number, author: Author, runId?: string, track?: string) {
  const p = await getProject(pid), id = uid("c"), duration = p.still ? p.fps : Math.max(1, Math.round(seconds * p.fps)), start = p.still ? 0 : Math.round(at * p.fps), cut = /^cutout:|^kit:.*\.(png|webp)$/.test(a.madeBy ?? "");
  // still pictures in a video get a slow push so they do not feel frozen
  const move = p.still ? undefined : { scale: [{ f: 0, v: 1 }, { f: duration, v: 1.1, ease: "linear" as const }] };
  const ops: Op[] = [];
  if (!p.assets.some((x) => x.id === a.id)) ops.push({ type: "addAsset", asset: a });
  ops.push({ type: "add", clip: { id, kind: "image", assetId: a.id, start, duration, trackId: track ?? "V2", keyframes: move, fit: cut ? "contain" : "cover", name: a.name.replace(/\.\w+$/, "") } });
  await commit(pid, ops, `Add ${a.name.slice(0, 40)}`, author, runId);
  return id;
}
