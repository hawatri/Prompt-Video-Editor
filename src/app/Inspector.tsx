/** @jsxImportSource #ui */
import { Diamond } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { langName } from "../../shared/scripts.ts";
import { languagesOf } from "../../shared/translate.ts";
import { type Animatable, type Clip, NEUTRAL, CAPTION_ANIMATIONS, CAPTION_STYLES, TEXT_ANIMATIONS, TEXT_STYLES, TRANSITIONS, clipEnd, isMedia, projectDuration, valueAt } from "../../shared/model.ts";
import { RAMPS } from "../../shared/auto.ts";
import { rampSlices } from "../../shared/ops.ts";
import { EFFECTS, LOOKS, NEUTRAL_GRADE, gradeOf, lookFilter } from "../../shared/looks.ts";
import type { Op } from "../../shared/ops.ts";
import { BLENDS } from "../../shared/model.ts";
import { COMMANDS, run } from "./commands.ts";
import { behindState, personNeeds } from "../../shared/person.ts";
import { coverSize } from "../../shared/framing.ts";
import { setBehind, slip } from "./actions.ts";
import { LookFilter } from "../remotion/Look.tsx";
import { api, attempt, edit, getFrame, preview, seek, set, shown, timecode, useFrame, useStore } from "./store.ts";
import { Controls, Deep, FontPick, SoundRack, Special } from "./Extras.tsx";
import { Layers, cutOutSelected } from "./Still.tsx";

function Num({ label, value, step = 1, unit, digits = 2, onSet, extra }: { label: string; value: number; step?: number; unit?: string; digits?: number; onSet: (v: number) => void; extra?: ReactNode }) {
  const show = String(+value.toFixed(digits));
  const [text, setText] = useState(show);
  useEffect(() => setText(show), [show]);
  const commit = (s: string) => { const v = parseFloat(s); if (Number.isFinite(v) && v !== +show) onSet(v); else setText(show); };
  return (
    <div className="field">
      <label><span onPointerDown={(e) => {
        // drag the label to scrub the value
        const x0 = e.clientX; let v = value;
        const mv = (ev: PointerEvent) => { v = +(value + Math.round((ev.clientX - x0) / 3) * step).toFixed(digits); setText(String(v)); };
        const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); if (v !== value) onSet(v); };
        addEventListener("pointermove", mv); addEventListener("pointerup", up);
      }}>{label}</span>
        <input inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} onBlur={() => commit(text)}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") { setText(show); e.stopPropagation(); }
            if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); onSet(+(value + (e.key === "ArrowUp" ? 1 : -1) * step * (e.shiftKey ? 10 : 1)).toFixed(digits)); }
          }} />
        {unit ? <small>{unit}</small> : null}
      </label>{extra}
    </div>
  );
}

export const Pick = ({ label, value, options, onSet }: { label: string; value: string; options: readonly string[]; onSet: (v: string) => void }) => (
  <div className="field"><label><span>{label}</span><select value={value} onChange={(e) => onSet(e.target.value)}>{options.map((o) => <option key={o}>{o}</option>)}</select></label></div>
);

function Area({ value, onSet, code }: { value: string; onSet: (v: string) => void; code?: boolean }) {
  const [t, setT] = useState(value);
  useEffect(() => setT(value), [value]);
  return <textarea className={code ? "code" : ""} spellCheck={!code} rows={code ? 14 : 3} value={t} onChange={(e) => setT(e.target.value)} onBlur={() => t !== value && onSet(t)} />;
}

