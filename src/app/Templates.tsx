/** @jsxImportSource #ui */
// The template picker. Every style gets a small drawing of its layout, so no preview videos have to load.
import { Check, FolderOpen } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { type Template, api, attempt, get, loadTemplates, set, setTemplates, useStore } from "./store.ts";

/** A sketch from a few words: background, text, accent, then the parts, back to front. */
function Sketch({ t }: { t: Template }) {
  const [bg, ink, hot, ...parts] = t.art.split(" "), W = t.wide ? 160 : 90, H = t.wide ? 90 : 106, m = W / 2, has = (p: string) => parts.includes(p);
  const type = { fontFamily: "Segoe UI, system-ui, sans-serif", fontWeight: 800, fill: ink, textAnchor: "middle" as const };
  const man = (x: number, y: number, s: number) => <g transform={`translate(${x} ${y}) scale(${s})`} fill="#c9a88d"><path d="M-23 46c0-18 9-25 23-25s23 7 23 25z" fill="#6d7f93" /><circle r="11" cy="8" /><path d="M-11 6c0-9 5-13 11-13s11 4 11 13c-3-5-6-6-11-6s-8 1-11 6z" fill="#3a2b22" /></g>;
  const draw: Record<string, ReactNode> = {
    paper: <path d={`M0 0H${W}V${H}H0z`} fill="#fff" opacity=".12" />, spot: <ellipse cx={m} cy={H * 0.62} rx="34" ry="42" fill="#fff" opacity=".1" />,
    hills: <><path d={`M0 ${H * 0.7}q${W * 0.3}-22 ${W * 0.55}-4t${W * 0.45}-8V${H}H0z`} fill="#7f9c74" /><path d={`M0 ${H * 0.84}q${W * 0.4}-14 ${W}-2V${H}H0z`} fill="#5f8060" /></>,
    person: man(m, H - 46 * 1.25, 1.25), side: man(W * 0.3, H - 46 * 1.4, 1.4), small: man(m, H - 40, 0.87), low: <><path d={`M0 ${H * 0.52}H${W}V${H}H0z`} fill="#4d463f" />{man(m, H - 46, 1)}</>,
    board: <><rect x="4" y="5" width={W - 8} height={H * 0.45} rx="4" fill="#fbfaf6" /><path d="M14 24h22M14 31h14" stroke="#333" strokeWidth="3" strokeLinecap="round" /></>, clip: <><path d={`M0 0H${W}V${H * 0.5}H0z`} fill="#7c98ab" /><path d={`M${m - 6} ${H * 0.25 - 8}l14 8-14 8z`} fill="#fff" /></>,
    boxes: <g fill="none" stroke={hot} strokeWidth="2"><rect x={W - 34} y="14" width="22" height="14" rx="3" /><rect x={W - 34} y="38" width="22" height="12" rx="3" /><path d={`M${W - 23} 28v10`} /></g>,
    list: <g>{[0, 1, 2].map((i) => <g key={i}><circle cx="16" cy={16 + i * 12} r="4" fill={i ? ink : hot} opacity={i ? 0.5 : 1} /><rect x="24" y={13 + i * 12} width={i === 1 ? 34 : 44} height="6" rx="2" fill={ink} opacity={i ? 0.4 : 1} /></g>)}</g>,
    card: <rect x="13" y={H * 0.79} width={W - 26} height="17" rx="5" fill={ink === "#fff" ? "#fff" : hot} opacity=".9" />, frame: <rect x="8" y="9" width={W - 16} height="32" fill="none" stroke={hot} strokeDasharray="3 2" />,
    phone: <rect x={W - 30} y="30" width="21" height="40" rx="5" fill={hot} opacity=".85" stroke="#fff" strokeOpacity=".5" />, orb: <circle cx="20" cy="32" r="13" fill={hot} opacity=".85" />, window: <g><rect x={W * 0.4} y={H * 0.34} width={W * 0.54} height={H * 0.4} rx="4" fill="#fff" stroke="#0003" /><path d={`M${W * 0.4} ${H * 0.34 + 8}h${W * 0.54}`} stroke="#0002" /><rect x={W * 0.45} y={H * 0.34 + 14} width={W * 0.2} height="7" rx="2" fill={hot} /></g>,
    tiles: <g fill="#1c1e24"><rect x="6" y="42" width="16" height="16" rx="4" /><rect x={W - 22} y="50" width="16" height="16" rx="4" fill={hot} /></g>, tile: <g><rect x={m - 16} y={H * 0.45} width="32" height="32" rx="8" fill="#fff" /><circle cx={m} cy={H * 0.45 + 16} r="8" fill={hot} /></g>,
    tape: <g><rect x="7" y={H * 0.36} width="24" height="28" fill="#fff" transform={`rotate(-8 19 ${H * 0.5})`} /><rect x="11" y={H * 0.34} width="15" height="5" fill={hot} opacity=".8" transform="rotate(-12 19 44)" /></g>, flowers: <g fill={hot}>{[[14, 60], [W - 16, 24], [W - 30, 68]].map(([x, y]) => <g key={x}>{[0, 72, 144, 216, 288].map((r) => <ellipse key={r} cx={x} cy={y - 6} rx="3.6" ry="6" transform={`rotate(${r} ${x} ${y})`} />)}<circle cx={x} cy={y} r="3" fill="#ffe08a" /></g>)}</g>,
    poster: <rect x="6" y="6" width={W - 12} height={H - 12} fill="none" stroke={hot} strokeOpacity=".6" />, bars: <g fill={hot}>{[14, 24, 19, 33].map((h, i) => <rect key={i} x={W - 44 + i * 9} y={H - 10 - h} width="6" height={h} rx="1" />)}</g>,
    huge: <text x={m} y={has("person") || has("spot") ? 34 : H * 0.36} fontSize="29" textLength={W - 12} lengthAdjust="spacingAndGlyphs" {...type}>BIG</text>, word: <text x={m} y="28" fontSize="19" {...type}>word</text>, serif: <text x={m} y="31" fontSize="22" {...type} fontFamily="Georgia, serif" fontStyle="italic" fontWeight="400">Serif</text>,
    stack: <g {...type} fontSize="16">{["words", "that", "stack"].map((w, i) => <text key={w} x={m + (i - 1) * 7} y={17 + i * 12}>{w}</text>)}</g>, glow: <g><path d={`M4 48Q${m} 6 ${W - 4} 30`} stroke={hot} strokeWidth="2" fill="none" opacity=".8" /><text x={m} y="30" fontSize="20" {...type} style={{ filter: `drop-shadow(0 0 4px ${hot})` }}>glow</text></g>,
    caption: <text x={m} y={H - 18} fontSize="11" {...type} stroke="#0008" strokeWidth="2" paintOrder="stroke">so <tspan fill={hot}>this</tspan> is</text>, sides: <g {...type} fontSize="15"><text x="32" y="46">key</text><text x={W - 32} y="46" fill={hot}>word</text></g>, bar: <g><text x={W * 0.7} y="34" fontSize="14" {...type}>your best</text><g transform={`rotate(-4 ${W * 0.7} 50)`}><rect x={W * 0.7 - 24} y="42" width="48" height="17" fill={hot} /><text x={W * 0.7} y="55" fontSize="13" {...type} fill="#17181a">line</text></g></g>,
    cursor: <path d={`M${W * 0.7} ${H * 0.6}l0 15 4-4 3 7 3-1-3-7 6 0z`} fill="#16171a" stroke="#fff" />,
  };
  return <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true"><path d={`M0 0H${W}V${H}H0z`} fill={bg} />{parts.map((p) => <g key={p}>{draw[p]}</g>)}</svg>;
}

