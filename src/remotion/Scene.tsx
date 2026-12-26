// 3D scenes and Lottie animations for graphics. Large, so this file is loaded only when a graphic uses it.
import { ThreeCanvas } from "@remotion/three";
import { Lottie } from "@remotion/lottie";
import { type ReactNode, useMemo } from "react";
import { useVideoConfig } from "remotion";
import { readLottie } from "../../shared/lottie.ts";

export type SceneProps = { children?: ReactNode; camera?: { position?: [number, number, number]; fov?: number }; shadows?: boolean };
export const Scene = ({ children, camera, shadows }: SceneProps) => {
  const { width, height } = useVideoConfig();
  return <ThreeCanvas width={width} height={height} shadows={shadows} camera={{ position: [0, 0, 5], fov: 45, ...camera }} gl={{ alpha: true, antialias: true, preserveDrawingBuffer: true }} style={{ position: "absolute", inset: 0 }}>{children}</ThreeCanvas>;
};
export const Drawing = ({ data, loop, speed = 1 }: { data: string; loop?: boolean; speed?: number }) => {
  const j = useMemo(() => readLottie(data), [data]);
  return <Lottie animationData={j as never} loop={loop} playbackRate={speed} renderer="svg" style={{ width: "100%", height: "100%" }} />;
};
