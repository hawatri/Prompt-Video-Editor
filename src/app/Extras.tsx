/** @jsxImportSource #ui */
// Inspector sections for colour in depth, effects, tracked things, sound settings, fonts and the settings of graphics.
import { Crosshair, EyeOff, Plus, Trash2, Upload } from "lucide-react";
import { type PointerEvent as RPointer, useEffect, useMemo, useRef, useState } from "react";
import { HIDES } from "../../shared/areas.ts";
import { type Control, paramsOf } from "../../shared/controls.ts";
import { HUES, type Hue, INPUTS, type Points, type ToneCurves, curveTable } from "../../shared/cube.ts";
import { FX } from "../../shared/fx.ts";
import { type Clip, FONTS, MORE_FONTS, clipEnd } from "../../shared/model.ts";
import type { Op } from "../../shared/ops.ts";
import { PLACES, type Sound } from "../../shared/sound.ts";
import { Animated, Pick, Slider } from "./Inspector.tsx";
import { api, attempt, edit, get, getFrame, notify, preview, set, shown, useStore, working } from "./store.ts";

const SWATCH: Record<Hue, string> = { red: "#e0483e", orange: "#e8873a", yellow: "#e2c63c", green: "#58b356", cyan: "#3fb7bd", blue: "#4a74e0", purple: "#8f5fd8", magenta: "#cf56b4" };
const pid = () => get().project!.id;
export const autoColour = (ids: string[], like?: string) => working(like ? "Matching colour…" : "Measuring colour…", api(`/projects/${pid()}/grade`, { clips: ids, like }));

