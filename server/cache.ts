// The smooth preview. The timeline is rendered in the background in 2-second pieces and joined
// into one ordinary video, so playing thirteen layers costs the browser the same as playing one.
// Each piece is named after a fingerprint of what is on screen in it: after an edit, only the
// pieces that really changed are rendered again.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { makeCancelSignal } from "@remotion/renderer";
import { captionLines } from "../shared/captions.ts";
import { type Project, clipEnd, projectDuration } from "../shared/model.ts";
import { exec } from "./media.ts";
import { LANES, renderPiece } from "./render.ts";
import { dir, emit, getProject } from "./store.ts";

const VERSION = 4, SECONDS = 2;
export type CacheState = { updatedAt: number; ready: boolean[]; piece: number; file: string | null; sound: string | null };
const latest = new Map<string, CacheState>();
export const cacheState = (pid: string) => latest.get(pid) ?? null;

const hash = (x: unknown) => createHash("sha1").update(JSON.stringify(x)).digest("hex").slice(0, 16);
const look = (p: Project) => [VERSION, p.width, p.height, p.fps, p.tracks.map((t) => [t.id, !!t.hidden])];

/** Everything that can affect the picture between two frames. */
export function pieceKey(p: Project, from: number, to: number): string {
  const pad = p.fps * 3; // a transition can keep the clip before it on screen
  const clips = p.clips.filter((c) => c.kind !== "audio" && !c.disabled && c.start < to && clipEnd(c) + pad > from).map(({ volume: _v, name: _n, tag: _t, groupId: _g, fadeIn, fadeOut, ...c }) => ({ ...c, fadeIn, fadeOut }));
  const media = p.assets.filter((a) => clips.some((c) => c.assetId === a.id)).map((a) => [a.id, a.file, a.proxy, a.mini]);
  const words = clips.filter((c) => c.kind === "captions").map((c) => captionLines(p, p.clips.find((x) => x.id === c.id)!).filter((l) => l.from < to && l.to > from));
  return hash([look(p), from, to, clips, media, words]);
}
const soundKey = (p: Project) => hash([VERSION, p.fps, projectDuration(p), p.tracks.map((t) => [t.id, t.muted, t.hidden, t.solo, t.volume]),
  p.clips.filter((c) => c.kind === "audio" || c.kind === "video").filter((c) => !c.disabled).map((c) => [c.trackId, c.assetId, c.start, c.duration, c.srcIn, c.speed, c.volume, c.fadeIn, c.fadeOut, c.keyframes?.volume, c.transition, c.transitionFrames])]);

type Job = { timer?: NodeJS.Timeout; cancel?: () => void; running?: Promise<void>; again?: boolean };
const jobs = new Map<string, Job>();
let paused = 0;
/** Give the machine to something more urgent (an export) for a while. */
export const pauseCache = () => { paused++; for (const j of jobs.values()) j.cancel?.(); return () => { paused--; for (const id of jobs.keys()) schedule(id, 1000); }; };

export function schedule(pid: string, wait = 1500) {
  let j = jobs.get(pid);
  if (!j) jobs.set(pid, (j = {}));
  const job = j;
  clearTimeout(job.timer);
  job.cancel?.(); // finished pieces are kept
  job.timer = setTimeout(() => {
    if (job.running) { job.again = true; return; }
    if (paused) return;
    job.running = build(pid, job).catch((e) => { if (!/cancel|aborted/i.test(String(e?.message))) console.error("Smooth preview:", String(e?.message ?? e).slice(0, 300)); })
      .finally(() => { job.running = undefined; job.cancel = undefined; if (job.again) { job.again = false; schedule(pid, 300); } });
  }, wait);
}
export const stopCache = (pid: string) => { const j = jobs.get(pid); if (j) { clearTimeout(j.timer); j.again = false; j.cancel?.(); jobs.delete(pid); } };

