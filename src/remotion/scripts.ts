import { useEffect, useMemo, useState } from "react";
import { continueRender, delayRender } from "remotion";
import { extraFonts } from "../../shared/scripts.ts";

// The caption fonts have Latin letters only (Poppins also Devanagari). Other scripts are drawn with Noto, fetched the
// first time a video needs it, and only the parts of it that hold the letters used. The same files serve the preview
// and exports, so both look alike. Without internet the computer's own font takes over.
const sheets = new Map<string, Promise<void>>();
const sheet = (family: string, weight: number) => {
  const href = `https://fonts.googleapis.com/css2?family=${family.replace(/ /g, "+")}:wght@${weight}&display=block`;
  let job = sheets.get(href);
  if (!job) {
    job = new Promise<void>((ok, bad) => { const l = Object.assign(document.createElement("link"), { rel: "stylesheet", href }); l.onload = () => ok(); l.onerror = () => { l.remove(); sheets.delete(href); bad(new Error(`${family} could not be loaded`)); }; document.head.append(l); });
    sheets.set(href, job);
  }
  return job;
};

/** The extra font families for a text, ready before a frame is taken. */
export function useFonts(text: string, lang: string | undefined, weight: number): string {
  const families = useMemo(() => extraFonts(text, lang), [text, lang]), key = families.join();
  const letters = useMemo(() => (families.length ? [...new Set(text)].join("") : ""), [families, text]);
  const [handle] = useState(() => (families.length ? delayRender("Loading caption fonts") : null));
  useEffect(() => {
    let gone = false;
    const done = () => { if (handle !== null && !gone) continueRender(handle); };
    void Promise.all(families.map((f) => sheet(f, weight).then(() => document.fonts.load(`${weight} 40px "${f}"`, letters)).catch((e) => console.warn(String(e))))).then(done);
    return () => { gone = true; if (handle !== null) continueRender(handle); };
  }, [key, letters, weight, handle]);
  return families.map((f) => `"${f}", `).join("");
}
