// Every action in one list. The menus, right-click menu, command search, shortcut
// sheet and keyboard all read from here, so nothing can exist in one and not another.
import { needModel } from "./PictureTools.tsx";
import { MIDDLE } from "../../shared/pin.ts";
import { ANIMATIONS, LAYOUTS, animation, beatFrames, duck, soundOffset } from "../../shared/auto.ts";
import { fromSrt } from "../../shared/interchange.ts";
import { gradeOf } from "../../shared/looks.ts";
import { type Clip, TRANSITIONS, clipEnd, isMedia, mainTrack, projectDuration, uid } from "../../shared/model.ts";
import { type Op, drift } from "../../shared/ops.ts";
import { keyFrames } from "./ClipParts.tsx";
import { multicamAt, toCamera } from "./Angles.tsx";
import * as act from "./actions.ts";
import { PANES, type Pane } from "./link.ts";
import { saveExport, goInside, type Workspace, stillFrame, bringBack, detach, api, attempt, ask, chooseFiles, edit, get, getFrame, importFiles, notify, player, redo, seek, set, setLayout, undo, working } from "./store.ts";

export type Command = { id: string; label: string; menu: string; key?: string; run: () => unknown; when?: () => boolean; sep?: boolean };
const P = () => get().project!;
const sel = () => P().clips.filter((c) => get().selection.includes(c.id));
const some = () => get().selection.length > 0;
const base = () => `/projects/${P().id}`;
const patchAll = (patch: Partial<Clip>, label: string, f: (c: Clip) => boolean = () => true) => { const ids = sel().filter(f).map((c) => c.id); if (ids.length) return edit([{ type: "updateMany", ids, patch }], label); };
const visual = (c: Clip) => c.kind !== "audio";

export const process = (effect: string, label: string) => {
  const clips = sel().filter(isMedia).map((c) => c.id);
  if (!clips.length) return notify("Select a video or audio clip first");
  return working(`${label}…`, api(base() + "/process", { clips, effect }));
};
export function transition(name: string) {
  const p = P(), f = getFrame();
  let cs = sel().filter(visual);
  if (!cs.length) { const near = p.clips.filter((c) => c.trackId === "V1" && p.clips.some((x) => x.trackId === "V1" && clipEnd(x) === c.start)).sort((a, b) => Math.abs(a.start - f) - Math.abs(b.start - f))[0]; if (near) cs = [near]; }
  if (!cs.length) return notify("Select a clip first, or drag the transition onto a cut");
  return edit(cs.map((c): Op => ({ type: "update", id: c.id, patch: { transition: name, transitionFrames: c.transitionFrames ?? Math.round(p.fps * 0.4), alone: !p.clips.some((x) => x.trackId === c.trackId && clipEnd(x) === c.start) } })), `Transition: ${name}`);
}
export const animate = (name: string) => { const cs = sel().filter(visual); return cs.length ? edit(cs.flatMap((c) => animation(P(), c, name)), `Animate: ${name}`) : notify("Select a clip to animate"); };
/** The track the last right-click was on, or the one of the selected clip. */
const row = () => { const p = P(), id = get().track ?? sel()[0]?.trackId; return p.tracks.find((t) => t.id === id); };
const kin = () => { const t = row(); return t ? P().tracks.filter((x) => x.kind === t.kind) : []; };
const linkedSound = () => sel().filter((c) => c.kind === "audio" && c.link && drift(P(), c));
/** Trade places with the neighbour on the same track. */
function swap(dir: 1 | -1) {
  const cs = sel().sort((a, b) => a.start - b.start), p = P();
  if (cs.some((c) => c.trackId !== cs[0].trackId)) return notify("Select clips on one track to move them past their neighbour");
  const others = p.clips.filter((c) => c.trackId === cs[0].trackId && !cs.includes(c)).sort((a, b) => a.start - b.start);
  const n = dir > 0 ? others.find((c) => c.start >= clipEnd(cs.at(-1)!)) : others.filter((c) => clipEnd(c) <= cs[0].start).at(-1);
  if (!n) return notify(dir > 0 ? "There is no clip after this one" : "There is no clip before this one");
  return edit([{ type: "insertMove", ids: cs.map((c) => c.id), at: dir > 0 ? clipEnd(n) : n.start }], "Swap clips");
}
/** Turn overlapping recordings of the same moment into one clip that can switch between them. */
async function multicam() {
  const p = P(), byAsset = new Map(sel().filter((c) => c.kind === "video" && c.assetId).map((c) => [c.assetId!, c])), cs = [...byAsset.values()];
  if (cs.length < 2) return notify("Select two or more clips from different cameras first");
  if (cs.length > 9) return notify("Up to 9 cameras work together");
  const main = cs.reduce((a, b) => (b.duration > a.duration ? b : a)), rest = cs.filter((c) => c !== main);
  const heard = async (id: string) => { const r = p.assets.find((a) => a.id === id)?.hasAudio ? await fetch(`/media/${p.id}/${id}.peaks`).catch(() => null) : null; return r?.ok ? new Uint8Array(await r.arrayBuffer()) : null; };
  const job = async () => {
    const base = await heard(main.assetId!), silent: string[] = [], clock = (c: Clip) => c.srcIn - (c.start / p.fps) * c.speed;
    const angles = [{ assetId: main.assetId!, at: 0 }];
    for (const c of rest) {
      const mine = base && (await heard(c.assetId!));
      await new Promise((r) => setTimeout(r));
      const by = mine ? soundOffset(base, mine) : null;
      if (by === null) silent.push(c.name);
      angles.push({ assetId: c.assetId!, at: by ?? clock(c) - clock(main) });
    }
    const ids = await edit([{ type: "multicam", id: main.id, angles, remove: rest.map((c) => c.id) }], "Multicam");
    if (!ids.length) return;
    set({ selection: ids });
    notify(silent.length ? `Lined up by their place on the timeline, because the sound did not match: ${silent.join(", ")}` : "Cameras lined up by their sound. Press 1 to 9 to cut between them", silent.length > 0);
  };
  return working("Lining up the cameras…", job());
}
const pick = (accept: string) => new Promise<File[]>((done) => { const i = Object.assign(document.createElement("input"), { type: "file", accept, multiple: true }); i.onchange = () => done([...i.files!]); i.click(); });
const save = (name: string, body: string) => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([body])); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };

