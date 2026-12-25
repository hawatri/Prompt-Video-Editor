// Shorts from a long video, and other openings for the same one. Each is a project of its own that remembers
// where it came from (`project.from`). Everything shown about them is worked out from what is stored in the
// projects; only what is going on right now lives in memory, and a restart shows it as paused.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { constants, copyFile, mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { makeCancelSignal } from "@remotion/renderer";
import type { Express, Request, Response } from "express";
import { type Seen, follow } from "../shared/framing.ts";
import { type Asset, type Project, allClips, clipEnd, projectDuration, sourceTime } from "../shared/model.ts";
import { type Op, EditError } from "../shared/ops.ts";
import { type From, type Pick, type ShortsWish, LONGEST, MOST_SHORTS, OPENING, OPENINGS, checkPicks, cutShort, editText, edgesOf, laterChanged, openingBrief, polishBrief, stage } from "../shared/shorts.ts";
import { timelineWords } from "../shared/captions.ts";
import { listRuns, onFinished, startRun } from "./agents.ts";
import { snapCut } from "./analysis.ts";
import { pieceKey, soundKey } from "./cache.ts";
import { engines } from "./engines.ts";
import { deleteProject } from "./files.ts";
import { place } from "./jobs.ts";
import { pauses } from "./mcp.ts";
import { exec, levels, mediaPath } from "./media.ts";
import { peopleDone, personReady } from "./people.ts";
import { watch } from "./reframe.ts";
import { type Format, LANES, allExports, listExports, renderFrame, renderPiece, startExport } from "./render.ts";
import { settings } from "./settings.ts";
import { commit, createProject, dir, getProject, listProjects, patchFrom } from "./store.ts";

/** One thing at a time, in order. */
const inLine = () => { let last: Promise<unknown> = Promise.resolve(); return <T>(fn: () => Promise<T>): Promise<T> => { const job = last.then(fn); last = job.catch(() => {}); return job; }; };
const sha = (x: string) => createHash("sha1").update(x).digest("hex").slice(0, 16);

/* ---- which projects came from this one ---- */
let index: Promise<Map<string, Set<string>>> | undefined; // read from disk once; new ones are added as they are made
const kids = () => (index ??= listProjects().then((l) => { const m = new Map<string, Set<string>>(); for (const p of l) if (p.from) m.set(p.from.id, (m.get(p.from.id) ?? new Set()).add(p.id)); return m; }));
async function children(pid: string, kind: From["kind"]): Promise<Project[]> {
  const mine = (await kids()).get(pid) ?? new Set<string>(), all = await Promise.all([...mine].map((id) => getProject(id).catch(() => { mine.delete(id); return null; })));
  return all.filter((p) => p?.from?.kind === kind).sort((a, b) => a!.from!.at - b!.from!.at) as Project[];
}

/** Give another project the files of these media. Finished light copies are only ever replaced, never written into, so they can be links too. */
export async function shareMedia(from: string, to: string, assets: Asset[]) {
  const by = new Map(assets.map((a) => [a.id, a]));
  for (const f of await readdir(mediaPath(from)).catch(() => [] as string[])) {
    const a = by.get(f.split(".")[0]);
    if (!a || /\.(listen\.wav|tmp-person\.\w+)$/.test(f)) continue;
    if (f === a.file || (a.status === "ready" && (a.kind !== "video" || a.mini))) await place(mediaPath(from, f), mediaPath(to, f));
    else await copyFile(mediaPath(from, f), mediaPath(to, f), constants.COPYFILE_FICLONE);
  }
}
async function derive(source: string, p: Project, name: string, from: From): Promise<Project> {
  const { id: _i, updatedAt: _u, name: _n, still: _s, from: _f, ...rest } = structuredClone(p);
  for (const a of rest.assets) if (a.transcriptStatus === "queued" || a.transcriptStatus === "running") delete a.transcriptStatus; // nobody would finish it there
  const known = await kids(), q = await createProject(name.slice(0, 80), { ...rest, from });
  try { await shareMedia(source, q.id, rest.assets); } catch (e) { await deleteProject(q.id); throw e; }
  known.set(source, (known.get(source) ?? new Set()).add(q.id));
  return q;
}