/** Camera, curves, single colours and LUTs, for one clip or several. */
export function Deep({ clips }: { clips: Clip[] }) {
  const p = useStore(shown), c = clips[0], ids = clips.map((x) => x.id), pics = clips.filter((x) => x.kind === "video" || x.kind === "image"), [hue, setHue] = useState<Hue>("blue"), file = useRef<HTMLInputElement>(null);
  const ops = (patch: Partial<Clip>, of = ids): Op[] => [{ type: "updateMany", ids: of, patch }], live = (patch: Partial<Clip>, of?: string[]) => preview(ops(patch, of)), up = (patch: Partial<Clip>, label: string, of?: string[]) => void edit(ops(patch, of), label);
  const mine = pics.map((x) => x.id), others = p.clips.filter((x) => (x.kind === "video" || x.kind === "image") && !ids.includes(x.id)), known = useMemo(() => [...new Map(p.clips.flatMap((x) => (x.lut ? [[x.lut.file, x.lut] as const] : []))).values()], [p.clips]), hsl = c.hsl ?? {}, h = hsl[hue] ?? [0, 0, 0];
  const bring = async (f?: File) => { if (!f) return; const r = await attempt(fetch(`/api/projects/${pid()}/lut?name=${encodeURIComponent(f.name)}`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: await f.text() }).then(async (x) => { const j = await x.json(); if (!x.ok) throw new Error(j.error); return j as { file: string; name: string }; })); if (r) up({ lut: { ...r, strength: 1 } }, `LUT: ${r.name}`, mine); };
  return <>
    {pics.length ? <section><h3>Start</h3><div className="row2"><button onClick={() => void autoColour(mine)}>Automatic</button>{others.length ? <select aria-label="Match the colour of another clip" value="" onChange={(e) => void autoColour(mine, e.target.value)}><option value="" disabled>Match a clip…</option>{others.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select> : null}</div>
      <div className="field"><label><span>Camera</span><select value={pics[0].input ?? "none"} title="Footage in camera log looks flat and grey until you say which log it is" onChange={(e) => up({ input: e.target.value }, "Camera profile", mine)}><option value="none">Normal</option>{Object.entries(INPUTS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></label></div></section> : null}
    <section><h3>Curves</h3><ToneCurve value={c.curves} onLive={(curves) => live({ curves })} onSet={(curves) => up({ curves }, "Curves")} /></section>
    {pics.length ? <><section><h3>One colour at a time</h3><div className="hues" role="radiogroup" aria-label="Colour">{(Object.keys(HUES) as Hue[]).map((k) => <button key={k} role="radio" aria-checked={hue === k} aria-label={k} title={k[0].toUpperCase() + k.slice(1)} className={hsl[k]?.some(Boolean) ? "set" : ""} style={{ background: SWATCH[k] }} onClick={() => setHue(k)} />)}</div>
      {(["Hue", "Saturation", "Lightness"] as const).map((l, i) => { const put = (v: number) => ({ hsl: { ...hsl, [hue]: h.map((x, j) => (j === i ? v / 100 : x)) as [number, number, number] } }); return <Slider key={hue + l} label={l} value={Math.round(h[i] * 100)} min={-100} max={100} neutral={0} onLive={(v) => live(put(v), mine)} onSet={(v) => up(put(v), `${hue} ${l.toLowerCase()}`, mine)} />; })}
      {c.hsl ? <button className="quiet" onClick={() => up({ hsl: undefined }, "Reset colours", mine)}>Reset all colours</button> : null}</section>
    <section><h3>LUT</h3><div className="row2"><button onClick={() => file.current?.click()}><Upload />Choose a .cube file</button><input ref={file} type="file" accept=".cube" hidden onChange={(e) => { void bring(e.target.files?.[0]); e.target.value = ""; }} />{known.length ? <select aria-label="LUTs of this project" value={c.lut?.file ?? ""} onChange={(e) => { const l = known.find((x) => x.file === e.target.value); up({ lut: l && { ...l, strength: c.lut?.strength ?? 1 } }, l ? `LUT: ${l.name}` : "No LUT", mine); }}><option value="">None</option>{known.map((l) => <option key={l.file} value={l.file}>{l.name}</option>)}</select> : null}</div>
      {c.lut ? <Slider label="Strength" value={Math.round(c.lut.strength * 100)} max={100} neutral={100} onLive={(v) => live({ lut: { ...c.lut!, strength: v / 100 } }, mine)} onSet={(v) => up({ lut: { ...c.lut!, strength: v / 100 } }, "LUT strength", mine)} /> : null}</section></>
      : <p className="dim">Single colours and LUTs work on video and pictures. Select the clips under this one.</p>}</>;
}

const CH = { m: ["All", "#e8e9eb"], r: ["Red", "#ff6b5e"], g: ["Green", "#6fd07a"], b: ["Blue", "#6f9bff"] } as const;
function ToneCurve({ value, onLive, onSet }: { value?: ToneCurves; onLive: (c: ToneCurves) => void; onSet: (c: ToneCurves | undefined) => void }) {
  const [ch, setCh] = useState<keyof typeof CH>("m"), box = useRef<SVGSVGElement>(null), S = 200, pts: Points = value?.[ch] ?? [[0, 0], [1, 1]], cl = (v: number) => +Math.min(1, Math.max(0, v)).toFixed(3);
  const line = (p?: Points) => curveTable(p, 41).map((v, i) => `${(i / 40) * S},${(1 - v) * S}`).join(" "), clean = (l: Points): ToneCurves | undefined => { const n = { ...value, [ch]: l }; if (l.length === 2 && l.every(([x, y]) => x === y)) delete n[ch]; return Object.keys(n).length ? n : undefined; };
  const drag = (e: RPointer, i: number, l: Points, fresh: boolean) => {
    e.preventDefault(); e.stopPropagation();
    const r = box.current!.getBoundingClientRect(), edge = i === 0 || i === l.length - 1;
    let now = l, moved = fresh;
    const mv = (ev: PointerEvent) => { moved = true; const x = cl((ev.clientX - r.left) / r.width), y = cl(1 - (ev.clientY - r.top) / r.height); if (!edge && (y > 1 || ev.clientY < r.top - 30 || ev.clientY > r.bottom + 30)) now = l.filter((_, j) => j !== i); else now = l.map((q, j): [number, number] => (j === i ? [edge ? q[0] : Math.min(l[i + 1][0] - 0.02, Math.max(l[i - 1][0] + 0.02, x)), y] : q)); onLive({ ...value, [ch]: now }); };
    const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); if (moved) onSet(clean(now)); };
    addEventListener("pointermove", mv); addEventListener("pointerup", up);
  };
  return <div className="tone"><div className="ms">{(Object.keys(CH) as (keyof typeof CH)[]).map((k) => <button key={k} aria-pressed={ch === k} style={{ color: CH[k][1] }} title={CH[k][0]} onClick={() => setCh(k)}>{k === "m" ? "All" : k.toUpperCase()}</button>)}{value ? <button className="quiet" onClick={() => onSet(undefined)}>Reset</button> : null}</div>
    <svg ref={box} viewBox={`0 0 ${S} ${S}`} role="img" aria-label={`${CH[ch][0]} curve. Click to add a point, drag it out to remove it`} onPointerDown={(e) => { const r = e.currentTarget.getBoundingClientRect(), x = cl((e.clientX - r.left) / r.width), y = cl(1 - (e.clientY - r.top) / r.height); if (pts.length > 14 || pts.some((q) => Math.abs(q[0] - x) < 0.03)) return; const l = [...pts, [x, y] as [number, number]].sort((a, b) => a[0] - b[0]); onLive({ ...value, [ch]: l }); drag(e, l.findIndex((q) => q[0] === x), l, true); }}>
      <path className="grid" d={[1, 2, 3].map((i) => `M${(i * S) / 4} 0V${S}M0 ${(i * S) / 4}H${S}`).join("")} /><path className="grid" d={`M0 ${S}L${S} 0`} />
      {(Object.keys(CH) as (keyof typeof CH)[]).filter((k) => k !== ch && value?.[k]).map((k) => <polyline key={k} points={line(value![k])} stroke={CH[k][1]} opacity={0.4} />)}<polyline points={line(pts)} stroke={CH[ch][1]} />
      {pts.map(([x, y], i) => <circle key={i} cx={x * S} cy={(1 - y) * S} r={6} fill={CH[ch][1]} onPointerDown={(e) => drag(e, i, pts, false)} onDoubleClick={() => i && i < pts.length - 1 && onSet(clean(pts.filter((_, j) => j !== i)))} />)}</svg></div>;
}

