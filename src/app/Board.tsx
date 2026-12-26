/** @jsxImportSource #ui */
// The board: a large free surface for ideas. Drag to move, wheel to look around, Ctrl and wheel to zoom.
import { ArrowRight, Clapperboard, FolderPlus, Heading, LayoutGrid, Maximize2, Pause, Play, Sparkles, StickyNote, Trash2, WandSparkles } from "lucide-react";
import { type PointerEvent as RPointer, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CARD_COLORS, type Card, SIZES, lineUp, reading, toShots, underneath } from "../../shared/canvas.ts";
import { toTimeline } from "../../shared/board.ts";
import { type Asset, projectDuration, uid } from "../../shared/model.ts";
import { type Op, applyOps } from "../../shared/ops.ts";
import { chooseFiles, edit, get, importFiles, notify, set, setLayout, useStore } from "./store.ts";

type View = { x: number; y: number; k: number };
const near = (v: number) => Math.round(v / 10) * 10, clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const card = (id: string, patch: Partial<Card> | null): Op => ({ type: "card", id, patch });
const fitted = (a: Asset): [number, number] => { if (a.kind === "audio") return [280, 84]; const w = a.width || 16, h = a.height || 9, k = Math.min(300 / w, 260 / h); return [Math.round(w * k), Math.round(h * k)]; };

