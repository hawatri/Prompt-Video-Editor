import { Audio, Video } from "@remotion/media";
import { type CSSProperties, Fragment, memo, useMemo } from "react";
import { AbsoluteFill, Img, Sequence, interpolate, random, useCurrentFrame, useVideoConfig } from "remotion";
import { type ReactNode } from "react";
import { maskImage } from "../../shared/looks.ts";
import { type Asset, type Clip, type Project, clipEnd, copyFor, edges, fadeAt, inner, projectDuration, trackSilent, transitionInto, valueAt } from "../../shared/model.ts";
import { panBox } from "../../shared/framing.ts";
import { personLayers } from "../../shared/person.ts";
import "./fonts.ts";
import { Effects } from "./Effects.tsx";
import { MotionGraphic } from "./Motion.tsx";
import { Person, type PersonProps } from "./Person.tsx";
import { Captions, TextClip } from "./Text.tsx";

export type TimelineProps = { project: Project; mediaBase: string; quality: "proxy" | "source"; drafts?: Clip[]; transparent?: boolean; outer?: Loud };
/** Loudness of a nested clip at a frame of the timeline inside it. */
type Loud = (frame: number) => number;

type ViewProps = { outer?: Loud; exit?: number; nested?: Pick<TimelineProps, "project" | "mediaBase" | "quality">; leave?: string; gain: number; draft?: boolean; clip: Clip; asset?: Asset; src?: string; muted: boolean; tail: number; enter: number; project?: Project; person?: PersonProps };

const enterStyle = (type: string | undefined, k: number, f: number): CSSProperties => {
  const o = 1 - k, pc = (n: number) => `${n * 100}%`;
  switch (type) {
    case "dissolve": return { opacity: k };
    case "slide": case "push": return { transform: `translateX(${pc(o)})` };
    case "slide up": return { transform: `translateY(${pc(o)})` };
    case "wipe": return { clipPath: `inset(0 0 0 ${pc(o)})` };
    case "wipe up": return { clipPath: `inset(${pc(o)} 0 0 0)` };
    case "iris": return { clipPath: `circle(${k * 75}% at 50% 50%)` };
    case "zoom": return { opacity: k, transform: `scale(${1 + 0.35 * o})` };
    case "blur": return { opacity: Math.min(1, k * 1.6), filter: `blur(${o * 40}px)` };
    case "spin": return { opacity: Math.min(1, k * 2), transform: `rotate(${-90 * o}deg) scale(${0.4 + 0.6 * k})` };
    case "flash": return { opacity: k > 0.35 ? 1 : 0, filter: `brightness(${1 + 5 * Math.max(0, 1 - Math.abs(k - 0.35) * 2.2)})` };
    case "dip to black": return { filter: `brightness(${Math.max(0, k * 2 - 1)})`, opacity: k > 0.5 ? 1 : 0 };
    case "glitch": return k >= 1 ? {} : { opacity: f % 3 === 0 ? 0 : 1, transform: `translateX(${(random(f) - 0.5) * 12 * o}%) skewX(${(random(f + 99) - 0.5) * 24 * o}deg)` };
    default: return {};
  }
};
// What the outgoing clip does meanwhile.
const leaveStyle = (type: string | undefined, k: number): CSSProperties =>
  type === "push" ? { transform: `translateX(${-(1 - (1 - k) ** 3) * 100}%)` } : type === "dip to black" ? { filter: `brightness(${Math.max(0, 1 - k * 2)})` }
    : type === "flash" ? { filter: `brightness(${1 + 5 * Math.min(1, k * 2.8)})` } : type === "blur" ? { filter: `blur(${k * 40}px)` } : {};

