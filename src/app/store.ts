import { useSyncExternalStore } from "react";
import { type Asset, type Clip, type Project, inner, projectDuration } from "../../shared/model.ts";
import { type Op, applyOps } from "../../shared/ops.ts";
import { type Pane, hear, popOut, say, solo } from "./link.ts";
import { type Step, stepFor } from "../../shared/cursor.ts";
import type { Run } from "../../server/agents.ts";
import type { CacheState } from "../../server/cache.ts";
import type { Export } from "../../server/render.ts";

import type { Shot } from "./TwoUp.tsx";
import type { PeopleState } from "../../server/people.ts";
import type { Pointer } from "./PictureTools.tsx";
import type { Graphic } from "../../server/graphics.ts";
import type { Template } from "../../server/templates.ts";
export type { Run, Export, Template };
export type Draft = { draft: Clip | null; tail: string; lines: number; replaces?: string };
export type Workspace = "edit" | "colour" | "audio" | "thumbs" | "deliver" | "board";
export type Layout = { agent: number; bin: number; side: number; time: number; showAgent: boolean; showBin: boolean; showSide: boolean; showTime: boolean; showPreview: boolean };
const saved = <T extends object>(key: string, d: T): T => { try { return { ...d, ...JSON.parse(localStorage.getItem(key) ?? "{}") }; } catch { return d; } };
export type Config = { settings: Awaited<ReturnType<typeof import("../../server/settings.ts").publicSettings>>; engines: import("../../server/engines.ts").EngineInfo[]; makers: { id: string; name: string }[]; cutout: boolean; person: boolean; power: { cores: number; memory: number } };
type State = {
  project: Project | null; // what is on screen: the video, or the inside of a nested clip
  root: Project | null; // always the whole video
  inside: { id: string; name: string }[]; // the nested clips that are open, outermost first
  draft: Project | null; // what a drag in progress would produce
  replay: Project | null; // an agent's batch of edits, played back step by step on the timeline
  undo: string | null; redo: string | null; undoRun: string | null;
  runs: Run[]; exports: Export[];
  selection: string[];
  playing: boolean; ripple: boolean; snap: boolean;
  pxPerSec: number;
  flash: { ids: string[]; key: number; runId?: string };
  notice: { text: string; bad: boolean; key: number } | null;
  connected: boolean;
  uploads: { name: string; progress: number; role?: "reference" }[];
  drafts: Record<string, Draft>; // graphics being written right now, by run
  tool: "select" | "blade" | "slide"; linked: boolean; track: string | null; // the track last right-clicked
  keys: { clip: string; fs: number[] } | null; // keyframes picked on the timeline
  workspace: Workspace; bin: string; layout: Layout;
  guides: boolean; loop: boolean; rate: number; follow: boolean; tall: boolean; library: number;
  insert: boolean; // dropping on a clip pushes it aside instead of replacing it
  curves: boolean; heights: Record<string, number>; // track heights, by project and track
  twoUp: [Shot, Shot] | null; // the pictures on both sides of a cut being trimmed
  source: string | null; marks: Record<string, [number, number]>; // the file being looked at, and the part marked in each, in seconds
  menu: { x: number; y: number; clip: string | null; track?: string } | null;
  compose: string; // a request put into the agent box for the person to send
  welcome: boolean; dialog: "palette" | "keys" | "storage" | "settings" | "templates" | "check" | "shorts" | "openings" | "translate" | "dub" | "cleanup" | "speakers" | "versions" | "phone" | "many" | "brands" | "post" | "say" | "make" | "shortcuts" | "record" | "site" | null;
  pointer: Pointer; // what the pointer does on the picture
  queue: { id: string; prompt: string; at: number }[]; // requests that wait for the agents
  tasks: { id: string; label: string; progress: number | null; error?: string; stop?: boolean }[]; // slow work in the background
  elements: Graphic[] | null; // ready-made graphics
  making: { prompt: string; shot?: string; card?: { x: number; y: number } } | null;
  templates: Template[]; // editing styles that can be picked or mentioned
  out: Partial<Record<Pane, boolean>>; // panes that are in windows of their own
  config: Config | null;
  ask: { title: string; value: string; done: (v: string | null) => void } | null;
  busy: string | null; recording: boolean;
  people: PeopleState; // cut-outs of people being made for words behind them
  cache: CacheState | null; // the smooth preview being built on the server
  troubles: { kind: "save" | "note"; text: string }[]; // about the person's files: stays until it is over or read
};
let state: State = {
  root: null, inside: [], linked: true, track: null, keys: null,
  project: null, draft: null, replay: null, undo: null, redo: null, undoRun: null, runs: [], exports: [], selection: [], playing: false, ripple: true, snap: true,
  pxPerSec: 80, flash: { ids: [], key: 0 }, notice: null, connected: false, uploads: [],
  drafts: {}, tool: "select", workspace: "edit", bin: "media", layout: saved("layout", { agent: 300, bin: 290, side: 290, time: 330, showAgent: true, showBin: true, showSide: true, showTime: true, showPreview: true }),
  guides: false, loop: false, rate: 1, follow: true, tall: false, library: 0, insert: true, curves: false, heights: saved("heights", {}), twoUp: null, source: null, marks: {}, menu: null, dialog: null, ask: null, busy: null, recording: false, cache: null, troubles: [], people: {}, pointer: "select", queue: [], tasks: [], elements: null, making: null, out: {}, config: null, compose: "", welcome: true, templates: [],
};
const subs = new Set<() => void>();
export const get = () => state;
// What all windows of a project share.
const SHARED = ["selection", "tool", "ripple", "snap", "insert", "linked", "inside", "twoUp", "playing", "loop", "rate", "guides", "follow", "workspace"] as const;
let echo = false;
export const set = (patch: Partial<State>) => {
  const old = state;
  state = { ...state, ...patch };
  if (!echo && patch.draft === null && old.draft) say({ t: "ops", ops: null });
  if (!echo) {
    const news = SHARED.filter((k) => k in patch && patch[k] !== old[k]);
    if (news.length) say({ t: "state", patch: Object.fromEntries(news.map((k) => [k, patch[k]])) });
  }
  subs.forEach((f) => f());
};
const subscribe = (f: () => void) => { subs.add(f); return () => void subs.delete(f); };
export const useStore = <T,>(pick: (s: State) => T): T => useSyncExternalStore(subscribe, () => pick(state));
export const shown = (s: State) => s.draft ?? s.project!;
export const staged = (s: State) => s.draft ?? s.replay ?? s.project!;

