// Audio measurements at 10 ms resolution: waveform, silences, beats, and the
// "find the real edge of the word" snapping that keeps cuts from landing early or late.
import { readFile } from "node:fs/promises";

export const HOP = 0.01; // seconds per level sample
export type Levels = { peak: Uint8Array; db: Float32Array };

export async function analyseWav(file: string) {
  const buf = await readFile(file);
  let off = 12, rate = 16000, data = buf.subarray(44);
  while (off + 8 <= buf.length) {
    const id = buf.toString("latin1", off, off + 4), size = buf.readUInt32LE(off + 4);
    if (id === "fmt ") rate = buf.readUInt32LE(off + 12);
    if (id === "data") { data = buf.subarray(off + 8, Math.min(buf.length, off + 8 + size)); break; }
    off += 8 + size + (size & 1);
  }
  const n = data.length >> 1, hop = Math.round(rate * HOP), hops = Math.ceil(n / hop);
  const peak = new Uint8Array(hops), db = new Float32Array(hops), low = new Float32Array(hops);
  const k = 1 - Math.exp((-2 * Math.PI * 150) / rate);
  let lp = 0;
  for (let h = 0; h < hops; h++) {
    let m = 0, e = 0, l = 0;
    const end = Math.min(n, (h + 1) * hop);
    for (let i = h * hop; i < end; i++) {
      const x = data.readInt16LE(i * 2) / 32768;
      m = Math.max(m, Math.abs(x));
      e += x * x;
      lp += k * (x - lp);
      l += lp * lp;
    }
    peak[h] = Math.min(255, Math.round(m * 255));
    db[h] = 10 * Math.log10(e / hop + 1e-9);
    low[h] = 10 * Math.log10(l / hop + 1e-9);
  }
  const silences = findSilences(db);
  // Speech has a rhythm too; only call it a beat when the sound is continuous.
  const quiet = silences.reduce((t, [a, b]) => t + b - a, 0) / (hops * HOP || 1);
  return { levels: { peak, db }, silences, ...(quiet > 0.08 ? { beats: [] as number[], bpm: undefined } : findBeats(db, low)) };
}

function findSilences(db: Float32Array): [number, number][] {
  if (db.length < 50) return [];
  const sorted = Float32Array.from(db).sort();
  const lo = sorted[Math.floor(db.length * 0.08)], hi = sorted[Math.floor(db.length * 0.9)];
  if (hi - lo < 10) return []; // continuous sound: no pauses worth reporting
  const threshold = Math.max(lo + 0.3 * (hi - lo), hi - 38);
  const out: [number, number][] = [];
  let start = -1;
  for (let i = 0; i <= db.length; i++) {
    // a single loud 10 ms blip does not end a pause
    const quiet = i < db.length && (db[i] < threshold || (start >= 0 && i + 1 < db.length && db[i + 1] < threshold));
    if (quiet && start < 0) start = i;
    if (!quiet && start >= 0) {
      if ((i - start) * HOP >= 0.25) out.push([+(start * HOP).toFixed(3), +(i * HOP).toFixed(3)]);
      start = -1;
    }
  }
  return out;
}

/** Tempo by autocorrelation, then beat positions by dynamic programming. */
function findBeats(db: Float32Array, low: Float32Array): { beats: number[]; bpm?: number } {
  const n = db.length;
  if (n < 400) return { beats: [] };
  const on = new Float32Array(n);
  for (let i = 2; i < n; i++)
    on[i] = Math.max(0, Math.max(-60, db[i]) - Math.max(-60, db[i - 2])) + 1.5 * Math.max(0, Math.max(-60, low[i]) - Math.max(-60, low[i - 2]));
  const mean = on.reduce((a, b) => a + b, 0) / n;
  const std = Math.sqrt(on.reduce((a, b) => a + (b - mean) ** 2, 0) / n) || 1;
  for (let i = 0; i < n; i++) on[i] = (on[i] - mean) / std;
  const m = Math.min(n, 9000);
  let best = 0, period = 50, zero = 0;
  for (let i = 0; i < m; i++) zero += on[i] * on[i];
  for (let lag = 30; lag <= 100; lag++) {
    let s = 0;
    for (let i = lag; i < m; i++) s += on[i] * (on[i - lag] + 0.5 * (i >= 2 * lag ? on[i - 2 * lag] : 0));
    s *= Math.exp(-0.5 * (Math.log2(6000 / lag / 120) / 0.9) ** 2);
    if (s > best) { best = s; period = lag; }
  }
  if (best / zero < 0.12) return { beats: [] }; // no steady pulse (speech, ambience)
  const score = new Float32Array(n), back = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    let b = 0;
    for (let j = Math.max(0, i - 2 * period); j <= i - (period >> 1); j++) {
      const v = score[j] - 40 * Math.log((i - j) / period) ** 2;
      if (v > b) { b = v; back[i] = j; }
    }
    score[i] = on[i] + b;
  }
  let at = n - 1;
  for (let i = Math.max(0, n - period); i < n; i++) if (score[i] > score[at]) at = i;
  const beats: number[] = [];
  for (; at >= 0; at = back[at]) beats.unshift(+(at * HOP).toFixed(3));
  const gaps = beats.slice(1).map((b, i) => b - beats[i]);
  const avg = gaps.reduce((a, b) => a + b, 0) / (gaps.length || 1);
  return { beats, bpm: gaps.length ? Math.round(600 / avg) / 10 : undefined };
}

/** Move a proposed cut to the real edge of speech.
 *  "in": just before sound starts; "out": just after it dies away. */
export function snapCut(l: Levels, t: number, edge: "in" | "out", reach = 0.2): number {
  const at = Math.round(t / HOP), r = Math.round(reach / HOP);
  let best = Infinity, pick = at;
  for (let i = Math.max(1, at - r); i <= Math.min(l.db.length - 2, at + r); i++) {
    const level = Math.max(-70, (l.db[i - 1] + l.db[i] + l.db[i + 1]) / 3);
    const cost = level + 9 * (Math.abs(i - at) / r) ** 2;
    if (cost < best) { best = cost; pick = i; }
  }
  // Inside a longer pause, sit close to the voice rather than in the middle of the pause.
  const quiet = l.db[pick] + 8, dir = edge === "in" ? 1 : -1, pad = 4;
  let i = pick;
  while (l.db[i + dir] !== undefined && Math.abs(i - pick) < r && l.db[i + dir] <= quiet) i += dir;
  const near = i - dir * pad;
  if ((near - pick) * dir > 0) pick = near;
  return +(Math.max(0, pick * HOP)).toFixed(3);
}

/** Speech models often start a word during the pause before it, by up to a second.
 *  Pull word edges out of measured silence so cuts and captions use when it is really heard. */
export function alignWords<W extends { s: number; e: number }>(words: W[], silences: [number, number][]): W[] {
  return words.map((w) => {
    let { s, e } = w;
    for (const [a, b] of silences) {
      if (a >= e) break;
      if (b <= s) continue;
      if (s >= a - 0.02 && b < e) s = b; // starts inside the pause
      else if (e <= b && a > s) e = a; // ends inside the pause
      else if (a > s && b < e) { // the pause sits in the middle: keep the longer, audible side
        if (a - s >= e - b) e = a; else s = b;
      }
    }
    return { ...w, s: +s.toFixed(3), e: +e.toFixed(3) };
  });
}
