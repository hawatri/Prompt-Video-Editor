// Moving pictures and music made by AI, on the person's own key. These cost money each time, so they are only ever
// started by the person, never by an agent.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { readFile } from "node:fs/promises";
import type { Asset } from "../shared/model.ts";
import { EditError } from "../shared/ops.ts";
import { exec, importFile, mediaPath } from "./media.ts";
import { shapeOf } from "./pictures.ts";
import { keyFor } from "./settings.ts";
import { emit, getProject, patchAsset } from "./store.ts";

export type Maker = { id: string; name: string; kind: "video" | "music"; model: string };
const FAL = { video: "fal-ai/kling-video/v2.5-turbo/pro/text-to-video", image: "fal-ai/kling-video/v2.5-turbo/pro/image-to-video", music: "fal-ai/minimax-music/v2" };
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms)), G = "https://generativelanguage.googleapis.com/v1beta";
export async function makers(): Promise<Maker[]> {
  const out: Maker[] = [];
  if (await keyFor("google")) out.push({ id: "google", name: "Google Veo", kind: "video", model: "" });
  if (await keyFor("fal")) out.push({ id: "fal", name: "fal.ai", kind: "video", model: FAL.video }, { id: "fal", name: "fal.ai", kind: "music", model: FAL.music });
  return out;
}
const bad = async (who: string, r: Response) => { const t = await r.text(); let m = t; try { const j = JSON.parse(t); m = j.error?.message ?? j.detail?.[0]?.msg ?? j.detail ?? t; } catch { /* plain */ } return new EditError(r.status === 401 || r.status === 403 ? `${who} did not accept that key, or it has no credit` : `${who}: ${String(m).slice(0, 300)}`); };