// The playhead updates every frame, so it lives outside the main state.
let frame = 0;
const frameSubs = new Set<() => void>();
export const getFrame = () => frame;
export const useFrame = () => useSyncExternalStore((f) => { frameSubs.add(f); return () => void frameSubs.delete(f); }, getFrame);
/** What the rest of the app drives. Preview.tsx decides whether the live player or the smooth video answers. */
export type Transport = { play: () => void; pause: () => void; isPlaying: () => boolean; toggle: () => void; seekTo: (f: number) => void; requestFullscreen: () => void };
let stage: Transport | null = null; // the preview, when it is in this window
const far: Transport = { play: () => say({ t: "cmd", c: "play" }), pause: () => say({ t: "cmd", c: "pause" }), toggle: () => say({ t: "cmd", c: "toggle" }), isPlaying: () => state.playing, seekTo: (f) => say({ t: "cmd", c: "seekTo", a: f }), requestFullscreen: () => say({ t: "cmd", c: "requestFullscreen" }) };
export const player = { get current(): Transport | null { return stage ?? far; }, set current(t: Transport | null) { stage = t; } };
export const noteFrame = (f: number, far = false) => { if (f !== frame) { frame = f; if (stage && !far) say({ t: "frame", f }); frameSubs.forEach((s) => s()); } };
export function seek(f: number) {
  const p = shown(state);
  const to = Math.max(0, Math.min(projectDuration(p) - 1, Math.round(f)));
  noteFrame(to);
  player.current?.seekTo(to);
}

export function notify(text: string, bad = false) {
  const key = Date.now() + Math.random();
  set({ notice: { text, bad, key } });
  setTimeout(() => { if (state.notice?.key === key) set({ notice: null }); }, bad ? 7000 : 3000);
}

