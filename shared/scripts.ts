// Writing systems: how text splits into words, how much room and time it takes, which way it runs and
// which font can draw it. Shared by the captions, the exports and the renderer.

/** Languages offered in the menus. Any other code an agent or a transcript brings works too. */
export const LANGUAGES = ["ar", "bn", "bg", "zh", "zh-Hant", "hr", "cs", "da", "nl", "en", "fa", "fi", "fr", "de", "el", "gu", "he", "hi", "hu", "id", "it", "ja", "kn", "ko", "ms", "ml", "mr", "ne", "no", "pl", "pt", "pa", "ro", "ru", "si", "es", "sw", "sv", "ta", "te", "th", "tr", "uk", "ur", "vi"];
export const isLang = (s: unknown): s is string => typeof s === "string" && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/.test(s);
const names = new Map<string, string>();
export function langName(code: string): string {
  if (!isLang(code)) return code || "unknown language";
  if (!names.has(code)) { let n = code; try { n = new Intl.DisplayNames(["en"], { type: "language" }).of(code) ?? code; } catch { /* the code will do */ } names.set(code, n); }
  return names.get(code)!;
}
const base = (code: string) => { const b = code.toLowerCase().split(/[-_]/)[0]; return b === "nb" || b === "nn" ? "no" : b === "iw" ? "he" : b === "jw" ? "jv" : b; };
/** Is a transcript in `spoken` already in the language `wanted`? Regions do not matter; the two ways of writing Chinese do. */
export const sameLang = (spoken: string | undefined, wanted: string) => !!spoken && base(spoken) === base(wanted) && (spoken.toLowerCase() === wanted.toLowerCase() || !/-(hant|hans|tw|hk)\b/i.test(wanted));

const WIDE = "\\u1100-\\u115f\\u2e80-\\u303f\\u3040-\\u30ff\\u3100-\\u312f\\u31f0-\\u31ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff\\uff00-\\uffef";
const CJK = new RegExp(`[${WIDE}]`), SOUTHEAST = /[\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff]/, HANGUL = /[\uac00-\ud7af]/, RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;
const CLOSE = /^[\s\p{Pe}\p{Pf}!?,.:;%\u3001\u3002\uff01\uff0c\uff0e\uff1a\uff1b\uff1f\u30fc\u3005\u2026\u0e46\u0e2f]+$/u, OPEN = /^[\p{Ps}\p{Pi}]+$/u;

/** What goes between two neighbouring words: nothing in scripts that are written without spaces. */
export function gap(a: string, b: string): string {
  if (/\s$/.test(a)) return "";
  const x = a.at(-1) ?? "", y = b[0] ?? "";
  return CJK.test(x) || CJK.test(y) || (SOUTHEAST.test(x) && SOUTHEAST.test(y)) ? "" : " ";
}
export const joinText = (l: string[]) => l.reduce((s, w, i) => s + (i ? gap(l[i - 1], w) : "") + w, "").trim();
/** Does this text need its words held together when it wraps, because it has no spaces to wrap at? */
export const unspaced = (s: string) => CJK.test(s) || SOUTHEAST.test(s);
export const isRtl = (s: string) => { const r = [...s].filter((c) => RTL.test(c)).length; return r > 0 && r >= [...s].filter((c) => /\p{L}/u.test(c)).length / 2; };

/** The words of a text, also where the script has no spaces. A piece ends in a space where the text had one that must stay. */
export function tokens(text: string, lang = "en"): string[] {
  const out: string[] = [], chunks = text.trim().split(/\s+/).filter(Boolean);
  chunks.forEach((chunk, n) => {
    if (!unspaced(chunk)) { out.push(chunk); return; }
    let parts: string[];
    try { parts = [...new Intl.Segmenter(lang, { granularity: "word" }).segment(chunk)].map((x) => x.segment); } catch { parts = chunk.match(/[^\p{M}]\p{M}*/gu) ?? [chunk]; }
    const mine: string[] = [];
    let open = "";
    for (const s of parts) {
      if (OPEN.test(s)) open += s;
      else if (mine.length && !open && CLOSE.test(s)) mine[mine.length - 1] += s;
      else { mine.push(open + s); open = ""; }
    }
    if (open) { if (mine.length) mine[mine.length - 1] += open; else mine.push(open); }
    if (n < chunks.length - 1) mine[mine.length - 1] += " ";
    out.push(...mine);
  });
  return out;
}