/** Where the still value of a mask setting is kept. */
const MASK: Partial<Record<Animatable, string>> = { maskX: "x", maskY: "y", maskW: "w", maskH: "h", maskTurn: "turn", maskFeather: "feather" };
export function Animated({ clip: c, prop, label, step, unit, digits, factor = 1 }: { clip: Clip; prop: Animatable; label: string; step: number; unit?: string; digits?: number; factor?: number }) {
  const f = useFrame(), ks = c.keyframes?.[prop] ?? [];
  const rel = Math.max(0, Math.min(c.duration - 1, f - c.start)), here = ks.find((k) => k.f === rel);
  const keys = (list: typeof ks) => edit([{ type: "update", id: c.id, patch: { keyframes: { ...c.keyframes, [prop]: list } } }], `Animate ${label.toLowerCase()}`);
  const now = valueAt(c, prop, rel);
  const own = MASK[prop];
  return <Num label={label} value={now * factor} step={step} unit={unit} digits={digits}
    onSet={(v) => own && c.mask && !ks.length ? edit([{ type: "update", id: c.id, patch: { mask: { ...c.mask, [own]: v / factor } } }], `Mask ${label.toLowerCase()}`) : ks.length ? keys([...ks.filter((k) => k !== here), { f: rel, v: v / factor, ease: here?.ease }]) : edit([{ type: "update", id: c.id, patch: { [prop]: v / factor } }], label)}
    extra={<button className={`icon key${here ? " on" : ks.length ? " has" : ""}`} title={here ? "Remove keyframe" : "Add keyframe at the playhead"} aria-label={`${here ? "Remove" : "Add"} ${label} keyframe`}
      onClick={() => keys(here ? ks.filter((k) => k !== here) : [...ks, { f: rel, v: now }])}><Diamond /></button>} />;
}

const SLIDERS = { brightness: ["Brightness", 0, 200, 100], contrast: ["Contrast", 0, 200, 100], saturation: ["Saturation", 0, 200, 100], temperature: ["Temperature", -100, 100, 100], tint: ["Tint", -100, 100, 100], hue: ["Hue", -180, 180, 1], blur: ["Blur", 0, 60, 1], sharpen: ["Sharpen", 0, 100, 100], vignette: ["Vignette", 0, 100, 100], grain: ["Film grain", 0, 100, 100] } as const;

export function Slider({ label, value, min = 0, max, neutral, onLive, onSet, extra }: { label: string; value: number; min?: number; max: number; neutral: number; onLive: (v: number) => void; onSet: (v: number) => void; extra?: ReactNode }) {
  const [live, setLive] = useState<number | null>(null);
  const v = live ?? value;
  const done = () => { if (live !== null) { if (live !== value) onSet(live); setLive(null); } };
  return (
    <div className="slider">
      <label><span onDoubleClick={() => onSet(neutral)} title="Double-click to reset">{label}</span>
        <input type="range" min={Math.min(min, Math.floor(v))} max={Math.max(max, Math.ceil(v))} className={min < 0 ? "mid" : ""} step={1} value={v} onChange={(e) => { setLive(+e.target.value); onLive(+e.target.value); }} onPointerUp={done} onKeyUp={done} onBlur={done} /></label>
      <Num label="" value={v} digits={0} onSet={onSet} />{extra}
    </div>
  );
}

/** Looks and picture adjustments, for one clip or a whole selection. */
const NEUTRAL_GRADE_SORTED = gradeOf({} as Clip);

