// The project document. Everything on the timeline is stored in whole frames;
// positions inside source media (srcIn) are in seconds, so a clip's content can
// be slipped by single milliseconds independently of the frame grid.

import type { From } from "./shorts.ts";
export type Word = { t: string; s: number; e: number; b?: boolean; who?: number }; // b: starts a new caption (from a subtitle file); who: place in the asset's speakers

/** A translated phrase: words `from` to `to` (exclusive) of the transcript, what they said, and where that was in seconds. See translate.ts. */
export type Segment = { from: number; to: number; src: string; t: string; s: number; e: number };

/** What a reference is for, when there are several. */
export const AIMS = { pace: "Pacing and cuts", look: "Colour and look", text: "Captions and titles", graphics: "Graphics", movement: "Transitions and movement", sound: "Music and sound" } as const;
export type Aim = keyof typeof AIMS;

export type Speaker = { name: string; color?: string };
export const SPEAKER_COLORS = ["#ffd23f", "#6fd3ff", "#ff9ccf", "#a6e86b", "#c4a1ff", "#ffa566"];
export const speakerName = (a: Asset | undefined, who: number) => a?.speakers?.[who]?.name || `Speaker ${who + 1}`;
export const speakerColor = (a: Asset | undefined, who: number) => a?.speakers?.[who]?.color ?? SPEAKER_COLORS[who % SPEAKER_COLORS.length];

export type Asset = {
  id: string;
  name: string;
  kind: "video" | "audio" | "image";
  file: string; // file name inside the project's media folder
  proxy?: string; // browser-friendly preview copy
  mini?: string; // much smaller copy, for clips shown small (photo walls, picture-in-picture)
  duration: number; // seconds (0 for images)
  width?: number;
  height?: number;
  fps?: number;
  hasAudio: boolean;
  status: "processing" | "ready" | "error";
  error?: string;
  transcript?: { language: string; words: Word[] };
  translations?: Record<string, Segment[]>; // by language code
  speakers?: Speaker[]; // the people heard in it; missing = nobody looked
  transcriptStatus?: "queued" | "running" | "done" | "error";
  beats?: number[]; // seconds
  bpm?: number;
  credit?: { creator: string; license: string; url: string }; // for sounds from the open library
  role?: "reference"; // shows agents the style to aim for; never placed in the video
  aim?: Aim; // what to take from this reference; missing means everything
  madeBy?: string; // e.g. "Reverse of talk.mp4"
  silences?: [number, number][]; // seconds
  people?: { from: number; to: number; file: string }[]; // masks of the people in it, by source seconds; no file = nobody there
};

export type TrackKind = "visual" | "audio";
export type Track = {
  id: string;
  name: string;
  kind: TrackKind;
  hidden?: boolean;
  muted?: boolean;
  locked?: boolean;
  solo?: boolean;
  volume?: number; // track fader, 1 = unchanged
  sync: boolean; // moves along when another track is ripple-edited
};

export type ClipKind = "video" | "audio" | "image" | "text" | "captions" | "motion" | "adjust" | "nest";
export type Ease = "linear" | "in" | "out" | "inOut" | "hold";
export type Keyframe = { f: number; v: number; ease?: Ease }; // f is relative to clip start
export const ANIMATABLE = ["x", "y", "scale", "rotation", "opacity", "volume", "brightness", "contrast", "saturation", "blur", "temperature", "tint", "hue", "vignette", "grain", "sharpen", "panX", "panY"] as const;
export type Animatable = (typeof ANIMATABLE)[number];

/** Value of an effect on clips that never touched it. */
export const NEUTRAL = { brightness: 1, contrast: 1, saturation: 1, blur: 0, temperature: 0, tint: 0, hue: 0, vignette: 0, grain: 0, sharpen: 0 } as const;

export const TEXT_ANIMATIONS = ["none", "fade", "rise", "pop", "words", "typewriter"] as const;
export const TEXT_STYLES = ["plain", "bold", "box", "lower-third"] as const;
export const TRANSITIONS = ["none", "dissolve", "slide", "slide up", "push", "wipe", "wipe up", "iris", "zoom", "blur", "spin", "flash", "dip to black", "glitch"] as const;
export const CAPTION_STYLES = ["clean", "highlight", "box", "single"] as const;
export const FONTS = ["Inter", "Poppins", "Anton", "Bebas Neue", "Playfair Display", "Caveat"] as const;

export type RGB = [number, number, number];
export const BLENDS = ["normal", "screen", "multiply", "overlay", "soft-light", "hard-light", "lighten", "darken", "color-dodge", "color-burn", "difference", "exclusion", "hue", "saturation", "color", "luminosity"] as const;
export type Marker = { id: string; frame: number; name: string; color: string };

/** One camera of a multicam clip: its source time is the shared clock plus `at` seconds. */
export type Angle = { assetId: string; at: number };

