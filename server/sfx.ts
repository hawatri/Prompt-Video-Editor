// Real recorded sounds, from several free sources, plus a few built-in basics that always work.
// Everything found is remembered on disk: the free libraries only allow a handful of searches a day.
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Asset } from "../shared/model.ts";
import { EditError } from "../shared/ops.ts";
import { exec, importFile } from "./media.ts";
import { keyFor } from "./settings.ts";
import { PROJECTS, getProject, patchAsset } from "./store.ts";

export type Sound = { id: string; title: string; creator: string; license: string; seconds: number; url: string; page: string; source: string };
const HOSTS = ["cdn.freesound.org", "freesound.org", "upload.wikimedia.org"];
const allowed = (u: string) => { try { const x = new URL(u); return x.protocol === "https:" && HOSTS.includes(x.hostname); } catch { return false; } };
const UA = { "User-Agent": "local-video-editor/1.0" };
const FREE = "Free, no credit needed", DIR = path.join(process.env.EDITOR_LIBRARY ?? path.join(PROJECTS, "..", "library"), "sounds"), INDEX = path.join(DIR, "index.json");

type Index = { searches: Record<string, { at: number; list: string[] }>; sounds: Record<string, Sound>; restUntil: Record<string, number> };
let index: Promise<Index> | undefined;
const load = (): Promise<Index> => (index ??= readFile(INDEX, "utf8").then((s) => JSON.parse(s) as Index).catch(() => ({ searches: {}, sounds: {}, restUntil: {} })));
let saving = Promise.resolve();
const save = () => (saving = saving.then(async () => { await mkdir(DIR, { recursive: true }); await writeFile(INDEX, JSON.stringify(await load())); }).catch(() => {}));

/* ---- built in: made with plain signal math, no AI, always available ---- */
const n = "(random(0)*2-1)";
const BASICS: { name: string; words: string; seconds: number; make: string; after?: string }[] = [
  { name: "Whoosh", words: "whoosh swoosh swish swipe transition air fast", seconds: 0.7, make: `${n}*pow(sin(PI*t/0.7),3)*0.9`, after: "bandpass=f=900:width_type=o:w=1.6,aphaser=speed=1.4,volume=9dB" },
  { name: "Soft whoosh", words: "whoosh soft swoosh air transition gentle", seconds: 1.1, make: `${n}*pow(sin(PI*t/1.1),2)*0.7`, after: "lowpass=f=900,highpass=f=120,volume=10dB" },
  { name: "Pop", words: "pop bubble appear title badge", seconds: 0.14, make: "sin(2*PI*(420*t+1500*t*t))*exp(-26*t)*0.9" },
  { name: "Click", words: "click tick tap button ui snap", seconds: 0.05, make: `(sin(2*PI*2400*t)*0.6+${n}*0.5)*exp(-130*t)` },
  { name: "Tick", words: "tick clock counter count", seconds: 0.06, make: "sin(2*PI*1800*t)*exp(-90*t)*0.8" },
  { name: "Camera shutter", words: "camera shutter photo click snap picture polaroid", seconds: 0.22, make: `${n}*(exp(-90*t)+0.8*gte(t,0.085)*exp(-70*(t-0.085)))*0.8`, after: "highpass=f=900,lowpass=f=7500,volume=4dB" },
  { name: "Deep impact", words: "impact hit boom deep bass drop thud slam cinematic", seconds: 1.6, make: `(sin(2*PI*(38*t+22*(1-exp(-9*t))/9*4))*exp(-2.6*t)+${n}*0.25*exp(-26*t))*0.95` },
  { name: "Riser", words: "riser rise build tension reveal uplifter suspense", seconds: 2, make: `(sin(2*PI*(110*t+165*t*t))*0.35+${n}*0.35)*pow(t/2,2.2)`, after: "highpass=f=150,volume=5dB" },
  { name: "Ding", words: "ding bell notification success chime correct", seconds: 1.2, make: "(sin(2*PI*1318*t)+0.5*sin(2*PI*2637*t)+0.25*sin(2*PI*3951*t))*exp(-4.2*t)*0.5" },
  { name: "Glitch", words: "glitch digital error static distortion", seconds: 0.35, make: `(sin(2*PI*180*floor(t*40)*t)*0.6+${n}*0.4)*gte(mod(t*23,1),0.35)*0.7`, after: "acrusher=bits=6:mode=log:aa=0" },
];
const basicId = (b: { name: string }) => "basic_" + b.name.toLowerCase().replace(/\s/g, "_");
const basicSound = (b: (typeof BASICS)[number]): Sound => ({ id: basicId(b), title: b.name, creator: "Built in", license: FREE, seconds: b.seconds, url: "", page: "", source: "Built in" });

