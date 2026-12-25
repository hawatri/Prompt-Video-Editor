import { flat } from "./nest.ts";
import { translatedLines } from "./translate.ts";
import { type Clip, type Project, clipEnd, isMedia, speakerColor } from "./model.ts";

export type CaptionWord = { t: string; from: number; to: number; assetId: string; index: number; b?: boolean; who?: number; color?: string };
export type CaptionLine = { from: number; to: number; words: CaptionWord[] };

/** Every spoken word that survives the current cut, in timeline frames.
 *  Derived from the clips each time, so captions can never drift from an edit. */
export function timelineWords(whole: Project): CaptionWord[] {
  const p = flat(whole);
  const out: CaptionWord[] = [];
  const tracks = new Map(p.tracks.map((t) => [t.id, t]));
  for (const c of p.clips) {
    if (!isMedia(c)) continue;
    const t = tracks.get(c.trackId);
    if (!t || t.muted || (t.kind === "visual" && t.hidden)) continue;
    if (c.volume === 0 && !c.keyframes?.volume) continue;
    const words = p.assets.find((a) => a.id === c.assetId)?.transcript?.words;
    if (!words) continue;
    const srcOut = c.srcIn + (c.duration / p.fps) * c.speed;
    for (const [index, w] of words.entries()) {
      const mid = (w.s + w.e) / 2;
      if (mid < c.srcIn || mid >= srcOut || !w.t.trim()) continue;
      const at = (s: number) => c.start + ((s - c.srcIn) / c.speed) * p.fps;
      out.push({ t: w.t.trim(), from: Math.max(c.start, at(w.s)), to: Math.min(clipEnd(c), at(w.e)), assetId: c.assetId!, index, ...(w.b ? { b: true } : {}), ...(w.who !== undefined ? { who: w.who } : {}) });
    }
  }
  return out.sort((a, b) => a.from - b.from);
}

export function captionLines(p: Project, cap: Clip): CaptionLine[] {
  if (cap.lang) return translatedLines(p, cap, cap.lang);
  const per = cap.textStyle === "single" ? 1 : cap.wordsPerLine ?? 4;
  const lines: CaptionLine[] = [];
  let cur: CaptionWord[] = [];
  const flush = () => {
    if (cur.length) lines.push({ from: cur[0].from, to: cur[cur.length - 1].to, words: cur });
    cur = [];
  };
  for (const { who, ...said } of timelineWords(p)) {
    // Who speaks only matters to captions that show it; the others stay exactly as they were.
    const w: CaptionWord = cap.speakerColors && who !== undefined ? { ...said, who, color: speakerColor(p.assets.find((a) => a.id === said.assetId), who) } : said;
    const last = cur[cur.length - 1];
    if (last && (w.b || last.who !== w.who || cur.length >= per || w.from - last.to > p.fps * 0.6 || /[.!?।]$/.test(last.t))) flush();
    cur.push(w);
  }
  flush();
  // Hold each line until the next one, if it is close, so captions do not flicker.
  lines.forEach((l, i) => {
    const next = lines[i + 1]?.from ?? Infinity;
    l.to = Math.min(next, l.to + p.fps * 0.5);
  });
  return lines;
}
