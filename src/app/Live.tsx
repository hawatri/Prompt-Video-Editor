/** @jsxImportSource #ui */
import { Player, type PlayerRef } from "@remotion/player";
import { useMemo } from "react";
import { type Clip, type Project, projectDuration, range } from "../../shared/model.ts";
import { Timeline } from "../remotion/Timeline.tsx";

/** Draws every layer as it is right now. Heavy, so it loads after everything else, or not at all on weak devices. */
export default function Live({ p, drafts, bind, rate, loop }: { p: Project; drafts: Clip[]; bind: (r: PlayerRef | null) => void; rate: number; loop: boolean }) {
  const props = useMemo(() => ({ project: p, mediaBase: location.origin, quality: "proxy" as const, drafts }), [p, drafts]);
  const total = Math.max(projectDuration(p), ...drafts.map((d) => d.start + d.duration)), [from, to] = range(p), ranged = loop && (p.inPoint != null || p.outPoint != null);
  return <Player ref={bind} component={Timeline} inputProps={props} durationInFrames={total} fps={p.fps} compositionWidth={p.width} compositionHeight={p.height} style={{ width: "100%", height: "100%" }}
    acknowledgeRemotionLicense numberOfSharedAudioTags={0} spaceKeyToPlayOrPause={false} clickToPlay={false} playbackRate={Math.max(0.25, rate)} loop={loop} inFrame={ranged ? from : null} outFrame={ranged ? Math.max(from + 1, to - 1) : null} />;
}
