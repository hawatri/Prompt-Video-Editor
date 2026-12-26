// {"name":"Thank-you card","group":"Endings","seconds":4,"text":"Thank you","color":"#ffffff","accent":"#1f3d36"}
const controls = { under: { type: "text", label: "Under it", value: "See you next week" } };
const at = (f, a, b, from, to, easing) => interpolate(f, [a, b], [from, to], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing });
const out = Easing.out(Easing.cubic), inn = Easing.in(Easing.cubic);
const Graphic = ({ duration: d, width: W, height: H, text, color, accent, params }) => { const f = useCurrentFrame(), u = Math.min(W, H) / 100, end = at(f, d - 9, d - 1, 1, 0, inn);
  return <AbsoluteFill style={{ background: accent, clipPath: `circle(${at(f, 0, 22, 0, 120, out)}% at 50% 60%)`, alignItems: "center", justifyContent: "center", fontFamily: "Playfair Display", color }}><div style={{ fontSize: 17 * u, fontWeight: 700, lineHeight: 1.05, textAlign: "center", overflow: "hidden" }}><div style={{ transform: `translateY(${at(f, 12, 30, 105, 0, out)}%)`, paddingBottom: 2 * u }}>{text}</div></div><div style={{ fontFamily: "Inter", fontSize: 4.6 * u, fontWeight: 500, marginTop: 2 * u, opacity: at(f, 30, 44, 0, 1) }}>{params.under}</div></AbsoluteFill>; };
