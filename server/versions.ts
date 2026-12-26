// Named versions of a project, and one that is kept by itself before each request to the agents.
import { mkdir, readdir, readFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { type Project, uid } from "../shared/model.ts";
import { EditError, type Op } from "../shared/ops.ts";
import { replaceFile } from "./safe.ts";
import { type Author, commit, dir, getProject } from "./store.ts";

export type Version = { id: string; name: string; at: number; auto: boolean; clips: number; seconds: number };
type Kept = Version & { project: Project };
const MOST_AUTO = 20;
const file = (pid: string, id: string) => { if (!/^v_\w+$/.test(id)) throw new EditError("No such version"); return dir(pid, "versions", id + ".json"); };
const read = async (pid: string, id: string): Promise<Kept> => JSON.parse(await readFile(file(pid, id), "utf8").catch(() => { throw new EditError("That version is gone"); }));

const length = (p: Project) => Math.max(0, ...p.clips.map((c) => c.start + c.duration)) / p.fps;
export async function keepVersion(pid: string, name: string, auto = false): Promise<Version | null> {
  const p = await getProject(pid);
  if (auto && !p.clips.length) return null;
  const v: Version = { id: uid("v"), name: name.trim().slice(0, 120) || "Version", at: Date.now(), auto, clips: p.clips.length, seconds: +length(p).toFixed(1) };
  await mkdir(dir(pid, "versions"), { recursive: true });
  await replaceFile(file(pid, v.id), JSON.stringify({ ...v, project: p }));
  if (auto) for (const old of (await listVersions(pid)).filter((x) => x.auto).slice(MOST_AUTO)) await rm(file(pid, old.id), { force: true });
  return v;
}
/** Newest first. */
export async function listVersions(pid: string): Promise<Version[]> {
  const out = await Promise.all((await readdir(dir(pid, "versions")).catch(() => [] as string[])).filter((f) => /^v_\w+\.json$/.test(f)).map(async (f) => { try { const { project: _p, ...v } = await read(pid, f.slice(0, -5)); return v; } catch { return null; } }));
  return out.filter((v): v is Version => !!v).sort((a, b) => b.at - a.at);
}
/** Bring a version back as one step that can be undone. */
export async function restoreVersion(pid: string, id: string, author: Author) {
  const v = await read(pid, id), now = await getProject(pid), old = v.project;
  const back: Op[] = old.assets.filter((a) => !now.assets.some((x) => x.id === a.id) && existsSync(dir(pid, "media", a.file))).map((asset) => ({ type: "addAsset", asset }));
  await commit(pid, [...back, { type: "timeline", from: old }], `Back to “${v.name}”`, author);
}
export async function dropVersion(pid: string, id: string) { await rm(file(pid, id), { force: true }); }
