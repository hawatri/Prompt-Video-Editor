// Built-in graphics. Same format agents write, so any of them can be opened and changed.
// Text and colours come from the clip: props.text, props.color, props.accent.
export type Element = { name: string; group: "Titles" | "Callouts" | "Shapes" | "Backgrounds"; seconds: number; text?: string; color?: string; accent?: string; code: string };
const IN = `const f = useCurrentFrame();
  const inn = spring({ frame: f, fps, config: { damping: 200, mass: 0.6 } });
  const out = interpolate(f, [duration - 9, duration - 1], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" });
  const u = Math.min(width, height) / 100;`;
const P = `{ duration, fps, width, height, text, color, accent }`;
const full = (style: string) => `<AbsoluteFill style={{ background: ${style} }} />`;

export const ELEMENTS: Element[] = [
  { name: "Clean lower third", group: "Titles", seconds: 4, text: "Your Name\nWhat you do", color: "#ffffff", accent: "#ff6a3d", code: `const Graphic = (${P}) => {
  ${IN}
  const [a, b] = text.split("\\n");
  return <AbsoluteFill style={{ opacity: out }}>
    <div style={{ position: "absolute", left: 7 * u, bottom: height * 0.24, display: "flex", gap: 2.4 * u }}>
      <div style={{ width: 1 * u, background: accent, transform: \`scaleY(\${inn})\`, transformOrigin: "bottom" }} />
      <div style={{ overflow: "hidden", color, fontFamily: "Inter", textShadow: "0 2px 14px rgba(0,0,0,.5)" }}>
        <div style={{ fontSize: 6.4 * u, fontWeight: 800, lineHeight: 1.15, transform: \`translateX(\${(inn - 1) * 105}%)\` }}>{a}</div>
        <div style={{ fontSize: 3.6 * u, fontWeight: 600, lineHeight: 1.3, opacity: interpolate(f, [8, 16], [0, 0.85], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }) }}>{b}</div>
      </div>
    </div></AbsoluteFill>; };` },
  { name: "Block title", group: "Titles", seconds: 3, text: "BIG\nIDEA", color: "#ffffff", accent: "#ffd23f", code: `const Graphic = (${P}) => {
  ${IN}
  const lines = text.split("\\n");
  return <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", opacity: out }}>{lines.map((l, i) => {
    const k = spring({ frame: f - i * 4, fps, config: { damping: 200, mass: 0.5 } }), last = i === lines.length - 1;
    return <div key={i} style={{ clipPath: \`inset(0 \${(1 - k) * 100}% 0 0)\`, background: last ? accent : "#111", color: last ? "#111" : color, fontFamily: "Anton", fontSize: 16 * u, lineHeight: 1.12, padding: \`0 \${3 * u}px\`, marginTop: i ? u : 0 }}>{l}</div>; })}</AbsoluteFill>; };` },
  { name: "Typewriter", group: "Titles", seconds: 4, text: "It started with one idea.", color: "#ffffff", accent: "#7be0b0", code: `const Graphic = (${P}) => {
  ${IN}
  const n = Math.floor((f / fps) * 18);
  return <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", padding: 9 * u, opacity: out }}>
    <div style={{ fontFamily: "Inter", fontWeight: 600, fontSize: 6.6 * u, color, textAlign: "center", textShadow: "0 2px 16px rgba(0,0,0,.6)" }}>{text.slice(0, n)}<span style={{ color: accent, opacity: f % fps < fps / 2 ? 1 : 0 }}>|</span><span style={{ opacity: 0 }}>{text.slice(n)}</span></div></AbsoluteFill>; };` },
  { name: "Quote", group: "Titles", seconds: 5, text: "Make it simple.\nThen make it better.", color: "#ffffff", accent: "#ffd23f", code: `const Graphic = (${P}) => {
  ${IN}
  return <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", padding: 10 * u, opacity: out * inn, background: "rgba(0,0,0,.45)" }}>
    <div style={{ fontFamily: "Playfair Display", fontWeight: 700, color: accent, fontSize: 24 * u, lineHeight: 0.6, height: 9 * u }}>“</div>
    <div style={{ fontFamily: "Playfair Display", fontWeight: 700, color, fontSize: 7.4 * u, lineHeight: 1.25, textAlign: "center", whiteSpace: "pre-wrap", transform: \`translateY(\${(1 - inn) * 3 * u}px)\` }}>{text}</div></AbsoluteFill>; };` },
  { name: "Countdown", group: "Titles", seconds: 3, text: "3", color: "#ffffff", accent: "#ff6a3d", code: `const Graphic = (${P}) => {
  const f = useCurrentFrame(), u = Math.min(width, height) / 100, total = Math.max(1, parseInt(text) || 3), each = duration / total;
  const i = Math.min(total - 1, Math.floor(f / each)), k = (f - i * each) / each;
  return <AbsoluteFill style={{ alignItems: "center", justifyContent: "center" }}>
    <svg width={52 * u} height={52 * u} viewBox="0 0 100 100" style={{ position: "absolute", transform: "rotate(-90deg)" }}><circle cx="50" cy="50" r="46" fill="rgba(0,0,0,.45)" stroke="rgba(255,255,255,.2)" strokeWidth="4" /><circle cx="50" cy="50" r="46" fill="none" stroke={accent} strokeWidth="4" strokeDasharray="289" strokeDashoffset={289 * k} /></svg>
    <div style={{ fontFamily: "Anton", fontSize: 26 * u, color, transform: \`scale(\${interpolate(k, [0, 0.2], [1.35, 1], { extrapolateRight: "clamp" })})\` }}>{total - i}</div></AbsoluteFill>; };` },
  { name: "Subscribe button", group: "Callouts", seconds: 3, text: "Subscribe", color: "#ffffff", accent: "#e62117", code: `const Graphic = (${P}) => {
  ${IN}
  const tap = interpolate(f, [fps, fps + 3, fps + 7], [1, 0.9, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }), done = f > fps + 3;
  return <AbsoluteFill style={{ alignItems: "center", justifyContent: "flex-end", paddingBottom: height * 0.26, opacity: out }}>
    <div style={{ transform: \`scale(\${inn * tap})\`, background: done ? "#3a3a3a" : accent, color, fontFamily: "Inter", fontWeight: 800, fontSize: 5.6 * u, padding: \`\${2 * u}px \${5 * u}px\`, borderRadius: 1.6 * u, boxShadow: "0 8px 30px rgba(0,0,0,.4)" }}>{done ? text + "d ✓" : text}</div></AbsoluteFill>; };` },
  { name: "Arrow", group: "Callouts", seconds: 2, accent: "#ffd23f", code: `const Graphic = (${P}) => {
  ${IN}
  return <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", opacity: out }}><svg width={44 * u} height={30 * u} viewBox="0 0 220 150" fill="none" stroke={accent} strokeWidth="13" strokeLinecap="round" strokeLinejoin="round" style={{ transform: \`translateX(\${Math.sin(f / 5) * u}px)\` }}>
    <path d="M15 30C60 120 130 130 195 95" pathLength="1" strokeDasharray="1" strokeDashoffset={1 - inn} /><path d="M160 80L198 94L178 130" pathLength="1" strokeDasharray="1" strokeDashoffset={1 - interpolate(f, [8, 15], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" })} /></svg></AbsoluteFill>; };` },
  { name: "Highlight circle", group: "Callouts", seconds: 2, accent: "#ff3b30", code: `const Graphic = (${P}) => {
  ${IN}
  return <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", opacity: out }}><svg width={50 * u} height={36 * u} viewBox="0 0 250 180" fill="none" stroke={accent} strokeWidth="9" strokeLinecap="round"><path d="M140 14C50 2 8 50 14 98C22 158 110 172 170 160C232 146 250 86 214 46C186 16 130 10 90 26" pathLength="1" strokeDasharray="1" strokeDashoffset={1 - interpolate(f, [0, 16], [0, 1], { extrapolateRight: "clamp", easing: Easing.inOut(Easing.cubic) })} /></svg></AbsoluteFill>; };` },
  { name: "Badge", group: "Callouts", seconds: 2, text: "NEW", color: "#111111", accent: "#ffd23f", code: `const Graphic = (${P}) => {
  ${IN}
  const k = spring({ frame: f, fps, config: { damping: 11, stiffness: 190, mass: 0.6 } });
  return <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", opacity: out }}><div style={{ transform: \`scale(\${k}) rotate(-6deg)\`, background: accent, color, fontFamily: "Anton", fontSize: 11 * u, lineHeight: 1.2, padding: \`\${u}px \${4 * u}px\`, borderRadius: 2 * u }}>{text}</div></AbsoluteFill>; };` },
  { name: "Progress bar", group: "Shapes", seconds: 10, accent: "#ff6a3d", code: `const Graphic = (${P}) => { const f = useCurrentFrame(); return <AbsoluteFill><div style={{ position: "absolute", left: 0, bottom: 0, height: height * 0.008, width: \`\${(100 * (f + 1)) / duration}%\`, background: accent }} /></AbsoluteFill>; };` },
  { name: "Frame border", group: "Shapes", seconds: 4, accent: "#ffffff", code: `const Graphic = (${P}) => {
  ${IN}
  return <AbsoluteFill style={{ padding: 4 * u, opacity: inn * out }}><div style={{ flex: 1, border: \`\${0.6 * u}px solid \${accent}\` }} /></AbsoluteFill>; };` },
  { name: "Rectangle", group: "Shapes", seconds: 3, accent: "#5aa9ff", code: `const Graphic = (${P}) => { const u = Math.min(width, height) / 100; return <AbsoluteFill style={{ alignItems: "center", justifyContent: "center" }}><div style={{ width: 50 * u, height: 30 * u, background: accent }} /></AbsoluteFill>; };` },
  { name: "Circle", group: "Shapes", seconds: 3, accent: "#5aa9ff", code: `const Graphic = (${P}) => { const u = Math.min(width, height) / 100; return <AbsoluteFill style={{ alignItems: "center", justifyContent: "center" }}><div style={{ width: 40 * u, height: 40 * u, borderRadius: "50%", background: accent }} /></AbsoluteFill>; };` },
  { name: "Cinema bars", group: "Shapes", seconds: 5, accent: "#000000", code: `const Graphic = (${P}) => {
  ${IN}
  const h = height * 0.11 * inn * out; return <AbsoluteFill><div style={{ position: "absolute", top: 0, width: "100%", height: h, background: accent }} /><div style={{ position: "absolute", bottom: 0, width: "100%", height: h, background: accent }} /></AbsoluteFill>; };` },
  { name: "Confetti", group: "Shapes", seconds: 3, accent: "#ffd23f", code: `const Graphic = (${P}) => { const f = useCurrentFrame(), t = f / fps, u = Math.min(width, height) / 100, cs = [accent, "#ff6a3d", "#5aa9ff", "#7be0b0", "#ff9ccf"];
  return <AbsoluteFill>{Array.from({ length: 90 }, (_, i) => { const vx = (random("x" + i) - 0.5) * width * 0.9, vy = -height * (0.35 + random("y" + i) * 0.55);
    return <div key={i} style={{ position: "absolute", left: width / 2 + vx * t, top: height * 0.62 + vy * t + height * 0.42 * t * t, width: 1.7 * u, height: 2.8 * u, background: cs[i % 5], transform: \`rotate(\${random("r" + i) * 360 + f * 9 * (random("s" + i) - 0.5)}deg) rotateX(\${f * 14}deg)\` }} />; })}</AbsoluteFill>; };` },
  { name: "Solid colour", group: "Backgrounds", seconds: 5, accent: "#15161a", code: `const Graphic = (${P}) => ${full("accent")};` },
  { name: "Gradient", group: "Backgrounds", seconds: 5, color: "#1b2a4a", accent: "#ff6a3d", code: `const Graphic = (${P}) => { const f = useCurrentFrame(); return ${full("`linear-gradient(${140 + f * 0.4}deg, ${color}, ${accent})`")}; };` },
  { name: "Moving grid", group: "Backgrounds", seconds: 5, color: "#15161a", accent: "#3b4452", code: `const Graphic = (${P}) => { const f = useCurrentFrame(), s = Math.min(width, height) / 12; return <AbsoluteFill style={{ backgroundColor: color, backgroundImage: \`linear-gradient(\${accent} 2px, transparent 2px), linear-gradient(90deg, \${accent} 2px, transparent 2px)\`, backgroundSize: \`\${s}px \${s}px\`, backgroundPosition: \`\${f}px \${f}px\` }} />; };` },
];