/* ---- agents, two at a time over all shorts and openings ---- */
const AT_ONCE = 2, waiting: string[] = [], active = new Map<string, string>(); // project -> run
const done = async (id: string, step: "frame" | "agent", problem?: string) => { const f = (await getProject(id)).from; if (f) await patchFrom(id, { todo: f.todo?.filter((x) => x !== step), problem }); };
let held = false;
/** Put several in line before the first one starts. */
export const hold = (fn: () => void) => { held = true; try { fn(); } finally { held = false; } };
export function enqueue(id: string) { if (!waiting.includes(id) && !active.has(id)) waiting.push(id); if (!held) void pump(); }
export async function pump(start: (p: Project) => Promise<{ id: string; status: string }> = (p) => startRun({ projectId: p.id, agents: 1, prompt: p.from!.brief ?? polishBrief(p.from!) })) {
  while (active.size < AT_ONCE && waiting.length) {
    const id = waiting.shift()!;
    active.set(id, "");
    try {
      const run = await start(await getProject(id));
      if (run.status !== "running") throw new EditError("The agent could not start");
      active.set(id, run.id);
    } catch (e) { active.delete(id); await done(id, "agent", (e as Error).message).catch(() => {}); } // also when the project was deleted meanwhile
  }
}
onFinished((r) => { if (active.get(r.projectId) !== r.id) return; active.delete(r.projectId); void done(r.projectId, "agent").catch(() => {}).then(() => pump()); });
/** Send an agent to this one, now or as soon as one is free. */
export async function polish(id: string, stop = false) {
  const p = await getProject(id), f = p.from;
  if (!f) throw new EditError("This is not a short or an opening");
  if (stop) { const i = waiting.indexOf(id); if (i >= 0) waiting.splice(i, 1); return done(id, "agent"); }
  await needAi();
  if ((await listRuns(id)).some((r) => r.status === "running")) throw new EditError("An agent is already working on this one");
  await patchFrom(id, { todo: [...new Set([...(f.todo ?? []), "agent" as const])], problem: undefined });
  if (framing.has(id)) framing.set(id, true); else enqueue(id);
}
async function needAi() {
  const id = (await settings()).engine ?? "claude", e = (await engines()).find((x) => x.id === id)!;
  if (!e.ready) throw new EditError(`${e.name} is not ready: ${e.note}. You can choose another AI in Settings.`);
}

/* ---- making shorts ---- */
const framing = new Map<string, boolean>(), oneFrame = inLine(); // project -> does an agent follow?
/** Keep the person in frame, looking at each stretch of footage once however many cuts are in it. */
function frame(id: string, thenAgent: boolean) {
  if (framing.has(id)) { if (thenAgent) framing.set(id, true); return; }
  framing.set(id, thenAgent);
  void oneFrame(async () => {
    if (!personReady()) return;
    const p = await getProject(id), shape = p.width / p.height, wide = p.clips.flatMap((c) => { const a = p.assets.find((x) => x.id === c.assetId); return a?.width && a.height && (c.kind === "video" || c.kind === "image") && Math.abs(Math.log(a.width / a.height / shape)) >= 0.015 ? [{ id: c.id, a, from: c.srcIn, to: Math.min(a.duration || Infinity, sourceTime(c, clipEnd(c), p.fps)) }] : []; });
    const looks: { a: Asset; from: number; to: number }[] = [];
    for (const w of wide.sort((x, y) => x.from - y.from)) { const l = looks.find((x) => x.a.id === w.a.id && w.from - x.to < 5); if (l) l.to = Math.max(l.to, w.to); else looks.push({ a: w.a, from: w.from, to: w.to }); }
    const seen: { a: string; seen: Seen[]; cuts: number[]; from: number; to: number }[] = [];
    for (const l of looks) seen.push({ ...(await watch(id, l.a, l.from, l.to)), a: l.a.id, from: l.from, to: l.to });
    const now = await getProject(id), ops = wide.flatMap((w): Op[] => {
      const c = now.clips.find((x) => x.id === w.id), l = c && seen.find((x) => x.a === c.assetId && c.srcIn >= x.from - 0.1 && c.srcIn < x.to), end = c ? sourceTime(c, clipEnd(c), now.fps) : 0;
      const patch = c && l && follow(now, c, w.a, w.a.kind === "image" ? l.seen : l.seen.filter((s) => s.t >= c.srcIn - 0.3 && s.t <= end + 0.3), l.cuts);
      return patch ? [{ type: "update", id: w.id, patch }] : [];
    });
    if (ops.length) await commit(id, ops, "Keep the person in frame", "you");
  }).then(() => done(id, "frame"), (e: Error) => done(id, "frame", `The person is not followed: ${e.message}`)).catch(() => {}).finally(() => {
    const go = framing.get(id);
    framing.delete(id);
    if (go) void getProject(id).then((p) => { if (p.from?.todo?.includes("agent")) enqueue(id); }, () => {});
  });
}