export function ADJUST({ clips, compact }: { clips: Clip[]; compact?: boolean }) {
  const p = useStore(shown), f = useFrame(), c = clips[0], ids = clips.map((x) => x.id), one = clips.length === 1;
  const rel = Math.max(0, Math.min(c.duration - 1, f - c.start));
  const opFor = (patch: Partial<Clip>): Op[] => [{ type: "updateMany", ids, patch }];
  const a = p.assets.find((x) => x.id === c.assetId);
  const thumb = a?.kind === "image" ? `url(/media/${p.id}/${a.file})` : a?.proxy ? `url(/media/${p.id}/${a.id}.strip.jpg)` : "linear-gradient(120deg, #23415f, #c98f6b 45%, #e9d3b4 70%, #3f6b4a)";
  const others = p.clips.filter((x) => x.trackId === c.trackId && x.id !== c.id && x.kind !== "audio");
  const touched = clips.some((x) => JSON.stringify(gradeOf(x)) !== JSON.stringify(NEUTRAL_GRADE_SORTED) || EFFECTS.some((e) => x.keyframes?.[e]));
  const without = (k: Clip["keyframes"]) => Object.fromEntries(Object.entries(k ?? {}).filter(([n]) => !(EFFECTS as readonly string[]).includes(n)));
  return (
    <section className="colour">
      {compact ? null : <h3>Looks</h3>}
      <div className="looks" role="group" aria-label="Looks">{Object.entries(LOOKS).map(([name, l]) => (
        <button key={name} aria-pressed={(c.look ?? "none") === name} onClick={() => edit(opFor({ look: name, lookStrength: c.lookStrength ?? 1 }), `Look: ${l.label}`)}>
          <i style={{ backgroundImage: thumb, filter: lookFilter(name) ? `url(#thumb-${name})` : undefined }} />{l.label}<LookFilter id={`thumb-${name}`} look={name} />
        </button>))}
      </div>
      {c.look && c.look !== "none" ? <Slider label="Strength" value={Math.round((c.lookStrength ?? 1) * 100)} max={100} neutral={100} onLive={(v) => preview(opFor({ lookStrength: v / 100 }))} onSet={(v) => void edit(opFor({ lookStrength: v / 100 }), "Look strength")} /> : null}
      {EFFECTS.map((e) => {
        const [label, min, max, factor] = SLIDERS[e], ks = one ? c.keyframes?.[e] ?? [] : [], here = ks.find((k) => k.f === rel);
        const now = one ? valueAt(c, e, rel) : c[e] ?? NEUTRAL[e];
        const keys = (list: typeof ks): Op[] => [{ type: "update", id: c.id, patch: { keyframes: { ...c.keyframes, [e]: list } } }];
        const ops = (v: number) => ks.length ? keys([...ks.filter((k) => k !== here), { f: rel, v: v / factor, ease: here?.ease }]) : opFor({ [e]: v / factor });
        return <Slider key={e} label={label} value={Math.round(now * factor)} min={min} max={max} neutral={NEUTRAL[e] * factor} onLive={(v) => preview(ops(v))} onSet={(v) => void edit(ops(v), label)}
          extra={one ? <button className={`icon key${here ? " on" : ks.length ? " has" : ""}`} title={here ? "Remove keyframe" : "Add keyframe at the playhead"} aria-label={`${here ? "Remove" : "Add"} ${label} keyframe`}
            onClick={() => edit(keys(here ? ks.filter((k) => k !== here) : [...ks, { f: rel, v: now }]), `Animate ${label.toLowerCase()}`)}><Diamond /></button> : null} />;
      })}
      <div className="row2">
        {one && others.length ? <button title="Copies looks, wheels and sliders, not keyframes" onClick={() => edit([{ type: "updateMany", ids: others.map((x) => x.id), patch: gradeOf(c) }], "Match colour across the track")}>Apply to whole track</button> : null}
        {touched ? <button onClick={() => edit(clips.map((x): Op => ({ type: "update", id: x.id, patch: { ...NEUTRAL_GRADE, keyframes: without(x.keyframes) } })), "Reset colour")}>Reset</button> : null}
      </div>
    </section>
  );
}

/** Let the speed glide. Also shown for the slices a ramp is made of. */
function Ramp({ clips }: { clips: Clip[] }) {
  const ripple = useStore((s) => s.ripple), c = clips[0], [v, setV] = useState([1, 3, 1]);
  const go = (points: { at: number; speed: number }[], label: string) => void edit([{ type: "ramp", id: c.id, points, ripple }], label).then((ids) => { if (ids.length) set({ selection: ids }); });
  return <section><h3>Speed ramp</h3><div className="chips">{Object.entries(RAMPS).map(([k, r]) => <button key={k} onClick={() => go(r, `Speed ramp: ${k}`)}>{k}</button>)}</div>
    {["Start", "Middle", "End"].map((l, i) => <Num key={l} label={l} unit="×" step={0.1} value={v[i]} onSet={(x) => setV(v.map((o, j) => (j === i ? Math.max(0.2, Math.min(6, x)) : o)))} />)}
    <div className="row2"><button onClick={() => go([{ at: 0, speed: v[0] }, { at: 0.5, speed: v[1] }, { at: 1, speed: v[2] }], "Speed ramp")}>Apply this curve</button>{c.ramp ? <button onClick={() => go([], "Remove speed ramp")}>Remove ramp</button> : null}</div>
    <p className="dim">The clip becomes a group of short slices, so the whole edit keeps working on it. Sound changes pitch with the speed, unless you press Keep the pitch when you are done.</p>{c.ramp ? <button onClick={() => run("pitch")}>Keep the pitch</button> : null}</section>;
}

