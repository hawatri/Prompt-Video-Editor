/** @jsxImportSource #ui */
// Working on the picture itself: select, move, size, turn and type; and the tools that point at a place in it.
import { Box as BoxIcon, EyeOff, MessageSquare, MousePointer2, PenLine } from "lucide-react";
import { type PointerEvent as RPointer, useEffect, useRef, useState } from "react";
import { coverSize, toFrame, toSource } from "../../shared/framing.ts";
import { moveCorner, quadAt, sound as flat } from "../../shared/pin.ts";
import { type Box, type Mark, around } from "../../shared/marks.ts";
import { type Animatable, type Clip, type Project, clipEnd, uid, valueAt } from "../../shared/model.ts";

import { api, ask, attempt, edit, get, getFrame, notify, preview, set, shown, useFrame, useStore } from "./store.ts";
import { togglePlay } from "./actions.ts";

export type Pointer = "select" | "draw" | "comment" | "track" | "hide" | "mask";
let ruler: CanvasRenderingContext2D | null = null;
/** The size of a clip on screen before its own scale, in px of the video. Text is measured, the rest fills its box. */
export function sizeOf(p: Project, c: Clip): { w: number; h: number; dx: number; dy: number } {
  if (c.kind === "text") {
    const size = c.fontSize ?? Math.min(p.width, p.height) * 0.085, font = c.font ?? "Inter", lines = (c.uppercase ? (c.text ?? "").toUpperCase() : c.text ?? "").split("\n"), room = p.width * 0.86;
    ruler ??= document.createElement("canvas").getContext("2d")!;
    ruler.font = `800 ${size}px "${font}", Poppins, sans-serif`;
    let wide = 0, rows = 0;
    for (const l of lines) { const w = ruler.measureText(l || " ").width; wide = Math.max(wide, Math.min(w, room)); rows += Math.max(1, Math.ceil(w / room)); }
    const pad = c.textStyle === "box" || c.textStyle === "glass" ? size * 0.9 : size * 0.3;
    return { w: wide + pad, h: rows * size * 1.12 + pad * 0.5, dx: c.textStyle === "lower-third" ? -p.width / 2 + p.width * 0.07 + (wide + pad) / 2 : 0, dy: 0 };
  }
  if (c.kind === "captions") { const s = c.fontSize ?? Math.min(p.width, p.height) * 0.068; return { w: p.width * 0.84, h: s * 2.6, dx: 0, dy: 0 }; }
  const a = p.assets.find((x) => x.id === c.assetId), cr = c.crop ?? { l: 0, t: 0, r: 0, b: 0 }, over = coverSize(a, p.width, p.height), k = c.fit === "contain" && over ? 1 / Math.max(over.w, over.h) : 1, W = c.fit === "contain" && over && !c.bars ? over.w * k * p.width : p.width, H = c.fit === "contain" && over && !c.bars ? over.h * k * p.height : p.height;
  const l = Math.max(cr.l * p.width - (p.width - W) / 2, 0), r = Math.max(cr.r * p.width - (p.width - W) / 2, 0), t = Math.max(cr.t * p.height - (p.height - H) / 2, 0), b = Math.max(cr.b * p.height - (p.height - H) / 2, 0);
  return { w: W - l - r, h: H - t - b, dx: (l - r) / 2, dy: (t - b) / 2 };
}
/** Middle, size and turn on screen, in px of the video from its top left. */
function placeOf(p: Project, c: Clip, f: number) {
  const rel = f - c.start, s = valueAt(c, "scale", rel), z = sizeOf(p, c), a = (valueAt(c, "rotation", rel) * Math.PI) / 180, dx = z.dx * s, dy = z.dy * s;
  return { x: p.width / 2 + valueAt(c, "x", rel) + dx * Math.cos(a) - dy * Math.sin(a), y: p.height / 2 + valueAt(c, "y", rel) + dx * Math.sin(a) + dy * Math.cos(a), w: z.w * s, h: z.h * s, turn: valueAt(c, "rotation", rel) };
}
const inBox = (b: ReturnType<typeof placeOf>, x: number, y: number) => { const a = (-b.turn * Math.PI) / 180, dx = x - b.x, dy = y - b.y, u = dx * Math.cos(a) - dy * Math.sin(a), v = dx * Math.sin(a) + dy * Math.cos(a); return Math.abs(u) <= b.w / 2 && Math.abs(v) <= b.h / 2; };
/** The topmost thing at a place of the picture. Graphics fill the frame, so words and small pictures go first. */
export function clipAt(p: Project, f: number, x: number, y: number): Clip | undefined {
  const on = [...p.tracks].reverse().filter((t) => t.kind === "visual" && !t.hidden && !t.locked).flatMap((t) => p.clips.filter((c) => c.trackId === t.id && !c.disabled && c.kind !== "adjust" && f >= c.start && f < clipEnd(c))), hit = on.filter((c) => inBox(placeOf(p, c, f), x, y));
  return hit.find((c) => c.kind === "text" || c.kind === "captions" || (c.kind !== "motion" && valueAt(c, "scale", f - c.start) < 0.98)) ?? hit.find((c) => c.kind === "motion") ?? hit[0];
}
/** A value for a clip: as a keyframe at the playhead when the property moves, else for all of it. */
const setting = (c: Clip, f: number, v: Partial<Record<Animatable, number>>): Partial<Clip> => {
  const out: Record<string, unknown> = {}, keys = { ...c.keyframes }, rel = Math.max(0, Math.min(c.duration, f - c.start));
  for (const [k, x] of Object.entries(v) as [Animatable, number][]) { const l = keys[k]; if (l?.length) keys[k] = [...l.filter((q) => q.f !== rel), { f: rel, v: x, ease: l.find((q) => q.f === rel)?.ease }]; else out[k] = x; }
  return { ...out, ...(Object.keys(v).some((k) => c.keyframes?.[k as Animatable]?.length) ? { keyframes: keys } : {}) } as Partial<Clip>;
};

