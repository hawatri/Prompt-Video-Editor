// Shorts from a long video, and other openings for the same one. What can be worked out without a computer
// watching is here: whole sentences, the checks on what an agent picked, and the first cut of a short.
import { type CaptionWord, timelineWords } from "./captions.ts";
import { type Asset, type Clip, type Keyframe, type Project, type Track, allClips, clipEnd, isMedia, mainTrack, newProject, projectDuration, sourceTime, trackSilent } from "./model.ts";
import { flat } from "./nest.ts";
import { type Op, EditError, applyOps } from "./ops.ts";

/** Where a project came from: a short cut out of a longer one, or the same video with another opening. */
export type From = {
  id: string; name: string; kind: "short" | "opening"; at: number; // the project it was made from, and when
  todo?: ("frame" | "agent")[]; // promised and not finished yet; this is what survives a restart
  problem?: string; // why the last step did not work
  run?: string; hook?: string; reason?: string; range?: [number, number]; media?: string; // shorts: seconds in the source, and which file when it was not the timeline
  idea?: string; brief?: string; base?: string; // openings: the direction, what the agent is told, and a fingerprint of the original at that time
};
/** What the person chose in the dialog. It binds the agent's tool, whatever the agent passes. */
export type ShortsWish = { count: number; length: number; captions: boolean; polish: boolean };
export type Pick = { from: number; to: number; hook: string; title: string; reason?: string };

export const MOST_SHORTS = 10, SHORTEST = 8, LONGEST = 180;
/** A request for several shorts is a reading job for one agent, not a first edit for a crew. */
export const wantsShorts = (t: string) => /\b(\d+|two|three|four|five|six|seven|eight|nine|ten|some|a few|several|multiple)\s+(\w+\s+){0,2}(shorts|reels|clips|tiktoks)\b[^.]*\b(from|out of|of) (this|the|my|it)\b/i.test(t);

