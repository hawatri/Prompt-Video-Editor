// Processing that has to be baked into a file: sound clean-up, reverse, stabilising.
// Each makes a new media file and points the clip at it; the original is never changed.
import { mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PYTHON } from "./python.ts";
import { copyFile, link, rm } from "node:fs/promises";
import { type Asset, type Clip, sourceTime, uid } from "../shared/model.ts";
import { type Op, EditError, rampSlices } from "../shared/ops.ts";
import { exec, finishDerived, importFile, mediaPath } from "./media.ts";
import { type Author, commit, getProject } from "./store.ts";
import { swap } from "./safe.ts";
import { shotChanges } from "./reference.ts";
import { renderFrame } from "./render.ts";

const AUDIO: Record<string, [label: string, filter: string]> = {
  denoise: ["Reduce noise", "highpass=f=70,afftdn=nr=18:nf=-38:tn=1"],
  voice: ["Enhance voice", "highpass=f=80,afftdn=nr=10:nf=-42:tn=1,equalizer=f=220:t=q:w=1:g=-2,equalizer=f=3500:t=q:w=1.2:g=3,deesser=i=0.3,acompressor=threshold=-20dB:ratio=3:attack=8:release=120:makeup=2,loudnorm=I=-16:TP=-1.5:LRA=9"],
  normalize: ["Normalise loudness", "loudnorm=I=-14:TP=-1.5:LRA=11"],
  compress: ["Compress", "acompressor=threshold=-22dB:ratio=4:attack=6:release=140:makeup=3"],
  deess: ["De-ess", "deesser=i=0.6"],
  declick: ["Remove clicks", "adeclick"],
  bass: ["Bass boost", "bass=g=7:f=110,alimiter=limit=0.95"],
  treble: ["Brighten", "treble=g=5:f=4500,alimiter=limit=0.95"],
  radio: ["Telephone", "highpass=f=400,lowpass=f=3200,acompressor=ratio=6:threshold=-24dB:makeup=4"],
  muffled: ["Muffled", "lowpass=f=700"],
  echo: ["Echo", "aecho=0.8:0.7:260|420:0.35|0.2"],
  room: ["Room reverb", "aecho=0.85:0.75:23|37|53|71|97:0.32|0.28|0.24|0.18|0.12"],
  deep: ["Deeper voice", "asetrate=48000*0.86,aresample=48000,atempo=1/0.86"],
  onlyvoice: ["Keep only the voice", ""],
  onlymusic: ["Take the voice out", ""],
  high: ["Higher voice", "asetrate=48000*1.18,aresample=48000,atempo=1/1.18"],
};
export const PROCESSES: Record<string, { label: string; kind: "audio" | "video" }> = {
  ...Object.fromEntries(Object.entries(AUDIO).map(([k, [label]]) => [k, { label, kind: "audio" as const }])),
  reverse: { label: "Reverse", kind: "video" }, stabilize: { label: "Stabilise", kind: "video" }, cleanpicture: { label: "Reduce picture noise", kind: "video" }, deflicker: { label: "Even out flicker", kind: "video" }, smooth: { label: "Smooth slow motion (half speed)", kind: "video" },
};

