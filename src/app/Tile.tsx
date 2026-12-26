/** @jsxImportSource #ui */
import { Player, Thumbnail } from "@remotion/player";
import { useMemo, useState } from "react";
import type { Graphic } from "../../server/graphics.ts";
import type { Clip } from "../../shared/model.ts";
import { MotionGraphic } from "../remotion/Motion.tsx";
import { addElement } from "./actions.ts";

const Preview = ({ clip }: { clip: Clip }) => <MotionGraphic clip={clip} quiet />;

export default function Tile({ e }: { e: Graphic }) {
  const [hover, setHover] = useState(false), js = e.compiled;
  const duration = Math.round(e.seconds * 30);
  const props = useMemo(() => ({ clip: { kind: "motion", name: e.name, compiled: js, controls: e.controls, text: e.text, color: e.color, accent: e.accent, duration } as unknown as Clip }), [e, js, duration]);
  const size = { component: Preview, inputProps: props, durationInFrames: duration, fps: 30, compositionWidth: 1080, compositionHeight: 1080, style: { width: "100%", aspectRatio: "1" } } as const;
  return <button className="tile" title={`${e.name}: click to add at the playhead`} draggable onDragStart={(d) => d.dataTransfer.setData("text/element", e.name)} onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)} onClick={() => addElement(e)}>
    <div>{js ? hover ? <Player {...size} autoPlay loop controls={false} acknowledgeRemotionLicense numberOfSharedAudioTags={0} /> : <Thumbnail {...size} frameToDisplay={Math.round(duration * 0.45)} /> : null}</div>{e.name}</button>;
}
