import { type Asset, type Clip, type Project, clipEnd, isMedia, mainTrack, projectDuration, uid, type Animatable, type Keyframe } from "../../shared/model.ts";
import type { Graphic } from "../../server/graphics.ts";
import { type Op, mates } from "../../shared/ops.ts";
import { shiftKeys } from "./ClipParts.tsx";
import { behindState } from "../../shared/person.ts";
import { api, edit, get, getFrame, loadConfig, notify, player, seek, set, settled, working } from "./store.ts";

const project = () => get().project!;
const selected = () => project().clips.filter((c) => get().selection.includes(c.id));
const under = (p: Project, f: number) => p.clips.filter((c) => c.start < f && clipEnd(c) > f && !p.tracks.find((t) => t.id === c.trackId)?.locked);

export const togglePlay = () => {
  const p = player.current;
  if (!p || !project().clips.length) return;
  if (!p.isPlaying() && getFrame() >= projectDuration(project()) - 1) seek(0);
  p.toggle();
};

/** Clips to cut at a frame: the given ones, with their linked sound if that is switched on. */
export const together = (ids: string[], f: number) => (get().linked ? mates(project(), ids).filter((id) => ids.includes(id) || under(project(), f).some((c) => c.id === id)) : ids);

export function split() {
  const f = getFrame(), at = under(project(), f), sel = at.filter((c) => get().selection.includes(c.id));
  const targets = sel.length ? sel : at.filter((c) => c.trackId === "V1").length ? at.filter((c) => c.trackId === "V1") : at;
  if (!targets.length) return notify("Move the playhead inside a clip to split it");
  void edit([{ type: "split", ids: together(targets.map((c) => c.id), f), frame: f }], "Split");
}

const picked = () => { const k = get().keys, c = k && selected().find((x) => x.id === k.clip); return c && k!.fs.length ? { c, fs: k!.fs } : null; };
export function remove(ripple: boolean) {
  const k = picked();
  if (k) { set({ keys: null }); return void edit([{ type: "update", id: k.c.id, patch: { keyframes: shiftKeys(k.c, k.fs, null) } }], "Remove keyframes"); }
  const ids = selected().map((c) => c.id);
  if (ids.length) void edit([{ type: "delete", ids, ripple }], ripple ? "Ripple delete" : "Delete");
}

/** Trim the start or end of the clip under the playhead to the playhead. */
export async function trimToPlayhead(edge: "start" | "end") {
  const f = getFrame(), at = under(project(), f);
  const c = at.find((x) => get().selection.includes(x.id)) ?? at.find((x) => x.trackId === "V1") ?? at[0];
  if (!c) return notify("Move the playhead inside a clip first");
  const { ripple } = get(), start = c.start;
  await edit([{ type: "trim", id: c.id, edge, frame: f, ripple }], edge === "start" ? "Trim start" : "Trim end");
  if (edge === "start" && ripple) seek(start);
}

export function nudge(by: number) {
  const s = selected();
  if (s.length) void edit([{ type: "move", ids: s.map((c) => c.id), delta: by }], `Nudge ${by > 0 ? "right" : "left"}`);
}

/** Slide the content under fixed clip edges, in seconds. */
export function slip(by: number) {
  const s = selected().filter(isMedia);
  if (s.length) void edit(s.map((c): Op => ({ type: "update", id: c.id, patch: { srcIn: Math.max(0, +(c.srcIn + by).toFixed(4)) } })), `Slip ${Math.round(by * 1000)} ms`);
}