async function make(pid: string, a: Asset, effect: string): Promise<Asset> {
  const have = (await getProject(pid)).assets.find((x) => x.madeBy === `${effect}:${a.id}` && x.status !== "error");
  if (have) return have;
  const src = mediaPath(pid, a.file), id = uid("m"), video = a.kind === "video";
  const file = id + (video ? ".mp4" : ".m4a"), part = "part-" + file, out = mediaPath(pid, part);
  const v = ["-c:v", "libx264", "-preset", "fast", "-crf", "16", "-pix_fmt", "yuv420p"], au = ["-c:a", "aac", "-b:a", "256k", "-ar", "48000"];
  const base = ["-v", "error", "-y", "-i", src, "-map", "0:v:0?", "-map", "0:a:0?"];
  if (effect === "onlyvoice" || effect === "onlymusic") {
    // Demucs splits a mix. It is large, so it is only used where the person installed it.
    const work = await mkdtemp(path.join(tmpdir(), "cve-split-"));
    try {
      await exec(PYTHON, ["-m", "demucs", "--two-stems", "vocals", "-o", work, src]).catch((e: Error) => { throw new EditError(/No module named/.test(e.message) ? `Splitting voice and music needs Demucs (about 300 MB). Install it with: ${PYTHON} -m pip install demucs` : `The sound could not be split: ${e.message.slice(-200)}`); });
      const stem = (await readdir(work, { recursive: true })).find((f) => path.basename(f) === (effect === "onlyvoice" ? "vocals.wav" : "no_vocals.wav"));
      if (!stem) throw new EditError("The sound could not be split");
      await exec("ffmpeg", ["-v", "error", "-y", "-i", src, "-i", path.join(work, stem), ...(video ? ["-map", "0:v:0", "-c:v", "copy"] : []), "-map", "1:a:0", ...au, out]);
    } finally { await rm(work, { recursive: true, force: true }).catch(() => {}); }
  } else if (effect === "cleanpicture" || effect === "deflicker") await exec("ffmpeg", [...base, "-vf", effect === "deflicker" ? "deflicker=size=9:mode=pm" : "hqdn3d=3:2.2:5:4,unsharp=3:3:0.3", ...v, ...(a.hasAudio ? ["-c:a", "aac", "-b:a", "320k"] : []), out]);
  else if (AUDIO[effect]) await exec("ffmpeg", ["-v", "error", "-y", "-i", src, ...(video ? ["-map", "0:v:0", "-c:v", "copy"] : []), "-map", "0:a:0", "-af", `aresample=48000,${AUDIO[effect][1].replace("1/0.86", "1.162791").replace("1/1.18", "0.847458")}`, ...au, "-t", String(a.duration), out]);
  else if (effect === "reverse") {
    if (a.duration > 180) throw new EditError("Reverse works on files up to 3 minutes. Export the part you need first.");
    await exec("ffmpeg", [...base, ...(video ? ["-vf", "reverse", ...v] : []), ...(a.hasAudio ? ["-af", "areverse", ...au] : []), out]);
  } else if (effect === "stabilize") {
    const trf = id + ".trf", cwd = mediaPath(pid);
    try {
      // not every FFmpeg has the better stabiliser (the one for Macs does not); the simple one is always there
      const best = await exec("ffmpeg", ["-v", "error", "-y", "-i", a.file, "-vf", `vidstabdetect=shakiness=6:accuracy=15:result=${trf}`, "-f", "null", "-"], { cwd }).then(() => true, (e: Error) => { if (/No such filter/i.test(e.message)) return false; throw e; });
      await exec("ffmpeg", ["-v", "error", "-y", "-i", a.file, "-map", "0:v:0", "-map", "0:a:0?", "-vf", best ? `vidstabtransform=input=${trf}:smoothing=20:optzoom=1:interpol=bicubic,unsharp=5:5:0.4` : "deshake=rx=32:ry=32:edge=mirror,unsharp=5:5:0.4", ...v, "-c:a", "copy", part], { cwd });
    } finally { await rm(mediaPath(pid, trf), { force: true }); }
  } else if (effect === "smooth") {
    if (a.duration > 60) throw new EditError("Smooth slow motion works on files up to 1 minute.");
    await exec("ffmpeg", [...base, "-vf", `setpts=2*PTS,minterpolate=fps=${Math.min(60, Math.round(a.fps ?? 30))}:mi_mode=mci:mc_mode=aobmc:vsbmc=1`, ...v, ...(a.hasAudio ? ["-af", "atempo=0.5", ...au] : []), out]);
  } else throw new EditError(`Unknown process "${effect}". Available: ${Object.keys(PROCESSES).join(", ")}`);
  await swap(out, mediaPath(pid, file));
  return finishDerived(pid, a, id, file, `${effect}:${a.id}`, `${a.name.replace(/\.[^.]+$/, "")} (${PROCESSES[effect].label})`, !!AUDIO[effect]);
}

