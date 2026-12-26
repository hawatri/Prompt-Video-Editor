import { mkdir, readdir, stat } from "node:fs/promises";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { type Asset, type Project, newProject, projectDuration, uid } from "../shared/model.ts";
import { type Op, MEDIA_OPS, applyOps, EditError } from "../shared/ops.ts";
import { type Saved, delta, share, unfold } from "../shared/steps.ts";
import { type Found, mirror, peek, readSafe, replaceFile } from "./safe.ts";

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
export type Entry = { before: Project; label: string; author: Author; runId?: string; at?: number; text?: string; media?: boolean }; // text: the step as it is kept on disk; media: it changes facts of media files
type Open = { project: Project; undo: Entry[]; redo: Entry[]; saving?: Promise<void>; dirty: boolean; steps?: boolean; gone?: boolean; quiet?: NodeJS.Timeout };
const open = new Map<string, Open>();

type Listener = (projectId: string, msg: Record<string, unknown>) => void;
const listeners = new Set<Listener>();
const saved = new Set<(p: Project) => void>();
export const onSaved = (l: (p: Project) => void) => void saved.add(l);
export const onMessage = (l: Listener) => void listeners.add(l);
export const emit: Listener = (id, msg) => listeners.forEach((l) => l(id, msg));

const sound = (p: any) => !!p && typeof p.id === "string" && Array.isArray(p.assets) && Array.isArray(p.clips) && Array.isArray(p.tracks) && p.tracks.length > 0 && p.fps > 0;
const age = (p: Project) => p.updatedAt ?? 0;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

// What the person has to know about their files. A warning stays until the trouble is over; a note is told once.
const warnings = new Map<string, string>(), notes: { id?: string; text: string }[] = [];
const warn = (id: string, text: string | null) => { if ((warnings.get(id) ?? null) === text) return; if (text) warnings.set(id, text); else warnings.delete(id); emit(id, { type: "trouble", kind: "save", text }); };
/** Tell whoever opens a project next (this one, or any). */
export const note = (text: string, id?: string) => void notes.push({ id, text });
export function troubles(id: string) {
  const mine = notes.filter((n) => !n.id || n.id === id), w = warnings.get(id);
  for (const n of mine) notes.splice(notes.indexOf(n), 1);
  return [...(w ? [{ type: "trouble", kind: "save", text: w }] : []), ...mine.map((n) => ({ type: "trouble", kind: "note", text: n.text }))];
}

async function save(id: string, o: Open) {
  o.dirty = true;
  clearTimeout(o.quiet);
  if (o.saving) return;
  o.saving = (async () => {
    for (let failed = 0; o.dirty && !o.gone; ) {
      o.dirty = false;
      const p = o.project, steps = o.steps ? remembered(o) : null; // both of the same moment
      try {
        // The steps go first: they can be matched to a slightly older project, not to a newer one.
        if (steps) { o.steps = false; await replaceFile(dir(id, "history.json"), steps).catch((e) => { o.steps = true; console.error("Could not save the undo history", id, e.message); }); }
        await replaceFile(dir(id, "project.json"), JSON.stringify(p), { keep: true });
        failed = 0;
        warn(id, null);
        saved.forEach((l) => l(o.project));
      } catch (e) {
        o.dirty = true; // tried again until it works
        if (!failed++) console.error("Could not save project", id, (e as Error).message);
        warn(id, `Not saved: ${(e as Error).message}. Your edits are safe as long as the editor stays open, and it keeps trying to save them.`);
        await pause(Math.min(5000, 1000 * failed));
      }
      await pause(200);
    }
  })().catch((e) => console.error("Could not save project", id, e)).finally(() => {
    o.saving = undefined;
    if (o.dirty && !o.gone) void save(id, o);
    else if (!o.gone) o.quiet = setTimeout(() => { if (!o.gone && !o.saving) void mirror(dir(id, "project.json")); }, 1200).unref();
  });
}

