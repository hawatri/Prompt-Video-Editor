// Fonts from this computer or from Google Fonts. The files are copied into the project, so the video looks the same
// on another computer and in ten years.
import { execFile } from "node:child_process";
import { copyFile, mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { FONTS, type Font } from "../shared/model.ts";
import { EditError } from "../shared/ops.ts";
import { mediaPath } from "./media.ts";
import { type Author, commit, getProject } from "./store.ts";

const run = promisify(execFile), OK = /\.(ttf|otf|woff2?)$/i;
type Found = Map<string, { file: string; weight: number }[]>;
const WEIGHTS: [RegExp, number][] = [[/\b(thin|hairline)\b/i, 100], [/\b(extra|ultra)\s?light\b/i, 200], [/\bsemi\s?light\b/i, 350], [/\blight\b/i, 300], [/\bmedium\b/i, 500], [/\b(semi|demi)\s?bold\b/i, 600], [/\b(extra|ultra)\s?bold\b/i, 800], [/\b(black|heavy)\b/i, 900], [/\bbold\b/i, 700]];
/** "Poppins SemiBold" is the family Poppins at weight 600. Slanted cuts are left out. */
export function readName(full: string): { family: string; weight: number } | null {
  const n = full.replace(/\s*\((TrueType|OpenType)\)\s*$/i, "").trim();
  if (!n || n.includes(" & ") || /\b(italic|oblique)\b/i.test(n)) return null;
  const w = WEIGHTS.find(([r]) => r.test(n));
  return { family: (w ? n.replace(w[0], "") : n).replace(/\bregular\b/i, "").replace(/\s+/g, " ").trim() || n, weight: w?.[1] ?? 400 };
}
let list: Promise<Found> | undefined;
const system = () => (list ??= (async () => {
  const out: Found = new Map();
  const add = (name: string, file: string) => { const r = OK.test(file) && readName(name); if (r) out.set(r.family, [...(out.get(r.family) ?? []).filter((x) => x.weight !== r.weight), { file, weight: r.weight }]); };
  if (process.platform === "win32") {
    for (const [hive, base] of [["HKLM", path.join(process.env.WINDIR ?? "C:\\Windows", "Fonts")], ["HKCU", ""]]) {
      const t = await run("reg", ["query", `${hive}\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts`], { windowsHide: true, maxBuffer: 1e7 }).then((r) => r.stdout, () => "");
      for (const l of t.split(/\r?\n/)) { const m = /^\s{2,}(.+?)\s+REG_SZ\s+(.+)$/.exec(l); if (m) add(m[1], path.isAbsolute(m[2]) ? m[2] : path.join(base, m[2])); }
    }
  } else if (process.platform === "linux") {
    const t = await run("fc-list", ["--format", "%{fullname[0]}\t%{file}\n"], { maxBuffer: 1e7 }).then((r) => r.stdout, () => "");
    for (const l of t.split("\n")) { const [n, f] = l.split("\t"); if (n && f) add(n, f); }
  } else for (const d of ["/System/Library/Fonts/Supplemental", "/Library/Fonts", path.join(process.env.HOME ?? "", "Library/Fonts")]) for (const f of await readdir(d).catch(() => [] as string[])) add(f.replace(OK, "").replace(/[-_]/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2"), path.join(d, f));
  return out;
})().catch((e) => { list = undefined; throw e; }));
export const systemFonts = async () => [...(await system()).keys()].sort((a, b) => a.localeCompare(b));

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40) || "font";
async function google(name: string): Promise<{ data: Buffer; weight: number }[]> {
  const ask = (q: string) => fetch(`https://fonts.googleapis.com/css2?family=${encodeURIComponent(name).replace(/%20/g, "+")}${q}`, { signal: AbortSignal.timeout(15_000), headers: { "User-Agent": "Mozilla/4.0" } }).catch(() => { throw new EditError("Google Fonts could not be reached. Choose a font from this computer, or check the internet connection."); });
  let r = await ask(":wght@400;700;800");
  for (const q of [":wght@400;700", ""]) if (!r.ok) r = await ask(q);
  if (!r.ok) throw new EditError(`There is no font called “${name}” on this computer or in Google Fonts`);
  const faces = [...(await r.text()).matchAll(/font-weight:\s*(\d+)[^}]*?url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)].map((m) => ({ weight: +m[1], url: m[2] }));
  if (!faces.length) throw new EditError(`“${name}” could not be loaded from Google Fonts`);
  return Promise.all(faces.slice(0, 4).map(async (f) => ({ weight: f.weight, data: Buffer.from(await (await fetch(f.url, { signal: AbortSignal.timeout(30_000) })).arrayBuffer()) })));
}
/** Make a font usable in a project. Built-in ones already are. */
export async function useFont(pid: string, name: string, author: Author, runId?: string): Promise<string> {
  name = name.trim().slice(0, 60);
  if (!name) throw new EditError("Which font?");
  if ((FONTS as readonly string[]).includes(name)) return name;
  const p = await getProject(pid), have = p.fonts?.find((f) => f.name.toLowerCase() === name.toLowerCase());
  if (have) return have.name;
  const own = await system(), hit = [...own.keys()].find((k) => k.toLowerCase() === name.toLowerCase());
  await mkdir(mediaPath(pid), { recursive: true });
  const font: Font = { name: hit ?? name, files: [] };
  if (hit) for (const w of [400, 800]) {
    const best = own.get(hit)!.reduce((a, b) => (Math.abs(b.weight - w) < Math.abs(a.weight - w) ? b : a)), file = `font_${slug(hit)}-${best.weight}${path.extname(best.file).toLowerCase()}`;
    if (font.files.some((f) => f.file === file)) continue;
    await copyFile(best.file, mediaPath(pid, file));
    font.files.push({ file, weight: best.weight });
  } else for (const { data, weight } of await google(name)) { const file = `font_${slug(name)}-${weight}.ttf`; await writeFile(mediaPath(pid, file), data); font.files.push({ file, weight }); }
  await commit(pid, [{ type: "font", font }], `Font ${font.name}`, author, runId);
  return font.name;
}