export type Clip = {
  id: string;
  trackId: string;
  kind: ClipKind;
  name: string;
  start: number; // frames
  duration: number; // frames
  assetId?: string;
  srcIn: number; // seconds
  speed: number;
  volume: number; // 0..2
  fadeIn: number; // frames
  fadeOut: number; // frames
  x: number; // px from centre
  y: number;
  scale: number;
  rotation: number;
  opacity: number;
  fit: "cover" | "contain";
  panX?: number; // which part of a covering picture is in frame, -1 left .. 1 right, 0 = middle; see framing.ts
  panY?: number; // -1 top .. 1 bottom
  transition?: string; // how this clip arrives over the one it touches on its left
  transitionFrames?: number;
  alone?: boolean; // the transition also plays when nothing touches this clip on its left
  out?: string; // how it leaves when nothing touches it on its right
  outFrames?: number;
  // picture effects; missing means neutral
  brightness?: number; // 1 = unchanged
  contrast?: number;
  saturation?: number; // 0 = grey
  blur?: number; // px at project resolution
  temperature?: number; // -1 cool .. 1 warm
  tint?: number; // -1 green .. 1 magenta
  hue?: number; // degrees
  vignette?: number; // 0..1
  grain?: number; // 0..1
  sharpen?: number; // 0..1
  lift?: RGB; // colour wheels: offset added to shadows / midtones / highlights per channel, 0 = neutral
  gamma?: RGB;
  gain?: RGB;
  chroma?: { key: "green" | "blue"; strength: number; soft: number };
  blend?: string;
  flipX?: boolean;
  flipY?: boolean;
  crop?: { l: number; t: number; r: number; b: number }; // fractions of the frame
  mask?: { shape: "ellipse" | "rectangle"; x: number; y: number; w: number; h: number; feather: number; round: number; invert: boolean }; // fractions; x, y from centre
  groupId?: string;
  ramp?: string; // slices of one speed ramp share this; see "ramp" in ops.ts
  link?: string; // a picture and the sound that was detached from it share this
  nest?: { tracks: Track[]; clips: Clip[] }; // kind "nest": a small timeline of its own, played as one clip
  angles?: Angle[]; // the cameras this clip can switch between
  disabled?: boolean;
  tag?: string; // colour label on the timeline
  behind?: boolean; // sits behind the people in the pictures under it, see person.ts
  outline?: number; // px, a sticker-like edge around text and cut-outs
  outlineColor?: string;
  look?: string; // see looks.ts
  lookStrength?: number; // 0..1
  keyframes?: Partial<Record<Animatable, Keyframe[]>>;
  // text + captions
  text?: string;
  color?: string;
  accent?: string;
  font?: string;
  fontSize?: number;
  textStyle?: string;
  animation?: string;
  wordsPerLine?: number;
  uppercase?: boolean;
  lang?: string; // captions: show this translation; missing = the words as spoken
  dubbed?: number; // the volume was multiplied by this to make room for a dubbed voice, see dub.ts
  speakerColors?: boolean; // captions: each speaker's words in their own colour
  // motion graphic: a Remotion component written by an agent
  code?: string;
  compiled?: string;
};

export type Project = {
  id: string;
  name: string;
  fps: number;
  width: number;
  height: number;
  assets: Asset[];
  tracks: Track[]; // first = bottom layer
  clips: Clip[];
  markers?: Marker[];
  inPoint?: number | null; // export range, frames
  outPoint?: number | null;
  templates?: string[]; // editing styles chosen for this project, see server/templates.ts
  still?: { of?: string }; // a thumbnail: one frame, made for the project `of`
  from?: From; // a short or another opening, made from the project named here; see shorts.ts
  updatedAt: number;
};

export const uid = (prefix: string) => prefix + "_" + Math.random().toString(36).slice(2, 8);

export const clipEnd = (c: Clip) => c.start + c.duration;
export const projectDuration = (p: Project) => Math.max(1, ...p.clips.map(clipEnd));
export const isMedia = (c: Clip) => c.kind === "video" || c.kind === "audio";
/** Clips that play from a place inside something, so trimming their start moves that place. */
export const hasSource = (c: Clip) => isMedia(c) || c.kind === "nest";
/** Every clip, those inside nested clips included. */
export const allClips = (cs: Clip[]): Clip[] => cs.flatMap((c) => (c.nest ? [c, ...allClips(c.nest.clips)] : [c]));
export const nestLength = (c: Clip) => Math.max(1, ...(c.nest?.clips ?? []).map(clipEnd));
/** The timeline inside a nested clip, as a project. */
export const inner = (p: Project, c: Clip): Project => ({ ...p, tracks: c.nest!.tracks, clips: c.nest!.clips, markers: [], inPoint: null, outPoint: null });
export const mainTrack = (p: Project) => (p.tracks.find((t) => t.id === "V1") ?? p.tracks.find((t) => t.kind === "visual"))?.id;
export const trackKindFor = (k: ClipKind): TrackKind => (k === "audio" ? "audio" : "visual");
/** Source position (seconds) shown at an absolute timeline frame. */
export const sourceTime = (c: Clip, frame: number, fps: number) => c.srcIn + ((frame - c.start) / fps) * c.speed;

