// Fonts that lie in the project folder, ready before a frame is taken.
import { useEffect, useState } from "react";
import { continueRender, delayRender } from "remotion";
import type { Font } from "../../shared/model.ts";

const faces = new Map<string, Promise<unknown>>();
export function ProjectFonts({ fonts, base }: { fonts: Font[]; base: string }) {
  const key = JSON.stringify(fonts), [handle] = useState(() => delayRender("Loading fonts"));
  useEffect(() => {
    let gone = false;
    const jobs = (JSON.parse(key) as Font[]).flatMap((f) => f.files.map(({ file, weight }) => {
      const url = base + file, id = `${f.name} ${weight} ${url}`;
      let j = faces.get(id);
      if (!j) faces.set(id, (j = new FontFace(f.name, `url("${url}")`, { weight: String(weight) }).load().then((x) => document.fonts.add(x), (e) => { faces.delete(id); console.warn(`${f.name}: ${e.message}`); })));
      return j;
    }));
    void Promise.all(jobs).then(() => { if (!gone) continueRender(handle); });
    return () => { gone = true; continueRender(handle); };
  }, [key, base, handle]);
  return null;
}
