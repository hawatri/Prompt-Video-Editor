// Translated captions. A translation is kept per file, phrase by phrase, tied to the words of the transcript
// it stands for. What is on screen is worked out from the clips each time, exactly like ordinary captions, so
// cuts, new orders and speed changes can never put a translation at the wrong moment.
import { type CaptionLine, type CaptionWord, timelineWords } from "./captions.ts";
import { type Asset, type Clip, type Project, type Segment, type Word } from "./model.ts";
import { READ, isLang, joinText, langName, roomFor, sameLang, tokens, unspaced, weight } from "./scripts.ts";
export { isLang };

const SENTENCE = /[.!?\u2026\u0964\u061f\u06d4\u3002\uff01\uff1f]["'\u201d\u2019)\]]*$/, COMMA = /[,;:\u060c\u061b\u3001\uff0c\uff1b\u2013\u2014]["'\u201d\u2019)\]]*$/;
export const sourceText = (words: Word[], from: number, to: number) => joinText(words.slice(from, to).map((w) => w.t.trim()).filter(Boolean));

/** Cut a run of words into phrases that make sense on their own: sentences, and the parts of long ones. */
export function phrases(words: Word[], from = 0, to = words.length): [number, number][] {
  const out: [number, number][] = [];
  const add = (a: number, b: number) => {
    const long = weight(sourceText(words, a, b)), secs = words[b - 1].e - words[a].s;
    if (b - a < 4 || (long <= 84 && secs <= 7)) return void out.push([a, b]);
    // the best place near the middle: after a comma, or where the speaker takes a breath
    let best = a + ((b - a) >> 1), top = -Infinity;
    for (let i = a + 1; i < b; i++) {
      const x = (i - a) / (b - a), s = (COMMA.test(words[i - 1].t.trim()) ? 0.3 : 0) + Math.min(0.35, Math.max(0, words[i].s - words[i - 1].e)) - Math.abs(x - 0.5);
      if (x >= 0.2 && x <= 0.8 && s > top) { top = s; best = i; }
    }
    add(a, best); add(best, b);
  };
  for (let a = from, i = from; i < to; i++) if (i === to - 1 || SENTENCE.test(words[i].t.trim()) || words[i + 1].s - words[i].e > 0.6) { add(a, i + 1); a = i + 1; }
  return out;
}

export type Placed = Segment & { stale: boolean; own?: boolean }; // own: the language that is spoken, nothing was translated
/** The phrases of a file in a language, where their words are now. `stale`: the words were corrected since. */
export function segmentsOf(a: Asset, lang: string): Placed[] {
  const words = a.transcript?.words ?? [], list = a.translations?.[lang] ?? [];
  if (!words.length) return [];
  if (!list.length && (!lang || sameLang(a.transcript!.language, lang))) return phrases(words).map(([from, to]) => { const src = sourceText(words, from, to); return { from, to, src, t: src, s: words[from].s, e: words[to - 1].e, stale: false, own: true }; }).filter((x) => x.t);
  return list.flatMap((x): Placed[] => {
    const there = x.to <= words.length && Math.abs(words[x.from].s - x.s) < 0.05 && Math.abs(words[x.to - 1].e - x.e) < 0.05;
    if (there || (x.to <= words.length && sourceText(words, x.from, x.to) === x.src)) return [{ ...x, stale: sourceText(words, x.from, x.to) !== x.src }];
    // The file was transcribed again: find the same words near where they were, or let the phrase go.
    const n = x.to - x.from, near = words.map((w, i) => i).filter((i) => i + n <= words.length && Math.abs(words[i].s - x.s) < 2 && sourceText(words, i, i + n) === x.src).sort((i, j) => Math.abs(words[i].s - x.s) - Math.abs(words[j].s - x.s))[0];
    return near === undefined ? [] : [{ ...x, from: near, to: near + n, stale: false }];
  });
}

/** Add phrases to a file's translation. The same words again replace the old phrase; outdated ones they touch go. */
export function mergeSegments(a: Asset, lang: string, add: (Pick<Segment, "from" | "to" | "t"> & { src?: string })[]): Segment[] {
  const words = a.transcript?.words ?? [];
  const made = add.map((x): Segment => {
    if (!Number.isInteger(x.from) || !Number.isInteger(x.to) || x.from < 0 || x.to <= x.from || x.to > words.length) throw new Error("That phrase is not in the transcript");
    if (typeof x.t !== "string" || !x.t.trim()) throw new Error("A translation cannot be empty");
    return { from: x.from, to: x.to, src: x.src ?? sourceText(words, x.from, x.to), t: x.t.trim().replace(/\s+/g, " ").slice(0, 1000), s: words[x.from].s, e: words[x.to - 1].e };
  });
  const old = a.translations?.[lang]?.length ? segmentsOf(a, lang) : [];
  const keep = old.filter((o) => !made.some((m) => (m.from === o.from && m.to === o.to) || (o.stale && m.from < o.to && m.to > o.from))).map(({ stale: _s, ...o }): Segment => (_s ? o : { ...o, s: words[o.from].s, e: words[o.to - 1].e }));
  return [...keep, ...made].sort((x, y) => x.from - y.from || x.to - y.to);
}

/** One phrase as it is heard on the timeline. */
export type Unit = { assetId: string; words: CaptionWord[]; text: string; share: number; from: number; to: number; seg: Placed };
/** Every phrase said on the timeline in a language ("" = as spoken), and the stretches of words that have none yet. */
export function units(p: Project, lang: string): { units: Unit[]; missing: CaptionWord[][] } {
  const byAsset = new Map<string, CaptionWord[]>(), out: Unit[] = [], missing: CaptionWord[][] = [];
  for (const w of timelineWords(p)) { const l = byAsset.get(w.assetId); if (l) l.push(w); else byAsset.set(w.assetId, [w]); }
  for (const [id, all] of byAsset) {
    const a = p.assets.find((x) => x.id === id)!, segs = segmentsOf(a, lang), size = a.transcript!.words.map((w) => Math.max(1, weight(w.t.trim()))), at: Placed[][] = [];
    for (const s of segs) for (let i = s.from; i < s.to; i++) (at[i] ??= []).push(s);
    for (let i = 0; i < all.length; ) {
      // words that follow each other in the file and on the timeline, whatever cuts lie between them
      let j = i + 1;
      while (j < all.length && all[j].index > all[j - 1].index && all[j].from - all[j - 1].to < p.fps * 1.5) j++;
      let lost: CaptionWord[] = [];
      const drop = () => { if (lost.length) missing.push(lost); lost = []; };
      while (i < j) {
        // the phrase that says most of what is left here and least of what is not
        let best: { s: Placed; n: number; share: number; score: number } | undefined;
        for (const s of at[all[i].index] ?? []) {
          let n = 0, have = 0, whole = 0;
          while (i + n < j && all[i + n].index < s.to) have += size[all[i + n++].index];
          for (let k = s.from; k < s.to; k++) whole += size[k];
          const score = have - 2 * (whole - have) - (s.stale ? 0.5 : 0);
          if (!best || score > best.score) best = { s, n, share: have / whole, score };
        }
        if (!best) { lost.push(all[i++]); continue; }
        drop();
        const words = all.slice(i, i + best.n);
        out.push({ assetId: id, words, share: best.share, from: words[0].from, to: Math.max(...words.map((w) => w.to)), seg: best.s, text: best.s.own ? joinText(words.map((w) => w.t)) : best.share >= WHOLE ? best.s.t : part(best.s, words, size, lang) });
        i += best.n;
      }
      drop();
    }
  }
  return { units: out.sort((x, y) => x.from - y.from), missing };
}
/** From this share of the words up, the whole translation still fits; below it, only the matching part is shown. */
const WHOLE = 0.6;
/** The part of a translation that belongs to the words that are left. Word order differs between languages, so this is a
 *  best guess until the phrase is translated again; it prefers to break at a comma. */
function part(s: Placed, words: CaptionWord[], size: number[], lang: string): string {
  const sum = (a: number, b: number) => { let n = 0; for (let i = a; i < b; i++) n += size[i]; return n; }, whole = sum(s.from, s.to);
  const toks = tokens(s.t, lang), w = toks.map(weight), total = w.reduce((x, y) => x + y, 0) || 1, cum = w.reduce<number[]>((l, x) => [...l, l.at(-1)! + x / total], [0]);
  const edge = (x: number) => (x < 0.02 ? 0 : x > 0.98 ? toks.length : cum.map((c, i) => [Math.abs(c - x) - (i && COMMA.test(toks[i - 1].trim()) ? 0.12 : 0), i]).sort((p, q) => p[0] - q[0])[0][1]);
  let a = edge(sum(s.from, words[0].index) / whole), b = edge(sum(s.from, words.at(-1)!.index + 1) / whole);
  if (b <= a) { a = Math.min(a, toks.length - 1); b = a + 1; }
  return joinText(toks.slice(a, b));
}

/** Split `n` ways as evenly as possible, best after punctuation. Returns where each part starts. */
function shareOut(toks: string[], n: number): number[] {
  const cum = toks.reduce<number[]>((l, t) => [...l, l.at(-1)! + weight(t)], [0]), size = cum.at(-1)! / n, at = [0];
  for (let k = 1; k < n; k++) {
    let best = -1, top = Infinity;
    for (let i = at.at(-1)! + 1; i <= toks.length - (n - k); i++) {
      const t = toks[i - 1].trim(), s = Math.abs(cum[i] - size * k) - (SENTENCE.test(t) ? 0.35 : COMMA.test(t) ? 0.25 : 0) * size;
      if (s < top) { top = s; best = i; }
    }
    at.push(best);
  }
  return at;
}
/** Break a line in two of about the same length when it is too long for one, for subtitle files. */
export function twoRows(text: string, lang: string, most = 42): string {
  const toks = tokens(text, lang);
  if (weight(text) <= most || toks.length < 2) return text;
  const i = shareOut(toks, 2)[1];
  return `${joinText(toks.slice(0, i))}\n${joinText(toks.slice(i))}`;
}

export function translatedLines(p: Project, cap: Clip, lang: string): CaptionLine[] {
  const single = cap.textStyle === "single", lines: (CaptionLine & { need: number })[] = [];
  const size = cap.fontSize ?? Math.min(p.width, p.height) * (single ? 0.11 : 0.068), room = Math.max(8, ((p.width * 0.84) / (size * 0.56)) * 2 * 0.92); // two rows
  for (const u of units(p, lang).units) {
    const toks = tokens(u.text, lang), w = toks.map((t) => Math.max(1, weight(t))), total = w.reduce((a, b) => a + b, 0), secs = (u.to - u.from) / p.fps;
    // Each word lights up while its share of the original is being said, pauses included.
    const said = u.words.map((x) => Math.max(1, weight(x.t))), all = said.reduce((a, b) => a + b, 0);
    const when = (x: number) => { let left = x * all; for (const [i, s] of said.entries()) { if (left <= s || i === said.length - 1) return { f: u.words[i].from + Math.min(1, left / s) * (u.words[i].to - u.words[i].from), index: u.words[i].index }; left -= s; } return { f: u.from, index: u.words[0].index }; };
    let at = 0;
    const words = toks.map((t, i): CaptionWord => { const a = when(at / total); at += w[i]; return { t, from: a.f, to: when(at / total).f, assetId: u.assetId, index: a.index }; });
    const most = Math.max(1, Math.floor(secs / 0.8)), n = single ? toks.length : cap.wordsPerLine ? Math.ceil(toks.length / cap.wordsPerLine) : Math.min(toks.length, most, Math.ceil(total / room));
    const starts = single ? toks.map((_, i) => i) : cap.wordsPerLine ? Array.from({ length: n }, (_, i) => Math.round((i * toks.length) / n)) /* evenly, so no word is left alone at the end */ : shareOut(toks, n);
    starts.forEach((s, i) => { const mine = words.slice(s, starts[i + 1]); lines.push({ from: mine[0].from, to: mine.at(-1)!.to, words: mine, need: single ? 0 : (weight(joinText(mine.map((x) => x.t))) / READ) * p.fps }); });
  }
  lines.sort((a, b) => a.from - b.from);
  // Stay until the next line if it is close, and longer when there is more to read and nobody speaks yet.
  return lines.map(({ need, ...l }, i) => ({ ...l, to: Math.min(lines[i + 1]?.from ?? Infinity, Math.max(l.to + p.fps * 0.5, Math.min(l.from + need, l.to + p.fps * 2.5))) }));
}

/** Work for the translator: a phrase, by the words it covers. */
export type Task = { id: string; assetId: string; from: number; to: number; src: string; was?: string; why: "new" | "changed" | "cut"; at: number; seconds: number; max: number };
/** What on the timeline still needs translating, in the order it is heard. */
export function toTranslate(p: Project, lang: string): Task[] {
  const out = new Map<string, Task>(), { units: us, missing } = units(p, lang);
  const add = (assetId: string, from: number, to: number, ws: CaptionWord[], why: Task["why"], was?: string) => {
    const words = p.assets.find((a) => a.id === assetId)!.transcript!.words, id = `${assetId}:${from}-${to}`, src = sourceText(words, from, to);
    if (!src || out.has(id)) return;
    const seconds = Math.max(0.3, (Math.max(...ws.map((w) => w.to)) - ws[0].from) / p.fps);
    out.set(id, { id, assetId, from, to, src, ...(was ? { was } : {}), why, at: ws[0].from / p.fps, seconds, max: roomFor(seconds + 0.4, lang) });
  };
  for (const u of us) {
    if (u.seg.own) continue;
    if (u.seg.stale) add(u.assetId, u.seg.from, u.seg.to, u.words, "changed", u.seg.t);
    else if (u.share < WHOLE) add(u.assetId, u.words[0].index, u.words.at(-1)!.index + 1, u.words, "cut", u.seg.t);
  }
  // Whole phrases of the file, not the scraps the cut left, so the translator sees full sentences and later trims find them translated.
  for (const id of new Set(missing.map((l) => l[0].assetId))) {
    const a = p.assets.find((x) => x.id === id)!, words = a.transcript!.words, has = new Set(segmentsOf(a, lang).flatMap((s) => Array.from({ length: s.to - s.from }, (_, i) => s.from + i)));
    const heard = new Map(missing.filter((l) => l[0].assetId === id).flat().map((w) => [w.index, w]));
    for (let i = 0; i < words.length; i++) {
      if (has.has(i)) continue;
      let j = i; while (j < words.length && !has.has(j)) j++;
      for (const [f, t] of phrases(words, i, j)) {
        const mine = Array.from({ length: t - f }, (_, k) => heard.get(f + k)).filter((x) => !!x);
        if (!mine.length) continue;
        const share = mine.reduce((n, w) => n + weight(w.t), 0) / Math.max(1, weight(words.slice(f, t).map((w) => w.t.trim()).join("")));
        if (share >= WHOLE) add(id, f, t, mine, "new"); else add(id, mine[0].index, mine.at(-1)!.index + 1, mine, "new");
      }
      i = j;
    }
  }
  return [...out.values()].sort((a, b) => a.at - b.at);
}

/** Languages this video has translations in. */
export const languagesOf = (p: Project) => [...new Set(p.assets.flatMap((a) => Object.keys(a.translations ?? {})))].sort();
/** The language most of the words on the timeline are spoken in. */
export function spokenLang(p: Project): string {
  const n = new Map<string, number>();
  for (const w of timelineWords(p)) { const l = p.assets.find((a) => a.id === w.assetId)?.transcript?.language ?? ""; n.set(l, (n.get(l) ?? 0) + 1); }
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
}

/** The clips that put a new language on screen. `under`: smaller, on a track of its own below the captions there are. */
export function showLanguage(p: Project, lang: string, how: "under" | "replace", total: number, id: string) {
  const caps = p.clips.filter((c) => c.kind === "captions" && !c.disabled), first = caps.find((c) => !c.lang) ?? caps[0], name = `Captions (${langName(lang)})`;
  if (caps.some((c) => c.lang === lang)) return [];
  if (first && how === "replace") return [{ type: "update" as const, id: first.id, patch: { lang, name } }];
  const fresh = { id, kind: "captions" as const, lang, name, start: 0, duration: total, textStyle: "clean" };
  if (!first) return [{ type: "add" as const, clip: { ...fresh, y: Math.round(p.height * 0.2) } }];
  // Below the lowest captions; above the highest when there is no room left.
  const big = (c: Clip) => (c.fontSize ?? Math.min(p.width, p.height) * 0.068) * c.scale, mine = Math.round((first.fontSize ?? Math.min(p.width, p.height) * 0.068) * 0.8), rows = 1.22 * mine * first.scale;
  const low = caps.reduce((a, c) => (c.y > a.y ? c : a)), high = caps.reduce((a, c) => (c.y < a.y ? c : a)), away = (c: Clip) => Math.round(big(c) * 1.47 + rows), y = low.y + away(low) + rows <= p.height * 0.47 ? low.y + away(low) : high.y - away(high);
  let n = 1; while (p.tracks.some((t) => t.id === "V" + n)) n++;
  return [{ type: "addTrack" as const, kind: "visual" as const, id: "V" + n, name }, { type: "add" as const, clip: { ...fresh, trackId: "V" + n, y, fontSize: mine, font: first.font, color: first.color, scale: first.scale } }];
}
