import { type Card, MOST_CARDS, tidyCard } from "./canvas.ts";
import { AIMS, type Aim, BLENDS } from "./model.ts";
import { LOOKS } from "./looks.ts";
import { isLang, mergeSegments } from "./translate.ts";
import { FX, FX_NAMES } from "./fx.ts";
import { HUES, type Hue, INPUTS } from "./cube.ts";
import { HIDES, MOST_AREAS } from "./areas.ts";
import { LOTTIE_MOST } from "./lottie.ts";
import { type Quad, sound } from "./pin.ts";
import { tidySound } from "./sound.ts";
import { paramsOf } from "./controls.ts";
import type { Mark } from "./marks.ts";
import type { Shot } from "./board.ts";
import type { Font } from "./model.ts";
import {
  type Angle, type Animatable, type Asset, type Clip, type Keyframe, type Project, type Segment, type Speaker, type Track, type Word,
  type Sheet, allClips, clipEnd, hasSource, inner, isMedia, mainTrack, nestLength, sourceTime, trackKindFor, uid,
} from "./model.ts";

export type Op =
  | { type: "add"; clip: Partial<Clip> & Pick<Clip, "kind" | "start" | "duration">; insert?: boolean | "aside" }
  | { type: "update"; id: string; patch: Partial<Clip> }
  | { type: "updateMany"; ids: string[]; patch: Partial<Clip> }
  | { type: "move"; ids: string[]; delta: number; trackId?: string; lift?: number } // lift: tracks up (+) or down (-) for all of them
  | { type: "insertMove"; ids: string[]; at: number; trackId?: string } // put clips between others; nothing is overwritten
  | { type: "ramp"; id: string; points: { at: number; speed: number }[]; ripple?: boolean } // at: 0..1 of the footage; no points = back to normal speed
  | { type: "slide"; id: string; delta: number } // move a clip while its two neighbours give and take
  | { type: "replace"; id: string; assetId: string; srcIn?: number } // other footage, same place, length and effects
  | { type: "link"; ids: string[]; on: boolean }
  | { type: "makeRoom"; trackId: string; at: number; len: number }
  | { type: "nest"; ids: string[]; name?: string }
  | { type: "unnest"; id: string }
  | { type: "inside"; id: string; ops: Op[] } // edits on the timeline inside a nested clip
  | { type: "multicam"; id: string; angles: Angle[]; remove: string[] }
  | { type: "angle"; id: string; assetId: string; frame: number }
  | { type: "trim"; id: string; edge: "start" | "end"; frame: number; ripple?: boolean }
  | { type: "roll"; leftId: string; rightId: string; frame: number }
  | { type: "group"; ids: string[] }
  | { type: "ungroup"; ids: string[] }
  | { type: "marker"; frame: number; name?: string; color?: string }
  | { type: "editMarker"; id: string; patch: { frame?: number; name?: string; color?: string } | null }
  | { type: "range"; in: number | null; out: number | null }
  | { type: "addAsset"; asset: Asset }
  | { type: "sheet"; do: "add" | "open" | "rename" | "remove"; id: string; name?: string; width?: number; height?: number; empty?: boolean } // several timelines in one project
  | { type: "timeline"; from: Pick<Project, "tracks" | "clips" | "markers" | "width" | "height" | "fps"> } // the whole timeline of another version of this video
  | { type: "moveTrack"; id: string; by: 1 | -1 }
  | { type: "words"; assetId: string; words: Word[] }
  | { type: "translate"; assetId: string; lang: string; segs: (Pick<Segment, "from" | "to" | "t"> & { src?: string })[] | null } // null forgets the language
  | { type: "split"; ids: string[]; frame: number }
  | { type: "delete"; ids: string[]; ripple?: boolean }
  | { type: "cutRange"; from: number; to: number }
  | { type: "speed"; id: string; speed: number; ripple?: boolean }
  | { type: "closeGaps"; trackId: string }
  | { type: "detachAudio"; id: string }
  | { type: "track"; id: string; patch: Partial<Track> }
  | { type: "addTrack"; kind: Track["kind"]; name?: string; id?: string }
  | { type: "deleteTrack"; id: string }
  | { type: "project"; patch: Partial<Pick<Project, "name" | "fps" | "width" | "height" | "templates" | "terms" | "brand">> }
  | { type: "word"; assetId: string; index: number; text: string }
  | { type: "speakers"; assetId: string; names?: Speaker[]; who?: [from: number, to: number, speaker: number | null][] } // who says words from..to (both included), by index
  | { type: "deleteAsset"; id: string }
  | { type: "mark"; mark: Mark } // new, or the same id again to change it
  | { type: "unmark"; ids: string[] }
  | { type: "card"; id: string; patch: Partial<Card> | null } // the free board: new when the id is new, null takes it off
  | { type: "shot"; id: string; patch?: Partial<Shot> | null; at?: number } // plan: new when the id is new, null takes it out, at moves it
  | { type: "font"; font: Font | null; name?: string } // null with a name takes a font out
  | { type: "assetRole"; id: string; role: "reference" | null; aim?: Aim | null };

export class EditError extends Error {}
const fail = (m: string): never => { throw new EditError(m); };

const track = (p: Project, id: string) => p.tracks.find((t) => t.id === id) ?? fail(`No track "${id}"`);
const clip = (p: Project, id: string) => p.clips.find((c) => c.id === id) ?? fail(`No clip "${id}"`);
const unlocked = (p: Project, c: Clip) => {
  if (track(p, c.trackId).locked) fail(`Track ${c.trackId} is locked`);
  return c;
};
const int = (n: number, what = "Frame") => (Number.isFinite(n) ? Math.round(n) : fail(`${what} must be a number`));

/** Longest a clip may be, given how much source is left after srcIn. */
export function maxDuration(p: Project, c: Clip): number {
  if (c.kind === "nest") return Math.max(1, nestLength(c) - Math.round(c.srcIn * p.fps));
  const a = p.assets.find((x) => x.id === c.assetId);
  if (!isMedia(c) || !a) return Infinity;
  return Math.max(1, Math.floor(((a.duration - c.srcIn) / c.speed) * p.fps + 0.02));
}

/** The path of a pinned clip keeps step when its length changes. */
const stretch = (c: Clip, r: number) => { if (c.corners?.path) c.corners = { ...c.corners, path: c.corners.path.map(([f, q]) => [f * r, q] as [number, Quad]) }; };
const shiftKeyframes = (c: Clip, by: number) => {
  if (by === 0) return;
  if (c.corners?.path) c.corners = { ...c.corners, path: c.corners.path.map(([f, q]) => [f - by, q] as [number, Quad]) };
  if (!c.keyframes) return;
  // Bake the value at the new clip start so trimming never changes the look of what remains.
  c.keyframes = structuredClone(c.keyframes);
  for (const k of Object.values(c.keyframes) as Keyframe[][]) for (const x of k) x.f -= by;
};

export function trimHead(p: Project, c: Clip, frame: number) {
  const by = frame - c.start;
  if (hasSource(c)) c.srcIn = Math.max(0, sourceTime(c, frame, p.fps));
  shiftKeyframes(c, by);
  c.start = frame;
  c.duration -= by;
}

function splitAt(p: Project, c: Clip, frame: number): Clip | null {
  if (frame <= c.start || frame >= clipEnd(c)) return null;
  const right: Clip = { ...structuredClone(c), id: uid("c") };
  trimHead(p, right, frame);
  c.duration = frame - c.start;
  right.fadeIn = 0;
  delete right.transition;
  delete right.alone;
  c.fadeOut = 0;
  delete c.out;
  p.clips.push(right);
  return right;
}

/** Remove [from, to) from every sync track and close the hole. */
function cutRange(p: Project, from: number, to: number, always?: string) {
  const len = to - from;
  if (len <= 0) return;
  if (p.markers) p.markers = p.markers.filter((m) => m.frame < from || m.frame >= to).map((m) => (m.frame >= to ? { ...m, frame: m.frame - len } : m));
  for (const c of [...p.clips]) {
    const t = track(p, c.trackId);
    if (t.id !== always && (!t.sync || t.locked)) continue;
    const s = c.start, e = clipEnd(c);
    if (e <= from) continue;
    if (s >= to) c.start -= len;
    else if (s >= from && e <= to) p.clips.splice(p.clips.indexOf(c), 1);
    else if (s < from && e > to) {
      if (hasSource(c)) {
        const right = splitAt(p, c, to)!;
        c.duration = from - c.start;
        right.start = from;
      } else c.duration -= len;
    } else if (s < from) c.duration = from - s;
    else {
      trimHead(p, c, to);
      c.start = from;
    }
  }
}

