import { type Asset, type Clip, clipEnd, sourceTime } from "../shared/model.ts";
import { type Tone, correct, match, tone } from "../shared/measure.ts";
import { EditError, type Op } from "../shared/ops.ts";
import { exec, mediaPath } from "./media.ts";
import { type Author, commit, getProject } from "./store.ts";

/** Five moments of what the clip shows, small. */
async function measure(pid: string, c: Clip, a: Asset, fps: number): Promise<Tone> {
  const from = c.srcIn, to = Math.min(a.duration || 0, sourceTime(c, clipEnd(c), fps)), file = mediaPath(pid, a.proxy ?? a.file), small = ["-vf", "scale=96:-2", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"];
  const parts = a.kind === "image" ? [await exec("ffmpeg", ["-v", "error", "-i", file, "-frames:v", "1", ...small])] : await Promise.all([0.1, 0.3, 0.5, 0.7, 0.9].map((k) => exec("ffmpeg", ["-v", "error", "-ss", (from + (to - from) * k).toFixed(3), "-i", file, "-frames:v", "1", ...small]).catch(() => Buffer.alloc(0))));
  const all = Buffer.concat(parts);
  if (!all.length) throw new EditError(`${a.name} could not be measured`);
  return tone(all);
}
/** Correct clips one by one, or bring them to the look of another clip. */
export async function autoGrade(pid: string, ids: string[], like: string | undefined, author: Author, runId?: string) {
  const p = await getProject(pid), get = (id: string) => { const c = p.clips.find((x) => x.id === id), a = p.assets.find((x) => x.id === c?.assetId); return c && a && (c.kind === "video" || c.kind === "image") ? { c, a } : null; };
  const todo = ids.filter((id) => id !== like).map(get).filter((x) => !!x);
  if (!todo.length) throw new EditError("Select video or picture clips first");
  const model = like ? get(like) : null;
  if (like && !model) throw new EditError("Choose a video or picture clip to match");
  const target = model && (await measure(pid, model.c, model.a, p.fps)), ops: Op[] = [];
  for (const { c, a } of todo) {
    const t = await measure(pid, c, a, p.fps), patch = target ? match(t, target) : correct(t);
    // what the person set by hand on the other clip belongs to its look too
    const own = target && model ? Object.fromEntries((["look", "lookStrength", "lift", "gamma", "gain", "curves", "hsl", "lut", "vignette", "grain"] as const).map((k) => [k, model.c[k]])) : {};
    if (target && model) for (const k of ["brightness", "contrast", "saturation"] as const) patch[k] = +((patch[k] ?? 1) * (model.c[k] ?? 1)).toFixed(3);
    if (target && model) for (const k of ["temperature", "tint"] as const) patch[k] = +Math.max(-1, Math.min(1, (patch[k] ?? 0) + (model.c[k] ?? 0))).toFixed(3);
    ops.push({ type: "update", id: c.id, patch: { ...own, ...patch } });
  }
  await commit(pid, ops, like ? "Match colour" : "Automatic colour", author, runId);
  return ops.map((o) => ({ id: (o as { id: string }).id, ...(o as { patch: Partial<Clip> }).patch }));
}
