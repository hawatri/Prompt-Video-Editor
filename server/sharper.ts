// Small or soft footage, drawn again larger and sharper. Only the part a clip uses, since every picture takes a while.
import { spawn } from "node:child_process";
import { rename, rm } from "node:fs/promises";
import path from "node:path";
import { type Asset, clipEnd, sourceTime, uid } from "../shared/model.ts";
import { EditError } from "../shared/ops.ts";
import { calm, finishDerived, mediaPath } from "./media.ts";
import { FOLDER, needModel } from "./models.ts";
import { PYTHON, SETUP } from "./python.ts";
import { type Author, commit, emit, getProject } from "./store.ts";

const LONGEST = 120, running = new Map<string, () => void>();
export function stopTask(id: string) { running.get(id)?.(); }
/** Twice the size, at least Full HD and at most 4K, in the shape of the original. */
export function target(w: number, h: number): [number, number] {
  const side = Math.min(w, h), to = Math.min(2160, Math.max(1080, side * 2)), k = Math.max(1, to / side), even = (v: number) => Math.round((v * k) / 2) * 2;
  return [even(w), even(h)];
}
/** The words of a piece of a file, in the time of the piece. */
export function piece(a: Asset, from: number, to: number): Asset {
  const at = (t: number) => +Math.min(to - from, Math.max(0, t - from)).toFixed(3), words = a.transcript?.words.filter((w) => w.e > from && w.s < to);
  // translations point at words by number, so they only fit an uncut list
  return { ...a, translations: words && words.length === a.transcript!.words.length ? a.translations : undefined, ...(a.transcript ? { transcript: { ...a.transcript, words: words!.map((w) => ({ ...w, s: at(w.s), e: at(w.e) })) } } : {}) };
}
export async function sharpen(pid: string, clipId: string, author: Author, runId?: string): Promise<{ id: string }> {
  needModel("sharp");
  const p = await getProject(pid), c = p.clips.find((x) => x.id === clipId), a = p.assets.find((x) => x.id === c?.assetId);
  if (!c || c.kind !== "video" || !a) throw new EditError("Choose a video clip");
  const src = a.sdr ?? a.file, from = Math.max(0, c.srcIn - 0.5), to = Math.min(a.duration, sourceTime(c, clipEnd(c), p.fps) + 0.5), made = `sharper:${a.id}:${from.toFixed(2)}-${to.toFixed(2)}`, have = p.assets.find((x) => x.madeBy === made && x.status === "ready");
  if (/^sharper:/.test(a.madeBy ?? "")) throw new EditError("This clip is made sharper already");
  if (to - from > LONGEST) throw new EditError(`Up to ${LONGEST / 60} minutes at a time. Split the clip and choose the part that needs it`);
  const use = async (id: string) => { const now = (await getProject(pid)).clips.find((x) => x.id === c.id); if (!now || now.assetId !== a.id) throw new EditError("The clip was changed meanwhile. The sharper file is in Media"); await commit(pid, [{ type: "update", id: c.id, patch: { assetId: id, srcIn: Math.max(0, +(now.srcIn - from).toFixed(4)) } }], "Make sharper", author, runId); return { id }; };
  if (have) return use(have.id);
  const [w, h] = target(a.width || 1280, a.height || 720), id = uid("m"), file = `${id}.mp4`, part = mediaPath(pid, `part-${file}`), key = `sharper ${c.id}`;
  if (running.has(key)) throw new EditError("This clip is being worked on");
  let stopped = false;
  const tell = (progress: number | null, left?: number, error?: string) => emit(pid, { type: "task", task: { id: key, label: left ? `Making it sharper, about ${left > 90 ? `${Math.round(left / 60)} min` : `${Math.max(1, Math.round(left))} s`} left` : "Making it sharper", progress, error, stop: true } });
  tell(0);
  try {
    await new Promise<void>((ok, no) => {
      const k = spawn(PYTHON, [path.join(import.meta.dirname, "sharper.py"), path.join(FOLDER, "realesr-general-x4v3.pth"), mediaPath(pid, src), part, from.toFixed(4), (to - from).toFixed(4), String(w), String(h)], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      calm(k.pid); running.set(key, () => { stopped = true; k.kill(); });
      let err = "", last = 0;
      k.stdout.on("data", (d) => { const m = [...String(d).matchAll(/@@ ([\d.]+) (\d+)/g)].at(-1); if (m && Date.now() - last > 700) { last = Date.now(); tell(+m[1], +m[2]); } });
      k.stderr.on("data", (d) => (err = (err + d).slice(-2000)));
      k.on("error", () => no(new EditError(`This needs Python. ${SETUP}`)));
      k.on("close", (code) => { const lacks = /No module named '?(\w+)/.exec(err); if (code || stopped) no(new EditError(stopped ? "Stopped" : lacks ? `This needs the Python package ${lacks[1]}. ${SETUP}` : `It could not be made sharper: ${err.trim().split("\n").at(-1) ?? "unknown error"}`)); else ok(); });
    });
    await rename(part, mediaPath(pid, file));
    await finishDerived(pid, piece(a, from, to), id, file, made, `${a.name.replace(/\.[^.]+$/, "")} (sharper)`, true);
    const r = await use(id); tell(null); return r;
  } catch (e) { tell(null, undefined, stopped ? undefined : (e as Error).message); if (stopped) throw new EditError("Stopped. The clip is as it was"); throw e; } finally { running.delete(key); await rm(part, { force: true }).catch(() => {}); }
}
