import React, { Component, type FC, type ReactNode, useCallback, useEffect, useMemo, useRef } from "react";
import { AbsoluteFill, Easing, Sequence, getRemotionEnvironment, interpolate, random, spring, useCurrentFrame, useVideoConfig } from "remotion";
import type { Clip } from "../../shared/model.ts";

const scope = { React, AbsoluteFill, Sequence, useCurrentFrame, useVideoConfig, interpolate, spring, Easing, random };
// Agent-written code has no business with the page or the network: these names resolve to undefined inside it.
const HIDDEN = ["window", "document", "globalThis", "self", "top", "parent", "frames", "opener", "location", "history", "navigator", "fetch", "XMLHttpRequest",
  "WebSocket", "EventSource", "Worker", "SharedWorker", "localStorage", "sessionStorage", "indexedDB", "caches", "postMessage", "open", "alert", "setTimeout",
  "setInterval", "requestAnimationFrame", "queueMicrotask", "process"];

type GraphicProps = { duration: number; fps: number; width: number; height: number; text: string; color: string; accent: string };

class Boundary extends Component<{ children: ReactNode; name: string; quiet?: boolean; instead?: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};
  static getDerivedStateFromError = (error: Error) => ({ error });
  render() {
    if (!this.state.error) return this.props.children;
    if (this.props.quiet) return this.props.instead ?? null;
    if (getRemotionEnvironment().isRendering) throw this.state.error; // an export must never hide a broken graphic
    return <Broken text={`${this.props.name}: ${this.state.error.message}`} />;
  }
}
const Broken = ({ text }: { text: string }) => (
  <AbsoluteFill style={{ alignItems: "center", justifyContent: "center" }}>
    <div style={{ background: "#7a1d12", color: "#fff", font: "600 32px Inter, sans-serif", padding: 32, maxWidth: "80%" }}>{text}</div>
  </AbsoluteFill>
);

const build = (compiled?: string): { C?: FC<GraphicProps>; error?: Error } => {
  try {
    return { C: new Function(...Object.keys(scope), ...HIDDEN, `${compiled}\nreturn Graphic;`)(...Object.values(scope)) };
  } catch (e) { return { error: e as Error }; }
};

/** Runs after a version has really reached the screen. */
const Shown = ({ done }: { done: () => void }) => { useEffect(done, [done]); return null; };

/** `quiet` is for a graphic an agent is still writing. Unfinished code often cannot run yet;
 *  when that happens the last version that worked stays up, so the drawing only ever grows. */
export const MotionGraphic: FC<{ clip: Clip; quiet?: boolean }> = ({ clip, quiet }) => {
  const { fps, width, height } = useVideoConfig();
  const made = useMemo(() => build(clip.compiled), [clip.compiled]);
  const good = useRef<FC<GraphicProps> | null>(null), C = made.C;
  const keep = useCallback(() => { if (C) good.current = C; }, [C]);
  const props = { duration: clip.duration, fps, width, height, text: clip.text ?? "", color: clip.color ?? "#ffffff", accent: clip.accent ?? "#ffd23f" };
  const Last = good.current, before = quiet && Last ? <Boundary name={clip.name} quiet><Last {...props} /></Boundary> : null;
  if (!C) {
    if (quiet) return before;
    if (getRemotionEnvironment().isRendering) throw made.error;
    return <Broken text={made.error?.message ?? "Empty graphic"} />;
  }
  return <Boundary key={clip.compiled} name={clip.name} quiet={quiet} instead={before}><C {...props} />{quiet ? <Shown done={keep} /> : null}</Boundary>;
};
