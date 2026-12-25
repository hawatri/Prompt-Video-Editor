import { type CSSProperties, useMemo } from "react";
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { captionLines } from "../../shared/captions.ts";
import { gap, isRtl, unspaced } from "../../shared/scripts.ts";
import { useFonts } from "./scripts.ts";
import type { Clip, Project } from "../../shared/model.ts";

const heavy = (font: string) => (font === "Anton" || font === "Bebas Neue" ? 400 : font === "Playfair Display" || font === "Caveat" ? 700 : 800);
const readable = (hex: string) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return "#111";
  const v = parseInt(m[1], 16);
  return ((v >> 16) * 0.299 + ((v >> 8) & 255) * 0.587 + (v & 255) * 0.114) > 140 ? "#111" : "#fff";
};
const shadow = (size: number) => `0 ${size * 0.03}px ${size * 0.16}px rgba(0,0,0,.55)`;

export const TextClip = ({ clip: c }: { clip: Clip }) => {
  const f = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const size = c.fontSize ?? Math.min(width, height) * 0.085, font = c.font ?? "Inter", accent = c.accent ?? "#ffd23f";
  const kind = c.textStyle ?? "bold", anim = c.animation ?? "rise", left = kind === "lower-third";
  const text = c.uppercase ? (c.text ?? "").toUpperCase() : c.text ?? "";
  const out = anim === "none" ? 1 : interpolate(f, [c.duration - Math.min(8, c.duration / 3), c.duration], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const enter = (delay = 0) => spring({ frame: f - delay, fps, config: { damping: anim === "pop" ? 12 : 200, stiffness: anim === "pop" ? 200 : 140, mass: 0.6 } });
  const style = (k: number): CSSProperties =>
    anim === "none" || anim === "typewriter" ? {} : anim === "fade" ? { opacity: k } : anim === "pop" ? { opacity: Math.min(1, k * 2), transform: `scale(${0.6 + 0.4 * k})` }
      : { opacity: k, transform: `translateY(${(1 - k) * size * 0.6}px)` };
  const body = anim === "words"
    ? text.split("\n").map((l, li) => <div key={li}>{l.split(" ").map((w, i) => <span key={i} style={{ display: "inline-block", whiteSpace: "pre", ...style(enter(i * Math.round(fps * 0.07) + li * 4)) }}>{w + " "}</span>)}</div>)
    : anim === "typewriter" ? <>{text.slice(0, Math.floor((f / fps) * 28))}<span style={{ opacity: 0 }}>{text.slice(Math.floor((f / fps) * 28))}</span></> : text;
  return (
    <AbsoluteFill style={{ alignItems: left ? "flex-start" : "center", justifyContent: "center", padding: `0 ${width * 0.07}px`, opacity: out }}>
      <div style={{
        fontFamily: `"${font}", Poppins, sans-serif`, fontSize: size, lineHeight: 1.12, letterSpacing: font === "Inter" ? "-0.025em" : undefined, whiteSpace: "pre-wrap",
        textAlign: left ? "left" : "center", fontWeight: kind === "plain" ? 600 : heavy(font), color: c.color ?? (kind === "box" ? readable(accent) : "#fff"),
        textShadow: kind === "box" ? undefined : shadow(size),
        ...(kind === "box" ? { background: accent, padding: `${size * 0.2}px ${size * 0.42}px`, borderRadius: size * 0.14 } : {}),
        ...(left ? { borderLeft: `${size * 0.12}px solid ${accent}`, paddingLeft: size * 0.36 } : {}),
        ...(anim === "words" ? {} : style(enter())),
      }}>{body}</div>
    </AbsoluteFill>
  );
};

export const Captions = ({ clip: c, project }: { clip: Clip; project: Project }) => {
  const f = useCurrentFrame() + c.start;
  const { fps, width, height } = useVideoConfig();
  const lines = useMemo(() => captionLines(project, c), [project, c]);
  const all = useMemo(() => lines.map((l) => l.words.map((w) => w.t).join(" ")).join(" "), [lines]);
  const extra = useFonts(all, c.lang ?? project.assets.find((a) => a.id === lines[0]?.words[0].assetId)?.transcript?.language, heavy(c.font ?? "Poppins"));
  const line = lines.find((l) => f >= l.from - 0.5 && f < l.to);
  if (!line) return null;
  const kind = c.textStyle ?? "highlight", font = c.font ?? "Poppins", accent = c.accent ?? "#ffd23f";
  const size = c.fontSize ?? Math.min(width, height) * (kind === "single" ? 0.11 : 0.068);
  const pop = spring({ frame: f - line.from, fps, config: { damping: 200, stiffness: 260, mass: 0.5 } });
  let active = 0;
  line.words.forEach((w, i) => { if (f >= w.from - 0.5) active = i; });
  return (
    <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", padding: `0 ${width * 0.08}px` }}>
      <div dir={isRtl(line.words.map((w) => w.t).join(" ")) ? "rtl" : undefined} style={{
        ...(c.lang ? { textWrap: "balance" } : {}),
        fontFamily: `"${font}", Poppins, ${extra}sans-serif`, fontWeight: heavy(font), fontSize: size, lineHeight: 1.22, textAlign: "center", color: c.color ?? "#fff",
        textShadow: kind === "box" ? undefined : `${shadow(size)}, 0 0 ${size * 0.05}px rgba(0,0,0,.8)`, transform: `scale(${0.92 + 0.08 * pop})`,
        ...(kind === "box" ? { background: "rgba(12,12,14,.86)", padding: `${size * 0.22}px ${size * 0.45}px`, borderRadius: size * 0.22 } : {}),
      }}>
        {line.words.map((w, i) => (
          <span key={i} style={{ ...(unspaced(w.t) ? { display: "inline-block", whiteSpace: "pre" } : {}), color: (kind === "highlight" || kind === "box") && i === active ? (w.color ? c.color ?? "#fff" : accent) : w.color }}>{(c.uppercase ? w.t.toUpperCase() : w.t) + (i < line.words.length - 1 ? gap(w.t, line.words[i + 1].t) : "")}</span>
        ))}
      </div>
    </AbsoluteFill>
  );
};