/** A creative effect, hidden parts, and things that are followed. */
export function Special({ c }: { c: Clip }) {
  const p = useStore(shown), tasks = useStore((s) => s.tasks), up = (patch: Partial<Clip>, label: string) => void edit([{ type: "update", id: c.id, patch }], label), pic = c.kind === "video" || c.kind === "image", a = p.assets.find((x) => x.id === c.assetId), groups = [...new Set(Object.values(FX).map((x) => x[1]))];
  const all = p.assets.flatMap((x) => (x.objects ?? []).map((o) => ({ o, asset: x.id }))).filter((x) => p.clips.some((y) => y.assetId === x.asset && (pic ? y.id === c.id : y.start < clipEnd(c) && clipEnd(y) > c.start))), use = (o: string, what: string, body: object) => attempt(api(`/projects/${pid()}/object/${o}/${what}`, body));
  return <>
    {pic ? <section><h3>Effect</h3><div className="field"><label><span>Effect</span><select value={c.fx ?? "none"} onChange={(e) => up({ fx: e.target.value }, "Effect")}><option value="none">None</option>{groups.map((g) => <optgroup key={g} label={g}>{Object.entries(FX).filter(([, x]) => x[1] === g).map(([k, x]) => <option key={k} value={k}>{x[0]}</option>)}</optgroup>)}</select></label></div>
      {c.fx ? <Animated clip={c} prop="fxAmount" label="Strength" unit="%" step={1} digits={0} factor={100} /> : null}
      {c.fx === "duotone" ? <div className="row2"><input type="color" aria-label="Dark colour" defaultValue={c.color ?? "#1b1464"} onBlur={(e) => up({ color: e.target.value }, "Dark colour")} /><input type="color" aria-label="Light colour" defaultValue={c.accent ?? "#ffd23f"} onBlur={(e) => up({ accent: e.target.value }, "Light colour")} /></div> : null}</section> : null}
    {pic ? <section><h3>Hide a part</h3>{(c.areas ?? []).map((x, i) => <div key={i} className="field area"><span>{x.path ? "Follows an object" : `Part ${i + 1}`}</span><select aria-label="How it is hidden" value={x.how} onChange={(e) => up({ areas: c.areas!.map((y, j) => (j === i ? { ...y, how: e.target.value as (typeof HIDES)[number] } : y)) }, "Hide a part")}>{HIDES.map((h) => <option key={h} value={h}>{{ pixelate: "Pixels", blur: "Blur", black: "Black" }[h]}</option>)}</select><button className="icon" aria-label="Show it again" title="Show it again" onClick={() => up({ areas: c.areas!.filter((_, j) => j !== i) }, "Show a part again")}><Trash2 /></button></div>)}
      <button onClick={() => set({ pointer: "hide" })}><EyeOff />Draw over it</button></section> : null}
    {c.kind !== "adjust" ? <section><h3>Track</h3>{c.kind === "video" ? <button onClick={() => set({ pointer: "track" })}><Crosshair />Follow something in the picture</button> : null}
      {tasks.filter((t) => t.id.startsWith("object")).map((t) => <p key={t.id} className={t.error ? "bad" : "dim"}>{t.label}{t.error ? `: ${t.error}` : `, ${Math.round((t.progress ?? 0) * 100)}%`}</p>)}
      {all.map(({ o }) => <div key={o.id} className="object"><b>{o.name}</b>{pic ? <><button onClick={() => void use(o.id, "hide", { clips: [c.id], how: "pixelate" })}>Hide it</button><small className="dim">Select a title or picture above to attach it</small></> : <><button aria-pressed={c.follows?.object === o.id} onClick={() => void use(o.id, "attach", { clips: [c.id], at: getFrame() })}>Go with it</button><button title="Also grows and shrinks with it" onClick={() => void use(o.id, "attach", { clips: [c.id], at: getFrame(), size: true })}>And its size</button><button aria-pressed={c.behindOf === o.id} onClick={() => void use(o.id, "behind", { clips: [c.id] })}>Behind it</button></>}</div>)}
      {c.follows ? <button className="quiet" onClick={() => { const { x: _x, y: _y, scale: _s, ...keyframes } = c.keyframes ?? {}; up({ follows: undefined, keyframes }, "Stop following"); }}>Stop following</button> : null}
      {!all.length && c.kind !== "video" ? <p className="dim">Follow something in the video under this clip first, then attach this to it.</p> : null}</section> : null}
    {c.corners ? <section><h3>On four corners</h3><p className="dim">Drag the four corners in the preview onto the screen{c.corners.path ? ". They follow it" : ""}.</p><div className="row2"><button onClick={() => void working("Following the screen…", api<{ lost: boolean }>(`/projects/${pid()}/corners/${c.id}`, { at: getFrame() })).then((r) => r && notify(r.lost ? "It lost the screen in part of the clip. Move the corners there and follow again, or split the clip" : "It stays on the screen now"))}><Crosshair />Follow the screen</button><button onClick={() => up({ corners: undefined }, "Off the corners")}>Take off</button></div></section>
      : c.kind !== "captions" && c.kind !== "adjust" ? <section><h3>On a filmed screen</h3><button onClick={() => void import("./commands.ts").then((m) => m.run("corners"))}>Fit onto four corners</button></section> : null}
    {c.kind === "text" || c.kind === "motion" || c.kind === "image" ? <section><h3>Motion blur</h3><Slider label="Amount" value={Math.round((c.motionBlur ?? 0) * 100)} max={100} neutral={0} onLive={() => {}} onSet={(v) => up({ motionBlur: v / 100 }, "Motion blur")} /><p className="dim">Shows in the smooth preview and in exports.</p></section> : null}
    {a?.hdr ? <p className="dim">Recorded in HDR. It is shown and exported in normal colours.</p> : null}</>;
}

