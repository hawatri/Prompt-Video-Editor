import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { type Asset, type Project, newProject, projectDuration, uid } from "../shared/model.ts";
import { type Op, applyOps, EditError } from "../shared/ops.ts";

export const ROOT = path.resolve(import.meta.dirname, "..");
/** What the editor makes for itself and can make again. An installed copy keeps it outside its own folder, which may be read-only. */
export const CACHE = process.env.EDITOR_CACHE ?? path.join(ROOT, ".cache");
export const PROJECTS = process.env.EDITOR_PROJECTS ?? path.join(ROOT, "projects");
// A project's folder is named after the project, with its id at the end: "Summer reel p_ab12cd".
const folders = new Map<string, string>();
const idOf = (folder: string) => /(?:^|\s)(p_[a-z0-9]+)$/i.exec(folder)?.[1];
const scan = () => { for (const f of existsSync(PROJECTS) ? readdirSync(PROJECTS) : []) { const id = idOf(f); if (id) folders.set(id, f); } };
scan();
export const dir = (id: string, ...rest: string[]) => {
  if (!/^[a-z0-9_-]+$/i.test(id)) throw new EditError("Bad project id");
  if (!folders.has(id)) scan();
  return path.join(PROJECTS, folders.get(id) ?? id, ...rest);
};

export type Author = "you" | "agent";
type Entry = { before: Project; label: string; author: Author; runId?: string };
type Open = { project: Project; undo: Entry[]; redo: Entry[]; saving?: Promise<void>; dirty: boolean };
const open = new Map<string, Open>();

type Listener = (projectId: string, msg: Record<string, unknown>) => void;
const listeners = new Set<Listener>();
const saved = new Set<(p: Project) => void>();
export const onSaved = (l: (p: Project) => void) => void saved.add(l);
export const onMessage = (l: Listener) => void listeners.add(l);
export const emit: Listener = (id, msg) => listeners.forEach((l) => l(id, msg));

