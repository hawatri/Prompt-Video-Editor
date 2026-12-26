/** @jsxImportSource #ui */
import { taskOf } from "../../shared/crew.ts";
import { useEffect, useRef, useState } from "react";
import { CURSOR_COLORS, type Target, clipShowing } from "../../shared/cursor.ts";
import { type Run, cursorFresh, cursorOf, get, staged, useStore } from "./store.ts";

type Point = { x: number; y: number };
const rect = (sel: string) => {
  const r = document.querySelector(sel)?.getBoundingClientRect();
  return r && r.width > 0 ? r : null;
};

/** Screen position of a target right now. Read every frame, so cursors stick to
 *  their clip through scrolling, zooming and ripple edits. */
function locate(t: Target, run: Run): Point | null {
  const p = staged(get());
  if (!p) return null;
  const lanes = rect(".scroller");
  const inLanes = (x: number, y: number): Point | null => lanes && {
    x: Math.max(lanes.left + 180, Math.min(lanes.right - 24, x)), y: Math.max(lanes.top + 30, Math.min(lanes.bottom - 22, y)),
  };
  const atFrame = (frame: number, track = "V1") => {
    const r = rect(`.lane[data-track="${CSS.escape(track)}"]`);
    return r && inLanes(r.left + (frame / p.fps) * get().pxPerSec, r.top + r.height * 0.55);
  };
  switch (t.kind) {
    case "clip": {
      const r = rect(`[data-clip="${CSS.escape(t.id)}"]`), c = p.clips.find((x) => x.id === t.id);
      if (!c) return null;
      if (!r) return atFrame(t.edge === "end" ? c.start + c.duration : t.frame ?? c.start, c.trackId); // scrolled out of view, so not drawn
      const x = t.edge === "start" ? r.left + 2 : t.edge === "end" ? r.right - 2 : t.frame !== undefined ? r.left + (r.width * (t.frame - c.start)) / c.duration : r.left + Math.min(r.width * 0.5, 90);
      return inLanes(x, r.top + r.height * 0.55);
    }
    case "frame": return atFrame(t.frame, t.track);
    case "source": {
      const c = clipShowing(p, t.media, t.t);
      if (c) return atFrame(c.start + ((t.t - c.srcIn) / c.speed) * p.fps, c.trackId);
      const r = rect(`[data-asset="${CSS.escape(t.media)}"]`);
      if (r) return { x: r.left + 34, y: r.top + r.height / 2 };
      const s = rect(".screen"), a = p.assets.find((x) => x.id === t.media);
      return s && { x: s.left + s.width * (0.15 + 0.6 * (t.t / (a?.duration || 1))), y: s.top + s.height * 0.6 };
    }
    case "card": { const r = rect(`[data-card="${CSS.escape(t.id)}"]`) ?? rect(".board"); return r && { x: r.left + Math.min(r.width * 0.6, 140), y: r.top + Math.min(r.height * 0.5, 90) }; }
    case "preview": { const r = rect(".screen"); return r && { x: r.left + r.width * 0.55, y: r.top + r.height * 0.5 }; }
    case "chat": {
      const box = rect(".runs"), r = rect(`[data-run="${run.id}"]`);
      if (box && r) return { x: r.left + Math.min(150, r.width * 0.5), y: Math.max(box.top + 12, Math.min(box.bottom - 50, r.bottom - 34)) };
      const tab = (rect(".left .bar") ?? rect(".bin .tabs"));
      return tab && { x: tab.left + 34, y: tab.bottom - 8 };
    }
  }
}

/** Where every tag is, so tags of agents on the same spot stack up instead of covering each other. */
const tags = new Map<string, { x: number; y: number; order: number }>();
const TAG = { w: 150, h: 40 };