// These work on the main timeline only; the server does not know which nested clip is open here.
const MAIN_ONLY = /\/(process|pitch|freeze|scenes|sounds|stock|image|cutout|say|fit-music|grade|track|open-timeline|make|dub|undub|library(\/\w+)?)$/;
export async function api<T = unknown>(url: string, body?: unknown): Promise<T> {
  if (state.inside.length && body !== undefined && url.startsWith("/projects/") && MAIN_ONLY.test(url)) throw new Error("Go back to the main timeline to do this");
  const r = await fetch("/api" + url, body === undefined ? undefined : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    .catch(() => { throw new Error("The editor's server is not answering. Is it still running?"); });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `Request failed (${r.status})`);
  return j;
}
export const setLayout = (l: Partial<Layout>) => { set({ layout: { ...state.layout, ...l } }); localStorage.setItem("layout", JSON.stringify(state.layout)); };
export const setHeight = (track: string, h: number | null) => { const { [track]: _old, ...rest } = state.heights; set({ heights: h === null ? rest : { ...rest, [track]: h } }); localStorage.setItem("heights", JSON.stringify(state.heights)); };
export const ask = (title: string, value = "") => new Promise<string | null>((done) => set({ ask: { title, value, done: (v) => { set({ ask: null }); done(v); } } }));
/** Run something slow with a visible label. */
export async function working<T>(label: string, p: Promise<T>) { set({ busy: label }); try { return await attempt(p); } finally { set({ busy: null }); } }
export const attempt = <T,>(p: Promise<T>) => p.catch((e: Error) => { notify(e.message, true); return undefined; });
const pid = () => state.project!.id;
export const loadElements = () => api<Graphic[]>("/elements").then((elements) => set({ elements }), () => {});
export const loadTemplates = () => api<Template[]>("/templates").then((templates) => set({ templates }), () => {});
export const setTemplates = (templates: string[]) => edit([{ type: "project", patch: { templates } }], templates.length ? "Choose template" : "Remove template");

/** Follow the open nested clips down from the whole video. Stops at one that is gone. */
function open(root: Project, path: State["inside"]) {
  let p = root;
  const inside: State["inside"] = [];
  for (const x of path) { const c = p.clips.find((y) => y.id === x.id); if (!c?.nest) break; p = inner(p, c); inside.push({ id: c.id, name: c.name }); }
  return { project: p, inside };
}
const offset = () => { let p = state.root!, f = 0; for (const x of state.inside) { const c = p.clips.find((y) => y.id === x.id)!; f += c.start - Math.round(c.srcIn * p.fps); p = inner(p, c); } return f; };
/** Open nested clips, or go back up by giving fewer. The playhead stays on the same moment. */
export function goInside(path: State["inside"]) {
  const at = frame + offset(), r = open(state.root!, path);
  player.current?.pause();
  set({ ...r, selection: [], draft: null, replay: null, keys: null, twoUp: null, source: state.source });
  seek(at - offset());
}
// What belongs to the whole video goes there as it is; the rest is wrapped for the nested clip that is open.
const WHOLE = ["project", "word", "words", "translate", "speakers", "addAsset", "assetRole", "deleteAsset", "mark", "unmark", "shot", "card", "font"];
const wrap = (ops: Op[]): Op[] => (ops.every((o) => WHOLE.includes(o.type)) ? ops : state.inside.reduceRight<Op[]>((l, x) => [{ type: "inside", id: x.id, ops: l }], ops));
/** Keep the clips an edit did not touch as they were, so only what changed is drawn again. */
function settle(next: Project, old: Project): Project {
  const was = new Map(old.clips.map((c) => [c.id, c]));
  const same = (a: Clip, b: Clip) => { const ka = Object.keys(a) as (keyof Clip)[]; return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k] || (typeof a[k] === "object" && JSON.stringify(a[k]) === JSON.stringify(b[k]))); };
  return { ...next, clips: next.clips.map((c) => { const o = was.get(c.id); return o && same(c, o) ? o : c; }) };
}
const tried = (ops: Op[]) => settle(applyOps(state.project!, ops, true).project, state.project!);

