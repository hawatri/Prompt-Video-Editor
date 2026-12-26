// Ready-made graphics: the built-in elements, the files in graphics/ and the person's own in library/graphics/.
// A file is a comment with its name and first values, then the code, the same kind agents write.
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Control } from "../shared/controls.ts";
import { ELEMENTS } from "../shared/elements.ts";
import type { Clip } from "../shared/model.ts";
import { EditError } from "../shared/ops.ts";
import { graphic } from "./motion.ts";
import { libraryRoot } from "./library.ts";
import { ROOT, note } from "./store.ts";

export type Graphic = { name: string; group: string; seconds: number; text?: string; color?: string; accent?: string; code: string; compiled: string; controls?: Control[]; mine?: boolean; by?: string };
export const OWN = path.join(libraryRoot, "graphics");
const known = new Map<string, { stamp: number; g: Graphic | null }>();
export function readGraphic(src: string): Graphic {
  const m = /^\s*\/\/\s*(\{.*\})\s*\n([\s\S]*)$/.exec(src.replace(/^\ufeff/, "").replace(/\r\n/g, "\n"));
  if (!m) throw new EditError("The first line must be a comment with its name, like // {\"name\":\"My title\",\"group\":\"Titles\",\"seconds\":4}");
  let h: Record<string, unknown>; try { h = JSON.parse(m[1]); } catch { throw new EditError("The first line is not valid JSON"); }
  const s = (k: string, n: number) => (typeof h[k] === "string" ? (h[k] as string).slice(0, n) : undefined), code = m[2].trim();
  if (!s("name", 60)) throw new EditError("The graphic needs a name");
  const g = graphic(code);
  return { name: s("name", 60)!, group: s("group", 30) || "My graphics", seconds: Math.min(600, Math.max(0.2, Number(h.seconds) || 4)), text: s("text", 2000), color: s("color", 9), accent: s("accent", 9), by: s("by", 80), code, compiled: g.compiled!, controls: g.controls };
}
async function folder(dir: string, mine: boolean): Promise<Graphic[]> {
  const out: Graphic[] = [];
  for (const f of (await readdir(dir).catch(() => [] as string[])).filter((x) => /\.(tsx|jsx)$/.test(x)).sort()) {
    const full = path.join(dir, f), stamp = (await stat(full).catch(() => null))?.mtimeMs ?? 0;
    if (known.get(full)?.stamp !== stamp) known.set(full, { stamp, g: await readFile(full, "utf8").then(readGraphic).catch((e) => { note(`The graphic ${f} cannot be used: ${e.message}`); return null; }) });
    const g = known.get(full)!.g;
    if (g) out.push(mine ? { ...g, mine } : g);
  }
  return out;
}
let base: Graphic[] | undefined;
export async function graphics(): Promise<Graphic[]> {
  base ??= ELEMENTS.map((e) => ({ ...e, compiled: graphic(e.code).compiled! }));
  const all = [...(await folder(OWN, true)), ...(await folder(path.join(ROOT, "graphics"), false)), ...base];
  return all.filter((g, i) => all.findIndex((x) => x.name === g.name) === i); // the person's own go before ours
}
const WORDS: Record<string, string> = { chart: "data graph bar line pie numbers statistics", name: "lower third person speaker", title: "headline text hook opening", callout: "arrow label point circle", message: "chat text sms whatsapp dm", list: "steps points checklist numbered", end: "outro logo subscribe follow cta", background: "backdrop paper sky gradient", app: "phone browser website screen demo" };
/** The best matches for some words. */
export async function searchGraphics(q: string): Promise<Graphic[]> {
  const w = q.toLowerCase().split(/\W+/).filter((x) => x.length > 1), all = await graphics();
  if (!w.length) return all;
  const score = (g: Graphic) => { const t = `${g.name} ${g.group} ${(g.controls ?? []).map((c) => c.label).join(" ")}`.toLowerCase(), more = Object.entries(WORDS).filter(([k]) => t.includes(k)).map(([, v]) => v).join(" "); return w.reduce((n, x) => n + (t.includes(x) ? 3 : more.includes(x) ? 1 : Object.entries(WORDS).some(([k, v]) => v.includes(x) && t.includes(k)) ? 1 : 0), 0); };
  return all.map((g) => ({ g, s: score(g) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).map((x) => x.g);
}
export const asClip = (g: Graphic): Partial<Clip> => ({ kind: "motion", name: g.name, code: g.code, compiled: g.compiled, controls: g.controls, text: g.text, color: g.color, accent: g.accent });
/** Keep a graphic from the timeline as a file that can be used again and given to others. */
export async function keepGraphic(c: Clip, name: string, fps: number) {
  if (c.kind !== "motion" || !c.code) throw new EditError("Select a graphic first");
  name = name.trim().slice(0, 60) || c.name;
  const file = path.join(OWN, `${name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 50) || "graphic"}.tsx`);
  await mkdir(OWN, { recursive: true });
  // the values it has now become its first values
  let code = c.code;
  for (const k of c.controls ?? []) if (c.params?.[k.key] !== undefined && c.params[k.key] !== k.value) code = code.replace(new RegExp(`(\\b${k.key}\\s*:\\s*\\{[^{}]*?\\bvalue\\s*:\\s*)(?:"(?:[^"\\\\]|\\\\.)*"|-?[\\d.]+|true|false)`), (_, a) => a + JSON.stringify(k.type === "image" ? "" : c.params![k.key]));
  const src = `// ${JSON.stringify({ name, group: "My graphics", seconds: +(c.duration / fps).toFixed(2), text: c.text, color: c.color, accent: c.accent })}\n${code}\n`;
  readGraphic(src);
  await writeFile(file, src);
}
