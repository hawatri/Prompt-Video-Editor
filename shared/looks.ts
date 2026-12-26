import { type Animatable, type Clip, NEUTRAL, valueAt } from "./model.ts";

/** A look is a colour matrix (as on a mixing desk) followed by a tone curve per channel.
 *  Both fade towards "no change" with the look's strength. */
type Look = { label: string; m?: number[]; r?: number[]; g?: number[]; b?: number[] };
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const STRAIGHT = [0, 0.25, 0.5, 0.75, 1];
const sat = (s: number, k = 1): number[] => {
  const [lr, lg, lb] = [0.2126, 0.7152, 0.0722].map((x) => x * (1 - s));
  return [lr + s, lg, lb, 0, lr, lg + s, lb, 0, lr, lg, lb + s, 0].map((x) => x * k);
};

export const LOOKS: Record<string, Look> = {
  none: { label: "None" },
  cinematic: { label: "Cinematic", m: sat(0.95), r: [0, 0.2, 0.52, 0.81, 1], g: [0.01, 0.23, 0.5, 0.75, 0.97], b: [0.06, 0.29, 0.49, 0.67, 0.88] },
  warm: { label: "Warm", m: sat(1.06), r: [0.01, 0.28, 0.55, 0.8, 1], g: STRAIGHT, b: [0, 0.21, 0.43, 0.66, 0.89] },
  cool: { label: "Cool", m: sat(0.96), r: [0, 0.21, 0.45, 0.7, 0.94], g: [0, 0.25, 0.5, 0.76, 1], b: [0.03, 0.3, 0.56, 0.8, 1] },
  vivid: { label: "Vivid", m: sat(1.4), r: [0, 0.21, 0.51, 0.81, 1], g: [0, 0.21, 0.51, 0.81, 1], b: [0, 0.21, 0.51, 0.81, 1] },
  faded: { label: "Faded", m: sat(0.78), r: [0.1, 0.31, 0.53, 0.74, 0.93], g: [0.1, 0.3, 0.52, 0.73, 0.92], b: [0.12, 0.32, 0.52, 0.72, 0.9] },
  vintage: { label: "Vintage", m: [0.72, 0.24, 0.06, 0, 0.13, 0.78, 0.07, 0, 0.12, 0.24, 0.56, 0], r: [0.07, 0.31, 0.56, 0.79, 0.98], g: [0.04, 0.27, 0.51, 0.74, 0.94], b: [0.09, 0.27, 0.46, 0.65, 0.82] },
  mono: { label: "Black & white", m: sat(0) },
  noir: { label: "Noir", m: sat(0), r: [0, 0.12, 0.47, 0.84, 1], g: [0, 0.12, 0.47, 0.84, 1], b: [0, 0.12, 0.47, 0.84, 1] },
  tealorange: { label: "Teal and orange", m: [1.1, 0.02, -0.12, 0.01, -0.02, 1.0, 0.02, 0, -0.14, 0.1, 1.04, 0.01], r: [0, 0.2, 0.53, 0.83, 1], g: [0.01, 0.24, 0.5, 0.75, 0.98], b: [0.07, 0.31, 0.49, 0.68, 0.9] },
  gold: { label: "Golden hour", m: sat(1.1), r: [0.02, 0.3, 0.58, 0.83, 1], g: [0.01, 0.25, 0.51, 0.77, 0.98], b: [0.02, 0.2, 0.41, 0.62, 0.84] },
  portrait: { label: "Portrait film", m: sat(0.92), r: [0.04, 0.28, 0.55, 0.79, 0.97], g: [0.04, 0.27, 0.53, 0.77, 0.96], b: [0.06, 0.27, 0.5, 0.73, 0.92] },
  slide: { label: "Slide film", m: sat(1.28), r: [0, 0.18, 0.51, 0.84, 1], g: [0, 0.2, 0.52, 0.82, 1], b: [0, 0.2, 0.5, 0.8, 1] },
  night: { label: "Neon night", m: [1.06, -0.04, 0.08, 0, -0.04, 1.0, 0.06, 0, 0.02, 0.06, 1.14, 0], r: [0.02, 0.2, 0.5, 0.84, 1], g: [0, 0.2, 0.47, 0.76, 0.98], b: [0.09, 0.32, 0.57, 0.8, 1] },
  bleach: { label: "Bleach bypass", m: sat(0.45), r: [0, 0.16, 0.5, 0.85, 1], g: [0, 0.16, 0.5, 0.85, 1], b: [0.01, 0.17, 0.5, 0.83, 0.98] },
  matte: { label: "Matte", m: sat(0.88), r: [0.08, 0.27, 0.51, 0.76, 0.95], g: [0.08, 0.27, 0.51, 0.76, 0.95], b: [0.1, 0.28, 0.51, 0.75, 0.94] },
  sepia: { label: "Sepia", m: [0.393, 0.769, 0.189, 0, 0.349, 0.686, 0.168, 0, 0.272, 0.534, 0.131, 0] },
};
export const LOOK_NAMES = Object.keys(LOOKS) as [string, ...string[]];