/** Room and reading effort of a text, in Latin letters. A Chinese character counts for two, marks above and below letters for nothing. */
export function weight(text: string): number {
  let n = 0;
  for (const c of text) n += /\p{M}/u.test(c) ? 0 : CJK.test(c) ? 2 : HANGUL.test(c) ? 1.6 : 1;
  return n;
}
/** Letters a viewer reads comfortably in a second. */
export const READ = 17;
/** The most characters of `lang` that read comfortably in some seconds. */
export const roomFor = (seconds: number, lang: string) => Math.max(4, Math.round((seconds * READ) / (/^(zh|ja)/.test(lang) ? 2 : /^ko/.test(lang) ? 1.6 : 1)));

const FONTS: [RegExp, string][] = [
  [/[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufeff]/, "Noto Sans Arabic"], [/[\u0590-\u05ff]/, "Noto Sans Hebrew"], [/[\u0980-\u09ff]/, "Noto Sans Bengali"], [/[\u0a00-\u0a7f]/, "Noto Sans Gurmukhi"],
  [/[\u0a80-\u0aff]/, "Noto Sans Gujarati"], [/[\u0b80-\u0bff]/, "Noto Sans Tamil"], [/[\u0c00-\u0c7f]/, "Noto Sans Telugu"], [/[\u0c80-\u0cff]/, "Noto Sans Kannada"], [/[\u0d00-\u0d7f]/, "Noto Sans Malayalam"], [/[\u0d80-\u0dff]/, "Noto Sans Sinhala"],
  [/[\u0e00-\u0e7f]/, "Noto Sans Thai"], [/[\u0e80-\u0eff]/, "Noto Sans Lao"], [/[\u1000-\u109f]/, "Noto Sans Myanmar"], [/[\u1780-\u17ff]/, "Noto Sans Khmer"], [/[\u10a0-\u10ff]/, "Noto Sans Georgian"], [/[\u0530-\u058f]/, "Noto Sans Armenian"], [/[\u1200-\u139f]/, "Noto Sans Ethiopic"],
  [/[\u0100-\u0130\u0132-\u0151\u0154-\u024f\u0370-\u052f\u1e00-\u1fff]/, "Noto Sans"], // Polish, Turkish, Vietnamese, Greek, Cyrillic...: beyond what the caption fonts load
];
/** Fonts needed beside the chosen one, which only has Latin letters (Poppins adds Devanagari). Empty for most videos. */
export function extraFonts(text: string, lang = ""): string[] {
  const out = FONTS.filter(([r]) => r.test(text)).map(([, f]) => f);
  const kana = /[\u3040-\u30ff]/.test(text), hangul = HANGUL.test(text);
  if (hangul) out.push("Noto Sans KR");
  if (kana || (CJK.test(text) && /^ja/.test(lang))) out.push("Noto Sans JP");
  else if (/[\u2e80-\u2fff\u3000-\u303f\u3100-\u312f\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(text) && !hangul) out.push(/^zh-(hant|tw|hk)/i.test(lang) ? "Noto Sans TC" : "Noto Sans SC");
  return out;
}
/** The letters a language must be written in, to catch text that was handed back untranslated. */
const LETTERS: Record<string, RegExp> = { ar: /[\u0600-\u06ff]/, fa: /[\u0600-\u06ff]/, ur: /[\u0600-\u06ff]/, he: /[\u0590-\u05ff]/, hi: /[\u0900-\u097f]/, mr: /[\u0900-\u097f]/, ne: /[\u0900-\u097f]/, bn: /[\u0980-\u09ff]/, pa: /[\u0a00-\u0a7f\u0600-\u06ff]/, gu: /[\u0a80-\u0aff]/, ta: /[\u0b80-\u0bff]/, te: /[\u0c00-\u0c7f]/, kn: /[\u0c80-\u0cff]/, ml: /[\u0d00-\u0d7f]/, si: /[\u0d80-\u0dff]/, th: /[\u0e00-\u0e7f]/, ja: /[\u3040-\u30ff\u4e00-\u9fff]/, zh: /[\u3400-\u9fff]/, ko: /[\uac00-\ud7af]/, ru: /[\u0400-\u04ff]/, uk: /[\u0400-\u04ff]/, bg: /[\u0400-\u04ff]/, el: /[\u0370-\u03ff]/ };
export const wrongLetters = (texts: string[], lang: string) => { const r = lang.includes("Latn") ? undefined : LETTERS[base(lang)]; return !!r && texts.length > 0 && !texts.some((t) => r.test(t)); };
