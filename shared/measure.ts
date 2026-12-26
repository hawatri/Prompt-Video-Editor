// Automatic colour. Looks at pixels and answers with ordinary slider values, so everything it does can be seen and changed.
import type { Clip } from "./model.ts";

export type Tone = { lo: number; mid: number; hi: number; sat: number; r: number; g: number; b: number }; // r, g, b: average of what should be grey
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
/** Measure RGB bytes. */
export function tone(rgb: Uint8Array): Tone {
  const n = Math.floor(rgb.length / 3), l = new Float32Array(n);
  let sat = 0, gr = 0, gg = 0, gb = 0, w = 0;
  for (let i = 0; i < n; i++) {
    const r = rgb[i * 3] / 255, g = rgb[i * 3 + 1] / 255, b = rgb[i * 3 + 2] / 255, hi = Math.max(r, g, b), lo = Math.min(r, g, b), s = hi > 0.02 ? (hi - lo) / hi : 0;
    l[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    sat += s;
    // pale and neither black nor blown out: most likely a grey thing under coloured light
    if (hi < 0.94 && lo > 0.12 && s < 0.35) { const k = (0.36 - s) ** 2; gr += r * k; gg += g * k; gb += b * k; w += k; }
  }
  l.sort();
  const at = (q: number) => l[Math.min(n - 1, Math.floor(q * n))] ?? 0.5, enough = w > n * 0.0006;
  return { lo: at(0.03), mid: at(0.5), hi: at(0.97), sat: sat / Math.max(1, n), r: enough ? gr / w : 0.5, g: enough ? gg / w : 0.5, b: enough ? gb / w : 0.5 };
}
/** Temperature and tint that turn the colour `from` into `to`, using what balance() in looks.ts does with them. */
function white(from: Tone, to: { r: number; g: number; b: number }, k: number) {
  const r = to.r / Math.max(0.02, from.r), g = to.g / Math.max(0.02, from.g), b = to.b / Math.max(0.02, from.b), t = (r / b - 1) / (0.22 + 0.26 * (r / b)), n = (1 - (g * 2) / (r + b)) / 0.26;
  return { temperature: +clamp(t * k, -0.45, 0.45).toFixed(3), tint: +clamp(n * k, -0.35, 0.35).toFixed(3) };
}
const levels = (from: Tone, lo: number, hi: number, k: number) => {
  // brightness b and contrast c with ((x * b - 0.5) * c + 0.5): two known points, two unknowns
  const slope = clamp((hi - lo) / Math.max(0.12, from.hi - from.lo), 0.6, 2), c = (from.hi + from.lo) * slope + 1 - (hi + lo), b = slope / Math.max(0.3, c);
  return { brightness: +(1 + (clamp(b, 0.75, 1.5) - 1) * k).toFixed(3), contrast: +(1 + (clamp(c, 0.8, 1.35) - 1) * k).toFixed(3) };
};
/** Greys grey, black and white where a picture usually has them, pale colour a little back. */
export function correct(t: Tone): Partial<Clip> {
  // a picture that is dark or bright on purpose stays that way: only part of the way is gone
  const g = (t.r + t.g + t.b) / 3, k = t.mid < 0.08 || t.mid > 0.85 ? 0.35 : 0.7;
  return { ...levels(t, Math.min(0.06, t.lo), Math.max(0.9, Math.min(0.96, t.hi)), k), ...white(t, { r: g, g, b: g }, 0.75), saturation: +clamp(t.sat < 0.22 ? 1 + (0.22 - t.sat) * 1.4 : 1, 1, 1.25).toFixed(3) };
}
/** Bring one shot to the light and colour of another. */
export function match(t: Tone, to: Tone): Partial<Clip> {
  const f = (x: Tone) => { const m = (x.r + x.g + x.b) / 3; return { r: x.r / m, g: x.g / m, b: x.b / m }; }, a = f(t), k = (t.r + t.g + t.b) / 3, want = f(to);
  return { ...levels(t, to.lo, to.hi, 0.85), ...white({ ...t, r: a.r * k, g: a.g * k, b: a.b * k }, { r: want.r * k, g: want.g * k, b: want.b * k }, 0.9), saturation: +clamp(1 + (to.sat / Math.max(0.04, t.sat) - 1) * 0.7, 0.6, 1.6).toFixed(3) };
}
