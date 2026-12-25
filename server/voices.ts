// Synthetic voices: the ones this computer has, and OpenAI-style speech through a key the person already saved.
// Only ready-made voices. Nothing here copies the voice of a real person, and nothing should be added that does.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rename, rm, stat, unlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { EditError } from "../shared/ops.ts";
import { langName } from "../shared/scripts.ts";
import { exec } from "./media.ts";
import { PROVIDERS, keyFor, settings } from "./settings.ts";
import { PROJECTS, ROOT } from "./store.ts";

export type Voice = { id: string; name: string; langs: string[]; from: "computer" | "online"; note: string };
const DIR = path.join(process.env.EDITOR_LIBRARY ?? path.join(PROJECTS, "..", "library"), "voices");
const base = (l: string) => { const b = l.toLowerCase().split(/[-_]/)[0]; return b === "nb" || b === "nn" ? "no" : b === "cmn" ? "zh" : b; };
const SCRIPT = path.join(ROOT, "server", "speak.ps1"), PS = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", SCRIPT];

/** `say -v ?` prints: Alice               it_IT    # Ciao! Mi chiamo Alice. */
export const parseSay = (out: string): Voice[] => out.split("\n").flatMap((l) => { const m = /^(.+?)\s+([a-z]{2,3}[_-][A-Za-z0-9]{2,4})\s+#/.exec(l); return m && !/personal/i.test(m[1]) ? [{ id: "say:" + m[1], name: m[1], langs: [m[2].replace("_", "-")], from: "computer" as const, note: "Built into macOS" }] : []; });
/** `espeak-ng --voices` prints a table: Pty Language Age/Gender VoiceName File Other */
export const parseEspeak = (out: string): Voice[] => out.split("\n").slice(1).flatMap((l) => { const m = /^\s*\d+\s+([a-z]{2,3}(?:-[\w-]+)?)\s+\S+\s+(\S+)\s+(\S+)/.exec(l); return m ? [{ id: "espeak:" + m[1], name: m[2].replace(/_/g, " "), langs: [m[1]], from: "computer" as const, note: "eSpeak, sounds like a robot" }] : []; });
export function parseWindows(json: string): Voice[] {
  const list = JSON.parse(json || "[]") as { id: string; name: string; lang: string; gender: string }[], plain = (n: string) => n.replace(/ Desktop$/, "");
  return list.filter((v) => !(v.id.startsWith("sapi:") && list.some((x) => x.id.startsWith("one:") && plain(x.name) === plain(v.name)))) // the newer copy sounds better
    .map((v) => ({ id: v.id, name: plain(v.name).replace(/^Microsoft /, ""), langs: [v.lang], from: "computer", note: `${v.gender && v.gender !== "NotSet" ? v.gender + ", " : ""}${langName(v.lang)}` }));
}
let local: Promise<Voice[]> | undefined, looked = 0;
function computer(): Promise<Voice[]> {
  if (local && Date.now() - looked < 60_000) return local;
  looked = Date.now();
  return (local = (process.platform === "win32" ? exec("powershell.exe", PS).then((b) => parseWindows(b.toString("utf8").trim())) : process.platform === "darwin" ? exec("say", ["-v", "?"]).then((b) => parseSay(b.toString("utf8")))
    : exec("espeak-ng", ["--voices"]).then((b) => parseEspeak(b.toString("utf8")))).catch((e) => { console.warn("No voices from this computer:", (e as Error).message); return []; }));
}

/* ---- speech over the OpenAI format ---- */
const OPENAI = ["alloy", "ash", "ballad", "coral", "echo", "fable", "nova", "onyx", "sage", "shimmer", "verse", "marin", "cedar"];
// What OpenAI says its voices speak: the languages of Whisper.
const WORLD = "af ar hy az be bs bg ca zh hr cs da nl en et fi fr gl de el he hi hu is id it ja kn kk ko lv lt mk ms mr mi ne no fa pl pt ro ru sr sk sl es sw sv tl ta th tr uk ur vi cy".split(" ");
const KOKORO: Record<string, string> = { a: "en-US", b: "en-GB", e: "es", f: "fr", h: "hi", i: "it", j: "ja", p: "pt-BR", z: "zh" };
/** The language a voice says it speaks: stated by the server, or part of its name (hf_alpha, en_US-lessac). */
export function langsOfVoice(v: { id?: string; name?: string; language?: string; lang?: string; locale?: string } | string): string[] {
  const id = typeof v === "string" ? v : v.id ?? v.name ?? "", said = typeof v === "string" ? undefined : v.language ?? v.lang ?? v.locale;
  if (said && /^[a-z]{2,3}([-_]\w+)*$/i.test(said)) return [said.replace("_", "-")];
  const k = /^([abefhijpz])[fm]_/.exec(id), l = /^([a-z]{2})[_-]([A-Z]{2})\b/.exec(id.replace("_", "-"));
  return k ? [KOKORO[k[1]]] : l ? [`${l[1]}-${l[2]}`] : [];
}
type Service = { key: "openai" | "custom"; base: string; model: string; secret?: string };
let online: { at: number; print: string; job: Promise<{ voices: Voice[]; services: Service[] }> } | undefined;
async function services() {
  const s = await settings(), have = { openai: await keyFor("openai"), custom: await keyFor("custom") }, print = JSON.stringify([!!have.openai, !!have.custom, s.customBase, s.engine, s.provider]);
  if (online && online.print === print && Date.now() - online.at < 60_000) return online.job;
  const get = async (url: string, secret?: string) => { const r = await fetch(url, { headers: secret ? { Authorization: `Bearer ${secret}` } : {}, signal: AbortSignal.timeout(4000) }).catch(() => null); return r?.ok ? await r.json().catch(() => null) as any : null; };
  const job = (async () => {
    const voices: Voice[] = [], found: Service[] = [];
    for (const key of ["openai", "custom"] as const) {
      const secret = have[key];
      if (key === "openai" ? !secret : !secret && !(s.engine === "api" && s.provider === "custom")) continue;
      const url = key === "custom" ? s.customBase : PROVIDERS.openai.base, models = ((await get(`${url}/models`, secret))?.data ?? []).map((m: any) => String(m.id)) as string[];
      // Asked each time, because models that speak come and go. Where there is none, no voice is offered.
      const model = (key === "openai" ? ["gpt-4o-mini-tts", "tts-1-hd", "tts-1"].find((m) => models.includes(m)) : undefined) ?? (key === "custom" ? models.find((m) => /tts|speech|kokoro|piper/i.test(m)) : undefined);
      if (!model) continue;
      found.push({ key, base: url, model, secret });
      const mine = key === "custom" ? await get(`${url}/audio/voices`, secret) : null, list: any[] = Array.isArray(mine) ? mine : mine?.voices ?? mine?.data ?? [];
      const host = key === "openai" ? "OpenAI, billed to your key" : `From ${new URL(url).host}`;
      if (list.length) for (const v of list) { const id = typeof v === "string" ? v : String(v.id ?? v.name ?? ""), langs = langsOfVoice(v); if (id && langs.length) voices.push({ id: `${key}:${id}`, name: id, langs, from: "online", note: host }); }
      else if (/^(gpt-|tts-1)/.test(model)) for (const v of model.startsWith("tts-1") ? OPENAI.filter((x) => !["ballad", "verse", "marin", "cedar"].includes(x)) : OPENAI) voices.push({ id: `${key}:${v}`, name: v[0].toUpperCase() + v.slice(1), langs: WORLD, from: "online", note: host });
    }
    return { voices, services: found };
  })();
  online = { at: Date.now(), print, job };
  return job;
}

/** Voices that can speak a language; the computer's own first, the right region before others. */
export async function voicesFor(lang: string): Promise<Voice[]> {
  const all = [...(await computer()), ...(await services()).voices], exact = (v: Voice) => +v.langs.some((l) => l.toLowerCase() === lang.toLowerCase());
  return all.filter((v) => v.langs.some((l) => base(l) === base(lang))).sort((a, b) => +(a.from === "online") - +(b.from === "online") || exact(b) - exact(a));
}
export const noVoice = (lang: string) => `No voice on this computer speaks ${langName(lang)}. ${process.platform === "win32" ? "Add one in Windows Settings, Time & language, Speech, Add voices, then open this again" : process.platform === "darwin" ? "Add one in System Settings, Accessibility, Spoken Content, System voice, Manage voices" : "Install espeak-ng with your package manager"}. A saved key for a speech service works too.`;
export async function findVoice(id: string | undefined, lang: string): Promise<Voice> {
  const list = await voicesFor(lang), v = id ? list.find((x) => x.id === id || x.name.toLowerCase() === id.toLowerCase()) : list.find((x) => x.from === "computer");
  if (v) return v;
  if (!list.length) throw new EditError(noVoice(lang));
  throw new EditError(id ? `That voice does not speak ${langName(lang)}. Available: ${list.map((x) => x.name).join(", ")}` : `No voice on this computer speaks ${langName(lang)}. These cost money on the person's key, so ask first: ${list.map((x) => x.name).join(", ")}`);
}

const key = (voice: string, text: string) => createHash("sha1").update(JSON.stringify([1, voice, text])).digest("hex").slice(0, 20);
export const voicesFolder = DIR;
export const voiceFile = (name: string) => { if (!/^[a-f0-9]{20}\.wav$/.test(name)) throw new EditError("Bad name"); return path.join(DIR, name); };
const busy = new Map<string, Promise<unknown>>();
/** Speak texts, each into a file of its own. What was said before by the same voice is not made again. Returns the files. */
export async function speak(voice: Voice, texts: string[], stopped: () => boolean = () => false): Promise<Map<string, string>> {
  await mkdir(DIR, { recursive: true });
  const all = new Map([...new Set(texts)].map((t) => [t, voiceFile(key(voice.id, t) + ".wav")]));
  while (busy.has(voice.id)) await busy.get(voice.id)!.catch(() => {}); // the same phrases may just be in the making
  const now = new Date(), todo: [string, string][] = [];
  for (const [t, f] of all) if (existsSync(f)) await utimes(f, now, now).catch(() => {}); else todo.push([t, f]);
  if (!todo.length) return all;
  const job = (async () => {
    const work = await mkdtemp(path.join(tmpdir(), "pve-voice-")), jobs = todo.map(([text, to], i) => ({ text, to, out: path.join(work, `${i}.wav`) }));
    const lanes = async (n: number, f: (j: (typeof jobs)[number]) => Promise<unknown>) => { const left = [...jobs]; await Promise.all(Array.from({ length: n }, async () => { for (let j = left.shift(); j && !stopped(); j = left.shift()) await f(j); })); };
    try {
      if (/^(one|sapi):/.test(voice.id)) {
        // A program start per phrase would take longer than the speaking, but a stop should not wait for a whole film.
        for (let i = 0; i < jobs.length && !stopped(); i += 40) { const list = path.join(work, "jobs.json"); await writeFile(list, JSON.stringify(jobs.slice(i, i + 40).map((j) => ({ voice: voice.id, text: j.text, out: j.out }))), "utf8"); await exec("powershell.exe", [...PS, list]); }
      } else if (voice.id.startsWith("say:")) await lanes(2, async (j) => { await writeFile(j.out + ".txt", j.text.replace(/\[\[/g, "[ ["), "utf8"); await exec("say", ["-v", voice.id.slice(4), "-f", j.out + ".txt", "-o", j.out, "--data-format=LEI16@22050"]); });
      else if (voice.id.startsWith("espeak:")) await lanes(2, async (j) => { await writeFile(j.out + ".txt", j.text, "utf8"); await exec("espeak-ng", ["-v", voice.id.slice(7), "-f", j.out + ".txt", "-w", j.out]); });
      else {
        const [k, ...rest] = voice.id.split(":"), s = (await services()).services.find((x) => x.key === k);
        if (!s) throw new EditError("That speech service is not available any more");
        await lanes(3, async (j) => {
          const r = await fetch(`${s.base}/audio/speech`, { method: "POST", headers: { "Content-Type": "application/json", ...(s.secret ? { Authorization: `Bearer ${s.secret}` } : {}) }, body: JSON.stringify({ model: s.model, voice: rest.join(":"), input: j.text, response_format: "wav" }), signal: AbortSignal.timeout(120_000) })
            .catch(() => { throw new EditError(`Could not reach ${new URL(s.base).host}`); });
          if (!r.ok) { let said = (await r.text()).slice(0, 400); try { said = JSON.parse(said).error?.message ?? said; } catch { /* plain text */ } throw new EditError(r.status === 401 || r.status === 403 ? `${new URL(s.base).host} did not accept that key` : `${new URL(s.base).host}: ${said.slice(0, 200)}`); }
          await writeFile(j.out, Buffer.from(await r.arrayBuffer()));
        });
      }
      if (stopped()) throw new EditError("Stopped");
      // Voices leave silence around what they say; without it a phrase starts on its word and fits its place better.
      const edge = "silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.02";
      await lanes(3, async (j) => { const tmp = j.out + ".done.wav"; await exec("ffmpeg", ["-v", "error", "-y", "-i", j.out, "-af", `${edge},areverse,${edge},areverse`, "-ac", "1", "-ar", "24000", "-c:a", "pcm_s16le", tmp]); if ((await stat(tmp)).size < 2000) throw new EditError(`${voice.name} could not say “${j.text.slice(0, 40)}”`);
        const next = `${j.to}.${process.pid}.tmp`; await exec("ffmpeg", ["-v", "error", "-y", "-i", tmp, "-c", "copy", "-f", "wav", next]); await rename(next, j.to); });
      if (stopped()) throw new EditError("Stopped");
    } finally { await rm(work, { recursive: true, force: true, maxRetries: 3 }).catch(() => {}); }
    await tidy(new Set(all.values()));
  })();
  busy.set(voice.id, job);
  try { await job; } finally { if (busy.get(voice.id) === job) busy.delete(voice.id); }
  return all;
}
/** Keep what was used last, up to 400 MB. */
async function tidy(keep: Set<string>) {
  const files = await Promise.all((await readdir(DIR)).map(async (f) => ({ f: path.join(DIR, f), s: await stat(path.join(DIR, f)).catch(() => null) })));
  let size = 0;
  for (const { f, s } of files.filter((x) => x.s).sort((a, b) => b.s!.mtimeMs - a.s!.mtimeMs)) if ((size += s!.size) > 400e6 && !keep.has(f)) await unlink(f).catch(() => {});
}
