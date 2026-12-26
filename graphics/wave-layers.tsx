// {"name":"Rolling waves","group":"Backgrounds","seconds":8,"text":"","color":"#ffffff","accent":"#3a7ca5"}
const controls = { speed: { type: "number", label: "Speed", value: 30, min: 0, max: 120, step: 1 } };
const at = (f, a, b, from, to, easing) => interpolate(f, [a, b], [from, to], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing });
const out = Easing.out(Easing.cubic), inn = Easing.in(Easing.cubic);
const Graphic = ({ duration: d, width: W, height: H, text, color, accent, params }) => { const f = useCurrentFrame(), u = Math.min(W, H) / 100, end = at(f, d - 9, d - 1, 1, 0, inn);
  return <AbsoluteFill style={{ background: accent, overflow: "hidden" }}>{[0, 1, 2, 3, 4].map((i) => { const p = Array.from({ length: 41 }, (_, x) => `${x * 2.5},${22 + i * 15 + Math.sin(x * 0.32 + (f / 30) * params.speed * 0.03 * (i % 2 ? 1 : -1) + i * 1.8) * 5 + Math.sin(x * 0.13 + i) * 4}`).join(" "); return <svg key={i} viewBox="0 0 100 100" preserveAspectRatio="none" style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}><polygon points={`0,100 ${p} 100,100`} fill="#000" opacity={0.13} /></svg>; })}</AbsoluteFill>; };
