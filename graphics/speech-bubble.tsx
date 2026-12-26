// {"name":"Speech bubble","group":"Callouts","seconds":4,"text":"Wait, is that a dog?","color":"#ffffff","accent":"#ff6a3d"}
const controls = { side: { type: "choice", label: "Tail", value: "Left", options: ["Left", "Right"] } };
const at = (f, a, b, from, to, easing) => interpolate(f, [a, b], [from, to], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing });
const out = Easing.out(Easing.cubic), inn = Easing.in(Easing.cubic);
const Graphic = ({ duration: d, width: W, height: H, text, color, accent, params }) => { const f = useCurrentFrame(), u = Math.min(W, H) / 100, end = at(f, d - 9, d - 1, 1, 0, inn);
  const L = params.side === "Left";
  return <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", fontFamily: "Inter", color, opacity: end }}><div style={{ position: "relative", maxWidth: "78%", background: "#fff", color: "#17181a", borderRadius: 6 * u, padding: `${4 * u}px ${6 * u}px`, fontSize: 7 * u, fontWeight: 800, lineHeight: 1.18, textAlign: "center", transformOrigin: L ? "18% 130%" : "82% 130%", transform: `scale(${at(f, 0, 12, 0, 1, Easing.out(Easing.back(1.5)))})` }}>{text}<svg viewBox="0 0 20 16" style={{ position: "absolute", width: 8 * u, bottom: -5.6 * u, [L ? "left" : "right"]: "14%", transform: L ? undefined : "scaleX(-1)" }}><path d="M0 0h20C14 4 6 10 0 16 3 10 3 5 0 0z" fill="#fff" /></svg></div></AbsoluteFill>; };
