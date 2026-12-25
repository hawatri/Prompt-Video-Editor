// Undo steps as small differences, so they can be kept on disk: a step says how to get from the state after it
// to the state before it. Unchanged clips and media are the same objects in all states, which makes this quick.
import type { Asset, Clip, Project, Word } from "./model.ts";

/** Equal in content; a key that is missing and one that is undefined count as the same, as in JSON. */
export function same(a: any, b: any): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false; return true; }
  for (const k in a) if (!same(a[k], b[k])) return false;
  for (const k in b) if (a[k] === undefined && b[k] !== undefined) return false;
  return true;
}
/** Give everything that did not change its old object back. Says which clips did. */
export function share(old: Project, now: Project, media: boolean): { project: Project; ids: string[] } {
  const was = new Map(old.clips.map((c) => [c.id, c])), files = new Map(old.assets.map((a) => [a.id, a])), ids: string[] = [];
  const clips = now.clips.map((c) => { const o = was.get(c.id); if (o && same(o, c)) return o; ids.push(c.id); return c; });
  return { project: { ...now, clips, ...(media ? { assets: now.assets.map((a) => { const o = files.get(a.id); return o && same(o, a) ? o : a; }) } : {}) }, ids };
}

type Thing = { id: string };
type List<T> = { set?: T[]; gone?: string[]; order?: string[] };
type AssetStep = Partial<Asset> & Thing & { drop?: string[]; fix?: { language: string; words: [number, Word][] } };
export type Delta = { rest?: Record<string, unknown>; drop?: string[]; clips?: List<Clip>; assets?: List<AssetStep> };

function list<T extends Thing, S extends Thing>(from: T[], to: T[], how: (a: T | undefined, b: T) => S, sorted: (l: T[]) => T[]): List<S> | undefined {
  if (from === to) return;
  const was = new Map(from.map((x) => [x.id, x])), left = new Set(to.map((x) => x.id)), out: List<S> = {};
  const set = to.filter((x) => was.get(x.id) !== x), gone = from.filter((x) => !left.has(x.id)).map((x) => x.id);
  if (set.length) out.set = set.map((x) => how(was.get(x.id), x));
  if (gone.length) out.gone = gone;
  const got = sorted(merge(from, set, gone));
  if (got.some((x, i) => x.id !== to[i]?.id)) out.order = to.map((x) => x.id);
  return Object.keys(out).length ? out : undefined;
}
function merge<T extends Thing>(from: T[], set: T[], gone: string[]): T[] {
  const next = new Map(set.map((x) => [x.id, x])), out: Set<string> = new Set(gone), l = from.filter((x) => !out.has(x.id)).map((x) => { const n = next.get(x.id); next.delete(x.id); return n ?? x; });
  return [...l, ...next.values()];
}
const byStart = (l: Clip[]) => [...l].sort((a, b) => a.start - b.start), asIs = <T,>(l: T[]) => l;

/** Only the facts of a media file that differ, and only the words that do: transcripts are long. */
function assetStep(a: Asset | undefined, b: Asset): AssetStep {
  if (!a) return b;
  const out: any = { id: b.id }, drop = Object.keys(a).filter((k) => (a as any)[k] !== undefined && (b as any)[k] === undefined);
  for (const [k, v] of Object.entries(b)) if (!same((a as any)[k], v)) out[k] = v;
  const x = a.transcript, y = b.transcript;
  if (out.transcript && x && y && x.words.length === y.words.length) { delete out.transcript; out.fix = { language: y.language, words: y.words.flatMap((w, i) => (same(w, x.words[i]) ? [] : [[i, w]])) }; }
  if (drop.length) out.drop = drop;
  return out;
}
function assetBack(a: Asset | undefined, s: AssetStep): Asset {
  const { drop, fix, ...facts } = s, out: any = { ...a, ...facts };
  for (const k of drop ?? []) delete out[k];
  if (fix && a?.transcript) { const words = [...a.transcript.words]; for (const [i, w] of fix.words) words[i] = w; out.transcript = { language: fix.language, words }; }
  return out;
}

export function delta(from: Project, to: Project): Delta {
  const d: Delta = {}, rest: Record<string, unknown> = {}, a = from as any, b = to as any;
  for (const k of Object.keys(b)) if (k !== "clips" && k !== "assets" && b[k] !== undefined && !same(a[k], b[k])) rest[k] = b[k];
  const drop = Object.keys(a).filter((k) => a[k] !== undefined && b[k] === undefined);
  if (Object.keys(rest).length) d.rest = rest;
  if (drop.length) d.drop = drop;
  const clips = list(from.clips, to.clips, (_a, x) => x, byStart), assets = list(from.assets, to.assets, assetStep, asIs);
  if (clips) d.clips = clips;
  if (assets) d.assets = assets;
  return d;
}
const arrange = <T extends Thing>(l: T[], order?: string[]) => { if (!order) return l; const at = new Map(order.map((id, i) => [id, i])); return [...l].sort((x, y) => (at.get(x.id) ?? 1e9) - (at.get(y.id) ?? 1e9)); };
export function patch(from: Project, d: Delta): Project {
  const out: any = { ...from, ...d.rest };
  for (const k of d.drop ?? []) delete out[k];
  if (d.clips) out.clips = arrange(byStart(merge(from.clips, d.clips.set ?? [], d.clips.gone ?? [])), d.clips.order);
  if (d.assets) { const was = new Map(from.assets.map((a) => [a.id, a])); out.assets = arrange(merge(from.assets, (d.assets.set ?? []).map((s) => assetBack(was.get(s.id), s)), d.assets.gone ?? []), d.assets.order); }
  return out;
}

/** One remembered step as it is on disk: l label, a author, r run, t time, d how to get to the state it leads to. */
export type Saved = { l: string; a: string; r?: string; t?: number; d: Delta };
/** Walk outwards from the project as it is. When the project is older than the last steps, those are left out. */
export function unfold(p: Project, h: { head: number; undo: Saved[]; redo: Saved[] }): { undo: (Omit<Saved, "d"> & { before: Project })[]; redo: (Omit<Saved, "d"> & { before: Project })[] } {
  let undo = h.undo, redo = h.redo; // newest first
  if (h.head !== p.updatedAt) {
    const i = undo.findIndex((s) => s.d.rest?.updatedAt === p.updatedAt);
    undo = i < 0 ? [] : undo.slice(i + 1);
    redo = [];
  }
  const walk = (l: Saved[]) => { let at = p; return l.map(({ d, ...s }) => ({ ...s, before: (at = patch(at, d)) })).reverse(); };
  return { undo: walk(undo), redo: walk(redo) };
}