const DB = ["low", "mid", "high"] as const;
/** Sound changes as settings. The sound that goes with them is made in the background. */
export function SoundRack({ c }: { c: Clip }) {
  const p = useStore(shown), s = c.sound ?? {}, a = p.assets.find((x) => x.id === c.assetId), up = (patch: Partial<Sound>, label = "Sound") => void edit([{ type: "update", id: c.id, patch: { sound: { ...s, ...patch } } }], label), key = c.sound && JSON.stringify(Object.entries(c.sound).sort(([x], [y]) => (x < y ? -1 : 1))), waits = c.sound && !a?.sounds?.some((x) => x.key === key), share = (l: string, k: "denoise" | "dereverb" | "level" | "wet") => <Slider key={k} label={l} value={Math.round((s[k] ?? (k === "wet" ? 0.6 : 0)) * 100)} max={100} neutral={k === "wet" ? 60 : 0} onLive={() => {}} onSet={(v) => up({ [k]: v / 100 }, l)} />;
  const READY: [string, Sound][] = [["Clean voice", { voice: "clean", denoise: 0.35, level: 0.5 }], ["Warm voice", { voice: "warm", denoise: 0.25, level: 0.4 }], ["Broadcast", { voice: "broadcast", denoise: 0.4 }], ["Noisy room", { denoise: 0.7, dereverb: 0.6, level: 0.5, voice: "clean" }]];
  return <section className="rack"><h3>Sound{waits ? <small className="dim">, being made…</small> : null}</h3><div className="chips">{READY.map(([l, x]) => <button key={l} onClick={() => void edit([{ type: "update", id: c.id, patch: { sound: x } }], l)}>{l}</button>)}{c.sound ? <button onClick={() => void edit([{ type: "update", id: c.id, patch: { sound: undefined } }], "Original sound")}>Original</button> : null}</div>
    {share("Noise", "denoise")}{share("Echo", "dereverb")}{share("Evenness", "level")}
    {DB.map((k) => <Slider key={k} label={{ low: "Bass", mid: "Middle", high: "Treble" }[k]} value={s[k] ?? 0} min={-12} max={12} neutral={0} onLive={() => {}} onSet={(v) => up({ [k]: v }, "Equaliser")} />)}
    <Slider label="Pitch" value={s.pitch ?? 0} min={-12} max={12} neutral={0} onLive={() => {}} onSet={(v) => up({ pitch: v }, "Pitch")} />
    <div className="field"><label><span>Place</span><select value={s.place ?? ""} onChange={(e) => up({ place: (e.target.value || undefined) as Sound["place"] }, "Place")}><option value="">As recorded</option>{Object.entries(PLACES).map(([k, x]) => <option key={k} value={k}>{x[0]}</option>)}</select></label></div>{s.place ? share("Amount", "wet") : null}
    <div className="field"><label><span>Channels</span><select value={s.side ?? ""} onChange={(e) => up({ side: (e.target.value || undefined) as Sound["side"] }, "Channels")}><option value="">Both</option><option value="left">Left on both</option><option value="right">Right on both</option><option value="mono">Mixed to mono</option><option value="swap">Swapped</option></select></label></div></section>;
}