/** Preview edits locally without saving them (during a drag). */
let telling = 0;
export function preview(ops: Op[], far = false) {
  if (!far) { cancelAnimationFrame(telling); telling = requestAnimationFrame(() => say({ t: "ops", ops })); }
  try { set({ draft: tried(ops), replay: null }); } catch { /* not possible here; keep the last valid state */ }
}
/** Drop what a drag was showing. */
export const cancelPreview = () => { cancelAnimationFrame(telling); set({ draft: null }); };
let sending = Promise.resolve<unknown>(undefined), newest = 0;
/** Wait until every edit made so far is in `project`. For anything that works out a place from what is already there. */
export async function settled() {
  const id = state.project?.id;
  await sending;
  for (let i = 0; i < 60 && state.project && state.project.id === id && (state.root ?? state.project).updatedAt < newest; i++) await new Promise((r) => setTimeout(r, 50));
}
export function edit(ops: Op[], label: string): Promise<string[]> {
  cancelAnimationFrame(telling);
  const sent = wrap(ops);
  try { set({ draft: tried(ops), replay: null }); } catch (e) {
    set({ draft: null });
    notify((e as Error).message, true);
    return Promise.resolve([]);
  }
  const job = sending.then(() => api<{ ids: string[]; version: number }>(`/projects/${pid()}/ops`, { ops: sent, label }));
  sending = job.then((r) => { newest = r.version; }, () => {});
  return job.then((r) => r.ids, (e) => { set({ draft: null }); notify(e.message, true); return []; });
}
export const undo = () => attempt(sending.then(() => api(`/projects/${pid()}/undo`, {})));
export const redo = () => attempt(sending.then(() => api(`/projects/${pid()}/redo`, {})));

// Cursors. Each run has a queue of places to go; AgentCursors.tsx draws the current one.
const cursors = new Map<string, { step?: Step; at: number; queue: Step[]; timer?: ReturnType<typeof setTimeout> }>();
export const cursorOf = (run: string) => cursors.get(run)?.step;
/** Is the last place it was sent still what it is doing? */
export const cursorFresh = (run: string) => { const c = cursors.get(run); return !!c && (c.queue.length > 0 || Date.now() - c.at < 1200); };
const cursor = (run: string) => { let c = cursors.get(run); if (!c) cursors.set(run, (c = { at: 0, queue: [] })); return c; };
function walk(run: string, steps: Step[]) {
  const c = cursor(run);
  c.queue = steps;
  clearTimeout(c.timer);
  if (batches.some((b) => b.run === run)) return; // its edits are still playing
  const next = () => { const s = c.queue.shift(); if (s) { c.step = s; c.at = Date.now(); c.timer = setTimeout(next, 480); } };
  next();
}

// Agents' edits play back one after another, in the order they were saved, so five agents
// working at once read as a steady stream and never cut each other off mid-move.
type Batch = { run: string; before: Project; ops: Op[]; ids: string[] };
let batches: Batch[] = [], playing = false;
const dropReplay = () => { batches = []; if (state.replay) set({ replay: null }); };
/** While agents work and the person is just watching, keep the whole edit in view. */
function frameWork() {
  const w = (document.querySelector(".scroller")?.clientWidth ?? 0) - 200, secs = projectDuration(state.project!) / state.project!.fps;
  if (w < 100 || !idle()) return;
  const used = (secs * state.pxPerSec) / w;
  if (used > 1 || used < 0.4) set({ pxPerSec: Math.max(4, Math.min(1200, (w * 0.92) / secs)) });
}
async function playBatches() {
  if (playing) return;
  playing = true;
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms / (1 + 0.6 * batches.length))); // catch up when a lot is waiting
  try {
    while (batches.length) {
      const { run, before, ops, ids } = batches.shift()!, c = cursor(run), beats = Math.min(ops.length, 9);
      let p = before;
      set({ replay: before });
      for (let b = 0, done = 0; b < beats; b++) {
        const upto = Math.round(((b + 1) * ops.length) / beats), op = ops[done];
        clearTimeout(c.timer);
        c.queue = [];
        c.step = stepFor(p, op);
        c.at = Date.now();
        await wait(beats > 4 ? 280 : 430);
        if (!state.replay) break; // the person took over
        const r = applyOps(p, ops.slice(done, upto));
        p = r.project;
        done = upto;
        set({ replay: p });
        // Hold on to the clip, so the cursor carries it as it slides.
        const id = r.ids.find((x) => p.clips.some((k) => k.id === x));
        if (id && op.type !== "trim" && op.type !== "roll") c.step = { target: { kind: "clip", id }, label: c.step.label };
        c.at = Date.now();
        await wait(beats > 4 ? 150 : 280);
        if (!state.replay) break;
      }
      if (!state.replay) { batches = []; break; }
      set({ flash: { ids, key: Date.now(), runId: run } });
      frameWork();
    }
  } catch { batches = []; /* the saved project is what counts */ }
  playing = false;
  if (state.replay) set({ replay: null });
}

