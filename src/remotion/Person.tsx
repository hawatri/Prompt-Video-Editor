// The person in a picture clip, cut out with the mask that server/people.ts made. The pixels are the
// clip's own, so colour and sharpness match what is underneath exactly.
import { type Picture, gpuDraw, needsGpu, sizeOf, useCube } from "./Gpu.tsx";
import { Video } from "@remotion/media";
import { type CSSProperties, useCallback, useLayoutEffect, useRef } from "react";
import { Sequence, cancelRender, continueRender, delayRender, useCurrentFrame, useRemotionEnvironment, useVideoConfig } from "remotion";
import type { Clip } from "../../shared/model.ts";

export type PersonProps = { mask: string; maskFrom: number };
const HIDE: CSSProperties = { position: "absolute", width: 8, height: 8, visibility: "hidden" };

/** The mask may start later than the clip does; then it joins in when it is needed. */
const late = (c: Clip, from: number, fps: number) => Math.max(0, Math.ceil(((from - c.srcIn) / c.speed) * fps - 0.01));

export function Person({ clip: c, src, mask, maskFrom, style, base }: PersonProps & { clip: Clip; src: string; style: CSSProperties; base: string }) {
  const f = useCurrentFrame(), cube = useCube(c, base), graded = needsGpu(c), now = useRef({ c, f, cube });
  now.current = { c, f, cube };
  const { fps } = useVideoConfig(), wait = late(c, maskFrom, fps), live = !useRemotionEnvironment().isRendering;
  const show = useRef<HTMLCanvasElement>(null), parts = useRef<{ picture?: HTMLCanvasElement; mask?: HTMLCanvasElement }>({});
  const draw = useCallback(() => {
    const { picture, mask: m } = parts.current, to = show.current;
    if (!picture || !m || !to) return;
    const w = picture.width, h = picture.height, x = to.getContext("2d")!;
    if (to.width !== w || to.height !== h) { to.width = w; to.height = h; }
    x.globalCompositeOperation = "copy";
    x.drawImage(picture, 0, 0);
    x.globalCompositeOperation = "destination-in";
    x.imageSmoothingQuality = "high";
    x.drawImage(m, 0, 0, w, h);
  }, []);
  // Picture and mask arrive one after the other. A render must be right at once; on screen, once per refresh is enough.
  const due = useRef(0);
  const compose = useCallback(() => { if (!live) draw(); else if (!due.current) due.current = requestAnimationFrame(() => { due.current = 0; draw(); }); }, [draw, live]);
  useLayoutEffect(() => () => { cancelAnimationFrame(due.current); due.current = 0; }, []);
  const take = useCallback((frame: Picture) => {
    const [w, h] = sizeOf(frame), k = (parts.current.picture ??= document.createElement("canvas"));
    if (k.width !== w || k.height !== h) { k.width = w; k.height = h; }
    // the same grade and effect as the picture underneath, or the person would stand out from it
    const x = k.getContext("2d")!, g = now.current;
    x.globalCompositeOperation = "copy";
    x.drawImage((graded && gpuDraw(frame, w, h, g.c, g.f, fps, g.cube)) || frame, 0, 0, w, h);
    compose();
  }, [compose, graded, fps, cube]);
  const takeMask = useCallback((frame: Picture) => {
    const [W, H] = sizeOf(frame), small = live ? Math.min(1, 420 / Math.max(W, H)) : 1; // while editing, speed matters more than the last bit of edge
    const w = Math.round(W * small), h = Math.round(H * small), k = (parts.current.mask ??= document.createElement("canvas"));
    if (k.width !== w || k.height !== h) { k.width = w; k.height = h; }
    const x = k.getContext("2d", { willReadFrequently: true })!;
    x.globalCompositeOperation = "copy";
    x.drawImage(frame, 0, 0, w, h);
    const d = x.getImageData(0, 0, w, h), b = d.data;
    for (let i = 0; i < b.length; i += 4) b[i + 3] = b[i] < 10 ? 0 : b[i] > 243 ? 255 : (b[i] - 10) * 1.0944; // white is the person
    x.putImageData(d, 0, 0);
    compose();
  }, [compose, live]);
  useLayoutEffect(() => {
    if (c.kind !== "image") return;
    const hold = delayRender("Cutting out a picture"), load = (url: string) => { const i = new Image(); i.crossOrigin = "anonymous"; i.src = url; return i.decode().then(() => i); };
    let gone = false;
    Promise.all([load(src), load(mask)]).then(([a, b]) => { if (!gone) { take(a); takeMask(b); } continueRender(hold); }, (e) => { if (!gone) cancelRender(e); });
    return () => { gone = true; continueRender(hold); };
  }, [c.kind, src, mask, take, takeMask]);
  return <>
    {c.kind === "video" ? <>
      <Video src={src} trimBefore={c.srcIn * fps} playbackRate={c.speed} muted onVideoFrame={take as never} style={HIDE} />
      <Sequence from={wait} layout="none"><Video src={mask} trimBefore={Math.max(0, c.srcIn + (wait / fps) * c.speed - maskFrom) * fps} playbackRate={c.speed} muted onVideoFrame={takeMask as never} style={HIDE} /></Sequence></> : null}
    <canvas ref={show} style={{ ...style, objectFit: c.fit, display: "block" }} />
  </>;
}