/* Undo survives a restart: every step is kept as the small difference it made. */
const STEPS_SIZE = 4e6;
function remembered(o: Open): string {
  let room = STEPS_SIZE;
  const pack = (l: Entry[], share: number) => {
    const out: string[] = [], until = room - share;
    for (let i = l.length - 1; i >= 0 && room > until; i--) {
      const e = l[i];
      if (e.text === undefined) { const d = delta(l[i + 1]?.before ?? o.project, e.before); e.media = !!d.assets; e.text = JSON.stringify({ l: e.label, a: e.author, r: e.runId, t: e.at, d }); }
      if ((room -= e.text.length) < until) break;
      out.push(e.text);
    }
    return out.join(",\n");
  };
  const undo = pack(o.undo, STEPS_SIZE * 0.75); // newest first
  return `{"v":1,"head":${o.project.updatedAt},"undo":[${undo}],"redo":[${pack(o.redo, room)}]}`;
}
async function recall(id: string, p: Project): Promise<Pick<Open, "undo" | "redo">> {
  try {
    const h = (await peek<{ head: number; undo: Saved[]; redo: Saved[] }>(dir(id, "history.json"), (x) => x?.v === 1 && Array.isArray(x.undo) && Array.isArray(x.redo))).value;
    if (!h) return { undo: [], redo: [] };
    const u = unfold(p, h), back = (x: (typeof u.undo)[number]): Entry => ({ before: x.before, label: x.l, author: x.a as Author, runId: x.r, at: x.t });
    return { undo: u.undo.map(back), redo: u.redo.map(back) };
  } catch (e) { console.error("The undo history could not be read:", (e as Error).message); return { undo: [], redo: [] }; }
}