let grade: Partial<Clip> | null = null, attributes: Partial<Clip> | null = null;
let recorder: MediaRecorder | null = null;
async function record() {
  if (recorder) { recorder.stop(); return; }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: false } }).catch(() => null);
  if (!stream) return notify("The microphone is not available. Allow it in the browser and try again.", true);
  const parts: Blob[] = [], at = getFrame(), fps = P().fps, r = (recorder = new MediaRecorder(stream));
  // The picture takes a moment to start moving after the microphone does. Measure that and
  // skip it, so words land on the frame that was on screen when they were said.
  let lead = 0, t0 = 0;
  const watch = () => {
    if (recorder !== r) return;
    const f = getFrame();
    if (f > at && t0) lead = Math.max(0, (performance.now() - t0) / 1000 - (f - at) / fps); else requestAnimationFrame(watch);
  };
  // A microphone can need a second to wake up. The film waits for it, or the voice would land too early.
  r.onstart = () => {
    if (recorder !== r || r.state !== "recording") return;
    t0 = performance.now();
    set({ recording: true });
    player.current?.play();
    watch();
  };
  r.ondataavailable = (e) => parts.push(e.data);
  r.onstop = async () => {
    recorder = null;
    set({ recording: false });
    player.current?.pause();
    stream.getTracks().forEach((t) => t.stop());
    if (!parts.some((p) => p.size)) return notify("Nothing was recorded: it was stopped before the microphone was ready.", true);
    const [a] = await importFiles([new File(parts, `Voice-over ${new Date().toLocaleTimeString().replace(/:/g, ".")}.webm`)]);
    if (!a) return;
    const srcIn = Math.min(lead, Math.max(0, a.duration - 0.1));
    set({ selection: await edit([{ type: "add", clip: { id: uid("c"), kind: "audio", assetId: a.id, trackId: "A1", start: at, srcIn, duration: Math.max(1, Math.floor((a.duration - srcIn) * fps)) } }], "Voice-over") });
  };
  r.start();
}
const page = (w: Workspace) => () => set({ workspace: w, ...(w === "audio" ? { bin: "sounds" } : {}) });
const jump = (dir: 1 | -1) => { const f = getFrame(), ms = (P().markers ?? []).map((m) => m.frame), t = dir > 0 ? ms.find((m) => m > f) : ms.filter((m) => m < f).at(-1); if (t !== undefined) seek(t); };
// Video decoders only run forwards, so backwards play steps the playhead by the clock: always true speed, silent.
let backwards: { speed: number; raf: number } | null = null;
export const stopBack = () => { if (backwards) cancelAnimationFrame(backwards.raf); backwards = null; };
function back() {
  const speed = Math.min(8, (backwards?.speed ?? 0.5) * 2), from = getFrame(), t0 = performance.now(), fps = P().fps;
  stopBack();
  player.current?.pause();
  const me = (backwards = { speed, raf: 0 });
  let due = from;
  const tick = () => {
    if (backwards !== me || getFrame() !== due) return; // stopped, or the playhead was moved by hand
    due = Math.max(0, from - Math.floor(((performance.now() - t0) / 1000) * fps * speed));
    seek(due);
    if (due > 0) me.raf = requestAnimationFrame(tick); else stopBack();
  };
  tick();
}
const forward = () => { stopBack(); const { rate, playing } = get(); set({ rate: playing ? Math.min(4, rate * 2) : 1 }); player.current?.play(); };