export type Made = { id: string; name: string; seconds: number; from: number; to: number };
/** Turn picked moments into vertical projects. Either every pick is right and all are made, or none is. */
export async function makeShorts(pid: string, picks: Pick[], o: { media?: string; captions?: boolean; polish?: boolean; count?: number; length?: number; run?: string } = {}): Promise<Made[]> {
  const p = await getProject(pid), a = o.media ? p.assets.find((x) => x.id === o.media || x.name === o.media) : undefined;
  if (o.media && (!a || a.role)) throw new EditError(`No media “${o.media}”. Available: ${p.assets.filter((x) => x.kind === "video" && !x.role).map((x) => `${x.id} (${x.name})`).join(", ") || "none"}`);
  if (a && a.kind !== "video") throw new EditError(`“${a.name}” has no moving picture. Shorts are cut from a video file or from the timeline.`);
  if (a && a.status !== "ready") throw new EditError(`${a.name} is still being prepared. Try again in a moment.`);
  if (!a && !p.clips.length) throw new EditError("The timeline is empty. Name the media file the shorts should come from.");
  if (!picks.length) throw new EditError("Give at least one moment");
  if (o.polish) await needAi();
  const q = stage(p, a), mine = o.run ? (await children(pid, "short")).filter((x) => x.from!.run === o.run) : [];
  const { fits, problems } = checkPicks(q, picks, { count: o.count, length: o.length, taken: mine.map((x) => x.from!.range!) });
  if (problems.length) throw new EditError(`Nothing was made yet. Put these right and call again with all of them:\n${problems.join("\n")}`);
  const words = timelineWords(q), heard = new Map(await Promise.all([...new Set(words.map((w) => w.assetId))].map(async (id) => [id, await levels(pid, id)] as const)));
  const snap = (id: string, t: number, e: "in" | "out") => { const l = heard.get(id); return l ? snapCut(l, t, e) : e === "in" ? t - 0.05 : t + 0.1; };
  const cuts = fits.map((f) => { const at = edgesOf(q, words, f.first, f.last, snap); return { f, at, cut: cutShort(q, at, { hook: f.hook, captions: o.captions ?? true, pauses: (x, track) => pauses(x, track, 0.45, 0.1) }) }; });
  const made: Project[] = [];
  try {
    for (const [i, { f, at, cut }] of cuts.entries()) made.push(await derive(pid, cut, f.title.replace(/\s+/g, " ").trim(), { id: pid, name: p.name, kind: "short", at: Date.now() + i, todo: ["frame", ...(o.polish ? ["agent" as const] : [])], run: o.run, hook: f.hook.trim().slice(0, 120), reason: f.reason?.trim().slice(0, 300), range: [at[0] / q.fps, at[1] / q.fps], ...(a ? { media: a.id } : {}) }));
  } catch (e) { for (const x of made) await deleteProject(x.id).catch(() => {}); throw e; }
  for (const x of made) frame(x.id, !!o.polish);
  return made.map((x) => ({ id: x.id, name: x.name, seconds: projectDuration(x) / x.fps, from: x.from!.range![0], to: x.from!.range![1] }));
}

