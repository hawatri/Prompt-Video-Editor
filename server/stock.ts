// Free stock footage and photos for B-roll. Pexels and Pixabay need a free key and are by far the better
// libraries; Wikimedia Commons works without one.
import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Asset } from "../shared/model.ts";
import { type Op, EditError } from "../shared/ops.ts";
import { uid } from "../shared/model.ts";
import { importFile } from "./media.ts";
import { placePicture } from "./pictures.ts";
import { keyFor } from "./settings.ts";
import { type Author, commit, getProject, patchAsset } from "./store.ts";

export type Stock = { id: string; kind: "video" | "photo"; title: string; by: string; license: string; seconds: number; width: number; height: number; thumb: string; preview: string; url: string; page: string; source: string };
const HOSTS = /^(videos|images|player)\.pexels\.com$|^(cdn\.)?pixabay\.com$|^(upload|thumb)\.wikimedia\.org$/;
const safe = (u?: string) => { try { const x = new URL(u!); return x.protocol === "https:" && HOSTS.test(x.hostname) ? x.href : ""; } catch { return ""; } };
const UA = { "User-Agent": "local-video-editor/1.0" }, FREE = "Free, no credit needed";
const known = new Map<string, Stock>(), cache = new Map<string, { at: number; list: Stock[] }>();
const get = async (who: string, url: string, headers = {}) => {
  const r = await fetch(url, { headers: { ...UA, ...headers }, signal: AbortSignal.timeout(15000) }).catch(() => { throw new EditError(`${who} could not be reached`); });
  if (r.status === 401 || r.status === 403 || (who === "Pixabay" && r.status === 400)) throw new EditError(`${who} did not accept your key. Check it in Settings.`);
  if (r.status === 429) throw new EditError(`${who} is limiting searches right now. Try again a little later.`);
  if (!r.ok) throw new EditError(`${who} answered with an error (${r.status})`);
  return r.json() as Promise<any>;
};
const text = (s: unknown, n: number) => String(s ?? "").replace(/<[^>]*>/g, "").trim().slice(0, n);
/** The smallest file that is still sharp enough for the project. */
const fitting = <T extends { width: number; height: number }>(files: T[], need: number) => [...files].sort((a, b) => a.width * a.height - b.width * b.height).find((f) => Math.min(f.width, f.height) >= need) ?? files.sort((a, b) => b.width * b.height - a.width * a.height)[0];

type Ask = { q: string; kind: "video" | "photo"; tall: boolean; need: number; page: number };
async function pexels(a: Ask, key: string): Promise<Stock[]> {
  const o = new URLSearchParams({ query: a.q, per_page: "24", page: String(a.page), orientation: a.tall ? "portrait" : "landscape" });
  if (a.kind === "photo") return (await get("Pexels", `https://api.pexels.com/v1/search?${o}`, { Authorization: key })).photos.map((x: any): Stock => ({ id: "pxp_" + x.id, kind: "photo", title: text(x.alt, 80) || a.q, by: text(x.photographer, 60), license: FREE, seconds: 0, width: x.width, height: x.height, thumb: safe(x.src.medium), preview: safe(x.src.large), url: safe(x.src.original), page: x.url, source: "Pexels" }));
  return (await get("Pexels", `https://api.pexels.com/videos/search?${o}`, { Authorization: key })).videos.map((x: any): Stock | null => {
    const f = x.video_files.filter((v: any) => v.file_type === "video/mp4" && v.width), big = fitting(f, a.need) as any, small = fitting(f, 240) as any;
    return big && { id: "pxv_" + x.id, kind: "video", title: text(x.url.split("/").filter(Boolean).at(-1)?.replace(/-?\d+$/, "").replace(/-/g, " "), 80) || a.q, by: text(x.user?.name, 60), license: FREE, seconds: x.duration, width: big.width, height: big.height, thumb: safe(x.image), preview: safe(small.link), url: safe(big.link), page: x.url, source: "Pexels" };
  }).filter(Boolean);
}
async function pixabay(a: Ask, key: string): Promise<Stock[]> {
  const o = new URLSearchParams({ key, q: a.q, per_page: "24", page: String(a.page), safesearch: "true", ...(a.kind === "photo" ? { orientation: a.tall ? "vertical" : "horizontal", image_type: "photo" } : {}) });
  const hits = (await get("Pixabay", `https://pixabay.com/api/${a.kind === "video" ? "videos/" : ""}?${o}`)).hits;
  return hits.map((x: any): Stock | null => {
    const base = { title: text(x.tags, 80), by: text(x.user, 60), license: FREE, page: x.pageURL, source: "Pixabay" };
    if (a.kind === "photo") return { ...base, id: "pbp_" + x.id, kind: "photo", seconds: 0, width: x.imageWidth, height: x.imageHeight, thumb: safe(x.webformatURL), preview: safe(x.webformatURL), url: safe(x.largeImageURL) };
    const f = Object.values(x.videos).filter((v: any) => v.url) as any[], big = fitting(f, a.need), small = x.videos.tiny?.url ? x.videos.tiny : big;
    return big && { ...base, id: "pbv_" + x.id, kind: "video", seconds: x.duration, width: big.width, height: big.height, thumb: safe(big.thumbnail), preview: safe(small.url), url: safe(big.url) };
  }).filter(Boolean);
}
async function commons(a: Ask): Promise<Stock[]> {
  const o = new URLSearchParams({ action: "query", format: "json", generator: "search", gsrsearch: `filetype:${a.kind === "video" ? "video" : "bitmap"} ${a.q}`, gsrnamespace: "6", gsrlimit: "40", gsroffset: String((a.page - 1) * 40), prop: a.kind === "video" ? "imageinfo|videoinfo" : "imageinfo", iiprop: "url|size|extmetadata", iiurlwidth: "330", viprop: "derivatives", iiextmetadatafilter: "LicenseShortName|Artist" });
  let j: any;
  for (let i = 0; i < 4; i++) { j = await get("Wikimedia Commons", `https://commons.wikimedia.org/w/api.php?${o}`); if (!j.error) break; await new Promise((r) => setTimeout(r, 800 * (i + 1))); }
  if (j.error) throw new EditError("Wikimedia Commons is busy. Try again in a moment.");
  return (Object.values(j.query?.pages ?? {}) as any[]).sort((x, y) => x.index - y.index).map((x): Stock | null => {
    const i = x.imageinfo?.[0], l = text(i?.extmetadata?.LicenseShortName?.value, 30), ok = /^(cc0|public domain|pd)/i.test(l) ? FREE : /^cc by \d/i.test(l) ? `${l.toUpperCase()}, credit needed` : null;
    if (!i || !ok || Math.min(i.width, i.height) < 360 || (a.kind === "video" && (i.duration > 900 || !i.duration))) return null;
    const d = (x.videoinfo?.[0]?.derivatives ?? []).filter((v: any) => /webm|ogg/.test(v.type) && v.width), small = d.length ? fitting(d, 200) as any : null, big = d.length ? fitting(d, a.need) as any : null;
    return { id: "wm_" + x.pageid, kind: a.kind, title: text(x.title.replace(/^File:/, "").replace(/\.\w+$/, ""), 80), by: text(i.extmetadata?.Artist?.value, 60) || "Unknown", license: ok, seconds: i.duration ?? 0, width: i.width, height: i.height, thumb: safe(i.thumburl), preview: safe(small?.src) || safe(i.thumburl), url: (big && Math.min(big.width, big.height) >= a.need * 0.6 ? safe(big.src.split("?")[0]) : "") || safe(i.url.split("?")[0]), page: `https://commons.wikimedia.org/?curid=${x.pageid}`, source: "Wikimedia Commons" };
  }).filter((x): x is Stock => !!x?.url);
}

