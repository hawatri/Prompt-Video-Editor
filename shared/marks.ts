// Pointing at things: a moment or a stretch, maybe a part of the picture, a clip or some words, and what to change there.
// Waiting marks are sent to the agents together. Comments stay in the project until somebody closes them.
import type { Project } from "./model.ts";
export type Box = { x: number; y: number; w: number; h: number }; // shares of the frame, from its top left
export type Mark = {
  id: string; kind: "change" | "comment"; text: string; at: number;
  from: number; to: number; // frames; the same for a single moment
  box?: Box; lines?: [number, number][][]; // drawn by hand, shares of the frame
  clip?: string; words?: string; cut?: boolean; // cut: take the stretch out
  role?: string; // the specialist it is for
  run?: string; done?: boolean; replies?: { by: "you" | "agent"; text: string; at: number }[];
};

const WHERE = (b: Box) => { const x = b.x + b.w / 2, y = b.y + b.h / 2; return `${y < 0.33 ? "top" : y > 0.67 ? "bottom" : "middle"} ${x < 0.33 ? "left" : x > 0.67 ? "right" : "centre"}`; };
/** The box around what was drawn. */
export function around(lines: [number, number][][]): Box {
  const p = lines.flat(), xs = p.map((q) => q[0]), ys = p.map((q) => q[1]), x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(0.01, Math.max(...xs) - x), h: Math.max(0.01, Math.max(...ys) - y) };
}
/** The marks in words, numbered, for a request. */
export function marksText(p: Project, marks: Mark[]): string {
  const s = (f: number) => `${(f / p.fps).toFixed(2)}s`;
  return marks.map((m, i) => {
    const c = m.clip && p.clips.find((x) => x.id === m.clip), when = m.to > m.from + 1 ? `${s(m.from)} to ${s(m.to)}` : `at ${s(m.from)}`;
    const where = m.box ? `, in the ${WHERE(m.box)} of the picture (x ${Math.round(m.box.x * p.width)} to ${Math.round((m.box.x + m.box.w) * p.width)}, y ${Math.round(m.box.y * p.height)} to ${Math.round((m.box.y + m.box.h) * p.height)} px from the top left${m.lines ? "; drawn by hand" : ""})` : "";
    return `${i + 1}. [${m.id}] ${when}${where}${c ? `, clip ${c.id} "${(c.text || c.name).slice(0, 40)}"` : ""}${m.words ? `, where “${m.words.slice(0, 160)}” is said` : ""}: ${m.cut ? "cut this out" : m.text}`;
  }).join("\n");
}