const END = /[.!?…।॥。！？؟۔]["'”’)\]]*$/, TITLE = /^(mr|mrs|ms|dr|st|vs|etc|no|prof|e\.g|i\.e)\.$/i;
export type Sentence = { first: number; last: number; from: number; to: number; text: string }; // word numbers, frames
/** What is said, in sentences. A transcript without full stops is split at the pauses. */
export function sentences(words: CaptionWord[], fps: number): Sentence[] {
  const ends = (w: CaptionWord) => END.test(w.t) && !TITLE.test(w.t), dotted = words.filter(ends).length >= words.length / 40, out: Sentence[] = [];
  let first = 0;
  words.forEach((w, i) => {
    const gap = i + 1 < words.length ? words[i + 1].from - w.to : Infinity;
    if (!(gap === Infinity || (dotted ? ends(w) || gap > fps * 3 : gap >= fps * 0.5))) return;
    out.push({ first, last: i, from: words[first].from, to: w.to, text: words.slice(first, i + 1).map((x) => x.t).join(" ") });
    first = i + 1;
  });
  return out;
}

const near = <T,>(l: T[], at: (x: T) => number, to: number) => l.reduce<T | null>((a, b) => (!a || Math.abs(at(b) - to) < Math.abs(at(a) - to) ? b : a), null);
/** The whole sentences closest to a stretch. In a long run without a full stop, a breath has to do. */
export function fit(words: CaptionWord[], said: Sentence[], from: number, to: number, fps: number): { first: number; last: number } | null {
  const reach = fps * 6, breath = (i: number) => words[i].from - (words[i - 1]?.to ?? -Infinity) >= fps * 0.25, all = words.map((_, i) => i);
  const s = near(said, (x) => x.from, from);
  if (!s) return null;
  const loose = (l: number[], at: (i: number) => number, t: number) => { const b = near(l, at, t); return b !== null && Math.abs(at(b) - t) < fps * 2 ? b : null; };
  const first = Math.abs(s.from - from) <= reach ? s.first : loose(all.filter(breath), (i) => words[i].from, from) ?? near(all, (i) => words[i].from, from)!;
  const e = near(said.filter((x) => x.last > first), (x) => x.to, to);
  if (!e) return null;
  const last = Math.abs(e.to - to) <= reach ? e.last : loose(all.filter((i) => i > first && (i + 1 === words.length || breath(i + 1))), (i) => words[i].to, to) ?? near(all.filter((i) => i > first), (i) => words[i].to, to)!;
  return { first, last };
}

const n1 = (x: number) => x.toFixed(1);
export type Fitted = Pick & { first: number; last: number };
/** Check what was picked, all of it at once, so an agent can put everything right in one go. */
export function checkPicks(p: Project, picks: Pick[], o: { count?: number; length?: number; taken?: [number, number][] } = {}): { fits: Fitted[]; problems: string[] } {
  const words = timelineWords(p), said = sentences(words, p.fps), end = projectDuration(p) / p.fps, problems: string[] = [], fits: Fitted[] = [], s = (f: number) => f / p.fps;
  if (!words.length) return { fits, problems: ["Nobody is heard speaking there, or there is no transcript yet. Shorts are found by what is said."] };
  const most = Math.min(o.count ?? MOST_SHORTS, MOST_SHORTS) - (o.taken?.length ?? 0);
  if (picks.length > most) problems.push(most > 0 ? `${picks.length} shorts are too many: ${most} at most. Keep the strongest.` : "All the shorts asked for are made already.");
  const used: { name: string; at: [number, number] }[] = (o.taken ?? []).map((at) => ({ name: "a short that was already made", at }));
  picks.forEach((x, i) => {
    const name = `Short ${i + 1} (${n1(x.from)}-${n1(x.to)}s)`, bad = (t: string) => void problems.push(`${name}: ${t}`);
    if (!(x.from >= 0) || !(x.to > x.from) || x.to > end + 1) return bad(`this is not inside the source, which runs from 0 to ${n1(end)}s.`);
    if (!x.hook.trim() || !x.title.trim()) return bad("it needs a hook and a title.");
    const f = fit(words, said, x.from * p.fps, x.to * p.fps, p.fps);
    if (!f) return bad("no whole sentence was found there.");
    const at: [number, number] = [s(words[f.first].from), s(words[f.last].to)], len = at[1] - at[0], where = `whole sentences there run ${n1(at[0])}-${n1(at[1])}s, which is ${n1(len)}s`;
    if (at[0] > x.to || at[1] < x.from) return bad(`nobody speaks there. The nearest ${where}.`);
    const lo = o.length ? Math.max(SHORTEST, o.length * 0.5) : SHORTEST, hi = o.length ? Math.min(LONGEST, o.length * 1.6) : LONGEST;
    if (len < lo || len > hi) return bad(`${where}; it has to be ${n1(lo)} to ${n1(hi)}s.`);
    const hit = used.find((u) => Math.min(u.at[1], at[1]) - Math.max(u.at[0], at[0]) > 0.2 * Math.min(len, u.at[1] - u.at[0]));
    if (hit) return bad(`it shares too much with ${hit.name}. Choose another moment.`);
    used.push({ name, at });
    fits.push({ ...x, ...f });
  });
  return { fits, problems };
}

/** The talk alone on a timeline in the shape of a short: picture and voices, without titles, captions, music or effects made for the long video. */
export function stage(p: Project, media?: Asset, W = 1080, H = 1920): Project {
  const assets = p.assets.filter((a) => a.role !== "reference" && a.status === "ready"), bare = { ...newProject(p.id, p.name), fps: p.fps, width: W, height: H, assets };
  if (media) return applyOps(bare, [{ type: "add", clip: { kind: media.kind, assetId: media.id, trackId: "V1", start: 0, duration: Math.floor(media.duration * p.fps) } }], true).project;
  const q = flat(p), heard = new Set(timelineWords(q).map((w) => w.assetId)), shown = new Map(q.tracks.map((t) => [t.id, t]));
  const kx = W / p.width, ky = H / p.height, keys = (l: Keyframe[] | undefined, k: number) => l?.map((x) => ({ ...x, v: x.v * k }));
  const raw = q.clips.find((c) => c.assetId && !c.disabled && !assets.some((a) => a.id === c.assetId));
  if (raw) throw new EditError(`${raw.name} is still being prepared. Try again in a moment.`);
  const clips = q.clips.filter((c) => { const t = shown.get(c.trackId)!; return !c.disabled && (c.kind === "audio" ? heard.has(c.assetId!) && !trackSilent(q, t) : !t.hidden && ["video", "image", "adjust"].includes(c.kind)); }).map((c0): Clip => {
    const c = structuredClone(c0), { x, y, ...rest } = c.keyframes ?? {};
    return { ...c, x: c.x * kx, y: c.y * ky, ...(c.trackId === mainTrack(q) ? { fit: "cover" as const } : {}), ...(c.keyframes ? { keyframes: { ...rest, ...(x ? { x: keys(x, kx) } : {}), ...(y ? { y: keys(y, ky) } : {}) } } : {}) };
  });
  // Every track follows the cuts here, and none keeps a state that was meant for the long video.
  const names = new Map<string, string>(), taken = new Set([...bare.tracks, ...q.tracks].map((t) => t.id)), id = (t: Track) => { if (!t.id.includes("/")) return t.id; let n = 1; const k = t.kind === "audio" ? "A" : "V"; while (taken.has(k + n)) n++; taken.add(k + n); return k + n; };
  const used = q.tracks.filter((t) => t.id === mainTrack(q) || bare.tracks.some((b) => b.id === t.id) || clips.some((c) => c.trackId === t.id));
  const tracks = used.map((t): Track => { names.set(t.id, id(t)); return { id: names.get(t.id)!, name: t.name, kind: t.kind, sync: true, ...(trackSilent(q, t) ? { muted: true } : {}), ...(t.volume !== undefined ? { volume: t.volume } : {}) }; });
  for (const b of bare.tracks) if (!tracks.some((t) => t.id === b.id)) tracks.push(b);
  return { ...bare, tracks, clips: clips.map((c) => ({ ...c, trackId: names.get(c.trackId)! })) };
}

/** Moves a cut to the real edge of a word: source seconds in, source seconds out. */
export type Snap = (assetId: string, t: number, edge: "in" | "out") => number;
/** Frames where a run of words really starts and ends. */
export function edgesOf(p: Project, words: CaptionWord[], first: number, last: number, snap: Snap = (_a, t, e) => (e === "in" ? t - 0.05 : t + 0.1)): [number, number] {
  const place = (w: CaptionWord, edge: "in" | "out") => {
    const at = edge === "in" ? w.from : w.to, c = p.clips.find((x) => isMedia(x) && x.assetId === w.assetId && x.start <= (w.from + w.to) / 2 && clipEnd(x) > (w.from + w.to) / 2);
    if (!c) return Math.round(at);
    const t = snap(w.assetId, sourceTime(c, at, p.fps), edge), f = c.start + ((t - c.srcIn) / c.speed) * p.fps;
    return edge === "in" ? Math.max(c.start, Math.floor(f)) : Math.min(clipEnd(c), Math.ceil(f));
  };
  const a = place(words[first], "in");
  return [a, Math.max(a + 1, place(words[last], "out"))];
}

/** Lines of a hook, balanced, and as large as fits. */
export function hookLines(text: string, W: number): { text: string; size: number } {
  const words = text.replace(/\s+/g, " ").trim().split(" "), whole = words.join(" "), rows = Math.min(3, Math.max(1, Math.ceil(whole.length / 18))), want = whole.length / rows, out: string[] = [""];
  for (const w of words) { const l = out.at(-1)!; if (l && out.length < rows && l.length + 1 + w.length / 2 > want) out.push(w); else out[out.length - 1] = l ? `${l} ${w}` : w; }
  return { text: out.join("\n"), size: Math.round(Math.min(W * 0.078, (W * 0.8) / (0.6 * Math.max(...out.map((l) => l.length))))) };
}

/** The finished first cut of a short: `at` is its stretch on the stage in frames. Pauses go, the hook and the captions come. */
export function cutShort(q: Project, at: [number, number], o: { hook: string; captions: boolean; pauses: (p: Project, track: string) => [number, number][] }): Project {
  const end = projectDuration(q);
  let p = applyOps(q, [...(at[1] < end ? [{ type: "cutRange", from: at[1], to: end } as Op] : []), ...(at[0] > 0 ? [{ type: "cutRange", from: 0, to: at[0] } as Op] : [])], true).project;
  const said = timelineWords(p), voices = new Set(p.clips.filter((c) => isMedia(c) && said.some((w) => w.assetId === c.assetId)).map((c) => c.trackId));
  // Silent in one recording is not silent when another one speaks.
  const quiet = [...voices].flatMap((t) => o.pauses(p, t)).filter(([a, b]) => !said.some((w) => w.from < b && w.to > a)).sort((a, b) => a[0] - b[0]).reduce<[number, number][]>((l, [a, b]) => { const x = l.at(-1); if (x && a <= x[1]) x[1] = Math.max(x[1], b); else l.push([a, b]); return l; }, []);
  p = applyOps(p, quiet.reverse().map(([from, to]): Op => ({ type: "cutRange", from, to })), true).project;
  if (!p.clips.some((c) => c.kind === "video" || c.kind === "image")) throw new EditError("There is no picture in that stretch");
  const ops: Op[] = [], total = projectDuration(p), main = p.clips.filter((c) => c.trackId === mainTrack(p) && c.kind === "video").sort((a, b) => a.start - b.start);
  // Jump cuts look meant when the picture comes a little closer, but not at every breath.
  if (main.every((c) => c.scale === 1 && !c.keyframes?.scale && !c.transition)) {
    let close = false, since = 0;
    main.forEach((c, i) => { const b = main[i - 1]; if (b && clipEnd(b) === c.start && b.assetId === c.assetId && c.srcIn - sourceTime(b, clipEnd(b), p.fps) > 0.05 && c.start - since >= p.fps * 2) { close = !close; since = c.start; } if (close) ops.push({ type: "update", id: c.id, patch: { scale: 1.1 } }); });
  }
  const h = hookLines(o.hook, p.width), rows = h.text.split("\n").length, long = Math.round(Math.max(2.2, Math.min(5, (0.35 + h.text.length / 19) * 1.15)) * p.fps), top = p.tracks.some((t) => t.id === "V3") ? "V3" : undefined;
  ops.push({ type: "add", clip: { kind: "text", name: "Hook", text: h.text, trackId: top, start: 0, duration: Math.min(total, long), textStyle: "box", accent: "#ffffff", font: "Poppins", fontSize: h.size, animation: "pop", y: Math.round(-p.height * 0.365 + (rows * 1.12 * h.size) / 2 + h.size * 0.2) } });
  if (o.captions) ops.push({ type: "add", clip: { kind: "captions", name: "Captions", start: 0, duration: total, trackId: p.tracks.some((t) => t.id === "V4") ? "V4" : undefined, textStyle: "highlight", wordsPerLine: 3, y: Math.round(p.height * 0.18) } });
  p = applyOps(p, ops, true).project;
  const used = new Set(allClips(p.clips).map((c) => c.assetId));
  return { ...p, assets: [...p.assets.filter((a) => used.has(a.id)), ...p.assets.filter((a) => !used.has(a.id))] };
}

/* ---- other openings ---- */
export const OPENING = 5; // seconds an agent may change
export const OPENINGS = [
  { name: "Strongest line first", brief: "Cold open: find the single strongest, most surprising sentence anywhere in the video and put it first, complete, then go into the video as it was. No title over it; the words do the work." },
  { name: "Question on screen", brief: "Open with a question the viewer wants answered: a large designed title in the first half second, readable without sound, over the best picture of the video. The speech starts at once under it." },
  { name: "Straight to the point", brief: "No introduction at all: cut greetings, names and run-up, so the first word is already the point. Quick cuts, punch-ins and movement in the first seconds. No question, no cold open from later in the video." },
  { name: "Show it first", brief: "Open on pictures instead of the speaker: two to four short, strong shots or one designed motion graphic that shows the result or the subject, while the voice begins underneath." },
] as const;
export const openingBrief = (i: number, n: number, wish: string) => `This project is a copy of a finished video, made to try another opening. It is option ${i + 1} of ${n}, and the options have to be clearly different, so stay with this direction:
${OPENINGS[i].brief}${wish ? `\nWhat the person wants from the opening: ${wish}` : ""}
Change only the first ${OPENING} seconds or so. Everything after the opening stays exactly as it is, only earlier or later. Keep its look: same fonts, colours and caption style. Look at frames from the first seconds when you are done, and run check_edit; leave faults later in the video alone.`;
export const polishBrief = (f: From) => `This vertical short was cut automatically from the longer video “${f.name}”. The words, the captions, the framing and a hook title are in place${f.hook ? ` (hook: “${f.hook}”)` : ""}. Make it ready to post without changing what is said:
- Read the transcript of the timeline and look at frames. Correct misheard words. If the first sentence starts slowly, trim to where it gets interesting; never cut inside a sentence.
- Improve the hook title if you can design a better one, keep it clear of the face, and check that captions and title never overlap.
- Add little: a punch-in or one or two pieces of B-roll or a graphic where the words call for it. End on the last word, not after it.
- Run check_edit, fix the faults, and run it once more.`;

/** A text that differs whenever the edit differs, for telling whether two projects show the same video. */
export const editText = (p: Project) => JSON.stringify([p.width, p.height, p.fps, p.tracks, [...p.clips].sort((a, b) => a.start - b.start || (a.id < b.id ? -1 : 1)), p.assets.filter((a) => allClips(p.clips).some((c) => c.assetId === a.id)).sort((a, b) => (a.id < b.id ? -1 : 1)).map((a) => [a.id, a.transcript?.words.map((w) => w.t).join(" ")])]);

/** Did an agent that should only touch the opening also change what comes later? Compared from the end, since a new opening may be longer or shorter. */
export function laterChanged(a: Project, b: Project, after = OPENING * 2): boolean {
  const main = (p: Project) => p.clips.filter((c) => c.trackId === mainTrack(p) && !c.disabled), [ca, cb] = [main(a), main(b)], ea = Math.max(0, ...ca.map(clipEnd)), eb = Math.max(0, ...cb.map(clipEnd));
  const at = (p: Project, cs: Clip[], f: number) => { const c = cs.find((x) => x.start <= f && clipEnd(x) > f); return c ? [c.assetId ?? c.kind, sourceTime(c, f, p.fps)] as const : null; };
  let n = 0, off = 0;
  for (let back = Math.round(a.fps / 2); ea - back > after * a.fps; back += a.fps) {
    const x = at(a, ca, ea - back), y = at(b, cb, eb - back);
    n++;
    if (!!x !== !!y || (x && y && (x[0] !== y[0] || Math.abs(x[1] - y[1]) > 0.15))) off++;
  }
  return off > n * 0.05;
}
