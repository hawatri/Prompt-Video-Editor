// Brand kits, kept for all projects.
import { isIP } from "node:net";
import { lookup } from "node:dns/promises";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { type Brand, PLAIN, brandText, readSite } from "../shared/brand.ts";
import { type Project, uid } from "../shared/model.ts";
import { EditError } from "../shared/ops.ts";
import { libraryRoot } from "./library.ts";
import { importFile } from "./media.ts";
import { readSafe, replaceFile } from "./safe.ts";
import { type Author, commit, getProject, patchAsset } from "./store.ts";

const FILE = path.join(libraryRoot, "brands.json"), pic = (f: string) => path.join(libraryRoot, "brands", path.basename(f));
export const brands = async (): Promise<Brand[]> => (await readSafe<Brand[]>(FILE, Array.isArray)).value ?? [];
const keep = async (l: Brand[]) => { await mkdir(libraryRoot, { recursive: true }); await replaceFile(FILE, JSON.stringify(l, null, 1), { keep: true }); };
const color = (v: unknown, d: string) => (/^#[0-9a-f]{6}$/i.test(String(v)) ? String(v) : d), line = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n);
export async function saveBrand(b: Partial<Brand>): Promise<Brand> {
  const l = await brands(), old = l.find((x) => x.id === b.id), c = { ...PLAIN.colors, ...old?.colors, ...b.colors };
  const n: Brand = { id: old?.id ?? uid("b"), name: line(b.name ?? old?.name, 60) || "Brand", colors: Object.fromEntries(Object.entries(PLAIN.colors).map(([k, d]) => [k, color(c[k as keyof typeof c], d)])) as Brand["colors"], fonts: { title: line(b.fonts?.title ?? old?.fonts.title, 60) || "Inter", body: line(b.fonts?.body ?? old?.fonts.body, 60) || "Inter" }, voice: line(b.voice ?? old?.voice, 600), rules: line(b.rules ?? old?.rules, 2000), logo: b.logo === "" ? undefined : b.logo ? path.basename(b.logo) : old?.logo };
  await keep(old ? l.map((x) => (x.id === n.id ? n : x)) : [...l, n]);
  return n;
}
export async function dropBrand(id: string) { const l = await brands(), b = l.find((x) => x.id === id); if (b?.logo) await rm(pic(b.logo), { force: true }); await keep(l.filter((x) => x.id !== id)); }
export const logoFile = (f: string) => { if (!/^b_\w+\.(png|jpg|svg|webp)$/.test(f)) throw new EditError("Bad name"); return { root: path.join(libraryRoot, "brands"), file: f }; };
const kindOf = (b: Buffer) => (b.subarray(1, 4).toString() === "PNG" ? "png" : b[0] === 0xff && b[1] === 0xd8 ? "jpg" : b.subarray(8, 12).toString() === "WEBP" ? "webp" : null);
export async function setLogo(id: string, data: Buffer) {
  const kind = kindOf(data);
  if (!kind || data.length > 10e6) throw new EditError("The logo must be a PNG, JPEG or WebP picture under 10 MB");
  const file = `${uid("b")}.${kind}`;
  await mkdir(path.join(libraryRoot, "brands"), { recursive: true });
  await writeFile(pic(file), data);
  return saveBrand({ id, logo: file });
}

/** Only the open internet: an address typed here must not reach this computer or the home network. */
export async function onInternet(host: string): Promise<void> {
  const name = host.replace(/^\[|\]$/g, ""), ips = isIP(name) ? [name] : (await lookup(name, { all: true }).catch(() => { throw new EditError(`${host} was not found`); })).map((x) => x.address);
  if (!ips.length || ips.some((ip) => /^(0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|::1$|::$|::ffff:|f[cd]|fe80)/i.test(ip))) throw new EditError("That address is not on the internet");
}
async function open(url: URL): Promise<Response> {
  for (let hop = 0; hop < 4; hop++) {
    if (!/^https?:$/.test(url.protocol)) throw new EditError("Use a web address that starts with https://");
    await onInternet(url.hostname);
    const r = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(15_000), headers: { "User-Agent": "Mozilla/5.0 (compatible; video editor)", Accept: "text/html,text/css,image/*,*/*" } }).catch(() => { throw new EditError(`${url.hostname} did not answer`); });
    const to = r.status >= 300 && r.status < 400 && r.headers.get("location");
    if (!to) return r;
    url = new URL(to, url);
  }
  throw new EditError("That page leads on and on");
}
const body = async (r: Response, most: number) => { const parts: Uint8Array[] = []; let n = 0; for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) { n += c.length; if (n > most) break; parts.push(c); } return Buffer.concat(parts); };
/** A first kit from somebody's website. */
export async function brandFromSite(address: string): Promise<Brand> {
  let url: URL; try { url = new URL(/^https?:/i.test(address) ? address : `https://${address}`); } catch { throw new EditError("That is not a web address"); }
  const r = await open(url);
  if (!r.ok) throw new EditError(`${url.hostname} answered with an error (${r.status})`);
  const html = (await body(r, 3e6)).toString("utf8"), sheets = [...html.matchAll(/<link[^>]+rel="?stylesheet"?[^>]*>/gi)].flatMap((m) => /href="?([^"\s>]+)/i.exec(m[0])?.[1] ?? []).filter((h) => !/fonts\.googleapis/.test(h)).slice(0, 4);
  const css = (await Promise.all(sheets.map((h) => open(new URL(h.replace(/&amp;/g, "&"), url)).then((x) => body(x, 2e6)).then((b) => b.toString("utf8"), () => "")))).join("\n"), { logoUrl, ...k } = readSite(html, css, url.href);
  const b = await saveBrand(k), img = logoUrl ? await open(new URL(logoUrl)).then((x) => (x.ok ? body(x, 10e6) : null)).catch(() => null) : null;
  return img && kindOf(img) ? setLogo(b.id, img) : b;
}
/** Use a kit in a project; its logo comes into Media once. */
export async function useBrand(pid: string, id: string | null, author: Author) {
  const b = id ? (await brands()).find((x) => x.id === id) : null;
  if (id && !b) throw new EditError("That brand kit is gone");
  await commit(pid, [{ type: "project", patch: { brand: b?.id ?? "" } }], b ? `Brand: ${b.name}` : "No brand kit", author);
  if (!b?.logo || (await getProject(pid)).assets.some((a) => a.madeBy === `brand:${b.logo}`)) return;
  if (!(await readFile(pic(b.logo)).catch(() => null))) return;
  const a = await importFile(pid, `brand logo${path.extname(b.logo)}`, pic(b.logo));
  await patchAsset(pid, { id: a.id, madeBy: `brand:${b.logo}` });
}
export async function brandNote(p: Project): Promise<string> { const b = p.brand ? (await brands()).find((x) => x.id === p.brand) : null; return b ? brandText(b) : ""; }
