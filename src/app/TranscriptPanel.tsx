import { useEffect, useMemo, useRef, useState } from "react";
import { timelineWords } from "../../shared/captions.ts";
import { edit, notify, seek, shown, useStore, useFrame } from "./store.ts";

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
  return (
    <div className="words" ref={box} tabIndex={0} onKeyDown={(e) => {
      if ((e.key === "Delete" || e.key === "Backspace") && range && fixing === null) { e.preventDefault(); e.stopPropagation(); cut(); }
    }}>
      <div className="bar"><span className="dim">{range ? `${b - a + 1} word${b > a ? "s" : ""}` : "Drag to select, double-click to correct"}</span>{range ? <button onClick={cut}>Cut from video</button> : null}</div>
      <p>{words.map((w, i) => {
        const gap = i ? (w.from - words[i - 1].to) / p.fps : 0;
        return <span key={i}>
          {gap > 0.5 ? <button className="gap" title="Cut this pause" onClick={() => { void edit([{ type: "cutRange", from: Math.round(words[i - 1].to + p.fps * 0.08), to: Math.round(w.from - p.fps * 0.08) }], "Cut pause"); }}>{gap.toFixed(1)}s</button> : null}
          {fixing === i ? <input autoFocus defaultValue={w.t} size={Math.max(3, w.t.length)} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { e.currentTarget.value = w.t; e.currentTarget.blur(); } }}
            onBlur={(e) => { const t = e.target.value.trim(); setFixing(null); if (t && t !== w.t) void edit([{ type: "word", assetId: w.assetId, index: w.index, text: t }], "Correct word"); }} />
            : <span className={`w${i >= a && i <= b ? " sel" : ""}${i === now ? " now" : ""}`} onDoubleClick={() => { setRange(null); setFixing(i); }}
              onPointerDown={(e) => { if (e.shiftKey && range) setRange([range[0], i]); else { dragging.current = true; setRange([i, i]); seek(Math.ceil(w.from)); } }}
              onPointerEnter={() => { if (dragging.current) setRange((r) => (r ? [r[0], i] : [i, i])); }}>{w.t}</span>}{" "}
        </span>;
      })}</p>
    </div>
  );
}