export const newProject = (id: string, name: string, o: Partial<Project> = {}): Project => ({
  id, name, fps: 30, width: 1080, height: 1920, assets: [], clips: [], updatedAt: Date.now(),
  tracks: [
    { id: "V1", name: "Main", kind: "visual", sync: true },
    { id: "V2", name: "B-roll", kind: "visual", sync: true },
    { id: "V3", name: "Graphics", kind: "visual", sync: true },
    { id: "V4", name: "Captions", kind: "visual", sync: true },
    { id: "A1", name: "Voice / SFX", kind: "audio", sync: true },
    { id: "A2", name: "Music", kind: "audio", sync: false },
  ],
  ...o,
});

const applyEase = (t: number, e: Ease = "inOut") =>
  e === "hold" ? 0 : e === "linear" ? t : e === "in" ? t * t * t : e === "out" ? 1 - (1 - t) ** 3
    : t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;

/** Value of a property at a clip-relative frame. */
export function valueAt(c: Clip, prop: Animatable, f: number): number {
  const ks = c.keyframes?.[prop];
  if (!ks?.length) return c[prop] ?? NEUTRAL[prop as keyof typeof NEUTRAL] ?? 0;
  if (f <= ks[0].f) return ks[0].v;
  for (let i = 1; i < ks.length; i++) {
    if (f < ks[i].f) {
      const a = ks[i - 1], b = ks[i];
      return a.v + (b.v - a.v) * applyEase((f - a.f) / (b.f - a.f), b.ease);
    }
  }
  return ks[ks.length - 1].v;
}

/** Fade multiplier from fadeIn / fadeOut at a clip-relative frame. */
export function fadeAt(c: Clip, f: number): number {
  let m = 1;
  if (c.fadeIn > 0) m = Math.min(m, f / c.fadeIn);
  if (c.fadeOut > 0) m = Math.min(m, (c.duration - f) / c.fadeOut);
  return Math.max(0, Math.min(1, m));
}

/** Frames of the transition into `c`, limited by the source left over in the clip before it. */
export function transitionInto(p: Project, c: Clip): { prev: Clip; frames: number } | null {
  if (!c.transition || c.transition === "none" || !c.transitionFrames) return null;
  const prev = p.clips.find((x) => x.trackId === c.trackId && clipEnd(x) === c.start);
  if (!prev) return null;
  let room = Infinity;
  const a = p.assets.find((x) => x.id === prev.assetId);
  if (prev.kind === "nest") room = nestLength(prev) - Math.round(sourceTime(prev, clipEnd(prev), p.fps) * p.fps);
  if (isMedia(prev) && a) room = Math.floor(((a.duration - sourceTime(prev, clipEnd(prev), p.fps)) / prev.speed) * p.fps);
  const frames = Math.min(c.transitionFrames, c.duration, room);
  return frames >= 1 ? { prev, frames } : null;
}

/** Frames a clip takes to arrive from nothing and to leave into nothing. */
export function edges(p: Project, c: Clip): { enter: number; exit: number } {
  const real = (t?: string) => !!t && t !== "none", on = (f: (x: Clip) => boolean) => p.clips.some((x) => x.trackId === c.trackId && x.id !== c.id && f(x));
  const enter = c.alone && real(c.transition) && !on((x) => clipEnd(x) === c.start) ? Math.min(c.transitionFrames ?? 0, c.duration) : 0;
  return { enter, exit: real(c.out) && !on((x) => x.start === clipEnd(c)) ? Math.max(0, Math.min(c.outFrames ?? 0, c.duration - enter)) : 0 };
}

/** Is this track silent right now (muted, hidden, or another one is soloed)? */
export const trackSilent = (p: Project, t: Track) => !!t.muted || (t.kind === "visual" && !!t.hidden) || (!t.solo && p.tracks.some((x) => x.solo));
export const range = (p: Project): [number, number] => {
  const end = projectDuration(p), a = Math.max(0, Math.min(end - 1, p.inPoint ?? 0));
  return [a, Math.max(a + 1, Math.min(end, p.outPoint ?? end))];
};

/** Largest size a clip reaches, as a fraction of the frame. */
export const maxScale = (c: Clip) => (c.keyframes?.scale?.length ? Math.max(...c.keyframes.scale.map((k) => k.v)) : c.scale);

/** Which copy of the media to show. Previews use light copies. Exports use the original, except where the
 *  clip is so small on screen that the light copy already has more detail than is visible. */
export function copyFor(a: Asset, c: Clip, p: Project, quality: "proxy" | "source"): string {
  if (a.kind !== "video") return a.file;
  if (c.kind === "audio") return quality === "source" ? a.file : a.mini ?? a.proxy ?? a.file;
  const s = maxScale(c), px = Math.max(p.width, p.height) * s;
  if (quality === "source") return a.proxy && a.mini && px <= 560 ? a.proxy : a.file;
  return a.mini && s <= 0.45 ? a.mini : a.proxy ?? a.file;
}
