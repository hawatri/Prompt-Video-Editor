import { Composition } from "remotion";
import { newProject, projectDuration } from "../../shared/model.ts";
import { Timeline, type TimelineProps } from "./Timeline.tsx";

export const Root = () => (
  <Composition
    id="Timeline" component={Timeline} width={1080} height={1920} fps={30} durationInFrames={1}
    defaultProps={{ project: newProject("x", "x"), mediaBase: "", quality: "source" } as TimelineProps}
    calculateMetadata={({ props: { project: p } }) => ({ width: p.width, height: p.height, fps: p.fps, durationInFrames: projectDuration(p) })}
  />
);
