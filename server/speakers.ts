// Who is speaking (speakers.py), stored on the transcript's words as one step that can be undone.
import { spawn } from "node:child_process";
import { rm } from "node:fs/promises";
import path from "node:path";
import { EditError } from "../shared/ops.ts";
import { allClips } from "../shared/model.ts";
import { stretches } from "../shared/speakers.ts";
import { calm, exec, mediaPath } from "./media.ts";
import { PYTHON } from "./python.ts";
import { type Author, commit, getProject } from "./store.ts";

type Heard = { who: (number | null)[]; speakers: number; sure: number };
const listen = (ask: object) => new Promise<Heard>((ok, no) => {
  const c = spawn(PYTHON, [path.join(import.meta.dirname, "speakers.py")], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } });
  calm(c.pid);
  let out = "", err = "";
  c.stdout.on("data", (d) => (out += d));
  c.stderr.on("data", (d) => (err = (err + d).slice(-2000)));
  c.stdin.on("error", () => {});
  c.on("error", () => no(new EditError("Finding who speaks needs Python. Run: npm run setup")));
  c.on("close", (code) => {
    if (code === 0) try { return ok(JSON.parse(out)); } catch { /* told below */ }
    const lacks = /No module named '?(\w+)/.exec(err);
    no(new EditError(lacks ? `Finding who speaks needs the Python package ${lacks[1]}. Run: npm run setup` : `The voices could not be compared: ${err.trim().split("\n").at(-1) || "unknown error"}`));
  });
  c.stdin.end(JSON.stringify(ask));
});

let line: Promise<unknown> = Promise.resolve(); // one file at a time
export type Found = { id: string; name: string; speakers: number; sure: number };
/** Listen to these files (or every file that speaks on the timeline) and mark who says what. `count`: how many people, when known. */
export async function findSpeakers(pid: string, ids: string[] | undefined, count: number, author: Author, runId?: string): Promise<Found[]> {
  const p = await getProject(pid), used = new Set(allClips(p.clips).map((c) => c.assetId));
  const files = p.assets.filter((a) => (ids?.length ? ids.includes(a.id) : used.has(a.id)) && a.transcript?.words.length);
  if (!files.length) throw new EditError("There is no transcript to work with yet. Wait for “Transcribed”, or put a clip with speech on the timeline.");
  const job = line.then(async () => {
    const out: (Found & { who: Heard["who"]; stamp: string })[] = [], stamp = (w: { s: number; e: number }[]) => w.map((x) => x.s).join();
    for (const a of files) {
      const words = a.transcript!.words, wav = mediaPath(pid, `${a.id}.voices.wav`);
      try {
        await exec("ffmpeg", ["-v", "error", "-y", "-i", mediaPath(pid, a.file), "-map", "0:a:0", "-af", "aresample=16000:async=1:first_pts=0", "-ac", "1", "-c:a", "pcm_s16le", wav]);
        const r = await listen({ wav, words: words.map((w) => [w.s, w.e]), silences: a.silences ?? [], count: Math.max(0, Math.min(6, Math.round(count) || 0)) });
        out.push({ id: a.id, name: a.name, stamp: stamp(words), ...r });
      } finally { await rm(wav, { force: true }).catch(() => {}); }
    }
    const now = await getProject(pid), good = out.filter((x) => { const w = now.assets.find((a) => a.id === x.id)?.transcript?.words; return w && stamp(w) === x.stamp && x.speakers > 0; });
    if (!good.length) throw new EditError("The transcript changed meanwhile, or nobody can be heard clearly. Try again.");
    await commit(pid, good.map((x) => ({ type: "speakers", assetId: x.id, names: Array.from({ length: x.speakers }, (_, i) => ({ name: `Speaker ${i + 1}` })), who: stretches(x.who) })), "Find who is speaking", author, runId);
    return good.map(({ id, name, speakers, sure }) => ({ id, name, speakers, sure }));
  });
  line = job.catch(() => {});
  return job;
}