/** Open a hole of `len` frames at `at` on every sync track. */
function insertGap(p: Project, at: number, len: number, except?: string, always?: string) {
  if (p.markers) p.markers = p.markers.map((m) => (m.frame >= at ? { ...m, frame: m.frame + len } : m));
  for (const c of p.clips) {
    const t = track(p, c.trackId);
    if (c.id === except || (t.id !== always && (!t.sync || t.locked))) continue;
    if (c.start >= at) c.start += len;
    else if (c.kind === "captions" && clipEnd(c) >= at) c.duration += len;
  }
}

/** Make room on one track: the clips in `keep` win, whatever they overlap is trimmed. */
function overwrite(p: Project, keep: Clip[]) {
  const ids = new Set(keep.map((c) => c.id));
  for (const k of keep) {
    for (const c of [...p.clips]) {
      if (ids.has(c.id) || c.trackId !== k.trackId) continue;
      const s = c.start, e = clipEnd(c), ks = k.start, ke = clipEnd(k);
      if (e <= ks || s >= ke) continue;
      if (s >= ks && e <= ke) p.clips.splice(p.clips.indexOf(c), 1);
      else if (s < ks && e > ke) {
        const r = splitAt(p, c, ke)!;
        c.duration = ks - c.start;
        void r;
      } else if (s < ks) c.duration = ks - s;
      else trimHead(p, c, ke);
    }
  }
}

/** Make room on one track only: later clips move right just as far as they must. */
function pushAside(p: Project, trackId: string, at: number, len: number) {
  let free = at + len;
  for (const c of p.clips.filter((x) => x.trackId === trackId && x.start >= at).sort((a, b) => a.start - b.start)) {
    if (c.start >= free) break;
    c.start = free;
    free = clipEnd(c);
  }
}

/** Swap two neighbouring stretches of time, [a, b) and [b, c). On other tracks only what lies wholly
 *  inside one of them follows, and only if that does not make clips there collide. */
function swapStretches(p: Project, trackId: string, a: number, b: number, c: number) {
  const by = (x: Clip) => (x.start >= a && clipEnd(x) <= b ? c - b : x.start >= b && clipEnd(x) <= c ? a - b : 0);
  for (const t of p.tracks) {
    if (t.id !== trackId && (trackId !== mainTrack(p) || !t.sync || t.locked)) continue;
    const on = p.clips.filter((x) => x.trackId === t.id), moved = on.map((x) => [x.start + by(x), clipEnd(x) + by(x)]).sort((x, y) => x[0] - y[0]);
    if (t.id !== trackId && moved.some((x, i) => i > 0 && moved[i - 1][1] > x[0])) continue;
    for (const x of on) x.start += by(x);
  }
  if (trackId === mainTrack(p) && p.markers) p.markers = p.markers.map((m) => ({ ...m, frame: m.frame >= a && m.frame < b ? m.frame + c - b : m.frame >= b && m.frame < c ? m.frame + a - b : m.frame })).sort((x, y) => x.frame - y.frame);
}

/** The neighbouring slices of a speed ramp that `c` belongs to, in order. */
export function rampSlices(p: Project, c: Clip): Clip[] {
  if (!c.ramp) return [c];
  const all = p.clips.filter((x) => x.ramp === c.ramp && x.trackId === c.trackId && x.assetId === c.assetId).sort((a, b) => a.start - b.start);
  const joins = (l: Clip, r: Clip) => clipEnd(l) === r.start && Math.abs(sourceTime(l, clipEnd(l), p.fps) - r.srcIn) < 0.01;
  let i = all.indexOf(c), j = i;
  while (i > 0 && joins(all[i - 1], all[i])) i--;
  while (j < all.length - 1 && joins(all[j], all[j + 1])) j++;
  return all.slice(i, j + 1);
}

/** How many frames a sound is away from the picture it belongs to; null when it belongs to none. */
export function drift(p: Project, a: Clip): number | null {
  if (!a.link || a.kind !== "audio") return null;
  const over = (v: Clip) => Math.min(clipEnd(a), clipEnd(v)) - Math.max(a.start, v.start);
  const v = p.clips.filter((x) => x.link === a.link && x.kind === "video").sort((x, y) => over(y) - over(x))[0];
  if (!v || Math.abs(v.speed - a.speed) > 0.01) return null;
  const at = (id?: string) => (v.assetId === id ? 0 : v.angles?.find((g) => g.assetId === id)?.at), mine = at(a.assetId);
  if (mine === undefined) return null;
  const now = v.assetId === a.assetId ? 0 : v.angles!.find((g) => g.assetId === v.assetId)?.at ?? 0;
  const f = over(v) > 0 ? Math.max(a.start, v.start) : a.start, by = sourceTime(a, f, p.fps) - mine - (sourceTime(v, f, p.fps) - now);
  return Math.round((by / a.speed) * p.fps) || 0;
}
/** Linked clips that should come along: the sound of a picture and back, unless a cut made it shared. */
export function mates(p: Project, ids: string[]): string[] {
  const out = new Set(ids);
  for (const c of p.clips) if (c.link && ids.includes(c.id)) {
    const all = p.clips.filter((x) => x.link === c.link), meet = (x: Clip, y: Clip) => x.start < clipEnd(y) && clipEnd(x) > y.start;
    for (const x of all) if ((x.kind === "audio") !== (c.kind === "audio") && meet(x, c) && all.filter((y) => y.kind === x.kind && meet(y, c)).length === 1 && all.filter((y) => y.kind === c.kind && meet(y, x)).length === 1) out.add(x.id);
  }
  return [...out];
}
type Sound = { first: Clip; src: number; span: number };
/** Lift the sound that runs in step with [start, end) of a linked picture off the timeline, so it can get the same speed. */
function takeSound(p: Project, c: Clip, start: number, end: number): Sound[] {
  if (!c.link || c.kind !== "video") return [];
  const out: Sound[] = [];
  for (const t of p.tracks.filter((x) => x.kind === "audio" && x.sync && !x.locked)) {
    const on = () => p.clips.filter((x) => x.trackId === t.id && x.link === c.link && x.start < end && clipEnd(x) > start).sort((a, b) => a.start - b.start);
    const cs = on();
    if (!cs.length || cs[0].start > start || clipEnd(cs.at(-1)!) < end || cs.some((x, i) => Math.abs(drift(p, x) ?? 9) > 1 || (i > 0 && (!x.ramp || x.ramp !== cs[0].ramp || cs[i - 1].start + cs[i - 1].duration !== x.start)))) continue;
    splitAt(p, cs[0], start);
    for (const x of on()) splitAt(p, x, end);
    const mine = on();
    p.clips = p.clips.filter((x) => !mine.includes(x));
    out.push({ first: mine[0], src: mine[0].srcIn, span: sourceTime(mine.at(-1)!, end, p.fps) - mine[0].srcIn });
  }
  return out;
}

/** Speed at a share (0..1) of the footage. */
export function rampAt(points: { at: number; speed: number }[], x: number): number {
  if (x <= points[0].at) return points[0].speed;
  for (let i = 1; i < points.length; i++) if (x < points[i].at) { const a = points[i - 1], b = points[i]; return a.speed + (b.speed - a.speed) * ((x - a.at) / (b.at - a.at)); }
  return points.at(-1)!.speed;
}

