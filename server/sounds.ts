// Makes the sound that goes with the settings in clip.sound, in the background, one file per media file and set of
// settings. The changed sound is as long as the original, so every trim and slip stays right.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { type Asset, type Project, allClips } from "../shared/model.ts";
import { type Sound, soundGraph, soundId, soundOf } from "../shared/sound.ts";
import { exec, mediaPath } from "./media.ts";
import { swap } from "./safe.ts";
import { getProject, note, patchAsset } from "./store.ts";

const failed = new Set<string>();
const wanted = (p: Project) => allClips(p.clips).flatMap((c) => { const a = p.assets.find((x) => x.id === c.assetId); return c.sound && a?.hasAudio && soundOf(c, a) === null && !failed.has(p.id + a.id + soundId(c.sound)) ? [{ a, s: c.sound }] : []; });
export const soundsPending = (p: Project) => wanted(p).length > 0;

const busy = new Map<string, Promise<void>>();
export function makeSounds(p: Project): Promise<void> {
  const now = busy.get(p.id);
  if (now) return now;
  if (!soundsPending(p)) return Promise.resolve();
  const job = (async () => { for (let w = wanted(await getProject(p.id))[0]; w; w = wanted(await getProject(p.id))[0]) { const { a, s } = w; await make(p.id, a, s).catch((e) => { failed.add(p.id + a.id + soundId(s)); note(`The sound of ${a.name} could not be changed, so it plays as it was: ${(e as Error).message}`, p.id); }); } })()
    .catch((e) => console.error("Sound:", e.message)).finally(() => busy.delete(p.id));
  busy.set(p.id, job);
  return job;
}
export async function soundsDone(pid: string, stopped = () => false) { while (!stopped() && soundsPending(await getProject(pid))) await Promise.race([makeSounds(await getProject(pid)), new Promise((r) => setTimeout(r, 500))]); }

async function make(pid: string, a: Asset, s: Sound) {
  const key = soundId(s), file = `${a.id}.sound-${createHash("sha1").update(key).digest("hex").slice(0, 12)}.m4a`, out = mediaPath(pid, file), tmp = mediaPath(pid, `part-${file}`);
  if (!existsSync(out)) {
    try { await exec("ffmpeg", ["-v", "error", "-y", "-i", mediaPath(pid, a.file), "-filter_complex", soundGraph(s), "-map", "[out]", "-t", String(a.duration), "-c:a", "aac", "-b:a", "256k", "-ar", "48000", tmp]); await swap(tmp, out); }
    finally { await rm(tmp, { force: true }).catch(() => {}); }
  }
  const old = (await getProject(pid)).assets.find((x) => x.id === a.id)?.sounds ?? [];
  await patchAsset(pid, { id: a.id, sounds: [...old.filter((x) => x.key !== key), { key, file }].slice(-24) });
}
