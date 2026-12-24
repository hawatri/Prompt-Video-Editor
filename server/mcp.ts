// The tools an editing agent gets. Times are in seconds here (what transcripts and
// people use); they are rounded to exact frames on the way in.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { timelineWords } from "../shared/captions.ts";
import {
  type Asset, type Clip, type Project, ANIMATABLE, BLENDS, CAPTION_STYLES, FONTS, NEUTRAL, TEXT_ANIMATIONS, TEXT_STYLES, TRANSITIONS,
  clipEnd, isMedia, projectDuration, sourceTime, uid,
} from "../shared/model.ts";
import { EFFECTS, LOOK_NAMES } from "../shared/looks.ts";
import { type Op, EditError, applyOps } from "../shared/ops.ts";
import { CREW } from "../shared/crew.ts";
import { studyStyle } from "./reference.ts";
import { type Run, cutIsFinal, cutReady, helperModel, startRun, waitForChildren, waitForCut } from "./agents.ts";
import { ANIMATIONS, LAYOUTS, animation, beatFrames, duck } from "../shared/auto.ts";
import { ELEMENTS } from "../shared/elements.ts";
import { PROCESSES, freeze, process as processMedia, splitScenes } from "./jobs.ts";
import { insertSaved, listSaved } from "./library.ts";
import { addSound, searchSounds } from "./sfx.ts";
import { snapCut } from "./analysis.ts";
import { hurry, levels, sourceFrame, transcribe } from "./media.ts";
import { compileMotion } from "./motion.ts";
import { renderFrame } from "./render.ts";
import type { Step } from "../shared/cursor.ts";
import { commit, emit, getProject } from "./store.ts";

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
const text = (t: string): { content: Content[] } => ({ content: [{ type: "text", text: t }] });
const n = (x: number, d = 3) => +x.toFixed(d);

const asset = (p: Project, id: string): Asset => {
  const a = p.assets.find((x) => x.id === id || x.name === id);
  if (!a) throw new EditError(`No media "${id}". Available: ${p.assets.map((x) => `${x.id} (${x.name})`).join(", ") || "none"}`);
  return a;
};

export function describe(p: Project): string {
  const s = (f: number) => n(f / p.fps).toFixed(3);
  const out = [`"${p.name}" ${p.width}x${p.height} @ ${p.fps}fps (1 frame = ${n(1 / p.fps, 4)}s), length ${p.clips.length ? s(projectDuration(p)) : 0}s`, "", "MEDIA"];
  for (const a of [...p.assets].sort((x, y) => +!!x.role - +!!y.role))
    out.push((a.role ? "REFERENCE, style guide only: " : "") + (`${a.id} ${a.kind} "${a.name}" ${a.kind === "image" ? "" : n(a.duration, 2) + "s "}${a.width ? `${a.width}x${a.height} ` : ""}${a.bpm ? a.bpm + "bpm " : ""}` +
      `[${a.status}${a.kind === "video" && !a.hasAudio ? ", no sound" : ""}${a.transcriptStatus ? ", transcript " + a.transcriptStatus : ""}]`));
  if (!p.assets.length) out.push("(none imported)");
  out.push("", "TRACKS, top layer first");
  for (const t of [...p.tracks].reverse()) {
    out.push(`${t.id} "${t.name}" ${t.kind}${t.sync ? "" : ", not in ripple sync"}${t.locked ? ", LOCKED" : ""}${t.muted ? ", muted" : ""}${t.hidden ? ", hidden" : ""}`);
    for (const c of p.clips.filter((c) => c.trackId === t.id)) {
      const bits = [`${s(c.start)}-${s(clipEnd(c))}`, c.kind, JSON.stringify(c.text ?? c.name)];
      if (c.assetId) bits.push(c.assetId);
      if (isMedia(c)) bits.push(`source ${n(c.srcIn)}-${n(sourceTime(c, clipEnd(c), p.fps))}`);
      if (c.speed !== 1) bits.push(`speed ${c.speed}`);
      if (isMedia(c) && c.volume !== 1) bits.push(`volume ${c.volume}`);
      for (const k of ["x", "y", "rotation"] as const) if (c[k]) bits.push(`${k} ${c[k]}`);
      if (c.scale !== 1) bits.push(`scale ${c.scale}`);
      if (c.opacity !== 1) bits.push(`opacity ${c.opacity}`);
      if (c.look && c.look !== "none") bits.push(`look ${c.look} ${c.lookStrength ?? 1}`);
      if (c.groupId) bits.push(`group ${c.groupId}`);
      if (c.disabled) bits.push("DISABLED");
      for (const k of ["crop", "mask", "chroma", "lift", "gamma", "gain"] as const) if (c[k]) bits.push(`${k} ${JSON.stringify(c[k])}`);
      if (c.blend && c.blend !== "normal") bits.push(`blend ${c.blend}`);
      for (const k of EFFECTS) if (c[k] !== undefined && c[k] !== NEUTRAL[k]) bits.push(`${k} ${c[k]}`);
      if (c.fadeIn) bits.push(`fade_in ${s(c.fadeIn)}`);
      if (c.fadeOut) bits.push(`fade_out ${s(c.fadeOut)}`);
      if (c.transition && c.transition !== "none") bits.push(`${c.transition} in over ${s(c.transitionFrames ?? 0)}`);
      if (c.keyframes) bits.push("keyframes " + Object.entries(c.keyframes).map(([k, v]) => `${k}[${v!.map((x) => `${s(x.f)}:${n(x.v)}`).join(" ")}]`).join(" "));
      if (c.kind === "text" || c.kind === "captions") bits.push([c.textStyle, c.animation, c.font, c.fontSize].filter(Boolean).join("/"));
      out.push(`  ${c.id} ${bits.join(" · ")}`);
    }
  }
  if (p.markers?.length) out.push("", "MARKERS " + p.markers.map((m) => `${s(m.frame)} ${m.name}`).join(", "));
  return out.join("\n");
}