function checkClip(p: Project, c: Clip) {
  for (const k of ["srcIn", "speed", "volume", "fadeIn", "fadeOut", "x", "y", "scale", "rotation", "opacity"] as const)
    if (!Number.isFinite(c[k])) fail(`${k} must be a number`);
  c.start = Math.max(0, int(c.start, "start"));
  c.duration = Math.max(1, int(c.duration, "duration"));
  c.speed = Math.min(8, Math.max(0.1, c.speed));
  c.volume = Math.min(2, Math.max(0, c.volume));
  c.opacity = Math.min(1, Math.max(0, c.opacity));
  c.srcIn = Math.max(0, c.srcIn);
  for (const [k, max] of [["brightness", 3], ["contrast", 3], ["saturation", 3], ["blur", 200], ["lookStrength", 1], ["temperature", 1], ["tint", 1], ["hue", 360], ["vignette", 1], ["grain", 1], ["sharpen", 1], ["outline", 60], ["panX", 1], ["panY", 1]] as const) {
    const v = c[k];
    if (v === undefined) continue;
    if (!Number.isFinite(v)) fail(`${k} must be a number`);
    c[k] = Math.min(max, Math.max(k === "temperature" || k === "tint" || k === "hue" || k === "panX" || k === "panY" ? -max : 0, v));
  }
  for (const k of ["lift", "gamma", "gain"] as const) if (c[k]) {
    if (c[k]!.length !== 3 || c[k]!.some((v) => !Number.isFinite(v))) fail(`${k} needs three numbers`);
    c[k] = c[k]!.map((v) => Math.min(1, Math.max(-1, v))) as [number, number, number];
  }
  for (const k of ["fxAmount", "motionBlur"] as const) if (c[k] !== undefined) { if (!Number.isFinite(c[k])) fail(`${k} must be a number`); c[k] = Math.min(1, Math.max(0, c[k]!)); }
  if (c.fx !== undefined) { if (!c.fx || c.fx === "none") delete c.fx; else if (!(c.fx in FX)) fail(`No effect "${c.fx}". Available: ${FX_NAMES.join(", ")}`); }
  if (c.input !== undefined) { if (!c.input || c.input === "none") delete c.input; else if (!(c.input in INPUTS)) fail(`No camera profile "${c.input}". Available: ${Object.keys(INPUTS).join(", ")}`); }
  if (c.lut) c.lut = { file: String(c.lut.file).replace(/[^\w.-]/g, ""), name: String(c.lut.name).slice(0, 80), strength: Math.min(1, Math.max(0, Number(c.lut.strength) || 0)) };
  if (c.hsl) for (const [k, v] of Object.entries(c.hsl)) { if (!(k in HUES) || v.length !== 3 || v.some((x) => !Number.isFinite(x))) fail(`${k} needs a hue, a saturation and a lightness`); c.hsl[k as Hue] = v.map((x) => Math.min(1, Math.max(-1, x))) as [number, number, number]; }
  if (c.curves) for (const [k, v] of Object.entries(c.curves)) if (!Array.isArray(v) || v.length > 16 || v.some((q) => q.length !== 2 || q.some((x) => !(x >= 0 && x <= 1)))) fail(`The ${k} curve needs points between 0 and 1`);
  if (c.areas) { c.areas = c.areas.slice(0, MOST_AREAS); if (c.areas.some((a) => ![a.x, a.y, a.w, a.h].every(Number.isFinite) || !HIDES.includes(a.how))) fail("An area needs x, y, width and height"); if (!c.areas.length) delete c.areas; }
  if (c.corners) { if (c.kind === "audio" || c.kind === "adjust" || c.kind === "captions") delete c.corners; else { if (!sound(c.corners.q) || c.corners.path?.some(([f, q]) => !Number.isFinite(f) || !sound(q))) fail("The four corners must go round once, without crossing"); if (c.corners.path && !c.corners.path.length) delete c.corners.path; } }
  if (c.lottie !== undefined && (c.kind !== "motion" || typeof c.lottie !== "string" || c.lottie.length > LOTTIE_MOST)) delete c.lottie;
  if (c.sound !== undefined) { const s = tidySound(c.sound); if (s) c.sound = s; else delete c.sound; }
  if (c.bars !== undefined && c.bars !== "blur") delete c.bars;
  if (c.params) { const own = paramsOf(c.controls, c.params); c.params = Object.fromEntries(Object.keys(c.params).filter((k) => k in own).map((k) => [k, own[k]])); }
  if (c.keyframes) for (const l of Object.values(c.keyframes)) for (const k of l ?? []) if (Array.isArray(k.ease) && (k.ease.length !== 4 || k.ease.some((x) => !Number.isFinite(x)))) fail("An own easing curve needs four numbers");
  if (c.behind !== undefined) { if (c.behind && c.kind !== "audio" && c.kind !== "adjust") c.behind = true; else { delete c.behind; delete c.behindOf; } }
  if (c.lang !== undefined && (c.kind !== "captions" || !c.lang)) delete c.lang;
  if (c.lang && !isLang(c.lang)) fail(`"${c.lang}" is not a language code`);
  if (c.crop) for (const k of ["l", "t", "r", "b"] as const) c.crop[k] = Math.min(0.95, Math.max(0, Number(c.crop[k]) || 0));
  if (c.blend !== undefined && !(BLENDS as readonly string[]).includes(c.blend)) fail(`No blend mode "${c.blend}"`);
  if (c.look !== undefined && !(c.look in LOOKS)) fail(`No look "${c.look}". Available: ${Object.keys(LOOKS).join(", ")}`);
  if (c.kind === "nest") {
    if (!c.nest?.clips.length) fail("A nested clip cannot be empty");
    c.speed = 1;
    c.srcIn = Math.min(Math.round(c.srcIn * p.fps), nestLength(c) - 1) / p.fps;
    c.duration = Math.min(c.duration, maxDuration(p, c));
  }
  if (isMedia(c)) {
    const a = p.assets.find((x) => x.id === c.assetId);
    if (a?.duration) c.srcIn = Math.min(c.srcIn, Math.max(0, a.duration - c.speed / p.fps));
    c.duration = Math.min(c.duration, maxDuration(p, c));
  }
  c.fadeIn = Math.min(c.duration, Math.max(0, int(c.fadeIn)));
  c.fadeOut = Math.min(c.duration, Math.max(0, int(c.fadeOut)));
  if (c.keyframes) {
    for (const [k, v] of Object.entries(c.keyframes) as [Animatable, Keyframe[]][]) {
      if (!v?.length) delete c.keyframes[k];
      else {
        if (v.some((x) => !Number.isFinite(x.f) || !Number.isFinite(x.v))) fail(`Bad keyframe on ${k}`);
        v.forEach((x) => (x.f = Math.round(x.f)));
        v.sort((a, b) => a.f - b.f);
      }
    }
  }
}

export function makeClip(p: Project, c: Partial<Clip> & Pick<Clip, "kind" | "start" | "duration">): Clip {
  const a: Asset | undefined = p.assets.find((x) => x.id === c.assetId);
  if (["video", "audio", "image"].includes(c.kind)) {
    if (!a) fail(`No media "${c.assetId}"`);
    if (c.kind !== a!.kind && !(c.kind === "audio" && a!.hasAudio)) fail(`${a!.name} is ${a!.kind}, not ${c.kind}`);
  }
  const kind = trackKindFor(c.kind);
  const fallback = c.kind === "text" || c.kind === "motion" || c.kind === "adjust" ? "V3" : c.kind === "captions" ? "V4" : c.kind === "audio" ? "A1" : "V1";
  const trackId = c.trackId ?? (p.tracks.find((t) => t.id === fallback) ?? p.tracks.find((t) => t.kind === kind))?.id ?? fail("No suitable track");
  if (track(p, trackId).kind !== kind) fail(`A ${c.kind} clip cannot go on ${kind === "audio" ? "a visual" : "an audio"} track (${trackId})`);
  const defaults: Omit<Clip, "kind" | "start" | "duration"> = {
    id: uid("c"), trackId, name: a?.name ?? c.text?.slice(0, 40) ?? c.kind, srcIn: 0, speed: 1, volume: 1,
    fadeIn: 0, fadeOut: 0, x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, fit: "cover",
  };
  const clean = Object.fromEntries(Object.entries(c).filter(([, v]) => v !== undefined));
  const out = { ...defaults, ...clean, trackId } as Clip;
  checkClip(p, out);
  return out;
}

