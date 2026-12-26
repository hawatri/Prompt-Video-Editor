// Settings that a graphic offers. Its code says so with `const controls = { size: { type: "number", ... } }`;
// the server reads that without running it (server/motion.ts), the Inspector draws them, the graphic gets `params`.
export type Value = string | number | boolean;
export type Params = Record<string, Value>;
export type Control = { key: string; type: "text" | "number" | "color" | "choice" | "switch" | "image" | "font"; label: string; value: Value; min?: number; max?: number; step?: number; options?: string[] };

/** A value that fits the control, or undefined. */
export function fits(c: Control, v: unknown): Value | undefined {
  if (c.type === "number") { const n = Number(v); return Number.isFinite(n) && v !== "" ? Math.min(c.max ?? Infinity, Math.max(c.min ?? -Infinity, n)) : undefined; }
  if (c.type === "switch") return typeof v === "boolean" ? v : v === "true" ? true : v === "false" ? false : undefined;
  if (typeof v !== "string") return typeof v === "number" ? String(v) : undefined;
  if (c.type === "color") return /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v) ? v : undefined;
  if (c.type === "choice") return c.options?.includes(v) ? v : undefined;
  return v.slice(0, 5000);
}
/** What the graphic is drawn with: the person's values over those in the code. */
export const paramsOf = (controls: Control[] | undefined, params: Params | undefined): Params => Object.fromEntries((controls ?? []).map((c) => [c.key, fits(c, params?.[c.key]) ?? c.value]));