const sec = z.number().describe("seconds");
const grade = {
  look: z.enum(LOOK_NAMES).optional().describe("ready-made colour look"), look_strength: z.number().min(0).max(1).optional(),
  brightness: z.number().min(0).max(3).optional().describe("1 = unchanged; usual range 0.8-1.25"), contrast: z.number().min(0).max(3).optional().describe("1 = unchanged"),
  saturation: z.number().min(0).max(3).optional().describe("1 = unchanged, 0 = grey"), blur: z.number().min(0).max(200).optional().describe("px at project resolution; 0 = sharp"),
  temperature: z.number().min(-1).max(1).optional().describe("-1 cool, 1 warm"), tint: z.number().min(-1).max(1).optional(), hue: z.number().optional().describe("degrees"),
  vignette: z.number().min(0).max(1).optional(), grain: z.number().min(0).max(1).optional(), sharpen: z.number().min(0).max(1).optional(),
  lift: z.array(z.number()).length(3).optional().describe("shadows wheel, RGB -1..1, 0 neutral"), gamma: z.array(z.number()).length(3).optional().describe("midtones wheel"), gain: z.array(z.number()).length(3).optional().describe("highlights wheel"),
};
const look = {
  ...grade,
  blend: z.enum(BLENDS).optional(), flip_x: z.boolean().optional(), flip_y: z.boolean().optional(), disabled: z.boolean().optional(),
  crop: z.object({ l: z.number(), t: z.number(), r: z.number(), b: z.number() }).optional().describe("fractions of the frame cut from each side"),
  mask: z.object({ shape: z.enum(["ellipse", "rectangle"]), x: z.number(), y: z.number(), w: z.number(), h: z.number(), feather: z.number(), round: z.number(), invert: z.boolean() }).nullable().optional().describe("fractions of the frame; x,y from centre; feather and round 0..1; null removes it"),
  chroma: z.object({ key: z.enum(["green", "blue"]), strength: z.number().min(0).max(1), soft: z.number().min(0).max(1) }).nullable().optional().describe("green/blue screen removal; start at strength 0.6, soft 0.3"),
  name: z.string().optional(),
  x: z.number().optional().describe("px right of centre"), y: z.number().optional().describe("px below centre"),
  scale: z.number().optional(), rotation: z.number().optional().describe("degrees"), opacity: z.number().min(0).max(1).optional(),
  volume: z.number().min(0).max(2).optional().describe("1 = original, 0.1 = quiet music bed"),
  fade_in: sec.optional(), fade_out: sec.optional(), fit: z.enum(["cover", "contain"]).optional(),
  transition: z.enum(TRANSITIONS).optional().describe("how this clip arrives over the clip touching its left edge"), transition_duration: sec.optional(),
  text: z.string().optional(), color: z.string().optional(), accent: z.string().optional().describe("highlight or box colour"),
  font: z.enum(FONTS).optional().describe("Poppins also covers Hindi/Devanagari"), font_size: z.number().optional().describe("px at project resolution"),
  text_style: z.enum([...new Set([...TEXT_STYLES, ...CAPTION_STYLES])] as [string, ...string[]]).optional().describe(`text: ${TEXT_STYLES.join(", ")}. captions: ${CAPTION_STYLES.join(", ")}`),
  animation: z.enum(TEXT_ANIMATIONS).optional(), words_per_line: z.number().int().min(1).max(12).optional(), uppercase: z.boolean().optional(),
};
type Look = { [K in keyof typeof look]?: z.infer<(typeof look)[K]> };
const toPatch = (l: Look, fps: number): Partial<Clip> => {
  const f = (x?: number) => (x === undefined ? undefined : Math.round(x * fps));
  const patch: Partial<Clip> = {
    name: l.name, x: l.x, y: l.y, scale: l.scale, rotation: l.rotation, opacity: l.opacity, volume: l.volume, fadeIn: f(l.fade_in), fadeOut: f(l.fade_out),
    fit: l.fit, transition: l.transition, transitionFrames: f(l.transition_duration) ?? (l.transition && l.transition !== "none" ? Math.round(fps * 0.4) : undefined),
    text: l.text, color: l.color, accent: l.accent, font: l.font, fontSize: l.font_size, textStyle: l.text_style, animation: l.animation,
    blend: l.blend, flipX: l.flip_x, flipY: l.flip_y, disabled: l.disabled, crop: l.crop, mask: (l.mask === null ? undefined : l.mask) as Clip["mask"], chroma: (l.chroma === null ? undefined : l.chroma) as Clip["chroma"],
    temperature: l.temperature, tint: l.tint, hue: l.hue, vignette: l.vignette, grain: l.grain, sharpen: l.sharpen, lift: l.lift as Clip["lift"], gamma: l.gamma as Clip["gamma"], gain: l.gain as Clip["gain"],
    look: l.look, lookStrength: l.look_strength, brightness: l.brightness, contrast: l.contrast, saturation: l.saturation, blur: l.blur,
    wordsPerLine: l.words_per_line, uppercase: l.uppercase,
  };
  const clean: Partial<Clip> = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  if (l.mask === null) clean.mask = undefined;
  if (l.chroma === null) clean.chroma = undefined;
  return clean;
};