export async function createProject(name: string, o: Partial<Project> = {}) {
  const p = newProject(uid("p"), name, o);
  folders.set(p.id, `${name.replace(/[^\p{L}\p{N} _-]/gu, "").trim().slice(0, 50) || "Untitled"} ${p.id}`);
  await mkdir(dir(p.id, "media"), { recursive: true });
  await mkdir(dir(p.id, "exports"), { recursive: true });
  open.set(p.id, { project: p, undo: [], redo: [], dirty: false });
  await replaceFile(dir(p.id, "project.json"), JSON.stringify(p));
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
export async function listProjects(what: boolean | "trial" = false) {
  const stills = what === true, trials = what === "trial";
  const out: { id: string; name: string; updatedAt: number; of?: string; trial?: string; from?: Project["from"]; width: number; height: number; seconds: number; cover: string | null; damaged?: boolean }[] = [];
  for (const f of await readdir(PROJECTS).catch(() => [] as string[])) {
    const id = idOf(f) ?? f;
    let p = open.get(id)?.project ?? null, bad = false;
    if (!p) { const r = await peek<Project>(path.join(PROJECTS, f, "project.json"), sound, age).catch((): Found<Project> => ({ value: null, state: "damaged" })); p = r.value; bad = r.state === "damaged"; }
    // One damaged file must neither hide itself nor the others.
    if (bad && !stills && !trials && idOf(f)) out.push({ id, name: f.slice(0, -id.length).trim() || id, updatedAt: (await stat(path.join(PROJECTS, f)).catch(() => null))?.mtimeMs ?? 0, width: 0, height: 0, seconds: 0, cover: null, damaged: true });
    if (p && !!p.trial === trials && !!p.still === stills) out.push({ id: p.id, trial: p.trial, name: p.name, updatedAt: p.updatedAt, of: p.still?.of, from: p.from, width: p.width, height: p.height, seconds: p.clips?.length ? projectDuration(p) / p.fps : 0, cover: p.from && p.clips?.length ? `/api/projects/${p.id}/cover?v=${p.updatedAt}` : coverOf(p) });
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

const loading = new Map<string, Promise<Open>>();
async function get(id: string): Promise<Open> {
  const o = open.get(id);
  if (o) return o;
  let l = loading.get(id);
  if (!l) {
    l = (async () => {
      const r = await readSafe<Project>(dir(id, "project.json"), sound, age);
      if (r.state === "none") throw new EditError("Project not found");
      if (!r.value) throw new EditError("The project file is damaged and there is no good copy of it. Nothing was changed; its media is still in the folder.");
      if (r.state === "restored") note(`The project file was damaged, so the last good version was opened, from ${new Date(r.value.updatedAt).toLocaleString()}. The damaged file is kept in the project folder.`, id);
      const n: Open = { project: r.value, ...(await recall(id, r.value)), dirty: false };
      open.set(id, n);
      return n;
    })().finally(() => loading.delete(id));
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

const applied = new Set<(id: string, ops: Op[], label: string, runId: string | undefined, before: Project) => void>();
/** Told about every edit, with the operations it was made of. */
export const onCommit = (l: (id: string, ops: Op[], label: string, runId: string | undefined, before: Project) => void) => void applied.add(l);
/** This project is a copy an agent tries things on; it is never listed. */
export async function markTrial(id: string, of: string) { const o = await get(id); o.project = { ...o.project, trial: of }; void save(id, o); }
const byHand = new Set<(id: string) => void>();
/** Told after every change the person makes, undo included. */
export const onHand = (l: (id: string) => void) => void byHand.add(l);
/** The edit so far, step by step, for whoever wants to compare. Nothing in it may be changed. */
export const trail = async (id: string): Promise<{ project: Project; undo: readonly Entry[]; redo: readonly Entry[] }> => { const { project, undo, redo } = await get(id); return { project, undo, redo }; };

async function publish(id: string, o: Open, ids: string[], author: Author, label: string, runId?: string, ops?: Op[]) {
  o.steps = true;
  void save(id, o);
  emit(id, { ...(await snapshot(id)), change: { author, label, runId, ops: author === "agent" ? ops : undefined, ids } });
  if (author === "you") byHand.forEach((l) => l(id));
}

export async function commit(id: string, ops: Op[], label: string, author: Author, runId?: string) {
  const o = await get(id);
  const before = o.project;
  const r = applyOps(before, ops, true); // shares the media list: copying hour-long transcripts made every step slow and heavy
  const next = share(before, r.project, ops.some((x) => MEDIA_OPS.includes(x.type))); // what did not change stays the same object: quick to compare, and 300 steps take little memory
  r.project = o.project = { ...next.project, updatedAt: Math.max(r.project.updatedAt, before.updatedAt + 1) }; // two edits in one millisecond must still differ
  o.undo.push({ before, label, author, runId, at: Date.now() });
  if (o.undo.length > 300) o.undo.shift();
  o.redo = [];
  await publish(id, o, next.ids, author, label, runId, ops);
  applied.forEach((l) => l(id, ops, label, runId, before));
  return r;
}

// Media facts (proxies, automatic transcripts) arrive in the background and are not edits, so
// undo must not lose them: patchAsset writes them into every remembered step as well. Edits to
// media (corrected words, imported subtitles) are in the steps themselves and do undo.
const restore = (target: Project, now: Project): Project => {
  return { ...target, assets: target.assets.concat(now.assets.filter((a) => !target.assets.some((x) => x.id === a.id))), updatedAt: Math.max(Date.now(), now.updatedAt + 1) };
};

export async function undo(id: string, which: "undo" | "redo") {
  const o = await get(id);
  const from = which === "undo" ? o.undo : o.redo, to = which === "undo" ? o.redo : o.undo;
  const e = from.pop();
  if (!e) return;
  const now = o.project;
  to.push({ ...e, before: now, text: undefined });
  o.project = restore(e.before, now);
  await publish(id, o, share(now, o.project, false).ids, "you", which);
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
    if (e.before.assets.some((a) => a.id === asset.id)) { if (e.media) { e.text = undefined; o.steps = true; } e.before = { ...e.before, assets: e.before.assets.map((a) => (a.id === asset.id ? { ...a, ...asset } : a)) }; }
  void save(id, o);
  emit(id, await snapshot(id));
}

/** How far a short or another opening has got. A background fact as well, so undo leaves it alone. */
export async function patchFrom(id: string, patch: Partial<NonNullable<Project["from"]>>) {
  const o = await get(id);
  if (!o.project.from) return;
  const from = { ...o.project.from, ...patch };
  o.project = { ...o.project, from };
  for (const e of [...o.undo, ...o.redo]) e.before = { ...e.before, from };
  void save(id, o);
  emit(id, await snapshot(id));
}

/** Let go of a project that is about to be deleted. */
export async function forget(id: string) {
  const o = open.get(id);
  if (o) { o.gone = true; o.dirty = false; clearTimeout(o.quiet); while (o.saving) await o.saving; }
  warnings.delete(id);
  open.delete(id);
  folders.delete(id);
}

export async function flush() {
  for (const o of open.values()) while (o.saving) await o.saving;
}