// Memoised per clip: editing one clip leaves the others' decoders alone.
const ClipView = memo(({ clip: c, asset, src, muted, tail, enter, project, leave, gain, draft, person, outer, exit = 0, nested }: ViewProps) => {
  const f = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const volume = (at: number) => {
    const v = gain * valueAt(c, "volume", at) * (at < c.duration ? fadeAt(c, at) : 1);
    const cross = Math.min(enter ? (at + 1) / enter : 1, tail && at >= c.duration ? 1 - (at - c.duration) / tail : 1);
    return Math.max(0, v * Math.min(1, cross, exit ? (c.duration - at) / exit : 1) * (outer ? outer(c.start + at) : 1));
  };
  const skip = Math.round(c.srcIn * fps), within = useMemo(() => (nested && c.nest ? inner(nested.project, c) : null), [nested, c]);
  // One function for the whole life of the clip, so what is inside is not redrawn on every frame.
  const loud = useMemo<Loud>(() => (at) => (muted ? 0 : volume(at - skip)), [c, gain, muted, enter, tail, exit, outer, skip]);
  const media = { trimBefore: c.srcIn * fps, playbackRate: c.speed, volume };
  if (c.kind === "audio") return src ? <Audio src={src} {...media} muted={muted} /> : null;
  const k = enter ? interpolate(f, [0, enter], [0, 1], { extrapolateRight: "clamp" }) : 1;
  const eased = c.transition === "dissolve" ? k : 1 - (1 - k) ** 3;
  const cr = c.crop, crop = cr && (cr.l || cr.t || cr.r || cr.b) ? `inset(${cr.t * 100}% ${cr.r * 100}% ${cr.b * 100}% ${cr.l * 100}%)` : undefined;
  const mask = c.mask ? { maskImage: maskImage(c.mask, width, height), maskMode: "luminance", maskSize: "100% 100%" } as CSSProperties : {};
  const pc = (n: number) => `${+(n * 100).toFixed(4)}%`, box = panBox(c, asset, width, height, f);
  const fill: CSSProperties = box ? { position: "absolute", width: pc(box.w), height: pc(box.h), left: pc(box.x), top: pc(box.y), maxWidth: "none" } : { width: "100%", height: "100%" };
  const silent = muted || !asset?.hasAudio || (c.volume === 0 && !c.keyframes?.volume);
  return (
    <AbsoluteFill style={{ ...(enter ? enterStyle(c.transition, eased, f) : {}), ...(tail && f >= c.duration ? leaveStyle(leave, (f - c.duration) / tail) : {}), ...(exit && f > c.duration - exit ? enterStyle(c.out, (c.duration - f) / exit, f) : {}) }}>
      <AbsoluteFill style={{
        opacity: valueAt(c, "opacity", f) * (f < c.duration ? fadeAt(c, f) : 1),
        transform: `translate(${valueAt(c, "x", f)}px, ${valueAt(c, "y", f)}px) scale(${valueAt(c, "scale", f)}) rotate(${valueAt(c, "rotation", f)}deg)${c.flipX ? " scaleX(-1)" : ""}${c.flipY ? " scaleY(-1)" : ""}`,
        clipPath: crop, ...mask,
      }}>
        <Effects clip={c} frame={f} cut={!!person}>
        {person && src ? <Person clip={c} src={src} style={fill} {...person} /> : c.kind === "video" && src ? <Video src={src} {...media} muted={silent} objectFit={c.fit} style={fill} /> : null}
        {c.kind === "image" && src && !person ? <Img src={src} style={{ ...fill, objectFit: c.fit }} /> : null}
        {c.kind === "text" ? <TextClip clip={c} /> : null}
        {within ? <Sequence from={-skip} layout="none"><Inside project={within} mediaBase={nested!.mediaBase} quality={nested!.quality} transparent outer={loud} /></Sequence> : null}
        {c.kind === "motion" ? <MotionGraphic clip={c} quiet={draft} /> : null}
        {c.kind === "captions" && project ? <Captions clip={c} project={project} /> : null}
        </Effects>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}, (a, b) => a.src === b.src && a.leave === b.leave && a.gain === b.gain && a.muted === b.muted && a.tail === b.tail && a.enter === b.enter && a.exit === b.exit && a.outer === b.outer && a.nested?.project.assets === b.nested?.project.assets && a.project === b.project && JSON.stringify(a.person) === JSON.stringify(b.person) &&
  (a.clip === b.clip || JSON.stringify({ ...a.clip, start: 0 }) === JSON.stringify({ ...b.clip, start: 0 })));

/** An adjustment clip grades everything on the layers below it. */
const Adjust = ({ clips, children, cut }: { clips: Clip[]; children: ReactNode; cut?: boolean }) => {
  const f = useCurrentFrame(), c = clips.find((x) => f >= x.start && f < clipEnd(x));
  return <Effects clip={c ?? NOTHING} frame={c ? f - c.start : 0} mix={c ? valueAt(c, "opacity", f - c.start) * fadeAt(c, f - c.start) : 1} cut={cut}>{children}</Effects>;
};
const NOTHING = { kind: "adjust" } as Clip;

const SPAN = 8; // seconds
/** In a long video only the clips around the playhead are set up; the rest would cost time on every edit. */
export const Timeline = ({ project: p, mediaBase, quality, drafts, transparent, outer }: TimelineProps) => {
  const f = useCurrentFrame(), step = Math.round(p.fps * SPAN), part = p.clips.length > 60 ? Math.floor(f / step) : null;
  const nested = useMemo(() => ({ project: p, mediaBase, quality }), [p, mediaBase, quality]);
  return useMemo(() => draw({ project: p, mediaBase, quality, drafts, transparent, outer }, nested, part === null ? () => true : (from, to) => from < (part + 2) * step && to > (part - 1) * step), [p, mediaBase, quality, drafts, transparent, outer, nested, part, step]);
};
const draw = ({ project: p, mediaBase, quality, drafts, transparent, outer }: TimelineProps, nested: ViewProps["nested"], near: (from: number, to: number) => boolean) => {
  const total = projectDuration(p);
  let below: ReactNode = null;
  const people = personLayers(p), url = (file: string) => `${mediaBase}/media/${p.id}/${file}`;
  const adjusts = (from: string, to: string) => { const at = (id: string) => p.tracks.findIndex((t) => t.id === id); return p.tracks.slice(at(from) + 1, at(to) + 1).filter((t) => !t.hidden).map((t) => p.clips.filter((c) => c.trackId === t.id && c.kind === "adjust" && !c.disabled)).filter((l) => l.length); };
  for (const t of p.tracks) {
    if (t.hidden) continue;
    const on = p.clips.filter((c) => c.trackId === t.id && !c.disabled).sort((a, b) => a.start - b.start);
    const adjust = on.filter((c) => c.kind === "adjust"), clips = on.filter((c) => c.kind !== "adjust");
    const into = clips.map((c) => transitionInto(p, c));
    const layer = clips.map((c, i) => {
      if (!near(c.start, clipEnd(c) + (into[i + 1]?.frames ?? 0))) return null;
      const asset = p.assets.find((a) => a.id === c.assetId);
      const next = into[i + 1]?.prev.id === c.id ? into[i + 1]! : null, tail = next?.frames ?? 0;
      const file = asset && copyFor(asset, c, p, quality), edge = edges(p, c);
      return (
        <Sequence key={c.id} from={c.start} durationInFrames={Math.max(1, Math.min(c.duration + tail, total - c.start))} premountFor={Math.round(p.fps * 0.8)} name={c.name} style={c.blend && c.blend !== "normal" ? { mixBlendMode: c.blend as "screen" } : undefined}>
          <ClipView clip={c} asset={asset} src={file ? url(file) : undefined} muted={trackSilent(p, t)} gain={t.volume ?? 1} tail={tail} enter={into[i]?.frames ?? edge.enter} exit={edge.exit} outer={outer} nested={c.nest ? nested : undefined}
            leave={next ? clips[i + 1].transition : undefined} project={c.kind === "captions" ? p : undefined} />
        </Sequence>
      );
    });
    const drawn = (drafts ?? []).filter((d) => d.trackId === t.id && d.start < total).map((d) => (
      <Sequence key={d.id} from={d.start} durationInFrames={Math.max(1, Math.min(d.duration, total - d.start))} layout="none" name={d.name}><ClipView clip={d} muted gain={0} tail={0} enter={0} draft /></Sequence>
    ));
    // the people from the pictures below, back in front of the words that go behind them
    const front = people.filter((x) => x.above === t.id && near(x.from, x.to)).map((x) => {
      const c = x.clip, asset = p.assets.find((a) => a.id === c.assetId)!, over = adjusts(c.trackId, t.id), same = p.clips.filter((y) => y.trackId === c.trackId && !y.disabled).sort((a, b) => a.start - b.start), next = same.find((y) => y.start === clipEnd(c));
      const edge = edges(p, c), enter = transitionInto(p, c)?.frames ?? edge.enter, out = next && transitionInto(p, next), tail = out?.prev.id === c.id ? out.frames : 0;
      const view = <Sequence from={c.start - x.from} layout="none"><ClipView clip={c} asset={asset} src={url(copyFor(asset, c, p, quality))} muted gain={0} tail={tail} enter={enter} exit={edge.exit} leave={tail ? next!.transition : undefined} person={x.mask ? { mask: url(x.mask), maskFrom: x.maskFrom } : undefined} /></Sequence>;
      const graded = over.reduce<ReactNode>((inner, l, i) => <Adjust key={i} cut clips={l.map((y) => ({ ...y, start: y.start - x.from }))}>{inner}</Adjust>, view);
      return <Sequence key={`${c.id}-${t.id}-${x.from}`} from={x.from} durationInFrames={Math.max(1, x.to - x.from)} premountFor={Math.round(p.fps * 0.8)} name={`${c.name}, person`}>{graded}</Sequence>;
    });
    const under: ReactNode = below;
    below = adjust.length
      ? <><Adjust key={t.id + "-adjust"} clips={adjust}>{under}</Adjust>{layer}{drawn}{front}</>
      : <>{under}<Fragment key={t.id}>{layer}{drawn}{front}</Fragment></>;
  }
  return <AbsoluteFill style={{ backgroundColor: transparent ? undefined : "#000", overflow: "hidden", isolation: "isolate" }}>{below}</AbsoluteFill>;
};
const Inside = memo(Timeline);
