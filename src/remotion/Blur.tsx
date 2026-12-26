// Motion blur: the same clip at several moments while the shutter is open, laid over each other. Slow to draw,
// so the live player leaves it out; the smooth preview and exports have it.
import type { ReactNode } from "react";
import { AbsoluteFill, Freeze, useCurrentFrame, useRemotionEnvironment } from "remotion";

const SAMPLES = 10;
export const MotionBlur = ({ amount, children }: { amount: number; children: ReactNode }) => {
  const f = useCurrentFrame(), on = useRemotionEnvironment().isRendering && amount > 0;
  if (!on) return <>{children}</>;
  return <AbsoluteFill style={{ isolation: "isolate" }}>{Array.from({ length: SAMPLES }, (_, i) => (
    <AbsoluteFill key={i} style={{ mixBlendMode: "plus-lighter", filter: `opacity(${1 / SAMPLES})` }}><Freeze frame={Math.max(0, f + ((i + 0.5) / SAMPLES - 0.5) * amount * 1.6)}>{children}</Freeze></AbsoluteFill>
  ))}</AbsoluteFill>;
};
