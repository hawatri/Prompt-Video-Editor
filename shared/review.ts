// Is this edit ready to post? Rules a careful editor would check by hand, worked out from the timeline.
// The agents run it before they say they are done, the person from the menu, and scripts/bench.mjs to score edits.
import { duck } from "./auto.ts";
import { captionLines, timelineWords } from "./captions.ts";
import { coverSize, isPanned } from "./framing.ts";
import { type Asset, type Clip, type Project, clipEnd, edges, isMedia, mainTrack, projectDuration, sourceTime, trackSilent, valueAt } from "./model.ts";
import type { Op } from "./ops.ts";
import { dubState, isDub } from "./dub.ts";
import { langName } from "./scripts.ts";
import { toTranslate, units } from "./translate.ts";

/** fault: a viewer would call it a mistake. hint: often better otherwise, but may be meant. */
export type Finding = { rule: string; level: "fault" | "hint"; from: number; to: number; text: string; clips: string[]; fix?: { label: string; ops: Op[] } };
export type Review = { findings: Finding[]; faults: number; hints: number };
/** True when the sound at a source time is as loud as speech; null when it was not measured. */
export type Loud = (asset: Asset, t: number) => boolean | null;

/** How far two colours are apart, from 1 (the same) to 21 (black and white), as WCAG counts it. */
export function contrast(a: string, b: string): number {
  const light = (h: string) => { const x = /^#([\da-f]{3})$/i.test(h) ? h.slice(1).replace(/./g, "$&$&") : h.slice(1, 7), [r, g, bl] = [0, 2, 4].map((i) => { const v = parseInt(x.slice(i, i + 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
  const [x, y] = [light(a), light(b)].sort((m, n) => n - m), k = (x + 0.05) / (y + 0.05);
  return Number.isFinite(k) ? k : 21;
}
type Range = [number, number];
const union = (l: Range[]) => [...l].sort((a, b) => a[0] - b[0]).reduce<Range[]>((o, [a, b]) => { const x = o.at(-1); if (x && a <= x[1]) x[1] = Math.max(x[1], b); else o.push([a, b]); return o; }, []);
const holes = (l: Range[], from: number, to: number) => { const o: Range[] = []; let at = from; for (const [a, b] of union(l)) { if (a > at) o.push([at, Math.min(a, to)]); at = Math.max(at, b); } if (at < to) o.push([at, to]); return o.filter(([a, b]) => b > a); };

export function review(p: Project, loud: Loud = () => null): Review {
  const out: Finding[] = [], fps = p.fps, s = (f: number) => (f / fps).toFixed(2) + "s", W = p.width, H = p.height;
  const add = (rule: string, level: Finding["level"], from: number, to: number, clips: Clip[], text: string, fix?: Finding["fix"]) => out.push({ rule, level, from, to, clips: clips.map((c) => c.id), text, ...(fix ? { fix } : {}) });
  const done = () => { out.sort((a, b) => +(a.level === "hint") - +(b.level === "hint") || a.from - b.from); return { findings: out, faults: out.filter((x) => x.level === "fault").length, hints: out.filter((x) => x.level === "hint").length }; };
  if (p.still || !p.clips.some((c) => !c.disabled)) return done();

  const tracks = new Map(p.tracks.map((t) => [t.id, t])), asset = (c: Clip) => p.assets.find((a) => a.id === c.assetId);
  const on = p.clips.filter((c) => !c.disabled && (tracks.get(c.trackId)?.kind === "audio" || !tracks.get(c.trackId)?.hidden)).sort((a, b) => a.start - b.start);
  const footage = on.filter((c) => c.kind === "video" || c.kind === "image" || c.kind === "nest"), drawn = on.filter((c) => c.kind !== "audio" && c.kind !== "captions" && c.kind !== "adjust");
  const main = footage.filter((c) => c.trackId === mainTrack(p)), over = drawn.filter((c) => c.trackId !== mainTrack(p));
  const total = Math.max(...on.map(clipEnd)), last = Math.max(0, ...drawn.map(clipEnd));
  const audible = on.filter((c) => { const t = tracks.get(c.trackId)!; return !trackSilent(p, t) && (t.volume ?? 1) > 0 && (c.kind === "nest" || (isMedia(c) && !!asset(c)?.hasAudio)) && (c.volume > 0 || !!c.keyframes?.volume?.some((k) => k.v > 0)); });
  const words = timelineWords(p), talk = union(words.map((w): Range => [w.from, w.to + fps * 0.4])), speech = new Set(words.map((w) => w.assetId));
  const level = (c: Clip, f: number) => (tracks.get(c.trackId)!.volume ?? 1) * valueAt(c, "volume", f - c.start);

  // Picture
  if (footage.length) {
    for (const [a, b] of holes(drawn.map((c): Range => [c.start, clipEnd(c)]), 0, last)) add("black", "fault", a, b, [], `Black picture for ${b - a} frame${b - a > 1 ? "s" : ""}`);
    if (total > last) {
      const tail = on.filter((c) => clipEnd(c) > last), free = tail.every((c) => c.start < last && !tracks.get(c.trackId)!.locked);
      add("tail", "fault", last, total, tail, `The picture ends ${s(total - last)} before the end, so the video finishes on black`,
        free ? { label: "End with the picture", ops: tail.flatMap((c): Op[] => [{ type: "trim", id: c.id, edge: "end", frame: last }, ...(c.kind === "audio" ? [{ type: "update", id: c.id, patch: { fadeOut: Math.min(Math.round(fps * 0.8), last - c.start) } } as Op] : [])]) } : undefined);
    }
  }
  for (const c of footage) if (!c.ramp && c.duration <= Math.max(2, Math.round(fps * 0.1)) && !on.some((x) => x.trackId === c.trackId && x.id !== c.id && x.assetId === c.assetId && Math.abs(x.srcIn - sourceTime(c, clipEnd(c), fps)) < 0.02 && x.start === clipEnd(c)))
    add("flash", "fault", c.start, clipEnd(c), [c], `“${c.name}” is on screen for only ${c.duration} frame${c.duration > 1 ? "s" : ""}, which looks like a glitch`);
  for (const c of main) {
    const a = asset(c), size = coverSize(a, W, H);
    if (c.kind === "nest" || !size || c.mask || c.rotation || c.crop?.l || c.crop?.r || c.crop?.t || c.crop?.b || footage.some((x) => x !== c && x.start <= c.start && clipEnd(x) >= clipEnd(c))) continue;
    const moves = [...new Set([0, c.duration - 1, ...(["x", "y", "scale"] as const).flatMap((k) => (c.keyframes?.[k] ?? []).map((q) => q.f))])].filter((f) => f >= 0 && f < c.duration);
    const bare = c.fit === "contain" ? undefined : moves.find((f) => { const k = valueAt(c, "scale", f); return Math.abs(valueAt(c, "x", f)) > (W * (k - 1)) / 2 + 2 || Math.abs(valueAt(c, "y", f)) > (H * (k - 1)) / 2 + 2; });
    if (bare !== undefined) add("edges", "fault", c.start + bare, clipEnd(c), [c], `“${c.name}” does not fill the frame, so black shows at its edge. Move it with the framing (pan) instead of x and y, or make it larger`);
    if (c.fit !== "contain" && a?.kind === "video" && size.w > 1.5 && !isPanned(c)) add("framing", "hint", c.start, clipEnd(c), [c], `Only the middle ${Math.round(100 / size.w)}% of “${c.name}” is in frame. If a person moves or stands to one side, let the framing follow them`);
  }

  // The first frame is the picture feeds show before anything plays.
  const first = drawn.filter((c) => c.start === 0), hidden = (c: Clip) => valueAt(c, "opacity", 0) < 0.08 || (!!c.transition && c.transition !== "none" && edges(p, c).enter > 0);
  if (footage.length && first.length && first.every(hidden)) add("firstframe", "hint", 0, 1, first, "The first frame is empty, because everything on it is still fading in. Apps show that frame before the video plays",
    { label: "Start at once", ops: first.map((c): Op => ({ type: "update", id: c.id, patch: { transition: "none", ...(c.keyframes?.opacity ? { keyframes: { ...c.keyframes, opacity: undefined } } : {}), ...(c.opacity < 0.08 ? { opacity: 1 } : {}) } })) });

  // Cuts
  for (const c of on.filter((c) => isMedia(c) && speech.has(c.assetId!) && audible.includes(c))) {
    const a = asset(c)!, end = sourceTime(c, clipEnd(c), fps), same = on.filter((x) => x !== c && x.assetId === c.assetId && x.trackId === c.trackId);
    for (const [edge, t, f] of [["start", c.srcIn, c.start], ["end", end, clipEnd(c)]] as const) {
      if (t < 0.05 || t > a.duration - 0.05 || same.some((x) => (edge === "start" ? clipEnd(x) === c.start && Math.abs(sourceTime(x, clipEnd(x), fps) - t) < 0.06 : x.start === clipEnd(c) && Math.abs(x.srcIn - t) < 0.06))) continue;
      if (edge === "start" ? c.fadeIn > 2 : c.fadeOut > 2) continue;
      // Transcript times drift, so two witnesses are needed: well inside a word, and as loud as speech.
      const w = a.transcript?.words.find((x) => t > x.s + 0.09 && t < x.e - 0.09);
      if (w && loud(a, t) !== false && !(a.silences ?? []).some(([x, y]) => t >= x - 0.05 && t <= y + 0.05))
        add("clipped", "fault", Math.max(0, f - 1), f, [c], `The cut at the ${edge} of “${c.name}” falls inside the word “${w.t.trim()}”`);
    }
    for (const [x, y] of a.silences ?? []) {
      const q0 = Math.max(x, c.srcIn), q1 = Math.min(y, end), at = (t: number) => Math.round(c.start + ((t - c.srcIn) / c.speed) * fps);
      if (q1 - q0 < 0.9 * c.speed) continue;
      const from = at(q0 + (q0 > c.srcIn + 0.01 ? 0.12 : 0)), to = at(q1 - (q1 < end - 0.01 ? 0.12 : 0));
      if (to - from >= fps * 0.5) add("pause", "hint", from, to, [c], `Nothing is said for ${s(to - from)}`, c.trackId === mainTrack(p) ? { label: "Cut the pause", ops: [{ type: "cutRange", from, to }] } : undefined);
    }
  }
  const spoken = main.filter((c) => speech.has(c.assetId ?? ""));
  spoken.forEach((c, i) => { for (const b of spoken.slice(i + 1)) if (b.assetId === c.assetId) {
    const same = Math.min(sourceTime(c, clipEnd(c), fps), sourceTime(b, clipEnd(b), fps)) - Math.max(c.srcIn, b.srcIn);
    if (same > 0.6) add("repeat", "hint", b.start, clipEnd(b), [c, b], `${same.toFixed(1)}s of “${b.name}” was already used at ${s(c.start)}`);
  } });
  const jumps = spoken.filter((c) => { const b = spoken.find((x) => clipEnd(x) === c.start && x.assetId === c.assetId), gap = b ? c.srcIn - sourceTime(b, clipEnd(b), fps) : 0;
    return b && gap > 0.1 && gap < 30 && Math.abs(valueAt(c, "scale", 0) - valueAt(b, "scale", b.duration)) < 0.04 && (!c.transition || c.transition === "none") && !c.angles && !over.some((x) => x.kind !== "text" && x.start < c.start && clipEnd(x) > c.start); });
  if (jumps.length > 2) add("jumps", "hint", jumps[0].start, jumps.at(-1)!.start, jumps, `${jumps.length} jump cuts are not hidden. A small punch-in on every other one, or B-roll, makes them look meant`,
    { label: "Punch in on every other", ops: jumps.filter((c, i) => i % 2 === 0 && !c.keyframes?.scale).map((c): Op => ({ type: "update", id: c.id, patch: { scale: +(c.scale * 1.12).toFixed(3) } })) });
  const longest = H > W ? 9 : 16, change = [...new Set([0, last, ...drawn.flatMap((c) => [c.start, clipEnd(c), ...Object.entries(c.keyframes ?? {}).flatMap(([k, l]) => (k === "volume" ? [] : l!.map((q) => c.start + q.f)))])])].filter((f) => f >= 0 && f <= last).sort((a, b) => a - b);
  if (footage.length) for (let i = 1; i < change.length; i++) if (change[i] - change[i - 1] > longest * fps) add("static", "hint", change[i - 1], change[i], main.filter((c) => c.start < change[i] && clipEnd(c) > change[i - 1]), `One shot runs for ${s(change[i] - change[i - 1])} without a cut, movement or graphic`);
  if (words.length && total > fps * 6 && words[0].from > fps * 1.5 && !on.some((c) => (c.kind === "text" || c.kind === "motion") && c.start < fps)) add("opening", "hint", 0, Math.round(words[0].from), [], `The first word comes after ${s(words[0].from)}, and no text holds the viewer until then`);

  // Words on screen
  const caps = on.filter((c) => c.kind === "captions"), lines = new Map(caps.map((c) => [c.id, captionLines(p, c)]));
  for (const c of on.filter((c) => c.kind === "text" && c.text?.trim())) {
    const text = c.text!.trim(), size = (c.fontSize ?? Math.min(W, H) * 0.085) * c.scale, need = Math.max(0.7, 0.35 + text.length / 19) * fps, y = valueAt(c, "y", c.duration / 2), x = valueAt(c, "x", c.duration / 2);
    const long = Math.max(...text.split(/\s+/).map((w) => w.length)) * size * (/Anton|Bebas/.test(c.font ?? "") ? 0.4 : 0.52), high = (text.split("\n").length * size * 1.12) / 2, first = text.split("\n")[0], name = `“${first.length > 32 ? first.slice(0, 32).replace(/\s+\S*$/, "") + "…" : first}”`;
    if (c.duration < need * 0.62) add("reading", "fault", c.start, clipEnd(c), [c], `${name} is gone after ${s(c.duration)}; reading it takes about ${s(need)}`);
    else if (c.duration < need * 0.9) add("reading", "hint", c.start, clipEnd(c), [c], `${name} is short on screen: ${s(c.duration)}, where about ${s(need)} is comfortable`);
    if (Math.abs(y) + high > H / 2 + 4 || (!c.rotation && Math.abs(x) + long / 2 > W / 2 + 4)) add("offscreen", "fault", c.start, clipEnd(c), [c], `${name} runs out of the frame`);
    else if (H > W && !c.behind && (y - high < -H * 0.42 || y + high > H * 0.33)) add("buttons", "hint", c.start, clipEnd(c), [c], `${name} sits where apps put their buttons and text`);
    else if (H > W && !c.behind && !c.rotation && y + high > H * 0.02 && x + long / 2 > W * 0.39) add("buttons", "hint", c.start, clipEnd(c), [c], `${name} runs under the buttons that apps put at the right side`);
    if ((c.textStyle === "box" || c.textStyle === "marker") && c.color && contrast(c.color, c.accent ?? "#ffd23f") < 1.6) add("contrast", "fault", c.start, clipEnd(c), [c], `${name} can hardly be read: the letters have almost the colour of their box`);
    if (size < Math.min(W, H) * 0.028) add("small", "hint", c.start, clipEnd(c), [c], `${name} is too small to read on a phone`);
    for (const k of caps) {
      const ky = valueAt(k, "y", 0), half = (k.fontSize ?? Math.min(W, H) * 0.068) * k.scale, hit = lines.get(k.id)!.find((l) => l.from < clipEnd(c) && l.to > c.start && l.from < clipEnd(k) && l.to > k.start);
      if (hit && Math.abs(ky - y) < half + high - 4 && !c.behind) { add("overlap", "fault", Math.max(c.start, Math.round(hit.from)), Math.min(clipEnd(c), Math.round(hit.to)), [c, k], `${name} lies on top of the captions`); break; }
    }
  }
  if (words.length >= 15 && H >= W && !caps.length) add("captions", "hint", 0, total, [], "Somebody speaks, but there are no captions. Most people watch vertical video without sound");
  // Each language is judged by itself: together its clips have to cover what is said, and a translation only what it can show.
  for (const lang of new Set(caps.map((c) => c.lang ?? ""))) {
    const mine = caps.filter((c) => (c.lang ?? "") === lang), k = mine[0], lost = words.filter((w) => mine.every((c) => w.to <= c.start || w.from >= clipEnd(c))), what = lang ? `${langName(lang)} captions` : "captions";
    if (lost.length > 2) add("captions", "fault", Math.round(lost[0].from), Math.round(lost.at(-1)!.to), [k], `${lost.length} spoken words have no ${what}, because the captions clip is too short`, tracks.get(k.trackId)!.locked || mine.length > 1 ? undefined : { label: "Caption the whole video", ops: [{ type: "trim", id: k.id, edge: "start", frame: 0 }, { type: "trim", id: k.id, edge: "end", frame: total }] });
    if (!lang) continue;
    const seen = (from: number, to: number) => mine.some((c) => c.start < to && clipEnd(c) > from), none = units(p, lang).missing.flat().filter((w) => seen(w.from, w.to)), old = toTranslate(p, lang).filter((x) => x.why !== "new" && seen(x.at * fps, (x.at + x.seconds) * fps));
    if (none.length) add("translation", "fault", Math.round(Math.min(...none.map((w) => w.from))), Math.round(Math.max(...none.map((w) => w.to))), [k], `${none.length} spoken word${none.length > 1 ? "s have" : " has"} no ${langName(lang)} translation yet, so nothing shows there`);
    if (old.length) add("translation", "hint", Math.round(old[0].at * fps), Math.round((old.at(-1)!.at + old.at(-1)!.seconds) * fps), [k], `${old.length} ${langName(lang)} phrase${old.length > 1 ? "s were" : " was"} translated before the words were corrected or cut. Translate captions again to update ${old.length > 1 ? "them" : "it"}`);
  }
  const dub = dubState(p);
  if (dub?.wrong) add("dub", "hint", 0, total, [], `The dubbed voice no longer matches the edit in ${dub.wrong} place${dub.wrong > 1 ? "s" : ""}. Make the dub again to line it up`);

  // Sound
  if (!audible.length && total > fps * 2) add("silent", "fault", 0, total, [], "The video has no sound at all");
  const beds = audible.filter((c) => c.kind === "audio" && !speech.has(c.assetId!) && !isDub(asset(c)) && c.duration >= fps * 5);
  for (const c of beds) {
    const under = talk.map(([a, b]): Range => [Math.max(a, c.start), Math.min(b, clipEnd(c))]).filter(([a, b]) => b - a > fps * 0.5), bad = under.filter(([a, b]) => level(c, (a + b) / 2) > 0.32);
    if (bad.reduce((n, [a, b]) => n + b - a, 0) > fps * 1.5) add("music", "fault", Math.round(bad[0][0]), Math.round(bad.at(-1)![1]), [c], `“${c.name}” plays at ${Math.round(level(c, (bad[0][0] + bad[0][1]) / 2) * 100)}% while somebody speaks; about 10 to 15% keeps the words clear`, { label: "Lower it under speech", ops: duck(p, [c.id]) });
    if (clipEnd(c) >= last - fps * 0.3 && c.fadeOut < fps * 0.25 && !c.keyframes?.volume?.some((k) => k.f >= c.duration - fps && k.v < 0.02) && sourceTime(c, clipEnd(c), fps) < asset(c)!.duration - 0.3) add("ending", "hint", clipEnd(c) - 1, clipEnd(c), [c], `“${c.name}” stops dead at the end`, { label: "Fade it out", ops: [{ type: "update", id: c.id, patch: { fadeOut: Math.min(Math.round(fps * 1.2), c.duration) } }] });
  }
  return done();
}

/** The same, in words for an agent. */
export function reviewText(p: Project, r: Review): string {
  const s = (f: number) => (f / p.fps).toFixed(3);
  if (!r.findings.length) return "Nothing found. These are only the rules that can be measured: still look at finished frames for taste, framing and faces.";
  const row = (x: Finding) => `- ${s(x.from)}-${s(x.to)} ${x.text}${x.clips.length ? ` [${x.clips.slice(0, 8).join(", ")}]` : ""}`;
  return [["FAULTS, fix these unless the person asked for them", "fault"], ["HINTS, use your judgement; leave what is meant", "hint"]].flatMap(([title, l]) => { const mine = r.findings.filter((x) => x.level === l); return mine.length ? [title, ...mine.slice(0, 25).map(row), ...(mine.length > 25 ? [`and ${mine.length - 25} more`] : [])] : []; }).join("\n");
}
