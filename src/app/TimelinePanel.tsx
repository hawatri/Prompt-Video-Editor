/** @jsxImportSource #ui */
import { PaneButtons } from "./Chrome.tsx";
import { BetweenVerticalStart, ChevronLeft, Link, MoveHorizontal, Spline, Unlink, ArrowLeftToLine, ArrowRightToLine, BookmarkPlus, Flag, Group, Mic, MousePointer2, Slice, Snowflake, Ungroup, AudioLines, Captions, Eye, EyeOff, Link2, Link2Off, Lock, Magnet, Redo2, Scissors, Trash2, Type, Undo2, Unlock, Volume2, VolumeX, ZoomIn, ZoomOut } from "lucide-react";
import { type PointerEvent as RPointerEvent, memo, useEffect, useMemo, useLayoutEffect, useRef, useState } from "react";
import { type Asset, type Clip, type Project, type Track, clipEnd, allClips, edges, isMedia, projectDuration, sourceTime, mainTrack, trackKindFor, transitionInto, valueAt } from "../../shared/model.ts";
import { CURSOR_COLORS } from "../../shared/cursor.ts";
import { type Op, drift, mates } from "../../shared/ops.ts";
import { Overview } from "./Overview.tsx";
import { together, addAsset, addCaptions, addText, remove, split } from "./actions.ts";
import { addElement } from "./actions.ts";
import { run } from "./commands.ts";
import { Angles } from "./Angles.tsx";
import { ClipParts, type OnPart, type OnPartOff, type Part, shiftKeys } from "./ClipParts.tsx";
import { Curves } from "./Curves.tsx";
import { shotsAt } from "./TwoUp.tsx";
import { goInside, notify, cancelPreview, setHeight, api, ask, working, edit, get, getFrame, preview, redo, seek, set, shown, staged, timecode, undo, useFrame, useStore } from "./store.ts";

let HEAD = 176; // width of the track names; narrow on phones, as in styles.css
const rowKey = (t: Track) => `${get().project!.id}:${t.id}`;
const heightOf = (t: Track) => get().heights[rowKey(t)] ?? (t.kind === "audio" || t.id === "V1" ? 52 : 30) * (get().tall ? 1.6 : 1);
const layout = (p: Project) => [...p.tracks.filter((t) => t.kind === "visual").reverse(), ...p.tracks.filter((t) => t.kind === "audio")];

const peaks = new Map<string, Uint8Array | Promise<void>>();
/** Loaded waveform of a file, or null (and starts loading it). */
export function peaksOf(pid: string, a?: Asset): Uint8Array | null {
  const key = a?.hasAudio && a.silences ? `/media/${pid}/${a.id}.peaks` : "", got = peaks.get(key);
  if (got instanceof Uint8Array) return got;
  if (key && !got) peaks.set(key, fetch(key).then(async (r) => { if (r.ok) peaks.set(key, new Uint8Array(await r.arrayBuffer())); else peaks.delete(key); }, () => void peaks.delete(key)));
  return null;
}
function usePeaks(pid: string, a?: Asset): Uint8Array | null {
  const [, bump] = useState(0);
  const key = a?.hasAudio && a.silences ? `/media/${pid}/${a.id}.peaks` : "";
  const got = peaks.get(key);
  useEffect(() => {
    if (!key || peaks.get(key) instanceof Uint8Array) return;
    let live = true;
    const job = (peaks.get(key) as Promise<void>) ?? fetch(key).then(async (r) => { if (r.ok) peaks.set(key, new Uint8Array(await r.arrayBuffer())); else peaks.delete(key); }, () => void peaks.delete(key));
    if (!peaks.has(key)) peaks.set(key, job);
    void job.then(() => live && bump((x) => x + 1));
    return () => { live = false; };
  }, [key]);
  return got instanceof Uint8Array ? got : null;
}