/** Send one agent to find the moments. */
export async function findShorts(pid: string, o: ShortsWish & { wish: string; media?: string }) {
  const p = await getProject(pid), a = o.media ? p.assets.find((x) => x.id === o.media) : undefined;
  if (p.from) throw new EditError("This project was made from another one. Make shorts from the original.");
  if (o.media && !a) throw new EditError("That file is no longer in the project");
  if ((await listRuns(pid)).some((r) => r.shorts && r.status === "running")) throw new EditError("An agent is already looking for shorts in this video");
  const spoken = a ? [a] : p.assets.filter((x) => !x.role && allClips(p.clips).some((c) => c.assetId === x.id));
  if (!spoken.some((x) => x.transcript?.words.length || x.transcriptStatus === "queued" || x.transcriptStatus === "running" || (x.status === "processing" && x.hasAudio))) throw new EditError("There are no spoken words to choose from. If somebody does speak, transcribe the video first, in Media or the Transcript.");
  await needAi();
  return startRun({ projectId: pid, agents: 1, shorts: { count: o.count, length: o.length, captions: o.captions, polish: o.polish },
    prompt: `Make ${o.count === 1 ? "one short" : `${o.count} shorts`} from ${a ? `“${a.name}” (media ${a.id})` : "the video on the timeline"}, each about ${o.length} seconds long.${o.wish ? ` ${o.wish}` : ""}` });
}

/* ---- other openings ---- */
export async function makeOpenings(pid: string, count: number, wish: string) {
  const p = await getProject(pid);
  if (p.from?.kind === "opening") throw new EditError("This is one of the openings already. Go to the original to try more.");
  if (!p.clips.length) throw new EditError("The timeline is empty. Edit the video first, then try other openings.");
  if (p.assets.some((a) => a.status === "processing" || a.transcriptStatus === "queued" || a.transcriptStatus === "running")) throw new EditError("Some media is still being prepared. Try again in a moment.");
  if ((await listRuns(pid)).some((r) => r.status === "running")) throw new EditError("Agents are still editing this video. Try other openings when they are done.");
  await needAi();
  const base = sha(editText(p)), made: Project[] = [], n = Math.max(2, Math.min(OPENINGS.length, count));
  try { for (let i = 0; i < n; i++) made.push(await derive(pid, p, `${p.name.slice(0, 50)}, ${OPENINGS[i].name.toLowerCase()}`, { id: pid, name: p.name, kind: "opening", at: Date.now() + i, todo: ["agent"], idea: OPENINGS[i].name, brief: openingBrief(i, n, wish), base })); }
  catch (e) { for (const x of made) await deleteProject(x.id).catch(() => {}); throw e; }
  hold(() => made.forEach((x) => enqueue(x.id)));
  void pump();
  return made.map((x) => ({ id: x.id }));
}
/** Bring the timeline of an opening back into the original, as one step that can be undone. Nothing is deleted. */
export async function keepOpening(id: string, anyway = false) {
  const v = await getProject(id), f = v.from;
  if (f?.kind !== "opening") throw new EditError("This is not one of the openings");
  const p = await getProject(f.id).catch(() => { throw new EditError("The original project is gone. This version is a complete project of its own: go on with it."); });
  for (const x of [v, p]) if ((await listRuns(x.id)).some((r) => r.status === "running")) throw new EditError(`Agents are still working on “${x.name}”. Wait for them, or stop them first.`);
  if (!anyway && sha(editText(p)) !== f.base) throw new EditError("The original was changed after this version was made");
  const used = v.assets.filter((a) => allClips(v.clips).some((c) => c.assetId === a.id)), extra = used.filter((a) => !p.assets.some((x) => x.id === a.id));
  const raw = used.find((a) => a.status !== "ready");
  if (raw) throw new EditError(`${raw.name} is still being prepared. Try again in a moment.`);
  await shareMedia(v.id, p.id, extra);
  const said = (a?: Asset) => JSON.stringify(a?.transcript?.words.map((w) => w.t)), fixed = used.filter((a) => a.transcript && !extra.includes(a) && said(a) !== said(p.assets.find((x) => x.id === a.id)));
  await commit(p.id, [...extra.map((asset): Op => ({ type: "addAsset", asset })), ...fixed.map((a): Op => ({ type: "words", assetId: a.id, words: a.transcript!.words })),
    { type: "timeline", from: { tracks: v.tracks, clips: v.clips, markers: v.markers, width: v.width, height: v.height, fps: v.fps } }], `Opening: ${f.idea ?? v.name}`, "you");
  return { id: p.id };
}

