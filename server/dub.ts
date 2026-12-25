// Dubbing: speak every phrase of the edit with a synthetic voice, fit it to its place, and lay it on a track of its own.
import { stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { type Asset, type Project, clipEnd, projectDuration, uid } from "../shared/model.ts";
import { type Op, EditError, applyOps } from "../shared/ops.ts";
import { type Fit, dubClips, fitDub, isDub, undub, voiceLevel } from "../shared/dub.ts";
import { langName } from "../shared/scripts.ts";
import { type Unit, spokenLang, toTranslate, units } from "../shared/translate.ts";
import { analyseWav } from "./analysis.ts";
import { exec, mediaPath } from "./media.ts";
import { type Author, commit, getProject } from "./store.ts";
import { type Voice, findVoice, speak } from "./voices.ts";

const RATE = 24000; // what speak() writes: one channel, 16 bit
const seconds = async (f: string) => { const w = await analyseWav(f); return w.levels.db.length * 0.01; };
const said = (p: Project, lang: string): Unit[] => units(p, lang).units.filter((u) => /[\p{L}\p{N}]/u.test(u.text));
/** The language to look for a voice in: the translation's, or the one that is spoken. */
export const voiceLang = (p: Project, lang: string) => lang || spokenLang(p) || "en";

export type DubReport = { phrases: number; made: number; faster: number; late: number; cut: string[]; missing: number; stale: number; voice: string; level: number };
/** `lang` "" speaks the words as they are said. Everything lands in one step that can be undone. */
export async function dub(pid: string, o: { lang: string; voice?: string; level: number }, author: Author, runId?: string, stopped?: () => boolean): Promise<DubReport> {
  const level = Math.min(1, Math.max(0, Number.isFinite(o.level) ? o.level : 0.1));
  let p = await getProject(pid);
  if (p.still) throw new EditError("A thumbnail has no sound");
  const voice = await findVoice(o.voice, voiceLang(p, o.lang)), lengths = new Map<string, number>();
  // The person may go on editing while the voice is made, so the plan is checked against the edit before it is saved.
  for (let round = 0; round < 4; round++) {
    const us = said(p, o.lang);
    if (!us.length) throw new EditError(o.lang ? `Nothing is translated to ${langName(o.lang)} yet. Translate the captions first.` : "Nobody speaks on the timeline, or the speech has no transcript yet");
    const files = await speak(voice, us.map((u) => u.text), stopped);
    for (const u of us) if (!lengths.has(u.text)) lengths.set(u.text, await seconds(files.get(u.text)!));
    const total = Math.max(1, ...p.clips.filter((c) => !dubClips(p).includes(c)).map(clipEnd));
    const fits = fitDub(us.map((u) => ({ from: u.from, to: u.to, seconds: lengths.get(u.text)! })), total, p.fps);
    const plan = JSON.stringify([us.map((u) => [u.text, u.from]), total, p.fps]), made = await sounds(p, voice, o.lang, us, fits, files);
    p = await getProject(pid);
    const now = said(p, o.lang), end = Math.max(1, ...p.clips.filter((c) => !dubClips(p).includes(c)).map(clipEnd));
    if (JSON.stringify([now.map((u) => [u.text, u.from]), end, p.fps]) !== plan) continue;
    if (stopped?.()) throw new EditError("Stopped");
    await commit(pid, lay(p, us, fits, made.assets, level), `Dub: ${o.lang ? langName(o.lang) : "same words"}, ${voice.name}`, author, runId);
    return { phrases: us.length, made: made.fresh, faster: fits.filter((f) => f.tempo > 1).length, late: fits.filter((f) => f.late > p.fps * 0.5).length, cut: us.filter((_, i) => fits[i].cut > 0).map((u) => u.text), missing: units(p, o.lang).missing.length, stale: o.lang ? toTranslate(p, o.lang).filter((t) => t.why === "changed").length : 0, voice: voice.name, level };
  }
  throw new EditError("The timeline keeps changing. Try again when nobody else is editing.");
}

/** One sound file per phrase, at the speed it has to have. Files this project already holds are used again. */
async function sounds(p: Project, voice: Voice, lang: string, us: Unit[], fits: Fit[], files: Map<string, string>) {
  const assets: Asset[] = new Array(us.length), have = new Map(p.assets.filter((a) => isDub(a) && existsSync(mediaPath(p.id, a.file))).map((a) => [a.madeBy!, a])), jobs = new Map<string, Promise<Asset>>();
  let fresh = 0;
  const make = async (madeBy: string, text: string, tempo: number): Promise<Asset> => {
    fresh++;
    const id = uid("m"), file = id + ".wav", out = mediaPath(p.id, file);
    // the spare moment at the end makes up for rounding to whole frames
    await exec("ffmpeg", ["-v", "error", "-y", "-i", files.get(text)!, "-af", `${tempo > 1 ? `atempo=${tempo.toFixed(2)},` : ""}apad=pad_dur=0.12`, "-ac", "1", "-ar", String(RATE), "-c:a", "pcm_s16le", out]);
    const { levels, silences } = await analyseWav(out);
    await writeFile(mediaPath(p.id, id + ".peaks"), levels.peak);
    await writeFile(mediaPath(p.id, id + ".db"), Buffer.from(levels.db.buffer));
    return { id, name: `${voice.name}: ${text.slice(0, 60)}`, kind: "audio", file, duration: +(((await stat(out)).size - 100) / (RATE * 2)).toFixed(3), hasAudio: true, status: "ready", silences, beats: [], madeBy };
  };
  const todo = us.map((u, i) => ({ u, i }));
  await Promise.all(Array.from({ length: 3 }, async () => {
    for (let x = todo.shift(); x; x = todo.shift()) {
      const tempo = fits[x.i].tempo, madeBy = `dub:${lang || voice.langs[0]}:${files.get(x.u.text)!.match(/([a-f0-9]{20})\.wav$/)![1]}:${tempo.toFixed(2)}${lang ? "" : ":own"}`, old = have.get(madeBy);
      if (!jobs.has(madeBy)) jobs.set(madeBy, old ? Promise.resolve(old) : make(madeBy, x.u.text, tempo));
      assets[x.i] = await jobs.get(madeBy)!;
    }
  }));
  return { assets, fresh };
}

/** The edits: the last dub goes, the original voice gets its new loudness, the phrases land on one track. */
function lay(p: Project, us: Unit[], fits: Fit[], assets: Asset[], level: number): Op[] {
  const old = dubClips(p), before = old[0]?.trackId, keep = new Set(assets.map((a) => a.id));
  const ops: Op[] = [...undub(p).filter((o) => o.type !== "deleteTrack" && (o.type !== "deleteAsset" || !keep.has(o.id)))];
  const clear = applyOps(p, ops).project, free = before && clear.tracks.find((t) => t.id === before && !t.locked) && !clear.clips.some((c) => c.trackId === before) ? before : undefined;
  let n = 1; while (p.tracks.some((t) => t.id === "A" + n)) n++;
  const trackId = free ?? "A" + n;
  ops.push(...voiceLevel(clear, level));
  if (!free) ops.push({ type: "addTrack", kind: "audio", id: trackId, name: "Dub" });
  for (const a of new Map(assets.map((a) => [a.id, a])).values()) if (!p.assets.some((x) => x.id === a.id)) ops.push({ type: "addAsset", asset: a });
  us.forEach((u, i) => { const frames = fits[i].frames - fits[i].cut; if (frames > 0) ops.push({ type: "add", clip: { id: uid("c"), kind: "audio", trackId, assetId: assets[i].id, name: u.text.slice(0, 60), text: u.text, start: fits[i].start, duration: frames, ...(fits[i].cut ? { fadeOut: Math.min(4, frames - 1) } : {}) } }); });
  return ops;
}

export async function removeDub(pid: string, author: Author) {
  const ops = undub(await getProject(pid));
  if (!ops.length) throw new EditError("There is no dubbed voice on the timeline");
  await commit(pid, ops, "Remove the dub", author);
}

/** What the dialog shows: whether there is anything to say, and how much. */
export async function dubInfo(pid: string, lang: string) {
  const p = await getProject(pid), us = said(p, lang);
  return { lang: voiceLang(p, lang), phrases: us.length, missing: units(p, lang).missing.length, seconds: projectDuration(p) / p.fps, dubbed: dubClips(p).length > 0, first: us[0]?.text ?? "" };
}
/** One phrase of this video, said by a voice, to hear what it is like. */
export async function sample(pid: string, lang: string, id: string): Promise<string> {
  const p = await getProject(pid), voice = await findVoice(id, voiceLang(p, lang)), us = said(p, lang), u = us.find((x) => x.text.length > 25 && x.text.length < 140) ?? us[0];
  if (!u) throw new EditError("There is nothing to say yet");
  return (await speak(voice, [u.text])).get(u.text)!.split(/[\\/]/).at(-1)!;
}
