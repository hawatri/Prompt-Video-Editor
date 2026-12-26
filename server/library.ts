// Saved clips, groups and elements, shared by all projects.
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { type Asset, type Clip, type Project, allClips, clipEnd, mainTrack, newProject, uid } from "../shared/model.ts";
import { type Op, EditError } from "../shared/ops.ts";
import { place } from "./jobs.ts";
import { mediaPath } from "./media.ts";
import { compileMotion, graphic } from "./motion.ts";
import { renderFrame } from "./render.ts";
import { replaceFile } from "./safe.ts";
import { type Author, PROJECTS, commit, dir, emit, getProject } from "./store.ts";

const ROOT = process.env.EDITOR_LIBRARY ?? path.join(PROJECTS, "..", "library");
const at = (id: string, ...f: string[]) => { if (!/^[a-z0-9_]+$/i.test(id)) throw new EditError("Bad id"); return path.join(ROOT, id, ...f); };
export const libraryRoot = ROOT;
export type Saved = { id: string; name: string; kind: "clip" | "group" | "element"; seconds: number; fps: number; width: number; height: number; clips: Clip[]; assets: Asset[]; savedAt: number };

export async function listSaved(): Promise<Saved[]> {
  const out: Saved[] = [];
  for (const id of await readdir(ROOT).catch(() => [] as string[])) await readFile(path.join(ROOT, id, "item.json"), "utf8").then((s) => out.push(JSON.parse(s)), () => {});
  return out.sort((a, b) => b.savedAt - a.savedAt);
}

const files = (a: Asset) => [a.file, a.proxy, a.mini, a.id + ".strip.jpg", a.id + ".peaks", a.id + ".db", a.sdr, ...(a.sounds ?? []).map((x) => x.file), ...(a.objects ?? []).map((x) => x.file), ...(a.people ?? []).map((x) => x.file)].filter((f): f is string => !!f);

export async function saveItem(pid: string, ids: string[], name: string): Promise<Saved> {
  const p = await getProject(pid), clips = p.clips.filter((c) => ids.includes(c.id));
  if (!clips.length) throw new EditError("Select something on the timeline to save");
  const first = Math.min(...clips.map((c) => c.start)), end = Math.max(...clips.map(clipEnd));
  const assets = p.assets.filter((a) => allClips(clips).some((c) => c.assetId === a.id));
  if (assets.some((a) => a.status !== "ready")) throw new EditError("Wait until the media has finished preparing");
  const item: Saved = {
    id: uid("s"), name: name.trim().slice(0, 80) || clips[0].name, kind: clips.length > 1 ? "group" : ["motion", "text", "adjust", "captions"].includes(clips[0].kind) ? "element" : "clip",
    seconds: (end - first) / p.fps, fps: p.fps, width: p.width, height: p.height, assets, savedAt: Date.now(), clips: structuredClone(clips).map((c) => ({ ...c, start: c.start - first })),
  };
  await mkdir(at(item.id), { recursive: true });
  for (const a of assets) for (const f of files(a)) await place(mediaPath(pid, f), at(item.id, f)).catch(() => {});
  for (const c of allClips(clips)) if (c.lut) await place(mediaPath(pid, c.lut.file), at(item.id, c.lut.file)).catch(() => {});
  if (clips.some((c) => c.kind !== "audio")) {
    const jpg = await renderFrame({ ...p, clips, markers: [], inPoint: null, outPoint: null }, first + (end - first) * 0.5, 240).catch(() => null);
    if (jpg) await writeFile(at(item.id, "thumb.jpg"), jpg);
  }
  await replaceFile(at(item.id, "item.json"), JSON.stringify(item));
  emit(pid, { type: "library" });
  return item;
}

export async function insertSaved(pid: string, id: string, frame: number, author: Author, runId?: string, insert = false) {
  const s: Saved = await readFile(at(id, "item.json"), "utf8").then(JSON.parse, () => { throw new EditError("That saved item is gone"); });
  const p: Project = await getProject(pid), k = p.fps / s.fps, size = Math.min(p.width / s.width, p.height / s.height);
  const ops: Op[] = [];
  for (const a of s.assets) if (!p.assets.some((x) => x.id === a.id)) {
    await mkdir(dir(pid, "media"), { recursive: true });
    for (const f of files(a)) await place(at(id, f), mediaPath(pid, f)).catch(() => {});
    ops.push({ type: "addAsset", asset: a });
  }
  for (const c of allClips(s.clips)) if (c.lut) { await mkdir(dir(pid, "media"), { recursive: true }); await place(at(id, c.lut.file), mediaPath(pid, c.lut.file)).catch(() => {}); }
  const groupId = s.clips.length > 1 ? uid("g") : undefined, have = new Set(p.tracks.map((t) => t.id));
  const tracks = new Map<string, string>(), base = newProject("x", "x").tracks;
  for (const t of new Set(s.clips.map((c) => c.trackId))) {
    if (have.has(t)) { tracks.set(t, t); continue; }
    ops.push({ type: "addTrack", kind: t.startsWith("A") ? "audio" : "visual", id: t, name: base.find((b) => b.id === t)?.name } as Op);
    tracks.set(t, t);
  }
  const ids: string[] = [];
  const fit = (c: Clip): Clip => {
    const keyframes = c.keyframes && Object.fromEntries(Object.entries(c.keyframes).map(([prop, ks]) => [prop, ks!.map((x) => ({ ...x, f: Math.round(x.f * k), v: prop === "x" || prop === "y" ? x.v * size : x.v }))]));
    return { ...c, start: Math.round(c.start * k), duration: Math.max(1, Math.round(c.duration * k)), x: c.x * size, y: c.y * size, fontSize: c.fontSize && c.fontSize * size, keyframes, ...(c.code ? graphic(c.code) : {}), compiled: c.code ? compileMotion(c.code) : undefined, ...(c.nest ? { nest: { ...c.nest, clips: c.nest.clips.map(fit) } } : {}) };
  };
  const clips = s.clips.map((c) => ({ ...fit(c), id: uid("c"), groupId, ...(c.link ? { link: groupId } : {}), trackId: tracks.get(c.trackId)! }));
  // Push what is there aside, the main track first because the others follow it.
  if (insert) for (const t of [...tracks.values()].sort((a, b) => +(b === mainTrack(p)) - +(a === mainTrack(p)))) {
    const on = clips.filter((c) => c.trackId === t), from = t === mainTrack(p) ? 0 : Math.min(...on.map((c) => c.start)), to = t === mainTrack(p) ? Math.max(...clips.map(clipEnd)) : Math.max(...on.map(clipEnd));
    if (have.has(t)) ops.push({ type: "makeRoom", trackId: t, at: frame + from, len: to - from });
  }
  for (const c of clips) { ids.push(c.id); ops.push({ type: "add", clip: { ...c, start: frame + c.start } }); }
  await commit(pid, ops, `Add “${s.name}”`, author, runId);
  return ids;
}
export async function deleteSaved(id: string) { await rm(at(id), { recursive: true, force: true }); }
export async function renameSaved(id: string, name: string) {
  const s = JSON.parse(await readFile(at(id, "item.json"), "utf8"));
  await replaceFile(at(id, "item.json"), JSON.stringify({ ...s, name: name.trim().slice(0, 80) || s.name }));
}
