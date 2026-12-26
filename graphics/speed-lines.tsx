// {"name":"Speed lines","group":"Backgrounds","seconds":2,"color":"#ffffff","accent":"#ffffff","text":""}
const at = (f, a, b, from, to, easing) => interpolate(f, [a, b], [from, to], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing });
const out = Easing.out(Easing.cubic), inn = Easing.in(Easing.cubic), io = Easing.inOut(Easing.cubic);
const Graphic = ({ width: W, height: H, color }) => { const f = useCurrentFrame(), R = Math.hypot(W, H) / 2, b = Math.floor(f / 2);
  return <svg width={W} height={H}>{Array.from({ length: 70 }, (_, i) => { const a = random(`a${i}-${b}`) * 6.283, w = 0.004 + random(`w${i}-${b}`) * 0.016, r = R * (0.48 + random(`r${i}-${b}`) * 0.3), P = (q, s) => `${W / 2 + Math.cos(q) * s},${H / 2 + Math.sin(q) * s}`; return <polygon key={i} points={`${P(a, r)} ${P(a - w, R * 1.1)} ${P(a + w, R * 1.1)}`} fill={color} opacity={0.85} />; })}</svg>; };
