import { type CSSProperties, Fragment, type ReactNode, useMemo } from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { captionLines } from "../../shared/captions.ts";
import { gap, isRtl, unspaced } from "../../shared/scripts.ts";
import { useFonts } from "./scripts.ts";
import { CAPTION_ANIMATIONS, type Clip, type Project } from "../../shared/model.ts";

const heavy = (font: string) => (["Anton", "Bebas Neue", "Bangers", "Luckiest Guy", "Permanent Marker", "Pacifico", "Lobster", "Abril Fatface", "Instrument Serif", "Press Start 2P", "Special Elite"].includes(font) ? 400 : font === "Playfair Display" || font === "Caveat" ? 700 : 800);
const readable = (hex: string) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return "#111";
  const v = parseInt(m[1], 16);
  return ((v >> 16) * 0.299 + ((v >> 8) & 255) * 0.587 + (v & 255) * 0.114) > 140 ? "#111" : "#fff";
};
const shadow = (size: number) => `0 ${size * 0.03}px ${size * 0.16}px rgba(0,0,0,.55)`;
const block = (size: number, color: string) => Array.from({ length: 6 }, (_, i) => `${((i + 1) * size * 0.012).toFixed(2)}px ${((i + 1) * size * 0.012).toFixed(2)}px 0 ${color}`).join(", ");
const glow = (size: number, c: string) => `0 0 ${size * 0.05}px #fff, 0 0 ${size * 0.14}px ${c}, 0 0 ${size * 0.34}px ${c}, 0 0 ${size * 0.7}px ${c}`;
const stroke = (size: number): CSSProperties => ({ WebkitTextStroke: `${size * 0.13}px #000`, paintOrder: "stroke fill" });
const drawn = (from: string, to: string): CSSProperties => ({ backgroundImage: `linear-gradient(100deg, ${from}, ${to})`, WebkitBackgroundClip: "text", backgroundClip: "text", color: "transparent", textShadow: "none" });
/** A felt pen behind the words, `k` of the way drawn. */
const marker = (accent: string, k = 1): CSSProperties => ({ backgroundImage: `linear-gradient(${accent}, ${accent})`, backgroundRepeat: "no-repeat", backgroundSize: `${k * 100}% 62%`, backgroundPosition: "0 72%", padding: "0 .16em", margin: "0 -.16em", WebkitBoxDecorationBreak: "clone", boxDecorationBreak: "clone" });

/** What a style does to the whole text, apart from its place. */
function dress(kind: string, size: number, color: string | undefined, accent: string): CSSProperties {
  switch (kind) {
    case "outline": return { color: color ?? "#fff", ...stroke(size), textShadow: "none" };
    case "neon": return { color: color ?? "#fff", textShadow: glow(size, accent) };
    case "gradient": return { ...drawn(color ?? "#ffffff", accent), filter: `drop-shadow(0 ${size * 0.03}px ${size * 0.08}px rgba(0,0,0,.5))` };
    case "block shadow": return { color: color ?? "#fff", textShadow: block(size, accent) };
    case "glass": return { color: color ?? "#fff", background: "rgba(255,255,255,.16)", border: `${Math.max(1, size * 0.02)}px solid rgba(255,255,255,.38)`, backdropFilter: `blur(${size * 0.22}px) saturate(1.4)`, borderRadius: size * 0.34, padding: `${size * 0.2}px ${size * 0.46}px`, boxShadow: `0 ${size * 0.1}px ${size * 0.5}px rgba(0,0,0,.25)`, textShadow: "none" };
    default: return {};
  }
}