function Waveform({ clip: c, data, fps, scale, from, to, height }: { clip: Clip; data: Uint8Array; fps: number; scale: number; from: number; to: number; height: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const w = Math.max(1, Math.ceil(to - from));
  useLayoutEffect(() => {
    const cv = ref.current!, dpr = devicePixelRatio || 1;
    cv.width = w * dpr; cv.height = height * dpr;
    const g = cv.getContext("2d")!;
    g.scale(dpr, dpr);
    g.fillStyle = "rgba(255,255,255,.5)";
    const per = (c.speed / scale) * 100; // 10 ms samples per pixel
    for (let x = 0; x < w; x++) {
      const i = (c.srcIn + ((x + from) / scale) * c.speed) * 100;
      let m = 0;
      for (let k = Math.floor(i); k < Math.max(i + per, Math.floor(i) + 1); k++) m = Math.max(m, data[k] ?? 0);
      const h = Math.max(1, Math.pow(m / 255, 0.7) * height * Math.min(1.3, c.volume));
      g.fillRect(x, height - h, 1, h);
    }
  }, [c.srcIn, c.speed, c.volume, data, fps, scale, from, w, height]);
  return <canvas ref={ref} className="wave" style={{ left: from, width: w, height }} />;
}

function Filmstrip({ clip: c, asset: a, pid, fps, scale, from, to, height }: { clip: Clip; asset: Asset; pid: string; fps: number; scale: number; from: number; to: number; height: number }) {
  const n = Math.max(1, Math.min(100, Math.ceil(a.duration)));
  const w = Math.max(12, Math.round((height * (a.width ?? 16)) / (a.height ?? 9)));
  const cells = [];
  for (let i = Math.floor(from / w); i * w < to; i++) {
    const t = c.srcIn + ((i * w + w / 2) / scale) * c.speed;
    const idx = Math.max(0, Math.min(n - 1, Math.floor((t / a.duration) * n)));
    cells.push(<i key={i} style={{ left: i * w, width: w, backgroundImage: `url(/media/${pid}/${a.id}.strip.jpg)`, backgroundSize: `${w * n}px ${height}px`, backgroundPosition: `${-idx * w}px 0` }} />);
  }
  void fps;
  return <div className="strip">{cells}</div>;
}

/** Has it a volume line? Then volume points are handled there, not as diamonds. */
const hasLine = (c: Clip) => c.kind === "nest" || (isMedia(c) && !!get().project!.assets.find((a) => a.id === c.assetId)?.hasAudio);
const COARSE = matchMedia("(pointer: coarse)").matches;
/** A clip with everything that is selected along with it: its group, and its linked sound or picture. */
const withMates = (c: Clip) => { const s = get(), p = s.project!, g = c.groupId ? p.clips.filter((x) => x.groupId === c.groupId).map((x) => x.id) : [c.id]; return s.linked ? mates(p, g) : g; };
type ClipProps = { clip: Clip; asset?: Asset; p: { id: string; fps: number }; scale: number; height: number; selected: boolean; flash: number; view: [number, number]; locked: boolean; ghost?: boolean; trans?: number; leave?: number; picked?: number[]; away?: number; onPart?: OnPart; off?: OnPartOff; onDown: (e: RPointerEvent, c: Clip, zone: "start" | "end" | "body") => void };
const ClipBox = memo(({ clip: c, asset, p, scale, height, selected, flash, view, locked, ghost, trans = 0, leave = 0, picked, away = 0, onPart, off, onDown }: ClipProps) => {
  const data = usePeaks(p.id, isMedia(c) ? asset : undefined);
  const left = (c.start / p.fps) * scale, width = (c.duration / p.fps) * scale;
  const from = Math.max(0, view[0] - left), to = Math.min(width, view[1] - left);
  const visible = to > from, inner = height - 4, edge = Math.min(COARSE ? 18 : 8, width / 4);
  return (
    <div className={`clip k-${c.kind}${selected ? " sel" : ""}${locked ? " locked" : ""}${c.disabled ? " disabled" : ""}${ghost ? " ghost" : ""}`} style={{ ...(c.tag ? { "--c": c.tag } as React.CSSProperties : {}), left, width: Math.max(2, width), height: inner }}
      data-clip={c.id} title={`${c.name}\n${timecode(c.start, p.fps, true)} to ${timecode(clipEnd(c), p.fps, true)} (${c.duration} frames)`}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); const s = get(); const g = withMates(c); set({ track: c.trackId, menu: { x: e.clientX, y: e.clientY, clip: c.id }, ...(s.selection.includes(c.id) ? {} : { selection: g }) }); }}
      onDoubleClick={() => { if (c.nest && !locked) goInside([...get().inside, { id: c.id, name: c.name }]); }}
      onPointerDown={(e) => {
        const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
        onDown(e, c, x < edge ? "start" : x > width - edge ? "end" : "body");
      }}>
      {visible && c.kind === "video" && asset?.proxy ? <Filmstrip clip={c} asset={asset} pid={p.id} fps={p.fps} scale={scale} from={from} to={to} height={inner} /> : null}
      {visible && c.kind === "image" && asset ? <div className="strip"><i style={{ left: 0, width: "100%", backgroundImage: `url(/media/${p.id}/${asset.file})`, backgroundSize: `auto ${inner}px`, backgroundRepeat: "repeat-x" }} /></div> : null}
      {visible && data ? <Waveform clip={c} data={data} fps={p.fps} scale={scale} from={from} to={to} height={c.kind === "audio" ? inner - 14 : Math.min(18, inner)} /> : null}
      {width > 28 ? <span className="name" style={{ marginLeft: Math.max(0, from) }}>{c.nest ? "▣ " : ""}{c.groupId ? "⛓ " : ""}{c.transition && c.transition !== "none" ? "◣ " : ""}{c.text || c.name}{c.speed !== 1 ? ` · ${+c.speed.toFixed(2)}×` : ""}{c.nest ? ` · ${allClips(c.nest.clips).length} clips` : ""}</span> : null}
      {away ? <button type="button" className="away" style={{ left: Math.max(0, from) + 4 }} title={`This sound is ${Math.abs(away)} frames ${away < 0 ? "late" : "early"} for its picture. Click to bring it back in step`} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); void edit([{ type: "move", ids: [c.id], delta: away }], "Bring sound back in step"); }}>{away < 0 ? "+" : "−"}{Math.abs(away)} f</button> : null}
      {flash ? <em key={flash} className="flash" /> : null}
      <s className="h l" style={{ width: edge }} /><s className="h r" style={{ width: edge }} />
      {visible && !locked && onPart && off ? <ClipParts c={c} px={scale / p.fps} height={inner} from={from} to={to} sound={(isMedia(c) && !!asset?.hasAudio) || c.kind === "nest"} trans={trans} leave={leave} picked={picked} selected={selected} onPart={onPart} off={off} /> : null}
    </div>
  );
});

function Playhead({ fps, scale }: { fps: number; scale: number }) {
  const f = useFrame();
  return <div className="playhead" style={{ transform: `translateX(${HEAD + (f / fps) * scale}px)` }}><i /></div>;
}

function Ruler({ fps, scale, view, width }: { fps: number; scale: number; view: [number, number]; width: number }) {
  const steps = [1 / fps, 5 / fps, 10 / fps, 0.5, 1, 2, 5, 10, 30, 60, 120, 300];
  const step = steps.find((s) => s * scale >= 64) ?? 600;
  const out = [];
  for (let i = Math.max(0, Math.floor(view[0] / scale / step)); i * step * scale < Math.min(view[1], width); i++)
    out.push(<span key={i} style={{ left: i * step * scale }}>{timecode(Math.round(i * step * fps), fps, false)}</span>);
  return <>{out}</>;
}

/** Along the ruler: green is rendered and plays smoothly, amber is still being prepared. */
function CacheBar({ scale, fps }: { scale: number; fps: number }) {
  const c = useStore((s) => s.cache), p = useStore((s) => s.project!);
  if (!c || !p.clips.length) return null;
  const total = projectDuration(p), fresh = c.updatedAt === p.updatedAt;
  return <div className="cachebar" title="Green parts are ready to play smoothly">{c.ready.map((r, i) => { const a = i * c.piece, b = Math.min(total, a + c.piece); return b > a ? <i key={i} className={r && fresh ? "" : "wait"} style={{ left: (a / fps) * scale, width: ((b - a) / fps) * scale }} /> : null; })}</div>;
}

const Btn = ({ on, label, k, children, ...r }: { on?: boolean; label: string; k?: string } & React.ButtonHTMLAttributes<HTMLButtonElement>) =>
  <button type="button" className={`icon${on ? " on" : ""}`} aria-pressed={on} aria-label={label} title={k ? `${label} (${k})` : label} {...r}>{children}</button>;

