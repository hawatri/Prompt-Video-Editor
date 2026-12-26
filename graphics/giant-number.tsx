// {"name":"Giant number","group":"Data","seconds":4,"text":"countries in one year","color":"#ffffff","accent":"#ff6a3d"}
const controls = { value: { type: "text", label: "Number", value: "27" } };
const at = (f, a, b, from, to, easing) => interpolate(f, [a, b], [from, to], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing });
const out = Easing.out(Easing.cubic), inn = Easing.in(Easing.cubic);
const Graphic = ({ duration: d, width: W, height: H, text, color, accent, params }) => { const f = useCurrentFrame(), u = Math.min(W, H) / 100, end = at(f, d - 9, d - 1, 1, 0, inn);
  const m = /^(\D*)([\d.,]+)(.*)$/.exec(params.value), n = m ? Number(m[2].replace(/,/g, "")) : NaN, k = at(f, 2, 34, 0, 1, out), dec = m && m[2].includes(".") ? m[2].split(".")[1].length : 0;
  return <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", fontFamily: "Inter", color, opacity: end }}><div style={{ fontFamily: "Anton", fontSize: 58 * u, lineHeight: 1, color: accent, fontVariantNumeric: "tabular-nums" }}>{Number.isFinite(n) ? `${m[1]}${(n * k).toFixed(dec)}${m[3]}` : params.value}</div><div style={{ fontSize: 6 * u, fontWeight: 700, marginTop: 2 * u, opacity: at(f, 24, 38, 0, 1), textAlign: "center" }}>{text}</div></AbsoluteFill>; };
