// {"name":"Soft colour clouds","group":"Backgrounds","seconds":8,"color":"#1b1464","accent":"#ff6a3d","text":""}
const controls = { third: { type: "color", label: "Third colour", value: "#2aa198" }, speed: { type: "number", label: "Speed", value: 1, min: 0, max: 5, step: 0.1 } };
const at = (f, a, b, from, to, easing) => interpolate(f, [a, b], [from, to], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing });
const out = Easing.out(Easing.cubic), inn = Easing.in(Easing.cubic), io = Easing.inOut(Easing.cubic);
const Graphic = ({ fps, width: W, height: H, color, accent, params }) => { const t = (useCurrentFrame() / fps) * params.speed * 0.4, s = Math.max(W, H);
  return <AbsoluteFill style={{ background: color, overflow: "hidden" }}>{[[accent, 0, 0.9], [params.third, 2.1, 0.8], [accent, 4.2, 0.6], [params.third, 5.1, 0.7]].map(([c, o, z], i) => <div key={i} style={{ position: "absolute", width: s * z, height: s * z, left: W / 2 - (s * z) / 2 + Math.cos(t + o) * W * 0.4, top: H / 2 - (s * z) / 2 + Math.sin(t * 1.3 + o) * H * 0.35, background: `radial-gradient(circle, ${c} 0%, transparent 65%)`, opacity: 0.75, mixBlendMode: "screen" }} />)}</AbsoluteFill>; };