export default function TemplatesDialog() {
  const all = useStore((s) => s.templates), p = useStore((s) => s.project), chosen = p?.templates ?? [], [q, setQ] = useState(""), wide = !!p && p.width > p.height;
  useEffect(() => { void loadTemplates(); const f = () => void loadTemplates(); addEventListener("focus", f); return () => removeEventListener("focus", f); }, []);
  const list = all.filter((t) => q.toLowerCase().split(/\s+/).every((w) => `${t.name} ${t.about} ${t.id} ${t.group}`.toLowerCase().includes(w))), groups = [...new Set(all.map((t) => t.group))].sort((a, b) => +(b === "Yours") - +(a === "Yours") || (wide ? +/wide/.test(b) - +/wide/.test(a) : 0));
  const toggle = (id: string) => { const now = get().project?.templates ?? []; void setTemplates(now.includes(id) ? now.filter((x) => x !== id) : [...now, id].slice(-3)); };
  return <div className="dialog templates" role="dialog" aria-modal="true" aria-label="Templates"><header><h2>Templates</h2><input autoFocus aria-label="Search templates" placeholder="Search templates" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") set({ dialog: null }); }} /></header>
    <p className="dim">Optional. The agents follow the template's look, timing and sound with your clips. Choose up to three to blend, or type @ in a request to use one just once.</p>
    <div className="tplist">{groups.map((g) => { const l = list.filter((t) => t.group === g); return l.length ? <section key={g}><h3>{g}</h3><div className="tplgrid">{l.map((t) => { const on = chosen.includes(t.id); return <button key={t.id} aria-pressed={on} className={t.wide ? "wide" : ""} title={t.note} onClick={() => toggle(t.id)}><Sketch t={t} /><b>{on ? <Check /> : null}{t.name}</b><small>{t.about}</small>{t.note ? <small className="note">{t.note}</small> : null}</button>; })}</div></section> : null; })}
      {all.length && !list.length ? <p className="dim">No template matches.</p> : null}</div>
    <footer><button className="icon" title="Any folder with a SKILL.md file inside becomes a template" onClick={() => void attempt(api("/templates/folder", {}))}><FolderOpen />Add your own</button><small className="dim">Styles from the reels-edit project, MIT licence</small>{chosen.length ? <button onClick={() => void setTemplates([])}>Use none</button> : null}<button className="primary" onClick={() => set({ dialog: null })}>Done</button></footer></div>;
}
