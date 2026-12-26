// {"name":"Word stack","group":"Titles","seconds":4,"text":"Make things people keep","color":"#ffffff","accent":"#ff6a3d"}
const controls = {};
const at = (f, a, b, from, to, easing) => interpolate(f, [a, b], [from, to], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing });
const out = Easing.out(Easing.cubic), inn = Easing.in(Easing.cubic);
const Graphic = ({ duration: d, width: W, height: H, text, color, accent, params }) => { const f = useCurrentFrame(), u = Math.min(W, H) / 100, end = at(f, d - 9, d - 1, 1, 0, inn);
  const w = text.split(/\s+/).filter(Boolean).slice(0, 7);
  return <AbsoluteFill style={{ justifyContent: "center", padding: `0 ${8 * u}px`, fontFamily: "Anton", color, textTransform: "uppercase", opacity: end }}>{w.map((x, i) => <div key={i} style={{ overflow: "hidden", lineHeight: 1.08 }}><div style={{ fontSize: Math.min(22 * u, (150 * u) / Math.max(3, x.length), (H * 0.8) / w.length), transform: `translateY(${at(f, i * 5, i * 5 + 12, 105, 0, out)}%)`, color: i === w.length - 1 ? accent : color }}>{x}</div></div>)}</AbsoluteFill>; };
