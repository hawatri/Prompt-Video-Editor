// The tools an editing agent gets. Times are in seconds here (what transcripts and
// people use); they are rounded to exact frames on the way in.
import { boardText } from "../shared/canvas.ts";
import { HIDES } from "../shared/areas.ts";
import { paramsOf } from "../shared/controls.ts";
import { HUES, INPUTS } from "../shared/cube.ts";
import { FX_NAMES } from "../shared/fx.ts";
import { marksText } from "../shared/marks.ts";
import { CAPTION_ANIMATIONS, EASES, type Ease } from "../shared/model.ts";
import { PLACES as SOUND_PLACES } from "../shared/sound.ts";
import { moreTools } from "./moreTools.ts";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { timelineWords } from "../shared/captions.ts";
import { type Asset, type Clip, type Project, AIMS, ANIMATABLE, BLENDS, CAPTION_STYLES, FONTS, NEUTRAL, TEXT_ANIMATIONS, TEXT_STYLES, TRANSITIONS,
  clipEnd, isMedia, projectDuration, sourceTime, uid, allClips } from "../shared/model.ts";
import { EFFECTS, LOOK_NAMES } from "../shared/looks.ts";
import { type Op, EditError, applyOps } from "../shared/ops.ts";
import { cutOut, grabFrame, makeImage, placePicture, shapeOf } from "./pictures.ts";
import { addStock, searchStock } from "./stock.ts";
import { helperModel } from "./engines.ts";
import { CREW } from "../shared/crew.ts";
import { behindState } from "../shared/person.ts";
import { peopleDone, peopleState, personReady } from "./people.ts";
import { compareStyles, studyStyle } from "./reference.ts";
import { kitItem, readTemplate, templateNote, templates } from "./templates.ts";
import { guestDid, type Run, cutIsFinal, cutReady, startRun, waitForChildren, waitForCut } from "./agents.ts";
import { ANIMATIONS, LAYOUTS, animation, beatFrames, duck } from "../shared/auto.ts";
import { ELEMENTS } from "../shared/elements.ts";
import { PROCESSES, freeze, process as processMedia, splitScenes } from "./jobs.ts";
import { insertSaved, listSaved } from "./library.ts";
import { addSound, searchSounds } from "./sfx.ts";
import { nameOf, speechTools } from "./speech-tools.ts";
import { reframe } from "./reframe.ts";
import { reviewProject } from "./review.ts";
import { languageTools } from "./translate.ts";
import { isDub } from "../shared/dub.ts";
import { reviewText } from "../shared/review.ts";
import { addShortTools } from "./shortTools.ts";
import { snapCut } from "./analysis.ts";
import { hurry, levels, sourceFrame, transcribe } from "./media.ts";
import { compileMotion, graphic } from "./motion.ts";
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
  const out = [`${p.still ? "STILL PICTURE " : ""}"${p.name}" ${p.width}x${p.height} @ ${p.fps}fps (1 frame = ${n(1 / p.fps, 4)}s), length ${p.clips.length ? s(projectDuration(p)) : 0}s`, "", "MEDIA"];
  const dubs = p.assets.filter(isDub).length;
  if (dubs) out.push(`(${dubs} sounds of the dubbed voice, made by dub_voice)`);
  for (const a of p.assets.filter((x) => !isDub(x)).sort((x, y) => +!!x.role - +!!y.role))
    out.push((a.role ? `REFERENCE, style guide only${a.aim ? `, for its ${AIMS[a.aim].toLowerCase()}` : ""}: ` : "") + (`${a.id} ${a.kind} "${a.name}" ${a.kind === "image" ? "" : n(a.duration, 2) + "s "}${a.width ? `${a.width}x${a.height} ` : ""}${a.bpm ? a.bpm + "bpm " : ""}` +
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
      for (const [k, l] of [["panX", "pan_x"], ["panY", "pan_y"]] as const) if (c[k]) bits.push(`${l} ${n(c[k]!)}`);
      for (const k of ["x", "y", "rotation"] as const) if (c[k]) bits.push(`${k} ${c[k]}`);
      if (c.scale !== 1) bits.push(`scale ${c.scale}`);
      if (c.opacity !== 1) bits.push(`opacity ${c.opacity}`);
      if (c.lang) bits.push(`language ${c.lang}`);
      if (c.dubbed !== undefined) bits.push("turned down under the dubbed voice");
      if (c.look && c.look !== "none") bits.push(`look ${c.look} ${c.lookStrength ?? 1}`);
      if (c.behind) bits.push({ none: "behind person, but no picture is under it", waiting: "behind person (cut-out being made)", empty: "behind person, but nobody was found there", ready: "behind person" }[behindState(p, c)]);
      if (c.groupId) bits.push(`group ${c.groupId}`);
      if (c.disabled) bits.push("DISABLED");
      if (c.fx) bits.push(`effect ${c.fx} ${c.fxAmount ?? 0.6}`);
      if (c.input) bits.push(`camera ${c.input}`);
      if (c.lut) bits.push(`lut ${c.lut.file} "${c.lut.name}" ${c.lut.strength}`);
      if (c.corners) bits.push(`laid on four corners${c.corners.path ? ", following a screen" : ""}`);
      if (c.areas) bits.push(`${c.areas.length} hidden area${c.areas.length > 1 ? "s" : ""}`);
      if (c.follows) bits.push(`goes with object ${c.follows.object}`);
      if (c.controls) bits.push(`settings ${JSON.stringify(paramsOf(c.controls, c.params))}`);
      for (const k of ["curves", "hsl", "sound"] as const) if (c[k]) bits.push(`${k} ${JSON.stringify(c[k])}`);
      for (const k of ["crop", "mask", "chroma", "lift", "gamma", "gain"] as const) if (c[k]) bits.push(`${k} ${JSON.stringify(c[k])}`);
      if (c.blend && c.blend !== "normal") bits.push(`blend ${c.blend}`);
      for (const k of EFFECTS) if (c[k] !== undefined && c[k] !== NEUTRAL[k]) bits.push(`${k} ${c[k]}`);
      if (c.fadeIn) bits.push(`fade_in ${s(c.fadeIn)}`);
      if (c.fadeOut) bits.push(`fade_out ${s(c.fadeOut)}`);
      if (c.transition && c.transition !== "none") bits.push(`${c.transition} in over ${s(c.transitionFrames ?? 0)}`);
      if (c.out && c.out !== "none") bits.push(`${c.out} out over ${s(c.outFrames ?? 0)}`);
      if (c.link) bits.push(`sound link ${c.link}`);
      if (c.nest) bits.push(`NESTED, holds ${allClips(c.nest.clips).map((x) => x.text ?? x.name).slice(0, 12).join(", ")}; unnest to edit what is inside`);
      if (c.keyframes) bits.push("keyframes " + Object.entries(c.keyframes).map(([k, v]) => `${k}[${v!.map((x) => `${s(x.f)}:${n(x.v)}`).join(" ")}]`).join(" "));
      if (c.kind === "text" || c.kind === "captions") bits.push([c.textStyle, c.animation, c.font, c.fontSize].filter(Boolean).join("/"));
      out.push(`  ${c.id} ${bits.join(" · ")}`);
    }
  }
  const objects = p.assets.flatMap((a) => (a.objects ?? []).map((o) => `${o.id} "${o.name}" in ${a.id} ${o.from.toFixed(1)}-${o.to.toFixed(1)}s`)), open = (p.marks ?? []).filter((m) => !m.done);
  if (objects.length) out.push("", "TRACKED OBJECTS " + objects.join(", "));
  if (p.fonts?.length) out.push("", "FONTS OF THIS PROJECT " + p.fonts.map((f) => f.name).join(", "));
  if (open.length) out.push("", "MARKED BY THE PERSON, still open", marksText(p, open));
  if (p.cards?.length) out.push("", "BOARD, the person's free page for ideas (x and y in px, reading order)", ...boardText(p));
  if (p.board?.length) out.push("", "PLAN", ...p.board.map((s) => `${s.id} ${s.seconds}s ${s.note}${s.clip && p.clips.some((c) => c.id === s.clip) ? " (on the timeline)" : ""}`));
  if (p.markers?.length) out.push("", "MARKERS " + p.markers.map((m) => `${s(m.frame)} ${m.name}`).join(", "));
  return out.join("\n");
}