export function Inspector() {
  const p = useStore(shown), selection = useStore((s) => s.selection), ripple = useStore((s) => s.ripple);
  const [tab, setTab] = useState("video");
  const cs = p.clips.filter((x) => selection.includes(x.id));
  if (p.still && !cs.length) return <div className="panel"><Layers /></div>;
  if (cs.length !== 1) {
    const many = cs.filter((x) => x.kind !== "audio");
    return cs.length ? <div className="panel"><h2>{cs.length} clips selected</h2><div className="row2"><button onClick={() => run("group")}>Group</button><button onClick={() => run("ungroup")}>Ungroup</button><button onClick={() => run("saveItem")}>Save to library</button></div>{cs[0].ramp && cs.every((x) => x.ramp === cs[0].ramp) && rampSlices(p, cs[0]).length > 1 ? <Ramp clips={cs} /> : null}{many.length ? <><ADJUST clips={many} /><Deep clips={many} /></> : null}</div> : <ProjectPanel />;
  }
  const c = cs[0], { fps } = p, a = p.assets.find((x) => x.id === c.assetId);
  const up = (patch: Partial<Clip>, label: string) => void edit([{ type: "update", id: c.id, patch }], label);
  const one = (op: Op, label: string) => void edit([op], label);
  const visual = c.kind !== "audio", sound = (isMedia(c) && !!a?.hasAudio) || c.kind === "nest", words = c.kind === "text" || c.kind === "captions" || (c.kind === "motion" && (c.text !== undefined || c.accent !== undefined || !!c.controls?.length));
  const followed = p.clips.some((x) => x.trackId === c.trackId && x.start === clipEnd(c));
  const touching = p.clips.some((x) => x.trackId === c.trackId && clipEnd(x) === c.start);
  const tabs = [words && ["text", c.kind === "motion" ? "Settings" : "Text"], visual && ["video", p.still ? "Look" : "Video"], visual && ["colour", "Colour"], c.kind !== "adjust" && c.kind !== "audio" && c.kind !== "captions" && c.kind !== "nest" && ["fx", "Effects"], sound && ["audio", "Audio"], !p.still && ["time", "Time"]].filter(Boolean) as [string, string][];
  const now = tabs.some(([t]) => t === tab) ? tab : tabs[0][0], cr = c.crop ?? { l: 0, t: 0, r: 0, b: 0 }, m = c.mask;
  const hidden = (c.kind === "video" || c.kind === "image") && c.fit !== "contain" ? coverSize(a, p.width, p.height) : null; // how far the picture reaches past the frame
  const live = (patch: Partial<Clip>) => preview([{ type: "update", id: c.id, patch }]);
  const pct = (label: string, v: number, min: number, max: number, neutral: number, f: (v: number) => Partial<Clip>) => <Slider label={label} value={Math.round(v * 100)} min={min} max={max} neutral={neutral} onLive={(x) => live(f(x / 100))} onSet={(x) => up(f(x / 100), label)} />;
  return (
    <>
      {p.still ? <div className="panel top-layers"><Layers /></div> : null}
      <nav className="tabs text" role="tablist">{tabs.map(([id, l]) => <button key={id} role="tab" aria-selected={now === id} onClick={() => setTab(id)}>{l}</button>)}</nav>
      <div className="panel" key={c.id + now}>
        <h2>{c.text?.split("\n")[0].slice(0, 40) || c.name}{c.disabled ? <small className="dim"> (off)</small> : null}</h2>
        {(now === "text" || now === "video") && visual && c.kind !== "adjust" && c.trackId !== p.tracks.find((t) => t.kind === "visual")?.id ? <Behind c={c} /> : null}
        {now === "text" ? <section>
          {c.kind !== "captions" ? <Area value={c.text ?? ""} onSet={(text) => up({ text }, "Edit text")} /> : null}
          {c.kind === "captions" && (c.lang || languagesOf(p).length) ? <div className="field"><label><span>Language</span><select value={c.lang ?? ""} onChange={(e) => up({ lang: e.target.value, name: e.target.value ? `Captions (${langName(e.target.value)})` : "Captions" }, "Caption language")}><option value="">As spoken</option>{[...new Set([...languagesOf(p), ...(c.lang ? [c.lang] : [])])].map((l) => <option key={l} value={l}>{langName(l)}</option>)}</select></label></div> : null}
          {c.kind === "motion" ? null : <>
            <Pick label="Style" value={c.textStyle ?? (c.kind === "text" ? "bold" : "highlight")} options={c.kind === "text" ? TEXT_STYLES : CAPTION_STYLES} onSet={(textStyle) => up({ textStyle }, "Text style")} />
            {c.kind === "text" ? <Pick label="Animation" value={c.animation ?? "rise"} options={TEXT_ANIMATIONS} onSet={(animation) => up({ animation }, "Text animation")} />
              : <><Pick label="Animation" value={c.animation ?? "line"} options={CAPTION_ANIMATIONS} onSet={(animation) => up({ animation }, "Caption animation")} /><Num label="Words" value={c.wordsPerLine ?? 4} digits={0} onSet={(v) => up({ wordsPerLine: Math.max(1, Math.min(12, v)) }, "Words per line")} /></>}
            <FontPick value={c.font ?? (c.kind === "text" ? "Inter" : "Poppins")} onSet={(font) => up({ font }, "Font")} />
            <Num label="Size" unit="px" digits={0} step={2} value={c.fontSize ?? Math.min(p.width, p.height) * (c.kind === "text" ? 0.085 : c.textStyle === "single" ? 0.11 : 0.068)} onSet={(v) => up({ fontSize: Math.max(8, v) }, "Text size")} /><Num label="Spacing" unit="%" digits={0} value={(c.letterSpacing ?? 0) * 100} onSet={(v) => up({ letterSpacing: Math.max(-20, Math.min(100, v)) / 100 }, "Letter spacing")} /></>}
          <Color label="Text" value={c.color ?? "#ffffff"} onSet={(color) => up({ color }, "Text colour")} />
          <Color label="Accent" value={c.accent ?? "#ffd23f"} onSet={(accent) => up({ accent }, "Accent colour")} />
          {c.kind === "motion" ? null : <div className="field"><label><span>Uppercase</span><input type="checkbox" checked={!!c.uppercase} onChange={(e) => up({ uppercase: e.target.checked }, "Uppercase")} /></label></div>}
          {c.kind === "captions" && (c.speakerColors || p.assets.some((a) => a.speakers)) ? <div className="field"><label><span>Speaker colours</span><input type="checkbox" checked={!!c.speakerColors} onChange={(e) => up({ speakerColors: e.target.checked }, "Speaker colours")} /></label></div> : null}
        </section> : null}
        {now === "text" && c.kind === "motion" ? <Controls c={c} /> : null}
        {now === "video" ? <>
          {c.kind === "adjust" ? <p className="dim">Its colour and blur apply to every layer below while it is on screen.</p> : null}
          <section><h3>Transform</h3>
            <Animated clip={c} prop="scale" label="Scale" unit="%" step={1} digits={1} factor={100} />
            <Animated clip={c} prop="x" label="X" unit="px" step={1} digits={0} />
            <Animated clip={c} prop="y" label="Y" unit="px" step={1} digits={0} />
            <Animated clip={c} prop="rotation" label="Rotation" unit="°" step={1} digits={1} />
            <Animated clip={c} prop="opacity" label="Opacity" unit="%" step={1} digits={0} factor={100} />
            <div className="row2"><button aria-pressed={!!c.flipX} onClick={() => up({ flipX: !c.flipX }, "Flip")}>Flip H</button><button aria-pressed={!!c.flipY} onClick={() => up({ flipY: !c.flipY }, "Flip")}>Flip V</button><button onClick={() => run("resetFrame")}>Reset</button></div>
            {c.kind === "video" || c.kind === "image" ? <Pick label="Fit" value={c.fit === "cover" ? "Fill the frame" : c.bars ? "Whole, blurred bars" : "Whole picture"} options={["Fill the frame", "Whole picture", "Whole, blurred bars"]} onSet={(v) => up({ fit: v === "Fill the frame" ? "cover" : "contain", bars: v === "Whole, blurred bars" ? "blur" : undefined }, "Fit")} /> : null}
            {hidden && hidden.w > 1.02 ? <Animated clip={c} prop="panX" label="Pan X" unit="%" step={1} digits={0} factor={100} /> : null}
            {hidden && hidden.h > 1.02 ? <Animated clip={c} prop="panY" label="Pan Y" unit="%" step={1} digits={0} factor={100} /> : null}
            {hidden && (hidden.w > 1.02 || hidden.h > 1.02) ? <button onClick={() => run("keepIn")}>Keep the person in frame</button> : null}
            <Pick label="Blend" value={c.blend ?? "normal"} options={BLENDS} onSet={(blend) => up({ blend }, "Blend mode")} />
          </section>
          <section><h3>Crop</h3>{([["l", "Left"], ["r", "Right"], ["t", "Top"], ["b", "Bottom"]] as const).map(([k, l]) => <div key={k}>{pct(l, cr[k], 0, 95, 0, (v) => ({ crop: { ...cr, [k]: Math.max(0, v) } }))}</div>)}</section>
          <section><h3>Mask</h3>
            <Pick label="Shape" value={m?.shape ?? "none"} options={["none", "ellipse", "rectangle", "line", "band", "star", "heart", ...(m?.shape === "drawn" ? ["drawn"] : [])]} onSet={(s) => up({ mask: (s === "none" ? null : { ...(m ?? { x: 0, y: 0, w: 0.7, h: 0.5, feather: 0.1, round: 0.1, invert: false }), shape: s }) as Clip["mask"] }, "Mask")} />
            <button onClick={() => set({ pointer: "mask" })}>Draw your own shape</button>
            {m ? <><Animated clip={c} prop="maskW" label="Width" unit="%" step={1} digits={0} factor={100} /><Animated clip={c} prop="maskH" label="Height" unit="%" step={1} digits={0} factor={100} /><Animated clip={c} prop="maskX" label="X" unit="%" step={1} digits={1} factor={100} /><Animated clip={c} prop="maskY" label="Y" unit="%" step={1} digits={1} factor={100} /><Animated clip={c} prop="maskTurn" label="Turn" unit="°" step={1} digits={0} /><Animated clip={c} prop="maskFeather" label="Feather" unit="%" step={1} digits={0} factor={100} />
              {m.shape === "rectangle" ? pct("Corners", m.round, 0, 100, 10, (v) => ({ mask: { ...m, round: Math.max(0, v) } })) : null}<label className="check"><input type="checkbox" checked={m.invert} onChange={(e) => up({ mask: { ...m, invert: e.target.checked } }, "Invert mask")} />Invert</label></> : null}
          </section>
          {c.kind === "video" || c.kind === "image" ? <section><h3>Green screen</h3>
            <Pick label="Remove" value={c.chroma?.key ?? "off"} options={["off", "green", "blue"]} onSet={(k) => up({ chroma: (k === "off" ? null : { strength: 0.6, soft: 0.3, ...c.chroma, key: k }) as Clip["chroma"] }, "Green screen")} />
            {c.chroma ? <>{pct("Strength", c.chroma.strength, 0, 100, 60, (v) => ({ chroma: { ...c.chroma!, strength: v } }))}{pct("Softness", c.chroma.soft, 0, 100, 30, (v) => ({ chroma: { ...c.chroma!, soft: v } }))}</> : null}</section> : null}
          {c.nest ? <section><h3>Nested clip</h3><div className="row2"><button onClick={() => run("openNest")}>Open it</button><button onClick={() => run("unnest")}>Take apart</button></div></section> : null}
          {!p.still ? <section><h3>Transition in</h3><Pick label="Type" value={c.transition ?? "none"} options={TRANSITIONS} onSet={(transition) => up({ transition, alone: !touching, transitionFrames: c.transitionFrames ?? Math.round(fps * 0.4) }, "Transition")} />
            {c.transition && c.transition !== "none" ? <Num label="Over" unit="fr" digits={0} value={c.transitionFrames ?? 0} onSet={(v) => up({ transitionFrames: Math.max(1, v) }, "Transition length")} /> : null}</section> : null}
          {!p.still && !followed ? <section><h3>Transition out</h3><Pick label="Type" value={c.out ?? "none"} options={TRANSITIONS} onSet={(out) => up({ out, outFrames: c.outFrames ?? Math.round(fps * 0.4) }, "Transition out")} />
            {c.out && c.out !== "none" ? <Num label="Over" unit="fr" digits={0} value={c.outFrames ?? 0} onSet={(v) => up({ outFrames: Math.max(1, v) }, "Transition length")} /> : null}</section> : null}
          {c.kind === "image" ? <section><h3>Subject</h3><button onClick={() => void cutOutSelected()}>Remove the background</button></section> : null}
          {c.kind === "video" ? <section><h3>Process</h3><div className="chips">{["stabilize", "reverse", "smooth", "freeze", "scenes"].map((id) => <button key={id} onClick={() => run(id)}>{COMMANDS.find((x) => x.id === id)!.label}</button>)}</div></section> : null}
          {visual && c.kind !== "adjust" ? <section><h3>Outline</h3><Num label="Width" unit="px" digits={0} value={c.outline ?? 0} onSet={(v) => up({ outline: Math.max(0, Math.min(60, v)) }, "Outline")} />{c.outline ? <Color label="Colour" value={c.outlineColor ?? "#ffffff"} onSet={(outlineColor) => up({ outlineColor }, "Outline colour")} /> : null}</section> : null}
          {c.kind === "motion" ? <section><h3>Graphic code</h3><Area code value={c.code ?? ""} onSet={(code) => up({ code }, "Edit graphic")} /></section> : null}
        </> : null}
        {now === "colour" ? <><ADJUST clips={[c]} /><Deep clips={[c]} /></> : null}
        {now === "fx" ? <Special c={c} /> : null}
        {now === "audio" ? <><section><h3>Level</h3><Animated clip={c} prop="volume" label="Volume" unit="%" step={1} digits={0} factor={100} /></section>
          {isMedia(c) ? <SoundRack c={c} /> : null}
          <section><h3>Made into a new file</h3><div className="chips">{COMMANDS.filter((x) => x.id.startsWith("snd_")).map((x) => <button key={x.id} onClick={() => run(x.id)}>{x.label}</button>)}</div></section>
          <section><h3>Mix</h3><div className="row2"><button onClick={() => run("duck")}>Lower music under speech</button>{c.kind === "video" ? <button onClick={() => run("detach")}>Detach audio</button> : <><button onClick={() => run("fitMusic")}>Fit to the picture</button><button onClick={() => run("beats")}>Markers on beats</button></>}</div></section>
          {a?.credit ? <section><h3>Source</h3><p className="dim">By {a.credit.creator}. {a.credit.license}. <a href={a.credit.url} target="_blank" rel="noreferrer">Original page</a></p></section> : null}</> : null}
        {now === "time" ? <><section><h3>Timing</h3>
          <Num label="Start" unit="s" digits={3} step={1 / fps} value={c.start / fps} onSet={(v) => one({ type: "move", ids: [c.id], delta: Math.round(v * fps) - c.start }, "Move")} />
          <Num label="Length" unit="s" digits={3} step={1 / fps} value={c.duration / fps} onSet={(v) => one({ type: "trim", id: c.id, edge: "end", frame: c.start + Math.round(v * fps), ripple }, "Trim end")} />
          <p className="dim">{timecode(c.start, fps, true)} to {timecode(clipEnd(c), fps, true)}, {c.duration} frames of {(1000 / fps).toFixed(1)} ms</p>
          {isMedia(c) ? <><Num label="Speed" unit="×" step={0.05} value={c.speed} onSet={(speed) => one({ type: "speed", id: c.id, speed, ripple }, "Speed")} />
            <div className="chips">{[0.25, 0.5, 1, 1.5, 2, 4].map((s) => <button key={s} aria-pressed={c.speed === s} onClick={() => one({ type: "speed", id: c.id, speed: s, ripple }, "Speed")}>{s}×</button>)}</div>
            <Num label="Source in" unit="s" digits={3} step={0.001} value={c.srcIn} onSet={(srcIn) => up({ srcIn }, "Slip")} />
            <div className="slip" role="group" aria-label="Slip content"><span>Slip</span>{[-10, -1, 1, 10].map((n) => <button key={n} title={`Shift the content ${Math.abs(n)} ms ${n > 0 ? "later" : "earlier"} without moving the clip`} onClick={() => slip(n / 1000)}>{n > 0 ? "+" : "−"}{Math.abs(n)} ms</button>)}</div></> : null}</section>
          <section><h3>Fades</h3><Num label="Fade in" unit="fr" digits={0} value={c.fadeIn} onSet={(fadeIn) => up({ fadeIn }, "Fade in")} /><Num label="Fade out" unit="fr" digits={0} value={c.fadeOut} onSet={(fadeOut) => up({ fadeOut }, "Fade out")} /></section>{isMedia(c) && Math.abs(c.speed - 1) > 0.001 ? <section><button onClick={() => run("pitch")}>Keep the pitch</button></section> : null}{isMedia(c) ? <Ramp clips={[c]} /> : null}</> : null}
      </div>
    </>
  );
}