function applyOne(p: Project, op: Op): string[] {
  switch (op.type) {
    case "add": {
      // a thumbnail is one picture: everything on it lasts the whole of it
      const c = makeClip(p, p.still ? { ...op.clip, start: 0, duration: p.fps, ...(op.clip.kind === "text" && !op.clip.animation ? { animation: "none" as const } : {}) } : op.clip);
      if (p.clips.some((x) => x.id === c.id)) c.id = uid("c");
      unlocked(p, c);
      if (op.insert) {
        for (const x of [...p.clips]) if (x.trackId === c.trackId) splitAt(p, x, c.start);
        if (op.insert === "aside") pushAside(p, c.trackId, c.start, c.duration); else insertGap(p, c.start, c.duration, undefined, c.trackId);
      }
      p.clips.push(c);
      overwrite(p, [c]);
      return [c.id];
    }
    case "update": {
      const c = unlocked(p, clip(p, op.id));
      const { id: _i, kind: _k, trackId, ...patch } = op.patch;
      Object.assign(c, patch);
      if (c.dubbed !== undefined && patch.volume !== undefined && patch.dubbed === undefined) delete c.dubbed; // set by hand: that is its volume now
      if (trackId && trackId !== c.trackId) {
        if (track(p, trackId).kind !== trackKindFor(c.kind)) fail("Wrong track type for this clip");
        c.trackId = trackId;
        unlocked(p, c);
      }
      checkClip(p, c);
      overwrite(p, [c]);
      return [c.id];
    }
    case "updateMany": return op.ids.flatMap((id) => applyOne(p, { type: "update", id, patch: op.patch }));
    case "move": {
      const cs = op.ids.map((id) => unlocked(p, clip(p, id)));
      if (!cs.length) return [];
      const d = Math.max(int(op.delta), -Math.min(...cs.map((c) => c.start)));
      if (op.lift) {
        // Lift everything of the kind that was dragged; whatever would leave the last track stops all of them.
        const kind = track(p, cs[0].trackId).kind, rows = p.tracks.filter((t) => t.kind === kind), up = cs.filter((c) => track(p, c.trackId).kind === kind);
        const at = up.map((c) => rows.findIndex((t) => t.id === c.trackId)), n = Math.max(-Math.min(...at), Math.min(rows.length - 1 - Math.max(...at), int(op.lift)));
        up.forEach((c, i) => { c.trackId = rows[at[i] + n].id; unlocked(p, c); });
      }
      for (const c of cs) {
        c.start += d;
        if (op.trackId && cs.length === 1) {
          if (track(p, op.trackId).kind !== trackKindFor(c.kind)) fail("Wrong track type for this clip");
          c.trackId = op.trackId;
          unlocked(p, c);
        }
      }
      overwrite(p, cs);
      return op.ids;
    }
    case "insertMove": {
      const cs = op.ids.map((id) => unlocked(p, clip(p, id))).sort((a, b) => a.start - b.start);
      if (!cs.length) return [];
      const from = cs[0].trackId, to = op.trackId ?? from, ids = new Set(op.ids);
      if (cs.some((c) => c.trackId !== from)) fail("Clips from several tracks cannot be put between others in one go");
      if (track(p, to).locked) fail(`Track ${to} is locked`);
      if (track(p, to).kind !== track(p, from).kind) fail("Wrong track type for this clip");
      const s = cs[0].start, e = clipEnd(cs.at(-1)!), at = Math.max(0, int(op.at));
      if (p.clips.some((c) => c.trackId === from && !ids.has(c.id) && c.start < e && clipEnd(c) > s)) fail("Select clips that are next to each other");
      const open = () => { for (const c of [...p.clips]) if (c.trackId === to && !ids.has(c.id)) splitAt(p, c, at); };
      if (to === from) {
        if (at >= s && at <= e) return op.ids;
        open();
        if (at < s) swapStretches(p, to, at, s, e); else swapStretches(p, to, s, e, at);
        return op.ids;
      }
      p.clips = p.clips.filter((c) => !ids.has(c.id));
      open();
      if (to === mainTrack(p)) insertGap(p, at, e - s, undefined, to); else pushAside(p, to, at, e - s);
      for (const c of cs) { c.start += at - s; c.trackId = to; p.clips.push(c); }
      return op.ids;
    }
    case "trim": {
      const c = unlocked(p, clip(p, op.id));
      let frame = int(op.frame);
      if (op.edge === "end") {
        frame = Math.max(c.start + 1, Math.min(frame, c.start + maxDuration(p, c)));
        const old = clipEnd(c);
        if (op.ripple) {
          if (frame < old) cutRange(p, frame, old, c.trackId);
          else {
            insertGap(p, old, frame - old, c.id, c.trackId);
            c.duration = frame - c.start;
          }
        } else c.duration = frame - c.start;
      } else {
        const earliest = hasSource(c) ? c.start - Math.floor((c.srcIn / c.speed) * p.fps + 0.02) : op.ripple ? -Infinity : 0;
        frame = Math.min(clipEnd(c) - 1, Math.max(frame, earliest));
        if (op.ripple) {
          if (frame > c.start) cutRange(p, c.start, frame, c.trackId);
          else if (frame < c.start) {
            const at = c.start, len = c.start - frame;
            insertGap(p, at, len, c.id, c.trackId);
            trimHead(p, c, frame);
            c.start = at;
          }
        } else trimHead(p, c, Math.max(0, frame));
      }
      checkClip(p, c);
      if (!op.ripple) overwrite(p, [c]);
      return [c.id];
    }
    case "roll": {
      const l = unlocked(p, clip(p, op.leftId)), r = unlocked(p, clip(p, op.rightId));
      if (l.trackId !== r.trackId || clipEnd(l) !== r.start) fail("Those two clips do not share a cut");
      const back = hasSource(r) ? Math.floor((r.srcIn / r.speed) * p.fps + 0.02) : Infinity;
      const frame = Math.max(l.start + 1, r.start - back, Math.min(int(op.frame), clipEnd(r) - 1, l.start + maxDuration(p, l)));
      l.duration = frame - l.start;
      trimHead(p, r, frame);
      checkClip(p, l);
      checkClip(p, r);
      return [l.id, r.id];
    }
    case "group": {
      if (op.ids.length < 2) fail("Select two or more clips to group");
      const g = uid("g");
      for (const id of op.ids) unlocked(p, clip(p, id)).groupId = g;
      return op.ids;
    }
    case "ungroup": {
      const gs = new Set(op.ids.map((id) => clip(p, id).groupId).filter(Boolean));
      for (const c of p.clips) if (c.groupId && gs.has(c.groupId)) delete c.groupId;
      return op.ids;
    }
    case "marker":
      p.markers = [...(p.markers ?? []), { id: uid("k"), frame: Math.max(0, int(op.frame)), name: op.name ?? "", color: op.color ?? "#5aa9ff" }].sort((a, b) => a.frame - b.frame);
      return [];
    case "editMarker": {
      if (!p.markers?.some((m) => m.id === op.id)) fail("No such marker");
      p.markers = op.patch ? p.markers!.map((m) => (m.id === op.id ? { ...m, ...op.patch } : m)).sort((a, b) => a.frame - b.frame) : p.markers!.filter((m) => m.id !== op.id);
      return [];
    }
    case "range": {
      const a = op.in === null ? null : Math.max(0, int(op.in)), b = op.out === null ? null : Math.max(1, int(op.out));
      if (a !== null && b !== null && b <= a) fail("The out point must be after the in point");
      p.inPoint = a;
      p.outPoint = b;
      return [];
    }
    case "addAsset":
      if (!p.assets.some((a) => a.id === op.asset.id)) p.assets.push(structuredClone(op.asset));
      return [];
    case "timeline": {
      const { tracks, clips, markers, width, height, fps } = structuredClone(op.from), ids = new Set(tracks.map((t) => t.id));
      if (ids.size !== tracks.length || new Set(clips.map((c) => c.id)).size !== clips.length || !tracks.some((t) => t.kind === "visual")) fail("That timeline is not complete");
      for (const c of allClips(clips)) if (["video", "audio", "image"].includes(c.kind) && !p.assets.some((a) => a.id === c.assetId)) fail(`“${c.name}” needs a file that is not in this project`);
      for (const k of ["width", "height", "fps"] as const) if (!Number.isFinite({ width, height, fps }[k])) fail(`${k} must be a number`);
      Object.assign(p, { tracks, clips, width, height, fps, inPoint: null, outPoint: null });
      if (markers?.length) p.markers = markers; else delete p.markers;
      for (const c of p.clips) { if (track(p, c.trackId).kind !== trackKindFor(c.kind)) fail("Wrong track type for a clip"); checkClip(p, c); }
      return p.clips.map((c) => c.id);
    }
    case "moveTrack": {
      const i = p.tracks.findIndex((t) => t.id === op.id), t = track(p, op.id);
      const same = p.tracks.map((x, j) => [x, j] as const).filter(([x]) => x.kind === t.kind).map(([, j]) => j);
      const j = same[same.indexOf(i) + op.by];
      if (j !== undefined) [p.tracks[i], p.tracks[j]] = [p.tracks[j], p.tracks[i]];
      return [];
    }
    case "words": {
      const a = p.assets.find((x) => x.id === op.assetId) ?? fail("No such media");
      a.transcript = { language: a.transcript?.language ?? "", words: op.words };
      a.transcriptStatus = "done";
      delete a.speakers;
      return [];
    }
    case "translate": {
      const a = p.assets.find((x) => x.id === op.assetId) ?? fail("No such media");
      if (!isLang(op.lang)) fail(`"${op.lang}" is not a language code`);
      const all = { ...a.translations };
      if (op.segs) try { all[op.lang] = mergeSegments(a, op.lang, op.segs); } catch (e) { fail((e as Error).message); } else delete all[op.lang];
      if (Object.keys(all).length) a.translations = all; else delete a.translations;
      return [];
    }
    case "split": {
      const out: string[] = [];
      for (const id of op.ids) {
        const r = splitAt(p, unlocked(p, clip(p, id)), int(op.frame));
        if (r) out.push(r.id);
      }
      if (!out.length) fail("The split point is not inside the clip");
      return out;
    }
    case "delete": {
      const cs = op.ids.map((id) => unlocked(p, clip(p, id)));
      if (op.ripple) {
        for (const c of [...cs].sort((a, b) => b.start - a.start)) if (p.clips.includes(c)) cutRange(p, c.start, clipEnd(c), c.trackId);
      } else p.clips = p.clips.filter((c) => !op.ids.includes(c.id));
      return [];
    }
    case "cutRange": {
      const from = Math.max(0, int(op.from)), to = int(op.to);
      if (to <= from) fail("The end of the range must be after its start");
      cutRange(p, from, to);
      return [];
    }
    case "speed": {
      const c = unlocked(p, clip(p, op.id));
      if (!isMedia(c)) fail("Only video and audio clips have a speed");
      const speed = Math.min(8, Math.max(0.1, Number.isFinite(op.speed) ? op.speed : fail("speed must be a number")));
      const old = clipEnd(c), ratio = c.speed / speed, sound = takeSound(p, c, c.start, old);
      const dur = Math.max(1, Math.round(c.duration * ratio));
      c.speed = speed;
      if (c.keyframes) for (const k of Object.values(c.keyframes)) for (const x of k) x.f = Math.round(x.f * ratio);
      stretch(c, ratio);
      if (op.ripple) {
        const d = c.start + dur - old;
        if (d > 0) insertGap(p, old, d, c.id, c.trackId);
        else if (d < 0) {
          c.duration = 0.5; // keep it out of the way while the tail of the timeline closes up
          cutRange(p, c.start + dur, old, c.trackId);
        }
      }
      c.duration = dur;
      checkClip(p, c);
      for (const s of sound) {
        const n: Clip = { ...s.first, start: c.start, duration: c.duration, srcIn: s.src, speed };
        if (n.keyframes) for (const k of Object.values(n.keyframes)) for (const x of k) x.f = Math.round(x.f * ratio);
        stretch(n, ratio);
        delete n.ramp;
        p.clips.push(n);
        checkClip(p, n);
        if (!op.ripple) overwrite(p, [n]);
      }
      if (!op.ripple) overwrite(p, [c]);
      return [c.id];
    }
    case "ramp": {
      const c0 = unlocked(p, clip(p, op.id));
      if (!isMedia(c0)) fail("Only video and audio clips have a speed");
      const old = rampSlices(p, c0), first = old[0], last = old.at(-1)!, start = first.start, end = clipEnd(last);
      const src = first.srcIn, span = sourceTime(last, end, p.fps) - src;
      const pts = op.points.map((x) => ({ at: Math.min(1, Math.max(0, x.at)), speed: Math.min(6, Math.max(0.2, x.speed)) })).sort((a, b) => a.at - b.at);
      if (pts.some((x) => !Number.isFinite(x.at) || !Number.isFinite(x.speed))) fail("A speed ramp needs numbers");
      // Steps of constant speed: fine enough to look smooth, and every part of the editor already understands them.
      // They are cut on whole frames, evenly in time, so rounding never makes the speed wobble.
      const N = 1000, time = [0]; // seconds on the timeline at each thousandth of the footage
      for (let i = 1; i <= N; i++) time.push(time[i - 1] + span / N / (pts.length ? rampAt(pts, (i - 0.5) / N) : 1));
      const at = Math.max(1, Math.round(time[N] * p.fps)), n = pts.length ? Math.max(1, Math.min(24, Math.floor(at / 4))) : 1;
      const footage = (f: number) => { if (f >= at) return span; const t = (f / at) * time[N], i = Math.max(1, time.findIndex((x) => x > t)); return ((i - 1 + (t - time[i - 1]) / (time[i] - time[i - 1])) / N) * span; };
      const parts: { src: number; len: number; at: number; dur: number }[] = [];
      for (let i = 0; i < n; i++) {
        const f = Math.round((i / n) * at), g = Math.round(((i + 1) / n) * at), len = footage(g) - footage(f), was = parts.at(-1);
        if (was && Math.abs(was.len / was.dur - len / (g - f)) * p.fps < 0.005) { was.len += len; was.dur += g - f; } else parts.push({ src: src + footage(f), len, at: f, dur: g - f });
      }
      // Keyframes stay on the moment of footage they were set on.
      const place = (f: number) => {
        const o = old.findLast((x) => x.start - start <= f) ?? first, s = sourceTime(o, start + f, p.fps), n = parts.findLast((x) => x.src <= s + 1e-6) ?? parts[0];
        return Math.round(n.at + ((s - n.src) / n.len) * n.dur);
      };
      const keys = first.keyframes && Object.fromEntries(Object.entries(first.keyframes).map(([k, v]) => [k, v!.map((x) => ({ ...x, f: place(x.f) }))])) as Clip["keyframes"];
      const mine = new Set(old.map((x) => x.id)), id = parts.length > 1 ? uid("r") : undefined;
      const sound = takeSound(p, first, start, end); // detached sound gets the same ramp
      p.clips = p.clips.filter((x) => !mine.has(x.id));
      if (op.ripple && at > end - start) insertGap(p, end, at - (end - start), undefined, first.trackId);
      if (op.ripple && at < end - start) cutRange(p, start + at, end, first.trackId);
      const slice = (first: Clip, from: number, keys: Clip["keyframes"], last: Clip, id?: string) => parts.map((x, i): Clip => {
        const n: Clip = { ...structuredClone(first), id: i ? uid("c") : first.id, start: start + x.at, duration: x.dur, srcIn: from + x.src - src, speed: (x.len * p.fps) / x.dur, fadeIn: i ? 0 : first.fadeIn, fadeOut: i === parts.length - 1 ? last.fadeOut : 0, keyframes: structuredClone(keys) };
        shiftKeyframes(n, x.at);
        if (i) { delete n.transition; delete n.transitionFrames; delete n.alone; }
        if (i === parts.length - 1 && last.out) { n.out = last.out; n.outFrames = last.outFrames; } else { delete n.out; delete n.outFrames; }
        if (id) { n.ramp = id; n.groupId = first.ramp || !first.groupId ? id : first.groupId; } else { delete n.ramp; if (n.groupId === first.ramp) delete n.groupId; }
        if (!n.keyframes) delete n.keyframes;
        return n;
      });
      const place2 = (k: Clip["keyframes"]) => k && Object.fromEntries(Object.entries(k).map(([n, v]) => [n, v!.map((x) => ({ ...x, f: place(x.f) }))])) as Clip["keyframes"];
      const made = slice(first, src, keys, last, id), shown = made.length;
      for (const s of sound) made.push(...slice({ ...s.first, ...(made[0].groupId ? { groupId: made[0].groupId } : {}) }, s.src, place2(s.first.keyframes), s.first, id && uid("r")));
      if (!id) for (const m of made.slice(shown)) if (m.groupId === first.ramp) delete m.groupId;
      p.clips.push(...made);
      const lengths = made.map((x) => x.duration);
      made.forEach((x, i) => { checkClip(p, x); x.duration = lengths[i]; });
      if (!op.ripple) overwrite(p, made);
      return made.slice(0, shown).map((x) => x.id);
    }
    case "slide": {
      const c = unlocked(p, clip(p, op.id)), on = p.clips.filter((x) => x.trackId === c.trackId), l = on.find((x) => clipEnd(x) === c.start), r = on.find((x) => x.start === clipEnd(c));
      if (!l || !r) return fail("Sliding needs a clip on both sides");
      const back = hasSource(r) ? Math.floor((r.srcIn / r.speed) * p.fps + 0.02) : Infinity;
      const d = Math.max(1 - l.duration, -back, Math.min(int(op.delta), r.duration - 1, maxDuration(p, l) - l.duration));
      const sound = mates(p, [c.id]).map((id) => clip(p, id)).filter((x) => x !== c && !track(p, x.trackId).locked && drift(p, x) === 0 && x.start + d >= 0);
      l.duration += d;
      c.start += d;
      trimHead(p, r, r.start + d);
      for (const x of sound) { x.start += d; overwrite(p, [x]); }
      for (const x of [l, c, r]) checkClip(p, x);
      return [c.id];
    }
    case "replace": {
      const c = unlocked(p, clip(p, op.id)), a = p.assets.find((x) => x.id === op.assetId) ?? fail("No such media");
      if (!c.assetId && c.kind !== "nest") fail("Only footage, pictures and sound can be replaced");
      if (c.kind === "audio" ? !a.hasAudio : a.kind === "audio") fail(c.kind === "audio" ? `${a.name} has no sound` : `${a.name} has no picture`);
      const old = rampSlices(p, c), base = old[0].srcIn, from = op.srcIn ?? 0;
      for (const x of old) {
        if (a.kind !== "image" && from + x.srcIn - base >= a.duration - 0.001) { p.clips = p.clips.filter((y) => y !== x); continue; }
        Object.assign(x, { assetId: a.id, name: a.name, kind: c.kind === "audio" ? "audio" : a.kind, srcIn: a.kind === "image" ? 0 : from + x.srcIn - base });
        for (const k of ["angles", "link", "nest"] as const) delete x[k];
        if (a.kind === "image") x.speed = 1;
        checkClip(p, x);
      }
      return old.map((x) => x.id);
    }
    case "link": {
      const cs = op.ids.map((id) => unlocked(p, clip(p, id)));
      if (!op.on) { const ls = new Set(cs.map((c) => c.link)); for (const c of p.clips) if (c.link && ls.has(c.link)) delete c.link; return op.ids; }
      if (!cs.some((c) => c.kind === "video") || !cs.some((c) => c.kind === "audio")) fail("Select a video clip and its sound to link them");
      const l = uid("l");
      for (const c of cs) if (isMedia(c)) c.link = l;
      return op.ids;
    }
    case "makeRoom": {
      const at = Math.max(0, int(op.at)), len = Math.max(0, int(op.len));
      if (track(p, op.trackId).locked) fail(`Track ${op.trackId} is locked`);
      for (const c of [...p.clips]) if (c.trackId === op.trackId) splitAt(p, c, at);
      if (op.trackId === mainTrack(p)) insertGap(p, at, len, undefined, op.trackId); else pushAside(p, op.trackId, at, len);
      return [];
    }
    case "nest": {
      const ids = new Set(op.ids), cs = op.ids.map((id) => unlocked(p, clip(p, id))), rows = p.tracks.filter((t) => cs.some((c) => c.trackId === t.id)), host = rows.find((t) => t.kind === "visual");
      if (!cs.length) return [];
      if (!host) return fail("Nesting needs at least one clip with a picture");
      const s = Math.min(...cs.map((c) => c.start)), e = Math.max(...cs.map(clipEnd));
      if (p.clips.some((c) => c.trackId === host.id && !ids.has(c.id) && c.start < e && clipEnd(c) > s)) fail("Another clip is in between. Select it too, or move it away first");
      const first = cs.find((c) => c.trackId === host.id && c.start === s);
      const n = { id: uid("c"), kind: "nest", trackId: host.id, name: op.name || "Nested clip", start: s, duration: e - s,
        // what happened between the first clip and the one before it now happens to the whole
        ...(first?.transition ? { transition: first.transition, transitionFrames: first.transitionFrames, alone: first.alone } : {}),
        // the host track keeps its own volume and visibility outside
        nest: { tracks: rows.map(({ solo: _s, locked: _l, ...t }) => (t.id === host.id ? { id: t.id, name: t.name, kind: t.kind, sync: t.sync } : { ...t })), clips: cs.map((c) => ({ ...structuredClone(c), start: c.start - s })).sort((a, b) => a.start - b.start) } } as Partial<Clip> & Pick<Clip, "kind" | "start" | "duration">;
      for (const c of n.nest!.clips) if (c.id === first?.id) { delete c.transition; delete c.transitionFrames; delete c.alone; }
      p.clips = p.clips.filter((c) => !ids.has(c.id));
      p.clips.push(makeClip(p, n));
      return [n.id!];
    }
    case "unnest": {
      const c = unlocked(p, clip(p, op.id));
      if (!c.nest) return fail("This is not a nested clip");
      p.clips = p.clips.filter((x) => x !== c);
      const out: string[] = [], from = Math.round(c.srcIn * p.fps), to = from + c.duration, q = inner(p, { ...c, nest: structuredClone(c.nest) });
      const parts = q.clips.filter((x) => x.start < to && clipEnd(x) > from);
      for (const x of parts) { if (clipEnd(x) > to) x.duration = to - x.start; if (x.start < from) trimHead(q, x, from); x.start += c.start - from; if (p.clips.some((y) => y.id === x.id)) x.id = uid("c"); }
      for (const t of c.nest.tracks) {
        const mine = parts.filter((x) => x.trackId === t.id);
        if (!mine.length) continue;
        const free = (id: string) => p.tracks.some((y) => y.id === id && y.kind === t.kind && !y.locked) && !p.clips.some((y) => y.trackId === id && mine.some((m) => y.start < clipEnd(m) && clipEnd(y) > m.start));
        const id = t.id === c.nest.tracks.find((y) => y.kind === "visual")?.id && free(c.trackId) ? c.trackId : free(t.id) ? t.id : applyOne(p, { type: "addTrack", kind: t.kind, name: t.name })[0];
        for (const m of mine) { m.trackId = id; p.clips.push(m); out.push(m.id); }
      }
      return out;
    }
    case "inside": {
      const c = unlocked(p, clip(p, op.id));
      if (!c.nest) return fail("This is not a nested clip");
      const q = inner(p, c), whole = Math.round(c.srcIn * p.fps) + c.duration >= nestLength(c), ids: string[] = [];
      for (const o of op.ops) {
        if (["project", "range", "marker", "editMarker", "deleteAsset", "assetRole", "mark", "unmark", "shot", "card", "font"].includes(o.type)) fail("Do this on the main timeline");
        ids.push(...applyOne(q, o));
      }
      c.nest = { tracks: q.tracks, clips: q.clips.sort((a, b) => a.start - b.start) };
      if (!c.nest.clips.length) fail("A nested clip cannot be empty");
      // It follows the length of what is inside, as long as it was shown to its end.
      const end = clipEnd(c), len = Math.max(1, nestLength(c) - Math.round(c.srcIn * p.fps));
      if (len < c.duration) cutRange(p, c.start + len, end, c.trackId);
      else if (whole && len > c.duration) { insertGap(p, end, len - c.duration, c.id, c.trackId); c.duration = len; }
      checkClip(p, c);
      return ids;
    }
    case "multicam": {
      const c = unlocked(p, clip(p, op.id));
      if (c.kind !== "video") fail("Multicam needs video clips");
      const seen = new Set(op.angles.map((a) => a.assetId));
      if (op.angles.length < 2 || seen.size !== op.angles.length || !seen.has(c.assetId!)) fail("Multicam needs two or more different videos");
      for (const a of op.angles) {
        if (!Number.isFinite(a.at)) fail("A camera has no position in time");
        if (p.assets.find((x) => x.id === a.assetId)?.kind !== "video") fail("Multicam needs video clips");
      }
      for (const id of op.remove) if (id !== c.id) unlocked(p, clip(p, id));
      p.clips = p.clips.filter((x) => x.id === c.id || !op.remove.includes(x.id));
      c.angles = structuredClone(op.angles);
      // One camera gives the sound throughout, so cuts are not heard.
      if (p.assets.find((x) => x.id === c.assetId)?.hasAudio && c.volume > 0) applyOne(p, { type: "detachAudio", id: c.id });
      return [c.id];
    }
    case "angle": {
      let c = unlocked(p, clip(p, op.id));
      const now = c.angles?.find((a) => a.assetId === c.assetId), next = c.angles?.find((a) => a.assetId === op.assetId), a = p.assets.find((x) => x.id === op.assetId);
      if (!now || !next || !a) return fail("This clip has no such camera");
      if (now === next) return [c.id];
      const f = Math.max(c.start, Math.min(clipEnd(c) - 1, int(op.frame))), src = sourceTime(c, f, p.fps) - now.at + next.at;
      if (src < -0.001 || src >= a.duration - c.speed / p.fps) fail(`${a.name} was not recording at this moment`);
      if (f > c.start) c = splitAt(p, c, f)!;
      const room = Math.floor(((a.duration - src) / c.speed) * p.fps + 0.02);
      if (room < c.duration) splitAt(p, c, c.start + room); // that camera stops early: the old one takes over again
      c.assetId = a.id;
      c.name = a.name;
      c.srcIn = Math.max(0, src);
      checkClip(p, c);
      return [c.id];
    }
    case "closeGaps": {
      if (track(p, op.trackId).locked) fail("Track is locked");
      let at = 0;
      for (;;) {
        const next = p.clips.filter((c) => c.trackId === op.trackId && c.start >= at).sort((a, b) => a.start - b.start)[0];
        if (!next) break;
        if (next.start > at) cutRange(p, at, next.start, op.trackId);
        const moved = p.clips.find((c) => c.trackId === op.trackId && c.start === at);
        if (!moved) break;
        at = clipEnd(moved);
      }
      return [];
    }
    case "detachAudio": {
      const c = unlocked(p, clip(p, op.id));
      const a = p.assets.find((x) => x.id === c.assetId);
      if (c.kind !== "video" || !a?.hasAudio) fail("This clip has no audio to detach");
      const free = p.tracks.find((t) => t.kind === "audio" && !t.locked && t.sync &&
        !p.clips.some((x) => x.trackId === t.id && x.start < clipEnd(c) && clipEnd(x) > c.start));
      const trackId = free?.id ?? applyOne(p, { type: "addTrack", kind: "audio" })[0];
      const kf = c.keyframes?.volume;
      c.link ??= uid("l");
      const n = makeClip(p, {
        link: c.link, kind: "audio", assetId: c.assetId, start: c.start, duration: c.duration, srcIn: c.srcIn, speed: c.speed,
        volume: c.volume, trackId, keyframes: kf ? { volume: structuredClone(kf) } : undefined, fadeIn: c.fadeIn, fadeOut: c.fadeOut, dubbed: c.dubbed,
      });
      p.clips.push(n);
      c.volume = 0;
      delete c.dubbed;
      if (c.keyframes) delete c.keyframes.volume;
      return [n.id];
    }
    case "track": {
      const { id: _i, kind: _k, ...patch } = op.patch;
      Object.assign(track(p, op.id), patch);
      return [];
    }
    case "addTrack": {
      const pre = op.kind === "audio" ? "A" : "V";
      let n = 1;
      while (p.tracks.some((t) => t.id === pre + n)) n++;
      const tid = op.id && !p.tracks.some((t) => t.id === op.id) ? op.id : pre + n;
      p.tracks.push({ id: tid, name: op.name ?? (op.kind === "audio" ? "Audio " : "Layer ") + n, kind: op.kind, sync: true });
      return [tid];
    }
    case "deleteTrack": {
      const t = track(p, op.id);
      if (t.locked) fail("Track is locked");
      if (t.id === mainTrack(p)) fail("The main track has to stay");
      if (p.tracks.filter((x) => x.kind === t.kind).length < 2) fail("The last track of its kind has to stay");
      p.tracks = p.tracks.filter((t) => t.id !== op.id);
      p.clips = p.clips.filter((c) => c.trackId !== op.id);
      return [];
    }
    case "sheet": {
      const now = p.sheet ?? { id: "main", name: "Main" }, others = p.sheets ?? [], name = (op.name ?? "").trim().slice(0, 40), put = (): Sheet => ({ ...now, tracks: p.tracks, clips: p.clips, width: p.width, height: p.height, fps: p.fps, ...(p.markers ? { markers: p.markers } : {}) });
      const one = () => others.find((s) => s.id === op.id) ?? fail("No such timeline");
      if (op.do === "add") {
        if (others.length >= 11) fail("A project holds up to 12 timelines");
        if (op.id === now.id || others.some((s) => s.id === op.id)) fail("That timeline exists already");
        const old = structuredClone(put());
        p.sheets = [...others, old]; p.sheet = { id: op.id, name: name || `Timeline ${others.length + 2}` };
        if (op.empty) { p.clips = []; delete p.markers; }
        // Links by id must stay inside one timeline, so the clips of the new one get names of their own.
        const ids = new Map(p.clips.map((c) => [c.id, uid("c")])), groups = new Map<string, string>(), g = (x?: string) => (x === undefined ? undefined : groups.get(x) ?? (groups.set(x, uid("g")), groups.get(x)!));
        for (const c of p.clips) { c.id = ids.get(c.id)!; if (c.groupId) c.groupId = g(c.groupId); if (c.link) c.link = g(c.link); if (c.ramp) c.ramp = g(c.ramp); }
        for (const k of ["width", "height"] as const) if (op[k] !== undefined) p[k] = Math.max(16, Math.min(7680, Math.round(int(op[k]!, k) / 2) * 2));
        if (old.width !== p.width || old.height !== p.height) for (const c of p.clips) refit(c, p.width / old.width, p.height / old.height, Math.min(p.width, p.height) / Math.min(old.width, old.height));
        p.inPoint = null; p.outPoint = null;
        return p.clips.map((c) => c.id);
      }
      if (op.do === "rename") { if (!name) fail("Give it a name"); if (op.id === now.id) p.sheet = { ...now, name }; else p.sheets = others.map((s) => (s.id === op.id ? { ...s, name } : s)); return []; }
      if (op.do === "remove") { one(); p.sheets = others.filter((s) => s.id !== op.id); if (!p.sheets.length) delete p.sheets; return []; }
      const to = one();
      p.sheets = others.map((s) => (s.id === op.id ? put() : s));
      Object.assign(p, { tracks: to.tracks, clips: to.clips, width: to.width, height: to.height, fps: to.fps, sheet: { id: to.id, name: to.name }, inPoint: null, outPoint: null });
      if (to.markers) p.markers = to.markers; else delete p.markers;
      // media may have gone while this one waited
      p.clips = p.clips.filter((c) => !c.assetId || p.assets.some((a) => a.id === c.assetId));
      for (const c of p.clips) checkClip(p, c);
      return [];
    }
    case "project": {
      const { fps, width, height, name } = op.patch;
      if (name) p.name = name;
      if (op.patch.templates) { const t = [...new Set(op.patch.templates.filter((x) => typeof x === "string" && /^[\w-]{1,64}$/.test(x)))].slice(0, 3); if (t.length) p.templates = t; else delete p.templates; }
      if (op.patch.terms) { p.terms = [...new Set(op.patch.terms.map((x) => String(x).trim().slice(0, 60)).filter(Boolean))].slice(0, 200); if (!p.terms.length) delete p.terms; }
      if (op.patch.brand !== undefined) { if (op.patch.brand) p.brand = String(op.patch.brand).slice(0, 40); else delete p.brand; }
      for (const [k, v] of [["width", width], ["height", height]] as const)
        if (v !== undefined) p[k] = Math.max(16, Math.min(7680, Math.round(int(v, k) / 2) * 2));
      if (fps !== undefined && fps !== p.fps) {
        if (!(fps >= 1 && fps <= 120)) fail("fps must be between 1 and 120");
        const r = fps / p.fps;
        if (p.marks) p.marks = p.marks.map((m) => ({ ...m, from: Math.round(m.from * r), to: Math.round(m.to * r) }));
        for (const c of allClips(p.clips)) {
          const e = Math.round(clipEnd(c) * r);
          c.start = Math.round(c.start * r);
          c.duration = Math.max(1, e - c.start);
          c.fadeIn = Math.round(c.fadeIn * r);
          c.fadeOut = Math.round(c.fadeOut * r);
          if (c.nest && c.transitionFrames) c.transitionFrames = Math.round(c.transitionFrames * r);
          if (c.keyframes) for (const k of Object.values(c.keyframes)) for (const x of k) x.f = Math.round(x.f * r);
          stretch(c, r);
        }
        for (const m of p.markers ?? []) m.frame = Math.round(m.frame * r);
        if (p.inPoint != null) p.inPoint = Math.round(p.inPoint * r);
        if (p.outPoint != null) p.outPoint = Math.round(p.outPoint * r);
        p.fps = fps;
        p.clips.forEach((c) => checkClip(p, c));
      }
      return [];
    }
    case "word": {
      const w = p.assets.find((a) => a.id === op.assetId)?.transcript?.words[op.index] ?? fail("No such word");
      w.t = op.text;
      return [];
    }
    case "speakers": {
      const a = p.assets.find((x) => x.id === op.assetId), ws = a?.transcript?.words;
      if (!a || !ws) return fail("That file has no transcript");
      if (op.names) a.speakers = op.names.slice(0, 12).map((s, i) => ({ name: String(s.name ?? "").trim().slice(0, 40) || `Speaker ${i + 1}`, ...(/^#[0-9a-f]{6}$/i.test(s.color ?? "") ? { color: s.color } : {}) }));
      for (const [from, to, who] of op.who ?? []) {
        if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to >= ws.length || to < from) fail("No such words");
        if (who !== null && !a.speakers?.[who]) fail("No such speaker");
        for (let i = from; i <= to; i++) if (who === null) delete ws[i].who; else ws[i].who = who;
      }
      return [];
    }
    case "mark": {
      const m = op.mark;
      if (!m.id || !Number.isFinite(m.from) || !Number.isFinite(m.to)) fail("A mark needs a time");
      const clean: Mark = { ...m, text: String(m.text ?? "").slice(0, 4000), from: Math.max(0, int(Math.min(m.from, m.to))), to: Math.max(0, int(Math.max(m.from, m.to))) };
      p.marks = p.marks?.some((x) => x.id === m.id) ? p.marks.map((x) => (x.id === m.id ? clean : x)) : [...(p.marks ?? []), clean].slice(-300);
      return [];
    }
    case "unmark": p.marks = (p.marks ?? []).filter((m) => !op.ids.includes(m.id)); return [];
    case "card": {
      const l = p.cards ?? [], i = l.findIndex((c) => c.id === op.id);
      if (op.patch === null) { p.cards = l.filter((c) => c.id !== op.id).map((c) => (c.to?.includes(op.id) ? tidyCard({ ...c, to: c.to.filter((x) => x !== op.id) }) : c)); if (!p.cards.length) delete p.cards; return []; }
      const c = tidyCard({ ...(l[i] ?? {}), ...op.patch, id: op.id } as Card);
      if (c.kind === "media" && !p.assets.some((a) => a.id === c.assetId)) fail("That file is not in this project");
      if (i < 0 && l.length >= MOST_CARDS) fail(`The board holds up to ${MOST_CARDS} cards`);
      p.cards = i < 0 ? [...l, c] : l.map((x, j) => (j === i ? c : x));
      return [];
    }
    case "shot": {
      const l = [...(p.board ?? [])], i = l.findIndex((s) => s.id === op.id);
      if (op.patch === null) { p.board = l.filter((s) => s.id !== op.id); return []; }
      const s: Shot = { ...(l[i] ?? { note: "", seconds: 3 }), ...(op.patch ?? {}), id: op.id };
      if (!(s.seconds > 0)) fail("A shot needs a length");
      if (i >= 0) l.splice(i, 1);
      l.splice(op.at === undefined ? (i >= 0 ? i : l.length) : Math.max(0, int(op.at)), 0, s);
      p.board = l.slice(0, 300);
      return [];
    }
    case "font": {
      const name = op.font?.name ?? op.name;
      p.fonts = [...(p.fonts ?? []).filter((f) => f.name !== name), ...(op.font ? [op.font] : [])];
      return [];
    }
    case "assetRole": {
      const a = p.assets.find((x) => x.id === op.id) ?? fail("No such media");
      if (op.role && [p.clips, ...(p.sheets ?? []).map((s) => s.clips)].some((l) => allClips(l).some((c) => c.assetId === op.id))) fail(`"${a.name}" is already used in the video. Take it off the timeline first.`);
      if (op.role) a.role = op.role; else { delete a.role; delete a.aim; }
      if (op.role && op.aim !== undefined) { if (op.aim && op.aim in AIMS) a.aim = op.aim; else delete a.aim; }
      return [];
    }
    case "deleteAsset": {
      p.assets = p.assets.filter((a) => a.id !== op.id);
      const drop = (cs: Clip[]): Clip[] => cs.filter((c) => {
        if (c.nest) c.nest.clips = drop(c.nest.clips);
        return c.assetId !== op.id && (!c.nest || c.nest.clips.length > 0);
      });
      p.clips = drop(p.clips);
      if (p.sheets) p.sheets = p.sheets.map((s) => ({ ...s, clips: drop(s.clips) }));
      if (p.cards) { const gone = new Set(p.cards.filter((c) => c.assetId === op.id).map((c) => c.id)); if (gone.size) p.cards = p.cards.filter((c) => !gone.has(c.id)).map((c) => (c.to?.some((x) => gone.has(x)) ? tidyCard({ ...c, to: c.to.filter((x) => !gone.has(x)) }) : c)); }
      for (const c of p.clips) if (c.nest) checkClip(p, c);
      for (const c of allClips(p.clips)) if (c.angles) { c.angles = c.angles.filter((a) => a.assetId !== op.id); if (c.angles.length < 2) delete c.angles; }
      return [];
    }
    default:
      return fail(`Unknown edit "${(op as { type: string }).type}"`);
  }
}

export const MEDIA_OPS = ["words", "word", "translate", "speakers", "assetRole", "deleteAsset", "inside"];
/** Apply edits to a copy. All of them succeed or none do. `quick` shares the media list with the
 *  original where no edit touches it: transcripts are long, and a drag does this on every move. */
export function applyOps(project: Project, ops: Op[], quick = false): { project: Project; ids: string[] } {
  const p = quick && !ops.some((o) => MEDIA_OPS.includes(o.type)) ? { ...structuredClone({ ...project, assets: [] }), assets: [...project.assets] } : structuredClone(project);
  const ids = ops.flatMap((op) => applyOne(p, op));
  p.clips.sort((a, b) => a.start - b.start);
  p.updatedAt = Date.now();
  return { project: p, ids };
}
/** Another shape of the frame: places keep their share of it, words and small pictures their size. */
function refit(c: Clip, kx: number, ky: number, size: number) {
  c.x = Math.round(c.x * kx); c.y = Math.round(c.y * ky);
  if (c.fontSize) c.fontSize = Math.round(c.fontSize * size);
  for (const [k, by] of [["x", kx], ["y", ky]] as const) if (c.keyframes?.[k]) c.keyframes[k] = c.keyframes[k]!.map((q) => ({ ...q, v: Math.round(q.v * by) }));
  delete c.panX; delete c.panY;
  if (c.keyframes) { delete c.keyframes.panX; delete c.keyframes.panY; if (!Object.keys(c.keyframes).length) delete c.keyframes; }
}
