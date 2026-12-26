// The language of the interface. English texts stay in the code; words.txt holds the others, one line a text.
// To add a language: one more column in words.txt and one more name in LANGS. What has no translation stays English.
export const LANGS = { en: "English", es: "Español", zh: "中文", hi: "हिन्दी", fr: "Français", de: "Deutsch", pt: "Português", bn: "বাংলা" } as const;
export type Lang = keyof typeof LANGS;
const saved = () => { try { return localStorage.getItem("lang") ?? "en"; } catch { return "en"; } };
export const lang = (saved() in LANGS ? saved() : "en") as Lang;
let words: Map<string, string> | null = null;

export function table(text: string, l: Lang): Map<string, string> {
  const at = Object.keys(LANGS).indexOf(l);
  return new Map(text.split(/\r?\n/).slice(1).map((x) => x.split("|")).filter((x) => x.length > at && x[at]).map((x) => [x[0], x[at]]));
}
export async function loadLang() {
  if (lang === "en") return;
  document.documentElement.lang = lang;
  words = table((await import("./words.txt?raw")).default, lang);
}
const NUMBERS = /\d+(?:[.,:]\d+)*/g;
/** The text in the chosen language. Numbers in it may differ from the table, which has {} in their place. */
export function tr(s: string, w = words): string {
  if (!w) return s;
  const t = s.trim(); if (!t) return s;
  let to = w.get(t);
  if (to === undefined) { const n = t.match(NUMBERS); if (n) { let i = 0; to = w.get(t.replace(NUMBERS, "{}"))?.replace(/\{\}/g, () => n[i++] ?? ""); } }
  return to === undefined ? s : s.replace(t, () => to);
}
export const translating = () => words !== null;