const EditOp = z.discriminatedUnion("op", [
  z.object({ op: z.literal("add"), id: z.string().regex(/^[a-z0-9_]{1,24}$/i).optional().describe("your own id, to refer to it later in this batch"),
    kind: z.enum(["video", "audio", "image", "text", "captions", "adjust"]).describe("adjust = an adjustment layer whose colour and blur apply to every layer below it"), media: z.string().optional(), track: z.string().optional(), at: sec,
    duration: sec.optional(), source_in: sec.optional(), source_out: sec.optional(), speed: z.number().optional(),
    insert: z.boolean().optional().describe("push later clips right instead of overwriting"), ...look }),
  z.object({ op: z.literal("set"), id: z.string(), ...look }).describe("change properties"),
  z.object({ op: z.literal("grade"), ids: z.array(z.string()).optional(), track: z.string().optional().describe("every video, image and graphic clip on this track"), ...grade }).describe("colour and blur for several clips at once"),
  z.object({ op: z.literal("trim"), id: z.string(), edge: z.enum(["start", "end"]), to: sec.describe("new timeline time of that edge"), ripple: z.boolean().describe("true closes/opens the gap") }),
  z.object({ op: z.literal("slip"), id: z.string(), by: sec.describe("shift the content under fixed edges; positive = later part of the source") }),
  z.object({ op: z.literal("move"), id: z.string(), to: sec.describe("new start"), track: z.string().optional() }),
  z.object({ op: z.literal("split"), id: z.string(), at: sec }),
  z.object({ op: z.literal("roll"), left: z.string(), right: z.string(), to: sec }).describe("move the cut between two touching clips"),
  z.object({ op: z.literal("delete"), ids: z.array(z.string()), ripple: z.boolean() }),
  z.object({ op: z.literal("cut_range"), from: sec, to: sec }).describe("remove a stretch of the whole timeline and close it"),
  z.object({ op: z.literal("speed"), id: z.string(), speed: z.number().min(0.1).max(8), ripple: z.boolean() }),
  z.object({ op: z.literal("keyframes"), id: z.string(), property: z.enum(ANIMATABLE),
    keys: z.array(z.object({ t: sec.describe("seconds from the clip start"), v: z.number(), ease: z.enum(["linear", "in", "out", "inOut", "hold"]).optional().describe("easing on the way into this key") })).describe("empty removes the animation") }),
  z.object({ op: z.literal("group"), ids: z.array(z.string()) }).describe("keep clips together"), z.object({ op: z.literal("ungroup"), ids: z.array(z.string()) }),
  z.object({ op: z.literal("marker"), at: sec, name: z.string().optional() }),
  z.object({ op: z.literal("animate"), id: z.string(), name: z.enum(ANIMATIONS) }).describe("ready-made movement"),
  z.object({ op: z.literal("layout"), id: z.string(), name: z.enum(Object.keys(LAYOUTS) as [string, ...string[]]) }).describe("split screen or picture-in-picture position"),
  z.object({ op: z.literal("close_gaps"), track: z.string() }),
  z.object({ op: z.literal("detach_audio"), id: z.string() }).describe("for J/L cuts"),
  z.object({ op: z.literal("track"), id: z.string(), name: z.string().optional(), muted: z.boolean().optional(), hidden: z.boolean().optional(), sync: z.boolean().optional(), solo: z.boolean().optional(), volume: z.number().min(0).max(2).optional() }),
  z.object({ op: z.literal("add_track"), kind: z.enum(["visual", "audio"]), name: z.string().optional() }),
  z.object({ op: z.literal("project"), width: z.number().optional(), height: z.number().optional(), fps: z.number().optional() }),
  z.object({ op: z.literal("fix_word"), media: z.string(), index: z.number().int(), text: z.string() }).describe("correct a transcript word (shown in captions)"),
]);

function toOp(p: Project, e: z.infer<typeof EditOp>): Op {
  const f = (s: number) => Math.round(s * p.fps);
  const clip = (id: string) => p.clips.find((c) => c.id === id) ?? (() => { throw new EditError(`No clip "${id}"`); })();
  switch (e.op) {
    case "add": {
      const a = e.media ? asset(p, e.media) : undefined;
      if (e.kind !== "audio") notReference(a); // its sound may be used, but only when the person asks (see prompt.ts)
      const speed = e.speed ?? 1, src = e.source_in ?? 0;
      const dur = e.duration ?? (e.source_out !== undefined ? (e.source_out - src) / speed : a && a.kind !== "image" ? (a.duration - src) / speed : e.kind === "captions" ? projectDuration(p) / p.fps - e.at : 3);
      return { type: "add", insert: e.insert, clip: { kind: e.kind, assetId: a?.id, trackId: e.track, start: f(e.at), duration: f(dur), srcIn: src, speed, id: e.id ?? uid("c"), ...toPatch(e, p.fps) } };
    }
    case "set": return { type: "update", id: e.id, patch: toPatch(e, p.fps) };
    case "grade": {
      const ids = e.ids ?? p.clips.filter((c) => c.trackId === e.track && c.kind !== "audio").map((c) => c.id);
      if (!ids.length) throw new EditError("grade needs ids, or a track that has picture clips");
      const { op: _o, ids: _i, track: _t, ...rest } = e;
      return { type: "updateMany", ids, patch: toPatch(rest, p.fps) };
    }
    case "trim": return { type: "trim", id: e.id, edge: e.edge, frame: f(e.to), ripple: e.ripple };
    case "slip": return { type: "update", id: e.id, patch: { srcIn: clip(e.id).srcIn + e.by } };
    case "move": return { type: "move", ids: [e.id], delta: f(e.to) - clip(e.id).start, trackId: e.track };
    case "split": return { type: "split", ids: [e.id], frame: f(e.at) };
    case "roll": return { type: "roll", leftId: e.left, rightId: e.right, frame: f(e.to) };
    case "delete": return { type: "delete", ids: e.ids, ripple: e.ripple };
    case "cut_range": return { type: "cutRange", from: f(e.from), to: f(e.to) };
    case "speed": return { type: "speed", id: e.id, speed: e.speed, ripple: e.ripple };
    case "keyframes": return { type: "update", id: e.id, patch: { keyframes: { ...clip(e.id).keyframes, [e.property]: e.keys.map((k) => ({ f: f(k.t), v: k.v, ease: k.ease })) } } };
    case "group": return { type: "group", ids: e.ids };
    case "ungroup": return { type: "ungroup", ids: e.ids };
    case "marker": return { type: "marker", frame: f(e.at), name: e.name };
    case "animate": return animation(p, clip(e.id), e.name)[0];
    case "layout": return { type: "update", id: e.id, patch: LAYOUTS[e.name](p.width, p.height) };
    case "close_gaps": return { type: "closeGaps", trackId: e.track };
    case "detach_audio": return { type: "detachAudio", id: e.id };
    case "track": { const { op: _o, id, ...patch } = e; return { type: "track", id, patch }; }
    case "add_track": return { type: "addTrack", kind: e.kind, name: e.name };
    case "project": { const { op: _o, ...patch } = e; return { type: "project", patch }; }
    case "fix_word": return { type: "word", assetId: asset(p, e.media).id, index: e.index, text: e.text };
  }
}