let mine: Promise<string[]> | undefined;
export function FontPick({ label = "Font", value, onSet }: { label?: string; value: string; onSet: (f: string) => void }) {
  const p = useStore(shown), [own, setOwn] = useState<string[]>([]), [text, setText] = useState(value), [busy, setBusy] = useState(false);
  useEffect(() => setText(value), [value]);
  const open = () => { mine ??= api<{ mine: string[] }>("/fonts").then((r) => r.mine); void mine.then(setOwn, () => { mine = undefined; }); };
  const take = async (name: string) => { if (!name || name === value) return setText(value); setBusy(true); const r = await attempt(api<{ name: string }>(`/projects/${pid()}/font`, { name })); setBusy(false); if (r) onSet(r.name); else setText(value); };
  return <div className="field"><label><span>{label}</span><input list="fonts" value={text} disabled={busy} title="Type the name of any font on this computer or in Google Fonts" onFocus={(e) => { open(); e.target.select(); }} onChange={(e) => { setText(e.target.value); const v = e.target.value; if (v !== value && !(e.nativeEvent as InputEvent).inputType) void take(v); }} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} onBlur={(e) => void take(e.target.value.trim())} /></label>
    <datalist id="fonts">{[...new Set([...(p.fonts ?? []).map((f) => f.name), ...FONTS, ...MORE_FONTS, ...own])].map((f) => <option key={f} value={f} />)}</datalist></div>;
}