async function build(pid: string, job: Job) {
  const p = await getProject(pid);
  if (!p.clips.length) return;
  // Previews are made from the light copies; wait until those exist.
  if (p.assets.some((a) => a.kind === "video" && !a.mini && a.status !== "error" && p.clips.some((c) => c.assetId === a.id))) return schedule(pid, 3000);
  const folder = dir(pid, "cache"), at = (f: string) => path.join(folder, f), total = projectDuration(p), piece = Math.round(p.fps * SECONDS);
  await mkdir(folder, { recursive: true });
  const { cancelSignal, cancel } = makeCancelSignal();
  let stopped = false;
  job.cancel = () => { stopped = true; cancel(); };
  const check = () => { if (stopped) throw new Error("cancelled"); };
  const parts = Array.from({ length: Math.ceil(total / piece) }, (_, i) => { const a = i * piece, b = Math.min(total, a + piece); return { a, b, file: `${pieceKey(p, a, b)}.mp4` }; });
  const sound = soundKey(p) + ".m4a", whole = `preview-${hash([parts.map((x) => x.file), sound])}.mp4`;
  const state: CacheState = { updatedAt: p.updatedAt, ready: parts.map((x) => existsSync(at(x.file))), piece, file: null, sound: null };
  const send = () => { latest.set(pid, { ...state, ready: [...state.ready] }); emit(pid, { type: "cache", cache: latest.get(pid) }); };
  if (!existsSync(at(whole))) {
    send();
    const audio = existsSync(at(sound)) ? null : (async () => {
      await renderPiece({ ...p, clips: p.clips.filter((c) => c.kind === "audio" || c.kind === "video") }, at(sound + ".wav"), [0, total - 1], cancelSignal, "sound");
      await exec("ffmpeg", ["-v", "error", "-y", "-i", at(sound + ".wav"), "-c:a", "aac", "-b:a", "192k", "-ar", "48000", at("tmp-" + sound)]);
      await rm(at(sound + ".wav"), { force: true });
      await rename(at("tmp-" + sound), at(sound));
    })();
    audio?.catch(() => {}); // reported by the await below
    const todo = parts.map((x, i) => ({ ...x, i })).filter((x) => !state.ready[x.i]);
    await Promise.all(Array.from({ length: LANES }, async () => {
      for (let x = todo.shift(); x; x = todo.shift()) {
        check();
        await renderPiece(p, at("tmp-" + x.file), [x.a, x.b - 1], cancelSignal, "picture");
        await rename(at("tmp-" + x.file), at(x.file));
        state.ready[x.i] = true;
        send();
      }
    }));
    await audio;
    check();
    const list = at("list.txt");
    await writeFile(list, parts.map((x) => `file '${x.file}'`).join("\n"));
    await exec("ffmpeg", ["-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", list, "-i", at(sound), "-map", "0:v", "-map", "1:a", "-c", "copy", "-movflags", "+faststart", at("tmp-" + whole)]);
    await rename(at("tmp-" + whole), at(whole));
  }
  state.file = whole;
  state.sound = sound;
  send();
  await tidy(folder, new Set([whole, sound, ...parts.map((x) => x.file)]));
}

/** Keep what the current edit uses, plus recent pieces so undo is instant, up to 400 MB. */
async function tidy(folder: string, keep: Set<string>) {
  const now = new Date(), files = await Promise.all((await readdir(folder)).map(async (f) => ({ f, s: await stat(path.join(folder, f)).catch(() => null) })));
  let size = 0;
  for (const { f } of files) if (keep.has(f)) await utimes(path.join(folder, f), now, now).catch(() => {});
  const old = files.filter((x) => x.s && !keep.has(x.f)).sort((a, b) => b.s!.mtimeMs - a.s!.mtimeMs);
  for (const { f, s } of old) {
    size += s!.size;
    const joined = f.startsWith("preview-") && Date.now() - s!.mtimeMs > 60_000, broken = f.startsWith("tmp-") && Date.now() - s!.mtimeMs > 600_000;
    if (size > 400e6 || joined || broken) await rm(path.join(folder, f), { force: true }).catch(() => {});
  }
}
