import { Player, Thumbnail } from "@remotion/player";
import { useEffect, useMemo, useState } from "react";
import type { Element } from "../../shared/elements.ts";
import type { Clip } from "../../shared/model.ts";
import { MotionGraphic } from "../remotion/Motion.tsx";
import { addElement } from "./actions.ts";
import { api } from "./store.ts";

const compiled = new Map<string, string>();
let loading: Promise<void> | undefined;
/** Built-in graphics, compiled once by the server. */
export function useCompiled() {
  const [, bump] = useState(0);
  useEffect(() => { loading ??= api<Record<string, string>>("/elements").then((r) => { for (const [k, v] of Object.entries(r)) compiled.set(k, v); }).catch(() => { loading = undefined; }); void loading?.then(() => bump(1)); }, []);
  return compiled;
}
const Preview = ({ clip }: { clip: Clip }) => <MotionGraphic clip={clip} quiet />;

export default function Tile({ e }: { e: Element }) {
  const [hover, setHover] = useState(false), js = useCompiled().get(e.name);
  const duration = Math.round(e.seconds * 30);
  const props = useMemo(() => ({ clip: { kind: "motion", name: e.name, compiled: js, text: e.text, color: e.color, accent: e.accent, duration } as unknown as Clip }), [e, js, duration]);
  const size = { component: Preview, inputProps: props, durationInFrames: duration, fps: 30, compositionWidth: 1080, compositionHeight: 1080, style: { width: "100%", aspectRatio: "1" } } as const;
  return <button className="tile" title={`${e.name}: click to add at the playhead`} draggable onDragStart={(d) => d.dataTransfer.setData("text/element", e.name)} onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)} onClick={() => addElement(e)}>
    <div>{js ? hover ? <Player {...size} autoPlay loop controls={false} acknowledgeRemotionLicense numberOfSharedAudioTags={0} /> : <Thumbnail {...size} frameToDisplay={Math.round(duration * 0.45)} /> : null}</div>{e.name}</button>;
}
