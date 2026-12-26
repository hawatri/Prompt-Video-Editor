// {"name":"Outline to solid","group":"Titles","seconds":3.5,"text":"FOCUS","color":"#ffffff","accent":"#7be0b0"}
const at = (f, a, b, from, to, easing) => interpolate(f, [a, b], [from, to], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing });
const out = Easing.out(Easing.cubic), inn = Easing.in(Easing.cubic), io = Easing.inOut(Easing.cubic);
const Graphic = ({ duration: d, width: W, height: H, text, color, accent }) => { const f = useCurrentFrame(), u = Math.min(W, H) / 100, k = at(f, 14, 34, 0, 100, io), s = { fontFamily: "Anton", fontSize: Math.min(34, 210 / Math.max(4, text.length)) * u, lineHeight: 1, gridArea: "1/1", whiteSpace: "nowrap" };
  return <AbsoluteFill style={{ display: "grid", placeItems: "center", opacity: at(f, 0, 8, 0, 1) * at(f, d - 8, d - 1, 1, 0) }}><div style={{ ...s, color: "transparent", WebkitTextStroke: `${0.35 * u}px ${accent}` }}>{text}</div><div style={{ ...s, color, clipPath: `inset(0 ${100 - k}% 0 0)` }}>{text}</div></AbsoluteFill>; };
