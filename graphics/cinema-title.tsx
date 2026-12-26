// {"name":"Cinema title","group":"Titles","seconds":6,"text":"The long way home","color":"#ffffff","accent":"#ff6a3d"}
const controls = { by: { type: "text", label: "Second line", value: "A film by the sea" } };
const at = (f, a, b, from, to, easing) => interpolate(f, [a, b], [from, to], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing });
const out = Easing.out(Easing.cubic), inn = Easing.in(Easing.cubic);
const Graphic = ({ duration: d, width: W, height: H, text, color, accent, params }) => { const f = useCurrentFrame(), u = Math.min(W, H) / 100, end = at(f, d - 9, d - 1, 1, 0, inn);
  return <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", fontFamily: "Inter", color, opacity: end }}><div style={{ fontFamily: "Playfair Display", fontSize: 9 * u, fontWeight: 600, textAlign: "center", letterSpacing: `${at(f, 0, d, 0.02, 0.12)}em`, opacity: at(f, 6, 34, 0, 1), padding: `0 ${8 * u}px` }}>{text}</div><div style={{ fontSize: 3.2 * u, marginTop: 4 * u, letterSpacing: ".18em", opacity: at(f, 34, 56, 0, 0.8) }}>{params.by}</div></AbsoluteFill>; };