const sec = z.number().describe("seconds"), CURVE = z.array(z.array(z.number()).length(2)).max(16);
const grade = {
  look: z.enum(LOOK_NAMES).optional().describe("ready-made colour look"), look_strength: z.number().min(0).max(1).optional(),
  brightness: z.number().min(0).max(3).optional().describe("1 = unchanged; usual range 0.8-1.25"), contrast: z.number().min(0).max(3).optional().describe("1 = unchanged"),
  saturation: z.number().min(0).max(3).optional().describe("1 = unchanged, 0 = grey"), blur: z.number().min(0).max(200).optional().describe("px at project resolution; 0 = sharp"),
  temperature: z.number().min(-1).max(1).optional().describe("-1 cool, 1 warm"), tint: z.number().min(-1).max(1).optional(), hue: z.number().optional().describe("degrees"),
  vignette: z.number().min(0).max(1).optional(), grain: z.number().min(0).max(1).optional(), sharpen: z.number().min(0).max(1).optional(),
  lift: z.array(z.number()).length(3).optional().describe("shadows wheel, RGB -1..1, 0 neutral"), gamma: z.array(z.number()).length(3).optional().describe("midtones wheel"), gain: z.array(z.number()).length(3).optional().describe("highlights wheel"),
  curves: z.object({ m: CURVE, r: CURVE, g: CURVE, b: CURVE }).partial().nullable().optional().describe("tone curves as points [in, out] from 0 to 1, for all channels (m) or one; e.g. a soft S: m [[0,0],[0.25,0.2],[0.75,0.82],[1,1]]"),
  camera: z.enum(["none", ...Object.keys(INPUTS)] as [string, ...string[]]).optional().describe("video and pictures recorded in camera log look flat and grey: say which log it is and it is shown right. Do this before anything else"),
  hsl: z.partialRecord(z.enum(Object.keys(HUES) as [string, ...string[]]), z.array(z.number()).length(3)).nullable().optional().describe("one colour at a time: [hue, saturation, lightness], each -1..1, e.g. { blue: [0, -0.4, -0.1] } calms a sky. Video and pictures only"),
  lut: z.object({ file: z.string(), strength: z.number().min(0).max(1) }).nullable().optional().describe("a LUT file that is already on another clip of this project, by its file name"),
};
const look = {
  ...grade,
  behind_person: z.boolean().optional().describe("text, captions, graphics, images: true puts this clip behind the people in the footage under it, so a head or shoulder covers part of it. Works on any clip with a person"),
  outline: z.number().min(0).max(60).optional().describe("px, a solid edge around text or a cut-out"), outline_color: z.string().optional(),
  blend: z.enum(BLENDS).optional(), flip_x: z.boolean().optional(), flip_y: z.boolean().optional(), disabled: z.boolean().optional(),
  crop: z.object({ l: z.number(), t: z.number(), r: z.number(), b: z.number() }).optional().describe("fractions of the frame cut from each side"),
  mask: z.object({ shape: z.enum(["ellipse", "rectangle", "line", "band", "star", "heart"]), turn: z.number().optional(), x: z.number(), y: z.number(), w: z.number(), h: z.number(), feather: z.number(), round: z.number(), invert: z.boolean() }).nullable().optional().describe("fractions of the frame; x,y from centre; feather and round 0..1; null removes it"),
  chroma: z.object({ key: z.enum(["green", "blue"]), strength: z.number().min(0).max(1), soft: z.number().min(0).max(1) }).nullable().optional().describe("green/blue screen removal; start at strength 0.6, soft 0.3"),
  effect: z.enum(["none", ...FX_NAMES]).optional().describe("creative effect on a video or picture; strong looks, so use them for a moment or a style, not everywhere. duotone takes color and accent"), effect_amount: z.number().min(0).max(1).optional(),
  hide: z.array(z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number(), how: z.enum(HIDES), round: z.boolean().optional() })).max(6).nullable().optional().describe("hide still parts of the footage; middle and size as shares 0..1 of the source picture. For things that move use track_object"),
  blurred_bars: z.boolean().optional().describe("with fit contain: fill the empty edges with the picture itself, blurred"), motion_blur: z.number().min(0).max(1).optional().describe("for titles and graphics that move fast"), letter_spacing: z.number().min(-0.2).max(1).optional().describe("shares of the font size"),
  sound: z.object({ denoise: z.number(), dereverb: z.number(), level: z.number(), low: z.number(), mid: z.number(), high: z.number(), pitch: z.number(), place: z.enum(Object.keys(SOUND_PLACES) as [string, ...string[]]), wet: z.number(), voice: z.enum(["clean", "warm", "broadcast"]), side: z.enum(["left", "right", "mono", "swap"]) }).partial().nullable().optional().describe("change the sound without a new file: denoise, dereverb (echo) and level (evenness) 0..1; low, mid, high in dB -12..12; pitch in semitones; place it is heard in with wet 0..1; a ready voice sound. For a voice recorded at home: { voice: 'clean', denoise: 0.4, level: 0.5 }"),
  name: z.string().optional(),
  x: z.number().optional().describe("px right of centre"), y: z.number().optional().describe("px below centre"),
  scale: z.number().optional(), rotation: z.number().optional().describe("degrees"), opacity: z.number().min(0).max(1).optional(),
  volume: z.number().min(0).max(2).optional().describe("1 = original, 0.1 = quiet music bed"),
  fade_in: sec.optional(), fade_out: sec.optional(), fit: z.enum(["cover", "contain"]).optional(),
  pan_x: z.number().min(-1).max(1).optional().describe("footage wider than the frame: which part shows, -1 left edge, 0 middle, 1 right edge. Never leaves black, unlike x"), pan_y: z.number().min(-1).max(1).optional().describe("the same for footage taller than the frame, -1 top, 1 bottom"),
  transition: z.enum(TRANSITIONS).optional().describe("how this clip arrives over the clip touching its left edge"), transition_duration: sec.optional(),
  transition_out: z.enum(TRANSITIONS).optional().describe("how it leaves when nothing touches its right edge"), transition_out_duration: sec.optional(),
  text: z.string().optional(), color: z.string().optional(), accent: z.string().optional().describe("highlight or box colour"),
  font: z.string().max(60).optional().describe("built in: " + FONTS.join(", ") + ". Others after use_font. Poppins also covers Hindi/Devanagari"), font_size: z.number().optional().describe("px at project resolution"),
  text_style: z.enum([...new Set([...TEXT_STYLES, ...CAPTION_STYLES])] as [string, ...string[]]).optional().describe(`text: ${TEXT_STYLES.join(", ")}. captions: ${CAPTION_STYLES.join(", ")}`),
  animation: z.enum([...new Set([...TEXT_ANIMATIONS, ...CAPTION_ANIMATIONS])] as [string, ...string[]]).optional().describe(`text: ${TEXT_ANIMATIONS.join(", ")}. captions, word by word: ${CAPTION_ANIMATIONS.join(", ")}`), words_per_line: z.number().int().min(1).max(12).optional(), speaker_colors: z.boolean().optional().describe("captions: each speaker's words in their own colour, once `speakers` found them"), uppercase: z.boolean().optional(),
  language: z.string().optional().describe("captions: show this translation, e.g. hi. Empty = the words as spoken. Needs save_translations"),
};
type Look = { [K in keyof typeof look]?: z.infer<(typeof look)[K]> };
const toPatch = (l: Look, fps: number): Partial<Clip> => {
  const f = (x?: number) => (x === undefined ? undefined : Math.round(x * fps));
  const patch: Partial<Clip> = {
    name: l.name, x: l.x, y: l.y, scale: l.scale, rotation: l.rotation, opacity: l.opacity, volume: l.volume, fadeIn: f(l.fade_in), fadeOut: f(l.fade_out),
    out: l.transition_out, outFrames: f(l.transition_out_duration) ?? (l.transition_out && l.transition_out !== "none" ? Math.round(fps * 0.4) : undefined),
    fit: l.fit, panX: l.pan_x, panY: l.pan_y, transition: l.transition, transitionFrames: f(l.transition_duration) ?? (l.transition && l.transition !== "none" ? Math.round(fps * 0.4) : undefined),
    text: l.text, color: l.color, accent: l.accent, font: l.font, fontSize: l.font_size, textStyle: l.text_style, animation: l.animation,
    behind: l.behind_person, outline: l.outline, outlineColor: l.outline_color, blend: l.blend, flipX: l.flip_x, flipY: l.flip_y, disabled: l.disabled, crop: l.crop, mask: (l.mask === null ? undefined : l.mask) as Clip["mask"], chroma: (l.chroma === null ? undefined : l.chroma) as Clip["chroma"],
    temperature: l.temperature, tint: l.tint, hue: l.hue, vignette: l.vignette, grain: l.grain, sharpen: l.sharpen, lift: l.lift as Clip["lift"], gamma: l.gamma as Clip["gamma"], gain: l.gain as Clip["gain"],
    fx: l.effect, fxAmount: l.effect_amount, input: l.camera, bars: l.blurred_bars === undefined ? undefined : l.blurred_bars ? "blur" : ("" as never), motionBlur: l.motion_blur, letterSpacing: l.letter_spacing,
    curves: (l.curves ?? undefined) as Clip["curves"], hsl: (l.hsl ?? undefined) as Clip["hsl"], lut: l.lut ? { ...l.lut, name: l.lut.file } : undefined, areas: l.hide ?? undefined, sound: (l.sound ?? undefined) as Clip["sound"],
    look: l.look, lookStrength: l.look_strength, brightness: l.brightness, contrast: l.contrast, saturation: l.saturation, blur: l.blur,
    wordsPerLine: l.words_per_line, speakerColors: l.speaker_colors, uppercase: l.uppercase, lang: l.language,
  };
  const clean: Partial<Clip> = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  for (const [k, v] of [["curves", l.curves], ["hsl", l.hsl], ["lut", l.lut], ["areas", l.hide], ["sound", l.sound]] as const) if (v === null) clean[k] = undefined;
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
  z.object({ op: z.literal("insert_move"), ids: z.array(z.string()), to: sec.describe("timeline time to put them at, best on a cut"), track: z.string().optional() }).describe("reorder: put clips between others without overwriting anything"),
  z.object({ op: z.literal("ramp"), id: z.string(), points: z.array(z.object({ at: z.number().min(0).max(1).describe("share of the clip's footage"), speed: z.number().min(0.2).max(6) })), ripple: z.boolean() }).describe("speed ramp: speed glides between the points. No points = normal speed again. Replaces the clip with a group of short slices"),
  z.object({ op: z.literal("slide"), id: z.string(), by: sec }).describe("move a clip while the clips touching it on both sides give and take"),
  z.object({ op: z.literal("replace"), id: z.string(), media: z.string(), source_in: sec.optional() }).describe("other footage in the same place, keeping length, effects and keyframes"),
  z.object({ op: z.literal("nest"), ids: z.array(z.string()), name: z.string().optional() }).describe("fold clips into one that can be moved, scaled and graded as a whole"),
  z.object({ op: z.literal("unnest"), id: z.string() }),
  z.object({ op: z.literal("split"), id: z.string(), at: sec }),
  z.object({ op: z.literal("roll"), left: z.string(), right: z.string(), to: sec }).describe("move the cut between two touching clips"),
  z.object({ op: z.literal("delete"), ids: z.array(z.string()), ripple: z.boolean() }),
  z.object({ op: z.literal("cut_range"), from: sec, to: sec }).describe("remove a stretch of the whole timeline and close it"),
  z.object({ op: z.literal("speed"), id: z.string(), speed: z.number().min(0.1).max(8), ripple: z.boolean() }),
  z.object({ op: z.literal("keyframes"), id: z.string(), property: z.enum(ANIMATABLE),
    keys: z.array(z.object({ t: sec.describe("seconds from the clip start"), v: z.number(), ease: z.union([z.enum(EASES), z.array(z.number()).length(4)]).optional().describe("easing on the way into this key; back overshoots, spring and bounce settle, or four numbers as in CSS cubic-bezier") })).describe("empty removes the animation") }),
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
    case "insert_move": return { type: "insertMove", ids: e.ids, at: f(e.to), trackId: e.track };
    case "ramp": return { type: "ramp", id: e.id, points: e.points, ripple: e.ripple };
    case "slide": return { type: "slide", id: e.id, delta: f(e.by) };
    case "replace": { const a = asset(p, e.media); notReference(a); return { type: "replace", id: e.id, assetId: a.id, srcIn: e.source_in }; }
    case "nest": return { type: "nest", ids: e.ids, name: e.name };
    case "unnest": return { type: "unnest", id: e.id };
    case "split": return { type: "split", ids: [e.id], frame: f(e.at) };
    case "roll": return { type: "roll", leftId: e.left, rightId: e.right, frame: f(e.to) };
    case "delete": return { type: "delete", ids: e.ids, ripple: e.ripple };
    case "cut_range": return { type: "cutRange", from: f(e.from), to: f(e.to) };
    case "speed": return { type: "speed", id: e.id, speed: e.speed, ripple: e.ripple };
    case "keyframes": return { type: "update", id: e.id, patch: { keyframes: { ...clip(e.id).keyframes, [e.property]: e.keys.map((k) => ({ f: f(k.t), v: k.v, ease: k.ease as Ease })) } } };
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
  return placeAudio(pid, await addSound(pid, sound), at, o, save);
}
async function placeAudio(pid: string, a: Asset, at: number, o: { volume?: number; duration?: number; track?: string }, save: (ops: Op[], label: string) => Promise<unknown>) {
  for (let i = 0; i < 60 && (await getProject(pid)).assets.find((x) => x.id === a.id)?.status === "processing"; i++) await new Promise((r) => setTimeout(r, 150));
  const p = await getProject(pid), l = await levels(pid, a.id), max = l ? l.peak.reduce((m, x) => Math.max(m, x), 0) : 0;
  const onset = l ? Math.max(0, l.peak.findIndex((x) => x > max * 0.12)) * 0.01 : 0;
  const start = Math.round(at * p.fps), duration = Math.max(1, Math.round(Math.min(o.duration ?? 99, a.duration - onset) * p.fps)), id = uid("c");
  const free = o.track ?? p.tracks.find((t) => t.kind === "audio" && t.sync && !t.locked && !p.clips.some((c) => c.trackId === t.id && c.start < start + duration && clipEnd(c) > start))?.id;
  const ops: Op[] = free ? [] : [{ type: "addTrack", kind: "audio", name: "Effects", id: "A" + (Math.max(0, ...p.tracks.filter((t) => t.kind === "audio").map((t) => +t.id.slice(1))) + 1) }];
  ops.push({ type: "add", clip: { id, kind: "audio", assetId: a.id, start, duration, srcIn: onset, volume: o.volume ?? 0.6, trackId: free ?? (ops[0] as { id: string }).id, fadeOut: Math.min(3, duration - 1) } });
  await save(ops, `Add sound “${a.name.replace(/\.(mp3|wav)$/, "").slice(0, 40)}”`);
  return id;
}

