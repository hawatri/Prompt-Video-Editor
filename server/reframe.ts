// Keep the person in frame when footage is wider (or taller) than the video: look where they are a few
// times a second, then set the framing like a camera operator would (shared/framing.ts).
import { spawn } from "node:child_process";
import path from "node:path";
import { type Seen, follow } from "../shared/framing.ts";
import { type Asset, clipEnd, sourceTime } from "../shared/model.ts";
import { type Op, EditError } from "../shared/ops.ts";
import { calm, exec, mediaPath } from "./media.ts";
import { PERSON_MODEL, personReady } from "./people.ts";
import { PYTHON } from "./python.ts";
import { type Author, commit, getProject } from "./store.ts";

const LOOKS = 4; // a second
const known = new Map<string, Promise<{ seen: Seen[]; cuts: number[] }>>();

/** People and shot changes between two source times. Kept while the editor runs: framing is often tried again. */
export function watch(pid: string, a: Asset, from: number, to: number) {
  const key = [pid, a.id, a.file, from.toFixed(1), to.toFixed(1)].join(" ");
  let job = known.get(key);
  if (!job) {
    if (known.size > 200) known.delete(known.keys().next().value!);
    known.set(key, (job = Promise.all([look(pid, a, from, to), a.kind === "image" ? [] : changes(pid, a, from, to)]).then(([seen, cuts]) => ({ seen, cuts }))));
    job.catch(() => known.delete(key));
  }
  return job;
}
async function changes(pid: string, a: Asset, from: number, to: number) {
  const out = (await exec("ffmpeg", ["-v", "error", "-ss", from.toFixed(4), "-t", (to - from).toFixed(4), "-i", mediaPath(pid, a.proxy ?? a.file), "-vf", "scale=320:-2,scdet=t=9:s=1,metadata=print:key=lavfi.scd.time:file=-", "-an", "-f", "null", "-"])).toString();
  return [...out.matchAll(/lavfi\.scd\.time=([\d.]+)/g)].map((m) => +m[1] + from);
}
const look = (pid: string, a: Asset, from: number, to: number) => new Promise<Seen[]>((ok, no) => {
  const c = spawn(PYTHON, [path.join(import.meta.dirname, "track.py"), PERSON_MODEL, mediaPath(pid, a.kind === "image" ? a.file : a.proxy ?? a.file), String(from), String(a.kind === "image" ? 0 : to - from), String(LOOKS)], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  calm(c.pid);
  let out = "", err = "";
  c.stdout.on("data", (d) => (out += d));
  c.stderr.on("data", (d) => (err = (err + d).slice(-2000)));
  c.on("error", () => no(new EditError("Following a person needs Python. Run: npm run setup")));
  c.on("close", (code) => {
    const lacks = /No module named '?(\w+)/.exec(err);
    if (code !== 0) return no(new EditError(lacks ? `Following a person needs the Python package ${lacks[1]}. Run: npm run setup` : `The footage could not be read: ${err.trim().split("\n").at(-1) ?? "unknown error"}`));
    ok(out.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)));
  });
});

/** Set the framing of these clips so the people in them stay in view. */
export async function reframe(pid: string, ids: string[], author: Author, runId?: string): Promise<{ framed: number; fits: number; nobody: string[] }> {
  if (!personReady()) throw new EditError("Following a person needs the cut-out model. The person can install it with the command “Keep the person in frame”, or with the Behind the person switch in the Inspector.");
  const p = await getProject(pid), picked = p.clips.filter((c) => ids.includes(c.id) && (c.kind === "video" || c.kind === "image"));
  if (!picked.length) throw new EditError("Choose a video or picture clip first");
  let fits = 0;
  const nobody: string[] = [], ops: Op[] = [];
  for (const c0 of picked) {
    const a = p.assets.find((x) => x.id === c0.assetId);
    if (!a || a.status !== "ready") throw new EditError(`${c0.name} is still being prepared. Try again in a moment`);
    if (a.width && a.height && Math.abs(Math.log(a.width / a.height / (p.width / p.height))) < 0.015) { fits++; continue; }
    const { seen, cuts } = await watch(pid, a, c0.srcIn, Math.min(a.duration, sourceTime(c0, clipEnd(c0), p.fps)));
    // The timeline may have moved on meanwhile: work with the clip as it is now.
    const now = await getProject(pid), c = now.clips.find((x) => x.id === c0.id);
    if (!c || c.assetId !== c0.assetId) continue;
    const patch = follow(now, c, a, seen, cuts);
    if (patch) ops.push({ type: "update", id: c.id, patch }); else nobody.push(c.name);
  }
  const live = new Set((await getProject(pid)).clips.map((c) => c.id)), todo = ops.filter((o) => o.type === "update" && live.has(o.id));
  if (todo.length) await commit(pid, todo, "Keep the person in frame", author, runId);
  return { framed: todo.length, fits, nobody };
}
