// {"name":"Two-line bar","group":"Lower thirds","seconds":5,"text":"Maya Fernandes","color":"#ffffff","accent":"#ff6a3d"}
const controls = { job: { type: "text", label: "Second line", value: "Marine biologist" } };
const at = (f, a, b, from, to, easing) => interpolate(f, [a, b], [from, to], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing });
const out = Easing.out(Easing.cubic), inn = Easing.in(Easing.cubic);
const Graphic = ({ duration: d, width: W, height: H, text, color, accent, params }) => { const f = useCurrentFrame(), u = Math.min(W, H) / 100, end = at(f, d - 9, d - 1, 1, 0, inn);
  const a = at(f, 0, 14, 0, 100, out), b = at(f, 7, 21, 0, 100, out);
  return <AbsoluteFill style={{ justifyContent: "flex-end", alignItems: "flex-start", padding: `0 0 ${15 * u}px ${7 * u}px`, fontFamily: "Inter", opacity: end }}><div style={{ background: accent, color: "#141518", fontWeight: 800, fontSize: 6 * u, padding: `${1.2 * u}px ${3.4 * u}px`, clipPath: `inset(0 ${100 - a}% 0 0)` }}>{text}</div><div style={{ background: "#141518", color, fontWeight: 600, fontSize: 3.8 * u, padding: `${1.2 * u}px ${3.4 * u}px`, clipPath: `inset(0 ${100 - b}% 0 0)` }}>{params.job}</div></AbsoluteFill>; };
