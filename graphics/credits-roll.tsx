// {"name":"Credits roll","group":"Endings","seconds":12,"text":"Thank you for watching","color":"#ffffff","accent":"#ff6a3d"}
const controls = { names: { type: "text", label: "Lines, split with ;", value: "Director; Ines Alves; ; Camera; Tom Berg; ; Music; Noor Khan; ; Edited with; PromptVideoEditor" } };
const at = (f, a, b, from, to, easing) => interpolate(f, [a, b], [from, to], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing });
const out = Easing.out(Easing.cubic), inn = Easing.in(Easing.cubic);
const Graphic = ({ duration: d, width: W, height: H, text, color, accent, params }) => { const f = useCurrentFrame(), u = Math.min(W, H) / 100, end = at(f, d - 9, d - 1, 1, 0, inn);
  const l = params.names.split(";").map((x) => x.trim()), lead = (i) => l[i] && !l[i - 1] && l[i + 1];
  return <AbsoluteFill style={{ overflow: "hidden", fontFamily: "Inter", color, textAlign: "center" }}><div style={{ position: "absolute", left: 0, right: 0, top: 0, transform: `translateY(${at(f, 0, d - 24, H, H / 2 - (l.length + 3) * 7 * u)}px)` }}>{l.map((x, i) => <div key={i} style={{ height: 7 * u, fontSize: (lead(i) ? 3.4 : 5) * u, fontWeight: lead(i) ? 500 : 700, color: lead(i) ? accent : color }}>{x}</div>)}<div style={{ fontSize: 8 * u, fontWeight: 800, paddingTop: 16 * u }}>{text}</div></div></AbsoluteFill>; };
