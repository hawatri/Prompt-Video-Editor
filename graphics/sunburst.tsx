// {"name":"Sunburst","group":"Backgrounds","seconds":6,"text":"","color":"#ffd166","accent":"#ffb52e"}
const controls = { rays: { type: "number", label: "Rays", value: 18, min: 6, max: 40, step: 1 }, speed: { type: "number", label: "Speed", value: 12, min: -60, max: 60, step: 1 } };
const at = (f, a, b, from, to, easing) => interpolate(f, [a, b], [from, to], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing });
const out = Easing.out(Easing.cubic), inn = Easing.in(Easing.cubic);
const Graphic = ({ duration: d, width: W, height: H, text, color, accent, params }) => { const f = useCurrentFrame(), u = Math.min(W, H) / 100, end = at(f, d - 9, d - 1, 1, 0, inn);
  const n = params.rays, q = Math.hypot(W, H);
  return <AbsoluteFill style={{ background: color, overflow: "hidden", alignItems: "center", justifyContent: "center" }}><svg width={q} height={q} viewBox="-50 -50 100 100" style={{ flex: "none", transform: `rotate(${(f / 30) * params.speed}deg)` }}>{Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2, b = ((i + 0.5) / n) * Math.PI * 2; return <polygon key={i} points={`0,0 ${Math.cos(a) * 80},${Math.sin(a) * 80} ${Math.cos(b) * 80},${Math.sin(b) * 80}`} fill={accent} />; })}</svg></AbsoluteFill>; };