/* ---- the libraries, best first ---- */
class Resting extends Error { constructor(public seconds: number) { super("resting"); } }
const get = async (url: string, headers = {}) => {
  const r = await fetch(url, { headers: { ...UA, ...headers }, signal: AbortSignal.timeout(12000) });
  if (r.status === 429 || r.status === 403) throw new Resting(Math.min(86400, Number(r.headers.get("retry-after")) || 900));
  if (!r.ok) throw new Error(String(r.status));
  return r.json() as Promise<any>;
};
const cut = (s: unknown, len: number) => String(s ?? "").replace(/<[^>]*>/g, "").trim().slice(0, len);
const LIBRARIES: Record<string, (q: string, page: number) => Promise<Sound[]>> = {
  freesound: async (q, page) => {
    const key = await keyFor("freesound");
    if (!key) return [];
    const j = await get(`https://freesound.org/apiv2/search/text/?${new URLSearchParams({ query: q, page: String(page), page_size: "24", fields: "id,name,username,license,duration,previews,url", filter: 'license:("Creative Commons 0" OR "Attribution") duration:[0 TO 60]' })}`, { Authorization: `Token ${key}` });
    return j.results.map((x: any): Sound => ({ id: "fs_" + x.id, title: cut(x.name, 120), creator: cut(x.username, 80), license: /zero|publicdomain/.test(x.license) ? FREE : "CC BY, credit needed", seconds: x.duration, url: x.previews["preview-hq-mp3"], page: x.url, source: "Freesound" }));
  },
  openverse: async (q, page) => (await get(`https://api.openverse.org/v1/audio/?${new URLSearchParams({ q, page: String(page), page_size: "20", license: "cc0,pdm,by", source: "freesound" })}`)).results
    .map((x: any): Sound => ({ id: x.id, title: cut(x.title, 120) || "Untitled", creator: cut(x.creator, 80) || "Unknown", seconds: (x.duration ?? 0) / 1000, url: x.url, page: x.foreign_landing_url ?? "", license: x.license === "by" ? `CC BY ${x.license_version ?? ""}, credit needed` : FREE, source: "Freesound" })),
  commons: async (q, page) => {
    const ask = () => get(`https://commons.wikimedia.org/w/api.php?${new URLSearchParams({ action: "query", format: "json", generator: "search", gsrsearch: `filetype:audio ${q}`, gsrnamespace: "6", gsrlimit: "20", gsroffset: String((page - 1) * 20), prop: "imageinfo", iiprop: "url|size|extmetadata", iiextmetadatafilter: "LicenseShortName|Artist" })}`);
    let j = await ask();
    for (let i = 0; j.error && i < 3; i++) { await new Promise((r) => setTimeout(r, 700 * (i + 1))); j = await ask(); } // "search is too busy", usually for a moment
    if (j.error) throw new Error(j.error.code);
    return Object.values(j.query?.pages ?? {}).sort((a: any, b: any) => a.index - b.index).map((x: any): Sound | null => {
      const i = x.imageinfo[0], l = cut(i.extmetadata?.LicenseShortName?.value, 30);
      const ok = /^(cc0|public domain|pd)/i.test(l) ? FREE : /^cc by \d/i.test(l) ? `${l.toUpperCase()}, credit needed` : null; // no share-alike or non-commercial
      return !ok ? null : { id: "wc_" + x.pageid, title: cut(x.title.replace(/^File:/, "").replace(/\.\w+$/, ""), 120), creator: cut(i.extmetadata?.Artist?.value, 80) || "Unknown", license: ok, seconds: i.duration ?? 0, url: i.url.split("?")[0], page: `https://commons.wikimedia.org/?curid=${x.pageid}`, source: "Wikimedia Commons" };
    }).filter((x): x is Sound => !!x);
  },
};

