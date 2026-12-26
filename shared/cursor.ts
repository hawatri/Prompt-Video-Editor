import { type Clip, type Project, clipEnd, sourceTime } from "./model.ts";
import { GRADES } from "./looks.ts";
import type { Op } from "./ops.ts";

/** Something on screen an agent's cursor can point at. */
export type Target =
  | { kind: "clip"; id: string; edge?: "start" | "end"; frame?: number }
  | { kind: "frame"; frame: number; track?: string }
  | { kind: "source"; media: string; t: number } // a moment in imported footage
  | { kind: "card"; id: string } // on the free board
  | { kind: "preview" }
  | { kind: "chat" };
export type Step = { target: Target; label: string };

export const CURSOR_COLORS = ["#ffe27a", "#c4a1ff", "#7be0b0", "#7cc7ff", "#ff9ccf", "#c9f26b", "#ffb37a", "#8fe3e8", "#e3b6ff", "#f2f2f2"];

/** Where the cursor goes to perform an edit, and what the tag says while it does. */
export function stepFor(p: Project, op: Op): Step {
  const track = (id: string) => p.clips.find((c) => c.id === id)?.trackId;
  switch (op.type) {
    case "add": return { target: { kind: "frame", frame: op.clip.start, track: op.clip.trackId ?? (op.clip.kind === "captions" ? "V4" : op.clip.kind === "text" || op.clip.kind === "motion" ? "V3" : op.clip.kind === "audio" ? "A1" : "V1") }, label: "Placing" };
    case "trim": return { target: { kind: "clip", id: op.id, edge: op.edge }, label: "Trimming" };
    case "roll": return { target: { kind: "clip", id: op.rightId, edge: "start" }, label: "Moving a cut" };
    case "split": return { target: { kind: "clip", id: op.ids[0], frame: op.frame }, label: "Splitting" };
    case "move": return { target: { kind: "clip", id: op.ids[0] }, label: "Moving" };
    case "insertMove": return { target: { kind: "clip", id: op.ids[0] }, label: "Reordering" };
    case "ramp": return { target: { kind: "clip", id: op.id }, label: "Ramping the speed" };
    case "slide": return { target: { kind: "clip", id: op.id }, label: "Sliding" };
    case "replace": return { target: { kind: "clip", id: op.id }, label: "Swapping footage" };
    case "link": return { target: { kind: "clip", id: op.ids[0] }, label: op.on ? "Linking sound" : "Unlinking sound" };
    case "makeRoom": return { target: { kind: "frame", frame: op.at, track: op.trackId }, label: "Making room" };
    case "nest": return { target: { kind: "clip", id: op.ids[0] }, label: "Nesting" };
    case "unnest": case "inside": return { target: { kind: "clip", id: op.id }, label: op.type === "inside" ? "Editing inside" : "Unnesting" };
    case "multicam": return { target: { kind: "clip", id: op.id }, label: "Lining up cameras" };
    case "angle": return { target: { kind: "clip", id: op.id, frame: op.frame }, label: "Switching camera" };
    case "delete": return { target: { kind: "clip", id: op.ids[0] }, label: "Removing" };
    case "speed": return { target: { kind: "clip", id: op.id }, label: "Changing speed" };
    case "detachAudio": return { target: { kind: "clip", id: op.id }, label: "Detaching audio" };
    case "updateMany": return { target: { kind: "clip", id: op.ids[0] }, label: "Grading" };
    case "update": return { target: { kind: "clip", id: op.id }, label: op.patch.look !== undefined || GRADES.some((e) => op.patch[e] !== undefined || op.patch.keyframes?.[e as never]) ? "Grading" : op.patch.keyframes ? "Animating" : op.patch.srcIn !== undefined ? "Slipping" : "Adjusting" };
    case "cutRange": return { target: { kind: "frame", frame: op.from, track: track(p.clips.find((c) => c.trackId === "V1")?.id ?? "") }, label: "Cutting" };
    case "closeGaps": return { target: { kind: "frame", frame: 0, track: op.trackId }, label: "Closing gaps" };
    case "track": case "deleteTrack": return { target: { kind: "frame", frame: 0, track: op.id }, label: "Changing a track" };
    case "group": case "ungroup": return { target: { kind: "clip", id: op.ids[0] }, label: op.type === "group" ? "Grouping" : "Ungrouping" };
    case "translate": return { target: { kind: "source", media: op.assetId, t: 0 }, label: "Translating" };
    case "marker": return { target: { kind: "frame", frame: op.frame }, label: "Adding a marker" };
    case "sheet": return { target: { kind: "frame", frame: 0, track: "V1" }, label: op.do === "open" ? "Opening another timeline" : "Another timeline" };
    case "timeline": return { target: { kind: "frame", frame: 0, track: "V1" }, label: "Bringing in a version" };
    case "speakers": return { target: { kind: "source", media: op.assetId, t: 0 }, label: "Naming who speaks" };
    case "mark": return { target: { kind: "frame", frame: op.mark.from }, label: "Answering a comment" };
    case "card": return { target: { kind: "card", id: op.id }, label: op.patch ? "Working on the board" : "Clearing the board" };
    case "unmark": case "shot": return { target: { kind: "preview" }, label: op.type === "shot" ? "Planning a shot" : "Closing a comment" };
    case "font": return { target: { kind: "preview" }, label: "Adding a font" };
    case "project": return { target: { kind: "preview" }, label: "Changing the format" };
    default: return { target: { kind: "chat" }, label: "Editing" };
  }
}

/** The clip showing a moment of source footage, if it is in the current cut. */
export const clipShowing = (p: Project, media: string, t: number): Clip | undefined =>
  p.clips.find((c) => c.assetId === media && t >= c.srcIn && t < sourceTime(c, clipEnd(c), p.fps));
