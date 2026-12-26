/** @jsxImportSource #ui */
// What the agents have learned from the person's own changes, and the rules the person wrote.
import { Check, Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { TasteList } from "../../server/taste.ts";
import { api, attempt } from "./store.ts";

const SHAPES: [string, string][] = [["vertical", "Vertical videos"], ["wide", "Wide videos"], ["square", "Square videos"]];

/** One line: change it by typing, save with Enter or by leaving the field. */
function Line({ text, note, own, label, onSave, onRemove }: { text: string; note?: string; own?: boolean; label: string; onSave: (v: string) => Promise<unknown>; onRemove: () => void }) {
  const [v, setV] = useState(text);
  useEffect(() => setV(text), [text]);
  const save = async () => { const t = v.trim(); if (!t) return setV(text); if (t !== text && !(await onSave(t))) setV(text); };
  return <li><input aria-label={label} title={v} maxLength={240} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => void save()} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } else if (e.key === "Escape") { e.stopPropagation(); setV(text); } }} />
    <button type="button" className="icon" aria-label={`Remove: ${text}`} title="Remove" onClick={onRemove}><X /></button>{note ? <small>{own ? <Check /> : null}{note}</small> : null}</li>;
}

export function Taste() {
  const [t, setT] = useState<TasteList | null>(null), [rule, setRule] = useState("");
  useEffect(() => { void attempt(api<TasteList>("/taste")).then((x) => x && setT(x)); }, []);
  const change = async (body: object) => { const x = await attempt(api<TasteList>("/taste", body)); if (x) setT(x); return !!x; };
  if (!t) return null;
  const often = (n: { projects: number; times: number }) => (n.projects > 1 ? `Seen in ${n.projects} videos` : `Seen ${n.times} times`);
  return <section className="taste"><h3>What the agents have learned</h3>
    <label className="check"><input type="checkbox" checked={t.on} onChange={(e) => void change({ on: e.target.checked })} />Learn from my changes</label>
    <p className="dim">{t.on ? "When you change what the agents made in the same way more than once, they remember it for the next video. What you ask for, templates and references always go first. Kept on this computer; the AI you chose gets to read these lines." : "Off: nothing new is learned, and the agents do not see any of these lines."}</p>
    {SHAPES.map(([id, name]) => { const l = t.learned.filter((x) => x.shape === id); return l.length ? <div key={id}><h4>{name}</h4><ul>{l.map((x) => <Line key={x.id} text={x.text} label={`${name}, ${x.group}`} own={x.own} note={x.own ? "In your words" : often(x)} onSave={(text) => change({ edit: { id: x.id, text } })} onRemove={() => void change({ remove: x.id })} />)}</ul></div> : null; })}
    {t.learned.length ? null : <p className="dim">Nothing yet.</p>}
    {t.watching ? <p className="dim">{t.watching} more {t.watching === 1 ? "thing" : "things"} seen, but not often or clearly enough to count.</p> : null}
    <div><h4>Your own rules</h4>{t.rules.length ? <ul>{t.rules.map((r) => <Line key={r.id} text={r.text} label="Your rule" onSave={(text) => change({ rule: { id: r.id, text } })} onRemove={() => void change({ removeRule: r.id })} />)}</ul> : null}
      <form onSubmit={async (e) => { e.preventDefault(); if (rule.trim() && (await change({ add: rule.trim() }))) setRule(""); }}><input aria-label="Add your own rule" placeholder="For example: never use emoji in titles" maxLength={240} value={rule} onChange={(e) => setRule(e.target.value)} /><button disabled={!rule.trim()}><Plus />Add rule</button></form></div>
  </section>;
}
