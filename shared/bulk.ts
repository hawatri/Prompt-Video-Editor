// Many videos from one: a table with a row for each, and {{column}} in the texts, graphic settings or clip names of the project.
import { type Clip, type Project, allClips } from "./model.ts";

export type Row = Record<string, string>;
/** Comma, semicolon or tab separated, with quotes, as spreadsheets save it. */
export function parseTable(text: string): Row[] {
  const s = text.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n"), head = s.split("\n")[0] ?? "", sep = ["\t", ";", ","].map((x) => [x, head.split(x).length] as const).sort((a, b) => b[1] - a[1])[0][0], rows: string[][] = [[""]];
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i], row = rows.at(-1)!;
    if (quoted) { if (ch === '"' && s[i + 1] === '"') { row[row.length - 1] += '"'; i++; } else if (ch === '"') quoted = false; else row[row.length - 1] += ch; }
    else if (ch === '"' && !row.at(-1)) quoted = true;
    else if (ch === sep) row.push(""); else if (ch === "\n") rows.push([""]); else row[row.length - 1] += ch;
  }
  const [names, ...rest] = rows.filter((r) => r.some((x) => x.trim())).map((r) => r.map((x) => x.trim()));
  return (rest ?? []).map((r) => Object.fromEntries((names ?? []).map((n, i) => [n, r[i] ?? ""])));
}
const SLOT = /\{\{\s*([^{}]{1,60}?)\s*\}\}/g;
/** The columns a project asks for. */
export function slots(p: Project): string[] {
  const out = new Set<string>(), look = (s?: unknown) => { if (typeof s === "string") for (const m of s.matchAll(SLOT)) out.add(m[1]); };
  for (const c of allClips(p.clips)) { look(c.text); look(c.name); for (const v of Object.values(c.params ?? {})) look(v); }
  return [...out];
}
/** The project with one row filled in. A clip named {{photo}} shows the file whose name is in that column. */
export function fill(p: Project, row: Row): { project: Project; problems: string[] } {
  const problems = new Set<string>(), low = new Map(Object.entries(row).map(([k, v]) => [k.toLowerCase(), v]));
  const put = (s: string) => s.replace(SLOT, (_, k: string) => { const v = low.get(k.toLowerCase()); if (v === undefined) problems.add(`There is no column “${k}”`); return v ?? ""; });
  const one = (c: Clip): Clip => {
    const n: Clip = { ...c, ...(c.text !== undefined ? { text: put(c.text) } : {}), ...(c.params ? { params: Object.fromEntries(Object.entries(c.params).map(([k, v]) => [k, typeof v === "string" ? put(v) : v])) } : {}), ...(c.nest ? { nest: { ...c.nest, clips: c.nest.clips.map(one) } } : {}) };
    const key = /^\{\{\s*(.+?)\s*\}\}$/.exec(c.name)?.[1];
    if (key && c.assetId) {
      const want = low.get(key.toLowerCase()), bare = (x: string) => x.toLowerCase().replace(/\.\w+$/, ""), a = want ? p.assets.find((x) => x.name.toLowerCase() === want.toLowerCase()) ?? p.assets.find((x) => bare(x.name) === bare(want)) : undefined;
      if (!want) return { ...n, disabled: true };
      if (!a || (a.kind !== c.kind && !(c.kind !== "audio" && a.kind !== "audio"))) problems.add(`“${want}” is not among the imported files`);
      else { n.assetId = a.id; n.kind = c.kind === "audio" ? "audio" : a.kind as Clip["kind"]; if (a.kind !== "image" && a.duration - n.srcIn < (n.duration / p.fps) * n.speed) n.srcIn = Math.max(0, a.duration - (n.duration / p.fps) * n.speed); }
    }
    return n;
  };
  return { project: { ...p, clips: p.clips.map(one) }, problems: [...problems] };
}