const notReference = (a?: Asset) => { if (a?.role) throw new EditError(`"${a.name}" is a style reference. Study it, but do not put its footage or sound in the video.`); };

/** Convert a batch one step at a time, so later steps see the result of earlier ones. */
export function toOps(p: Project, edits: z.infer<typeof EditOp>[]): Op[] {
  const ops: Op[] = [];
  edits.forEach((e, i) => {
    try {
      const op = toOp(p, e);
      p = applyOps(p, [op]).project;
      ops.push(op);
    } catch (err) {
      throw new EditError(`Edit ${i + 1} (${e.op}) failed, nothing was changed: ${(err as Error).message}`);
    }
  });
  return ops;
}

/** Pauses inside the clips of a track, as timeline frame ranges. */
export function pauses(p: Project, trackId: string, min: number, keep: number): [number, number][] {
  const out: [number, number][] = [];
  for (const c of p.clips.filter((c) => c.trackId === trackId && isMedia(c))) {
    const a = p.assets.find((x) => x.id === c.assetId);
    const srcOut = sourceTime(c, clipEnd(c), p.fps);
    for (const [s, e] of a?.silences ?? []) {
      const from = Math.max(s, c.srcIn), to = Math.min(e, srcOut);
      if (to - from < min) continue;
      const a0 = from <= c.srcIn + 0.01 ? from : from + keep, b0 = to >= srcOut - 0.01 ? to : to - keep;
      const at = (t: number) => Math.round(c.start + ((t - c.srcIn) / c.speed) * p.fps);
      if (at(b0) > at(a0)) out.push([at(a0), at(b0)]);
    }
  }
  return out.sort((x, y) => x[0] - y[0]);
}

/** Add a library sound so that it is heard exactly at `at` seconds. */
export async function placeSound(pid: string, sound: string, at: number, o: { volume?: number; duration?: number; track?: string }, save: (ops: Op[], label: string) => Promise<unknown>) {
  const a = await addSound(pid, sound);
  for (let i = 0; i < 60 && (await getProject(pid)).assets.find((x) => x.id === a.id)?.status === "processing"; i++) await new Promise((r) => setTimeout(r, 150));
  const p = await getProject(pid), l = await levels(pid, a.id), max = l ? l.peak.reduce((m, x) => Math.max(m, x), 0) : 0;
  const onset = l ? Math.max(0, l.peak.findIndex((x) => x > max * 0.12)) * 0.01 : 0;
  const start = Math.round(at * p.fps), duration = Math.max(1, Math.round(Math.min(o.duration ?? 99, a.duration - onset) * p.fps)), id = uid("c");
  const free = o.track ?? p.tracks.find((t) => t.kind === "audio" && t.sync && !t.locked && !p.clips.some((c) => c.trackId === t.id && c.start < start + duration && clipEnd(c) > start))?.id;
  const ops: Op[] = free ? [] : [{ type: "addTrack", kind: "audio", name: "Effects", id: "A" + (Math.max(0, ...p.tracks.filter((t) => t.kind === "audio").map((t) => +t.id.slice(1))) + 1) }];
  ops.push({ type: "add", clip: { id, kind: "audio", assetId: a.id, start, duration, srcIn: onset, volume: o.volume ?? 0.6, trackId: free ?? (ops[0] as { id: string }).id, fadeOut: Math.min(3, duration - 1) } });
  await save(ops, `Add sound “${a.name.replace(/\.mp3$/, "").slice(0, 40)}”`);
  return id;
}