/** Put a freshly written file in the place of the old one. On Windows a virus scanner or backup that is just reading the old file makes that fail for a moment. */
export async function swapIn(tmp: string, to: string) {
  for (let i = 1; ; i++) try { return await rename(tmp, to); } catch (e) {
    if (i > 12 || !["EPERM", "EACCES", "EBUSY"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e;
    await new Promise((r) => setTimeout(r, 15 * i));
  }
}

async function save(id: string, o: Open) {
  o.dirty = true;
  if (o.saving) return;
  o.saving = (async () => {
    while (o.dirty) {
      o.dirty = false;
      const f = dir(id, "project.json");
      await writeFile(f + ".tmp", JSON.stringify(o.project));
      await swapIn(f + ".tmp", f);
      saved.forEach((l) => l(o.project));
      await new Promise((r) => setTimeout(r, 200));
    }
  })().catch((e) => console.error("Could not save project", id, e)).finally(() => {
    o.saving = undefined;
    if (o.dirty) void save(id, o);
  });
}

export async function createProject(name: string, o: Partial<Project> = {}) {
  const p = newProject(uid("p"), name, o);
  folders.set(p.id, `${name.replace(/[^\p{L}\p{N} _-]/gu, "").trim().slice(0, 50) || "Untitled"} ${p.id}`);
  await mkdir(dir(p.id, "media"), { recursive: true });
  await mkdir(dir(p.id, "exports"), { recursive: true });
  open.set(p.id, { project: p, undo: [], redo: [], dirty: false });
  await writeFile(dir(p.id, "project.json"), JSON.stringify(p));
  return p;
}

/** A picture that already exists: the film strip or the image of the first thing on the main track. */
function coverOf(p: Project): string | null {
  for (const c of [...(p.clips ?? [])].sort((a, b) => +(b.trackId === "V1") - +(a.trackId === "V1") || a.start - b.start)) {
    const a = p.assets.find((x) => x.id === c.assetId && x.kind !== "audio" && x.status === "ready");
    if (a) return `/media/${p.id}/${a.kind === "image" ? a.file : `${a.id}.strip.jpg`}`;
  }
  return null;
}
/** Videos, or with `stills` the thumbnails that belong to them. */
export async function listProjects(stills = false) {
  const out: { id: string; name: string; updatedAt: number; of?: string; width: number; height: number; seconds: number; cover: string | null }[] = [];
  for (const f of await readdir(PROJECTS).catch(() => [] as string[])) {
    const id = idOf(f) ?? f;
    const p = open.get(id)?.project ?? (await readFile(path.join(PROJECTS, f, "project.json"), "utf8").then(JSON.parse, () => null));
    if (p && !!p.still === stills) out.push({ id: p.id, name: p.name, updatedAt: p.updatedAt, of: p.still?.of, width: p.width, height: p.height, seconds: p.clips?.length ? projectDuration(p) / p.fps : 0, cover: coverOf(p) });
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

const loading = new Map<string, Promise<Open>>();
async function get(id: string): Promise<Open> {
  const o = open.get(id);
  if (o) return o;
  let l = loading.get(id);
  if (!l) {
    l = readFile(dir(id, "project.json"), "utf8").then(
      (s) => {
        const n: Open = { project: JSON.parse(s), undo: [], redo: [], dirty: false };
        open.set(id, n);
        return n;
      },
      () => { throw new EditError("Project not found"); },
    ).finally(() => loading.delete(id));
    loading.set(id, l);
  }
  return l;
}
export const getProject = async (id: string) => (await get(id)).project;

export const snapshot = async (id: string) => {
  const o = await get(id);
  const last = o.undo.at(-1), next = o.redo.at(-1);
  return { type: "project", project: o.project, undo: last?.label ?? null, redo: next?.label ?? null, undoRun: last?.runId ?? null };
};

const changed = (a: Project, b: Project) => {
  const old = new Map(a.clips.map((c) => [c.id, JSON.stringify(c)]));
  return b.clips.filter((c) => old.get(c.id) !== JSON.stringify(c)).map((c) => c.id);
};

async function publish(id: string, o: Open, before: Project, author: Author, label: string, runId?: string, ops?: Op[]) {
  void save(id, o);
  emit(id, { ...(await snapshot(id)), change: { author, label, runId, ops: author === "agent" ? ops : undefined, ids: changed(before, o.project) } });
}

export async function commit(id: string, ops: Op[], label: string, author: Author, runId?: string) {
  const o = await get(id);
  const before = o.project;
  const r = applyOps(before, ops, true); // shares the media list: copying hour-long transcripts made every step slow and heavy
  o.project = r.project;
  o.undo.push({ before, label, author, runId });
  if (o.undo.length > 300) o.undo.shift();
  o.redo = [];
  await publish(id, o, before, author, label, runId, ops);
  return r;
}

// Media facts (proxies, automatic transcripts) arrive in the background and are not edits, so
// undo must not lose them: patchAsset writes them into every remembered step as well. Edits to
// media (corrected words, imported subtitles) are in the steps themselves and do undo.
const restore = (target: Project, now: Project): Project => {
  return { ...target, assets: target.assets.concat(now.assets.filter((a) => !target.assets.some((x) => x.id === a.id))), updatedAt: Date.now() };
};

export async function undo(id: string, which: "undo" | "redo") {
  const o = await get(id);
  const from = which === "undo" ? o.undo : o.redo, to = which === "undo" ? o.redo : o.undo;
  const e = from.pop();
  if (!e) return;
  const now = o.project;
  to.push({ ...e, before: now });
  o.project = restore(e.before, now);
  await publish(id, o, now, "you", which);
}

/** Every step still in memory: done ones first, then ones that can be redone. */
export async function history(id: string) {
  const o = await get(id), slim = (e: Entry) => ({ label: e.label, author: e.author });
  return { done: o.undo.map(slim), undone: [...o.redo].reverse().map(slim) };
}
export async function jump(id: string, to: number) {
  const o = await get(id);
  while (o.undo.length > Math.max(0, to)) await undo(id, "undo");
  while (o.undo.length < to && o.redo.length) await undo(id, "redo");
}

/** Undo everything one prompt did, as long as nothing else was edited since. */
export async function undoRun(id: string, runIds: Set<string>) {
  const o = await get(id);
  let n = 0;
  while (o.undo.length && runIds.has(o.undo.at(-1)!.runId ?? "")) {
    await undo(id, "undo");
    n++;
  }
  if (!n) throw new EditError("Newer edits sit on top of this one. Undo those first (Ctrl+Z).");
}

/** Background facts about media; not part of undo history. */
export async function patchAsset(id: string, asset: Partial<Asset> & { id: string }) {
  const o = await get(id);
  const i = o.project.assets.findIndex((a) => a.id === asset.id);
  const assets = [...o.project.assets];
  if (i < 0) assets.push(asset as Asset);
  else assets[i] = { ...assets[i], ...asset };
  o.project = { ...o.project, assets };
  for (const e of [...o.undo, ...o.redo])
    if (e.before.assets.some((a) => a.id === asset.id)) e.before = { ...e.before, assets: e.before.assets.map((a) => (a.id === asset.id ? { ...a, ...asset } : a)) };
  void save(id, o);
  emit(id, await snapshot(id));
}

/** Let go of a project that is about to be deleted. */
export async function forget(id: string) {
  const o = open.get(id);
  if (o) { o.dirty = false; while (o.saving) await o.saving; }
  open.delete(id);
  folders.delete(id);
}

export async function flush() {
  for (const o of open.values()) while (o.saving) await o.saving;
}