export async function searchStock(pid: string, query: string, kind: "video" | "photo", page = 1): Promise<Stock[]> {
  const p = await getProject(pid), q = query.trim().slice(0, 80);
  if (!q) return [];
  const a: Ask = { q, kind, tall: p.height > p.width, need: Math.min(1080, Math.min(p.width, p.height)), page }, key = JSON.stringify(a), had = cache.get(key);
  if (had && Date.now() - had.at < 3600_000) return had.list;
  const px = await keyFor("pexels"), pb = await keyFor("pixabay");
  const runs = [px && pexels(a, px), pb && pixabay(a, pb)].filter(Boolean) as Promise<Stock[]>[];
  let list: Stock[] = [], why: Error | undefined;
  for (const r of await Promise.allSettled(runs)) if (r.status === "fulfilled") list.push(...r.value); else why = r.reason;
  if (!list.length) list = await commons(a).catch((e) => { throw why ?? e; });
  list = list.filter((s) => s.url && s.thumb);
  for (const s of list) known.set(s.id, s);
  cache.set(key, { at: Date.now(), list });
  return list;
}

export async function addStock(pid: string, id: string, at: number, seconds: number | undefined, author: Author, runId?: string, from = 0) {
  const s = known.get(id);
  if (!s) throw new EditError("Search for it first");
  let a = (await getProject(pid)).assets.find((x) => x.credit?.url === s.page) as Asset | undefined;
  if (!a) {
    const d = await mkdtemp(path.join(tmpdir(), "cve-stock-"));
    try {
      const r = await fetch(s.url, { headers: UA, signal: AbortSignal.timeout(180_000) }).catch(() => null);
      if (!r?.ok || !r.body || !safe(r.url)) throw new EditError("That file could not be downloaded. Try another one.");
      const ext = path.extname(new URL(s.url).pathname).toLowerCase().replace(/[^.a-z0-9]/g, "") || (s.kind === "video" ? ".mp4" : ".jpg"), f = path.join(d, "stock" + ext);
      let n = 0;
      await pipeline(Readable.fromWeb(r.body as never), new Transform({ transform(c, _e, ok) { n += c.length; ok(n > 600e6 ? new EditError("That file is too large") : null, c); } }), createWriteStream(f));
      a = await importFile(pid, `${s.title.replace(/[\\/:*?"<>|]/g, " ") || "Stock"}${ext}`, f);
      const credit = { creator: `${s.by} (${s.source})`, license: s.license, url: s.page };
      await patchAsset(pid, { id: a.id, credit });
      a = { ...a, credit };
    } finally { await rm(d, { recursive: true, force: true }).catch(() => {}); }
  }
  if (a.kind === "image") return placePicture(pid, a, at, seconds ?? 3, author, runId);
  const p = await getProject(pid), clip = uid("c"), srcIn = Math.min(Math.max(0, from), Math.max(0, a.duration - 0.2)), len = Math.min(seconds ?? 3, a.duration - srcIn);
  await commit(pid, [{ type: "add", clip: { id: clip, kind: "video", assetId: a.id, start: Math.round(at * p.fps), duration: Math.max(1, Math.round(len * p.fps)), srcIn, trackId: "V2", volume: 0, name: s.title.slice(0, 40) } }] as Op[], `B-roll: ${s.title.slice(0, 36)}`, author, runId);
  return clip;
}