const mix = (from: number[], to: number[], k: number) => from.map((v, i) => +(v + (to[i] - v) * k).toFixed(4));

/** Values for the SVG filter, or null when the look does nothing. */
export function lookFilter(name: string | undefined, strength = 1) {
  const l = LOOKS[name ?? "none"];
  if (!l || (!l.m && !l.r) || strength <= 0) return null;
  const m = mix(IDENTITY, l.m ?? IDENTITY, strength);
  return {
    matrix: [...m.slice(0, 3), 0, m[3], ...m.slice(4, 7), 0, m[7], ...m.slice(8, 11), 0, m[11], 0, 0, 0, 1, 0].join(" "),
    r: mix(STRAIGHT, l.r ?? STRAIGHT, strength).join(" "), g: mix(STRAIGHT, l.g ?? STRAIGHT, strength).join(" "), b: mix(STRAIGHT, l.b ?? STRAIGHT, strength).join(" "),
  };
}

export const EFFECTS = ["brightness", "contrast", "saturation", "temperature", "tint", "hue", "blur", "sharpen", "vignette", "grain"] as const satisfies readonly Animatable[];
/** Every field that makes up a clip's grade, for copying and resetting. */
export const GRADES = [...EFFECTS, "look", "lookStrength", "lift", "gamma", "gain", "curves", "input", "hsl", "lut"] as const;
export const NEUTRAL_GRADE: Partial<Clip> = { ...NEUTRAL, look: "none", lookStrength: 1, lift: [0, 0, 0], gamma: [0, 0, 0], gain: [0, 0, 0], curves: undefined, input: undefined, hsl: undefined, lut: undefined };
export const gradeOf = (c: Clip): Partial<Clip> => Object.fromEntries(GRADES.map((k) => [k, c[k] ?? NEUTRAL_GRADE[k]]));

/** The CSS part: basic adjustments at a clip-relative frame. */
export function cssEffects(c: Clip, f: number): string {
  const [br, co, sa, bl, hu] = (["brightness", "contrast", "saturation", "blur", "hue"] as const).map((e) => +valueAt(c, e, f).toFixed(4));
  return [br !== 1 && `brightness(${br})`, co !== 1 && `contrast(${co})`, sa !== 1 && `saturate(${sa})`, hu !== 0 && `hue-rotate(${hu}deg)`, bl > 0 && `blur(${bl}px)`, outline(c)].filter(Boolean).join(" ");
}

/** Temperature and tint as channel gains. */
export function balance(c: Clip, f: number): string | null {
  const t = valueAt(c, "temperature", f), n = valueAt(c, "tint", f);
  if (!t && !n) return null;
  const r = 1 + t * 0.22 + n * 0.08, g = 1 - n * 0.18, b = 1 - t * 0.26 + n * 0.08;
  return `${r} 0 0 0 0 0 ${g} 0 0 0 0 0 ${b} 0 0 0 0 0 1 0`;
}

