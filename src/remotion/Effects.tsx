import { toneTables } from "../../shared/cube.ts";
import type { CSSProperties, ReactNode } from "react";
import { useId } from "react";
import { AbsoluteFill, random } from "remotion";
import { balance, chromaMatrix, cssEffects, lookFilter, wheels } from "../../shared/looks.ts";
import { Curves, Filter } from "./Look.tsx";
import { type Clip, valueAt } from "../../shared/model.ts";

/** The colour part of a clip's effects as a filter element, or null if there is nothing to do. */
export function GradeFilter({ id, clip: c, frame }: { id: string; clip: Clip; frame: number }) {
  const l = lookFilter(c.look, c.lookStrength ?? 1), b = balance(c, frame), w = wheels(c), s = valueAt(c, "sharpen", frame), t = toneTables(c.curves);
  if (!l && !b && !w && !t && !(s > 0) && !c.chroma) return null;
  const e = -s * 0.6;
  return (
    <Filter id={id}>
      {c.chroma ? <feColorMatrix type="matrix" values={chromaMatrix(c.chroma)} /> : null}
      {b ? <feColorMatrix type="matrix" values={b} /> : null}
      {w ? <Curves t={{ r: w[0], g: w[1], b: w[2] }} /> : null}
      {t ? <Curves t={t} /> : null}
      {l ? <><feColorMatrix type="matrix" values={l.matrix} /><Curves t={l} /></> : null}
      {s > 0 ? <feConvolveMatrix order="3" kernelMatrix={`0 ${e} 0 ${e} ${1 - 4 * e} ${e} 0 ${e} 0`} divisor="1" preserveAlpha="true" edgeMode="duplicate" /> : null}
    </Filter>
  );
}
export const hasGrade = (c: Clip, f: number) => !!(lookFilter(c.look, c.lookStrength ?? 1) || balance(c, f) || wheels(c) || toneTables(c.curves) || valueAt(c, "sharpen", f) > 0 || c.chroma);

const NOISE = `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><filter id="n" color-interpolation-filters="sRGB"><feTurbulence type="fractalNoise" baseFrequency=".85" numOctaves="2" stitchTiles="stitch"/><feColorMatrix values="0.33 0.33 0.33 0 0 0.33 0.33 0.33 0 0 0.33 0.33 0.33 0 0 0 0 0 0 1"/></filter><rect width="256" height="256" filter="url(#n)"/></svg>')}")`;

/** Colour, blur, vignette and grain. The wrappers are always there, so switching an
 *  effect on never remounts (and re-buffers) the video inside. */
export const Effects = ({ clip: c, frame, children, mix = 1, cut }: { clip: Clip; frame: number; children: ReactNode; mix?: number; cut?: boolean }) => {
  const id = "fx" + useId().replace(/[^a-z0-9]/gi, "");
  const css = mix > 0 ? cssEffects(c, frame) : "";
  const filter = [mix > 0 && hasGrade(c, frame) && `url(#${id})`, css].filter(Boolean).join(" ") || undefined;
  // Blurring pulls the picture's edges in; grow it a little so no dark border shows.
  const media = c.kind === "video" || c.kind === "image" || c.kind === "adjust", blur = valueAt(c, "blur", frame);
  const grow: CSSProperties = media && c.fit !== "contain" && blur > 0 ? { inset: -blur * 2.5, width: "auto", height: "auto" } : {};
  const vignette = valueAt(c, "vignette", frame) * mix, grain = valueAt(c, "grain", frame) * mix;
  if (cut && (grain > 0 || vignette > 0)) { // both belong on the person only, never on the words around them
    const picture = <AbsoluteFill style={{ overflow: media ? "hidden" : undefined }}><AbsoluteFill style={{ filter: [filter, grain > 0 && `url(#${id}g)`].filter(Boolean).join(" ") || undefined, ...(c.kind === "adjust" ? {} : grow) }}>{children}</AbsoluteFill></AbsoluteFill>;
    return <>
      <GradeFilter id={id} clip={c} frame={frame} />
      {grain > 0 ? <Filter id={id + "g"}><feTurbulence type="fractalNoise" baseFrequency=".85" numOctaves="2" seed={Math.floor(random(frame) * 999)} /><feColorMatrix values={`0.33 0.33 0.33 0 0 0.33 0.33 0.33 0 0 0.33 0.33 0.33 0 0 0 0 0 0 ${Math.min(1, grain * 0.7)}`} /><feComposite in2="SourceGraphic" operator="in" result="n" /><feBlend in="n" in2="SourceGraphic" mode="overlay" /></Filter> : null}
      {picture}
      {/* the vignette, in the shape of the person */}
      {vignette > 0 ? <AbsoluteFill style={{ maskImage: `radial-gradient(ellipse at center, transparent ${70 - vignette * 40}%, rgba(0,0,0,${vignette * 0.9}) 130%)` }}><AbsoluteFill style={{ filter: "brightness(0)" }}>{picture}</AbsoluteFill></AbsoluteFill> : null}
    </>;
  }
  const from = c.kind === "adjust" && blur > 0 ? {} : grow; // an adjustment must not move what is under it
  return (
    <AbsoluteFill style={{ overflow: media ? "hidden" : undefined }}>
      <GradeFilter id={id} clip={c} frame={frame} />
      <AbsoluteFill style={{ filter, ...from }}>{children}</AbsoluteFill>
      {vignette > 0 && !cut ? <AbsoluteFill style={{ background: `radial-gradient(ellipse at center, transparent ${70 - vignette * 40}%, rgba(0,0,0,${vignette * 0.9}) 130%)` }} /> : null}
      {grain > 0 ? <AbsoluteFill style={{ backgroundImage: NOISE, backgroundPosition: `${Math.floor(random(frame) * 256)}px ${Math.floor(random(frame + 0.5) * 256)}px`, mixBlendMode: "overlay", opacity: grain * 0.7 }} /> : null}
    </AbsoluteFill>
  );
};
