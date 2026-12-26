// {"name":"Light sweep","group":"Overlays","seconds":2,"text":"","color":"#ffffff","accent":"#ff6a3d"}
const controls = { wide: { type: "number", label: "Width", value: 18, min: 4, max: 60, step: 1 }, strong: { type: "number", label: "Strength", value: 60, min: 5, max: 100, step: 1 } };
const at = (f, a, b, from, to, easing) => interpolate(f, [a, b], [from, to], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing });
const out = Easing.out(Easing.cubic), inn = Easing.in(Easing.cubic);
const Graphic = ({ duration: d, width: W, height: H, text, color, accent, params }) => { const f = useCurrentFrame(), u = Math.min(W, H) / 100, end = at(f, d - 9, d - 1, 1, 0, inn);
  return <AbsoluteFill style={{ overflow: "hidden", mixBlendMode: "screen" }}><i style={{ position: "absolute", top: "-30%", bottom: "-30%", width: `${params.wide}%`, left: `${at(f, 0, d, -40, 130, Easing.inOut(Easing.quad))}%`, transform: "rotate(18deg)", background: `linear-gradient(90deg, transparent, ${color}, transparent)`, opacity: params.strong / 100 }} /></AbsoluteFill>; };
