/** @jsxImportSource #ui */
import { useEffect, useMemo, useRef, useState } from "react";
import { timelineWords } from "../../shared/captions.ts";
import { speakerColor, speakerName } from "../../shared/model.ts";
import { assign } from "../../shared/speakers.ts";
import { ask, edit, notify, seek, set, shown, useStore, useFrame } from "./store.ts";

/** Edit the video by editing what is said. */
export function TranscriptPanel() {
  const p = useStore(shown), playing = useStore((s) => s.playing);
  const words = useMemo(() => timelineWords(p), [p]);
  const [range, setRange] = useState<[number, number] | null>(null);
  const [fixing, setFixing] = useState<number | null>(null);
  const dragging = useRef(false), box = useRef<HTMLDivElement>(null);
  const f = useFrame();
  const now = words.findLastIndex((w) => w.from <= f + 0.5);
  useEffect(() => { if (playing) box.current?.querySelector(".now")?.scrollIntoView({ block: "nearest" }); }, [now, playing]);
  useEffect(() => { const up = () => { dragging.current = false; }; addEventListener("pointerup", up); return () => removeEventListener("pointerup", up); }, []);
  if (!words.length) return <p className="dim pad">{p.assets.some((a) => a.transcriptStatus === "running" || a.transcriptStatus === "queued") ? "Transcribing. Words will appear here." : "Words spoken on the timeline appear here. Select some and press Delete to cut them from the video."}</p>;
  const [a, b] = range ? [Math.min(...range), Math.max(...range)] : [-1, -2];
  const of = (w: { assetId: string }) => p.assets.find((x) => x.id === w.assetId), several = new Set(words.map((w) => `${w.assetId}:${w.who}`)).size > 1 && words.some((w) => w.who !== undefined);
  const names = range ? [...new Set(words.slice(a, b + 1).flatMap((w) => of(w)?.speakers?.map((s) => s.name) ?? []))] : [];
  /** Say whose words the selected ones are. They can come from several files and several places in them. */
  const give = async (pick: string) => {
    const name = pick === "+" ? (await ask("Who says this?"))?.trim() : pick.slice(1);
    if (!name) return;
    const byFile = new Map<string, number[]>();
    for (const w of words.slice(a, b + 1)) byFile.set(w.assetId, [...(byFile.get(w.assetId) ?? []), w.index]);
    void edit([...byFile].flatMap(([id, l]) => {
      const x = p.assets.find((y) => y.id === id)!, runs: [number, number][] = [];
      for (const i of l.sort((m, n) => m - n)) { const r = runs.at(-1); if (r && i <= r[1] + 1) r[1] = i; else runs.push([i, i]); }
      const first = assign(x, runs[0][0], runs[0][1], name);
      return first.type === "speakers" ? [{ ...first, who: runs.map(([m, n]): [number, number, number | null] => [m, n, first.who![0][2]]) }] : [];
    }), `${name} says this`);
    setRange(null);
  };
  const cut = () => {
    if (!range) return;
    // Remove up to the next word when it follows closely, so no stray half-pause is left behind.
    const from = Math.round(words[a].from), next = words[b + 1]?.from ?? Infinity;
    const to = Math.round(next - words[b].to < p.fps * 0.5 ? next : words[b].to);
    if (to <= from) return notify("Those words are too short to cut");
    void edit([{ type: "cutRange", from, to }], `Cut “${words.slice(a, b + 1).map((w) => w.t).join(" ").slice(0, 30)}”`);
    setRange(null);
    seek(from);
  };
  /** Put the cut on the list instead of making it now. */
  const later = () => {
    if (!range) return;
    const from = Math.round(words[a].from), next = words[b + 1]?.from ?? Infinity, to = Math.round(next - words[b].to < p.fps * 0.5 ? next : words[b].to), said = words.slice(a, b + 1).map((w) => w.t).join(" ");
    void edit([{ type: "mark", mark: { id: "k_" + Math.random().toString(36).slice(2, 8), kind: "change", cut: true, words: said.slice(0, 400), text: "Cut", at: Date.now(), from, to } }], "Plan a cut");
    setRange(null);
  };
  const planned = (p.marks ?? []).filter((m) => m.cut && !m.done);
  return (
    <div className="words" ref={box} tabIndex={0} onKeyDown={(e) => {
      if ((e.key === "Delete" || e.key === "Backspace") && range && fixing === null) { e.preventDefault(); e.stopPropagation(); cut(); }
    }}>
      <div className="bar"><span className="dim">{range ? `${b - a + 1} word${b > a ? "s" : ""}` : "Drag to select, double-click to correct"}</span><span className="tools">{range ? <><button title="Puts it on the list that goes to the agents with your next request" onClick={later}>Cut later</button><select aria-label="Who says this" title="Say whose words these are" value="" onChange={(e) => void give(e.target.value)}><option value="" disabled>Said by</option>{names.map((s) => <option key={s} value={"=" + s}>{s}</option>)}<option value="+">Somebody new…</option></select><button onClick={cut}>Cut from video</button></> : <><button onClick={() => set({ dialog: "speakers" })}>Speakers</button><button onClick={() => set({ dialog: "cleanup" })}>Clean up</button></>}</span></div>
      <p>{words.map((w, i) => {
        const gap = i ? (w.from - words[i - 1].to) / p.fps : 0;
        const begins = several && w.who !== undefined && (!i || words[i - 1].who !== w.who || words[i - 1].assetId !== w.assetId);
        return <span key={i}>
          {begins ? <button className="by" title="Rename or change the colours" onClick={() => set({ dialog: "speakers" })}><i style={{ background: speakerColor(of(w), w.who!) }} />{speakerName(of(w), w.who!)}</button> : null}
          {gap > 0.5 ? <button className="gap" title="Cut this pause" onClick={() => { void edit([{ type: "cutRange", from: Math.round(words[i - 1].to + p.fps * 0.08), to: Math.round(w.from - p.fps * 0.08) }], "Cut pause"); }}>{gap.toFixed(1)}s</button> : null}
          {fixing === i ? <input autoFocus defaultValue={w.t} size={Math.max(3, w.t.length)} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { e.currentTarget.value = w.t; e.currentTarget.blur(); } }}
            onBlur={(e) => { const t = e.target.value.trim(); setFixing(null); if (t && t !== w.t) void edit([{ type: "word", assetId: w.assetId, index: w.index, text: t }], "Correct word"); }} />
            : <span className={`w${planned.some((m) => w.from >= m.from - 1 && w.to <= m.to + 1) ? " gone" : ""}${i >= a && i <= b ? " sel" : ""}${i === now ? " now" : ""}`} onDoubleClick={() => { setRange(null); setFixing(i); }}
              onPointerDown={(e) => { if (e.shiftKey && range) setRange([range[0], i]); else { dragging.current = true; setRange([i, i]); seek(Math.ceil(w.from)); } }}
              onPointerEnter={() => { if (dragging.current) setRange((r) => (r ? [r[0], i] : [i, i])); }}>{w.t}</span>}{" "}
        </span>;
      })}</p>
    </div>
  );
}