/** Only licences that allow commercial use and editing. */
export async function searchSounds(query: string, longest = 30, page = 1): Promise<Sound[]> {
  const q = query.trim().toLowerCase().slice(0, 80);
  if (!q) return [];
  const db = await load(), terms = q.split(/\W+/).filter((w) => w.length > 2), key = `${q}|${page}`;
  const basics = page > 1 ? [] : BASICS.map((b) => ({ b, hits: terms.filter((t) => b.words.split(" ").some((w) => w.startsWith(t) || t.startsWith(w))).length })).filter((x) => x.hits).sort((a, b) => b.hits - a.hits).slice(0, 3).map((x) => basicSound(x.b));
  let list = db.searches[key] && Date.now() - db.searches[key].at < 60 * 86400_000 ? db.searches[key].list.map((id) => db.sounds[id]).filter(Boolean) : null;
  if (!list) for (const [name, search] of Object.entries(LIBRARIES)) {
    if ((db.restUntil[name] ?? 0) > Date.now()) continue;
    try {
      const r = (await search(q, page)).filter((s) => allowed(s.url));
      if (!r.length) continue;
      list = r;
      for (const s of r) db.sounds[s.id] = s;
      db.searches[key] = { at: Date.now(), list: r.map((s) => s.id) };
      void save();
      break;
    } catch (e) { if (e instanceof Resting) { db.restUntil[name] = Date.now() + e.seconds * 1000; void save(); } }
  }
  // nothing new to be had: whatever was found before that fits
  list ??= page > 1 ? [] : Object.values(db.sounds).filter((s) => terms.some((t) => s.title.toLowerCase().includes(t))).slice(0, 20);
  return [...basics, ...list].filter((s) => s.seconds <= longest);
}

export async function addSound(pid: string, id: string): Promise<Asset> {
  const db = await load(), basic = BASICS.find((b) => basicId(b) === id), s = basic ? basicSound(basic) : db.sounds[id];
  if (!s) throw new EditError("Search for the sound first");
  const have = (await getProject(pid)).assets.find((a) => a.credit && (s.page ? a.credit.url === s.page : a.credit.url === id));
  if (have) return have;
  const name = s.title.replace(/[\\/:*?"<>|]/g, " ").replace(/\.(wav|mp3|ogg|oga|flac|aiff?)$/i, "");
  // kept on this computer, so the same sound never has to be fetched twice
  const file = path.join(DIR, `${id.replace(/[^\w-]/g, "")}${basic ? ".wav" : path.extname(new URL(s.url).pathname).toLowerCase().replace(/[^.a-z0-9]/g, "") || ".mp3"}`);
  if (!existsSync(file)) {
    await mkdir(DIR, { recursive: true });
    if (basic) await basicFile(id);
    else {
      const r = await fetch(s.url, { headers: UA, signal: AbortSignal.timeout(30000) }).catch(() => null);
      if (!r?.ok || !r.body || !allowed(r.url)) throw new EditError("That sound could not be downloaded. Try another one.");
      if (Number(r.headers.get("content-length") ?? 0) > 30e6) throw new EditError("That sound is too large");
      await writeFile(file, Buffer.from(await r.arrayBuffer()));
    }
  }
  const a = await importFile(pid, name + path.extname(file), file);
  if (a.kind !== "audio") throw new EditError("That was not a sound file");
  const credit = { creator: s.creator, license: s.license, url: s.page || id };
  await patchAsset(pid, { id: a.id, credit });
  return { ...a, credit };
}

/** Render a built-in sound the first time it is wanted. */
export async function basicFile(id: string): Promise<string> {
  const basic = BASICS.find((b) => basicId(b) === id);
  if (!basic) throw new EditError("No such sound");
  const file = path.join(DIR, id + ".wav");
  if (!existsSync(file)) {
    await mkdir(DIR, { recursive: true });
    await exec("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `aevalsrc='${basic.make}':s=48000:d=${basic.seconds}`, "-af", `${basic.after ? basic.after + "," : ""}alimiter=limit=0.9,afade=t=out:st=${Math.max(0, basic.seconds - 0.03)}:d=0.03`, "-ac", "2", file]);
  }
  return file;
}