/** The timelines of this project, when there is more than one. */
const MAIN = { id: "main", name: "Main" };
function Sheets() {
  const others = useStore((s) => s.project!.sheets), now = useStore((s) => s.project!.sheet) ?? MAIN, open = (id: string, name: string) => void edit([{ type: "sheet", do: "open", id }], `Open ${name}`).then(() => set({ selection: [] }));
  if (!others?.length) return null;
  const all = [now, ...others].sort((a, b) => (a.id === "main" ? -1 : b.id === "main" ? 1 : a.id < b.id ? -1 : 1));
  return <nav className="sheets" role="tablist" aria-label="Timelines">{all.map((s) => <button key={s.id} role="tab" aria-selected={s.id === now.id} title={s.id === now.id ? "Double-click to rename" : `Open ${s.name}`} onClick={() => s.id !== now.id && open(s.id, s.name)} onDoubleClick={async () => { const n = await ask("Name of the timeline", s.name); if (n?.trim()) void edit([{ type: "sheet", do: "rename", id: s.id, name: n }], "Rename the timeline"); }}>{s.name}</button>)}
    {others.length ? <select aria-label="Remove a timeline" value="" onChange={(e) => { const s = others.find((x) => x.id === e.target.value); if (s) void edit([{ type: "sheet", do: "remove", id: s.id }], `Remove timeline ${s.name}`); }}><option value="" disabled>Remove…</option>{others.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select> : null}</nav>;
}
export function TimelinePanel() {
  HEAD = document.documentElement.clientWidth < 700 ? 74 : 176;
  const p = useStore(staged), replaying = useStore((s) => !!s.replay && !s.draft), selection = useStore((s) => s.selection), scale = useStore((s) => s.pxPerSec);
  const { ripple, snap, undo: canUndo, redo: canRedo } = { ripple: useStore((s) => s.ripple), snap: useStore((s) => s.snap), undo: useStore((s) => s.undo), redo: useStore((s) => s.redo) };
  const flash = useStore((s) => s.flash), flashColor = useStore((s) => CURSOR_COLORS[s.runs.find((r) => r.id === s.flash.runId)?.slot ?? 0]), playing = useStore((s) => s.playing);
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<[number, number]>([0, 2000]);
  const [guide, setGuide] = useState<number | null>(null);
  const [tip, setTip] = useState<string | null>(null);
  const rows = layout(p), width = Math.max((projectDuration(p) / p.fps) * scale + 600, view[1] - view[0]);

  const measure = () => {
    const el = scroller.current;
    if (el) setView((v) => { const a = Math.max(0, Math.floor(el.scrollLeft / 300 - 1) * 300), b = Math.ceil((el.scrollLeft + el.clientWidth) / 300 + 1) * 300; /* in steps, so most scrolling draws nothing new */ return v[0] === a && v[1] === b ? v : [a, b]; });
  };
  useEffect(() => {
    measure();
    const o = new ResizeObserver(measure);
    o.observe(scroller.current!);
    return () => o.disconnect();
  }, []);

  // Zoom around the playhead; Ctrl + wheel zooms around the pointer.
  const anchor = useRef<{ frame: number; x: number } | null>(null), lastScale = useRef(scale);
  useLayoutEffect(() => {
    const el = scroller.current!;
    if (lastScale.current === scale) return;
    const a = anchor.current ?? { frame: getFrame(), x: Math.min(el.clientWidth - HEAD, Math.max(0, (getFrame() / p.fps) * lastScale.current - el.scrollLeft)) };
    el.scrollLeft = (a.frame / p.fps) * scale - a.x;
    anchor.current = null;
    lastScale.current = scale;
    measure();
  }, [scale, p.fps]);
  useEffect(() => {
    const el = scroller.current!;
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const x = e.clientX - el.getBoundingClientRect().left - HEAD, s = get().pxPerSec;
        anchor.current = { x, frame: ((el.scrollLeft + x) / s) * get().project!.fps };
        set({ pxPerSec: Math.max(4, Math.min(1200, s * Math.exp(-e.deltaY * 0.002))) });
      } else if (e.shiftKey) { e.preventDefault(); el.scrollLeft += e.deltaY; }
    };
    // Two fingers: spread to zoom around the point between them, move to scroll.
    let far = 0, was = 0;
    const gap = (t: TouchList) => Math.max(20, Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY)), mid = (t: TouchList) => (t[0].clientX + t[1].clientX) / 2 - el.getBoundingClientRect().left - HEAD;
    const start = (e: TouchEvent) => { if (e.touches.length === 2) { e.preventDefault(); far = gap(e.touches); was = mid(e.touches); } };
    const pinch = (e: TouchEvent) => {
      if (e.touches.length !== 2 || !far) return;
      e.preventDefault();
      const s = get().pxPerSec, d = gap(e.touches), x = mid(e.touches), next = Math.max(4, Math.min(1200, (s * d) / far));
      if (next === s) el.scrollLeft += was - x;
      else { anchor.current = { x, frame: ((el.scrollLeft + was) / s) * get().project!.fps }; set({ pxPerSec: next }); }
      far = d; was = x;
    };
    const lift = (e: TouchEvent) => { if (e.touches.length < 2) far = 0; };
    el.addEventListener("wheel", wheel, { passive: false }); el.addEventListener("touchstart", start, { passive: false }); el.addEventListener("touchmove", pinch, { passive: false }); el.addEventListener("touchend", lift);
    return () => { el.removeEventListener("wheel", wheel); el.removeEventListener("touchstart", start); el.removeEventListener("touchmove", pinch); el.removeEventListener("touchend", lift); };
  }, []);
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => {
      const el = scroller.current, x = (getFrame() / p.fps) * get().pxPerSec;
      if (el && (x > el.scrollLeft + el.clientWidth - HEAD - 40 || x < el.scrollLeft)) el.scrollLeft = x - 60;
    }, 150);
    return () => clearInterval(t);
  }, [playing, p.fps]);

  const frameAt = (clientX: number) => {
    const el = scroller.current!;
    return ((clientX - el.getBoundingClientRect().left - HEAD + el.scrollLeft) / get().pxPerSec) * p.fps;
  };
  const targets = (skip: Set<string>, withPlayhead = true) => {
    const q = get().project!, out = [0, ...(withPlayhead ? [getFrame()] : []), ...(q.markers ?? []).map((m) => m.frame)];
    for (const c of q.clips) {
      if (!skip.has(c.id)) out.push(c.start, clipEnd(c));
      const a = c.kind === "audio" && q.assets.find((x) => x.id === c.assetId);
      if (a && a.bpm && !skip.has(c.id)) for (const b of a.beats ?? []) {
        const f = c.start + ((b - c.srcIn) / c.speed) * q.fps;
        if (f >= c.start && f <= clipEnd(c)) out.push(Math.round(f));
      }
    }
    return out;
  };
  const snapTo = (f: number, to: number[], offsets = [0]) => {
    let best = get().snap ? (7 / get().pxPerSec) * p.fps : 0, r = Math.round(f), line: number | null = null;
    for (const t of to) for (const o of offsets) {
      const d = Math.abs(f + o - t);
      if (d < best) { best = d; r = t - o; line = t; }
    }
    setGuide(line);
    return r;
  };

  /** Follow the pointer. Near an edge the timeline scrolls along; Esc drops the whole thing. */
  const drag = (e: RPointerEvent, move: (e: PointerEvent) => void, up?: (moved: boolean, dropped?: boolean) => void) => {
    e.preventDefault();
    const x0 = e.clientX, y0 = e.clientY, el = scroller.current!;
    let moved = false, last: PointerEvent | null = null, raf = 0;
    const pull = (v: number, a: number, b: number) => (v < a + 34 ? Math.max(-1, (v - a - 34) / 60) : v > b - 34 ? Math.min(1, (v - b + 34) / 60) : 0);
    const roll = () => {
      raf = requestAnimationFrame(roll);
      if (!moved || !last) return;
      const r = el.getBoundingClientRect(), l = el.scrollLeft, t = el.scrollTop;
      el.scrollLeft += pull(last.clientX, r.left + HEAD, r.right) * 22;
      el.scrollTop += last.clientY > r.top + 24 ? pull(last.clientY, r.top + 24, r.bottom) * 8 : 0;
      if (el.scrollLeft !== l || el.scrollTop !== t) move(last);
    };
    // A mouse can report far more often than the screen draws: work once per picture, on the newest place.
    let due = 0;
    const mv = (ev: PointerEvent) => { last = ev; if (!moved && Math.abs(ev.clientX - x0) + Math.abs(ev.clientY - y0) <= 3) return; moved = true; due ||= requestAnimationFrame(() => { due = 0; move(last!); }); };
    const stop = (dropped: boolean) => {
      cancelAnimationFrame(raf);
      if (due) { cancelAnimationFrame(due); due = 0; if (!dropped) move(last!); }
      removeEventListener("pointermove", mv); removeEventListener("pointerup", end); removeEventListener("pointercancel", drop); removeEventListener("keydown", esc, true);
      setGuide(null); setTip(null);
      if (get().twoUp) set({ twoUp: null });
      if (dropped) cancelPreview();
      up?.(moved, dropped);
    };
    const end = () => stop(false), drop = () => stop(true), esc = (ev: KeyboardEvent) => { if (ev.key === "Escape") { ev.preventDefault(); ev.stopImmediatePropagation(); drop(); } };
    addEventListener("pointermove", mv); addEventListener("pointerup", end); addEventListener("pointercancel", drop); addEventListener("keydown", esc, true);
    raf = requestAnimationFrame(roll);
  };

  /** Where a clip dropped over another one goes: before or after it, whichever half the pointer is on. Null if nothing is in the way. */
  const between = (trackId: string, skip: string[], from: number, to: number, at: number): number | null => {
    const hit = get().project!.clips.filter((c) => c.trackId === trackId && !skip.includes(c.id) && c.start < to && clipEnd(c) > from);
    if (!hit.length) return null;
    const under = hit.find((c) => at >= c.start && at < clipEnd(c));
    if (under) return at < under.start + under.duration / 2 ? under.start : clipEnd(under);
    return hit.flatMap((c) => [c.start, clipEnd(c)]).reduce((a, b) => (Math.abs(b - at) < Math.abs(a - at) ? b : a));
  };

  const scrub = (e: RPointerEvent) => {
    if (e.button) return;
    (document.activeElement as HTMLElement)?.blur();
    const to = targets(new Set(), false);
    const go = (x: number) => seek(snapTo(frameAt(x), to));
    go(e.clientX);
    drag(e, (ev) => go(ev.clientX));
  };

  const live = useRef({ frameAt, snapTo, targets, drag, setGuide, between, mates });
  live.current = { frameAt, snapTo, targets, drag, setGuide, between, mates };
  const onDown = useRef((e: RPointerEvent, c0: Clip, zone: "start" | "end" | "body") => {
    if (e.button) return;
    e.stopPropagation();
    set({ replay: null }); // hands on the timeline: show the real state now
    (document.activeElement as HTMLElement)?.blur();
    const { frameAt, snapTo, targets, drag, setGuide, between } = live.current, s = get(), q = s.project!;
    const was = s.selection.includes(c0.id);
    const add = e.shiftKey || e.ctrlKey || e.metaKey;
    if (s.tool === "blade") {
      const f = snapTo(frameAt(e.clientX), targets(new Set([c0.id])));
      live.current.setGuide(null);
      if (f > c0.start && f < clipEnd(c0)) void edit([{ type: "split", ids: together([c0.id], f), frame: f }], "Split");
      return;
    }
    const mates = withMates(c0);
    if (s.keys && s.keys.clip !== c0.id) set({ keys: null });
    // On a touch screen a clip is first tapped, then dragged, so a finger on the timeline can scroll it.
    if (e.pointerType === "touch" && !was) {
      const x = e.clientX, y = e.clientY, end = (ev: PointerEvent) => { removeEventListener("pointerup", end); removeEventListener("pointercancel", end); if (ev.type === "pointerup" && Math.hypot(ev.clientX - x, ev.clientY - y) < 10) set({ selection: mates, keys: null }); };
      addEventListener("pointerup", end); addEventListener("pointercancel", end);
      return;
    }
    if (!was) set({ selection: add ? [...new Set([...s.selection, ...mates])] : mates });
    if (q.tracks.find((t) => t.id === c0.trackId)?.locked) return;
    const f0 = frameAt(e.clientX);
    let op: Op | null = null, label = "";
    const show = (o: Op, l: string) => { op = o; label = l; preview([o]); };
    const signed = (n: number) => `${n > 0 ? "+" : ""}${n} f  (${n > 0 ? "+" : ""}${Math.round((n / q.fps) * 1000)} ms)`;
    const done = (moved: boolean, dropped?: boolean) => {
      if (dropped) return;
      if (op) void edit([op], label);
      else if (!moved && was) set({ selection: add ? get().selection.filter((x) => !mates.includes(x)) : mates.length > 1 && s.selection.length === mates.length ? [c0.id] : mates });
    };

    if (s.tool === "slide") {
      const on = q.clips.filter((x) => x.trackId === c0.trackId), l = on.find((x) => clipEnd(x) === c0.start), r = on.find((x) => x.start === clipEnd(c0));
      if (!l || !r) return notify("Sliding needs a clip touching on both sides");
      const to = targets(new Set([l.id, c0.id, r.id]));
      return drag(e, (ev) => {
        show({ type: "slide", id: c0.id, delta: snapTo(c0.start + frameAt(ev.clientX) - f0, to, [0, c0.duration]) - c0.start }, "Slide");
        const now = shown(get()).clips.find((x) => x.id === c0.id);
        if (now) setTip(`Slide ${signed(now.start - c0.start)}`);
      }, done);
    }
    if (zone !== "body") {
      const at = zone === "start" ? c0.start : clipEnd(c0);
      const other = q.clips.find((x) => x.trackId === c0.trackId && (zone === "start" ? clipEnd(x) === at : x.start === at));
      const to = targets(new Set([c0.id]));
      drag(e, (ev) => {
        const f = snapTo(at + frameAt(ev.clientX) - f0, to);
        if (ev.altKey && other) show({ type: "roll", leftId: zone === "start" ? other.id : c0.id, rightId: zone === "start" ? c0.id : other.id, frame: f }, "Move cut");
        else show({ type: "trim", id: c0.id, edge: zone, frame: f, ripple: get().ripple !== ev.shiftKey }, zone === "start" ? "Trim start" : "Trim end");
        const now = shown(get()).clips.find((x) => x.id === c0.id);
        if (now) {
          seek(zone === "start" ? now.start : clipEnd(now) - 1);
          if (c0.kind === "video" || c0.kind === "image") set({ twoUp: shotsAt(shown(get()), now, zone) });
          setTip(`${signed(now.duration - c0.duration)}   length ${timecode(now.duration, q.fps, true)}`);
        }
      }, done);
    } else if (e.altKey && isMedia(c0)) {
      drag(e, (ev) => {
        const by = -((frameAt(ev.clientX) - f0) / q.fps) * c0.speed;
        show({ type: "update", id: c0.id, patch: { srcIn: Math.max(0, +(c0.srcIn + by).toFixed(3)) } }, "Slip");
        const now = shown(get()).clips.find((x) => x.id === c0.id);
        if (now) setTip(`Slip ${Math.round((now.srcIn - c0.srcIn) * 1000)} ms`);
      }, done);
    } else {
      const ids = get().selection.includes(c0.id) ? get().selection : [c0.id];
      const to = targets(new Set(ids)), mine = q.clips.filter((x) => ids.includes(x.id)), s0 = Math.min(...mine.map((x) => x.start)), e0 = Math.max(...mine.map(clipEnd));
      const kin = q.tracks.filter((t) => t.kind === trackKindFor(c0.kind)), rowOf = (id?: string) => kin.findIndex((t) => t.id === id);
      // linked sound under the main track comes along by itself when clips trade places
      const own = mine.filter((x) => x.trackId === c0.trackId).map((x) => x.id), alone = own.length === ids.length, led = alone || (get().linked && c0.trackId === mainTrack(q) && live.current.mates(q, own).length >= ids.length && ids.every((x) => live.current.mates(q, own).includes(x)));
      const block = led && !q.clips.some((x) => x.trackId === c0.trackId && !ids.includes(x.id) && x.start < e0 && clipEnd(x) > s0);
      drag(e, (ev) => {
        const start = Math.max(0, snapTo(c0.start + frameAt(ev.clientX) - f0, to, [0, c0.duration]));
        const row = document.elementsFromPoint(ev.clientX, ev.clientY).find((x) => (x as HTMLElement).dataset?.track) as HTMLElement | undefined;
        const t = get().project!.tracks.find((x) => x.id === row?.dataset.track);
        const trackId = t && !t.locked && t.kind === trackKindFor(c0.kind) ? t.id : undefined, delta = Math.max(start - c0.start, -s0), pointer = frameAt(ev.clientX);
        const at = block && (alone || !trackId || trackId === c0.trackId) && get().insert !== ev.shiftKey ? between(trackId ?? c0.trackId, ids, s0 + delta, e0 + delta, pointer) : null;
        if (at !== null) {
          setGuide(at);
          if ((trackId ?? c0.trackId) === c0.trackId && at >= s0 && at <= e0) { op = null; cancelPreview(); }
          else show({ type: "insertMove", ids: own, at, trackId }, "Move between clips");
          setTip(`Between clips at ${timecode(at, q.fps, true)}. Hold Shift to replace instead`);
          return;
        }
        show(ids.length === 1 ? { type: "move", ids, delta, trackId } : { type: "move", ids, delta, lift: trackId ? rowOf(trackId) - rowOf(c0.trackId) : 0 }, "Move");
        setTip(`${signed(start - c0.start)}   at ${timecode(start, q.fps, true)}`);
      }, done);
    }
  }).current;

  // Grabbing something on a clip: a fade, the volume line, a keyframe or a transition.
  const onPart = useRef<OnPart>((e, c, part, height) => {
    if (e.button || get().tool === "blade") return;
    e.stopPropagation();
    set({ replay: null, ...(get().selection.includes(c.id) ? {} : { selection: [c.id] }) });
    (document.activeElement as HTMLElement)?.blur();
    const { frameAt, drag, snapTo, targets } = live.current, { fps } = get().project!, x0 = frameAt(e.clientX), y0 = e.clientY, to = targets(new Set([c.id]));
    const picks = get().keys?.clip === c.id ? get().keys!.fs : [];
    if (part.kind === "keys" && (e.shiftKey || e.ctrlKey || e.metaKey)) { e.preventDefault(); set({ keys: { clip: c.id, fs: picks.includes(part.f) ? picks.filter((f) => f !== part.f) : [...picks, part.f] } }); return; }
    const held = part.kind === "keys" ? (picks.includes(part.f) ? picks : [part.f]) : [];
    if (part.kind === "keys" && held !== picks) set({ keys: { clip: c.id, fs: held } });
    let op: Op | null = null, label = "", moved2 = 0;
    const show = (patch: Partial<Clip>, l: string) => { op = { type: "update", id: c.id, patch }; label = l; preview([op]); };
    const sec = (f: number) => `${(f / fps).toFixed(2)} s`, level = (v: number) => (Math.abs(v - 1) < 0.03 ? 1 : Math.round(Math.max(0, Math.min(2, v)) * 100) / 100);
    drag(e, (ev) => {
      const f = Math.round(frameAt(ev.clientX)) - c.start, up = ((y0 - ev.clientY) / (height - 2)) * 2, within = (v: number, b = c.duration) => Math.max(0, Math.min(b, Math.round(v)));
      if (part.kind === "fadeIn") { const n = within(f, c.duration - c.fadeOut); show({ fadeIn: n }, "Fade in"); setTip(`Fade in ${sec(n)}`); }
      else if (part.kind === "fadeOut") { const n = within(c.duration - f, c.duration - c.fadeIn); show({ fadeOut: n }, "Fade out"); setTip(`Fade out ${sec(n)}`); }
      else if (part.kind === "out") { const n = Math.max(1, within(c.duration - f)); show({ outFrames: n }, "Transition length"); setTip(`Leaves over ${sec(n)}`); }
      else if (part.kind === "transition") {
        show({ transitionFrames: Math.max(1, within(f)) }, "Transition length");
        const q = shown(get()), now = q.clips.find((x) => x.id === c.id)!, real = transitionInto(q, now)?.frames ?? edges(q, now).enter;
        setTip(`Transition ${sec(real)}${real < now.transitionFrames! ? ", as long as the clip before has spare footage" : ""}`);
      } else if (part.kind === "volume") {
        const ks = c.keyframes?.volume, v = level(c.volume + up);
        if (ks?.length) { show({ keyframes: { ...c.keyframes, volume: ks.map((k) => ({ ...k, v: Math.max(0, Math.min(2, k.v + up)) })) } }, "Volume"); setTip(`Volume ${up >= 0 ? "+" : ""}${Math.round(up * 100)}%`); }
        else { show({ volume: v }, "Volume"); setTip(`Volume ${Math.round(v * 100)}%`); }
      } else if (part.kind === "volumeKey") {
        const ks = c.keyframes!.volume!, k = ks.find((x) => x.f === part.f)!, g = ev.shiftKey ? k.f : within(k.f + frameAt(ev.clientX) - x0), v = level(k.v + up);
        show({ keyframes: { ...c.keyframes, volume: [...ks.filter((x) => x !== k && x.f !== g), { ...k, f: g, v }] } }, "Move volume point"); setTip(`Volume ${Math.round(v * 100)}% at ${sec(g)}`);
      } else {
        const by = Math.max(-Math.min(...held), Math.min(c.duration - Math.max(...held), snapTo(c.start + part.f + frameAt(ev.clientX) - x0, to) - c.start - part.f)), g = part.f + by;
        moved2 = by;
        show({ keyframes: shiftKeys(c, held, by, hasLine(c)) }, held.length > 1 ? "Move keyframes" : "Move keyframe"); setTip(held.length > 1 ? `${held.length} keyframes, ${(by / fps).toFixed(2)} s` : `Keyframe at ${sec(g)}`);
        seek(Math.min(clipEnd(c) - 1, c.start + g));
      }
    }, (moved, dropped) => {
      if (dropped) return;
      if (op) { if (part.kind === "keys") set({ keys: { clip: c.id, fs: held.map((f) => f + moved2) } }); void edit([op], label); }
      else if (!moved && (part.kind === "keys" || part.kind === "volumeKey")) seek(Math.min(clipEnd(c) - 1, c.start + part.f));
    });
  }).current;
  /** Double-click: take it away, or add a point to the volume line. */
  const offPart = useRef<OnPartOff>((c, part: Part, at = 0) => {
    const save = (patch: Partial<Clip>, l: string) => void edit([{ type: "update", id: c.id, patch }], l), ks = c.keyframes?.volume ?? [];
    if (part.kind === "fadeIn") { if (c.fadeIn) save({ fadeIn: 0 }, "Remove fade in"); }
    else if (part.kind === "fadeOut") { if (c.fadeOut) save({ fadeOut: 0 }, "Remove fade out"); }
    else if (part.kind === "transition") save({ transition: "none" }, "Remove transition");
    else if (part.kind === "out") save({ out: "none" }, "Remove transition");
    else if (part.kind === "volume") { const f = Math.max(0, Math.min(c.duration, at)); save({ keyframes: { ...c.keyframes, volume: [...ks.filter((k) => k.f !== f), { f, v: valueAt(c, "volume", f), ease: "linear" }] } }, "Add volume point"); }
    else if (part.kind === "volumeKey") { const left = ks.filter((k) => k.f !== part.f); save({ keyframes: { ...c.keyframes, volume: left }, ...(left.length ? {} : { volume: ks[0].v }) }, "Remove volume point"); }
    else { set({ keys: null }); save({ keyframes: shiftKeys(c, [part.f], null, hasLine(c)) }, "Remove keyframe"); }
  }).current;

  // Drag across empty space to box-select; a plain click just moves the playhead.
  const [box, setBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const lane = (e: RPointerEvent) => {
    if (e.button) return;
    (document.activeElement as HTMLElement)?.blur();
    const keep = e.shiftKey || e.ctrlKey ? get().selection : [], x0 = e.clientX, y0 = e.clientY, el = scroller.current!, sx = el.scrollLeft, sy = el.scrollTop, lanes = new Map([...el.querySelectorAll<HTMLElement>("[data-track]")].map((n) => [n.dataset.track!, n.getBoundingClientRect()] as const));
    const px = get().pxPerSec / p.fps, all = get().project!.clips.flatMap((c) => { const r = lanes.get(c.trackId); return r ? [[c.id, { left: r.left + c.start * px, right: r.left + clipEnd(c) * px, top: r.top, bottom: r.bottom }] as const] : []; });
    set({ selection: keep, keys: null });
    drag(e, (ev) => {
      // everything is measured as it was before the timeline scrolled
      const o = el.getBoundingClientRect(), ex = ev.clientX + el.scrollLeft - sx, ey = ev.clientY + el.scrollTop - sy, a = Math.min(x0, ex), b = Math.max(x0, ex), t = Math.min(y0, ey), d = Math.max(y0, ey);
      setBox({ x: a - o.left + sx, y: t - o.top + sy, w: b - a, h: d - t });
      const hit = all.filter(([, q]) => q.right > a && q.left < b && q.bottom > t && q.top < d).map(([id]) => id), cs = get().project!.clips, gs = new Set(cs.filter((c) => hit.includes(c.id)).map((c) => c.groupId).filter(Boolean));
      set({ selection: [...new Set([...keep, ...hit, ...cs.filter((c) => c.groupId && gs.has(c.groupId)).map((c) => c.id)])] });
    }, (moved, dropped) => { setBox(null); if (!moved && !dropped) seek(snapTo(frameAt(x0), targets(new Set(), false))); setGuide(null); });
  };
  const tool = useStore((s) => s.tool), drafts = useStore((s) => s.drafts);
  useStore((s) => s.tall); useStore((s) => s.heights); // row heights depend on them
  const insert = useStore((s) => s.insert), curves = useStore((s) => s.curves);
  /** Where something dragged in from the side would land. */
  const landing = (e: React.DragEvent, frames = 1) => {
    const row = ((e.target as HTMLElement).closest("[data-track]") as HTMLElement | null)?.dataset.track, t = p.tracks.find((x) => x.id === row), push = get().insert !== e.shiftKey;
    const free = Math.max(0, snapTo(frameAt(e.clientX), targets(new Set()))), at = push && t ? between(t.id, [], free, free + frames, frameAt(e.clientX)) ?? free : free;
    return { t, at, push };
  };
  /** The nearest place a transition can go: a cut, or a free start or end of a clip. */
  const spotNear = (e: React.DragEvent) => {
    const { t } = landing(e), f = frameAt(e.clientX), cs = p.clips.filter((c) => c.kind !== "audio" && (!t || c.trackId === t.id)), key = (c: Clip, at: number) => c.trackId + at, starts = new Set(cs.map((c) => key(c, c.start))), ends = new Set(cs.map((c) => key(c, clipEnd(c))));
    return cs.flatMap((c) => [{ c, at: c.start, how: ends.has(key(c, c.start)) ? "cut" as const : "start" as const }, ...(starts.has(key(c, clipEnd(c))) ? [] : [{ c, at: clipEnd(c), how: "end" as const }])]).sort((a, b) => Math.abs(a.at - f) - Math.abs(b.at - f))[0];
  };
  const byId = useMemo(() => new Map(p.assets.map((a) => [a.id, a])), [p.assets]), byTrack = useMemo(() => { const m = new Map<string, Clip[]>(); for (const c of p.clips) { const l = m.get(c.trackId); if (l) l.push(c); else m.set(c.trackId, [c]); } return m; }, [p.clips]), basics = useMemo(() => ({ id: p.id, fps: p.fps }), [p.id, p.fps]);
  const chosen = useMemo(() => new Set(selection), [selection]), inside = useStore((s) => s.inside), linked = useStore((s) => s.linked), keys = useStore((s) => s.keys);
  const seen = (c: Clip) => (clipEnd(c) / p.fps) * scale > view[0] && (c.start / p.fps) * scale < view[1];

  return (
    <section className={`timeline${replaying ? " replaying" : ""}${tool === "blade" ? " blade" : tool === "slide" ? " slide" : ""}`} style={{ "--flash": flashColor } as React.CSSProperties} aria-label="Timeline">
      <div className="tools">
        <Btn on={tool === "select"} label="Selection tool" k="V" onClick={() => set({ tool: "select" })}><MousePointer2 /></Btn>
        <Btn on={tool === "blade"} label="Blade tool: click a clip to cut it" k="B" onClick={() => set({ tool: "blade" })}><Slice /></Btn>
        <Btn on={tool === "slide"} label="Slide tool: drag a clip and its neighbours give and take" k="U" onClick={() => set({ tool: "slide" })}><MoveHorizontal /></Btn>
        <hr />
        <Btn label={canUndo ? `Undo: ${canUndo}` : "Undo"} k="Ctrl+Z" disabled={!canUndo} onClick={undo}><Undo2 /></Btn>
        <Btn label={canRedo ? `Redo: ${canRedo}` : "Redo"} k="Ctrl+Y" disabled={!canRedo} onClick={redo}><Redo2 /></Btn>
        <hr />
        <Btn label="Split at playhead" k="S" onClick={split}><Scissors /></Btn>
        <Btn label="Delete and close the gap" k="Shift+Del. Plain Del leaves a gap" disabled={!selection.length} onClick={() => remove(true)}><Trash2 /></Btn>
        <Btn label="Trim start to playhead" k="Q" onClick={() => run("trimStart")}><ArrowLeftToLine /></Btn>
        <Btn label="Trim end to playhead" k="W" onClick={() => run("trimEnd")}><ArrowRightToLine /></Btn>
        <Btn label="Freeze frame" k="Shift+F" onClick={() => run("freeze")}><Snowflake /></Btn>
        <Btn label="Group" k="Ctrl+G" disabled={selection.length < 2} onClick={() => run("group")}><Group /></Btn>
        <Btn label="Ungroup" k="Ctrl+Shift+G" disabled={!selection.length} onClick={() => run("ungroup")}><Ungroup /></Btn>
        <Btn label="Save selection to library" k="Ctrl+S" disabled={!selection.length} onClick={() => run("saveItem")}><BookmarkPlus /></Btn>
        <Btn label="Add marker" k="M" onClick={() => run("marker")}><Flag /></Btn>
        <hr />
        <Btn on={ripple} label="Ripple: trims pull the rest of the timeline along" k="R, hold Shift to invert" onClick={() => set({ ripple: !ripple })}>{ripple ? <Link2 /> : <Link2Off />}<span>Ripple</span></Btn>
        <Btn on={snap} label="Snap to cuts, playhead and beats" k="N" onClick={() => set({ snap: !snap })}><Magnet /><span>Snap</span></Btn>
        <Btn on={insert} label={insert ? "Insert: dropping on a clip pushes it aside" : "Overwrite: dropping on a clip replaces it"} k="P, hold Shift to invert" onClick={() => set({ insert: !insert })}><BetweenVerticalStart /><span>Insert</span></Btn>
        <Btn on={curves} label="Curve editor" k="Shift+C" onClick={() => run("curves")}><Spline /><span>Curves</span></Btn>
        <Btn on={linked} label="Linked: a picture and its detached sound are selected and cut together" k="Shift+L" onClick={() => set({ linked: !linked })}>{linked ? <Link /> : <Unlink />}</Btn>
        <hr />
        <Btn label="Add text" onClick={addText}><Type /><span>Text</span></Btn>
        <Btn label="Add captions from speech" onClick={addCaptions}><Captions /><span>Captions</span></Btn>
        <Btn label="Record voice-over" onClick={() => run("record")}><Mic /></Btn>
        <output className="tip">{tip}</output>
        <Btn label="Zoom out" k="-" onClick={() => set({ pxPerSec: Math.max(4, scale / 1.4) })}><ZoomOut /></Btn>
        <button type="button" className="icon" onClick={() => run("fit")} title="Fit the whole timeline (Shift+Z)"><span>Fit</span></button>
        <Btn label="Zoom in" k="+" onClick={() => set({ pxPerSec: Math.min(1200, scale * 1.4) })}><ZoomIn /></Btn>
        <span className="end-btns"><PaneButtons pane="time" /></span>
      </div>
      {inside.length ? null : <Sheets />}
      {inside.length ? <nav className="crumbs" aria-label="Open nested clips"><button onClick={() => goInside(inside.slice(0, -1))}><ChevronLeft />Back</button><button className="link" onClick={() => goInside([])}>Main timeline</button>{inside.map((x, i) => <span key={x.id}>› {i < inside.length - 1 ? <button className="link" onClick={() => goInside(inside.slice(0, i + 1))}>{x.name}</button> : <b>{x.name}</b>}</span>)}</nav> : null}
      <Angles />
      <div className="scroller" ref={scroller} onScroll={measure}
        onDragOver={(e) => { if (!e.dataTransfer.types.some((t) => t.startsWith("text/") && t !== "text/plain")) return; e.preventDefault(); setGuide(e.dataTransfer.types.includes("text/transition") ? spotNear(e)?.at ?? null : landing(e).at); }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setGuide(null); }}
        onDrop={(e) => {
          const tr = e.dataTransfer.getData("text/transition");
          if (tr) {
            e.preventDefault();
            const spot = spotNear(e), n = Math.round(p.fps * 0.4);
            setGuide(null);
            if (spot) { const { c, how } = spot; set({ selection: [c.id] }); void edit([{ type: "update", id: c.id, patch: how === "end" ? { out: tr, outFrames: c.outFrames ?? n } : { transition: tr, transitionFrames: c.transitionFrames ?? n, alone: how === "start" } }], `Transition: ${tr}`); } else notify("Drop a transition on a clip");
            return;
          }
          const a = p.assets.find((x) => x.id === e.dataTransfer.getData("text/asset")), mark = a && get().marks[a.id];
          const { at, t, push } = landing(e, a ? (a.kind === "image" ? p.fps * 3 : Math.floor((mark ? mark[1] - mark[0] : a.duration) * p.fps)) : 1), el = (get().elements ?? []).find((x) => x.name === e.dataTransfer.getData("text/element")), item = e.dataTransfer.getData("text/saved");
          setGuide(null);
          if (el) { e.preventDefault(); void addElement(el, at, t?.kind === "visual" ? t.id : undefined, push); return; }
          if (item) { e.preventDefault(); void working("Adding…", api(`/projects/${p.id}/library/${item}`, { frame: at, insert: push })); return; }
          if (!a) return;
          e.preventDefault();
          const over = e.altKey && p.clips.find((c) => c.id === ((e.target as HTMLElement).closest("[data-clip]") as HTMLElement | null)?.dataset.clip);
          if (over) return void edit([{ type: "replace", id: over.id, assetId: a.id, srcIn: mark?.[0] }], `Replace with ${a.name}`);
          void addAsset(a, at, t && t.kind === (a.kind === "audio" ? "audio" : "visual") ? t.id : undefined, push);
        }}>
        <div className="content" style={{ width: width + HEAD }}>
          <div className="corner" />
          <div className="ruler" onPointerDown={scrub}><div className="marks"><Ruler fps={p.fps} scale={scale} view={view} width={width} />{p.inPoint != null || p.outPoint != null ? <div className="inout" style={{ left: ((p.inPoint ?? 0) / p.fps) * scale, width: (((p.outPoint ?? projectDuration(p)) - (p.inPoint ?? 0)) / p.fps) * scale }} /> : null}
            <CacheBar scale={scale} fps={p.fps} />
            {(p.markers ?? []).map((m) => <button key={m.id} className="flag" title={`${m.name || "Marker"} (${timecode(m.frame, p.fps, true)}). Drag to move, double-click to remove`} aria-label={m.name || "Marker"} style={{ left: (m.frame / p.fps) * scale, background: m.color }}
              onDoubleClick={() => edit([{ type: "editMarker", id: m.id, patch: null }], "Remove marker")} onPointerDown={(e) => { e.stopPropagation(); let to = m.frame; drag(e, (ev) => { to = Math.max(0, Math.round(frameAt(ev.clientX))); preview([{ type: "editMarker", id: m.id, patch: { frame: to } }]); }, (moved, dropped) => { if (dropped) return; if (moved) void edit([{ type: "editMarker", id: m.id, patch: { frame: to } }], "Move marker"); else seek(m.frame); }); }} />)}</div></div>
          {rows.map((t) => (
            <div key={t.id} className={`row ${t.kind}${t.hidden || t.muted ? " off" : ""}`} style={{ height: heightOf(t) }}>
              <header onContextMenu={(e) => { e.preventDefault(); set({ track: t.id, menu: { x: e.clientX, y: e.clientY, clip: null, track: t.id } }); }}>
                <b>{t.id}</b><span title="Double-click to rename, right-click to move or delete" onDoubleClick={async () => { const n = await ask("Track name", t.name); if (n) void edit([{ type: "track", id: t.id, patch: { name: n } }], "Rename track"); }}>{t.name}</span>
                <Btn label={t.sync ? "Follows ripple edits" : "Stays put during ripple edits"} on={t.sync} onClick={() => edit([{ type: "track", id: t.id, patch: { sync: !t.sync } }], "Track sync")}>{t.sync ? <Link2 /> : <Link2Off />}</Btn>
                {t.kind === "visual"
                  ? <Btn label={t.hidden ? "Show" : "Hide"} onClick={() => edit([{ type: "track", id: t.id, patch: { hidden: !t.hidden } }], t.hidden ? "Show track" : "Hide track")}>{t.hidden ? <EyeOff /> : <Eye />}</Btn>
                  : <><button type="button" className={`solo${t.solo ? " on" : ""}`} aria-pressed={!!t.solo} title="Solo" aria-label={`Solo ${t.name}`} onClick={() => edit([{ type: "track", id: t.id, patch: { solo: !t.solo } }], "Solo track")}>S</button><Btn label={t.muted ? "Unmute" : "Mute"} onClick={() => edit([{ type: "track", id: t.id, patch: { muted: !t.muted } }], t.muted ? "Unmute track" : "Mute track")}>{t.muted ? <VolumeX /> : <Volume2 />}</Btn></>}
                <Btn label={t.locked ? "Unlock" : "Lock"} onClick={() => edit([{ type: "track", id: t.id, patch: { locked: !t.locked } }], t.locked ? "Unlock track" : "Lock track")}>{t.locked ? <Lock /> : <Unlock />}</Btn>
                <i className="grow" title="Drag to change the height of this track, double-click for the normal height" onDoubleClick={() => setHeight(rowKey(t), null)} onPointerDown={(e) => { if (e.button) return; e.stopPropagation(); const h = heightOf(t), y = e.clientY; drag(e, (ev) => setHeight(rowKey(t), Math.max(24, Math.min(220, Math.round(h + ev.clientY - y)))), (_m, dropped) => { if (dropped) setHeight(rowKey(t), h); }); }} />
              </header>
              <div className="lane" data-track={t.id} onPointerDown={lane} onContextMenu={(e) => { e.preventDefault(); set({ menu: { x: e.clientX, y: e.clientY, clip: null } }); }}>
                {(byTrack.get(t.id) ?? []).filter(seen).map((c) => (
                  <ClipBox key={c.id} clip={c} asset={byId.get(c.assetId ?? "")} p={basics} scale={scale} height={heightOf(t)} view={view} locked={!!t.locked}
                    selected={chosen.has(c.id)} flash={flash.ids.includes(c.id) ? flash.key : 0} onDown={onDown} onPart={onPart} off={offPart} trans={c.transition && c.transition !== "none" ? transitionInto(p, c)?.frames ?? edges(p, c).enter : 0}
                    leave={c.out && c.out !== "none" ? edges(p, c).exit : 0} picked={keys?.clip === c.id ? keys.fs : undefined} away={c.link && c.kind === "audio" ? drift(p, c) ?? 0 : 0} />
                ))}
                {Object.values(drafts).map(({ draft: d }) => d && d.trackId === t.id ? <ClipBox key={d.id} clip={d} p={p} scale={scale} height={heightOf(t)} view={view} locked ghost selected={false} flash={0} onDown={() => {}} /> : null)}
                {t.kind === "audio" ? (byTrack.get(t.id) ?? []).filter(seen).map((c) => <Beats key={c.id} c={c} p={p} scale={scale} view={view} />) : null}
              </div>
            </div>
          ))}
          {box ? <div className="box" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} /> : null}
          {guide !== null ? <div className="guide" style={{ transform: `translateX(${HEAD + (guide / p.fps) * scale}px)` }} /> : null}
          <Playhead fps={p.fps} scale={scale} />
          {!p.clips.length ? <p className="blank"><AudioLines />Add a clip from Media, or ask the agent to make a first cut.</p> : null}
        </div>
      </div>
      {p.clips.length && (projectDuration(p) / p.fps) * scale > (scroller.current?.clientWidth ?? Infinity) - HEAD ? <Overview p={p} scale={scale} scroller={scroller} head={HEAD} /> : null}
      {curves ? <Curves /> : null}
    </section>
  );
}

const Beats = ({ c, p, scale, view }: { c: Clip; p: Project; scale: number; view: [number, number] }) => {
  const a = p.assets.find((x) => x.id === c.assetId);
  if (!a?.bpm || scale < 25) return null;
  const end = sourceTime(c, clipEnd(c), p.fps);
  return <>{a.beats!.filter((b) => b >= c.srcIn && b < end).map((b) => {
    const x = (c.start / p.fps + (b - c.srcIn) / c.speed) * scale;
    return x > view[0] && x < view[1] ? <u key={b} className="beat" style={{ left: x }} /> : null;
  })}</>;
};