export function createTools(run: Run) {
  const pid = run.projectId;
  const server = new McpServer({ name: "editor", version: "1.0.0" });
  const guard = <A>(fn: (a: A) => Promise<{ content: Content[] }>) => async (a: A) => {
    if (run.status !== "running") return { isError: true, ...text("This run was stopped.") };
    try { return await fn(a); } catch (e) {
      return { isError: true, ...text(String((e as Error).message ?? e).slice(0, 1500)) };
    }
  };
  // Before the cut is final a specialist may only do work that no re-timing can spoil.
  const mayEdit = (safe = false) => { if (!safe && !cutIsFinal(run)) throw new EditError("The lead is still cutting, so times will change. Finish preparing, then call wait_for_cut."); };
  const did = async (ops: Op[], label: string, safe = ops.every((o) => o.type === "word")) => {
    mayEdit(safe);
    const r = await commit(pid, ops, label, "agent", run.id);
    run.edits++;
    return r;
  };
  // Tell open editors where this agent is looking, so its cursor can go there.
  const point = (steps: Step[]) => emit(pid, { type: "cursor", runId: run.id, steps: steps.slice(0, 12) });
  const ro = { annotations: { readOnlyHint: true } };

  server.registerTool("get_timeline", { description: "Media, tracks and every clip, with exact times. The person may be editing at the same time, so re-read before a second round of changes.", ...ro },
    guard(async () => {
      // Prompts can be sent straight after importing: give files a moment to become usable.
      const pending = (p: Project) => p.assets.some((a) => a.status === "processing"); // speech is waited for only by those who ask for it
      for (let i = 0; i < 180 && pending(await getProject(pid)); i++) {
        if (i % 12 === 0) { const a = (await getProject(pid)).assets.find((x) => x.status === "processing"); if (a) point([{ target: { kind: "source", media: a.id, t: 0 }, label: "Waiting for the preview" }]); }
        if (run.status !== "running") break;
        await new Promise((r) => setTimeout(r, 500));
      }
      const p = await getProject(pid);
      point([{ target: { kind: "frame", frame: 0, track: "V1" }, label: "Reading" }, { target: { kind: "frame", frame: p.clips.length ? projectDuration(p) : 0, track: "V1" }, label: "Reading" }]);
      return text(describe(p));
    }));

  server.registerTool("get_transcript", { description: "Spoken words of one media file with source times, or, without `media`, what is said on the current timeline with timeline times. Pauses over 0.3s are marked.",
    inputSchema: { media: z.string().optional(), from: sec.optional(), to: sec.optional() }, ...ro },
    guard(async ({ media, from = 0, to = Infinity }) => {
      const p = await getProject(pid);
      let words: { t: string; s: number; e: number; i?: number }[];
      if (media) {
        let a = asset(p, media);
        for (let i = 0; i < 160 && run.status === "running" && (a.transcriptStatus === "queued" || a.transcriptStatus === "running"); i++) {
          if (i === 0) { hurry(a.id); point([{ target: { kind: "source", media: a.id, t: 0 }, label: "Listening for speech" }]); }
          await new Promise((ok) => setTimeout(ok, 500));
          a = asset(await getProject(pid), media);
        }
        point([from, Math.min(to, a.duration - 0.1)].map((t) => ({ target: { kind: "source", media: a.id, t }, label: "Reading the transcript" })));
        if (!a.transcript) return text(`No transcript yet (status: ${a.transcriptStatus ?? "never started"}). Call transcribe to make one or wait for it.`);
        words = a.transcript.words.map((w, i) => ({ ...w, i }));
      } else words = timelineWords(p).map((w) => ({ t: w.t, s: w.from / p.fps, e: w.to / p.fps }));
      const lines: string[] = [];
      let line = "", prev = -1, count = 0;
      for (const w of words.filter((w) => w.e >= from && w.s <= to)) {
        const gap = prev >= 0 ? w.s - prev : 0;
        if (gap > 0.3 || count >= 8) {
          lines.push(line + (gap > 0.3 ? `  (pause ${n(gap, 2)}s)` : ""));
          line = ""; count = 0;
        }
        line += `${line ? " " : ""}${w.i !== undefined ? "#" + w.i + " " : ""}${w.t}[${w.s.toFixed(2)}-${w.e.toFixed(2)}]`;
        prev = w.e; count++;
      }
      if (line) lines.push(line);
      return text(lines.join("\n") || "No speech in that range.");
    }));

  server.registerTool("transcribe", { description: "Make (or redo, in a given language) the word-level transcript of a media file and wait for it. Slow for long files.",
    inputSchema: { media: z.string(), language: z.string().optional().describe("e.g. en, hi") } },
    guard(async ({ media, language }) => {
      const a = asset(await getProject(pid), media);
      if (!a.hasAudio) throw new EditError("That file has no sound");
      point([{ target: { kind: "source", media: a.id, t: 0 }, label: "Transcribing" }]);
      await transcribe(pid, a.id, language);
      const t = asset(await getProject(pid), media).transcript;
      return text(`Done: ${t?.words.length ?? 0} words, language ${t?.language}. Use get_transcript to read it.`);
    }));

  server.registerTool("study_reference", { description: "Measure a style reference and see frames from it: shot lengths, cuts on the beat, speech pace, colour. Imitate its rhythm, energy, look, framing, caption and graphic style. Do not place this file itself; other media the person imported, songs included, is theirs to use.",
    inputSchema: { media: z.string().optional().describe("needed only when there are several references") }, ...ro },
    guard(async ({ media }) => {
      const p = await getProject(pid), refs = media ? [asset(p, media)] : p.assets.filter((a) => a.role);
      if (!refs.length) return text("There is no reference in this project.");
      const content: Content[] = [];
      for (const a of refs.slice(0, 3)) {
        point([0.1, 0.35, 0.6, 0.85].map((k) => ({ target: { kind: "source", media: a.id, t: a.duration * k }, label: "Studying the reference" })));
        const s = await studyStyle(pid, a), imgs = await Promise.all(s.frames.map((t) => sourceFrame(pid, a, t)));
        content.push({ type: "text", text: s.text }, ...imgs.flatMap((b, i): Content[] => [{ type: "text", text: `${s.frames[i]}s` }, { type: "image", data: b.toString("base64"), mimeType: "image/jpeg" }]));
      }
      return { content };
    }));

  server.registerTool("get_audio", { description: "Measured pauses and musical beats of a media file (source seconds), or of a clip (timeline seconds, ready to cut on).",
    inputSchema: { media: z.string().optional(), clip: z.string().optional() }, ...ro },
    guard(async ({ media, clip }) => {
      const p = await getProject(pid);
      const c = clip ? p.clips.find((x) => x.id === clip) : undefined;
      if (clip && !c) throw new EditError(`No clip "${clip}"`);
      if (!c && !media) throw new EditError("Pass media or clip");
      const a = asset(p, c?.assetId ?? media!);
      point(c ? [{ target: { kind: "clip", id: c.id, edge: "start" }, label: "Listening for beats" }, { target: { kind: "clip", id: c.id, edge: "end" }, label: "Listening for beats" }] : [0, a.duration - 0.1].map((t) => ({ target: { kind: "source", media: a.id, t }, label: "Measuring pauses" })));
      const end = c ? sourceTime(c, clipEnd(c), p.fps) : a.duration;
      const at = (t: number) => n(c ? c.start / p.fps + (t - c.srcIn) / c.speed : t);
      const inside = (t: number) => t >= (c?.srcIn ?? 0) && t <= end;
      return text(`${c ? "Timeline" : "Source"} seconds.\nPauses: ${(a.silences ?? []).filter(([s, e]) => inside(s) || inside(e)).map(([s, e]) => `${at(s)}-${at(e)}`).join(", ") || "none found"}\n` +
        `Beats${a.bpm ? ` (${a.bpm} bpm)` : ""}: ${(a.beats ?? []).filter(inside).map(at).join(", ") || "no steady beat"}`);
    }));

  server.registerTool("view_source", { description: "Look at frames of an imported video or image. Do this before choosing shots or framing.",
    inputSchema: { media: z.string(), times: z.array(z.number()).min(1).max(12).describe("source seconds") }, ...ro },
    guard(async ({ media, times }) => {
      const a = asset(await getProject(pid), media);
      if (a.kind === "audio") throw new EditError("That is an audio file");
      point(times.map((t) => ({ target: { kind: "source", media: a.id, t }, label: "Watching" })));
      const imgs = await Promise.all(times.map((t) => sourceFrame(pid, a, t)));
      return { content: imgs.flatMap((b, i): Content[] => [{ type: "text", text: `${times[i]}s` }, { type: "image", data: b.toString("base64"), mimeType: "image/jpeg" }]) };
    }));

  server.registerTool("view_timeline", { description: "Look at finished frames of the current edit, exactly as they will export. Use it to check framing, text and graphics.",
    inputSchema: { times: z.array(z.number()).min(1).max(8).describe("timeline seconds") }, ...ro },
    guard(async ({ times }) => {
      const p = await getProject(pid);
      const content: Content[] = [];
      for (const t of times) {
        point([{ target: { kind: "frame", frame: Math.round(t * p.fps) }, label: `Checking ${t}s` }]);
        const b = await renderFrame(p, t * p.fps);
        content.push({ type: "text", text: `${t}s` }, { type: "image", data: b.toString("base64"), mimeType: "image/jpeg" });
      }
      return { content };
    }));

  server.registerTool("build_cut", { description: "Lay a sequence of source segments back to back: the fastest way to make a rough cut. Each in/out is moved up to 0.2s to the real edge of the sound, so words are not clipped, unless snap is false (use false for beat-timed or silent footage).",
    inputSchema: {
      segments: z.array(z.object({ media: z.string(), in: sec, out: sec, speed: z.number().optional(), scale: z.number().optional().describe("e.g. 1.12 for a punch-in"), volume: z.number().optional(), name: z.string().optional() })).min(1),
      track: z.string().default("V1"), mode: z.enum(["replace", "append", "insert"]).describe("replace clears the track first"), at: sec.optional().describe("for insert"), snap: z.boolean().default(true),
    } },
    guard(async ({ segments, track, mode, at, snap }) => {
      const p = await getProject(pid);
      const ops: Op[] = [];
      const mine = p.clips.filter((c) => c.trackId === track);
      if (mode === "replace" && mine.length) ops.push({ type: "delete", ids: mine.map((c) => c.id) });
      let frame = mode === "insert" ? Math.round((at ?? 0) * p.fps) : mode === "append" ? Math.max(0, ...mine.map(clipEnd)) : 0;
      const report: string[] = [];
      for (const s of segments) {
        const a = asset(p, s.media);
        notReference(a);
        if (a.kind === "image") throw new EditError("build_cut takes video or audio; add images with edit_timeline");
        let i = Math.max(0, s.in), o = Math.min(a.duration, s.out);
        const l = snap && a.hasAudio && a.silences?.length ? await levels(pid, a.id) : null;
        if (l) {
          const si = snapCut(l, i, "in"), so = snapCut(l, o, "out");
          if (so - si > 0.15) [i, o] = [si, Math.min(a.duration, so)];
        }
        if (o <= i) throw new EditError(`Segment ${s.in}-${s.out} is empty`);
        const speed = s.speed ?? 1, dur = Math.max(1, Math.round(((o - i) / speed) * p.fps)), id = uid("c");
        ops.push({ type: "add", insert: mode === "insert", clip: { id, kind: a.kind === "audio" ? "audio" : "video", assetId: a.id, trackId: track, start: frame, duration: dur, srcIn: i, speed, scale: s.scale ?? 1, volume: s.volume ?? 1, name: s.name ?? a.name } });
        report.push(`${id} ${n(frame / p.fps)}-${n((frame + dur) / p.fps)} source ${n(i)}-${n(o)}`);
        frame += dur;
      }
      await did(ops, `Cut ${segments.length} segments`);
      return text("Placed:\n" + report.join("\n"));
    }));

  server.registerTool("remove_pauses", { description: "Cut dead air out of a track and close the gaps, keeping overlays in sync. Uses measured audio, not transcript guesses.",
    inputSchema: { track: z.string().default("V1"), longer_than: sec.default(0.45), keep: sec.default(0.08).describe("breath left on each side; lower is punchier") } },
    guard(async ({ track, longer_than, keep }) => {
      const p = await getProject(pid);
      const r = pauses(p, track, longer_than, keep);
      if (!r.length) return text("No pauses that long.");
      await did(r.reverse().map(([from, to]) => ({ type: "cutRange", from, to })), `Removed ${r.length} pauses`);
      return text(`Removed ${r.length} pauses, ${n(r.reduce((s, [a, b]) => s + b - a, 0) / p.fps, 2)}s in total.\n\n` + describe(await getProject(pid)));
    }));

  server.registerTool("edit_timeline", { description: "Apply a batch of edits as one step (all succeed or none do). They run in order; each sees the result of the ones before, so after a ripple edit later times have already shifted. Work back to front when making several ripple edits.",
    inputSchema: { summary: z.string().max(80).describe("what this does, shown to the person, e.g. 'Punch in on the hook'"), edits: z.array(EditOp).min(1).max(200) } },
    guard(async ({ summary, edits }) => {
      const { ids } = await did(toOps(await getProject(pid), edits), summary);
      return text(`Done. Clips touched: ${[...new Set(ids)].join(", ") || "-"}\n\n` + describe(await getProject(pid)));
    }));

  server.registerTool("add_motion_graphic", { description: `Write a custom animated overlay in Remotion (React) and place it. Returns a rendered frame to check; broken code is refused with the error.
The code must define \`Graphic\`, a function component. No imports. In scope: React, AbsoluteFill, Sequence, useCurrentFrame, useVideoConfig, interpolate, spring, Easing, random. It receives props { duration (frames), fps, width, height, text, color, accent } (the last three come from the clip, so the person can change them). useCurrentFrame() starts at 0 when the clip starts. Transparent background; size everything for the project resolution; use inline styles or SVG; fonts: ${FONTS.join(", ")}. All motion must come from the frame number (no CSS animation, timers or Math.random). Clamp interpolate. Animate out in the last frames.`,
    inputSchema: { summary: z.string().max(80), name: z.string().max(40), at: sec, duration: sec, track: z.string().optional(), replace: z.string().optional().describe("id of an existing motion graphic to rewrite in place"), code: z.string().describe("write this last; it is drawn live as you write, so put the JSX structure in reading order") } },
    guard(async ({ summary, name, code, at, duration, track, replace }) => {
      const opening = at < 0.5; // the opening title sits at the start whatever the cut turns out to be
      mayEdit(opening);
      const p = await getProject(pid);
      const compiled = compileMotion(code), start = Math.round(at * p.fps), dur = Math.max(1, Math.round(duration * p.fps));
      const id = replace ?? uid("c");
      const op: Op = replace
        ? { type: "update", id, patch: { name, code, compiled, start, duration: dur, ...(track ? { trackId: track } : {}) } }
        : { type: "add", clip: { id, kind: "motion", name, code, compiled, start, duration: dur, trackId: track } };
      if (replace && p.clips.find((c) => c.id === replace)?.kind !== "motion") throw new EditError(`${replace} is not a motion graphic`);
      point([{ target: { kind: "frame", frame: start, track: track ?? p.clips.find((c) => c.id === replace)?.trackId ?? "V3" }, label: "Building a graphic" }]);
      const jpg = await renderFrame(applyOps(p, [op]).project, start + dur * 0.5).catch((e) => { throw new EditError("It failed to render, so it was not added: " + String(e.message).slice(0, 800)); });
      await did([op], summary, opening);
      return { content: [{ type: "text", text: `Placed as ${id}. Middle frame:` }, { type: "image", data: jpg.toString("base64"), mimeType: "image/jpeg" }] };
    }));

  server.registerTool("search_sounds", { description: "Search sound effects cleared for commercial use: real recordings from free libraries, plus a few built-in basics (whoosh, pop, click, shutter, impact, riser, ding, glitch) that always work. The libraries allow few searches a day: search once per kind of sound, and if only basics come back, use those instead of searching again. Use short plain queries: 'whoosh', 'camera shutter', 'pop', 'riser'.",
    inputSchema: { query: z.string(), longest: sec.default(8) }, ...ro },
    guard(async ({ query, longest }) => {
      const r = await searchSounds(query, longest);
      return text(r.map((s) => `${s.id} "${s.title}" ${n(s.seconds, 1)}s from ${s.source}, by ${s.creator} (${s.license})`).join("\n") || "Nothing found. Do not repeat this search. Use a built-in basic (search one of: whoosh, pop, click, shutter, impact, riser, ding, glitch) or natural sound from the footage.");
    }));
  server.registerTool("collect_sound", { description: "Download a found sound into the project's media without placing it, so it is ready and can be measured with get_audio.",
    inputSchema: { sound: z.string() } },
    guard(async ({ sound }) => { const a = await addSound(pid, sound); point([{ target: { kind: "source", media: a.id, t: 0 }, label: `Collected ${a.name.replace(/\.mp3$/, "").slice(0, 24)}` }]); return text(`In media as ${a.id}, ${n(a.duration, 1)}s.`); }));
  server.registerTool("test_grade", { description: "Try a grade on a frame of source footage and see the result next to the original. Changes nothing in the project.",
    inputSchema: { media: z.string(), at: sec, ...grade }, ...ro },
    guard(async ({ media, at, ...g }) => {
      const p = await getProject(pid), a = asset(p, media);
      if (a.kind === "audio") throw new EditError("That is an audio file");
      point([{ target: { kind: "source", media: a.id, t: at }, label: `Testing ${g.look && g.look !== "none" ? g.look : "a grade"}` }]);
      const kind = a.kind as "video" | "image", bare = { ...p, clips: [], markers: [], inPoint: null, outPoint: null };
      const one = applyOps(bare, [{ type: "add", clip: { kind, assetId: a.id, start: 0, duration: 1, srcIn: a.kind === "image" ? 0 : at, trackId: "V1", ...toPatch(g, p.fps) } }]).project;
      const [before, after] = [await sourceFrame(pid, a, at), await renderFrame(one, 0, 480)];
      return { content: [{ type: "text", text: "Original" }, { type: "image", data: before.toString("base64"), mimeType: "image/jpeg" }, { type: "text", text: "Graded" }, { type: "image", data: after.toString("base64"), mimeType: "image/jpeg" }] };
    }));
  server.registerTool("add_sound", { description: "Put a found sound on the timeline. `at` is when it should be HEARD: silence at the start of the recording is skipped. Whooshes usually lead the cut by 0.1-0.2s.",
    inputSchema: { sound: z.string(), at: sec, volume: z.number().min(0).max(2).default(0.6), duration: sec.optional(), track: z.string().optional() } },
    guard(async ({ sound, at, volume, duration, track }) => {
      const id = await placeSound(pid, sound, at, { volume, duration, track }, (ops, label) => did(ops, label));
      return text(`Placed as ${id}.`);
    }));
  server.registerTool("process_media", { description: "Bake a process into clips' media: " + Object.entries(PROCESSES).map(([k, v]) => `${k} (${v.label})`).join(", ") + ". The original stays untouched.",
    inputSchema: { clips: z.array(z.string()).min(1), effect: z.enum(Object.keys(PROCESSES) as [string, ...string[]]) } },
    guard(async ({ clips, effect }) => {
      mayEdit();
      point([{ target: { kind: "clip", id: clips[0] }, label: PROCESSES[effect].label }]);
      await processMedia(pid, clips, effect, "agent", run.id);
      run.edits++;
      return text("Done.");
    }));
  server.registerTool("auto_edit", { description: "One-step edits: duck (lower music clips while someone speaks), beat_markers (markers on the beats of a music clip), split_scenes (cut a video clip wherever the shot changes), freeze (hold the frame at `at`).",
    inputSchema: { action: z.enum(["duck", "beat_markers", "split_scenes", "freeze"]), clips: z.array(z.string()).min(1), at: sec.optional(), seconds: sec.default(1.5) } },
    guard(async ({ action, clips, at, seconds }) => {
      mayEdit();
      const p = await getProject(pid);
      for (const id of clips) if (!p.clips.some((c) => c.id === id)) throw new EditError(`No clip "${id}"`);
      if (action === "duck") await did(duck(p, clips), "Duck music under speech");
      else if (action === "beat_markers") {
        const fs = clips.flatMap((id) => beatFrames(p, p.clips.find((c) => c.id === id)!));
        if (!fs.length) return text("No steady beat found.");
        await did(fs.map((frame) => ({ type: "marker", frame, name: "beat", color: "#ff9ccf" })), "Markers on beats");
      } else if (action === "split_scenes") { const k = await splitScenes(pid, clips[0], "agent", run.id); return text(`${k} shot changes found and cut.`); }
      else await freeze(pid, clips[0], Math.round((at ?? 0) * p.fps), seconds, "agent", run.id);
      return text("Done.\n\n" + describe(await getProject(pid)));
    }));
  server.registerTool("list_saved", { description: "Items the person saved for reuse, and the built-in elements you can place with add_element.", ...ro },
    guard(async () => text("SAVED\n" + ((await listSaved()).map((s) => `${s.id} ${s.kind} "${s.name}" ${n(s.seconds, 1)}s`).join("\n") || "(none)") + "\n\nBUILT-IN ELEMENTS\n" + ELEMENTS.map((e) => `${e.name} (${e.group}, ${e.seconds}s)`).join("\n"))));
  server.registerTool("add_saved", { description: "Place a saved item on the timeline.", inputSchema: { item: z.string(), at: sec } },
    guard(async ({ item, at }) => { mayEdit(); const p = await getProject(pid); const ids = await insertSaved(pid, item, Math.round(at * p.fps), "agent", run.id); run.edits++; return text("Placed: " + ids.join(", ")); }));
  server.registerTool("add_element", { description: "Place a built-in element (see list_saved). Quicker than writing a graphic; the person can restyle it.",
    inputSchema: { name: z.enum(ELEMENTS.map((e) => e.name) as [string, ...string[]]), at: sec, duration: sec.optional(), text: z.string().optional(), color: z.string().optional(), accent: z.string().optional(), track: z.string().optional() } },
    guard(async ({ name, at, duration, track, ...style }) => {
      const p = await getProject(pid), e = ELEMENTS.find((x) => x.name === name)!, id = uid("c");
      await did([{ type: "add", clip: { id, kind: "motion", name, code: e.code, compiled: compileMotion(e.code), start: Math.round(at * p.fps), duration: Math.round((duration ?? e.seconds) * p.fps), trackId: track, text: style.text ?? e.text, color: style.color ?? e.color, accent: style.accent ?? e.accent } }], `Add ${name}`);
      return text(`Placed as ${id}.`);
    }));

  if (run.crew && !run.parentId) server.registerTool("cut_ready", { description: "Tell the crew the picture cut is final. They start placing their work against it at once, so change no timing afterwards.",
    inputSchema: { notes: z.string().describe("what each specialist should do, or that they should add nothing") } },
    guard(async ({ notes }) => { point([{ target: { kind: "chat" }, label: "Handing over the cut" }]); cutReady(run.id, notes); return text("The crew is on it. Call wait_for_agents now."); }));
  if (run.crew && run.parentId) server.registerTool("wait_for_cut", { description: "Wait until the lead's cut is final, then get the timeline and the lead's note. Until then you can study and search but not edit.", ...ro },
    guard(async () => {
      point([{ target: { kind: "frame", frame: 0, track: { Colourist: "V1", "Motion designer": "V3", "Sound designer": "A1", "Caption artist": "V4", "Effects artist": "V2", "Callout designer": "V3" }[run.role] ?? "V1" }, label: "Ready, waiting for the cut" }]);
      const { ready, note } = await waitForCut(run, 100_000);
      return text(ready ? `The cut is final.\nLead's note: ${note || "none"}\n\n${describe(await getProject(pid))}` : "The lead is still cutting. Prepare further if useful, then call wait_for_cut again.");
    }));
  if (!run.parentId) {
    if (run.mayHire) server.registerTool("spawn_agent", { description: "Bring in a specialist who works on the same timeline at the same time as you. Worth it when a request has separate parts, once the picture cut is final. Start all the ones you need one after another, then wait_for_agents. Give each a complete brief with exact times.",
      inputSchema: { role: z.enum(CREW.map((c) => c.role) as [string, ...string[]]), brief: z.string() } },
      guard(async ({ role, brief }) => {
        point([{ target: { kind: "chat" }, label: `Briefing the ${role.toLowerCase()}` }]);
        const c = await startRun({ projectId: pid, prompt: brief, role, parentId: run.id, model: helperModel(run.model) });
        return text(`${role} started (${c.id}). Call wait_for_agents before you finish.`);
      }));
    if (run.crew || run.mayHire) server.registerTool("wait_for_agents", { description: "Wait for the specialists you started and read their reports. Call again if some are still working.", ...ro },
      guard(async () => {
        point([{ target: { kind: "chat" }, label: "Waiting for the team" }]);
        return text(await waitForChildren(run.id, 100_000));
      }));
  }
  return server;
}