let adding = Promise.resolve();
/** One at a time: the second of two quick ones goes after the first, not over it. */
export const addAsset = (a: Asset, at?: number, trackId?: string, insert = false) => (adding = adding.then(settled).then(() => putAsset(a, at, trackId, insert)).catch((e: Error) => notify(e.message, true)));
async function putAsset(a: Asset, at?: number, trackId?: string, insert = false) {
  const p = project(), [from, to] = get().marks[a.id] ?? [0, a.duration];
  if (a.role) return notify("This is your style reference. Turn that off in Media to use its footage.");
  if (a.status === "error") return notify(a.error ?? "That file could not be read", true);
  const track = trackId ?? (a.kind === "audio" ? "A2" : "V1");
  const start = at ?? Math.max(0, ...p.clips.filter((c) => c.trackId === track).map(clipEnd));
  const duration = a.kind === "image" ? p.fps * 3 : Math.max(1, Math.floor((to - from) * p.fps + 0.02));
  const main = mainTrack(p);
  const ids = await edit([{ type: "add", insert: insert ? (track === main ? true : "aside") : undefined, clip: { id: uid("c"), kind: a.kind, srcIn: a.kind === "image" ? 0 : from, assetId: a.id, start, duration, ...(p.tracks.some((t) => t.id === track) ? { trackId: track } : {}) } }], `Add ${a.name}`);
  set({ selection: ids });
}
export async function addText() {
  const p = project();
  const ids = await edit([{ type: "add", clip: { id: uid("c"), kind: "text", text: "Your text", start: getFrame(), duration: p.fps * 2 } }], "Add text");
  set({ selection: ids });
  if (ids[0]) seek(getFrame() + Math.round(p.fps * 0.7));
}
/** Put clips behind the people in the footage under them, or back in front. */
export async function setBehind(ids: string[], behind: boolean) {
  if (behind && !(await personModel())) return;
  await edit([{ type: "updateMany", ids, patch: { behind } }], behind ? "Behind the person" : "In front of the person");
  if (behind && project().clips.filter((c) => ids.includes(c.id)).every((c) => behindState(project(), c) === "none")) notify("There is no video or picture under this clip yet");
}
/** Turn the framing of wide (or tall) footage so that the people in it stay in view. */
export async function keepInFrame(clips: string[]) {
  if (!(await personModel())) return;
  const r = await working("Looking for the person…", api<{ framed: number; fits: number; nobody: string[] }>(`/projects/${project().id}/reframe`, { clips }));
  if (!r) return;
  notify([r.framed ? `${r.framed} clip${r.framed > 1 ? "s follow" : " follows"} the person` : "", r.fits ? `${r.fits} already show${r.fits > 1 ? "" : "s"} the whole picture` : "", r.nobody.length ? `Nobody found in ${r.nobody.join(", ")}` : ""].filter(Boolean).join(". "), !r.framed && r.nobody.length > 0);
}
/** The cut-out model is fetched once, and only after a clear yes. */
async function personModel() {
  if (!get().config) await loadConfig();
  if (get().config?.person) return true;
  if (!confirm("Cutting out people needs a model that is not on this computer yet.\n\nFile: rvm_mobilenetv3_fp32.onnx, 15 MB\nFrom: github.com/PeterL1n/RobustVideoMatting (GPL-3.0 licence)\n\nIt runs on this computer; your video is not uploaded. Download it?")) return false;
  if (!(await working("Downloading the cut-out model…", api("/person/model", {})))) return false;
  await loadConfig();
  return true;
}
/** A big title that already sits behind the person at the playhead. */
export async function addBehind() {
  if (!(await personModel())) return;
  const p = project();
  const ids = await edit([{ type: "add", clip: { id: uid("c"), kind: "text", text: "TITLE", font: "Anton", textStyle: "bold", animation: "rise", fontSize: Math.round(p.width * (p.width > p.height ? 0.2 : 0.34)), y: Math.round(-p.height * (p.width > p.height ? 0.15 : 0.23)), behind: true, start: getFrame(), duration: p.still ? p.fps : p.fps * 3 } }], "Title behind the person");
  if (ids.length) set({ selection: ids });
  if (!p.still) seek(getFrame() + Math.round(p.fps * 0.7));
}
/** Built-in graphics are ordinary code; the server compiles them on the way in. */
export async function addElement(e: Graphic, at?: number, trackId?: string, insert = false) {
  const p = project();
  const ids = await edit([{ type: "add", insert: insert ? "aside" : undefined, clip: { id: uid("c"), kind: "motion", name: e.name, code: e.code, start: at ?? getFrame(), duration: Math.round(e.seconds * p.fps), text: e.text, color: e.color, accent: e.accent, trackId: trackId ?? (e.group === "Backgrounds" ? (p.clips.some((c) => c.trackId === "V1") ? undefined : "V1") : undefined) } }], `Add ${e.name}`);
  set({ selection: ids });
}
export async function addCaptions() {
  await settled();
  const p = project();
  if (!p.assets.some((a) => a.transcript)) return notify("Captions need a transcript. Import a clip with speech and wait for “Transcribed”.");
  const ids = await edit([{ type: "add", clip: { id: uid("c"), kind: "captions", start: 0, duration: projectDuration(p), y: Math.round(p.height * 0.2), textStyle: "highlight", name: "Captions" } }], "Add captions");
  set({ selection: ids });
}

