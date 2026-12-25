// Speech clean-up: fillers, stutters, sentences said twice and long pauses on the current timeline, each as a cut
// that the person approves. Works out what to suggest; measured sound (Ear) decides exactly where to cut.
import { type CaptionWord, timelineWords } from "./captions.ts";
import { type Clip, type Project, clipEnd, isMedia, sourceTime } from "./model.ts";
import { flat } from "./nest.ts";
import type { Op } from "./ops.ts";

export const SLIPS = { filler: "Filler words", repeat: "Stutters and repeated words", take: "Said twice, or started again", pause: "Long pauses" } as const;
/** `on`: sure enough to be chosen from the start. `before` and `after` are the words around it, which stay. */
export type Slip = { id: string; kind: keyof typeof SLIPS; sure: "high" | "medium" | "low"; on: boolean; from: number; to: number; text: string; before: string; after: string; note?: string };
export type Cleanup = { updatedAt: number; slips: Slip[]; words: number };

/** The measured sound of one file, by source seconds. */
export type Ear = {
  /** The real edge of the voice near t, between two limits. "out": where it dies away, "in": just before it starts. */
  snap: (t: number, edge: "in" | "out", low: number, high: number) => number;
  loud: (t: number) => boolean;
};

const PAUSE = 0.7, LONG = 1.2, KEEP = 0.15; // seconds
const norm = (t: string) => t.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, "");
const set = (s: string) => new Set(s.split(" "));
const ENDS = /[.!?।…]["'”’)]*$/, PUNCT = /[,.!?।…;:–—-]["'”’)]*$/, NUMBER = /^\p{N}+$/u;
// Small words nobody repeats on purpose...
const SMALL = set("i a an the and or but to of for with my your his our their this we they he she was were are be been have if as at by from can could would should will i'm im its it's thats what when how because कि और का के की को से में मैं हम ki ka ke ko se mein main");
// ...small words that do stand twice in good sentences ("I know that that works"), so only a suggestion...
const TWICE = set("that had is it in on her do so you up out");
// ...and words that are repeated for effect, in answers and in counting. Hindi doubles words as grammar.
const MEANT = set("very really so no yes yeah yep ok okay bye now never more many much long far big please wait go stop hey hello hi ha again same blah knock well there right come on thank thanks you all every on and over good true wow oh हाँ हां नहीं बहुत धीरे कभी अलग बार जल्दी साथ nahi nahin haan bahut dheere kabhi alag baar jaldi saath chalo accha acha zero one two three four five six seven eight nine ten hundred thousand");
const HINDI = set("matlab haan toh मतलब हाँ हां तो"), AGAIN = /\b(sorry|again|let me|start over|one more|redo|oops|wait|scratch that|take (one|two|three|\d))\b/i;

type W = CaptionWord & { key: string; clip: Clip; s: number; e: number; lang: string; n: number };

/** What is said on each track that a cut would shorten, with the clip and source times of every word. */
function said(p: Project): W[][] {
  const f = flat(p), by = new Map<string, W[]>(), tracks = new Map(f.tracks.map((t) => [t.id, t]));
  for (const c of f.clips) {
    const t = tracks.get(c.trackId);
    if (!isMedia(c) || c.disabled || !t?.sync || t.locked) continue;
    const a = f.assets.find((x) => x.id === c.assetId);
    if (!a?.transcript?.words.length) continue;
    const list = by.get(c.trackId) ?? by.set(c.trackId, []).get(c.trackId)!;
    for (const w of timelineWords({ ...f, clips: [c] })) { const x = a.transcript.words[w.index]; list.push({ ...w, key: norm(w.t), clip: c, s: x.s, e: x.e, lang: a.transcript.language.slice(0, 2).toLowerCase(), n: 0 }); }
  }
  return [...by.values()].map((l) => l.filter((w) => w.key).sort((a, b) => a.from - b.from).map((w, n) => ({ ...w, n })));
}

const english = (w: W) => !w.lang || w.lang === "en" || w.lang === "hi" || w.lang === "ur";
/** A sound that is only ever a filler. "um" and "er" are ordinary words in German and Portuguese. */
const hum = (w: W) => (!/^\p{Lu}{2,}$/u.test(w.t.replace(/\P{L}/gu, "")) && (english(w) ? /^(u+h+m*|u+m+|e+r+m*|e+h+m+|h+m+|m{2,})$/ : /^(u+h+m*|e+h+m+|h+m+)$/).test(w.key)) || /^(उम+|अम+|हम्म+)$/u.test(w.key);

export function findSlips(p: Project, ear: (assetId: string) => Ear | null = () => null): Slip[] {
  const out: Slip[] = [], lists = said(p), fps = p.fps;
  if (p.still) return out;
  for (const l of lists) {
    const others = lists.filter((x) => x !== l).flat(), gap = (i: number) => (l[i] && l[i + 1] ? (l[i + 1].from - l[i].to) / fps : Infinity);
    const free = (from: number, to: number) => !others.some((w) => w.from < to - 1 && w.to > from + 1);
    const line = (a: number, b: number) => l.slice(Math.max(0, a), Math.max(0, b)).map((w) => w.t).join(" ");
    const frame = (c: Clip, t: number) => c.start + ((t - c.srcIn) / c.speed) * fps;
    const inside: [number, number][] = [];
    const add = (kind: Slip["kind"], a: number, b: number, sure: Slip["sure"], note?: string) => {
      if (kind !== "take" && inside.some(([x, y]) => a >= x && b <= y)) return;
      const cut = edges(a, b);
      if (!cut || cut.to - cut.from < 2) return;
      if (kind === "take") inside.push([a, b]);
      const alone = free(cut.from, cut.to);
      if (!alone) { sure = "low"; note = "Somebody else speaks at the same time"; } else if (cut.tight && sure === "high") { sure = "medium"; note = "Runs into the word next to it, so listen first"; }
      out.push({ id: `${kind[0]}-${l[a].clip.id}-${l[a].index}-${l[b].index}`, kind, sure, on: sure === "high", from: cut.from, to: cut.to, text: line(a, b + 1), before: line(a - 5, a), after: line(b + 1, b + 6), ...(note ? { note } : {}) });
    };

    /** Where to cut so that words a..b go and their neighbours stay whole, with a natural breath between those. */
    function edges(a: number, b: number): { from: number; to: number; tight: boolean } | null {
      const x = l[a], y = l[b], prev = l[a - 1]?.clip === x.clip ? l[a - 1] : null, next = l[b + 1]?.clip === y.clip ? l[b + 1] : null;
      const mid = (w: W) => (w.s + w.e) / 2, h0 = ear(x.assetId), h1 = ear(y.assetId), end = sourceTime(y.clip, clipEnd(y.clip), fps);
      const half = (u: W, v: W) => (u.e + v.s) / 2;
      let t0 = prev ? (h0 ? h0.snap(prev.e, "out", mid(prev), mid(x)) : Math.min(half(prev, x), prev.e + 0.1)) : x.s - x.clip.srcIn < 0.5 ? x.clip.srcIn : h0 ? h0.snap(x.s, "in", x.s - 0.3, mid(x)) : x.s;
      let t1 = next ? (h1 ? h1.snap(next.s, "in", mid(y), mid(next)) : Math.max(half(y, next), next.s - 0.1)) : end - y.e < 0.5 ? end : h1 ? h1.snap(y.e, "out", mid(y), y.e + 0.3) : y.e;
      const tight = (!!prev && !!h0?.loud(t0)) || (!!next && !!h1?.loud(t1));
      if (prev && next && h0 && h1 && !tight) {
        // Keep some of the air that was there, so the words left do not bump into each other.
        const room = (h: Ear, t: number, dir: 1 | -1, stop: number) => { let q = 0; while (q < 0.3 && (stop - (t + dir * (q + 0.05))) * dir > 0 && !h.loud(t + dir * (q + 0.05))) q += 0.01; return q; };
        const r0 = room(h0, t0, 1, mid(x)), r1 = room(h1, t1, -1, mid(y)), want = Math.min(ENDS.test(prev.t) ? 0.25 : 0.1, Math.max(r0, r1)), g = Math.min(r0, want);
        t0 += g; t1 -= Math.min(r1, want - g);
      }
      const from = Math.max(x.clip.start, Math.ceil(frame(x.clip, t0) - 0.01)), to = Math.min(clipEnd(y.clip), Math.floor(frame(y.clip, t1) + 0.01));
      return to > from ? { from, to, tight } : null;
    }
    const off = (i: number) => i < 0 || i >= l.length - 1 || PUNCT.test(l[i].t) || gap(i) > 0.25; // is there a comma or a pause after word i?

    // Words left when the sounds that are never words are gone: "I, um, I was" is a repeat too.
    const core = l.filter((w) => !hum(w)), same = (a: W, b: W) => a.who === undefined || b.who === undefined || a.who === b.who;
    const taken = new Set<number>();

    // Sentences said again
    const lines: W[][] = [];
    core.forEach((w, i) => { const last = core[i - 1]; if (!last || ENDS.test(last.t) || !same(last, w) || (w.from - last.to) / fps > 0.7) lines.push([w]); else lines.at(-1)!.push(w); });
    const text = (s: W[]) => s.map((w) => w.t).join(" "), like = (a: W[], b: W[]) => {
      if (!same(a[0], b[0])) return null;
      const num = (s: W[]) => s.filter((w) => NUMBER.test(w.key)).map((w) => w.key).join(), start = a.findIndex((w, i) => w.key !== b[i]?.key), lead = start < 0 ? a.length : start;
      if (lead === a.length && b.length > a.length && a.length >= 3) return { kind: "start", score: 1 } as const;
      if (lead === b.length && a.length > b.length && b.length >= 3) return { kind: "stop", score: 1 } as const;
      if (Math.min(a.length, b.length) < 4 || num(a) !== num(b)) return null;
      let row = new Array<number>(b.length + 1).fill(0);
      for (const w of a) { const now = [0]; b.forEach((v, j) => now.push(w.key === v.key ? row[j] + 1 : Math.max(row[j + 1], now[j]))); row = now; }
      const score = (2 * row[b.length]) / (a.length + b.length);
      return score >= 0.8 ? { kind: "again", score } as const : null;
    };
    for (let i = 0; i < lines.length; i++) {
      const chain = [i], how: NonNullable<ReturnType<typeof like>>[] = [];
      for (let j = i + 1; j < lines.length && j - chain.at(-1)! <= 3; j++) {
        const m = like(lines[chain.at(-1)!], lines[j]) ?? (chain.length > 1 ? like(lines[chain[0]], lines[j]) : null);
        if (m) { chain.push(j); how.push(m); } else if (lines[j].length > 9 || !AGAIN.test(text(lines[j]))) break;
      }
      if (chain.length > 1) {
        const most = Math.max(...chain.map((c) => lines[c].length)), keep = chain.findLastIndex((c) => lines[c].length >= most * 0.8);
        chain.forEach((c, k) => {
          if (k === keep) return;
          const until = k < keep ? lines[chain[k + 1]][0].n - 1 : lines[c].at(-1)!.n, first = k < keep ? lines[c][0].n : lines[chain[k - 1]].at(-1)!.n + 1, cut = !/[.!?।]["'”’)]*$/.test(lines[c].at(-1)!.t.replace(/\.{2,}|…/, ""));
          const m = how[Math.min(k, how.length - 1)], sure = k > keep ? "medium" : m.kind === "start" ? (cut ? "high" : "medium") : m.score >= 0.9 && lines[c].length >= 5 ? "high" : "medium";
          add("take", first, until, sure, k > keep ? "Started again and left unfinished" : m.kind === "start" ? "Started, then said in full" : "Said again after this");
          for (let n = first; n <= until; n++) taken.add(n);
        });
        i = chain.at(-1)!;
        continue;
      }
      // The same long sentence later on may be meant, so it is only pointed out.
      if (lines[i].length >= 6) for (let j = i + 2; j < lines.length && lines[j][0].from - lines[i][0].from < 60 * fps; j++) { const m = like(lines[i], lines[j]); if (m?.kind === "again" && m.score >= 0.9) { add("take", lines[i][0].n, lines[i].at(-1)!.n, "low", `Said again ${Math.round((lines[j][0].from - lines[i][0].from) / fps)} s later`); break; } }
    }

    // The same words twice in a row
    for (let i = 0; i < core.length - 1; ) {
      if (taken.has(core[i].n)) { i++; continue; }
      const w = core[i], next = core[i + 1];
      if (/\p{L}["'”’]?[-–—]$/u.test(w.t) && next.key.startsWith(w.key) && same(w, next) && (next.from - w.to) / fps < 1.5) { add("repeat", w.n, next.n - 1, "high"); i++; continue; }
      let hit = 0;
      for (let n = Math.min(12, Math.floor((core.length - i) / 2)); n > 0 && !hit; n--) {
        const a = core.slice(i, i + n), b = core.slice(i + n, i + 2 * n);
        if (!a.every((x, k) => x.key === b[k].key && same(x, b[k])) || b.some((x) => taken.has(x.n)) || (b[0].from - a[n - 1].to) / fps > 1.5) continue;
        const mark = a[n - 1].t, meant = a.every((x) => MEANT.has(x.key) || NUMBER.test(x.key)), small = a.every((x) => SMALL.has(x.key));
        const sure = meant ? "low" : n === 1 ? (ENDS.test(mark) ? "low" : small ? "high" : TWICE.has(w.key) || SMALL.has(w.key) ? "medium" : w.lang === "hi" || w.lang === "ur" || PUNCT.test(mark) ? "low" : "medium") : ENDS.test(mark) ? "medium" : !PUNCT.test(mark) || small ? "high" : "medium";
        add(n >= 5 ? "take" : "repeat", a[0].n, b[0].n - 1, sure, meant ? "May be meant" : undefined);
        hit = n;
      }
      i += hit || 1;
    }

    // Filler words
    let run: { a: number; b: number; sure: Slip["sure"] } | null = null;
    const flush = () => { if (run) add("filler", run.a, run.b, run.sure); run = null; };
    const no = set("do did does if as when that how let would should dont didnt because what than all to will"), then = set("what how that why who where when if whether about the a an him her it them me my your this these us you im i'm");
    for (let i = 0; i < l.length; ) {
      const w = l[i], two = `${w.key} ${l[i + 1]?.key}`;
      let len = 0, sure: Slip["sure"] = "high";
      if (hum(w)) { len = 1; if (/^(h+m+|m{2,})$/.test(w.key) && off(i - 1) && ENDS.test(w.t)) sure = "medium"; /* an answer, perhaps */ else if (w.key === "er") sure = off(i - 1) || off(i) ? "high" : "medium"; }
      else if (/^a+h+$/.test(w.key) && english(w) && off(i - 1) && off(i) && i > 0) { len = 1; sure = "medium"; } // how “uh” is often written down
      else if (english(w) && (two === "you know" || two === "i mean") && !PUNCT.test(w.t) && !no.has(l[i - 1]?.key ?? "")) {
        const l0 = off(i - 1), r0 = off(i + 1) && i + 2 < l.length;
        if (l0 && r0) len = 2; else if (r0 || (l0 && !then.has(l[i + 2]?.key ?? "the"))) { len = 2; sure = r0 ? "medium" : "low"; }
      } else if (w.key === "like" && english(w) && i > 0 && off(i - 1) && off(i) && !ENDS.test(l[i - 1].t) && i < l.length - 1) { len = 1; sure = PUNCT.test(l[i - 1].t) && PUNCT.test(w.t) ? "high" : "medium"; }
      else if (HINDI.has(w.key) && (off(i - 1) || off(i))) { len = 1; sure = "low"; }
      if (!len) { flush(); i++; continue; }
      if (run && run.sure === sure && run.b === i - 1 && l[run.a].clip === w.clip) run.b = i + len - 1; else { flush(); run = { a: i, b: i + len - 1, sure }; }
      i += len;
    }
    flush();

    // Silence, and sounds in it that the transcript leaves out
    for (const c of new Set(l.map((w) => w.clip))) {
      const a = p.assets.find((x) => x.id === c.assetId)!, end = sourceTime(c, clipEnd(c), fps), mine = l.filter((w) => w.clip === c), h = ear(a.id);
      const quiet = (a.silences ?? []).map(([s, e]) => [Math.max(s, c.srcIn), Math.min(e, end)] as const).filter(([s, e]) => e > s);
      const around = (from: number, to: number) => ({ before: l.filter((w) => w.to <= from + 2).slice(-5).map((w) => w.t).join(" "), after: l.filter((w) => w.from >= to - 2).slice(0, 5).map((w) => w.t).join(" ") });
      for (const [s, e] of quiet) {
        if ((e - s) / c.speed < PAUSE) continue;
        const from = Math.ceil(frame(c, s + (s > c.srcIn + 0.01 ? KEEP : 0)) - 0.01), to = Math.floor(frame(c, e - (e < end - 0.01 ? KEEP : 0)) + 0.01), long = (e - s) / c.speed;
        if (to - from < 3 || !free(from, to)) continue;
        const sure = long >= LONG ? "high" : "medium";
        out.push({ id: `p-${c.id}-${Math.round(s * 100)}-${Math.round(e * 100)}`, kind: "pause", sure, on: sure === "high", from, to, text: `${long.toFixed(1)} s of silence`, ...around(from, to) });
      }
      if (h) for (let i = 1; i < quiet.length; i++) {
        const s = quiet[i - 1][1], e = quiet[i][0], from = Math.ceil(frame(c, s - 0.04)), to = Math.floor(frame(c, e + 0.04));
        if (e - s < 0.12 || e - s > 1 || mine.some((w) => w.s < e && w.e > s) || !mine.some((w) => w.e <= s) || !mine.some((w) => w.s >= e) || !free(from, to)) continue;
        let n = 0, on = 0;
        for (let t = s; t < e; t += 0.01) { n++; if (h.loud(t)) on++; }
        if (on > n / 2) out.push({ id: `s-${c.id}-${Math.round(s * 100)}-${Math.round(e * 100)}`, kind: "filler", sure: "medium", on: false, from, to, text: "A sound without words", note: "Perhaps an “um” the transcript left out", ...around(from, to) });
      }
    }
  }
  const seen = new Set<string>();
  return out.filter((x) => !seen.has(x.id) && seen.add(x.id)).sort((a, b) => a.from - b.from || a.to - b.to);
}

/** The chosen cuts as edits, last one first so that earlier times stay true. Cuts that touch become one. */
export function cleanOps(p: Project, slips: Pick<Slip, "from" | "to">[]): Op[] {
  // A cut that ends just before another shot begins would leave a flash of the old one: go up to that edge, if nobody speaks in between.
  const few = Math.round(p.fps * 0.17), rows = new Set(p.tracks.filter((t) => t.kind === "visual" && t.sync && !t.locked).map((t) => t.id)), shots = p.clips.filter((c) => rows.has(c.trackId) && (c.kind === "video" || c.kind === "image" || c.kind === "nest")), words = timelineWords(p);
  const quiet = (a: number, b: number) => !words.some((w) => w.from < b && w.to > a);
  const wide = slips.map(({ from, to }) => {
    const end = shots.map(clipEnd).filter((e) => e > to && e - to <= few), start = shots.map((c) => c.start).filter((s) => s < from && from - s <= few), b = Math.max(...end), a = Math.min(...start);
    return { from: start.length && quiet(a, from) ? a : from, to: end.length && quiet(to, b) ? b : to };
  });
  const all: [number, number][] = [];
  for (const { from, to } of wide.sort((a, b) => a.from - b.from)) { const x = all.at(-1); if (x && from <= x[1] + 2) x[1] = Math.max(x[1], to); else all.push([from, to]); }
  return all.reverse().map(([from, to]) => ({ type: "cutRange", from, to }));
}
export const cutFrames = (ops: Op[]) => ops.reduce((n, o) => n + (o.type === "cutRange" ? o.to - o.from : 0), 0);

/** The list in words for an agent. */
export function slipsText(p: Project, slips: Slip[]): string {
  if (!slips.length) return "Nothing to clean up: no fillers, stutters, repeated sentences or long pauses were found.";
  const s = (f: number) => (f / p.fps).toFixed(2);
  return ["Suggestions, with ids. Apply those you agree with in one call; read the words around each first. SURE ones are nearly always right, the others need judgement.",
    ...slips.map((x) => `${x.id} ${x.sure === "high" ? "SURE" : x.sure} ${x.kind} ${s(x.from)}-${s(x.to)} … ${x.before} [${x.text}] ${x.after} …${x.note ? ` (${x.note})` : ""}`)].join("\n");
}