/* ---- light films to watch side by side ---- */
const filming = new Map<string, { key: string; progress: number }>(), failed = new Set<string>(), oneFilm = inLine(), names = new WeakMap<Project, Map<number, string>>();
const until = (p: Project, seconds: number) => Math.min(projectDuration(p), Math.round(seconds * p.fps));
/** Named after what is in it, so an edit makes a new one and nothing is drawn twice. */
function filmName(p: Project, seconds: number): string {
  const had = names.get(p)?.get(seconds);
  if (had) return had;
  const to = until(p, seconds), n = `film-${sha(pieceKey(p, 0, to) + soundKey({ ...p, clips: p.clips.filter((c) => c.start < to) }))}.mp4`;
  names.set(p, (names.get(p) ?? new Map()).set(seconds, n));
  return n;
}
const filmOf = (p: Project, seconds: number) => { const n = filmName(p, seconds); return p.clips.length && existsSync(dir(p.id, "cache", n)) ? `/cache/${p.id}/${n}` : null; };
export function film(id: string, seconds = LONGEST): Promise<string | null> {
  if (filming.has(id)) return Promise.resolve(null);
  filming.set(id, { key: "", progress: 0 });
  return oneFilm(async () => {
    await peopleDone(id, 300_000);
    const p = await getProject(id), to = until(p, seconds), name = filmName(p, seconds), at = (f: string) => dir(id, "cache", f), out = `/cache/${id}/${name}`;
    if (!p.clips.length) return null;
    if (existsSync(at(name))) return out;
    filming.set(id, { key: name, progress: 0 });
    await mkdir(dir(id, "cache"), { recursive: true });
    const { cancelSignal } = makeCancelSignal(), n = Math.max(1, Math.ceil(to / (p.fps * 2))), bits = Array.from({ length: n }, (_, i) => ({ a: Math.round((to * i) / n), b: Math.round((to * (i + 1)) / n), f: `tmp-${i}-${name}` })), list = `tmp-${name}.txt`, wav = `tmp-${name}.wav`, todo = [...bits];
    let ready = 0;
    try {
      await Promise.all([
        renderPiece({ ...p, clips: p.clips.filter((c) => c.kind === "audio" || c.kind === "video" || c.kind === "nest") }, at(wav), [0, to - 1], cancelSignal, "sound"),
        ...Array.from({ length: LANES }, async () => { for (let b = todo.shift(); b; b = todo.shift()) { await renderPiece(p, at(b.f), [b.a, b.b - 1], cancelSignal, "picture"); filming.set(id, { key: name, progress: ++ready / n }); } }),
      ]);
      await writeFile(at(list), bits.map((b) => `file '${b.f}'`).join("\n"));
      await exec("ffmpeg", ["-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", at(list), "-i", at(wav), "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", at("tmp-" + name)]);
      await rename(at("tmp-" + name), at(name));
      for (const f of await readdir(dir(id, "cache"))) if (/^film-/.test(f) && f !== name) await rm(at(f), { force: true }).catch(() => {});
    } finally { for (const f of [...bits.map((b) => b.f), list, wav]) await rm(at(f), { force: true }).catch(() => {}); }
    return out;
  }).catch((e: Error) => { failed.add(filming.get(id)?.key ?? ""); console.error("Preview film:", e.message); return null; }).finally(() => filming.delete(id));
}

