/** @jsxImportSource #ui */
// The edit check: what a viewer would notice, each with a jump to the place and, where it is safe, a fix.
import { CircleAlert, CircleCheck, Lightbulb, LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import type { Finding, Review } from "../../shared/review.ts";
import { api, edit, set, seek, timecode, useStore } from "./store.ts";

export default function CheckDialog() {
  const p = useStore((s) => s.project!), root = useStore((s) => s.root ?? s.project!), inside = useStore((s) => s.inside.length > 0);
  const [r, setR] = useState<Review | null>(null), [bad, setBad] = useState(""), [busy, setBusy] = useState(false);
  useEffect(() => {
    let gone = false;
    api<Review>(`/projects/${root.id}/review`).then((x) => { if (!gone) { setR(x); setBad(""); } }, (e: Error) => { if (!gone) setBad(e.message); });
    return () => { gone = true; };
  }, [root.id, root.updatedAt]);
  const go = (x: Finding) => { set({ dialog: null, selection: x.clips.filter((id) => p.clips.some((c) => c.id === id)) }); seek(x.from); };
  const fix = async (x: Finding) => { setBusy(true); await edit(x.fix!.ops, x.fix!.label); setBusy(false); };
  const hand = () => set({ dialog: null, workspace: "edit", compose: "Check the edit, then fix every fault and the hints that make sense" });
  const list = (level: Finding["level"], title: string) => { const mine = r!.findings.filter((x) => x.level === level); return mine.length ? <section><h3>{title}</h3><ul>{mine.map((x) => <li key={x.rule + x.from + x.clips.join()}>
    <button className="where" disabled={inside} title={inside ? "Leave the nested clip first" : "Go there"} onClick={() => go(x)}>{level === "fault" ? <CircleAlert /> : <Lightbulb />}<time>{timecode(x.from, p.fps, true)}</time><span>{x.text}</span></button>
    {x.fix ? <button disabled={busy || inside} onClick={() => void fix(x)}>{x.fix.label}</button> : null}</li>)}</ul></section> : null; };
  return <div className="dialog mid check-edit" role="dialog" aria-modal="true" aria-label="Check the edit"><h2>Check the edit</h2>
    {bad ? <p className="bad">{bad}</p> : !r ? <p className="dim"><LoaderCircle className="spin" /> Checking…</p> : r.findings.length ? <>
      {list("fault", "To fix")}{list("hint", "Worth a look")}
    </> : <p className="fine"><CircleCheck />No mistakes found. Watch it once yourself before you post it.</p>}
    <div className="end">{r?.findings.length && !inside ? <button onClick={hand}>Ask the agents to fix these</button> : null}<button className="primary" onClick={() => set({ dialog: null })}>Close</button></div></div>;
}