let clipboard: Clip[] = [], keyboard: Partial<Record<Animatable, Keyframe[]>> | null = null, last: "clips" | "keys" = "clips";
/** Copy the picked keyframes, or all of a clip's when none are picked. */
export function copyKeys() {
  const k = picked(), c = k?.c ?? selected().find((x) => Object.values(x.keyframes ?? {}).some((l) => l!.length));
  if (!c) return notify("Select a clip with keyframes first");
  const ls = Object.entries(c.keyframes!).map(([n, l]) => [n, l!.filter((x) => !k || k.fs.includes(x.f))] as const).filter(([, l]) => l.length), first = Math.min(...ls.flatMap(([, l]) => l.map((x) => x.f)));
  keyboard = Object.fromEntries(ls.map(([n, l]) => [n, l.map((x) => ({ ...x, f: x.f - first }))]));
  last = "keys";
  notify(`${new Set(Object.values(keyboard).flatMap((l) => l!.map((x) => x.f))).size} keyframes copied. Paste puts them at the playhead`);
}
export function pasteKeys() {
  const at = getFrame(), cs = selected();
  if (!keyboard) return notify("Copy some keyframes first");
  if (!cs.length) return notify("Select the clips that should get the keyframes");
  const ops = cs.flatMap((c): Op[] => {
    const f0 = at >= c.start && at < clipEnd(c) ? at - c.start : 0, keyframes = { ...c.keyframes };
    let n = 0;
    for (const [name, l] of Object.entries(keyboard!) as [Animatable, Keyframe[]][]) {
      if (name === "volume" ? !isMedia(c) && c.kind !== "nest" : c.kind === "audio") continue;
      const add = l.map((k) => ({ ...k, f: k.f + f0 })).filter((k) => k.f <= c.duration);
      n += add.length;
      keyframes[name] = [...(c.keyframes?.[name] ?? []).filter((k) => !add.some((x) => x.f === k.f)), ...add];
    }
    return n ? [{ type: "update", id: c.id, patch: { keyframes } }] : [];
  });
  if (!ops.length) return notify("Those keyframes do not fit this kind of clip");
  void edit(ops, "Paste keyframes");
}
export const copy = () => { if (picked()) return copyKeys(); clipboard = structuredClone(selected()); last = "clips"; };
export async function paste() {
  if (last === "keys") return pasteKeys();
  if (!clipboard.length) return;
  const first = Math.min(...clipboard.map((c) => c.start)), g = new Map<string, string>();
  const regroup = (x?: string) => { if (!x) return undefined; if (!g.has(x)) g.set(x, uid("g")); return g.get(x); };
  set({ selection: await edit(clipboard.map((c): Op => ({ type: "add", clip: { ...c, id: uid("c"), groupId: regroup(c.groupId), link: regroup(c.link), ramp: regroup(c.ramp), start: getFrame() + c.start - first } })), "Paste") });
}

/** Moving around: the keys that are not single commands. */
export function onKey(e: KeyboardEvent) {
  const k = e.key.toLowerCase(), p = project(), step = e.shiftKey ? 10 : 1;
  const run = (fn: () => unknown) => { e.preventDefault(); fn(); };
  if (e.ctrlKey || e.metaKey) return;
  const cuts = [...new Set([0, ...p.clips.flatMap((c) => [c.start, clipEnd(c)])])].sort((a, b) => a - b);
  if (k === "arrowleft") run(() => (e.altKey ? slip(-(e.shiftKey ? 0.01 : 0.001)) : seek(getFrame() - step)));
  else if (k === "arrowright") run(() => (e.altKey ? slip(e.shiftKey ? 0.01 : 0.001) : seek(getFrame() + step)));
  else if (k === "arrowup") run(() => seek(cuts.filter((c) => c < getFrame()).at(-1) ?? 0));
  else if (k === "arrowdown") run(() => seek(cuts.find((c) => c > getFrame()) ?? projectDuration(p) - 1));
  else if (k === "home") run(() => seek(0));
  else if (k === "end") run(() => seek(projectDuration(p) - 1));
  else if (e.key === "<") run(() => nudge(-10));
  else if (e.key === ">") run(() => nudge(10));
}
