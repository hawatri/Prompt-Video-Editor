/** @jsxImportSource #ui */
// Things the person has to know about their files. A warning about saving goes away by itself once it is saved.
import { CircleAlert, X } from "lucide-react";
import { get, set, useStore } from "./store.ts";

export function Troubles() {
  const list = useStore((s) => s.troubles);
  return list.length ? <div className="troubles">{list.map((t) => <div key={t.text} role={t.kind === "save" ? "alert" : "status"} className={t.kind}><CircleAlert /><span>{t.text}</span>
    {t.kind === "note" ? <button className="icon" aria-label="Dismiss" onClick={() => set({ troubles: get().troubles.filter((x) => x !== t) })}><X /></button> : null}</div>)}</div> : null;
}
