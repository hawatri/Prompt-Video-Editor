// The free board: cards anywhere on a large surface, with arrows between them. Notes, headings, files.
import type { Shot } from "./board.ts";
import { type Project, mainTrack, uid } from "./model.ts";
import type { Op } from "./ops.ts";

export type Card = { id: string; kind: "note" | "title" | "media"; x: number; y: number; w: number; h: number; text?: string; assetId?: string; color?: string; to?: string[] };
export const CARD_COLORS = ["#ffe27a", "#ff9ccf", "#7cc7ff", "#7be0b0", "#c4a1ff", "#d9dbe0"];
export const MOST_CARDS = 500;
export const SIZES = { note: [200, 140], title: [360, 60], media: [280, 158] } as const;
const cards = (p: Project) => p.cards ?? [];

/** Repairs or refuses what a card holds. */
export function tidyCard(c: Card): Card {
  const n = (v: unknown, d: number, a: number, b: number) => (Number.isFinite(v) ? Math.min(b, Math.max(a, Math.round(v as number))) : d), kind = c.kind in SIZES ? c.kind : "note", [w, h] = SIZES[kind];
  return { id: c.id, kind, x: n(c.x, 0, -100000, 100000), y: n(c.y, 0, -100000, 100000), w: n(c.w, w, 60, 2000), h: n(c.h, h, 36, 2000), ...(c.text ? { text: String(c.text).slice(0, 4000) } : {}), ...(kind === "media" && c.assetId ? { assetId: c.assetId } : {}), ...(c.color && /^#[\da-f]{6}$/i.test(c.color) ? { color: c.color } : {}), ...(c.to?.length ? { to: [...new Set(c.to)].filter((x) => x !== c.id).slice(0, 40) } : {}) };
}
/** The order a person would read them in: along the arrows, else row by row. */
export function reading(l: Card[]): Card[] {
  const rows: Card[][] = [];
  for (const c of [...l].sort((a, b) => a.y - b.y || a.x - b.x)) { const r = rows.at(-1); if (r && c.y < r[0].y + r[0].h * 0.6) r.push(c); else rows.push([c]); }
  const plain = rows.flatMap((r) => r.sort((a, b) => a.x - b.x)), have = new Map(plain.map((c) => [c.id, c])), aimed = new Set(plain.flatMap((c) => c.to ?? [])), out: Card[] = [], seen = new Set<string>();
  const walk = (c: Card) => { if (seen.has(c.id)) return; seen.add(c.id); out.push(c); for (const n of plain) if (c.to?.includes(n.id) && have.has(n.id)) walk(n); };
  for (const c of plain) if (!aimed.has(c.id)) walk(c);
  for (const c of plain) walk(c); // arrows in a ring
  return out;
}
/** A free place for a new card: right of the lowest row, or under everything. */
export function freeSpot(p: Project, w: number, h: number): { x: number; y: number } {
  const l = cards(p);
  if (!l.length) return { x: 0, y: 0 };
  const hits = (x: number, y: number) => l.some((c) => x < c.x + c.w + 20 && x + w + 20 > c.x && y < c.y + c.h + 20 && y + h + 20 > c.y), left = Math.min(...l.map((c) => c.x)), last = l.at(-1)!;
  for (let x = last.x + last.w + 24; x < left + 1300; x += 60) if (!hits(x, last.y)) return { x, y: last.y };
  return { x: left, y: Math.max(...l.map((c) => c.y + c.h)) + 32 };
}
/** Line the cards up in rows, in reading order. */
export function lineUp(l: Card[], wide = 1400): Op[] {
  if (!l.length) return [];
  const x0 = Math.min(...l.map((c) => c.x)), y0 = Math.min(...l.map((c) => c.y)); let x = x0, y = y0, high = 0;
  return reading(l).map((c): Op => {
    if (x > x0 && (c.kind === "title" || x + c.w > x0 + wide)) { x = x0; y += high + 28; high = 0; }
    const op: Op = { type: "card", id: c.id, patch: { x, y } }; x += c.w + 24; high = Math.max(high, c.h);
    if (c.kind === "title") { x = x0; y += c.h + 16; high = 0; }
    return op;
  });
}
/** Cards as shots of the plan. A note joined to a file by an arrow describes that file; a note alone is a shot to film. */
export function toShots(p: Project, l: Card[]): { ops: Op[]; ids: string[]; music: string[] } {
  const all = reading(l), file = (c: Card) => p.assets.find((a) => a.id === c.assetId), about = (c: Card) => all.filter((n) => n.kind === "note" && n.text && (n.to?.includes(c.id) || c.to?.includes(n.id))), used = new Set(all.filter((c) => c.kind === "media").flatMap((c) => about(c).map((n) => n.id)));
  const ids: string[] = [], music: string[] = [], ops: Op[] = [];
  for (const c of all) {
    const a = c.kind === "media" ? file(c) : undefined;
    if (a?.kind === "audio") { music.push(a.id); continue; }
    if (a ? a.role === "reference" : c.kind !== "note" || !c.text?.trim() || used.has(c.id)) continue;
    const id = uid("s"), shot: Partial<Shot> = a ? { note: about(c).map((n) => n.text).join(" ").slice(0, 400) || a.name.replace(/\.\w+$/, ""), assetId: a.id, srcIn: 0, seconds: a.kind === "image" ? 3 : Math.max(0.2, Math.min(6, +a.duration.toFixed(2))) } : { note: c.text!.trim().slice(0, 400), seconds: 3 };
    ids.push(id); ops.push({ type: "shot", id, patch: shot });
  }
  return { ops, ids, music };
}
/** Songs of the board lie under the picture that was just added. */
export const underneath = (p: Project, music: string[], start: number, end: number): Op[] => (mainTrack(p) && end > start ? music.slice(0, 1).flatMap((id): Op[] => { const a = p.assets.find((x) => x.id === id && x.status === "ready"); return a ? [{ type: "add", clip: { id: uid("c"), kind: "audio", assetId: id, start, duration: Math.max(1, Math.min(end - start, Math.floor(a.duration * p.fps))), trackId: "A2", volume: 0.5 } }] : []; }) : []);
export const boardText = (p: Project): string[] => { const l = reading(cards(p)); return l.slice(0, 80).map((c) => `${c.id} ${c.kind} at ${c.x},${c.y}${c.assetId ? ` file ${c.assetId} "${p.assets.find((a) => a.id === c.assetId)?.name ?? "gone"}"` : ""}${c.text ? `: ${c.text.replace(/\s+/g, " ").slice(0, 200)}` : ""}${c.to?.length ? ` -> ${c.to.join(", ")}` : ""}`).concat(l.length > 80 ? [`and ${l.length - 80} more`] : []); };
