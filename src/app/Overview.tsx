/** @jsxImportSource #ui */
// The whole video in one thin strip. Drag the window in it to get around a long timeline.
import { type RefObject, useEffect, useRef } from "react";
import { type Project, projectDuration } from "../../shared/model.ts";

const H = 26, COLOURS: Record<string, string> = { video: "#5b8fc7", image: "#7d92c0", audio: "#4c9c87", text: "#c99a45", captions: "#a08a45", motion: "#c66a78", adjust: "#9678c9", nest: "#b9b9c0" };
export function Overview({ p, scale, scroller, head }: { p: Project; scale: number; scroller: RefObject<HTMLDivElement | null>; head: number }) {
  const box = useRef<HTMLDivElement>(null), cv = useRef<HTMLCanvasElement>(null), win = useRef<HTMLDivElement>(null), total = projectDuration(p) / p.fps;
  useEffect(() => {
    const draw = () => {
      const c = cv.current, w = box.current?.clientWidth ?? 0;
      if (!c || !w) return;
      const d = devicePixelRatio || 1, g = c.getContext("2d")!, rows = [...p.tracks.filter((t) => t.kind === "visual").reverse(), ...p.tracks.filter((t) => t.kind === "audio")].filter((t) => p.clips.some((x) => x.trackId === t.id)), h = (H - 4) / Math.max(1, rows.length), at = new Map(rows.map((t, i) => [t.id, i]));
      c.width = w * d; c.height = H * d; g.scale(d, d);
      for (const x of p.clips) { g.fillStyle = x.tag ?? COLOURS[x.kind]; g.fillRect((x.start / p.fps / total) * w, 2 + at.get(x.trackId)! * h, Math.max(1, (x.duration / p.fps / total) * w - 0.5), Math.max(1, h - 1)); }
    };
    draw();
    const o = new ResizeObserver(draw);
    o.observe(box.current!);
    return () => o.disconnect();
  }, [p.clips, p.tracks, p.fps, total]);
  useEffect(() => {
    const el = scroller.current!, place = () => { const s = total * scale, a = Math.min(1, el.scrollLeft / s), b = Math.min(1, (el.scrollLeft + el.clientWidth - head) / s); if (win.current) { win.current.style.left = `${a * 100}%`; win.current.style.width = `${Math.max(0.6, (b - a) * 100)}%`; } };
    place();
    el.addEventListener("scroll", place, { passive: true });
    const o = new ResizeObserver(place);
    o.observe(el);
    return () => { el.removeEventListener("scroll", place); o.disconnect(); };
  }, [scale, total, head]);
  return <div className="overview" ref={box} title="The whole video. Click or drag to go there" onPointerDown={(e) => {
    if (e.button) return;
    e.preventDefault();
    const r = box.current!.getBoundingClientRect(), v = win.current!.getBoundingClientRect(), hold = e.clientX >= v.left && e.clientX <= v.right ? e.clientX - v.left : v.width / 2, el = scroller.current!;
    const go = (x: number) => { el.scrollLeft = ((x - hold - r.left) / r.width) * total * scale; }, mv = (ev: PointerEvent) => go(ev.clientX), end = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", end); removeEventListener("pointercancel", end); };
    go(e.clientX);
    addEventListener("pointermove", mv); addEventListener("pointerup", end); addEventListener("pointercancel", end);
  }}><canvas ref={cv} /><div ref={win} /></div>;
}