export const TextClip = ({ clip: c }: { clip: Clip }) => {
  const f = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const size = c.fontSize ?? Math.min(width, height) * 0.085, font = c.font ?? "Inter", accent = c.accent ?? "#ffd23f";
  const kind = c.textStyle ?? "bold", anim = c.animation ?? "rise", left = kind === "lower-third";
  const text = c.uppercase ? (c.text ?? "").toUpperCase() : c.text ?? "";
  const out = anim === "none" ? 1 : interpolate(f, [c.duration - Math.min(8, c.duration / 3), c.duration], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const lively = anim === "pop" || anim === "bounce";
  const enter = (delay = 0) => spring({ frame: f - delay, fps, config: { damping: anim === "bounce" ? 8 : lively ? 12 : 200, stiffness: lively ? 200 : 140, mass: 0.6 } });
  const style = (k: number): CSSProperties => {
    const o = 1 - k;
    switch (anim) {
      case "none": case "typewriter": return {};
      case "fade": return { opacity: k };
      case "pop": return { opacity: Math.min(1, k * 2), transform: `scale(${0.6 + 0.4 * k})` };
      case "bounce": return { opacity: Math.min(1, k * 3), transform: `translateY(${-o * size * 0.9}px)` };
      case "blur": return { opacity: k, filter: k < 0.995 ? `blur(${o * size * 0.22}px)` : undefined };
      case "slide": return { opacity: k, transform: `translateX(${-o * size * 1.2}px)` };
      case "roll": return { opacity: Math.min(1, k * 1.6), transform: `perspective(${size * 8}px) rotateX(${-o * 88}deg)`, transformOrigin: "50% 100%" };
      case "tracking": return { opacity: k, letterSpacing: `${o * 0.5}em` };
      default: return { opacity: k, transform: `translateY(${o * size * 0.6}px)` };
    }
  };
  const parts = anim === "words" || anim === "letters" || anim === "roll" || anim === "bounce" || anim === "blur", step = anim === "letters" ? Math.max(1, Math.round(fps * 0.033)) : Math.round(fps * 0.07);
  let n = 0;
  const piece = (t: string, key: number) => <span key={key} style={{ display: "inline-block", whiteSpace: "pre", ...style(enter(n++ * step)) }}>{t}</span>;
  // Letters that join (Arabic, Devanagari) only do so inside one element, so those scripts move by the word.
  const joined = isRtl(text) || /[\u0900-\u0DFF]/.test(text);
  const body: ReactNode = parts
    ? text.split("\n").map((l, li) => <div key={li}>{l.split(" ").map((w, i, all) => anim === "letters" && !joined ? <span key={i} style={{ display: "inline-block", whiteSpace: "pre" }}>{[...w].map(piece)}{i < all.length - 1 ? " " : ""}</span> : piece(i < all.length - 1 ? w + " " : w, i))}</div>)
    : anim === "typewriter" ? <>{text.slice(0, Math.floor((f / fps) * 28))}<span style={{ opacity: 0 }}>{text.slice(Math.floor((f / fps) * 28))}</span></> : text;
  return (
    <AbsoluteFill style={{ alignItems: left ? "flex-start" : "center", justifyContent: "center", padding: `0 ${width * 0.07}px`, opacity: out }}>
      <div style={{
        fontFamily: `"${font}", Poppins, sans-serif`, fontSize: size, lineHeight: 1.12, letterSpacing: c.letterSpacing !== undefined ? `${c.letterSpacing}em` : font === "Inter" ? "-0.025em" : undefined, whiteSpace: "pre-wrap",
        textAlign: left ? "left" : "center", fontWeight: kind === "plain" ? 600 : heavy(font), color: c.color ?? (kind === "box" ? readable(accent) : "#fff"),
        textShadow: kind === "box" || kind === "marker" ? undefined : shadow(size),
        ...(kind === "box" ? { background: accent, padding: `${size * 0.2}px ${size * 0.42}px`, borderRadius: size * 0.14 } : {}),
        ...(left ? { borderLeft: `${size * 0.12}px solid ${accent}`, paddingLeft: size * 0.36 } : {}),
        ...dress(kind, size, c.color, accent),
        ...(parts ? {} : style(enter())),
      }}>{kind === "marker" ? <span style={{ ...marker(accent, interpolate(f, [fps * 0.15, fps * 0.55], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })), color: c.color ?? readable(accent) }}>{body}</span> : body}</div>
    </AbsoluteFill>
  );
};

