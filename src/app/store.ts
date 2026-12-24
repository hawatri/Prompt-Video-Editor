import { useSyncExternalStore } from "react";
import { type Asset, type Clip, type Project, projectDuration } from "../../shared/model.ts";
import { type Op, applyOps } from "../../shared/ops.ts";
import { type Step, stepFor } from "../../shared/cursor.ts";
import type { Run } from "../../server/agents.ts";
import type { CacheState } from "../../server/cache.ts";
import type { Export } from "../../server/render.ts";

export type { Run, Export };
export type Draft = { draft: Clip | null; tail: string; lines: number; replaces?: string };
export type Workspace = "edit" | "colour" | "audio" | "deliver";
export type Layout = { agent: number; bin: number; side: number; time: number; showAgent: boolean; showBin: boolean; showSide: boolean };
const saved = <T extends object>(key: string, d: T): T => { try { return { ...d, ...JSON.parse(localStorage.getItem(key) ?? "{}") }; } catch { return d; } };
type State = {
  project: Project | null;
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
  tool: "select" | "blade" | "trim"; workspace: Workspace; bin: string; layout: Layout;
  guides: boolean; loop: boolean; rate: number; follow: boolean; tall: boolean; library: number;
  menu: { x: number; y: number; clip: string | null } | null;
  dialog: "palette" | "keys" | "storage" | null;
  ask: { title: string; value: string; done: (v: string | null) => void } | null;
  busy: string | null; recording: boolean;
  cache: CacheState | null; // the smooth preview being built on the server
};
let state: State = {
  project: null, draft: null, replay: null, undo: null, redo: null, undoRun: null, runs: [], exports: [], selection: [], playing: false, ripple: true, snap: true,
  pxPerSec: 80, flash: { ids: [], key: 0 }, notice: null, connected: false, uploads: [],
  drafts: {}, tool: "select", workspace: "edit", bin: "media", layout: saved("layout", { agent: 300, bin: 290, side: 290, time: 330, showAgent: true, showBin: true, showSide: true }),
  guides: false, loop: false, rate: 1, follow: true, tall: false, library: 0, menu: null, dialog: null, ask: null, busy: null, recording: false, cache: null,
};
const subs = new Set<() => void>();
export const get = () => state;
export const set = (patch: Partial<State>) => { state = { ...state, ...patch }; subs.forEach((f) => f()); };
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
export const player: { current: Transport | null } = { current: null };
export const noteFrame = (f: number) => { if (f !== frame) { frame = f; frameSubs.forEach((s) => s()); } };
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

export async function api<T = unknown>(url: string, body?: unknown): Promise<T> {
  const r = await fetch("/api" + url, body === undefined ? undefined : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    .catch(() => { throw new Error("The editor's server is not answering. Is it still running?"); });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `Request failed (${r.status})`);
  return j;
}
export const setLayout = (l: Partial<Layout>) => { set({ layout: { ...state.layout, ...l } }); localStorage.setItem("layout", JSON.stringify(state.layout)); };
export const ask = (title: string, value = "") => new Promise<string | null>((done) => set({ ask: { title, value, done: (v) => { set({ ask: null }); done(v); } } }));
/** Run something slow with a visible label. */
export async function working<T>(label: string, p: Promise<T>) { set({ busy: label }); try { return await attempt(p); } finally { set({ busy: null }); } }
export const attempt = <T,>(p: Promise<T>) => p.catch((e: Error) => { notify(e.message, true); return undefined; });
const pid = () => state.project!.id;

/** Preview edits locally without saving them (during a drag). */
export function preview(ops: Op[]) {
  try { set({ draft: applyOps(state.project!, ops).project, replay: null }); } catch { /* not possible here; keep the last valid state */ }
}
let sending = Promise.resolve<unknown>(undefined);
export function edit(ops: Op[], label: string): Promise<string[]> {
  try { set({ draft: applyOps(state.project!, ops).project, replay: null }); } catch (e) {
    set({ draft: null });
    notify((e as Error).message, true);
    return Promise.resolve([]);
  }
  const job = sending.then(() => api<{ ids: string[] }>(`/projects/${pid()}/ops`, { ops, label }));
  sending = job.catch(() => {});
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
        if (!idle() || Object.keys(state.drafts).length) return;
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

let ws: WebSocket | null = null;
export function connect(id: string) {
  ws?.close();
  const mine = (ws = new WebSocket(`ws://${location.host}/ws?project=${id}`));
  mine.onmessage = (e) => {
    if (ws !== mine) return;
    const m = JSON.parse(e.data);
    if (m.type === "project") {
      const before = state.project, ch = m.change;
      const show = ch?.author === "agent" && ch.ops?.length && before && !document.hidden && !state.draft;
      if (ch && !show) dropReplay(); // the person edited or undid something: show the real state at once
      if (show && !state.replay) set({ replay: before }); // hold the picture until its turn
      const live = new Set(m.project.clips.map((c: { id: string }) => c.id));
      set({
        project: m.project, draft: null, undo: m.undo, redo: m.redo, undoRun: m.undoRun, connected: true,
        selection: state.selection.filter((x) => live.has(x)),
      });
      if (show) { batches.push({ run: ch.runId, before, ops: ch.ops, ids: ch.ids }); void playBatches(); }
      if (frame >= projectDuration(m.project)) seek(projectDuration(m.project) - 1);
    } else if (m.type === "draft") onDraft(m.runId, m);
    else if (m.type === "cache") set({ cache: m.cache });
    else if (m.type === "library") set({ library: state.library + 1 });
    else if (m.type === "cursor") walk(m.runId, m.steps);
    else if (m.type === "runs") set({ runs: m.runs });
    else if (m.type === "run") set({ runs: state.runs.some((r) => r.id === m.run.id) ? state.runs.map((r) => (r.id === m.run.id ? m.run : r)) : [...state.runs, m.run] });
    else if (m.type === "exports") set({ exports: m.exports });
    else if (m.type === "export") set({ exports: state.exports.some((x) => x.id === m.export.id) ? state.exports.map((x) => (x.id === m.export.id ? m.export : x)) : [m.export, ...state.exports] });
  };
  mine.onclose = (e) => {
    if (ws !== mine) return;
    set({ connected: false });
    if (e.code === 4004) { location.hash = ""; return; }
    setTimeout(() => { if (ws === mine) connect(id); }, 1000);
  };
}
export function disconnect() {
  batches = [];
  const old = ws;
  ws = null;
  old?.close();
  noteFrame(0);
  set({ project: null, draft: null, replay: null, drafts: {}, cache: null, menu: null, runs: [], exports: [], selection: [], playing: false });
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
  return out;
}

export const timecode = (f: number, fps: number, ms = false) => {
  const s = Math.abs(f) / fps, m = Math.floor(s / 60);
  return `${f < 0 ? "-" : ""}${m}:${String(Math.floor(s % 60)).padStart(2, "0")}${ms ? "." + String(Math.floor((s % 1) * 1000 + 0.001)).padStart(3, "0") : ":" + String(Math.floor(Math.abs(f) % fps)).padStart(2, "0")}`;
};

/** The rendered preview, when it matches the project exactly as it is now. */
export const smoothFile = (s: State) => (s.project && s.cache?.file && s.cache.updatedAt === s.project.updatedAt && !s.draft && !Object.keys(s.drafts).length ? `/cache/${s.project.id}/${s.cache.file}` : null);