export async function process(pid: string, clipIds: string[], effect: string, author: Author, runId?: string) {
  const p = await getProject(pid), info = PROCESSES[effect];
  if (!info) throw new EditError(`Unknown process "${effect}". Available: ${Object.keys(PROCESSES).join(", ")}`);
  const picked: [Clip, Asset][] = [];
  for (const id of clipIds) {
    const c = p.clips.find((x) => x.id === id), a = p.assets.find((x) => x.id === c?.assetId);
    if (!c || !a || a.kind === "image") throw new EditError("Choose a video or audio clip");
    if (AUDIO[effect] && !a.hasAudio) throw new EditError(`${a.name} has no sound`);
    if (["stabilize", "smooth", "cleanpicture", "deflicker"].includes(effect) && a.kind !== "video") throw new EditError(`${info.label} needs a video clip`);
    picked.push([c, a]);
  }
  const ready = new Map<string, Asset>();
  for (const [, a] of picked) if (!ready.has(a.id)) ready.set(a.id, await make(pid, a, effect));
  const now = await getProject(pid);
  const ops: Op[] = [];
  for (const [c0, a] of picked) {
    const c = now.clips.find((x) => x.id === c0.id), n = ready.get(a.id)!;
    if (!c || c.assetId !== a.id) continue; // changed or removed meanwhile
    const end = sourceTime(c, c.start + c.duration, now.fps);
    ops.push({ type: "update", id: c.id, patch: effect === "reverse" ? { assetId: n.id, srcIn: Math.max(0, n.duration - end) } : effect === "smooth" ? { assetId: n.id, srcIn: c.srcIn * 2 } : { assetId: n.id } });
    if (effect === "smooth") ops.push({ type: "trim", id: c.id, edge: "end", frame: c.start + c.duration * 2, ripple: true });
  }
  if (ops.length) await commit(pid, ops, info.label, author, runId);
}

/** Give a clip whose speed was changed a sound that keeps its pitch: one new sound file, already at that speed. */
export async function keepPitch(pid: string, clipId: string, author: Author, runId?: string): Promise<string[]> {
  const p = await getProject(pid), picked = p.clips.find((x) => x.id === clipId);
  if (!picked) throw new EditError("That clip is gone");
  // The sound may have been detached before.
  const quiet = picked.kind === "video" && picked.volume === 0 && !picked.keyframes?.volume;
  const c = quiet && picked.link ? p.clips.find((x) => x.kind === "audio" && x.link === picked.link && x.start < picked.start + picked.duration && x.start + x.duration > picked.start) : picked;
  const a = p.assets.find((x) => x.id === c?.assetId);
  if (!c || !a?.hasAudio || (c.kind !== "video" && c.kind !== "audio") || (quiet && c === picked)) throw new EditError("This clip has no sound");
  const cs = rampSlices(p, c), first = cs[0], last = cs.at(-1)!, frames = last.start + last.duration - first.start, seconds = frames / p.fps;
  if (cs.every((x) => Math.abs(x.speed - 1) < 0.001)) throw new EditError("This clip plays at normal speed, so its pitch is already right");
  // Every slice is stretched on its own to exactly its length, so sound and picture meet at each of them.
  // Neighbours overlap by 20 ms and are blended, or the joins would click.
  const JOIN = 0.02, id = uid("m"), file = id + ".m4a", n = cs.length;
  const parts = cs.map((x, i) => {
    const from = x.srcIn - first.srcIn, long = x.duration / p.fps + (i < n - 1 ? JOIN : 0.05), tempo = x.speed < 0.5 ? `atempo=${Math.sqrt(x.speed).toFixed(6)},atempo=${Math.sqrt(x.speed).toFixed(6)}` : `atempo=${x.speed.toFixed(6)}`;
    return `[i${i}]atrim=${from.toFixed(5)}:${(from + (long + 0.1) * x.speed).toFixed(5)},asetpts=PTS-STARTPTS,${tempo},apad,atrim=0:${long.toFixed(5)},asetpts=PTS-STARTPTS[s${i}]`;
  });
  const joins = cs.slice(1).map((_, i) => `[${i ? "j" + i : "s0"}][s${i + 1}]acrossfade=d=${JOIN}:c1=qsin:c2=qsin[j${i + 1}]`);
  const graph = [`[0:a:0]aresample=48000,asplit=${n}${cs.map((_, i) => `[i${i}]`).join("")}`, ...parts, ...joins].join(";");
  await exec("ffmpeg", ["-v", "error", "-y", "-ss", first.srcIn.toFixed(4), "-t", (sourceTime(last, last.start + last.duration, p.fps) - first.srcIn + 1).toFixed(4), "-i", mediaPath(pid, a.file), "-filter_complex", graph, "-map", n > 1 ? `[j${n - 1}]` : "[s0]", "-t", (seconds + 0.05).toFixed(4), "-c:a", "aac", "-b:a", "256k", "-ar", "48000", mediaPath(pid, file)]);
  const made = await finishDerived(pid, a, id, file, `pitch:${a.id}`, `${a.name.replace(/\.[^.]+$/, "")} (pitch kept)`, false);
  const now = await getProject(pid), still = cs.every((x) => { const y = now.clips.find((z) => z.id === x.id); return y && y.start === x.start && y.duration === x.duration && y.speed === x.speed && y.srcIn === x.srcIn; });
  if (!still) throw new EditError("The clip was changed meanwhile. Try again");
  const clip = { id: uid("c"), kind: "audio" as const, assetId: made.id, name: made.name, start: first.start, duration: frames, volume: first.volume, fadeIn: first.fadeIn, fadeOut: last.fadeOut, ...(first.keyframes?.volume ? { keyframes: { volume: first.keyframes.volume } } : {}) };
  const ops: Op[] = [];
  if (c.kind === "audio") ops.push({ type: "delete", ids: cs.map((x) => x.id) }, { type: "add", clip: { ...clip, trackId: c.trackId } });
  else {
    const free = now.tracks.find((x) => x.kind === "audio" && x.sync && !x.locked && !now.clips.some((y) => y.trackId === x.id && y.start < first.start + frames && y.start + y.duration > first.start))?.id, track = free ?? "A" + (1 + Math.max(0, ...now.tracks.filter((x) => /^A\d+$/.test(x.id)).map((x) => +x.id.slice(1))));
    if (!free) ops.push({ type: "addTrack", kind: "audio", id: track });
    for (const x of cs) { const { volume: _v, ...keyframes } = x.keyframes ?? {}; ops.push({ type: "update", id: x.id, patch: { volume: 0, keyframes } }); }
    ops.push({ type: "add", clip: { ...clip, trackId: track } });
  }
  return (await commit(pid, ops, "Keep the pitch", author, runId)).ids;
}