const WORDY = /^(?:the|a|an|and|or|but|of|to|in|on|at|for|with|is|are|was|were|it|that|this|you|i|we|he|she|they|so|as|be|do|my|your|our|its)$/i;
export const Captions = ({ clip: c, project }: { clip: Clip; project: Project }) => {
  const f = useCurrentFrame() + c.start;
  const { fps, width, height } = useVideoConfig();
  const lines = useMemo(() => captionLines(project, c), [project, c]);
  const all = useMemo(() => lines.map((l) => l.words.map((w) => w.t).join(" ")).join(" "), [lines]);
  const extra = useFonts(all, c.lang ?? project.assets.find((a) => a.id === lines[0]?.words[0].assetId)?.transcript?.language, heavy(c.font ?? "Poppins"));
  const line = lines.find((l) => f >= l.from - 0.5 && f < l.to);
  if (!line) return null;
  const kind = c.textStyle ?? "highlight", font = c.font ?? "Poppins", accent = c.accent ?? "#ffd23f", anim = (CAPTION_ANIMATIONS as readonly string[]).includes(c.animation ?? "") ? c.animation! : "line";
  const size = c.fontSize ?? Math.min(width, height) * (kind === "single" || kind === "big word" ? 0.11 : 0.068);
  const pop = anim === "line" ? spring({ frame: f - line.from, fps, config: { damping: 200, stiffness: 260, mass: 0.5 } }) : 1;
  let active = 0;
  line.words.forEach((w, i) => { if (f >= w.from - 0.5) active = i; });
  // the word that carries the line: the longest one that is not a filler
  const strong = kind === "emphasis" ? line.words.reduce((best, w, i) => { const len = (x: string) => (WORDY.test(x) ? 0 : x.replace(/[^\p{L}\p{N}]/gu, "").length); return len(w.t) > len(line.words[best].t) ? i : best; }, 0) : -1;
  const lit = kind === "highlight" || kind === "box" || kind === "neon" || kind === "outline" || kind === "block shadow" || kind === "glass" || kind === "big word";
  const word = (w: (typeof line.words)[number], i: number): CSSProperties => {
    const own = w.color, now = i === active, said = f >= w.from - 0.5, k = spring({ frame: f - w.from, fps, config: { damping: anim === "bounce" ? 9 : 200, stiffness: 260, mass: 0.45 } }), o = 1 - k;
    const base: CSSProperties = { color: lit && now ? (own ? c.color ?? "#fff" : accent) : own };
    if (kind === "pill" && now) Object.assign(base, { background: accent, color: readable(accent), borderRadius: size * 0.24, padding: `${size * 0.02}px ${size * 0.2}px`, margin: `0 ${-size * 0.2}px`, textShadow: "none" });
    if (kind === "marker" && now) Object.assign(base, marker(accent, Math.min(1, (f - w.from + 1) / Math.max(1, fps * 0.12))), { color: readable(accent), textShadow: "none" });
    if (kind === "underline" && now) Object.assign(base, { textDecoration: "underline", textDecorationColor: accent, textDecorationThickness: size * 0.11, textUnderlineOffset: size * 0.14 });
    if (kind === "gradient") Object.assign(base, drawn(own ?? c.color ?? "#ffffff", accent));
    if (kind === "big word") Object.assign(base, now ? { fontSize: "1.45em", lineHeight: 0.95 } : { opacity: 0.85 });
    if (i === strong) Object.assign(base, { color: accent, fontSize: "1.35em", lineHeight: 0.95, fontStyle: "italic" });
    const box: CSSProperties = { display: "inline-block", whiteSpace: "pre" };
    switch (anim) {
      case "word pop": return { ...base, ...box, opacity: said ? 1 : 0, transform: `scale(${0.6 + 0.4 * k})` };
      case "bounce": return { ...base, ...box, opacity: said ? 1 : 0, transform: `translateY(${-o * size * 0.55}px)` };
      case "rise": return { ...base, ...box, opacity: said ? k : 0, transform: `translateY(${o * size * 0.5}px)` };
      case "slide": return { ...base, ...box, opacity: said ? k : 0, transform: `translateX(${-o * size * 0.6}px)` };
      case "blur in": return { ...base, ...box, opacity: said ? k : 0, filter: k < 0.99 ? `blur(${o * size * 0.2}px)` : undefined };
      case "typewriter": return { ...base, opacity: said ? 1 : 0 };
      case "karaoke": { const go = Math.min(1, Math.max(0, (f - w.from) / Math.max(1, w.to - w.from))) * 100; return { ...base, backgroundImage: `linear-gradient(90deg, ${accent} ${go}%, ${own ?? c.color ?? "#fff"} ${go}%)`, WebkitBackgroundClip: "text", backgroundClip: "text", color: "transparent", textShadow: "none" }; }
      default: return base;
    }
  };
  return (
    <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", padding: `0 ${width * 0.08}px` }}>
      <div dir={isRtl(line.words.map((w) => w.t).join(" ")) ? "rtl" : undefined} style={{
        ...(c.lang ? { textWrap: "balance" } : {}),
        fontFamily: `"${font}", Poppins, ${extra}sans-serif`, fontWeight: heavy(font), fontSize: size, lineHeight: 1.22, textAlign: "center", color: c.color ?? "#fff", letterSpacing: c.letterSpacing !== undefined ? `${c.letterSpacing}em` : undefined,
        textShadow: kind === "box" ? undefined : `${shadow(size)}, 0 0 ${size * 0.05}px rgba(0,0,0,.8)`, transform: `scale(${0.92 + 0.08 * pop})`,
        ...(anim === "karaoke" || kind === "gradient" ? { filter: `drop-shadow(0 ${size * 0.03}px ${size * 0.06}px rgba(0,0,0,.75))` } : {}),
        ...(kind === "box" ? { background: "rgba(12,12,14,.86)", padding: `${size * 0.22}px ${size * 0.45}px`, borderRadius: size * 0.22 } : {}),
        ...(kind === "gradient" ? {} : dress(kind, size, c.color, accent)),
      }}>
        {line.words.map((w, i) => {
          const s = word(w, i);
          return <Fragment key={i}><span style={{ ...(unspaced(w.t) ? { display: "inline-block", whiteSpace: "pre" } : {}), ...s }}>{c.uppercase ? w.t.toUpperCase() : w.t}</span>{i < line.words.length - 1 ? gap(w.t, line.words[i + 1].t) : ""}</Fragment>;
        })}
      </div>
    </AbsoluteFill>
  );
};
