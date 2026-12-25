// What the person chose once for the whole editor: which AI works, and their own keys.
// Kept in one file on this computer. Keys are never sent back to the browser.
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { EditError } from "../shared/ops.ts";
import { PROJECTS } from "./store.ts";

export const ENGINES = ["claude", "codex", "opencode", "api"] as const;
export type EngineId = (typeof ENGINES)[number];
export const PROVIDERS = {
  anthropic: { label: "Anthropic (Claude)", base: "https://api.anthropic.com", key: "anthropic" },
  openai: { label: "OpenAI", base: "https://api.openai.com/v1", key: "openai" },
  openrouter: { label: "OpenRouter", base: "https://openrouter.ai/api/v1", key: "openrouter" },
  google: { label: "Google Gemini", base: "https://generativelanguage.googleapis.com/v1beta/openai", key: "google" },
  custom: { label: "Other (OpenAI-compatible, or a local model)", base: "http://localhost:11434/v1", key: "custom" },
} as const;
export type Provider = keyof typeof PROVIDERS;
export const KEYS = ["anthropic", "openai", "openrouter", "google", "custom", "pexels", "pixabay", "freesound"] as const;
export type KeyName = (typeof KEYS)[number];
export type Settings = { asked: boolean; engine: EngineId | null; provider: Provider; customBase: string; models: Partial<Record<string, string>>; light: "auto" | "on" | "off"; keys: Partial<Record<KeyName, string>> };

const FILE = process.env.EDITOR_SETTINGS ?? path.join(PROJECTS, "..", "settings.json");
const EMPTY: Settings = { asked: false, engine: null, provider: "anthropic", customBase: PROVIDERS.custom.base, models: {}, light: "auto", keys: {} };
let now: Promise<Settings> | undefined;
export const settings = (): Promise<Settings> => (now ??= readFile(FILE, "utf8").then((s) => ({ ...EMPTY, ...JSON.parse(s) }), () => ({ ...EMPTY })));
const ENV: Partial<Record<KeyName, string>> = { anthropic: "ANTHROPIC_API_KEY", openai: "OPENAI_API_KEY", openrouter: "OPENROUTER_API_KEY", google: "GEMINI_API_KEY", pexels: "PEXELS_API_KEY", pixabay: "PIXABAY_API_KEY", freesound: "FREESOUND_API_KEY" };
/** A key typed into Settings, or one already set on this computer. */
export const keyFor = async (k: KeyName) => (await settings()).keys[k] || (ENV[k] ? process.env[ENV[k]!] : undefined) || undefined;

/** Safe for the browser: says which keys exist, never what they are. */
export async function publicSettings() {
  const { keys: _k, ...rest } = await settings();
  const have = Object.fromEntries(await Promise.all(KEYS.map(async (k) => [k, !!(await keyFor(k))])));
  return { ...rest, have };
}
let saving = Promise.resolve();
export async function saveSettings(patch: Record<string, unknown>) {
  const s = structuredClone(await settings());
  if (patch.engine !== undefined) { if (!ENGINES.includes(patch.engine as EngineId)) throw new EditError("Unknown AI"); s.engine = patch.engine as EngineId; }
  if (patch.asked === true) s.asked = true; // the first-start question was answered
  if (patch.provider !== undefined) { if (!(String(patch.provider) in PROVIDERS)) throw new EditError("Unknown provider"); s.provider = patch.provider as Provider; }
  if (patch.customBase !== undefined) {
    let u: URL; try { u = new URL(String(patch.customBase)); } catch { throw new EditError("That address is not valid"); }
    // a key must not travel unencrypted, except to this computer or the home network
    if (u.protocol !== "https:" && !/^(localhost|127\.|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(u.hostname)) throw new EditError("Use an https address");
    s.customBase = u.href.replace(/\/$/, "");
  }
  if (["auto", "on", "off"].includes(patch.light as string)) s.light = patch.light as Settings["light"];
  if (patch.models && typeof patch.models === "object") for (const [k, v] of Object.entries(patch.models)) if (/^[\w:./@#-]{0,120}$/.test(String(v))) s.models[k] = String(v);
  if (patch.keys && typeof patch.keys === "object") for (const [k, v] of Object.entries(patch.keys)) if (KEYS.includes(k as KeyName)) {
    const key = String(v).trim();
    if (!key) delete s.keys[k as KeyName];
    else if (/^[\x21-\x7e]{8,400}$/.test(key)) s.keys[k as KeyName] = key;
    else throw new EditError("That does not look like a key");
  }
  now = Promise.resolve(s);
  await (saving = saving.catch(() => {}).then(async () => {
    await mkdir(path.dirname(FILE), { recursive: true });
    await writeFile(FILE + ".tmp", JSON.stringify(s, null, 1), { mode: 0o600 });
    await rename(FILE + ".tmp", FILE);
    await chmod(FILE, 0o600).catch(() => {});
  }));
  return publicSettings();
}