export function Board() {
  const p = useStore((s) => s.root ?? s.project!), l = p.cards ?? [], key = "board." + p.id;
  const [v, setV] = useState<View>(() => { try { return JSON.parse(localStorage.getItem(key)!) ?? { x: 60, y: 60, k: 1 }; } catch { return { x: 60, y: 60, k: 1 }; } }), [on, setOn] = useState<string[]>([]), [typing, setTyping] = useState<string | null>(null), [move, setMove] = useState<{ dx: number; dy: number } | null>(null), [size, setSize] = useState<{ id: string; w: number; h: number } | null>(null), [box, setBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null), [line, setLine] = useState<{ from: string; x: number; y: number } | null>(null), [over, setOver] = useState(false);
  const area = useRef<HTMLDivElement>(null), now = useRef(v), fingers = useRef(new Map<number, { x: number; y: number }>()), press = useRef({ t: 0, id: "", x: 0, y: 0 });
  now.current = v;
  const mine = l.filter((c) => on.includes(c.id)), at = (e: { clientX: number; clientY: number }) => { const r = area.current!.getBoundingClientRect(); return { x: (e.clientX - r.left - now.current.x) / now.current.k, y: (e.clientY - r.top - now.current.y) / now.current.k }; };
  const middle = () => { const r = area.current!.getBoundingClientRect(); return at({ clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }); };
  const shown = useMemo(() => l.map((c) => (move && on.includes(c.id) ? { ...c, x: c.x + move.dx, y: c.y + move.dy } : size?.id === c.id ? { ...c, w: size.w, h: size.h } : c)), [l, move, on, size]), by = new Map(shown.map((c) => [c.id, c]));
  useEffect(() => { const t = setTimeout(() => localStorage.setItem(key, JSON.stringify(v)), 300); return () => clearTimeout(t); }, [v, key]);

  const zoom = (k: number, cx: number, cy: number) => setV((o) => { const n = clamp(k, 0.1, 3); return { k: n, x: cx - ((cx - o.x) * n) / o.k, y: cy - ((cy - o.y) * n) / o.k }; });
  const fit = () => { const r = area.current!.getBoundingClientRect(); if (!l.length) return setV({ x: 60, y: 60, k: 1 }); const x0 = Math.min(...l.map((c) => c.x)), y0 = Math.min(...l.map((c) => c.y)), w = Math.max(...l.map((c) => c.x + c.w)) - x0, h = Math.max(...l.map((c) => c.y + c.h)) - y0, k = clamp(Math.min((r.width - 100) / w, (r.height - 150) / h), 0.1, 1.2); setV({ k, x: (r.width - w * k) / 2 - x0 * k, y: 70 + (r.height - 120 - h * k) / 2 - y0 * k }); };
  useLayoutEffect(() => {
    if (!localStorage.getItem(key) && l.length) fit();
    const el = area.current!, f = (e: WheelEvent) => { if ((e.target as HTMLElement).closest("textarea:focus")) return; e.preventDefault(); const r = el.getBoundingClientRect(); if (e.ctrlKey || e.metaKey) zoom(now.current.k * Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0022)), e.clientX - r.left, e.clientY - r.top); else { const s = e.deltaMode ? 30 : 1, side = e.shiftKey && !e.deltaX; setV((o) => ({ ...o, x: o.x - (side ? e.deltaY : e.deltaX) * s, y: o.y - (side ? 0 : e.deltaY) * s })); } };
    el.addEventListener("wheel", f, { passive: false }); el.focus({ preventScroll: true });
    return () => el.removeEventListener("wheel", f);
  }, []);

  const add = async (c: Partial<Card> & Pick<Card, "kind">, where = middle(), type = false) => { const id = uid("n"), [w, h] = SIZES[c.kind]; await edit([card(id, { w, h, x: near(where.x - (c.w ?? w) / 2), y: near(where.y - (c.h ?? h) / 2), ...c })], c.kind === "media" ? "Put a file on the board" : c.kind === "title" ? "Heading on the board" : "Note on the board"); setOn([id]); if (type) setTyping(id); return id; };
  const place = async (as: Asset[], where: { x: number; y: number }) => { let x = where.x; const ops = as.map((a) => { const [w, h] = fitted(a), o = card(uid("n"), { kind: "media", assetId: a.id, w, h, x: near(x), y: near(where.y) }); x += w + 20; return o; }); if (ops.length) { await edit(ops, "Put files on the board"); setOn(ops.map((o) => (o as { id: string }).id)); } };
  const bring = async (files: File[], where = middle()) => {
    // a text is cut at its empty lines: one thought, one note
    const words = files.filter((f) => /\.(txt|md|markdown)$/i.test(f.name)), rest = files.filter((f) => !words.includes(f)), notes = (await Promise.all(words.map((f) => f.text()))).flatMap((t) => t.split(/\r?\n\s*\r?\n/)).map((t) => t.trim()).filter(Boolean).slice(0, 60);
    if (notes.length) { const ops = notes.map((t, i): Op => { const head = /^#+\s/.test(t) && !t.includes("\n"); return card(uid("n"), { kind: head ? "title" : "note", text: t.replace(/^#+\s*/, "").slice(0, 4000), w: head ? 360 : 220, h: head ? 60 : 160, x: near(where.x + (i % 5) * 240), y: near(where.y + Math.floor(i / 5) * 190) }); }); await edit(ops, "Put a text on the board"); }
    if (rest.length) await place(await importFiles(rest), where);
  };
  const remove = () => { if (on.length) void edit(on.map((id) => card(id, null)), `Remove ${on.length} card${on.length > 1 ? "s" : ""}`); setOn([]); };
  const from = mine.length ? mine : l, plan = async (go: boolean) => {
    const { ops, ids, music } = toShots(p, from);
    if (!ids.length) return notify("Put notes, pictures or clips on the board first");
    if (!go) { await edit(ops, "Put the board into the plan"); set({ bin: "plan" }); setLayout({ showBin: true }); return notify(`${ids.length} shot${ids.length > 1 ? "s" : ""} in the plan`); }
    const start = p.clips.length ? projectDuration(p) : 0, q = applyOps(p, ops).project, more = toTimeline(q, ids), r = applyOps(q, more).project;
    await edit([...ops, ...more, ...underneath(r, music, start, projectDuration(r))], "Put the board on the timeline"); set({ workspace: "edit" }); notify("On the timeline, in reading order. Undo takes it back");
  };
  const ask = () => { set({ compose: `${mine.length ? `Use these cards of the board: ${reading(mine).map((c) => c.id).join(", ")}. ` : "Look at the board. "}` }); setLayout({ showAgent: true }); };

  /** Follow the pointer until it lets go; Esc gives up. */
  const follow = (mv: (e: PointerEvent) => void, up: (e: PointerEvent | null) => void) => {
    const end = (e: PointerEvent | null) => { removeEventListener("pointermove", mv); removeEventListener("pointerup", done); removeEventListener("pointercancel", stop); removeEventListener("keydown", esc, true); up(e); }, done = (e: PointerEvent) => end(e), stop = () => end(null), esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); end(null); } };
    addEventListener("pointermove", mv); addEventListener("pointerup", done); addEventListener("pointercancel", stop); addEventListener("keydown", esc, true);
  };
  const ground = (e: RPointer) => {
    if ((e.target as HTMLElement).closest(".card, .boardbar, .wire")) return;
    area.current!.focus({ preventScroll: true }); setTyping(null);
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const lift = () => { fingers.current.delete(e.pointerId); removeEventListener("pointerup", lift); removeEventListener("pointercancel", lift); }; addEventListener("pointerup", lift); addEventListener("pointercancel", lift);
    const x0 = e.clientX, y0 = e.clientY, o = now.current, slide = e.pointerType === "touch" || e.button === 1 || e.altKey, last = press.current; press.current = { t: e.timeStamp, id: "", x: x0, y: y0 };
    if (e.button > 1) return;
    e.preventDefault();
    if (last.id === "" && e.timeStamp - last.t < 450 && Math.hypot(x0 - last.x, y0 - last.y) < 8) { press.current.t = 0; return void add({ kind: "note" }, at(e), true); }
    if (slide) { const mv = (ev: PointerEvent) => {
        if (!fingers.current.has(ev.pointerId)) return;
        const other = [...fingers.current].find(([id]) => id !== ev.pointerId)?.[1], was = fingers.current.get(ev.pointerId)!; fingers.current.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
        if (ev.pointerId !== e.pointerId) return;
        if (other) { const r = area.current!.getBoundingClientRect(); return zoom(now.current.k * (Math.hypot(ev.clientX - other.x, ev.clientY - other.y) / Math.max(1, Math.hypot(was.x - other.x, was.y - other.y))), (ev.clientX + other.x) / 2 - r.left, (ev.clientY + other.y) / 2 - r.top); }
        setV((n) => ({ ...n, x: n.x + ev.clientX - was.x, y: n.y + ev.clientY - was.y }));
      }; return follow(mv, (ev) => { if (!ev) setV(o); }); }
    const a = at(e), keep = e.shiftKey ? on : []; setOn(keep); let b = { x: a.x, y: a.y, w: 0, h: 0 };
    follow((ev) => { const q = at(ev); b = { x: Math.min(a.x, q.x), y: Math.min(a.y, q.y), w: Math.abs(q.x - a.x), h: Math.abs(q.y - a.y) }; setBox(b); setOn([...new Set([...keep, ...l.filter((c) => c.x < b.x + b.w && c.x + c.w > b.x && c.y < b.y + b.h && c.y + c.h > b.y).map((c) => c.id)])]); }, () => setBox(null));
  };
  const grab = (e: RPointer, c: Card) => {
    if (e.button || typing === c.id || (e.target as HTMLElement).closest("button")) return;
    e.preventDefault(); e.stopPropagation(); area.current!.focus({ preventScroll: true });
    const last = press.current; press.current = { t: e.timeStamp, id: c.id, x: e.clientX, y: e.clientY };
    if (last.id === c.id && e.timeStamp - last.t < 450) { if (c.kind !== "media") { setOn([c.id]); return setTyping(c.id); } return set({ source: c.assetId!, workspace: "edit" }); }
    setTyping(null);
    const ids = e.shiftKey ? (on.includes(c.id) ? on.filter((x) => x !== c.id) : [...on, c.id]) : on.includes(c.id) ? on : [c.id], x0 = e.clientX, y0 = e.clientY; let d = { dx: 0, dy: 0 }, moved = false; setOn(ids);
    follow((ev) => { if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return; moved = true; const k = now.current.k; d = { dx: near(c.x + (ev.clientX - x0) / k) - c.x, dy: near(c.y + (ev.clientY - y0) / k) - c.y }; setMove(d); }, (ev) => { if (ev && moved) void edit(l.filter((x) => ids.includes(x.id)).map((x) => card(x.id, { x: x.x + d.dx, y: x.y + d.dy })), "Move on the board").finally(() => setMove(null)); else setMove(null); if (ev && !moved && !e.shiftKey) setOn([c.id]); });
  };
  const pull = (e: RPointer, c: Card) => { e.preventDefault(); e.stopPropagation(); const x0 = e.clientX, y0 = e.clientY, ratio = c.kind === "media" ? c.h / c.w : 0; let n = { id: c.id, w: c.w, h: c.h }; follow((ev) => { const w = Math.max(80, c.w + (ev.clientX - x0) / now.current.k); n = { id: c.id, w: Math.round(w), h: Math.round(ratio ? w * ratio : Math.max(40, c.h + (ev.clientY - y0) / now.current.k)) }; setSize(n); }, (ev) => { if (ev) void edit([card(c.id, { w: n.w, h: n.h })], "Size on the board").finally(() => setSize(null)); else setSize(null); }); };
  const wire = (e: RPointer, c: Card) => { e.preventDefault(); e.stopPropagation(); setLine({ from: c.id, ...at(e) }); follow((ev) => setLine({ from: c.id, ...at(ev) }), (ev) => { setLine(null); if (!ev) return; const q = at(ev), t = [...l].reverse().find((x) => x.id !== c.id && q.x >= x.x && q.x <= x.x + x.w && q.y >= x.y && q.y <= x.y + x.h); if (t) void edit([card(c.id, { to: [...new Set([...(c.to ?? []), t.id])] })], "Join two cards"); }); };
  const keys = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest("textarea, input")) return;
    const k = e.key, mod = e.ctrlKey || e.metaKey, step = e.shiftKey ? 50 : 10, way = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[k];
    const did = k === "Delete" || k === "Backspace" ? (remove(), true) : mod && k.toLowerCase() === "a" ? (setOn(l.map((c) => c.id)), true) : mod && k.toLowerCase() === "d" ? (mine.length && void edit(mine.map((c) => { const { id: _i, to: _t, ...r } = c; return card(uid("n"), { ...r, x: c.x + 30, y: c.y + 30 }); }), "Duplicate cards"), true) : k === "Enter" && mine.length === 1 && mine[0].kind !== "media" ? (setTyping(mine[0].id), true) : k === "Escape" && on.length ? (setOn([]), true) : !mod && k.toLowerCase() === "n" ? (void add({ kind: "note" }, middle(), true), true) : way && mine.length ? (void edit(mine.map((c) => card(c.id, { x: c.x + way[0], y: c.y + way[1] })), "Move on the board"), true) : false;
    // what the timeline would do with these keys must not happen here
    if (did || (!mod && !e.altKey && k.length === 1 && k !== "?") || (mod && ["x", "c", "v", "g"].includes(k.toLowerCase()))) { if (did) e.preventDefault(); e.nativeEvent.stopImmediatePropagation(); e.nativeEvent.stopPropagation(); }
  };
  const drop = (e: React.DragEvent) => { setOver(false); const a = p.assets.find((x) => x.id === e.dataTransfer.getData("text/asset")), where = at(e); if (a) { e.preventDefault(); void place([a], where); } else if (e.dataTransfer.files.length) { e.preventDefault(); e.stopPropagation(); dispatchEvent(new Event("dropped")); void bring([...e.dataTransfer.files], where); } };
  const joint = (a: Card, bx: number, by: number) => { const cx = a.x + a.w / 2, cy = a.y + a.h / 2, dx = bx - cx, dy = by - cy, k = Math.min(1, 1 / Math.max(1e-6, Math.max(Math.abs(dx) / (a.w / 2 + 6), Math.abs(dy) / (a.h / 2 + 6)))); return [cx + dx * k, cy + dy * k]; };
  const wires = shown.flatMap((a) => (a.to ?? []).flatMap((id) => { const b = by.get(id); if (!b) return []; const [x1, y1] = joint(a, b.x + b.w / 2, b.y + b.h / 2), [x2, y2] = joint(b, a.x + a.w / 2, a.y + a.h / 2); return [{ a, b, x1, y1, x2, y2 }]; })), start = line && by.get(line.from), [lx, ly] = start && line ? joint(start, line.x, line.y) : [0, 0];
  return <section className={`board${over ? " over" : ""}`} ref={area} tabIndex={0} aria-label="Board" onPointerDown={ground} onKeyDown={keys} style={{ backgroundSize: `${40 * v.k}px ${40 * v.k}px`, backgroundPosition: `${v.x}px ${v.y}px` }}
    onDragOver={(e) => { if (e.dataTransfer.types.some((t) => t === "text/asset" || t === "Files")) { e.preventDefault(); setOver(true); } }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }} onDrop={drop}>
    <div className="sheetof" style={{ transform: `translate(${v.x}px, ${v.y}px) scale(${v.k})` }}>
      <svg className="wires" width="1" height="1"><defs><marker id="tip" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#a9acb3" /></marker></defs>
        {wires.map(({ a, b, ...w }) => <g key={a.id + b.id} className="wire" role="button" aria-label="Remove this arrow" onClick={() => void edit([card(a.id, { to: a.to!.filter((x) => x !== b.id) })], "Take an arrow off")}><title>Click to remove</title><line {...w} className="grip" /><line {...w} markerEnd="url(#tip)" /></g>)}
        {line && start ? <line x1={lx} y1={ly} x2={line.x} y2={line.y} markerEnd="url(#tip)" /> : null}</svg>
      {shown.map((c) => <CardView key={c.id} c={c} on={on.includes(c.id)} typing={typing === c.id} asset={p.assets.find((a) => a.id === c.assetId)} pid={p.id} onDown={(e) => grab(e, c)} onPull={(e) => pull(e, c)} onWire={(e) => wire(e, c)} onText={(t) => { setTyping(null); if (!t.trim() && !c.text) void edit([card(c.id, null)], "Remove an empty card"); else if (t !== (c.text ?? "")) void edit([card(c.id, { text: t })], "Write on the board"); area.current?.focus({ preventScroll: true }); }} />)}
      {box ? <i className="lasso" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} /> : null}
    </div>
    <div className="boardbar" role="toolbar" aria-label="Board tools">
      <button title="Note (N), or double-click the board" onClick={() => void add({ kind: "note" }, middle(), true)}><StickyNote />Note</button><button title="A heading for a part of the board" onClick={() => void add({ kind: "title" }, middle(), true)}><Heading />Heading</button><button title="Pictures, video, sound or a text. You can also drop them here, or drag them over from Media" onClick={() => void chooseFor(bring)}><FolderPlus />Files</button><button title="A clip, picture or music by AI" onClick={() => set({ dialog: "make", making: { prompt: mine.map((c) => c.text).filter(Boolean).join(" "), card: middle() } })}><WandSparkles />Make with AI</button><u />
      {mine.length ? <>{CARD_COLORS.map((x) => <button key={x} className="swatch" aria-label={`Colour ${x}`} style={{ background: x }} onClick={() => void edit(mine.map((c) => card(c.id, { color: x })), "Colour on the board")} />)}<button className="icon" aria-label="Remove the selected cards" title="Remove (Del)" onClick={remove}><Trash2 /></button><u /></> : null}
      {l.length > 1 ? <button title="Line the cards up in rows" onClick={() => void edit(lineUp(mine.length > 1 ? mine : l), "Line up the board")}><LayoutGrid />Line up</button> : null}
      {l.length ? <><button title="Let the agents work with these cards" onClick={ask}><Sparkles />Ask agents</button><button title="Each picture, clip and note becomes a shot, in reading order or along the arrows" onClick={() => void plan(false)}><ArrowRight />To the plan</button><button className="primary" title="In reading order, or along the arrows. Notes become cards to replace" onClick={() => void plan(true)}><Clapperboard />{mine.length ? `${mine.length} to the timeline` : "To the timeline"}</button></> : null}
    </div>
    <div className="boardbar zoomer"><button aria-label="Zoom out" onClick={() => zoom(v.k / 1.25, area.current!.clientWidth / 2, area.current!.clientHeight / 2)}>−</button><button title="Back to 100%" onClick={() => zoom(1, area.current!.clientWidth / 2, area.current!.clientHeight / 2)}>{Math.round(v.k * 100)}%</button><button aria-label="Zoom in" onClick={() => zoom(v.k * 1.25, area.current!.clientWidth / 2, area.current!.clientHeight / 2)}>+</button><button className="icon" title="Show everything" aria-label="Show everything" onClick={fit}><Maximize2 /></button></div>
    {l.length ? null : <div className="hint"><b>A free place for ideas</b><p>Double-click to write a note. Drop pictures, clips and sounds anywhere. Pull an arrow from one card to another. Then send it all to the timeline, or ask the agents to start from it.</p></div>}
  </section>;
}
async function chooseFor(take: (f: File[]) => Promise<void>) { const i = Object.assign(document.createElement("input"), { type: "file", multiple: true, accept: "video/*,audio/*,image/*,.heic,.txt,.md" }); i.onchange = () => { if (i.files?.length) void take([...i.files]); }; i.click(); }

