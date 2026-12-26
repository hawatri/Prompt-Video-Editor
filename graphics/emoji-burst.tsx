// {"name":"Emoji burst","group":"Overlays","seconds":2.5,"text":"🎉 ✨ 🔥","color":"#ffffff","accent":"#ffffff"}
const controls = { amount: { type: "number", label: "Amount", value: 26, min: 4, max: 80 } };
const at = (f, a, b, from, to, easing) => interpolate(f, [a, b], [from, to], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing });
const out = Easing.out(Easing.cubic), inn = Easing.in(Easing.cubic), io = Easing.inOut(Easing.cubic);
const Graphic = ({ duration: d, width: W, height: H, text, params }) => { const f = useCurrentFrame(), m = Math.min(W, H), e = text.trim().split(/\s+/), t = f / d;
  return <AbsoluteFill>{Array.from({ length: params.amount }, (_, i) => { const a = random(`a${i}`) * 6.283, v = 0.35 + random(`v${i}`) * 0.75, k = 1 - (1 - t) ** 2.4; return <div key={i} style={{ position: "absolute", left: W / 2, top: H / 2, fontSize: m * (0.05 + random(`s${i}`) * 0.06), transform: `translate(-50%,-50%) translate(${Math.cos(a) * v * k * m * 0.8}px,${Math.sin(a) * v * k * m * 0.8 + t * t * m * 0.5}px) rotate(${(random(`r${i}`) - 0.5) * 500 * t}deg)`, opacity: at(t, 0.65, 1, 1, 0) }}>{e[i % e.length]}</div>; })}</AbsoluteFill>; };
