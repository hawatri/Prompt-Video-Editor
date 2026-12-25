// Opening a project after the editor was closed or killed in the middle of something: clear away half-made
// files, and finish preparing what was imported.
import { readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { resumeMedia } from "./media.ts";
import { dir } from "./store.ts";

/** Files under passing names. Only the ones from before this start: newer ones are being written right now. */
const PASSING: [string, RegExp][] = [["media", /^part-|\.tmp-person\.(png|mp4)$|\.trf$/], ["exports", /\.parts-/], ["parts", /^(tmp|list)-/], ["cache", /^tmp-|\.m4a\.wav$/]];
const BORN = performance.timeOrigin;
export async function sweep(pid: string, before = BORN) {
  for (const [sub, like] of PASSING) for (const f of await readdir(dir(pid, sub)).catch(() => [] as string[])) {
    if (!like.test(f)) continue;
    const full = path.join(dir(pid, sub), f), s = await stat(full).catch(() => null);
    if (s && s.mtimeMs < before) await rm(full, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {});
  }
}

const done = new Map<string, Promise<void>>();
/** Once per project after each start of the editor. */
export function recover(pid: string): Promise<void> {
  let job = done.get(pid);
  if (!job) done.set(pid, (job = sweep(pid).then(() => void resumeMedia(pid).catch((e) => console.error("Could not go on with the import:", e.message)))));
  return job;
}