// A graphic being written: draw it, and bring the playhead there if the person is not busy elsewhere.
let touched = 0;
addEventListener("pointerdown", () => { touched = Date.now(); }, true);
addEventListener("keydown", () => { touched = Date.now(); }, true);
const idle = () => state.follow && !state.playing && Date.now() - touched > 2500;
function onDraft(run: string, m: Draft) {
  const was = state.drafts[run];
  if (!m.draft) {
    const { [run]: _gone, ...drafts } = state.drafts;
    set({ drafts });
    if (was?.draft && idle()) { // show the finished graphic once, in motion
      const from = was.draft.start, end = from + was.draft.duration;
      setTimeout(() => {
        if (!stage || !idle() || Object.keys(state.drafts).length) return;
        seek(from);
        player.current?.play();
        const t = setInterval(() => { if (frame >= end - 1 || !state.playing) { clearInterval(t); if (frame >= end - 1) { player.current?.pause(); seek(from + Math.round((end - from) * 0.6)); } } }, 60);
        setTimeout(() => clearInterval(t), 20000);
      }, 500);
    }
    return;
  }
  // keep the same object while only the code text changes, so the picture is not rebuilt for nothing
  const same = was?.draft && was.draft.compiled === m.draft.compiled && was.draft.start === m.draft.start;
  set({ drafts: { ...state.drafts, [run]: same ? { ...m, draft: was.draft } : m } });
  const c = cursor(run), d = m.draft;
  c.step = { target: d.compiled ? { kind: "preview" } : { kind: "frame", frame: d.start, track: d.trackId }, label: `Drawing ${d.name}` };
  c.at = Date.now();
  if (idle() && (frame < d.start || frame >= d.start + d.duration)) seek(d.start + Math.round(d.duration * 0.6));
}

/** Say that an export is finished, also on the desktop when the editor is out of sight. */
function exportNews(was: Export | undefined, x: Export) {
  if (was?.status !== "running" || solo || (x.status !== "done" && x.status !== "error")) return;
  const text = x.status === "done" ? `Exported ${x.name}` : `The export failed: ${x.error}`;
  notify(text, x.status === "error");
  if (document.hidden && "Notification" in window && Notification.permission === "granted") new Notification(state.root?.name ?? "PromptVideoEditor", { body: text });
}