const TOOLS: [Pointer, string, typeof BoxIcon, string][] = [["select", "Select", MousePointer2, "Select and move things in the picture. Double-click words to type (V)"], ["draw", "Point", PenLine, "Circle something and say what should change. Collected in the list beside the request box"], ["comment", "Comment", MessageSquare, "Leave a note at this place and moment"]];
export function PointerTools() {
  const now = useStore((s) => s.pointer);
  return <span className="ptools" role="radiogroup" aria-label="Tools for the picture">{TOOLS.map(([id, l, I, note]) => <button key={id} role="radio" aria-checked={now === id} className={`icon${now === id ? " on" : ""}`} title={note} aria-label={l} onClick={() => set({ pointer: id })}><I /></button>)}{now === "track" || now === "hide" || now === "mask" ? <em>{now === "track" ? <BoxIcon /> : <EyeOff />}{now === "track" ? "Draw a box around it" : now === "hide" ? "Draw over what to hide" : "Draw the shape"}</em> : null}</span>;
}

/** Everything that lies over the picture and takes the pointer. `width` is its size on screen. */
export function PictureTools({ width, onImport: _i }: { width: number; onImport?: () => void }) {
  const p = useStore(shown), f = useFrame(), tool = useStore((s) => s.pointer), selection = useStore((s) => s.selection), playing = useStore((s) => s.playing), inside = useStore((s) => s.inside.length > 0);
  const k = p.width / Math.max(1, width), area = useRef<HTMLDivElement>(null), press = useRef<{ t: number; x: number; y: number; id?: string }>({ t: 0, x: 0, y: 0 }), [lines, setLines] = useState<[number, number][][]>([]), [rect, setRect] = useState<Box | null>(null), [typing, setTyping] = useState<string | null>(null), [snap, setSnap] = useState<{ x?: boolean; y?: boolean }>({});
  const c = selection.length === 1 ? p.clips.find((x) => x.id === selection[0] && x.kind !== "audio" && x.kind !== "adjust" && f >= x.start && f < clipEnd(x)) : undefined, locked = !!c && !!p.tracks.find((t) => t.id === c.trackId)?.locked;
  useEffect(() => { setLines([]); setRect(null); }, [tool]);
  useEffect(() => { setTyping(null); }, [c?.id]);
  const at = (e: { clientX: number; clientY: number }): [number, number] => { const r = area.current!.getBoundingClientRect(); return [(e.clientX - r.left) * k, (e.clientY - r.top) * k]; };
  const live = (id: string, patch: Partial<Clip>) => preview([{ type: "update", id, patch }]);
  const follow = (e: RPointer, move: (ev: PointerEvent, x: number, y: number) => Partial<Clip> | null, id: string, label: string, still?: () => void) => {
    e.preventDefault(); e.stopPropagation();
    const x0 = e.clientX, y0 = e.clientY;
    let patch: Partial<Clip> | null = null, moved = false;
    const mv = (ev: PointerEvent) => { if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return; moved = true; const [x, y] = at(ev); patch = move(ev, x, y); if (patch) live(id, patch); };
    const end = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); removeEventListener("keydown", esc, true); setSnap({}); };
    const up = () => { end(); if (patch) void edit([{ type: "update", id, patch }], label); else if (!moved) still?.(); };
    const esc = (ev: KeyboardEvent) => { if (ev.key === "Escape") { ev.preventDefault(); ev.stopImmediatePropagation(); end(); set({ draft: null }); } };
    addEventListener("pointermove", mv); addEventListener("pointerup", up); addEventListener("keydown", esc, true);
  };
  const grab = (e: RPointer, x: Clip) => {
    const rel = getFrame() - x.start, vx = valueAt(x, "x", rel), vy = valueAt(x, "y", rel), [px, py] = at(e), z = sizeOf(p, x), fr = getFrame(), base = x.trackId === p.tracks.find((t) => t.kind === "visual")?.id;
    follow(e, (ev, nx, ny) => {
      let a = Math.round(vx + nx - px), b = Math.round(vy + ny - py);
      const near = 8 * k, w = (z.w * valueAt(x, "scale", rel)) / 2, h = (z.h * valueAt(x, "scale", rel)) / 2, mx = p.width * 0.05, my = p.height * 0.05;
      const lineX = [0, -p.width / 2 + mx + w, p.width / 2 - mx - w].find((v) => !ev.altKey && Math.abs(a - v) < near), lineY = [0, -p.height / 2 + my + h, p.height / 2 - my - h].find((v) => !ev.altKey && Math.abs(b - v) < near);
      if (lineX !== undefined) a = Math.round(lineX); if (lineY !== undefined) b = Math.round(lineY);
      setSnap({ x: a === 0, y: b === 0 });
      return setting(x, fr, { x: a, y: b });
    }, x.id, "Reposition", () => { if (base) p.still || togglePlay(); });
  };

  const down = (e: RPointer) => {
    if (e.button) return;
    if (tool !== "select") return void draw(e);
    const [x, y] = at(e), hit = c && !locked && inBox(placeOf(p, c, f), x, y) && c.trackId !== p.tracks.find((t) => t.kind === "visual")?.id ? c : clipAt(p, getFrame(), x, y);
    // The second press of a double-click on words. Counted here, since Firefox does not always report one after a press that was handled.
    const last = press.current; press.current = { t: e.timeStamp, x: e.clientX, y: e.clientY, id: hit?.id };
    if (hit?.kind === "text" && hit.id === last.id && e.timeStamp - last.t < 450 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 6 && !locked) { e.preventDefault(); set({ selection: [hit.id] }); return setTyping(hit.text ?? ""); }
    if (!hit) { set({ selection: [] }); return void (p.still || togglePlay()); }
    const base = hit.trackId === p.tracks.find((t) => t.kind === "visual")?.id && valueAt(hit, "scale", getFrame() - hit.start) >= 0.98;
    // the main picture still plays and pauses on a click; it moves only once it is selected
    if (base && !selection.includes(hit.id)) return void (p.still ? set({ selection: [hit.id] }) : togglePlay());
    if (!selection.includes(hit.id)) set({ selection: [hit.id] });
    grab(e, hit);
  };
  const draw = (e: RPointer) => {
    e.preventDefault();
    const [x0, y0] = at(e), box = tool === "track" || tool === "hide" || tool === "comment", free: [number, number][] = [[x0 / p.width, y0 / p.height]], cl = (v: number) => Math.min(1, Math.max(0, v));
    let r: Box | null = null;
    if (get().playing) togglePlay();
    const mv = (ev: PointerEvent) => { const [x, y] = at(ev); if (box) setRect((r = { x: cl(Math.min(x, x0) / p.width), y: cl(Math.min(y, y0) / p.height), w: cl(Math.abs(x - x0) / p.width), h: cl(Math.abs(y - y0) / p.height) })); else { free.push([cl(x / p.width), cl(y / p.height)]); setLines((l) => [...(tool === "draw" ? l.slice(0, drawn) : []), [...free]]); } };
    const drawn = lines.length;
    const up = () => {
      removeEventListener("pointermove", mv); removeEventListener("pointerup", up);
      const small = !r || (r.w * p.width < 6 * k && r.h * p.height < 6 * k);
      if (tool === "draw") { const all = [...lines, free]; setLines(all); void say(all); }
      else if (tool === "comment") void note(small ? { x: cl(x0 / p.width - 0.01), y: cl(y0 / p.height - 0.01), w: 0.02, h: 0.02 } : r!);
      else if (tool === "mask") mask(free);
      else if (small) { setRect(null); notify("Drag a box around it"); } else if (tool === "track") void track(r!); else hide(r!);
    };
    addEventListener("pointermove", mv); addEventListener("pointerup", up);
  };
  const under = (b: Box) => (selection.length === 1 ? p.clips.find((x) => x.id === selection[0]) : undefined) ?? clipAt(p, getFrame(), (b.x + b.w / 2) * p.width, (b.y + b.h / 2) * p.height);
  const put = (m: Partial<Mark> & Pick<Mark, "kind" | "text">) => edit([{ type: "mark", mark: { id: uid("k"), at: Date.now(), from: getFrame(), to: getFrame(), ...m } }], m.kind === "comment" ? "Comment" : "Point at a change");
  const say = async (all: [number, number][][]) => { const t = await ask("What should change here?"); setLines([]); if (!t?.trim()) return; const box = around(all); await put({ kind: "change", text: t.trim(), box, lines: all.map((l) => l.filter((_, i) => i % 2 === 0 || i === l.length - 1)), clip: under(box)?.id }); set({ pointer: "select" }); };
  const note = async (box: Box) => { const t = await ask("Comment"); setRect(null); if (t?.trim()) { await put({ kind: "comment", text: t.trim(), box, clip: under(box)?.id }); set({ pointer: "select", bin: "comments" }); } };
  const footage = (b: Box) => [selection.map((id) => p.clips.find((x) => x.id === id)).find((x) => x?.kind === "video" && f >= x.start && f < clipEnd(x)), ...[...p.tracks].reverse().map((t) => p.clips.find((x) => x.trackId === t.id && !x.disabled && x.kind === "video" && f >= x.start && f < clipEnd(x) && inBox(placeOf(p, x, f), (b.x + b.w / 2) * p.width, (b.y + b.h / 2) * p.height)))].find(Boolean);
  const track = async (b: Box) => {
    const on = footage(b);
    if (!on) { setRect(null); return notify("There is no video under that box"); }
    const name = await ask("What is it? A short name", "Object");
    setRect(null); set({ pointer: "select" });
    if (name === null) return;
    if (!(await needModel("track"))) return;
    set({ selection: [on.id] });
    notify("Following it in the background. You can go on working");
    const r = await attempt(api<{ object: { id: string; name: string } }>(`/projects/${get().project!.id}/track`, { clip: on.id, at: getFrame(), box: b, name: name.trim() || "Object" }));
    if (r) notify(`“${r.object.name}” is tracked. Use it in the Inspector, under Track`);
  };
  const hide = (b: Box) => {
    const on = c?.kind === "video" || c?.kind === "image" ? c : clipAt(p, getFrame(), (b.x + b.w / 2) * p.width, (b.y + b.h / 2) * p.height), a = p.assets.find((x) => x.id === on?.assetId);
    setRect(null); set({ pointer: "select" });
    if (!on || (on.kind !== "video" && on.kind !== "image")) return notify("Draw it on a video or picture");
    const s = toSource(p, on, a, { x: b.x + b.w / 2, y: b.y + b.h / 2, w: b.w, h: b.h }, getFrame() - on.start);
    void edit([{ type: "update", id: on.id, patch: { areas: [...(on.areas ?? []), { ...s, how: "pixelate" }] } }], "Hide a part").then(() => set({ selection: [on.id] }));
  };
  const mask = (l: [number, number][]) => {
    set({ pointer: "select" });
    if (!c || l.length < 6) return notify(c ? "Draw around the part to keep" : "Select a clip first");
    const b = around([l]), pts = l.filter((_, i) => i % Math.ceil(l.length / 60) === 0).map(([x, y]): [number, number] => [+((x - b.x) / b.w - 0.5).toFixed(4), +((y - b.y) / b.h - 0.5).toFixed(4)]);
    void edit([{ type: "update", id: c.id, patch: { mask: { shape: "drawn", points: pts, x: b.x + b.w / 2 - 0.5, y: b.y + b.h / 2 - 0.5, w: b.w, h: b.h, feather: 0.04, round: 0, invert: false } } }], "Draw a mask");
  };

  const b = c && !playing ? placeOf(p, c, f) : null, pc = (v: number, all: number) => `${(v / all) * 100}%`, open = (p.marks ?? []).map((m, i) => ({ m, i })).filter(({ m }) => !m.done && m.box && f >= m.from - p.fps * 0.4 && f <= m.to + p.fps * 0.4);
  const corner = (sx: number, sy: number) => (e: RPointer) => { const [x0, y0] = at(e), d0 = Math.max(4, Math.hypot(x0 - b!.x, y0 - b!.y)), s0 = valueAt(c!, "scale", f - c!.start), fr = getFrame(); follow(e, (_ev, x, y) => setting(c!, fr, { scale: +Math.max(0.02, Math.min(20, (s0 * Math.hypot(x - b!.x, y - b!.y)) / d0)).toFixed(4) }), c!.id, "Resize"); void sx; void sy; };
  const turn = (e: RPointer) => { const [x0, y0] = at(e), a0 = Math.atan2(y0 - b!.y, x0 - b!.x), r0 = valueAt(c!, "rotation", f - c!.start), fr = getFrame(); follow(e, (ev, x, y) => { let r = r0 + ((Math.atan2(y - b!.y, x - b!.x) - a0) * 180) / Math.PI; const q = Math.round(r / 45) * 45; if (ev.shiftKey) r = Math.round(r / 15) * 15; else if (Math.abs(r - q) < 3) r = q; return setting(c!, fr, { rotation: +r.toFixed(1) }); }, c!.id, "Turn"); };
  const areas = c && (c.kind === "video" || c.kind === "image") ? (c.areas ?? []).filter((a) => !a.path).map((a) => toFrame(p, c, p.assets.find((x) => x.id === c.assetId), a, f - c.start)) : [];
  return <div ref={area} className={`hit tool-${tool}`} style={{ touchAction: "none" }} onPointerDown={down}>
    {b && c?.corners && !locked && tool === "select" ? [0, 1, 2, 3].map((i) => { const q = quadAt(c, f - c.start); return <i key={"q" + i} className="corner" title="Put it on the corner of the screen" style={{ left: `${q[i * 2] * 100}%`, top: `${q[i * 2 + 1] * 100}%` }} onPointerDown={(e) => { const rel = getFrame() - c.start; follow(e, (_ev, x, y) => { const k = moveCorner(c.corners!, rel, i, x / p.width, y / p.height); return flat(quadAt({ corners: k }, rel)) ? { corners: k } : null; }, c.id, "Fit onto the corners"); }} />; }) : null}
    {b && c && !c.corners && !locked && typing === null && tool === "select" ? <div className="handles" style={{ left: pc(b.x, p.width), top: pc(b.y, p.height), width: pc(b.w, p.width), height: pc(b.h, p.height), transform: `translate(-50%, -50%) rotate(${b.turn}deg)` }}>
      {[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => <i key={`${x}${y}`} className="size" style={{ left: x < 0 ? 0 : "100%", top: y < 0 ? 0 : "100%", cursor: x === y ? "nwse-resize" : "nesw-resize" }} onPointerDown={corner(x, y)} />)}
      <i className="turn" title="Turn (Shift: steps of 15°)" onPointerDown={turn} /></div> : null}
    {snap.x ? <u className="snapline x" /> : null}{snap.y ? <u className="snapline y" /> : null}
    {typing !== null && b && c ? <textarea autoFocus className="ontext" aria-label="Text" value={typing} style={{ left: pc(b.x, p.width), top: pc(b.y, p.height), width: `max(120px, ${pc(b.w * 1.1, p.width)})`, fontSize: ((c.fontSize ?? Math.min(p.width, p.height) * 0.085) * valueAt(c, "scale", f - c.start)) / k, fontFamily: `"${c.font ?? "Inter"}", Poppins, sans-serif` }} rows={typing.split("\n").length} onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
      onChange={(e) => { setTyping(e.target.value); live(c.id, { text: e.target.value }); }} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape") { set({ draft: null }); setTyping(null); } if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) e.currentTarget.blur(); }} onBlur={() => { const t = typing; setTyping(null); if (t !== (get().project!.clips.find((x) => x.id === c.id)?.text ?? "")) void edit([{ type: "update", id: c.id, patch: { text: t } }], "Edit text"); }} /> : null}
    <svg className="inks" viewBox="0 0 1000 1000" preserveAspectRatio="none">{[...lines, ...open.flatMap(({ m }) => m.lines ?? [])].map((l, i) => <polyline key={i} points={l.map(([x, y]) => `${x * 1000},${y * 1000}`).join(" ")} />)}</svg>
    {areas.map((a, i) => <i key={i} className="areabox" style={{ left: `${(a.x - a.w / 2) * 100}%`, top: `${(a.y - a.h / 2) * 100}%`, width: `${a.w * 100}%`, height: `${a.h * 100}%` }} />)}
    {rect ? <i className="drawbox" style={{ left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.w * 100}%`, height: `${rect.h * 100}%` }} /> : null}
    {inside ? null : open.map(({ m, i }) => <button key={m.id} className={`pin ${m.kind}`} style={{ left: `${(m.box!.x + m.box!.w) * 100}%`, top: `${m.box!.y * 100}%` }} title={m.text} onPointerDown={(e) => e.stopPropagation()} onClick={() => set({ bin: m.kind === "comment" ? "comments" : get().bin })}>{i + 1}</button>)}
  </div>;
}

/** Models are fetched once, after a clear yes. */
export async function needModel(id: "track" | "find" | "sharp"): Promise<boolean> {
  const l = await attempt(api<{ id: string; label: string; mb: number; license: string; ready: boolean }[]>("/models/local")), m = l?.find((x) => x.id === id);
  if (!m) return false;
  if (m.ready) return true;
  const yes = await ask(`This needs a model once: ${m.label}, ${m.mb} MB, ${m.license}. It stays on this computer. Type YES to download it`);
  if (yes?.trim().toUpperCase() !== "YES") return false;
  set({ busy: `Downloading ${m.mb} MB…` });
  const ok = await attempt(api(`/models/local/${id}`, {}));
  set({ busy: null });
  return !!ok;
}
