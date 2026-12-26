// Lottie animations are drawings as data, but the format can also carry small programs ("expressions") that the
// player would run, and addresses of pictures it would load. Both are taken out: only the drawing stays.
export const LOTTIE_MOST = 900_000;
export type Lottie = { v?: string; fr: number; ip: number; op: number; w: number; h: number; layers: unknown[]; assets?: unknown[] };
const bare = (x: unknown): unknown => {
  if (Array.isArray(x)) return x.map(bare);
  if (!x || typeof x !== "object") return x;
  const o = x as Record<string, unknown>, out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) {
    if (k === "__proto__" || k === "constructor") continue;
    if (k === "x" && typeof v === "string") continue; // an expression
    if (k === "p" && typeof v === "string" && ("u" in o || "e" in o)) { if (/^data:image\/(png|jpeg|webp|gif);base64,/.test(v)) out[k] = v; else out[k] = "data:image/gif;base64,R0lGODlhAQABAAAAACw="; continue; }
    if (k === "u" && typeof v === "string") { out[k] = ""; continue; }
    out[k] = bare(v);
  }
  return out;
};
export function readLottie(text: string): Lottie {
  if (text.length > LOTTIE_MOST) throw new Error("That animation is larger than 900 KB");
  let j: Lottie; try { j = JSON.parse(text); } catch { throw new Error("That is not a Lottie file"); }
  if (!j || !Array.isArray(j.layers) || ![j.fr, j.ip, j.op, j.w, j.h].every((v) => typeof v === "number" && Number.isFinite(v)) || !(j.fr > 0) || !(j.op > j.ip)) throw new Error("That is not a Lottie file");
  return bare(j) as Lottie;
}
