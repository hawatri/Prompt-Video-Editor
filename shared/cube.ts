// Colour that a filter cannot do: LUT files, camera log and one colour at a time. All of it is worked out
// here into one table of 33 x 33 x 33 colours, which the graphics card then looks up (src/remotion/Gpu.tsx).
import type { Clip } from "./model.ts";

export type Cube = { size: number; data: Float32Array; min: number[]; max: number[]; flat?: boolean };
type V = [number, number, number];

/** Read a .cube file (Adobe, Resolve). Throws with a reason a person can use. */
export function parseCube(text: string): Cube {
  let size = 0, flat = false, min = [0, 0, 0], max = [1, 1, 1];
  const rows: number[] = [];
  for (const line of text.split(/\r?\n/)) {
    const l = line.trim();
    if (!l || l.startsWith("#") || /^TITLE/i.test(l)) continue;
    const [k, ...rest] = l.split(/\s+/), nums = rest.map(Number);
    if (/^LUT_3D_SIZE$/i.test(k)) size = nums[0];
    else if (/^LUT_1D_SIZE$/i.test(k)) { size = nums[0]; flat = true; }
    else if (/^DOMAIN_MIN$/i.test(k)) min = nums;
    else if (/^DOMAIN_MAX$/i.test(k)) max = nums;
    else if (/^LUT_3D_INPUT_RANGE$|^LUT_1D_INPUT_RANGE$/i.test(k)) { min = [nums[0], nums[0], nums[0]]; max = [nums[1], nums[1], nums[1]]; }
    else if (/^[-+.\d]/.test(k)) { const v = [Number(k), ...nums]; if (v.length !== 3 || v.some((x) => !Number.isFinite(x))) throw new Error("This LUT file has a damaged line"); rows.push(...v); }
  }
  if (!(size >= 2 && size <= (flat ? 65536 : 129))) throw new Error("This is not a .cube LUT file");
  if (rows.length !== (flat ? size : size ** 3) * 3) throw new Error("This LUT file is not complete");
  return { size, data: Float32Array.from(rows), min, max, flat };
}

/** The colour a LUT makes of another one, mixed from the eight table entries around it. */
export function lookUp(c: Cube, rgb: V): V {
  const at = rgb.map((v, i) => Math.min(1, Math.max(0, (v - c.min[i]) / (c.max[i] - c.min[i] || 1))) * (c.size - 1));
  const lo = at.map(Math.floor), hi = lo.map((v) => Math.min(c.size - 1, v + 1)), f = at.map((v, i) => v - lo[i]), out: V = [0, 0, 0];
  if (c.flat) return rgb.map((_, i) => c.data[lo[i] * 3 + i] * (1 - f[i]) + c.data[hi[i] * 3 + i] * f[i]) as V;
  for (let n = 0; n < 8; n++) {
    const r = n & 1 ? hi[0] : lo[0], g = n & 2 ? hi[1] : lo[1], b = n & 4 ? hi[2] : lo[2];
    const w = (n & 1 ? f[0] : 1 - f[0]) * (n & 2 ? f[1] : 1 - f[1]) * (n & 4 ? f[2] : 1 - f[2]);
    if (w) for (let k = 0; k < 3; k++) out[k] += w * c.data[(r + g * c.size + b * c.size * c.size) * 3 + k];
  }
  return out;
}