/** Agents look at finished frames, so let a cut-out finish first (within what a tool call may take). */
const settle = async (pid: string, run: Run) => {
  await peopleDone(pid, 100_000, () => run.status !== "running");
  const p = await getProject(pid), wait = p.clips.filter((c) => c.behind && !c.disabled && behindState(p, c) === "waiting");
  if (!wait.length) return "";
  const why = Object.values(peopleState(pid)).find((x) => x.error)?.error;
  return !personReady() ? "Words cannot go behind the person yet: the cut-out model is not installed. The person can install it with the Behind the person switch in the Inspector. Until then these clips are drawn in front." : why ? `The cut-out failed, so these clips are drawn in front: ${why}` : `The cut-out is still being made (${Math.round(Math.max(0, ...Object.values(peopleState(pid)).map((x) => x.progress)) * 100)}%). Until then ${wait.map((c) => c.id).join(", ")} is drawn in front. Look again in a while.`;
};

export async function createTools(run: Run) {
  const pid = run.projectId, thumb = (await getProject(pid)).still;
  const server = new McpServer({ name: "editor", version: "1.0.0" });
  const made = new Map<string, { disable: () => void }>(), register = server.registerTool.bind(server) as (...a: unknown[]) => { disable: () => void };
  // What an outside program does is shown like the work of our own agents.
  const shown = (name: string, fn: (...a: unknown[]) => Promise<{ isError?: boolean; content?: Content[] }>) => async (...a: unknown[]) => { const id = uid("t"); guestDid(run, id, name, a.length > 1 ? a[0] : {}, "running"); const r = await fn(...a), c = r.content?.[0]; guestDid(run, id, name, {}, r.isError ? "error" : "ok", r.isError && c?.type === "text" ? c.text.slice(0, 300) : undefined); return r; };
  server.registerTool = ((name: string, ...rest: unknown[]) => { if (run.guest) rest[rest.length - 1] = shown(name, rest.at(-1) as never); const t = register(name, ...rest); made.set(name, t); return t; }) as typeof server.registerTool;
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
      let words: { t: string; s: number; e: number; i?: number; by?: string }[];
      if (media) {
        let a = asset(p, media);
        for (let i = 0; i < 160 && run.status === "running" && (a.transcriptStatus === "queued" || a.transcriptStatus === "running"); i++) {
          if (i === 0) { hurry(a.id); point([{ target: { kind: "source", media: a.id, t: 0 }, label: "Listening for speech" }]); }
          await new Promise((ok) => setTimeout(ok, 500));
          a = asset(await getProject(pid), media);
        }
        point([from, Math.min(to, a.duration - 0.1)].map((t) => ({ target: { kind: "source", media: a.id, t }, label: "Reading the transcript" })));
        if (!a.transcript) return text(`No transcript yet (status: ${a.transcriptStatus ?? "never started"}). Call transcribe to make one or wait for it.`);
        words = a.transcript.words.map((w, i) => ({ ...w, i, by: nameOf(p, a.id, w.who) }));
      } else words = timelineWords(p).map((w) => ({ t: w.t, s: w.from / p.fps, e: w.to / p.fps, by: nameOf(p, w.assetId, w.who) }));
      const lines: string[] = [];
      let line = "", prev = -1, count = 0, by = "";
      const many = new Set(words.map((w) => w.by)).size > 1; // names only help when there is more than one
      for (const w of words.filter((w) => w.e >= from && w.s <= to)) {
        const gap = prev >= 0 ? w.s - prev : 0;
        if (gap > 0.3 || count >= 8 || (many && line && w.by !== by)) {
          lines.push(line + (gap > 0.3 ? `  (pause ${n(gap, 2)}s)` : ""));
          line = ""; count = 0;
        }
        if (many && w.by && w.by !== by) line = `${w.by}:`;
        if (many) by = w.by ?? "";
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
    inputSchema: { media: z.string().optional().describe("one reference; leave out to study all of them together") }, ...ro },
    guard(async ({ media }) => {
      const p = await getProject(pid), refs = media ? [asset(p, media)] : p.assets.filter((a) => a.role);
      if (!refs.length) return text("There is no reference in this project.");
      const content: Content[] = [], each = Math.max(3, Math.min(9, Math.floor(20 / refs.length)));
      if (refs.length > 1) content.push({ type: "text", text: `${refs.length} references. ${refs.some((a) => a.aim) ? "The person said what each is for: take only that from it. Those without a note count for everything nobody else covers." : "The person did not say what each is for: follow what they have in common, and where they differ take the rhythm of the first."}\n${compareStyles(await Promise.all(refs.slice(0, 8).map(async (a) => ({ a, s: await studyStyle(pid, a) }))))}` });
      for (const a of refs.slice(0, 8)) {
        point([0.1, 0.35, 0.6, 0.85].map((k) => ({ target: { kind: "source", media: a.id, t: a.duration * k }, label: "Studying the reference" })));
        const s = await studyStyle(pid, a), frames = s.frames.length <= each ? s.frames : Array.from({ length: each }, (_, i) => s.frames[Math.floor((i * s.frames.length) / each)]), imgs = await Promise.all(frames.map((t) => sourceFrame(pid, a, t)));
        content.push({ type: "text", text: (a.aim ? `Use this one for: ${AIMS[a.aim].toLowerCase()}\n` : "") + s.text }, ...imgs.flatMap((b, i): Content[] => [{ type: "text", text: `${frames[i]}s` }, { type: "image", data: b.toString("base64"), mimeType: "image/jpeg" }]));
      }
      return { content };
    }));

  if (!thumb && !run.parentId && !(await getProject(pid)).from) addShortTools(server, run, guard, point);

  const styles = await templates();
  if (styles.length) {
    server.registerTool("read_template", { description: "Read an editing template (a style guide) that the person picked, mentioned with @ or /, or described. Without `template` it lists all of them. With `file` it returns one of the template's further documents or examples.",
      inputSchema: { template: z.string().optional(), file: z.string().optional() }, ...ro },
      guard(async ({ template, file }) => {
        point([{ target: { kind: "chat" }, label: "Reading the template" }]);
        return text(template ? await readTemplate(template.replace(/^[@/]/, ""), file) : styles.map((t) => `${t.id}: ${t.about}`).join("\n"));
      }));
    server.registerTool("add_kit_item", { description: "Place an extra that comes with the templates: a music bed (bed-calm, bed-steady, bed-upbeat, bed-warm-pulse), a sound, a film burn (a flash of light over a cut; `at` is its brightest moment, so give the time of the cut) or one of a template's own pictures (template/file). Free to use. Use them when a template or the request calls for them.",
      inputSchema: { item: z.string(), at: sec.default(0), duration: sec.optional(), volume: z.number().min(0).max(2).optional(), track: z.string().optional() } },
      guard(async ({ item, at, duration, volume, track }) => {
        mayEdit();
        const { asset: a, kind, peak } = await kitItem(pid, item);
        if (a.status === "error") throw new EditError("That item could not be prepared");
        if (kind === "picture") { const id = await placePicture(pid, a, at, duration ?? 3, "agent", run.id, track); run.edits++; return text(`Placed as ${id} (media ${a.id}).`); }
        if (kind === "sound") return text(`Placed as ${await placeAudio(pid, a, at, { volume: volume ?? 0.45, duration, track }, (ops, label) => did(ops, label))}.`);
        const p = await getProject(pid), id = uid("c"), start = Math.max(0, Math.round((at - peak) * p.fps)), len = Math.max(1, Math.round(Math.min(duration ?? Infinity, a.duration) * p.fps));
        if (kind === "music") {
          const end = Math.max(p.fps, projectDuration(p) - start), dur = duration ? len : Math.min(len, end);
          await did([{ type: "add", clip: { id, kind: "audio", assetId: a.id, start, duration: dur, trackId: track ?? "A2", volume: volume ?? 0.12, fadeOut: Math.min(p.fps, dur - 1), name: a.name.replace(/\.\w+$/, "") } }], `Music: ${item}`);
          return text(`Placed as ${id}, ${n(dur / p.fps, 1)}s long${!duration && dur < end ? `. It is shorter than the video, which ends at ${n(projectDuration(p) / p.fps, 1)}s: place it again after itself, or end the music there on purpose` : ""}.`);
        }
        const had = p.tracks.find((t) => t.name === "Film burns" && t.kind === "visual"), burns = track ?? had?.id ?? `V${Math.max(0, ...p.tracks.filter((t) => t.kind === "visual").map((t) => +t.id.slice(1) || 0)) + 1}`;
        await did([...(track || had ? [] : [{ type: "addTrack", kind: "visual", name: "Film burns", id: burns } as Op]), { type: "add", clip: { id, kind: "video", assetId: a.id, start, duration: len, trackId: burns, volume: 0, blend: "screen", name: "Film burn" } }], "Film burn");
        return text(`Placed as ${id} on ${burns}, brightest at ${n(at, 2)}s.`);
      }));
  }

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
      const note = await settle(pid, run), p = await getProject(pid);
      const content: Content[] = note ? [{ type: "text", text: note }] : [];
      for (const t of times) {
        point([{ target: { kind: "frame", frame: Math.round(t * p.fps) }, label: `Checking ${t}s` }]);
        const b = await renderFrame(p, thumb ? p.fps * 0.6 : t * p.fps);
        content.push({ type: "text", text: `${t}s` }, { type: "image", data: b.toString("base64"), mimeType: "image/jpeg" });
      }
      return { content };
    }));

  server.registerTool("check_edit", { description: "Measure the whole edit for mistakes: black frames, clipped words, stray frames, text that is gone before it can be read or runs out of the frame, text on captions, loud music under speech, missing sound, long pauses, repeats. Quick and free. Run it before you say you are done, fix the faults, and run it once more.", ...ro },
    guard(async () => { const p = await getProject(pid); return text(reviewText(p, await reviewProject(p))); }));

  languageTools(server, { run, point, did, mayEdit, guard });
  speechTools(server, { run, guard, did, mayEdit, point, asset });
  moreTools(server, { run, guard: guard as never, did, mayEdit, point, asset });

  server.registerTool("follow_person", { description: "Keep the people in view in clips whose footage is wider or taller than the video, for example 16:9 talking heads in a vertical video. Finds them in the footage and sets the framing (pan_x or pan_y), moving calmly when they move and jumping with shot changes. Do it after the cut is made; later trims keep it right. About 1s per 5s of footage.",
    inputSchema: { clips: z.array(z.string()).min(1).describe("video or image clip ids") } },
    guard(async ({ clips }) => {
      mayEdit();
      point(clips.slice(0, 12).map((id) => ({ target: { kind: "clip" as const, id }, label: "Keeping them in frame" })));
      const r = await reframe(pid, clips, "agent", run.id);
      if (r.framed) run.edits++;
      return text([r.framed && `Framed ${r.framed} clips.`, r.fits && `${r.fits} fit the frame already.`, r.nobody.length && `Nobody was found in: ${r.nobody.join(", ")}. Set pan_x yourself if something matters there.`].filter(Boolean).join(" ") || "Nothing to do.");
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
    inputSchema: { summary: z.string().max(200).describe("what this does, shown to the person, e.g. 'Punch in on the hook'"), edits: z.array(EditOp).min(1).max(200) } },
    guard(async ({ summary, edits }) => {
      const { ids } = await did(toOps(await getProject(pid), edits), summary);
      return text(`Done. Clips touched: ${[...new Set(ids)].join(", ") || "-"}\n\n` + describe(await getProject(pid)));
    }));

  server.registerTool("add_motion_graphic", { description: `Write a custom animated overlay in Remotion (React) and place it. Returns a rendered frame to check; broken code is refused with the error.
The code must define \`Graphic\`, a function component. No imports. In scope: React, AbsoluteFill, Sequence, useCurrentFrame, useVideoConfig, interpolate, spring, Easing, random, and Scene3D for real 3D: <Scene3D camera={{ position: [0, 0, 5], fov: 45 }}> with react-three-fiber elements inside (mesh, boxGeometry, meshStandardMaterial, ambientLight, directionalLight), moved only by useCurrentFrame, never useFrame. It receives props { duration (frames), fps, width, height, text, color, accent } (text, color and accent come from the clip, so the person can change them). Offer more settings the same way: write \`const controls = { size: { type: "number", label: "Size", value: 40, min: 10, max: 90 }, mood: { type: "choice", value: "calm", options: ["calm", "loud"] } }\` (types text, number, color, choice, switch, image, font; written-out values only) before Graphic and read them from the prop \`params\`; draw image settings with <Img src={params.logo} />. Do so for every value the person is likely to want to change. useCurrentFrame() starts at 0 when the clip starts. Transparent background; size everything for the project resolution; use inline styles or SVG; fonts: ${FONTS.join(", ")}. All motion must come from the frame number (no CSS animation, timers or Math.random). Clamp interpolate. Animate out in the last frames.`,
    inputSchema: { summary: z.string().max(200), name: z.string().max(40), at: sec, duration: sec, track: z.string().optional(), replace: z.string().optional().describe("id of an existing motion graphic to rewrite in place"), behind_person: z.boolean().optional().describe("draw it behind the people in the footage under it"), code: z.string().describe("write this last; it is drawn live as you write, so put the JSX structure in reading order") } },
    guard(async ({ summary, name, code, at, duration, track, replace, behind_person }) => {
      const opening = at < 0.5; // the opening title sits at the start whatever the cut turns out to be
      mayEdit(opening);
      const p = await getProject(pid);
      const { compiled, controls } = graphic(code), start = Math.round(at * p.fps), dur = Math.max(1, Math.round(duration * p.fps));
      const id = replace ?? uid("c");
      const op: Op = replace
        ? { type: "update", id, patch: { name, code, compiled, controls, start, duration: dur, ...(track ? { trackId: track } : {}), ...(behind_person === undefined ? {} : { behind: behind_person }) } }
        : { type: "add", clip: { id, kind: "motion", name, code, compiled, controls, start, duration: dur, trackId: track, behind: behind_person } };
      if (replace && p.clips.find((c) => c.id === replace)?.kind !== "motion") throw new EditError(`${replace} is not a motion graphic`);
      point([{ target: { kind: "frame", frame: start, track: track ?? p.clips.find((c) => c.id === replace)?.trackId ?? "V3" }, label: "Building a graphic" }]);
      const jpg = await renderFrame(applyOps(p, [op]).project, thumb ? p.fps * 0.6 : start + dur * 0.5).catch((e) => { throw new EditError("It failed to render, so it was not added: " + String(e.message).slice(0, 800)); });
      await did([op], summary, opening);
      return { content: [{ type: "text", text: `Placed as ${id}.${behind_person ? " It goes behind the person as soon as the cut-out is made; check it with view_timeline." : ""} Middle frame:` }, { type: "image", data: jpg.toString("base64"), mimeType: "image/jpeg" }] };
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

  server.registerTool("generate_image", { description: "Make a picture with AI and place it: B-roll that cannot be filmed or found, or a thumbnail background. Takes up to a minute. Describe subject, setting, light, lens and mood; ask for no text in the picture. Never depict real, named people.",
    inputSchema: { prompt: z.string(), at: sec.default(0), duration: sec.default(3), track: z.string().optional() } },
    guard(async ({ prompt, at, duration, track }) => {
      const p = await getProject(pid);
      point([{ target: p.still ? { kind: "preview" } : { kind: "frame", frame: Math.round(at * p.fps), track: "V2" }, label: "Making a picture" }]);
      const a = await makeImage(pid, prompt, shapeOf(p));
      mayEdit();
      const id = await placePicture(pid, a, at, duration, "agent", run.id, track);
      run.edits++;
      return { content: [{ type: "text", text: `Placed as ${id} (media ${a.id}).` }, { type: "image", data: (await sourceFrame(pid, a, 0)).toString("base64"), mimeType: "image/jpeg" }] };
    }));
  server.registerTool("remove_background", { description: "Cut the subject out of a picture clip, leaving the rest transparent. The first use on a computer downloads a model and can take a few minutes.",
    inputSchema: { clip: z.string() } },
    guard(async ({ clip }) => {
      mayEdit();
      const p = await getProject(pid), c = p.clips.find((x) => x.id === clip);
      if (c?.kind !== "image") throw new EditError("That is not a picture clip");
      point([{ target: p.still ? { kind: "preview" } : { kind: "clip", id: clip }, label: "Cutting out the subject" }]);
      const a = await cutOut(pid, c.assetId!);
      await did([{ type: "update", id: clip, patch: { assetId: a.id, fit: "contain" } }], "Remove background");
      return { content: [{ type: "text", text: `Done. The cut-out is ${a.width}x${a.height}, trimmed to the subject; set its scale and position.` }, { type: "image", data: (await renderFrame(await getProject(pid), thumb ? p.fps * 0.6 : c.start, 640)).toString("base64"), mimeType: "image/jpeg" }] };
    }));
  if (thumb) {
    server.registerTool("get_story", { description: "What the video this thumbnail belongs to shows and says: length, transcript with times, and nine frames.", ...ro },
      guard(async () => {
        if (!thumb.of) return text("This thumbnail does not belong to a video.");
        const v = await getProject(thumb.of), len = projectDuration(v) / v.fps, times = Array.from({ length: 9 }, (_, i) => n(((i + 0.5) * len) / 9, 1));
        point([{ target: { kind: "chat" }, label: "Watching the video" }]);
        const imgs = v.clips.length ? await Promise.all(times.map((t) => renderFrame(v, t * v.fps, 480))) : [];
        return { content: [{ type: "text", text: `"${v.name}", ${n(len, 1)}s, ${v.width}x${v.height}\nSaid: ${timelineWords(v).map((w) => `${w.t}[${n(w.from / v.fps, 1)}]`).join(" ").slice(0, 6000) || "(no speech)"}\nSource media: ${v.assets.filter((a) => a.kind !== "audio" && !a.role).map((a) => `${a.id} "${a.name}" ${n(a.duration, 1)}s`).join(", ")}` }, ...imgs.flatMap((b, i): Content[] => [{ type: "text", text: `${times[i]}s` }, { type: "image", data: b.toString("base64"), mimeType: "image/jpeg" }])] };
      }));
    server.registerTool("grab_frame", { description: "Bring a clean, full-size frame of the video into this thumbnail as a picture clip. Look at a few moments a fraction of a second apart to get open eyes and no motion blur.",
      inputSchema: { at: sec, media: z.string().optional().describe("a source clip instead of the finished video"), track: z.enum(["V1", "V2"]).default("V2") } },
      guard(async ({ at, media, track }) => {
        point([{ target: { kind: "preview" }, label: `Taking the frame at ${at}s` }]);
        const a = await grabFrame(pid, at, media), id = await placePicture(pid, a, 0, 1, "agent", run.id, track);
        run.edits++;
        return { content: [{ type: "text", text: `Placed as ${id} on ${track}.` }, { type: "image", data: (await sourceFrame(pid, a, 0)).toString("base64"), mimeType: "image/jpeg" }] };
      }));
  } else {
    server.registerTool("search_stock", { description: "Find free stock footage or photos for B-roll, cleared for commercial use. Search for what the camera would see ('hands typing laptop'), not for ideas ('productivity').",
      inputSchema: { query: z.string(), kind: z.enum(["video", "photo"]).default("video") }, ...ro },
      guard(async ({ query, kind }) => {
        const list = (await searchStock(pid, query, kind)).slice(0, 8);
        if (!list.length) return text("Nothing found. Try plainer words, or use generate_image, a motion graphic or the person's own footage.");
        const shots = await Promise.all(list.map((s) => fetch(s.thumb, { headers: { "User-Agent": "local-video-editor/1.0" }, signal: AbortSignal.timeout(8000) }).then(async (r) => (r.ok && /^image\/(jpeg|png|webp)/.test(r.headers.get("content-type") ?? "") ? { data: Buffer.from(await r.arrayBuffer()).toString("base64"), mimeType: r.headers.get("content-type")!.split(";")[0] } : null), () => null)));
        return { content: list.flatMap((s, i): Content[] => [{ type: "text", text: `${s.id} "${s.title}" ${s.seconds ? n(s.seconds, 0) + "s " : ""}${s.width}x${s.height}, ${s.source}, ${s.license}` }, ...(shots[i] ? [{ type: "image" as const, ...shots[i]! }] : [])]) };
      }));
    server.registerTool("add_stock", { description: "Download a found clip or photo and lay it over the main picture as silent B-roll on V2.",
      inputSchema: { item: z.string(), at: sec, duration: sec.default(3), from: sec.default(0).describe("where in the stock clip to start") } },
      guard(async ({ item, at, duration, from }) => {
        mayEdit();
        const p = await getProject(pid);
        point([{ target: { kind: "frame", frame: Math.round(at * p.fps), track: "V2" }, label: "Adding B-roll" }]);
        const id = await addStock(pid, item, at, duration, "agent", run.id, from);
        run.edits++;
        return text(`Placed as ${id}.`);
      }));
  }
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
        const c = await startRun({ projectId: pid, prompt: brief, role, parentId: run.id, engine: run.engine, model: helperModel(run.engine ?? "claude", run.model), templates: await templateNote(await getProject(pid), run.prompt) });
        return text(`${role} started (${c.id}). Call wait_for_agents before you finish.`);
      }));
    if (run.crew || run.mayHire) server.registerTool("wait_for_agents", { description: "Wait for the specialists you started and read their reports. Call again if some are still working.", ...ro },
      guard(async () => {
        point([{ target: { kind: "chat" }, label: "Waiting for the team" }]);
        return text(await waitForChildren(run.id, 100_000));
      }));
  }
  // A thumbnail needs none of the tools for time and sound.
  if (thumb) for (const t of ["get_transcript", "transcribe", "get_audio", "study_reference", "build_cut", "remove_pauses", "clean_speech", "speakers", "search_sounds", "collect_sound", "add_sound", "process_media", "auto_edit", "get_phrases_to_translate", "save_translations", "list_voices", "dub_voice"]) made.get(t)?.disable();
  return server;
}