function CardView({ c, on, typing, asset: a, pid, onDown, onPull, onWire, onText }: { c: Card; on: boolean; typing: boolean; asset?: Asset; pid: string; onDown: (e: RPointer) => void; onPull: (e: RPointer) => void; onWire: (e: RPointer) => void; onText: (t: string) => void }) {
  const [plays, setPlays] = useState(false), media = useRef<HTMLVideoElement & HTMLAudioElement>(null), src = a ? `/media/${pid}/${a.kind === "video" ? a.mini ?? a.proxy ?? a.file : a.file}` : "", given = useRef(false);
  useEffect(() => { given.current = false; }, [typing]);
  const toggle = () => { const m = media.current; if (!m) return; if (m.paused) void m.play().catch(() => {}); else m.pause(); }, done = (t: string) => { if (given.current) return; given.current = true; onText(t); };
  return <article className={`card ${c.kind}${on ? " on" : ""}`} data-card={c.id} aria-label={c.text ?? a?.name ?? "Card"} style={{ left: c.x, top: c.y, width: c.w, height: c.h, ...(c.kind === "note" ? { background: c.color ?? CARD_COLORS[0] } : c.kind === "title" && c.color ? { color: c.color } : {}), ...(c.kind === "media" && c.color ? { outlineColor: c.color } : {}) }} onPointerDown={onDown}>
    {c.kind === "media" ? <>{!a ? <p>This file is gone</p> : a.status === "processing" ? <p>Preparing {a.name}…</p> : a.kind === "image" ? <img src={src} alt="" draggable={false} loading="lazy" /> : a.kind === "video" ? <video ref={media} src={src + "#t=0.1"} preload="metadata" playsInline loop onPlay={() => setPlays(true)} onPause={() => setPlays(false)} /> : <audio ref={media} src={src} preload="none" onPlay={() => setPlays(true)} onPause={() => setPlays(false)} />}
      {a && a.kind !== "image" && a.status !== "processing" ? <button className="icon playit" aria-label={plays ? "Pause" : "Play"} onClick={toggle}>{plays ? <Pause /> : <Play />}</button> : null}{a ? <small>{c.text || a.name}</small> : null}</>
      : typing ? <textarea autoFocus defaultValue={c.text ?? ""} aria-label="Text of the card" onFocus={(e) => e.target.select()} onBlur={(e) => done(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape" || (e.key === "Enter" && (c.kind === "title" || e.ctrlKey || e.metaKey))) { e.preventDefault(); done(e.currentTarget.value); } }} /> : <p>{c.text || (c.kind === "title" ? "Heading" : "Write…")}</p>}
    <i className="joint" title="Pull an arrow to another card" onPointerDown={onWire} />{on ? <i className="corner2" title="Size" onPointerDown={onPull} /> : null}</article>;
}