/** The settings a graphic offers. */
export function Controls({ c }: { c: Clip }) {
  const p = useStore(shown), now = paramsOf(c.controls, c.params), put = (k: Control, v: string | number | boolean, live = false) => { const op: Op = { type: "update", id: c.id, patch: { params: { ...c.params, [k.key]: v } } }; if (live) preview([op]); else void edit([op], k.label); };
  if (!c.controls?.length) return null;
  return <section><h3>Settings</h3>{c.controls.map((k) => { const v = now[k.key];
    if (k.type === "number") return k.min !== undefined && k.max !== undefined && k.max - k.min <= 1000 && !(k.step && k.step < 1) ? <Slider key={k.key} label={k.label} value={Number(v)} min={k.min} max={k.max} neutral={Number(k.value)} onLive={(x) => put(k, x, true)} onSet={(x) => put(k, x)} /> : <div key={k.key} className="field"><label><span>{k.label}</span><input type="number" min={k.min} max={k.max} step={k.step ?? "any"} defaultValue={Number(v)} onBlur={(e) => +e.target.value !== v && put(k, +e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} /></label></div>;
    if (k.type === "choice") return <Pick key={k.key} label={k.label} value={String(v)} options={k.options ?? []} onSet={(x) => put(k, x)} />;
    if (k.type === "font") return <FontPick key={k.key} label={k.label} value={String(v)} onSet={(x) => put(k, x)} />;
    return <div key={k.key} className="field"><label><span>{k.label}</span>{k.type === "switch" ? <input type="checkbox" checked={!!v} onChange={(e) => put(k, e.target.checked)} /> : k.type === "color" ? <input type="color" key={String(v)} defaultValue={String(v).slice(0, 7)} onBlur={(e) => e.target.value !== v && put(k, e.target.value)} />
      : k.type === "image" ? <select value={String(v)} onChange={(e) => put(k, e.target.value)}><option value="">None</option>{p.assets.filter((a) => a.kind === "image" && !a.role).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select> : <input key={String(v)} defaultValue={String(v)} onBlur={(e) => e.target.value !== v && put(k, e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />}</label></div>; })}
    <button className="quiet" title="Use it again in other projects, or give the file to somebody" onClick={async () => { const { ask } = await import("./store.ts"), n = await ask("Name of the graphic", c.name); if (n?.trim() && (await attempt(api(`/projects/${pid()}/keep-graphic`, { clip: c.id, name: n })))) { set({ elements: null }); notify("Kept under My graphics"); } }}><Plus />Keep as my graphic</button></section>;
}