/** Hold the frame at `frame` for `seconds`, pushing the rest of the timeline along. */
export async function freeze(pid: string, clipId: string, frame: number, seconds: number, author: Author, runId?: string) {
  const p = await getProject(pid), c = p.clips.find((x) => x.id === clipId), a = p.assets.find((x) => x.id === c?.assetId);
  if (!c || c.kind !== "video" || !a || frame < c.start || frame >= c.start + c.duration) throw new EditError("Put the playhead on a video clip first");
  const id = uid("m"), file = id + ".png", t = sourceTime(c, frame, p.fps);
  await exec("ffmpeg", ["-v", "error", "-y", "-ss", t.toFixed(4), "-i", mediaPath(pid, a.file), "-frames:v", "1", mediaPath(pid, file)]);
  const asset: Asset = { id, name: `Freeze ${a.name}`, kind: "image", file, duration: 0, width: a.width, height: a.height, hasAudio: false, status: "ready", madeBy: `freeze:${a.id}` };
  const { id: _i, assetId: _a, srcIn: _s, keyframes: _k, transition: _t, ...style } = c;
  await commit(pid, [{ type: "addAsset", asset }, { type: "add", insert: true, clip: { ...style, id: uid("c"), kind: "image", assetId: id, name: "Freeze frame", start: frame, duration: Math.round(seconds * p.fps), speed: 1, fadeIn: 0, fadeOut: 0 } }], "Freeze frame", author, runId);
}

/** Split clips wherever the shot changes. */
export async function splitScenes(pid: string, clipId: string, author: Author, runId?: string): Promise<number> {
  const p = await getProject(pid), c = p.clips.find((x) => x.id === clipId), a = p.assets.find((x) => x.id === c?.assetId);
  if (!c || c.kind !== "video" || !a) throw new EditError("Choose a video clip");
  const times = await shotChanges(pid, a);
  const cuts = times.map((t) => Math.round(c.start + ((t - c.srcIn) / c.speed) * p.fps)).filter((f, i, l) => f > c.start + 2 && f < c.start + c.duration - 2 && (i === 0 || f - l[i - 1] > 2));
  if (cuts.length) await commit(pid, [...cuts].reverse().map((frame): Op => ({ type: "split", ids: [c.id], frame })), `Split into ${cuts.length + 1} shots`, author, runId);
  return cuts.length;
}

export const snapshot = async (pid: string, frame: number) => renderFrame(await getProject(pid), frame, 99999, "png");

/** Hard link when possible, so saved media takes no extra space. */
export const place = (from: string, to: string) => link(from, to).catch(async (e) => { if (e.code !== "EEXIST") await copyFile(from, to); });
export { importFile };