async function veo(prompt: string, ratio: string, seconds: number, first: Buffer | null, key: string): Promise<Buffer> {
  const h = { "x-goog-api-key": key, "Content-Type": "application/json" }, l = await fetch(`${G}/models?pageSize=200`, { headers: h, signal: AbortSignal.timeout(15_000) });
  if (!l.ok) throw await bad("Google", l);
  const model = ((await l.json()).models as { name: string; supportedGenerationMethods?: string[] }[]).filter((m) => /\/veo/.test(m.name) && m.supportedGenerationMethods?.includes("predictLongRunning")).map((m) => m.name).sort().at(-1);
  if (!model) throw new EditError("This Google key has no video model");
  const r = await fetch(`${G}/${model}:predictLongRunning`, { method: "POST", headers: h, body: JSON.stringify({ instances: [{ prompt, ...(first ? { image: { bytesBase64Encoded: first.toString("base64"), mimeType: "image/jpeg" } } : {}) }], parameters: { aspectRatio: ratio, durationSeconds: Math.min(8, Math.max(4, Math.round(seconds / 2) * 2)) } }), signal: AbortSignal.timeout(60_000) });
  if (!r.ok) throw await bad("Google", r);
  const job = (await r.json()).name as string;
  for (let i = 0; i < 120; i++) {
    await pause(6000);
    const s = await fetch(`${G}/${job}`, { headers: h, signal: AbortSignal.timeout(30_000) }), j = s.ok ? await s.json() : null;
    if (!j?.done) continue;
    const uri = j.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri ?? j.response?.generatedVideos?.[0]?.video?.uri;
    if (!uri || !/^https:\/\/generativelanguage\.googleapis\.com\//.test(uri)) throw new EditError(`Google did not return a video. ${j.error?.message ?? "It may have declined the request."}`);
    const f = await fetch(uri, { headers: { "x-goog-api-key": key }, signal: AbortSignal.timeout(180_000) });
    if (!f.ok) throw await bad("Google", f);
    return Buffer.from(await f.arrayBuffer());
  }
  throw new EditError("Google took too long. The video may still appear in your Google account.");
}
async function fal(model: string, input: object, key: string): Promise<{ data: Buffer; url: string }> {
  if (!/^[\w.-]+(\/[\w.-]+){1,6}$/.test(model)) throw new EditError("That is not the name of a fal.ai model");
  const h = { Authorization: `Key ${key}`, "Content-Type": "application/json" }, r = await fetch(`https://queue.fal.run/${model}`, { method: "POST", headers: h, body: JSON.stringify(input), signal: AbortSignal.timeout(60_000) });
  if (!r.ok) throw await bad("fal.ai", r);
  const q = await r.json(), ours = (u: string) => { if (!/^https:\/\/queue\.fal\.run\//.test(u)) throw new EditError("fal.ai answered in an unexpected way"); return u; };
  for (let i = 0; i < 240; i++) {
    await pause(4000);
    const s = await fetch(ours(q.status_url), { headers: h, signal: AbortSignal.timeout(30_000) }), j = s.ok ? await s.json() : null;
    if (j?.status !== "COMPLETED") continue;
    const a = await fetch(ours(q.response_url), { headers: h, signal: AbortSignal.timeout(30_000) });
    if (!a.ok) throw await bad("fal.ai", a);
    const d = await a.json(), url = d.video?.url ?? d.audio?.url ?? d.audio_file?.url ?? d.videos?.[0]?.url;
    if (!url || !/^https:\/\/[\w.-]*fal\.(media|ai|run)\//.test(url)) throw new EditError("fal.ai did not return a file");
    const f = await fetch(url, { signal: AbortSignal.timeout(180_000) });
    if (!f.ok) throw await bad("fal.ai", f);
    return { data: Buffer.from(await f.arrayBuffer()), url };
  }
  throw new EditError("fal.ai took too long. Look in your fal.ai account for the result.");
}
export async function makeMedia(pid: string, o: { by: string; kind: "video" | "music"; prompt: string; seconds?: number; model?: string; from?: string }): Promise<Asset> {
  const p = await getProject(pid), prompt = o.prompt.trim().slice(0, 3000), key = await keyFor(o.by === "google" ? "google" : "fal"), id = `make ${Date.now()}`, label = o.kind === "music" ? "Making music" : "Making a video clip";
  if (!prompt) throw new EditError("Describe what should be made");
  if (!key) throw new EditError("Add the key of this service in Settings first");
  const shape = shapeOf(p), ratio = shape === "tall" ? "9:16" : shape === "square" ? "1:1" : "16:9", pic = p.assets.find((a) => a.id === o.from && a.kind === "image"), d = await mkdtemp(path.join(tmpdir(), "cve-make-"));
  emit(pid, { type: "task", task: { id, label, progress: 0 } });
  try {
    const first = pic ? (await exec("ffmpeg", ["-v", "error", "-i", mediaPath(pid, pic.file), "-vf", "scale='min(1280,iw)':-2", "-frames:v", "1", "-f", "image2pipe", "-c:v", "mjpeg", "-q:v", "3", "-"])) : null, s = o.seconds ?? 5;
    const data = o.by === "google" && o.kind === "video" ? await veo(prompt, ratio === "1:1" ? "16:9" : ratio, s, first, key) : (await fal(o.model || (o.kind === "music" ? FAL.music : first ? FAL.image : FAL.video), o.kind === "music" ? { prompt, lyrics_prompt: "[inst]", duration: s } : { prompt, aspect_ratio: ratio, duration: String(s > 7 ? 10 : 5), ...(first ? { image_url: `data:image/jpeg;base64,${first.toString("base64")}` } : {}) }, key)).data;
    const f = path.join(d, o.kind === "music" ? "made.mp3" : "made.mp4");
    await writeFile(f, data);
    const a = await importFile(pid, `${prompt.replace(/[^\p{L}\p{N} ]/gu, "").trim().slice(0, 40) || "AI"}${path.extname(f)}`, f);
    await patchAsset(pid, { id: a.id, madeBy: `ai:${o.by}` });
    return a;
  } finally { emit(pid, { type: "task", task: { id, label, progress: null } }); await rm(d, { recursive: true, force: true }).catch(() => {}); }
}

/* ---- posting ---- */
export const PLACES = { youtube: "YouTube", tiktok: "TikTok", instagram: "Instagram", facebook: "Facebook", linkedin: "LinkedIn", x: "X", threads: "Threads", pinterest: "Pinterest", bluesky: "Bluesky" } as const;
/** Send a finished export to the person's own accounts through Upload-Post. Called by their click on Post, with everything shown before. */
export async function post(file: string, name: string, o: { user: string; to: string[]; title: string; text: string }): Promise<{ id: string }> {
  const key = await keyFor("uploadpost"), to = o.to.filter((x) => x in PLACES);
  if (!key) throw new EditError("Add your Upload-Post key in Settings first");
  if (!to.length || !o.user.trim() || !o.title.trim()) throw new EditError("Choose where to post, your Upload-Post profile and a title");
  const f = new FormData();
  f.set("user", o.user.trim().slice(0, 100)); f.set("title", o.title.trim().slice(0, 2200)); if (o.text.trim()) f.set("description", o.text.trim().slice(0, 5000));
  for (const x of to) f.append("platform[]", x);
  f.set("async_upload", "true"); f.set("video", new Blob([new Uint8Array(await readFile(file))], { type: "video/mp4" }), name);
  const r = await fetch("https://api.upload-post.com/api/upload", { method: "POST", headers: { Authorization: `Apikey ${key}` }, body: f, signal: AbortSignal.timeout(900_000) }).catch(() => { throw new EditError("Upload-Post could not be reached. Nothing may have been posted: check there before you try again."); });
  if (!r.ok) throw await bad("Upload-Post", r);
  const j = await r.json().catch(() => ({}));
  return { id: String(j.request_id ?? j.job_id ?? "") };
}