/* ---- what the dialogs and the start page show ---- */
const drawing = new Map<string, Promise<void>>(), oneCover = inLine();
async function cover(id: string) {
  const p = await getProject(id), file = dir(id, "cover.jpg"), s = await stat(file).catch(() => null);
  if (s && (s.mtimeMs >= p.updatedAt || active.has(id) || framing.has(id))) return;
  if (!drawing.has(id)) drawing.set(id, oneCover(async () => writeFile(file, await renderFrame(p, Math.min(projectDuration(p) - 1, p.fps), 480))).finally(() => drawing.delete(id)));
  await drawing.get(id);
}
export type Item = {
  id: string; name: string; width: number; height: number; seconds: number; updatedAt: number; cover: string | null;
  state: "framing" | "working" | "waiting" | "paused" | "problem" | "stopped" | "ready"; note?: string; run?: string; polished: boolean;
  hook?: string; reason?: string; range?: [number, number]; idea?: string;
  film: string | null; filming: number | null;
  exported?: { name: string; status: string; progress: number; fresh: boolean; error?: string; folder?: boolean };
  kept?: boolean; changed?: boolean; later?: boolean; // openings, compared with the original
};
const exporting = new Set<string>();
async function item(p: Project, original?: Project): Promise<Item> {
  const f = p.from!, runs = (await listRuns(p.id)).filter((r) => !r.parentId), now = runs.find((r) => r.status === "running"), last = runs.at(-1), wants = f.todo?.includes("agent"), step = now?.events.filter((e) => e.kind === "tool").at(-1);
  const [state, note]: [Item["state"], string?] = framing.has(p.id) ? ["framing"] : now ? ["working", step?.kind === "tool" ? step.label : "Starting"] : active.has(p.id) ? ["working", "Starting"] : waiting.includes(p.id) ? ["waiting"] : wants ? ["paused"]
    : f.problem ? ["problem", f.problem] : last?.status === "error" ? ["problem", last.error] : last?.status === "stopped" ? ["stopped"] : ["ready"];
  const x = (await allExports(p.id)).find((y) => y.status !== "cancelled"), busy = state === "working" || state === "framing", length = f.kind === "opening" ? OPENING * 2 : LONGEST;
  const same = original && editText(original) === editText(p), print = original && sha(editText(original));
  return {
    id: p.id, name: p.name, width: p.width, height: p.height, seconds: p.clips.length ? projectDuration(p) / p.fps : 0, updatedAt: p.updatedAt, cover: p.clips.length ? `/api/projects/${p.id}/cover?v=${p.updatedAt}${busy ? "b" : ""}` : null,
    state, note, run: now?.id, polished: runs.some((r) => r.status === "done" && r.edits > 0), hook: f.hook, reason: f.reason, range: f.range, idea: f.idea,
    film: busy ? null : filmOf(p, length), filming: filming.get(p.id)?.progress ?? null,
    ...(exporting.has(p.id) && x?.status !== "running" ? { exported: { name: "", status: "waiting", progress: 0, fresh: true } } : x ? { exported: { name: x.name, status: x.status, progress: x.progress, fresh: (x.at ?? 0) >= p.updatedAt, error: x.error, folder: x.folder } } : {}),
    ...(original && same ? { kept: sha(editText(p)) !== f.base } : original ? { changed: print !== f.base, later: print === f.base && !busy && laterChanged(original, p) } : {}),
  };
}
export async function madeFrom(pid: string, films = false) {
  const p = await getProject(pid), shorts = await children(pid, "short"), openings = await children(pid, "opening");
  // The framing costs nothing, so what a restart interrupted is simply done. An agent is only sent again when the person says so.
  for (const x of shorts) if (x.from!.todo?.includes("frame")) frame(x.id, false);
  const list = await Promise.all(openings.map((x) => item(x, p))), look = OPENING * 2;
  if (films && list.length) for (const x of [p, ...openings]) { const it = list.find((y) => y.id === x.id); if ((!it || !["working", "framing", "waiting", "paused"].includes(it.state)) && !filming.has(x.id) && x.clips.length && !filmOf(x, look) && !failed.has(filmName(x, look))) void film(x.id, look); }
  const run = (await listRuns(pid)).filter((r) => r.shorts).at(-1), step = run?.events.filter((e) => e.kind === "tool").at(-1), said = run?.events.filter((e) => e.kind === "text").at(-1);
  return {
    shorts: await Promise.all(shorts.map((x) => item(x))), openings: list, person: personReady(),
    original: { id: p.id, name: p.name, width: p.width, height: p.height, seconds: p.clips.length ? projectDuration(p) / p.fps : 0, film: filmOf(p, look), filming: filming.get(p.id)?.progress ?? null },
    search: run ? { id: run.id, status: run.status, note: run.status === "running" ? (step?.kind === "tool" ? step.label : "Starting") : run.error ?? (said?.kind === "text" ? said.text : ""), found: shorts.filter((x) => x.from!.run === run.id).length } : null,
  };
}
export type MadeFrom = Awaited<ReturnType<typeof madeFrom>>;