/* ---- camera log: to linear light, to the colours of a screen, to the curve of a screen ---- */
type Input = { label: string; linear: (v: number) => number; to709: number[] };
const ID = [1, 0, 0, 0, 1, 0, 0, 0, 1];
/** Public formulas of the makers. `linear` gives scene light, where 0.18 is middle grey. */
export const INPUTS: Record<string, Input> = {
  slog3: { label: "Sony S-Log3", linear: (v) => (v >= 171.2102946929 / 1023 ? 10 ** ((v * 1023 - 420) / 261.5) * 0.19 - 0.01 : ((v * 1023 - 95) * 0.01125) / (171.2102946929 - 95)), to709: [1.6269, -0.5401, -0.0868, -0.1785, 1.4179, -0.2394, -0.0444, -0.1959, 1.2403] },
  clog3: { label: "Canon Log 3", linear: (v) => (v < 0.097465473 ? -(10 ** ((0.12783901 - v) / 0.36726845) - 1) / 14.98325 : v <= 0.15277891 ? (v - 0.12512219) / 1.9754798 : (10 ** ((v - 0.12240537) / 0.36726845) - 1) / 14.98325) * 0.9, to709: [1.9238, -0.8204, -0.1034, -0.1993, 1.3769, -0.1776, -0.0131, -0.2694, 1.2825] },
  vlog: { label: "Panasonic V-Log", linear: (v) => (v < 0.181 ? (v - 0.125) / 5.6 : 10 ** ((v - 0.598206) / 0.241514) - 0.00873), to709: [1.8066, -0.6957, -0.1109, -0.1701, 1.306, -0.1358, -0.0252, -0.1545, 1.1797] },
  logc3: { label: "ARRI LogC3", linear: (v) => (v > 0.1496582 ? (10 ** ((v - 0.385537) / 0.24719) - 0.052272) / 5.555556 : (v - 0.092809) / 5.367655), to709: [1.6175, -0.5373, -0.0802, -0.0706, 1.3346, -0.264, -0.0211, -0.227, 1.2481] },
  dlogm: { label: "DJI D-Log", linear: (v) => (v <= 0.14 ? (v - 0.0929) / 6.025 : (10 ** (3.89616 * v - 2.27752) - 0.0108) / 0.9892), to709: [1.6747, -0.5797, -0.095, -0.0981, 1.334, -0.2359, -0.0406, -0.2428, 1.2834] },
  flat: { label: "Flat picture profile", linear: (v) => Math.max(0, (v - 0.06) * 1.12) ** 1.95, to709: ID },
};
/** Scene light to what a screen shows: a soft shoulder keeps bright skies from clipping. */
const screen = (x: number) => { const v = Math.max(0, x) * 1.18, s = (v * (2.51 * v * 0.6 + 0.03)) / (v * 0.6 * (2.43 * v + 0.59 / 0.6) + 0.14) ; return Math.min(1, Math.max(0, s)) ** (1 / 2.2); };