function Cursor({ run, order }: { run: Run; order: number }) {
  const el = useRef<HTMLDivElement>(null), live = useRef(run);
  live.current = run;
  const [label, setLabel] = useState("Starting");
  useEffect(() => {
    let raf = 0, last = performance.now(), at: Point | null = null, goal: Point | null = null;
    const v = { x: 0, y: 0 };
    let drop = 0;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const r = live.current, step = cursorOf(r.id);
      const tool = r.events.at(-1);
      const working = tool?.kind === "tool" && tool.status === "running";
      setLabel(r.status === "done" && !cursorFresh(r.id) ? "Done" : r.status === "error" ? "Hit a problem" : r.status === "stopped" ? "Stopped" : step && cursorFresh(r.id) ? step.label : working ? tool.label : "Thinking");
      const found = locate(step?.target ?? { kind: "chat" }, r);
      if (found) goal = { x: found.x + (order % 5) * 4, y: found.y + (order % 5) * 3 }; // two agents on one clip stay tellable apart
      if (!goal || !el.current) return;
      if (!at || calm) at = { ...goal };
      let dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      // Slightly under-damped spring: quick to leave, soft to land.
      for (; dt > 0; dt -= 0.008) {
        const h = Math.min(dt, 0.008);
        for (const k of ["x", "y"] as const) {
          v[k] += (170 * (goal[k] - at[k]) - 23 * v[k]) * h;
          at[k] += v[k] * h;
        }
      }
      el.current.style.transform = `translate3d(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px, 0)`;
      // Lower-numbered agents keep their place; this tag slides below any it would cover.
      let want = 0;
      const others = [...tags].filter(([id, o]) => id !== r.id && o.order < order && Math.abs(o.x - at!.x) < TAG.w).map(([, o]) => o).sort((a, b) => a.y - b.y);
      for (const o of others) if (Math.abs(o.y - (at.y + want)) < TAG.h) want = o.y + TAG.h - at.y;
      if (at.y + want > innerHeight - 90) want = Math.min(0, innerHeight - 90 - at.y - (order % 5) * TAG.h);
      drop += (want - drop) * 0.16;
      tags.set(r.id, { x: at.x, y: at.y + drop, order });
      el.current.style.setProperty("--drop", `${drop.toFixed(1)}px`);
      el.current.classList.toggle("flip", at.x > innerWidth - 240);
      el.current.classList.toggle("up", at.y > innerHeight - 70);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); tags.delete(run.id); };
  }, [order, run.id]);
  const color = CURSOR_COLORS[run.slot ?? 0];
  return (
    <div ref={el} className={run.status === "running" ? "cursor" : "cursor leaving"} data-cursor={run.id} style={{ "--c": color } as React.CSSProperties}>
      <svg viewBox="0 0 22 22"><path d="M2 2l6.2 17 3-7.4L19 8.4z" fill={color} stroke="#17181a" strokeWidth="1.6" strokeLinejoin="round" /></svg>
      <div><b>{run.name ?? run.role}{taskOf(run) ? <small> ({taskOf(run)})</small> : null}</b><span>{label}{label === "Thinking" || label.startsWith("Waiting") ? <i className="dots" /> : null}</span></div>
    </div>
  );
}

/** One named arrow per working agent, driven by the tools it is actually calling. */
export function AgentCursors() {
  const runs = useStore((s) => s.runs);
  const [seen, setSeen] = useState<string[]>([]);
  useEffect(() => {
    const working = runs.filter((r) => r.status === "running").map((r) => r.id);
    const fresh = working.filter((id) => !seen.includes(id));
    if (fresh.length) setSeen([...seen, ...fresh]);
  }, [runs, seen]);
  // Finished agents linger long enough to land their last edit and say so.
  const ended = runs.filter((r) => seen.includes(r.id) && r.status !== "running").map((r) => r.id).join();
  useEffect(() => {
    if (!ended) return;
    const t = setTimeout(() => setSeen((s) => s.filter((id) => !ended.split(",").includes(id))), 3200);
    return () => clearTimeout(t);
  }, [ended]);
  return <div className="cursors" aria-hidden="true">{runs.filter((r) => seen.includes(r.id)).map((r) => <Cursor key={r.id} run={r} order={r.slot ?? 0} />)}</div>;
}