let ws: WebSocket | null = null;
export function connect(id: string) {
  ws?.close();
  const mine = (ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws?project=${id}`));
  set({ troubles: state.troubles.filter((t) => t.kind !== "save") }); // said again if it is still so
  mine.onmessage = (e) => {
    if (ws !== mine) return;
    const m = JSON.parse(e.data);
    if (m.type === "project") {
      const before = state.project, ch = m.change;
      const show = ch?.author === "agent" && ch.ops?.length && before && !state.inside.length && !document.hidden && !state.draft;
      if (ch && !show) dropReplay(); // the person edited or undid something: show the real state at once
      if (show && !state.replay) set({ replay: before }); // hold the picture until its turn
      const v = open(m.project, state.inside), live = new Set(v.project.clips.map((c) => c.id));
      set({
        root: m.project, ...v, draft: null, undo: m.undo, redo: m.redo, undoRun: m.undoRun, connected: true,
        selection: state.selection.filter((x) => live.has(x)),
      });
      if (show) { batches.push({ run: ch.runId, before, ops: ch.ops, ids: ch.ids }); void playBatches(); }
      if (frame >= projectDuration(v.project)) seek(projectDuration(v.project) - 1);
      if (!before) say(solo ? { t: "here", pane: solo } : { t: "ask" });
    } else if (m.type === "draft") onDraft(m.runId, m);
    else if (m.type === "cache") set({ cache: m.cache });
    else if (m.type === "trouble") set({ troubles: [...state.troubles.filter((t) => (m.kind === "save" ? t.kind !== "save" : t.text !== m.text)), ...(m.text ? [{ kind: m.kind, text: m.text }] : [])] });
    else if (m.type === "people") { const bad = Object.values((m.people ?? {}) as PeopleState).find((x) => x.error); if (bad && !Object.values(state.people).some((x) => x.error)) notify(bad.error!, true); set({ people: m.people ?? {} }); }
    else if (m.type === "library") set({ library: state.library + 1 });
    else if (m.type === "cursor") walk(m.runId, m.steps);
    else if (m.type === "queue") set({ queue: m.queue });
    else if (m.type === "task") { const t = m.task; set({ tasks: [...state.tasks.filter((x) => x.id !== t.id), ...(t.progress === null && !t.error ? [] : [t])] }); if (t.error) { notify(`${t.label}: ${t.error}`, true); setTimeout(() => set({ tasks: state.tasks.filter((x) => x.id !== t.id) }), 8000); } }
    else if (m.type === "runs") set({ runs: m.runs });
    else if (m.type === "run") set({ runs: state.runs.some((r) => r.id === m.run.id) ? state.runs.map((r) => (r.id === m.run.id ? m.run : r)) : [...state.runs, m.run] });
    else if (m.type === "exports") set({ exports: m.exports });
    else if (m.type === "exportPrefs") { if (state.config) set({ config: { ...state.config, settings: { ...state.config.settings, export: m.prefs } } }); } // changed in another window
    else if (m.type === "exportGone") set({ exports: state.exports.filter((x) => x.name !== m.name) });
    else if (m.type === "export") { exportNews(state.exports.find((x) => x.id === m.export.id), m.export); set({ exports: state.exports.some((x) => x.id === m.export.id) ? state.exports.map((x) => (x.id === m.export.id ? m.export : x)) : [m.export, ...state.exports] }); }
  };
  mine.onclose = (e) => {
    if (ws !== mine) return;
    set({ connected: false });
    if (e.code === 4004) { location.hash = ""; if (e.reason && e.reason !== "Deleted") notify(e.reason, true); return; }
    setTimeout(() => { if (ws === mine) connect(id); }, 1000);
  };
}
export function disconnect() {
  batches = [];
  const old = ws;
  ws = null;
  old?.close();
  newest = 0;
  noteFrame(0);
  set({ project: null, root: null, inside: [], keys: null, draft: null, replay: null, drafts: {}, cache: null, troubles: [], menu: null, out: {}, runs: [], exports: [], queue: [], tasks: [], pointer: "select", selection: [], playing: false, source: null, marks: {}, twoUp: null });
}

/** Import with the system's own file window (links files instead of copying them); falls back to the browser's. */
export async function chooseFiles(role?: "reference") {
  set({ busy: "Choose files in the window that opened" });
  const r = await attempt(api<{ supported: boolean }>(`/projects/${pid()}/pick`, { role }));
  set({ busy: null });
  if (!r || r.supported) return;
  const i = Object.assign(document.createElement("input"), { type: "file", accept: "video/*,audio/*,image/*,.mkv,.mov", multiple: true });
  i.onchange = () => void importFiles([...i.files!], role);
  i.click();
}

export async function importFiles(files: Iterable<File>, role?: "reference"): Promise<Asset[]> {
  const out: Asset[] = [];
  for (const file of files) {
    const u = { name: file.name, progress: 0, role };
    set({ uploads: [...state.uploads, u] });
    try {
      out.push(await new Promise<Asset>((resolve, reject) => {
        const x = new XMLHttpRequest();
        x.open("POST", `/api/projects/${pid()}/import?name=${encodeURIComponent(file.name)}${role ? "&role=reference" : ""}`);
        x.setRequestHeader("Content-Type", "application/octet-stream");
        x.upload.onprogress = (e) => { u.progress = e.loaded / e.total; set({ uploads: [...state.uploads] }); };
        x.onload = () => {
          const j = JSON.parse(x.responseText || "{}");
          if (x.status < 300) resolve(j); else reject(new Error(j.error ?? "Import failed"));
        };
        x.onerror = () => reject(new Error(`Could not import ${file.name}`));
        x.send(file);
      }));
    } catch (e) { notify((e as Error).message, true); }
    set({ uploads: state.uploads.filter((y) => y !== u) });
  }
  // The answer can be here before the project that has the files in it. Edits are tried on that project first, so wait for it.
  const known = () => { const l = (state.root ?? state.project)?.assets ?? []; return out.every((a) => l.some((x) => x.id === a.id)); };
  for (let i = 0; i < 100 && !known(); i++) await new Promise((r) => setTimeout(r, 50));
  return out;
}

export const timecode = (f: number, fps: number, ms = false) => {
  const s = Math.abs(f) / fps, m = Math.floor(s / 60);
  return `${f < 0 ? "-" : ""}${m}:${String(Math.floor(s % 60)).padStart(2, "0")}${ms ? "." + String(Math.floor((s % 1) * 1000 + 0.001)).padStart(3, "0") : ":" + String(Math.floor(Math.abs(f) % fps)).padStart(2, "0")}`;
};

/** A stretch of time in words: 45 s, 2 min 5 s. */
export const span = (s: number) => (s < 60 ? `${Math.round(s)} s` : `${Math.floor(Math.round(s) / 60)} min${Math.round(s) % 60 ? ` ${Math.round(s) % 60} s` : ""}`);
/** The rendered preview, when it matches the project exactly as it is now. */
export const smoothFile = (s: State) => (s.project && !s.inside.length && s.cache?.file && s.cache.updatedAt === s.project.updatedAt && !s.draft && !Object.keys(s.drafts).length ? `/cache/${s.project.id}/${s.cache.file}` : null);

/* ---- other windows of this project ---- */
hear((m) => {
  if (m.t === "state") {
    echo = true;
    try { set(m.patch as Partial<State>); if (m.patch.inside && state.root) set({ ...open(state.root, state.inside), draft: null, keys: null }); } finally { echo = false; }
  } else if (m.t === "frame") noteFrame(m.f, true);
  else if (m.t === "cmd" && !stage) { if (m.c === "seekTo" && typeof m.a === "number") noteFrame(m.a, true); }
  else if (m.t === "cmd" && stage) {
    if (m.c === "seekTo" && typeof m.a === "number") { noteFrame(m.a, true); stage.seekTo(m.a); }
    else if (m.c === "play" || m.c === "pause" || m.c === "toggle" || m.c === "requestFullscreen") stage[m.c]();
  } else if (m.t === "ops" && state.project) { if (m.ops) preview(m.ops, true); else { echo = true; try { set({ draft: null }); } finally { echo = false; } } }
  else if (m.t === "here" && !solo) {
    set({ out: { ...state.out, [m.pane]: true } });
    // bring the new window to where this one is
    say({ t: "state", patch: Object.fromEntries(SHARED.filter((k) => k !== "playing").map((k) => [k, state[k]])) });
    say({ t: "cmd", c: "seekTo", a: frame });
  }
  else if (m.t === "bye" && !solo) set({ out: { ...state.out, [m.pane]: false } });
});

/* ---- settings ---- */
export async function loadConfig(fresh = false) { const c = await attempt(api<Config>(`/settings${fresh ? "?fresh=1" : ""}`)); if (c) set({ config: c }); return c; }
export async function saveConfig(patch: Record<string, unknown>) { const r = await attempt(api("/settings", patch)); if (r) await loadConfig(); return !!r; }
type ExportPrefs = Config["settings"]["export"];
/** Export settings are remembered for every project; they show at once and are saved behind the scenes. */
export async function saveExport(patch: Partial<ExportPrefs>) {
  const c = state.config;
  if (!c) return;
  if (patch.auto && "Notification" in window && Notification.permission === "default") void Notification.requestPermission();
  set({ config: { ...c, settings: { ...c.settings, export: { ...c.settings.export, ...patch } } } });
  if (!(await attempt(api("/settings", { export: patch })))) await loadConfig();
}
/** Spare weak devices the live player: they only ever play finished video. */
export const isLight = (s: State) => {
  const l = s.config?.settings.light ?? "auto";
  return l === "on" || (l === "auto" && ((navigator.hardwareConcurrency || 8) <= 4 || ((navigator as { deviceMemory?: number }).deviceMemory ?? 8) <= 4 || matchMedia("(pointer: coarse) and (max-width: 900px)").matches));
};
/** The frame of a thumbnail that is looked at and saved: late enough for every entrance to be over. */
export const stillFrame = (p: Project) => Math.round(p.fps * 0.6);

export const PANE_KEY = { agent: "showAgent", bin: "showBin", preview: "showPreview", side: "showSide", time: "showTime" } as const;
export function detach(pane: Pane, tab = false) {
  if (!popOut(pane, tab)) return notify("The browser blocked the new window. Allow pop-ups for this page, then try again.", true);
  set({ out: { ...state.out, [pane]: true } });
}
export const bringBack = (pane: Pane) => { say({ t: "home", pane }); set({ out: { ...state.out, [pane]: false } }); };