/* ---- one colour at a time ---- */
export const HUES = { red: 0, orange: 30, yellow: 60, green: 120, cyan: 180, blue: 225, purple: 275, magenta: 320 } as const;
export type Hue = keyof typeof HUES;
export type Hsl = Partial<Record<Hue, [hue: number, saturation: number, lightness: number]>>; // each -1..1
const toHsl = ([r, g, b]: V): V => {
  const hi = Math.max(r, g, b), lo = Math.min(r, g, b), d = hi - lo, l = (hi + lo) / 2;
  if (d < 1e-6) return [0, 0, l];
  const h = hi === r ? ((g - b) / d + 6) % 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, d / (1 - Math.abs(2 * l - 1) || 1), l];
};
const fromHsl = ([h, s, l]: V): V => {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2, i = Math.floor(h / 60) % 6;
  return ([[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][i] as V).map((v) => v + m) as V;
};
const NAMES = Object.keys(HUES) as Hue[], ANGLES = NAMES.map((n) => HUES[n]);
export function shiftHues(rgb: V, k: Hsl): V {
  const [h, s, l] = toHsl(rgb.map((v) => Math.min(1, Math.max(0, v))) as V);
  if (s < 0.01) return rgb;
  // the two named colours on both sides share the change, so there is no edge between them
  let i = ANGLES.findLastIndex((a) => a <= h);
  if (i < 0) i = ANGLES.length - 1;
  const j = (i + 1) % ANGLES.length, span = (ANGLES[j] - ANGLES[i] + 360) % 360, t = ((h - ANGLES[i] + 360) % 360) / span, soft = Math.min(1, s * 4);
  const w = t * t * (3 - 2 * t), a = k[NAMES[i]] ?? [0, 0, 0], b = k[NAMES[j]] ?? [0, 0, 0], v = a.map((x, n) => (x * (1 - w) + b[n] * w) * soft);
  if (!v.some(Boolean)) return rgb;
  return fromHsl([(h + v[0] * 40 + 360) % 360, Math.min(1, Math.max(0, v[1] > 0 ? s + (1 - s) * v[1] * 0.7 : s * (1 + v[1]))), Math.min(1, Math.max(0, v[2] > 0 ? l + (1 - l) * v[2] * 0.5 : l * (1 + v[2] * 0.6)))]);
}

export type Lut = { file: string; name: string; strength: number };
export type TableOf = Pick<Clip, "input" | "hsl" | "lut">;
export const needsTable = (c: TableOf) => !!((c.input && c.input in INPUTS) || (c.hsl && Object.values(c.hsl).some((v) => v?.some(Boolean))) || (c.lut && c.lut.strength > 0));

export const SIDE = 33;
/** Everything the table does, in the order of a grading desk: camera, single colours, LUT. */
export function bake(c: TableOf, lut?: Cube | null): Float32Array {
  const out = new Float32Array(SIDE ** 3 * 4), inp = c.input ? INPUTS[c.input] : undefined, k = c.lut && lut ? c.lut.strength : 0;
  let i = 0;
  for (let b = 0; b < SIDE; b++) for (let g = 0; g < SIDE; g++) for (let r = 0; r < SIDE; r++) {
    let v: V = [r / (SIDE - 1), g / (SIDE - 1), b / (SIDE - 1)];
    if (inp) { const l = v.map(inp.linear), m = inp.to709; v = [0, 1, 2].map((n) => screen(l[0] * m[n * 3] + l[1] * m[n * 3 + 1] + l[2] * m[n * 3 + 2])) as V; }
    if (c.hsl) v = shiftHues(v, c.hsl);
    if (k) { const w = lookUp(lut!, v); v = v.map((x, n) => x + (w[n] - x) * k) as V; }
    out[i++] = v[0]; out[i++] = v[1]; out[i++] = v[2]; out[i++] = 1;
  }
  return out;
}

/* ---- tone curves ---- */
export type Points = [number, number][];
export type ToneCurves = { m?: Points; r?: Points; g?: Points; b?: Points };
/** A smooth line through the points that never swings past them. */
export function curveTable(points: Points | undefined, n = 33): number[] {
  const p = [...(points ?? [])].sort((a, b) => a[0] - b[0]).filter((x, i, l) => !i || x[0] - l[i - 1][0] > 1e-3);
  if (p.length < 2) return Array.from({ length: n }, (_, i) => i / (n - 1));
  const d = p.slice(1).map((x, i) => (x[1] - p[i][1]) / (x[0] - p[i][0])), m = p.map((_, i) => (i === 0 ? d[0] : i === p.length - 1 ? d.at(-1)! : d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i])));
  return Array.from({ length: n }, (_, q) => {
    const x = q / (n - 1);
    if (x <= p[0][0]) return p[0][1];
    if (x >= p.at(-1)![0]) return p.at(-1)![1];
    const i = p.findIndex((y, j) => x < p[j + 1][0]), h = p[i + 1][0] - p[i][0], t = (x - p[i][0]) / h, a = t * t, b = a * t;
    return Math.min(1, Math.max(0, (2 * b - 3 * a + 1) * p[i][1] + (b - 2 * a + t) * h * m[i] + (3 * a - 2 * b) * p[i + 1][1] + (b - a) * h * m[i + 1]));
  });
}
/** The three channel tables of a filter: each colour's own curve, then the one for all. */
export function toneTables(c?: ToneCurves): { r: string; g: string; b: string } | null {
  if (!c || ![c.m, c.r, c.g, c.b].some((p) => p && p.length > 1 && p.some(([x, y]) => Math.abs(x - y) > 1e-3))) return null;
  const all = curveTable(c.m, 65), via = (p?: Points) => curveTable(p).map((v) => { const at = v * 64, i = Math.min(63, Math.floor(at)); return (all[i] + (all[i + 1] - all[i]) * (at - i)).toFixed(4); }).join(" ");
  return { r: via(c.r), g: via(c.g), b: via(c.b) };
}