/** Shadows / midtones / highlights wheels as one tone curve per channel. */
export function wheels(c: Clip): [string, string, string] | null {
  const l = c.lift ?? [0, 0, 0], m = c.gamma ?? [0, 0, 0], h = c.gain ?? [0, 0, 0];
  if (![...l, ...m, ...h].some(Boolean)) return null;
  return [0, 1, 2].map((ch) => Array.from({ length: 17 }, (_, i) => {
    const x = i / 16, up = x * (1 + h[ch] * 0.6), y = up + l[ch] * 0.4 * (1 - x) ** 2;
    return Math.min(1, Math.max(0, Math.max(0, y) ** (2 ** -(m[ch] * 1.2)))).toFixed(4);
  }).join(" ")) as [string, string, string];
}

/** Green / blue screen: alpha falls as the key colour outweighs the others. */
export function chromaMatrix(k: NonNullable<Clip["chroma"]>): string {
  const gain = 1.5 + (1 - k.soft) * 8, cut = 0.02 + (1 - k.strength) * 0.45;
  const a = k.key === "green" ? [gain / 2, -gain, gain / 2] : [gain / 2, gain / 2, -gain];
  return `1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 ${a.join(" ")} 0 ${1 + gain * cut}`;
}

const STAR = Array.from({ length: 10 }, (_, i) => { const r = i % 2 ? 0.21 : 0.5, a = (i * Math.PI) / 5 - Math.PI / 2; return [Math.cos(a) * r, Math.sin(a) * r] as const; });
export function maskImage(m: NonNullable<Clip["mask"]>, w: number, h: number): string {
  const mw = Math.max(1, m.w * w), mh = Math.max(1, m.h * h), cx = w / 2 + m.x * w, cy = h / 2 + m.y * h, blur = (m.feather * Math.min(w, h)) / 4;
  const poly = (p: readonly (readonly [number, number])[], sx = mw, sy = mh) => `<polygon points="${p.map(([x, y]) => `${(cx + x * sx).toFixed(1)},${(cy + y * sy).toFixed(1)}`).join(" ")}" fill="F"/>`, far = (w + h) * 2;
  const shape = m.shape === "line" ? `<rect x="${cx - far}" y="${cy}" width="${far * 2}" height="${far}" fill="F"/>` : m.shape === "band" ? `<rect x="${cx - far}" y="${cy - mh / 2}" width="${far * 2}" height="${mh}" fill="F"/>`
    : m.shape === "star" ? poly(STAR) : m.shape === "drawn" ? ((m.points?.length ?? 0) > 2 ? poly(m.points!) : "")
    : m.shape === "heart" ? `<path transform="translate(${cx} ${cy}) scale(${mw} ${mh})" d="M0 .5C-.9 -.05 -.42 -.72 0 -.28C.42 -.72 .9 -.05 0 .5Z" fill="F"/>`
    : m.shape === "ellipse" ? `<ellipse cx="${cx}" cy="${cy}" rx="${mw / 2}" ry="${mh / 2}" fill="F"/>`
    : `<rect x="${cx - mw / 2}" y="${cy - mh / 2}" width="${mw}" height="${mh}" rx="${(m.round * Math.min(mw, mh)) / 2}" fill="F"/>`;
  // luminance mask: white shows, black hides
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><filter id="b" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="${blur}"/></filter><rect x="-9999" y="-9999" width="29999" height="29999" fill="${m.invert ? "#fff" : "#000"}"/><g filter="url(#b)"${m.turn ? ` transform="rotate(${m.turn} ${cx} ${cy})"` : ""}>${shape.replace("F", m.invert ? "#000" : "#fff")}</g></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

/** Shadows in a ring make an even edge around any shape, letters included. */
function outline(c: Clip): string {
  const n = c.outline ?? 0, color = /^#[0-9a-f]{3,8}$/i.test(c.outlineColor ?? "") ? c.outlineColor! : "#ffffff";
  if (!(n > 0)) return "";
  // two half-size rings, the second drawn around the first, stay round with few steps
  const ring = Array.from({ length: 8 }, (_, i) => `drop-shadow(${(Math.cos((i * Math.PI) / 4) * n * 0.27).toFixed(2)}px ${(Math.sin((i * Math.PI) / 4) * n * 0.27).toFixed(2)}px 0 ${color})`);
  return ring.join(" ");
}