/** The switch, and what is happening with it. */
function Behind({ c }: { c: Clip }) {
  const p = useStore(shown), people = useStore((s) => s.people), state = c.behind ? behindState(p, c) : null;
  const under = new Set(personNeeds(p).filter((n) => n.above === c.trackId).map((n) => n.asset.id)), mine = Object.entries(people).filter(([id]) => under.has(id)).map(([, x]) => x), bad = mine.find((x) => x.error), busy = mine.find((x) => !x.error);
  return <section className="behind"><label className="check"><input type="checkbox" checked={!!c.behind} onChange={(e) => void setBehind([c.id], e.target.checked)} />Behind the person</label>
    {state === "none" ? <p className="dim">There is no video or picture under this clip.</p> : state === "empty" ? <p className="dim">Nobody was found in the picture here, so it stays in front.</p>
      : bad ? <p className="bad">{bad.error} <button onClick={() => void attempt(api(`/projects/${p.id}/people`, {}))}>Try again</button></p>
      : state === "waiting" ? <p className="dim">{busy ? `Cutting out the person, ${Math.round(busy.progress * 100)}%` : "Waiting to cut out the person"}. You can keep working.</p>
      : state === "ready" ? <p className="dim">Move it so that a head or shoulder covers part of it.</p> : null}</section>;
}

