// Real recorded sounds from Freesound, searched through Openverse (openverse.org), which needs no key.
import { Readable } from "node:stream";
import { EditError } from "../shared/ops.ts";
import { importStream } from "./media.ts";
import { getProject, patchAsset } from "./store.ts";
import type { Asset } from "../shared/model.ts";

export type Sound = { id: string; title: string; creator: string; license: string; seconds: number; url: string; page: string };
const HOSTS = ["cdn.freesound.org", "freesound.org", "upload.wikimedia.org"];
const allowed = (u: string) => { try { const x = new URL(u); return x.protocol === "https:" && HOSTS.includes(x.hostname); } catch { return false; } };
const cache = new Map<string, { at: number; list: Sound[] }>();
const known = new Map<string, Sound>();

/** Only licences that allow commercial use and editing. */
export async function searchSounds(query: string, longest = 30, page = 1): Promise<Sound[]> {
  const q = query.trim().slice(0, 80);
  if (!q) return [];
  const key = `${q.toLowerCase()}|${page}`;
  let hit = cache.get(key);
  if (!hit || Date.now() - hit.at > 3600_000) {
    const r = await fetch(`https://api.openverse.org/v1/audio/?${new URLSearchParams({ q, page: String(page), page_size: "20", license: "cc0,pdm,by", source: "freesound" })}`,
      { headers: { "User-Agent": "local-video-editor/1.0" }, signal: AbortSignal.timeout(15000) }).catch(() => { throw new EditError("The sound library could not be reached. Check your connection."); });
    if (r.status === 429) throw new EditError("The free sound library limits how often it can be searched. Try again in a minute.");
    if (!r.ok) throw new EditError(`The sound library answered with an error (${r.status})`);
    const j = await r.json() as { results: any[] };
    hit = { at: Date.now(), list: j.results.filter((x) => allowed(x.url)).map((x) => ({
      id: x.id, title: String(x.title ?? "Untitled").slice(0, 120), creator: String(x.creator ?? "Unknown").slice(0, 80), seconds: (x.duration ?? 0) / 1000, url: x.url, page: /^https:\/\//.test(x.foreign_landing_url) ? x.foreign_landing_url : "",
      license: x.license === "cc0" || x.license === "pdm" ? "Free, no credit needed" : `CC BY ${x.license_version ?? ""}, credit needed`.replace(" ,", ","),
    })) };
    cache.set(key, hit);
    hit.list.forEach((s) => known.set(s.id, s));
  }
  return hit.list.filter((s) => s.seconds <= longest);
}

export async function addSound(pid: string, id: string): Promise<Asset> {
  const s = known.get(id);
  if (!s) throw new EditError("Search for the sound first");
  const have = (await getProject(pid)).assets.find((a) => a.credit?.url === s.page && s.page);
  if (have) return have;
  const r = await fetch(s.url, { headers: { "User-Agent": "local-video-editor/1.0" }, signal: AbortSignal.timeout(30000) }).catch(() => null);
  if (!r?.ok || !r.body || !allowed(r.url)) throw new EditError("That sound could not be downloaded");
  if (Number(r.headers.get("content-length") ?? 0) > 30e6) throw new EditError("That sound is too large");
  const a = await importStream(pid, s.title.replace(/[\\/:*?"<>|]/g, " ").replace(/\.(wav|mp3|ogg|flac|aiff?)$/i, "") + ".mp3", Readable.fromWeb(r.body as never));
  if (a.kind !== "audio") throw new EditError("That was not a sound file");
  const credit = { creator: s.creator, license: s.license, url: s.page };
  await patchAsset(pid, { id: a.id, credit });
  return { ...a, credit };
}
