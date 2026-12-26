// A brand kit: what videos of one sender have in common.
export type Brand = { id: string; name: string; colors: { main: string; second: string; accent: string; text: string; back: string }; fonts: { title: string; body: string }; logo?: string; voice?: string; rules?: string };
export const PLAIN: Omit<Brand, "id" | "name"> = { colors: { main: "#1f2937", second: "#475569", accent: "#ff6a3d", text: "#ffffff", back: "#0b0f17" }, fonts: { title: "Inter", body: "Inter" } };
export const brandText = (b: Brand) => `Brand kit “${b.name}”. Use it for every title, caption and graphic you make, unless the person says otherwise: main colour ${b.colors.main}, second ${b.colors.second}, accent ${b.colors.accent}, text ${b.colors.text}, background ${b.colors.back}. Titles in ${b.fonts.title}, other text in ${b.fonts.body} (get them with use_font first if they are not built in).${b.logo ? " The logo is in Media as “brand logo”: use it small in a corner or on an end card, never stretched or recoloured." : ""}${b.voice ? ` Tone: ${b.voice}` : ""}${b.rules ? ` Rules: ${b.rules}` : ""}`;

const hex = (s: string): string | null => { const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s.trim()); if (m) return "#" + (m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1]).toLowerCase(); const r = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(s); return r ? "#" + r.slice(1, 4).map((v) => Math.min(255, +v).toString(16).padStart(2, "0")).join("") : null; };
const parts = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const light = (h: string) => { const [r, g, b] = parts(h); return 0.2126 * r + 0.7152 * g + 0.0722 * b; }, strong = (h: string) => { const p = parts(h); return Math.max(...p) - Math.min(...p); };
/** Colours, fonts and a logo address from the code of a web page. A first guess for the person to correct. */
export function readSite(html: string, css: string, url: string): Omit<Brand, "id"> & { logoUrl?: string } {
  const count = new Map<string, number>(), all = css + "\n" + [...html.matchAll(/style="([^"]*)"/gi)].map((m) => m[1]).join(";") + [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join("\n");
  for (const m of all.matchAll(/#[0-9a-f]{6}\b|#[0-9a-f]{3}\b|rgba?\([^)]*\)/gi)) { const h = hex(m[0]); if (h) count.set(h, (count.get(h) ?? 0) + 1); }
  for (const m of all.matchAll(/--[\w-]*(?:primary|brand|accent)[\w-]*\s*:\s*([^;}]+)/gi)) { const h = hex(m[1]); if (h) count.set(h, (count.get(h) ?? 0) + 25); }
  const theme = hex(/<meta[^>]+name="theme-color"[^>]+content="([^"]+)"/i.exec(html)?.[1] ?? "");
  if (theme) count.set(theme, (count.get(theme) ?? 0) + 15);
  const by = [...count].sort((a, b) => b[1] - a[1]).map(([h]) => h), vivid = by.filter((h) => strong(h) > 0.25), dark = by.filter((h) => light(h) < 0.12), main = vivid[0] ?? by.find((h) => light(h) > 0.05 && light(h) < 0.9) ?? PLAIN.colors.main, accent = vivid.find((h) => h !== main && Math.abs(light(h) - light(main)) + Math.abs(strong(h) - strong(main)) > 0.12) ?? vivid[1] ?? PLAIN.colors.accent;
  const GENERIC = /^(inherit|initial|unset|serif|sans-serif|monospace|system-ui|ui-[\w-]+|-apple-system|blinkmacsystemfont|segoe ui|arial|helvetica(?: neue)?|var\(.*|emoji)$/i, fonts = new Map<string, number>();
  for (const m of (html + all).matchAll(/font-family\s*:\s*([^;}"<]+)/gi)) { const f = m[1].split(",")[0].replace(/['"]|!important/g, "").trim(); if (f && f.length < 40 && !GENERIC.test(f)) fonts.set(f, (fonts.get(f) ?? 0) + 1); }
  for (const m of html.matchAll(/fonts\.googleapis\.com\/css2?\?([^"']+)/gi)) for (const f of m[1].matchAll(/family=([^:&]+)/g)) { const n = decodeURIComponent(f[1].replace(/\+/g, " ")); fonts.set(n, (fonts.get(n) ?? 0) + 5); }
  const f = [...fonts].sort((a, b) => b[1] - a[1]).map(([n]) => n), title = (/<meta[^>]+property="og:site_name"[^>]+content="([^"]+)"/i.exec(html)?.[1] ?? /<title[^>]*>([^<|–—-]+)/i.exec(html)?.[1] ?? new URL(url).hostname).trim().slice(0, 60);
  const pic = /<link[^>]+rel="[^"]*apple-touch-icon[^"]*"[^>]*href="([^"]+)"/i.exec(html)?.[1] ?? /<img[^>]+(?:class|id|alt|src)="[^"]*logo[^"]*"[^>]*>/i.exec(html)?.[0].match(/src="([^"]+)"/i)?.[1] ?? /<link[^>]+rel="[^"]*icon[^"]*"[^>]*href="([^"]+)"/i.exec(html)?.[1];
  let logoUrl: string | undefined; try { logoUrl = pic && !pic.startsWith("data:") ? new URL(pic.replace(/&amp;/g, "&"), url).href : undefined; } catch { /* no usable address */ }
  return { name: title, colors: { main, second: by.find((h) => h !== main && h !== accent && strong(h) > 0.06) ?? PLAIN.colors.second, accent, text: "#ffffff", back: dark[0] ?? PLAIN.colors.back }, fonts: { title: f[0] ?? "Inter", body: f[1] ?? f[0] ?? "Inter" }, logoUrl };
}