export const COMMANDS: Command[] = [
  { id: "import", label: "Import media…", menu: "File", key: "Ctrl+I", run: () => { set({ bin: "media" }); return chooseFiles(); } },
  { id: "templates", label: "Choose a template…", menu: "File", run: () => set({ dialog: "templates" }) },
  { id: "importSrt", label: "Import subtitles (SRT) for selected clip…", menu: "File", when: () => sel().some(isMedia), run: async () => { const c = sel().find(isMedia)!; const [f] = await pick(".srt"); if (!f) return; const words = fromSrt(await f.text()); return words.length ? edit([{ type: "words", assetId: c.assetId!, words }], "Import subtitles") : notify("No subtitles found in that file", true); } },
  { id: "saveItem", label: "Save selection to library…", menu: "File", key: "Ctrl+S", when: some, run: async () => { const name = await ask("Save to library as", sel()[0]?.text?.split("\n")[0] || sel()[0]?.name); if (name) { const ok = await working("Saving…", api(base() + "/library", { clips: get().selection, name })); if (ok) { set({ library: get().library + 1, bin: "saved" }); notify(`Saved “${name}”. It is available in every project.`); } } } },
  { id: "check", label: "Check the edit for mistakes", menu: "File", key: "Shift+K", when: () => !P().still && P().clips.length > 0, run: () => set({ dialog: "check" }) },
  { id: "shorts", label: "Shorts from this video…", menu: "File", when: () => !P().still && P().from?.kind !== "opening" && (P().clips.length > 0 || P().assets.length > 0), run: () => set({ dialog: "shorts" }) },
  { id: "openings", label: "Try other openings…", menu: "File", when: () => !P().still && P().from?.kind !== "short" && P().clips.length > 0, run: () => set({ dialog: "openings" }) },
  { id: "deliver", label: "Export…", menu: "File", key: "Ctrl+E", run: page("deliver") },
  { id: "autoExport", label: "Export after every build, on or off", menu: "File", when: () => !P().still && !!get().config, run: () => { const auto = !get().config!.settings.export.auto; notify(auto ? "The whole video is exported each time the agents finish" : "Auto export is off"); return saveExport({ auto }); } },
  { id: "versions", label: "Versions…", menu: "File", key: "Ctrl+Shift+S", run: () => set({ dialog: "versions" }) },
  { id: "phone", label: "Files from your phone…", menu: "File", run: () => set({ dialog: "phone" }) },
  { id: "sheetNew", label: "New empty timeline", menu: "Timeline", sep: true, when: () => !P().still, run: () => newSheet(`Timeline ${(P().sheets?.length ?? 0) + 2}`, undefined, true) },
  ...([["9:16", 1080, 1920], ["1:1", 1080, 1080], ["4:5", 1080, 1350], ["16:9", 1920, 1080]] as const).map(([n, w, h]): Command => ({ id: "sheet" + n, label: `This edit as ${n}, beside this one`, menu: "Timeline", when: () => !P().still && P().clips.length > 0 && Math.abs(P().width / P().height - w / h) > 0.01, run: async () => { await newSheet(n, [w, h]); notify("A copy in the new shape. Clips fill the frame again: use Keep the person in frame, or drag the framing"); } })),
  { id: "openTimeline", label: "Open a timeline of Premiere, Resolve or Final Cut…", menu: "File", when: () => !P().still, run: openTimeline },
  { id: "saveFile", label: "Save the project as one file", menu: "File", run: () => { const a = document.createElement("a"); a.href = `/api${base()}/file`; a.download = ""; a.click(); notify("Packing the project with its media. Open it on the start page of another computer"); } },
  { id: "many", label: "Many videos from a table…", menu: "File", when: () => !P().still, run: () => set({ dialog: "many" }) },
  { id: "brands", label: "Brand kits…", menu: "File", run: () => set({ dialog: "brands" }) },
  { id: "post", label: "Post the video…", menu: "File", when: () => !P().still, run: () => set({ dialog: "post" }) },
  { id: "snapshot", label: "Save current frame as PNG", menu: "File", run: () => { const a = document.createElement("a"); a.href = `/api${base()}/frame/${P().still ? stillFrame(P()) : getFrame()}`; a.download = ""; a.click(); notify("Rendering the frame at full size…"); } },
  { id: "script", label: "Save transcript as text", menu: "File", run: async () => { const { timelineWords } = await import("../../shared/captions.ts"); save(`${P().name}.txt`, timelineWords(P()).map((w) => w.t).join(" ")); } },
  { id: "folder", label: "Open project folder", menu: "File", run: () => api(base() + "/folder", {}) },
  { id: "settings", label: "Settings, AI and keys…", menu: "File", sep: true, run: () => set({ dialog: "settings" }) },
  { id: "storage", label: "Storage…", menu: "File", run: () => set({ dialog: "storage" }) },
  { id: "home", label: "All projects", menu: "File", sep: true, run: () => { location.hash = ""; } },

  { id: "undo", label: "Undo", menu: "Edit", key: "Ctrl+Z", when: () => !!get().undo, run: undo },
  { id: "redo", label: "Redo", menu: "Edit", key: "Ctrl+Y", when: () => !!get().redo, run: redo },
  { id: "history", label: "Show history", menu: "Edit", run: () => set({ bin: "history", workspace: "edit" }) },
  { id: "cut", label: "Cut", menu: "Edit", key: "Ctrl+X", sep: true, when: some, run: () => { act.copy(); act.remove(false); } },
  { id: "copy", label: "Copy", menu: "Edit", key: "Ctrl+C", when: some, run: act.copy },
  { id: "paste", label: "Paste at playhead", menu: "Edit", key: "Ctrl+V", run: act.paste },
  { id: "duplicate", label: "Duplicate after", menu: "Edit", key: "Ctrl+D", when: some, run: async () => { const cs = sel(), d = Math.max(...cs.map(clipEnd)) - Math.min(...cs.map((c) => c.start)); const g = new Map<string, string>(); set({ selection: await edit(cs.map((c): Op => ({ type: "add", insert: cs.length === 1, clip: { ...c, id: uid("c"), groupId: c.groupId && (g.get(c.groupId) ?? (g.set(c.groupId, uid("g")), g.get(c.groupId))), start: c.start + d } })), "Duplicate") }); } },
  { id: "copyGrade", label: "Copy colour", menu: "Edit", sep: true, when: () => sel().some(visual), run: () => { grade = gradeOf(sel().find(visual)!); notify("Colour copied"); } },
  { id: "pasteGrade", label: "Paste colour", menu: "Edit", when: () => some() && !!grade, run: () => patchAll(grade!, "Paste colour", visual) },
  { id: "copyAttr", label: "Copy all settings", menu: "Edit", key: "Ctrl+Alt+C", when: some, run: () => { const c = sel()[0]; attributes = { ...gradeOf(c), x: c.x, y: c.y, panX: c.panX ?? 0, panY: c.panY ?? 0, scale: c.scale, rotation: c.rotation, opacity: c.opacity, volume: c.volume, fadeIn: c.fadeIn, fadeOut: c.fadeOut, blend: c.blend ?? "normal", crop: c.crop, mask: c.mask, keyframes: c.keyframes }; notify("Settings copied"); } },
  { id: "pasteAttr", label: "Paste all settings", menu: "Edit", key: "Ctrl+Alt+V", when: () => some() && !!attributes, run: () => patchAll(attributes!, "Paste settings") },
  { id: "selectAll", label: "Select all", menu: "Edit", key: "Ctrl+A", sep: true, run: () => set({ selection: P().clips.map((c) => c.id) }) },
  { id: "selectAfter", label: "Select everything after playhead", menu: "Edit", run: () => set({ selection: P().clips.filter((c) => c.start >= getFrame()).map((c) => c.id) }) },
  { id: "deselect", label: "Deselect", menu: "Edit", key: "Esc", run: () => set({ selection: [], keys: null, tool: "select", menu: null }) },
  { id: "delete", label: "Delete, leave gap", menu: "Edit", key: "Del", sep: true, when: some, run: () => act.remove(false) },
  { id: "rippleDelete", label: "Delete and close gap", menu: "Edit", key: "Shift+Del", when: some, run: () => act.remove(true) },

  { id: "split", label: "Split at playhead", menu: "Clip", key: "S", run: act.split },
  { id: "splitAll", label: "Split all tracks at playhead", menu: "Clip", key: "Shift+S", run: () => { const f = getFrame(), ids = P().clips.filter((c) => c.start < f && clipEnd(c) > f && !P().tracks.find((t) => t.id === c.trackId)?.locked).map((c) => c.id); return ids.length ? edit([{ type: "split", ids, frame: f }], "Split all") : notify("Nothing under the playhead"); } },
  { id: "trimStart", label: "Trim start to playhead", menu: "Clip", key: "Q", run: () => act.trimToPlayhead("start") },
  { id: "trimEnd", label: "Trim end to playhead", menu: "Clip", key: "W", run: () => act.trimToPlayhead("end") },
  { id: "nudgeL", label: "Nudge one frame left", menu: "Clip", key: ",", when: some, run: () => act.nudge(-1) },
  { id: "nudgeR", label: "Nudge one frame right", menu: "Clip", key: ".", when: some, run: () => act.nudge(1) },
  { id: "swapL", label: "Swap with the clip before", menu: "Clip", key: "Alt+,", when: some, run: () => swap(-1) },
  { id: "swapR", label: "Swap with the clip after", menu: "Clip", key: "Alt+.", when: some, run: () => swap(1) },
  { id: "nest", label: "Nest into one clip…", menu: "Clip", key: "Ctrl+Alt+G", sep: true, when: () => sel().some(visual) && !P().still, run: async () => { const n = await ask("Name of the nested clip", "Nested clip"); if (n) set({ selection: await edit([{ type: "nest", ids: get().selection, name: n }], "Nest clips") }); } },
  { id: "openNest", label: "Open nested clip", menu: "Clip", key: "Enter", when: () => sel().length === 1 && !!sel()[0].nest, run: () => goInside([...get().inside, { id: sel()[0].id, name: sel()[0].name }]) },
  { id: "closeNest", label: "Back out of the nested clip", menu: "Clip", key: "Shift+Enter", when: () => get().inside.length > 0, run: () => goInside(get().inside.slice(0, -1)) },
  { id: "unnest", label: "Take nested clip apart", menu: "Clip", when: () => sel().length === 1 && !!sel()[0].nest, run: async () => set({ selection: await edit([{ type: "unnest", id: sel()[0].id }], "Take apart") }) },
  { id: "replace", label: "Replace footage…", menu: "Clip", when: () => sel().length === 1 && (!!sel()[0].assetId || !!sel()[0].nest), run: () => { set({ bin: "media", workspace: "edit" }); notify("Click the swap button next to a file in Media, or hold Alt and drop a file on the clip"); } },
  { id: "selectKeys", label: "Select all keyframes of the clip", menu: "Edit", sep: true, when: () => sel().length === 1 && keyFrames(sel()[0], false).length > 0, run: () => set({ keys: { clip: sel()[0].id, fs: keyFrames(sel()[0], false) } }) },
  { id: "copyKeys", label: "Copy keyframes", menu: "Edit", key: "Ctrl+Shift+C", when: () => sel().some((c) => keyFrames(c, false).length > 0), run: act.copyKeys },
  { id: "pasteKeys", label: "Paste keyframes at playhead", menu: "Edit", key: "Ctrl+Shift+V", when: some, run: act.pasteKeys },
  { id: "group", label: "Group", menu: "Clip", key: "Ctrl+G", sep: true, when: () => get().selection.length > 1, run: () => edit([{ type: "group", ids: get().selection }], "Group") },
  { id: "ungroup", label: "Ungroup", menu: "Clip", key: "Ctrl+Shift+G", when: () => sel().some((c) => c.groupId), run: () => edit([{ type: "ungroup", ids: get().selection }], "Ungroup") },
  { id: "enable", label: "Turn clip on or off", menu: "Clip", key: "D", when: some, run: () => patchAll({ disabled: !sel()[0].disabled }, sel()[0].disabled ? "Turn on" : "Turn off") },
  { id: "behind", label: "Behind the person, or back in front", menu: "Clip", key: "Shift+B", when: () => sel().some((c) => visual(c) && c.kind !== "adjust"), run: () => { const cs = sel().filter((c) => visual(c) && c.kind !== "adjust"); return act.setBehind(cs.map((c) => c.id), !cs[0].behind); } },
  { id: "rename", label: "Rename…", menu: "Clip", when: () => sel().length === 1, run: async () => { const n = await ask("Clip name", sel()[0].name); if (n) return patchAll({ name: n }, "Rename"); } },
  { id: "freeze", label: "Freeze frame at playhead", menu: "Clip", key: "Shift+F", sep: true, run: () => { const f = getFrame(), c = P().clips.filter((x) => x.kind === "video" && x.start <= f && clipEnd(x) > f).sort((a) => (get().selection.includes(a.id) ? -1 : 1))[0]; return c ? working("Freezing the frame…", api(base() + "/freeze", { clip: c.id, frame: f })) : notify("Put the playhead on a video clip"); } },
  { id: "reverse", label: "Reverse", menu: "Clip", when: () => sel().some(isMedia), run: () => process("reverse", "Reversing") },
  { id: "autoColour", label: "Automatic colour", menu: "Clip", sep: true, when: () => sel().some((c) => c.kind === "video" || c.kind === "image"), run: () => working("Measuring colour…", api(base() + "/grade", { clips: sel().filter((c) => c.kind === "video" || c.kind === "image").map((c) => c.id) })) },
  { id: "track", label: "Follow something in the picture", menu: "Clip", run: () => set({ pointer: "track" }) },
  { id: "hide", label: "Hide a part of the picture", menu: "Clip", run: () => set({ pointer: "hide" }) },
  { id: "corners", label: "Fit onto a screen by four corners", menu: "Clip", when: () => sel().some((c) => visual(c) && c.kind !== "captions"), run: async () => { const c = sel().find((x) => visual(x) && x.kind !== "captions")!; if (await edit([{ type: "update", id: c.id, patch: { corners: { q: MIDDLE } } }], "Fit onto four corners")) { set({ pointer: "select", selection: [c.id] }); notify("Drag the four corners onto the screen, then press Follow in the Inspector under Effects"); } } },
  { id: "likeFile", label: "This colour on every clip of the same footage", menu: "Clip", when: () => sel().some((c) => !!c.assetId && visual(c)), run: () => { const c = sel().find((x) => x.assetId && visual(x))!; return spread(c, P().clips.filter((x) => x.assetId === c.assetId), "Colour for all of this footage"); } },
  { id: "likeTrack", label: "This colour on every clip of the track", menu: "Clip", when: () => sel().some((c) => !!c.assetId && visual(c)), run: () => { const c = sel().find((x) => x.assetId && visual(x))!; return spread(c, P().clips.filter((x) => x.trackId === c.trackId && (x.kind === "video" || x.kind === "image")), "Colour for the whole track"); } },
  { id: "drawMask", label: "Draw a mask", menu: "Clip", when: () => sel().some(visual), run: () => set({ pointer: "mask" }) },
  { id: "sharper", label: "Make small video sharper", menu: "Clip", when: () => sel().some((c) => c.kind === "video"), run: async () => { const c = sel().find((x) => x.kind === "video")!; if (!(await needModel("sharp"))) return; notify("Working in the background, one picture after the other. You can go on editing"); void attempt(api(base() + "/sharper", { clip: c.id })).then((r) => r && notify("The clip is sharper now. Undo returns to the original")); } },
  { id: "cleanpicture", label: "Reduce picture noise", menu: "Clip", when: () => sel().some((c) => c.kind === "video"), run: () => process("cleanpicture", "Reducing picture noise") },
  { id: "deflicker", label: "Even out flicker", menu: "Clip", when: () => sel().some((c) => c.kind === "video"), run: () => process("deflicker", "Evening out flicker") },
  { id: "stabilize", label: "Stabilise", menu: "Clip", when: () => sel().some((c) => c.kind === "video"), run: () => process("stabilize", "Stabilising") },
  { id: "smooth", label: "Smooth slow motion", menu: "Clip", when: () => sel().some((c) => c.kind === "video"), run: () => process("smooth", "Building in-between frames") },
  { id: "scenes", label: "Cut at every shot change", menu: "Clip", when: () => sel().some((c) => c.kind === "video"), run: async () => { const r = await working("Looking for shot changes…", api<{ cuts: number }>(base() + "/scenes", { clip: sel().find((c) => c.kind === "video")!.id })); if (r) notify(r.cuts ? `${r.cuts} shot changes cut` : "No shot changes found"); } },
  { id: "flipH", label: "Flip horizontally", menu: "Clip", sep: true, when: () => sel().some(visual), run: () => patchAll({ flipX: !sel().find(visual)!.flipX }, "Flip", visual) },
  { id: "flipV", label: "Flip vertically", menu: "Clip", when: () => sel().some(visual), run: () => patchAll({ flipY: !sel().find(visual)!.flipY }, "Flip", visual) },
  { id: "keepIn", label: "Keep the person in frame", menu: "Clip", when: () => sel().some((c) => c.kind === "video" || c.kind === "image"), run: () => act.keepInFrame(sel().filter((c) => c.kind === "video" || c.kind === "image").map((c) => c.id)) },
  { id: "resetFrame", label: "Reset position and size", menu: "Clip", when: () => sel().some(visual), run: () => edit(sel().filter(visual).map((c): Op => { const { panX: _x, panY: _y, ...keyframes } = c.keyframes ?? {}; return { type: "update", id: c.id, patch: { x: 0, y: 0, panX: 0, panY: 0, scale: 1, rotation: 0, crop: { l: 0, t: 0, r: 0, b: 0 }, flipX: false, flipY: false, keyframes } }; }), "Reset position") },
  { id: "clearKeys", label: "Remove all keyframes", menu: "Clip", when: () => sel().some((c) => c.keyframes), run: () => patchAll({ keyframes: {} }, "Remove keyframes") },
  ...Object.entries(LAYOUTS).map(([name, f], i): Command => ({ id: "layout" + i, label: name, menu: "Layout", when: () => sel().some(visual), run: () => patchAll(f(P().width, P().height), `Layout: ${name}`, visual) })),

  { id: "followSpeaker", label: "Switch cameras to who is speaking…", menu: "Camera", when: () => P().clips.some((c) => c.angles), run: () => set({ dialog: "speakers" }) },
  { id: "multicam", label: "Make multicam from selected clips", menu: "Camera", when: () => new Set(sel().filter((c) => c.kind === "video").map((c) => c.assetId)).size > 1, run: multicam },
  ...Array.from({ length: 9 }, (_, i): Command => ({ id: "cam" + (i + 1), label: `Cut to camera ${i + 1}`, menu: "Camera", key: String(i + 1), sep: !i, when: () => !!multicamAt(P(), getFrame(), get().selection)?.angles?.[i], run: () => toCamera(i) })),
  { id: "marker", label: "Add marker", menu: "Timeline", key: "M", run: () => edit([{ type: "marker", frame: getFrame() }], "Add marker") },
  { id: "markerName", label: "Add named marker…", menu: "Timeline", key: "Shift+M", run: async () => { const f = getFrame(), n = await ask("Marker name"); if (n !== null) return edit([{ type: "marker", frame: f, name: n }], "Add marker"); } },
  { id: "nextMarker", label: "Next marker", menu: "Timeline", key: "Shift+↓", run: () => jump(1) },
  { id: "prevMarker", label: "Previous marker", menu: "Timeline", key: "Shift+↑", run: () => jump(-1) },
  { id: "beats", label: "Markers on beats of selected music", menu: "Timeline", when: () => sel().some((c) => c.kind === "audio"), run: () => { const fs = sel().flatMap((c) => beatFrames(P(), c)); return fs.length ? edit(fs.map((frame): Op => ({ type: "marker", frame, name: "beat", color: "#ff9ccf" })), "Markers on beats") : notify("No steady beat found in that clip"); } },
  { id: "clearMarkers", label: "Remove all markers", menu: "Timeline", when: () => !!P().markers?.length, run: () => edit(P().markers!.map((m): Op => ({ type: "editMarker", id: m.id, patch: null })), "Remove markers") },
  { id: "in", label: "Mark in", menu: "Timeline", key: "I", sep: true, run: () => { const o = P().outPoint ?? null, f = getFrame(); return edit([{ type: "range", in: f, out: o !== null && o <= f ? null : o }], "Mark in"); } },
  { id: "out", label: "Mark out", menu: "Timeline", key: "O", run: () => { const i = P().inPoint ?? null, f = getFrame() + 1; return edit([{ type: "range", in: i !== null && i >= f ? null : i, out: f }], "Mark out"); } },
  { id: "clearRange", label: "Clear in and out", menu: "Timeline", key: "Alt+X", run: () => edit([{ type: "range", in: null, out: null }], "Clear in and out") },
  { id: "cutRange", label: "Cut out the marked range", menu: "Timeline", when: () => P().inPoint != null && P().outPoint != null, run: () => edit([{ type: "cutRange", from: P().inPoint!, to: P().outPoint! }, { type: "range", in: null, out: null }], "Cut range") },
  { id: "gaps", label: "Close gaps on main track", menu: "Timeline", sep: true, run: () => edit([{ type: "closeGaps", trackId: "V1" }], "Close gaps") },
  { id: "addV", label: "Add video track", menu: "Timeline", run: () => edit([{ type: "addTrack", kind: "visual" }], "Add track") },
  { id: "addA", label: "Add audio track", menu: "Timeline", run: () => edit([{ type: "addTrack", kind: "audio" }], "Add track") },
  { id: "trackUp", label: "Move track up", menu: "Timeline", sep: true, when: () => { const k = kin(), t = row(); return !!t && (t.kind === "visual" ? k.at(-1) : k[0]) !== t; }, run: () => { const t = row()!; return edit([{ type: "moveTrack", id: t.id, by: t.kind === "visual" ? 1 : -1 }], "Move track up"); } },
  { id: "trackDown", label: "Move track down", menu: "Timeline", when: () => { const k = kin(), t = row(); return !!t && (t.kind === "visual" ? k[0] : k.at(-1)) !== t; }, run: () => { const t = row()!; return edit([{ type: "moveTrack", id: t.id, by: t.kind === "visual" ? -1 : 1 }], "Move track down"); } },
  { id: "trackName", label: "Rename track…", menu: "Timeline", when: () => !!row(), run: async () => { const t = row()!, n = await ask("Track name", t.name); if (n) return edit([{ type: "track", id: t.id, patch: { name: n } }], "Rename track"); } },
  { id: "trackDelete", label: "Delete track and its clips", menu: "Timeline", when: () => { const t = row(); return !!t && !t.locked && t.id !== mainTrack(P()) && kin().length > 1; }, run: () => { const t = row()!, n = P().clips.filter((c) => c.trackId === t.id).length; void edit([{ type: "deleteTrack", id: t.id }], `Delete track ${t.name}`); if (n) notify(`Track removed with ${n} clip${n > 1 ? "s" : ""}. Ctrl+Z brings them back`); } },
  { id: "linked", label: "Linked selection on or off", menu: "Timeline", key: "Shift+L", run: () => set({ linked: !get().linked }) },
  { id: "ripple", label: "Ripple on or off", menu: "Timeline", key: "R", sep: true, run: () => set({ ripple: !get().ripple }) },
  { id: "insert", label: "Push clips aside when dropping, on or off", menu: "Timeline", key: "P", run: () => set({ insert: !get().insert }) },
  { id: "curves", label: "Curve editor", menu: "Timeline", key: "Shift+C", run: () => { const on = !get().curves; set({ curves: on }); if (on && get().layout.time < 480) setLayout({ time: 480 }); } },
  { id: "snap", label: "Snapping on or off", menu: "Timeline", key: "N", run: () => set({ snap: !get().snap }) },

  { id: "text", label: "Text", menu: "Insert", key: "T", run: act.addText },
  { id: "behindTitle", label: "Title behind the person", menu: "Insert", run: act.addBehind },
  { id: "captions", label: "Captions from speech", menu: "Insert", key: "C", run: act.addCaptions },
  { id: "translate", label: "Translate captions…", menu: "Insert", when: () => !P().still, run: () => set({ dialog: "translate" }) },
  { id: "adjust", label: "Adjustment layer", menu: "Insert", run: async () => { const p = P(); set({ selection: await edit([{ type: "add", clip: { id: uid("c"), kind: "adjust", name: "Adjustment", start: getFrame(), duration: p.fps * 3 } }], "Adjustment layer") }); } },
  { id: "elements", label: "Titles, callouts and shapes…", menu: "Insert", run: () => set({ bin: "elements" }) },
  { id: "sounds", label: "Sound effects…", menu: "Insert", run: () => set({ bin: "sounds" }) },

  { id: "detach", label: "Detach audio from video", menu: "Audio", when: () => sel().some((c) => c.kind === "video"), run: () => edit(sel().filter((c) => c.kind === "video").map((c): Op => ({ type: "detachAudio", id: c.id })), "Detach audio") },
  { id: "link", label: "Link picture and sound", menu: "Audio", when: () => sel().some((c) => c.kind === "video") && sel().some((c) => c.kind === "audio") && !sel().every((c) => c.link && c.link === sel()[0].link), run: () => edit([{ type: "link", ids: get().selection, on: true }], "Link") },
  { id: "unlink", label: "Unlink picture and sound", menu: "Audio", when: () => sel().some((c) => c.link), run: () => edit([{ type: "link", ids: get().selection, on: false }], "Unlink") },
  { id: "resync", label: "Bring sound back in step", menu: "Audio", when: () => linkedSound().length > 0, run: () => edit(linkedSound().map((c): Op => ({ type: "move", ids: [c.id], delta: drift(P(), c)! })), "Bring sound back in step") },
  { id: "pitch", label: "Keep the pitch at this speed", menu: "Audio", when: () => sel().some((c) => isMedia(c) && Math.abs(c.speed - 1) > 0.001), run: async () => { const c = sel().find((x) => isMedia(x) && Math.abs(x.speed - 1) > 0.001)!; await working("Making sound that keeps its pitch…", api(base() + "/pitch", { clip: c.id })); } },
  { id: "cleanup", label: "Clean up speech…", menu: "Audio", key: "Shift+U", when: () => !P().still && P().clips.length > 0, run: () => set({ dialog: "cleanup" }) },
  { id: "speakers", label: "Who is speaking…", menu: "Audio", when: () => !P().still && P().clips.length > 0, run: () => set({ dialog: "speakers" }) },
  { id: "say", label: "Voice-over from text…", menu: "Audio", when: () => !P().still, run: () => set({ dialog: "say" }) },
  { id: "fitMusic", label: "Fit music to the picture", menu: "Audio", when: () => sel().some((c) => c.kind === "audio"), run: () => working("Fitting the music…", api(base() + "/fit-music", { clip: sel().find((c) => c.kind === "audio")!.id })) },
  { id: "songParts", label: "Markers on the parts of the song", menu: "Audio", when: () => sel().some((c) => c.kind === "audio"), run: songParts },
  { id: "duck", label: "Lower music while someone speaks", menu: "Audio", run: () => { const p = P(), s = sel().filter((c) => c.kind === "audio"), cs = s.length ? s : p.clips.filter((c) => c.trackId === "A2"); return cs.length ? edit(duck(p, cs.map((c) => c.id)), "Duck music") : notify("Select the music clip first"); } },
  { id: "mute", label: "Mute or unmute clip", menu: "Audio", key: "Shift+D", when: () => sel().some(isMedia), run: () => patchAll({ volume: sel().find(isMedia)!.volume ? 0 : 1 }, "Mute", isMedia) },
  { id: "dub", label: "Dub the voice…", menu: "Audio", when: () => !P().still, run: () => set({ dialog: "dub" }) },
  { id: "recordAll", label: "Record screen and camera…", menu: "Insert", when: () => !P().still, run: () => { if (!get().recording) set({ dialog: "record" }); } },
  { id: "record", label: "Record voice-over", menu: "Audio", run: record },
  ...[["voice", "Enhance voice"], ["denoise", "Reduce noise"], ["normalize", "Normalise loudness"], ["compress", "Compress"], ["deess", "De-ess"], ["declick", "Remove clicks"], ["bass", "Bass boost"], ["treble", "Brighten"], ["radio", "Telephone"], ["muffled", "Muffled"], ["echo", "Echo"], ["room", "Room reverb"], ["deep", "Deeper voice"], ["high", "Higher voice"], ["onlyvoice", "Keep only the voice"], ["onlymusic", "Take the voice out"]]
    .map(([k, label], i): Command => ({ id: "snd_" + k, label, menu: "Audio", sep: i === 0, when: () => sel().some(isMedia), run: () => process(k, label) })),

  ...TRANSITIONS.filter((t) => t !== "none").map((t): Command => ({ id: "tr_" + t, label: t[0].toUpperCase() + t.slice(1), menu: "Transition", run: () => transition(t) })),
  { id: "tr_none", label: "Remove transition", menu: "Transition", sep: true, when: () => sel().some((c) => c.transition), run: () => patchAll({ transition: "none" }, "Remove transition") },
  ...ANIMATIONS.map((a): Command => ({ id: "an_" + a, label: a[0].toUpperCase() + a.slice(1), menu: "Animate", when: () => sel().some(visual), run: () => animate(a) })),

  ...(["edit", "colour", "audio", "thumbs", "deliver", "board"] as const).map((w, i): Command => ({ id: "ws_" + w, label: `${w === "thumbs" ? "Thumbnails" : w[0].toUpperCase() + w.slice(1)} page`, menu: "View", key: `Shift+${i + 1}`, run: page(w) })),
  { id: "vAgent", label: "Agent panel", menu: "View", sep: true, run: () => setLayout({ showAgent: !get().layout.showAgent }) },
  { id: "vBin", label: "Media panel", menu: "View", run: () => setLayout({ showBin: !get().layout.showBin }) },
  { id: "vSide", label: "Inspector", menu: "View", run: () => setLayout({ showSide: !get().layout.showSide }) },
  { id: "vTime", label: "Timeline panel", menu: "View", run: () => setLayout({ showTime: !get().layout.showTime }) },
  { id: "vPreview", label: "Preview panel", menu: "View", run: () => setLayout({ showPreview: !get().layout.showPreview }) },
  ...(Object.keys(PANES) as Pane[]).map((k, i): Command => ({ id: "out_" + k, label: `${PANES[k]} in its own window`, menu: "View", sep: !i, run: () => (get().out[k] ? bringBack(k) : detach(k)) })),
  { id: "allPanes", label: "Reset the panels", menu: "View", run: () => { for (const k of Object.keys(PANES) as Pane[]) if (get().out[k]) bringBack(k); setLayout({ agent: 300, bin: 290, side: 290, time: 330, showAgent: true, showBin: true, showSide: true, showTime: true, showPreview: true }); } },
  { id: "follow", label: "Follow agents in the preview", menu: "View", run: () => { set({ follow: !get().follow }); notify(get().follow ? "The preview follows agents as they draw" : "The preview stays where you put it"); } },
  { id: "tall", label: "Taller tracks", menu: "View", run: () => set({ tall: !get().tall }) },
  { id: "guides", label: "Safe areas and thirds", menu: "View", key: "G", run: () => set({ guides: !get().guides }) },
  { id: "loop", label: "Loop playback", menu: "View", run: () => set({ loop: !get().loop }) },
  { id: "fullscreen", label: "Full screen preview", menu: "View", key: "F", run: () => { try { player.current?.requestFullscreen(); } catch { notify("Full screen is not available here"); } } },
  { id: "zoomIn", label: "Zoom timeline in", menu: "View", key: "+", sep: true, run: () => set({ pxPerSec: Math.min(1200, get().pxPerSec * 1.4) }) },
  { id: "zoomOut", label: "Zoom timeline out", menu: "View", key: "-", run: () => set({ pxPerSec: Math.max(4, get().pxPerSec / 1.4) }) },
  { id: "fit", label: "Fit timeline", menu: "View", key: "Shift+Z", run: () => { const w = document.querySelector(".scroller")?.clientWidth ?? 900; set({ pxPerSec: Math.max(4, Math.min(1200, ((w - 190) * P().fps) / projectDuration(P()))) }); } },

  { id: "play", label: "Play or pause", menu: "Play", key: "Space", run: () => { if (backwards) stopBack(); else act.togglePlay(); } },
  { id: "back", label: "Play backwards, again for faster", menu: "Play", key: "J", run: back },
  { id: "pause", label: "Pause", menu: "Play", key: "K", run: () => { stopBack(); player.current?.pause(); set({ rate: 1 }); } },
  { id: "fwd", label: "Play forwards, again for faster", menu: "Play", key: "L", run: forward },

  { id: "blade", label: "Blade tool", menu: "Tools", key: "B", run: () => set({ tool: "blade" }) },
  { id: "slide", label: "Slide tool", menu: "Tools", key: "U", run: () => set({ tool: "slide" }) },
  { id: "select", label: "Selection tool", menu: "Tools", key: "V", run: () => set({ tool: "select" }) },
  { id: "palette", label: "Search every command", menu: "Help", key: "Ctrl+K", run: () => set({ dialog: "palette" }) },
  { id: "point", label: "Point at a change", menu: "Edit", key: "D", sep: true, run: () => set({ pointer: "draw" }) },
  { id: "comment", label: "Comment on the picture", menu: "Edit", run: () => set({ pointer: "comment" }) },
  { id: "pointRange", label: "Say what should change in the marked range…", menu: "Edit", when: () => P().inPoint != null || P().outPoint != null, run: pointRange },
  { id: "lottie", label: "Lottie animation…", menu: "Insert", run: lottie },
  { id: "site", label: "Video from a website…", menu: "Insert", when: () => !P().still, run: () => set({ dialog: "site" }) },
  { id: "make", label: "Make a clip or music with AI…", menu: "Insert", run: () => set({ dialog: "make", making: null }) },
  { id: "board", label: "Board for ideas", menu: "Insert", when: () => !P().still, run: page("board") },
  { id: "plan", label: "Plan of shots", menu: "Insert", when: () => !P().still, run: () => set({ bin: "plan", workspace: "edit" }) },
  { id: "setKeys", label: "Change keyboard shortcuts…", menu: "Help", run: () => set({ dialog: "shortcuts" }) },
  { id: "keys", label: "Keyboard shortcuts", menu: "Help", key: "?", run: () => set({ dialog: "keys" }) },
];
const GRADE = ["look", "lookAmount", "brightness", "contrast", "saturation", "temperature", "tint", "hue", "vignette", "grain", "shadows", "highlights", "lift", "gamma", "gain", "curves", "hsl", "lut", "input"] as const;
const spread = (c: Clip, to: Clip[], label: string) => { const ids = to.filter((x) => x.id !== c.id && (x.kind === "video" || x.kind === "image")).map((x) => x.id), from = c as unknown as Record<string, unknown>; return ids.length ? edit([{ type: "updateMany", ids, patch: structuredClone(Object.fromEntries(GRADE.map((k) => [k, from[k]]))) as Partial<Clip> }], label) : notify("There are no other clips like that"); };
export async function newSheet(name: string, size?: [number, number], empty = false) { const id = uid("t"); if (await edit([{ type: "sheet", do: "add", id, name, ...(size ? { width: size[0], height: size[1] } : {}), empty }], `New timeline: ${name}`)) set({ selection: [] }); }
function lottie() {
  const i = Object.assign(document.createElement("input"), { type: "file", accept: ".json,.lottie.json" });
  i.onchange = async () => { const f = i.files?.[0]; if (!f) return; const r = await working("Adding the animation…", fetch(`/api${base()}/lottie?at=${getFrame()}&name=${encodeURIComponent(f.name)}`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: await f.text() }).then(async (x) => { const j = await x.json(); if (!x.ok) throw new Error(j.error); return j as { id: string }; })); if (r) set({ selection: [r.id] }); };
  i.click();
}
function openTimeline() {
  const i = Object.assign(document.createElement("input"), { type: "file", accept: ".xml,.fcpxml,.edl" });
  i.onchange = async () => { const f = i.files?.[0]; if (!f) return; const r = await working("Opening the timeline…", fetch(`/api${base()}/open-timeline`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: await f.text() }).then(async (x) => { const j = await x.json(); if (!x.ok) throw new Error(j.error); return j as { clips: number; missing: string[]; lost: string[] }; })); if (r) notify([`${r.clips} clips`, r.missing.length ? `Import these files, then open it again: ${r.missing.slice(0, 5).join(", ")}` : "", r.lost.length ? `Not brought over: ${r.lost.slice(0, 5).join(", ")}` : ""].filter(Boolean).join(". "), r.missing.length > 0); };
  i.click();
}
async function songParts() {
  const p = P(), c = sel().find((x) => x.kind === "audio")!, l = await api<{ from: number; name: string }[]>(`${base()}/song/${c.assetId}`), at = (s: number) => Math.round(c.start + ((s - c.srcIn) / c.speed) * p.fps), m = l.filter((s) => at(s.from) >= c.start && at(s.from) < clipEnd(c));
  return m.length ? edit(m.map((s): Op => ({ type: "marker", frame: at(s.from), name: s.name, color: "#a6e86b" })), "Markers on the parts of the song") : notify("This has no clear parts");
}
async function pointRange() {
  const p = P(), from = p.inPoint ?? 0, to = p.outPoint ?? projectDuration(p), t = await ask("What should change in this stretch?");
  if (t?.trim()) await edit([{ type: "mark", mark: { id: uid("k"), kind: "change", text: t.trim(), at: Date.now(), from, to } }], "Point at a change");
}
const byId = new Map(COMMANDS.map((c) => [c.id, c]));
export function run(id: string) {
  const c = byId.get(id);
  if (!c || !get().project) return;
  if (c.when && !c.when()) return id.startsWith("cam") ? undefined : notify("Select a clip that this applies to first");
  void Promise.resolve(c.run()).catch((e: Error) => notify(e.message, true));
}
/* The person's own keys lie over the normal ones, on this computer. An empty one means none. */
const own = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem("keys") ?? "{}"); } catch { return {}; } };
export const keyNow = (c: Command): string | undefined => { const k = own()[c.id]; return k === undefined ? c.key : k || undefined; };
export const setKey = (id: string, k: string) => { const o = own(), c = byId.get(id); if (k === (c?.key ?? "")) delete o[id]; else o[id] = k; localStorage.setItem("keys", JSON.stringify(o)); };
const names: Record<string, string> = { " ": "Space", delete: "Del", backspace: "Del", escape: "Esc", enter: "Enter", arrowdown: "↓", arrowup: "↑", "=": "+" };
let made = "", keys = new Map<string, string>();
const byKey = () => { const now = localStorage.getItem("keys") ?? "{}"; if (now !== made || !keys.size) { made = now; keys = new Map(COMMANDS.flatMap((c) => { const k = keyNow(c); return k ? [[k.toLowerCase(), c.id] as const] : []; })); } return keys; };
/** A pressed key as it is written in menus, in small letters. */
export function comboOf(e: KeyboardEvent): string {
  const k = e.key.toLowerCase(), name = names[k] ?? (e.shiftKey && /^Digit\d$/.test(e.code) ? e.code.slice(5) : k);
  return [(e.ctrlKey || e.metaKey) && "ctrl", e.altKey && "alt", e.shiftKey && name !== "+" && name !== "?" && "shift", name.toLowerCase()].filter(Boolean).join("+");
}
export function onKey(e: KeyboardEvent) {
  if (!get().project || get().ask) return;
  if (get().dialog || get().menu) { if (e.key === "Escape") set({ dialog: null, menu: null }); return; }
  const typing = (e.target as HTMLElement).closest("input:not([type=range]):not([type=checkbox]), textarea, select, [contenteditable]");
  const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
  if (typing && !(mod && k === "k")) return;
  if (mod && k === "c" && getSelection()?.toString()) return;
  const combo = comboOf(e), id = byKey().get(combo) ?? (combo === "ctrl+shift+z" ? "redo" : undefined);
  if (e.key === "Escape" && get().pointer !== "select") return set({ pointer: "select" });
  if (id) { e.preventDefault(); if (id === "play") (document.activeElement as HTMLElement)?.blur(); if (id !== "copy" || some()) run(id); return; }
  act.onKey(e);
}
