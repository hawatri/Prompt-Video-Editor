// {"name":"Progress line","group":"Overlays","seconds":10,"text":"","color":"#ffffff","accent":"#ff6a3d"}
const controls = { place: { type: "choice", label: "Place", value: "top", options: ["top", "bottom"] }, parts: { type: "number", label: "Parts", value: 1, min: 1, max: 12 } };
const at = (f, a, b, from, to, easing) => interpolate(f, [a, b], [from, to], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing });
const out = Easing.out(Easing.cubic), inn = Easing.in(Easing.cubic), io = Easing.inOut(Easing.cubic);
const Graphic = ({ duration: d, width: W, height: H, color, accent, params }) => { const k = useCurrentFrame() / (d - 1), u = Math.min(W, H) / 100, n = params.parts;
  return <div style={{ position: "absolute", left: 2 * u, right: 2 * u, [params.place]: 2 * u, display: "flex", gap: u }}>{Array.from({ length: n }, (_, i) => <div key={i} style={{ flex: 1, height: 0.9 * u, borderRadius: u, background: `${color}55`, overflow: "hidden" }}><div style={{ height: "100%", width: `${Math.max(0, Math.min(1, k * n - i)) * 100}%`, background: accent }} /></div>)}</div>; };