const oneExport = inLine();
/** Export every short that is finished and has changed since its last export, one after another. */
export async function exportShorts(pid: string, only?: string) {
  const all = (await children(pid, "short")).filter((x) => !only || x.id === only), items = await Promise.all(all.map((x) => item(x))), busy = items.filter((x) => ["working", "framing", "waiting"].includes(x.state));
  const go = items.filter((x) => !busy.includes(x) && x.seconds && !exporting.has(x.id) && (only || !(x.exported?.fresh && ["done", "running"].includes(x.exported.status))));
  for (const x of go) {
    exporting.add(x.id);
    void oneExport(async () => {
      const o = (await settings()).export, e = await startExport(await getProject(x.id), { ...o, format: o.format as Format, range: false });
      while (listExports(x.id).find((y) => y.id === e.id)?.status === "running") await new Promise((ok) => setTimeout(ok, 400));
    }).catch((e: Error) => console.error("Export of a short:", e.message)).finally(() => exporting.delete(x.id));
  }
  return { started: go.length, busy: busy.length, done: items.length - go.length - busy.length };
}

const clamp = (x: unknown, lo: number, hi: number, d: number) => Math.max(lo, Math.min(hi, Math.round(Number(x)) || d));
export function shortRoutes(app: Express, h: (fn: (req: Request<any>, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: (e?: unknown) => void) => unknown) {
  const wish = (b: any) => String(b.wish ?? "").trim().slice(0, 2000);
  app.get("/api/projects/:id/made", h((req) => madeFrom(req.params.id, req.query.films === "1")));
  app.post("/api/projects/:id/shorts", h((req) => findShorts(req.params.id, { count: clamp(req.body.count, 1, MOST_SHORTS, 3), length: clamp(req.body.length, 15, 90, 40), captions: req.body.captions !== false, polish: !!req.body.polish, wish: wish(req.body), media: req.body.media ? String(req.body.media) : undefined })));
  app.post("/api/projects/:id/shorts/export", h((req) => exportShorts(req.params.id, req.body.only ? String(req.body.only) : undefined)));
  app.post("/api/projects/:id/openings", h((req) => makeOpenings(req.params.id, clamp(req.body.count, 2, OPENINGS.length, 3), wish(req.body))));
  app.post("/api/projects/:id/keep", h((req) => keepOpening(req.params.id, !!req.body.anyway)));
  app.post("/api/projects/:id/polish", h((req) => polish(req.params.id, !!req.body.stop)));
  app.post("/api/projects/:id/film", h(async (req) => { await getProject(req.params.id); void film(req.params.id); }));
  app.get("/api/projects/:id/cover", h(async (req, res) => { await cover(req.params.id); res.setHeader("Cache-Control", "private, max-age=86400"); await new Promise<void>((ok, no) => res.sendFile("cover.jpg", { root: dir(req.params.id), cacheControl: false }, (e) => (e && !res.headersSent ? no(e) : ok()))); }));
}
