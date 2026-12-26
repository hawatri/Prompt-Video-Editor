// Find moments in footage by what they show, and in everything that was ever said, across projects.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Asset, Project } from "../shared/model.ts";
import { EditError } from "../shared/ops.ts";
import { calm, exec, mediaPath } from "./media.ts";
import { FOLDER, hasModel, needModel } from "./models.ts";
import { PYTHON, SETUP } from "./python.ts";
import { replaceFile } from "./safe.ts";
import { emit, getProject, listProjects } from "./store.ts";

let eye: { child: ReturnType<typeof spawn>; idle?: NodeJS.Timeout } | null = null, turn: Promise<unknown> = Promise.resolve();
function ask<T>(q: unknown): Promise<T> {
  const job = turn.then(() => new Promise<T>((ok, no) => {
    if (!eye) {
      const child = spawn(PYTHON, [path.join(import.meta.dirname, "clip.py"), FOLDER], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, PYTHONIOENCODING: "utf-8" } }), me = (eye = { child });
      calm(child.pid);
      child.stdin!.on("error", () => {});
      for (const e of ["close", "error"]) child.on(e, () => { if (eye === me) eye = null; });
    }
    const me = eye, { child } = me;
    clearTimeout(me.idle);
    let out = "", err = "";
    const end = (f: () => void) => { child.stdout!.off("data", data); child.stderr!.off("data", bad); child.off("close", gone); child.off("error", gone); me.idle = setTimeout(() => child.kill(), 120_000).unref(); f(); };
    const data = (d: Buffer) => { out += d; const m = /@@JSON@@([^\n]*)\n/.exec(out); if (m) { const j = JSON.parse(m[1]); end(() => (j.error ? no(new Error(j.error)) : ok(j.v))); } };
    const bad = (d: Buffer) => { err = (err + d).slice(-1500); }, gone = () => end(() => no(new EditError(/No module named '?(\w+)/.test(err) ? `Searching footage needs the Python package ${/No module named '?(\w+)/.exec(err)![1]}. ${SETUP}` : `Footage could not be searched. ${SETUP}`)));
    child.stdout!.on("data", data); child.stderr!.on("data", bad); child.on("close", gone); child.on("error", gone);
    child.stdin!.write(JSON.stringify(q) + "\n");
  }));
  turn = job.catch(() => {});
  return job;
}

type Index = { v: 1; file: string; at: number[]; vec: number[][] };
const vectors = (pid: string, a: Asset) => mediaPath(pid, `${a.id}.clip.json`), kept = new Map<string, Index>();
/** One look every two seconds, at most 400 a file. Made once, kept beside the media. */
async function index(pid: string, a: Asset): Promise<Index> {
  const f = vectors(pid, a), k = pid + a.id, had = kept.get(k) ?? (existsSync(f) ? await readFile(f, "utf8").then((t) => JSON.parse(t) as Index, () => null) : null);
  if (had?.v === 1 && had.file === a.file) { kept.set(k, had); return had; }
  const d = await mkdtemp(path.join(tmpdir(), "cve-look-"));
  try {
    const n = a.kind === "image" ? 1 : Math.max(1, Math.min(400, Math.ceil(a.duration / 2))), step = a.kind === "image" ? 0 : a.duration / n;
    await exec("ffmpeg", ["-v", "error", "-y", "-i", mediaPath(pid, a.mini ?? a.proxy ?? a.file), "-vf", a.kind === "image" ? "scale=224:224:force_original_aspect_ratio=decrease" : `fps=${n}/${a.duration}:start_time=0,scale=224:224:force_original_aspect_ratio=decrease`, "-frames:v", String(n), path.join(d, "%04d.jpg")]);
    const files = (await readdir(d)).sort().map((x) => path.join(d, x));
    if (!files.length) throw new Error("no picture");
    const r: Index = { v: 1, file: a.file, at: files.map((_, i) => +((i + 0.5) * step).toFixed(2)), vec: await ask<number[][]>({ pictures: files }) };
    await replaceFile(f, JSON.stringify(r));
    kept.set(k, r);
    return r;
  } finally { await rm(d, { recursive: true, force: true }).catch(() => {}); }
}
export type Hit = { media: string; name: string; at: number; score: number };
const phrases = new Map<string, number[]>();
/** The best moments for a description, at most three from one file. Scores are only good for comparing. */
export async function findFootage(pid: string, query: string, most = 12): Promise<Hit[]> {
  needModel("find");
  query = query.trim().slice(0, 200);
  if (!query) throw new EditError("Say what the footage should show");
  const p = await getProject(pid), seen = p.assets.filter((a) => a.kind !== "audio" && !a.role && a.status === "ready"), out: Hit[] = [];
  if (!phrases.has(query)) { if (phrases.size > 200) phrases.clear(); phrases.set(query, await ask<number[]>({ text: `a photo of ${query}` })); }
  const q = phrases.get(query)!, tell = (progress: number | null) => emit(pid, { type: "task", task: { id: "find", label: "Looking through your footage", progress } });
  let i = 0;
  try {
    for (const a of seen) {
      if (!kept.has(pid + a.id) && !existsSync(vectors(pid, a))) tell(i / seen.length);
      i++;
      const x = await index(pid, a).catch((e) => { if (e instanceof EditError) throw e; console.warn(a.name, e.message); return null; });
      if (!x) continue;
      const l = x.vec.map((v, j) => ({ media: a.id, name: a.name, at: x.at[j], score: v.reduce((s, n, k) => s + n * q[k], 0) })).sort((m, n) => n.score - m.score), mine: Hit[] = [];
      for (const h of l) { if (mine.length >= 3) break; if (!mine.some((m) => Math.abs(m.at - h.at) < 5)) mine.push(h); }
      out.push(...mine);
    }
  } finally { tell(null); }
  return out.sort((a, b) => b.score - a.score).slice(0, most).map((h) => ({ ...h, score: +h.score.toFixed(3) }));
}
export const canFind = () => hasModel("find");

export type Said = { project: string; projectName: string; media: string; name: string; at: number; text: string };
const plain = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}\s]/gu, "");
/** Every place where these words are said. */
export async function findSaid(query: string, only?: string, most = 60): Promise<Said[]> {
  const want = plain(query).split(/\s+/).filter(Boolean), out: Said[] = [];
  if (!want.length) return [];
  for (const x of only ? [{ id: only }] : await listProjects()) {
    const p: Project | null = await getProject(x.id).catch(() => null);
    for (const a of p?.assets ?? []) {
      const w = a.transcript?.words ?? [], t = w.map((y) => plain(y.t).trim());
      for (let i = 0; i + want.length <= t.length; i++) if (want.every((q, k) => (k === want.length - 1 ? t[i + k].startsWith(q) : t[i + k] === q))) {
        out.push({ project: p!.id, projectName: p!.name, media: a.id, name: a.name, at: w[i].s, text: w.slice(Math.max(0, i - 6), i + want.length + 8).map((y) => y.t).join(" ") });
        if (out.length >= most) return out;
        i += want.length - 1;
      }
    }
  }
  return out;
}
