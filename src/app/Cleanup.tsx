/** @jsxImportSource #ui */
// Clean up speech: every suggested cut with the words around it, to listen to and tick. One press cuts what is ticked.
import { CircleCheck, LoaderCircle, Play, Square } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { type Cleanup, SLIPS, type Slip, cleanOps, cutFrames } from "../../shared/cleanup.ts";
import { projectDuration } from "../../shared/model.ts";
import { api, edit, get, getFrame, notify, player, seek, set, timecode, useFrame, useStore } from "./store.ts";

export default function CleanupDialog() {
  const p = useStore((s) => s.project!), root = useStore((s) => s.root ?? s.project!), inside = useStore((s) => s.inside.length > 0);
  const [r, setR] = useState<Cleanup | null>(null), [bad, setBad] = useState(""), [busy, setBusy] = useState(false), [flips, setFlips] = useState<Record<string, boolean>>({}), [hearing, setHearing] = useState<Slip | null>(null);
  const f = useFrame(), hears = useRef(false);
  useEffect(() => {
    let gone = false;
    api<Cleanup>(`/projects/${root.id}/cleanup`).then((x) => { if (!gone) { setR(x); setBad(""); } }, (e: Error) => { if (!gone) setBad(e.message); });
    return () => { gone = true; };
  }, [root.id, root.updatedAt]);
  hears.current = !!hearing;
  useEffect(() => () => { if (hears.current) player.current?.pause(); }, []);
  const stop = () => { player.current?.pause(); setHearing(null); };
  useEffect(() => { if (hearing && f >= Math.min(projectDuration(p) - 1, hearing.to + p.fps * 0.7)) stop(); }, [f]);
  const play = (x: Slip) => { if (hearing?.id === x.id) return stop(); player.current?.pause(); seek(Math.max(0, x.from - p.fps)); set({ rate: 1 }); setHearing(x); player.current?.play(); };
  const on = (x: Slip) => flips[x.id] ?? x.on, picked = useMemo(() => r?.slips.filter(on) ?? [], [r, flips]), ops = useMemo(() => cleanOps(p, picked), [p, picked]);
  const fresh = r?.updatedAt === root.updatedAt;
  const apply = async () => {
    stop(); setBusy(true);
    const at = getFrame(), n = picked.length, len = cutFrames(ops), was = root.updatedAt;
    await edit(ops, `Clean up speech, ${n} cut${n > 1 ? "s" : ""}`);
    setBusy(false);
    const now = get(); // a cut that did not work has already said why
    if (now.draft || now.root?.updatedAt !== was) { seek(at); set({ dialog: null }); notify(`${n} cut${n > 1 ? "s" : ""} made, ${(len / p.fps).toFixed(1)} s shorter. Undo brings them all back`); }
  };
  const group = (kind: Slip["kind"]) => {
    const mine = r!.slips.filter((x) => x.kind === kind), all = mine.every(on);
    return mine.length ? <section key={kind}><h3><label><input type="checkbox" checked={all} ref={(el) => { if (el) el.indeterminate = !all && mine.some(on); }} onChange={() => setFlips({ ...flips, ...Object.fromEntries(mine.map((x) => [x.id, !all])) })} />{SLIPS[kind]}</label><small>{mine.filter(on).length} of {mine.length}</small></h3>
      <ul>{mine.map((x) => <li key={x.id}>
        <label><input type="checkbox" checked={on(x)} onChange={() => setFlips({ ...flips, [x.id]: !on(x) })} />
          <time>{timecode(x.from, p.fps, true)}</time><span><span className="dim">{x.before} </span><mark>{x.text}</mark><span className="dim"> {x.after}</span>{x.note || x.sure === "low" ? <small>{x.note ?? "Not sure about this one"}</small> : null}</span></label>
        <button className="icon" disabled={inside} aria-label={hearing?.id === x.id ? "Stop" : "Play this bit"} title={hearing?.id === x.id ? "Stop" : "Play this bit, with a second before it"} onClick={() => play(x)}>{hearing?.id === x.id ? <Square /> : <Play />}</button></li>)}</ul></section> : null;
  };
  return <div className="dialog mid cleanup" role="dialog" aria-modal="true" aria-label="Clean up speech"><h2>Clean up speech</h2>
    {inside ? <p className="dim">Go back to the main timeline to do this.</p> : bad ? <p className="bad">{bad}</p> : !r ? <p className="dim"><LoaderCircle className="spin" /> Listening for slips…</p> : r.slips.length ? <>
      <p className="dim">Ticked ones are quite certain. Play the others before you decide.</p>{(Object.keys(SLIPS) as Slip["kind"][]).map(group)}
    </> : r.words ? <p className="fine"><CircleCheck />Nothing to clean up.</p> : <p className="dim">There are no transcribed words on the timeline yet. Wait for “Transcribed” on your clip, then open this again.</p>}
    <div className="end"><button onClick={() => set({ dialog: null })}>Close</button>{r?.slips.length && !inside ? <button className="primary" disabled={!picked.length || busy || !fresh} onClick={() => void apply()}>{picked.length ? `Cut ${picked.length}, ${(cutFrames(ops) / p.fps).toFixed(1)} s` : "Nothing ticked"}</button> : null}</div></div>;
}