const Color = ({ label, value, onSet }: { label: string; value: string; onSet: (v: string) => void }) => {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return <div className="field"><label><span>{label}</span><input type="color" value={/^#[0-9a-f]{6}$/i.test(v) ? v : "#ffffff"} onChange={(e) => setV(e.target.value)} onBlur={() => v !== value && onSet(v)} /></label></div>;
};

const SIZES: Record<string, [number, number]> = { "9:16 vertical": [1080, 1920], "16:9 wide": [1920, 1080], "1:1 square": [1080, 1080], "4:5 feed": [1080, 1350] };
function ProjectPanel() {
  const p = useStore(shown);
  const size = Object.entries(SIZES).find(([, [w, h]]) => w === p.width && h === p.height)?.[0] ?? `${p.width}×${p.height}`;
  return (
    <div className="panel">
      <h2>Project</h2>
      <section>
        <Pick label="Format" value={size} options={[...new Set([size, ...Object.keys(SIZES)])]} onSet={(k) => SIZES[k] && void edit([{ type: "project", patch: { width: SIZES[k][0], height: SIZES[k][1] } }], "Format")} />
        <Pick label="Frame rate" value={String(p.fps)} options={[...new Set([String(p.fps), "24", "25", "30", "50", "60"])]} onSet={(f) => { const s = getFrame() / p.fps; void edit([{ type: "project", patch: { fps: +f } }], "Frame rate").then(() => seek(s * +f)); }} />
        <p className="dim">Length {p.clips.length ? timecode(projectDuration(p), p.fps, true) : "0:00"}. One frame is {(1000 / p.fps).toFixed(1)} ms; use 60 fps for finer cuts.</p>
      </section>
      <section><h3>Names and terms</h3><textarea key={p.id} rows={2} aria-label="Names and terms the transcript should know" placeholder="Names, brands and special words, separated by commas" defaultValue={(p.terms ?? []).join(", ")} onBlur={(e) => { const terms = e.target.value.split(/[,\n]/).map((x) => x.trim()).filter(Boolean); if (terms.join() !== (p.terms ?? []).join()) void edit([{ type: "project", patch: { terms } }], "Names and terms"); }} /><p className="dim">Speech recognition spells these right from the next transcript on.</p></section>
      <section><h3>Quick actions</h3><div className="chips">{["text", "captions", "adjust", "elements", "sounds", "marker", "gaps", "record", "duck", "palette", "keys"].map((id) => <button key={id} onClick={() => run(id)}>{COMMANDS.find((c) => c.id === id)!.label.replace("…", "")}</button>)}</div></section>
      <p className="dim">Select a clip to see its video, colour, audio and timing controls.</p>
    </div>
  );
}
