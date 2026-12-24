import vm from "node:vm";
import { transform } from "sucrase";
import ts from "typescript";
import { EditError } from "../shared/ops.ts";

// Agent-written graphics run inside the editor page. The runtime (src/remotion/Motion.tsx)
// hides browser globals from them; this refuses the constructs that could reach around it.
const FORBIDDEN = /\b(import|require|eval|Function|constructor|__proto__|prototype|dangerouslySetInnerHTML|Reflect|Proxy)\b/;

export function compileMotion(code: string): string {
  const src = code.replace(/^\s*import\s[^;\n]*;?\s*$/gm, "").replace(/\bexport\s+(default\s+)?(?=const|function)/g, "");
  const bad = src.match(FORBIDDEN);
  if (bad) throw new EditError(`"${bad[0]}" is not allowed in a motion graphic`);
  if (!/\b(function|const)\s+Graphic\b/.test(src)) throw new EditError("Define a component named Graphic");
  try {
    return transform(src, { transforms: ["typescript", "jsx"], jsxRuntime: "classic", production: true }).code;
  } catch (e) {
    throw new EditError("The code does not compile: " + (e as Error).message);
  }
}

/** Turn a half-written component into something that runs, by letting the TypeScript parser
 *  close whatever is still open. Returns null when this much of it cannot stand alone yet. */
export function compilePartial(code: string): string | null {
  const src = code.replace(/^\s*import\s[^;\n]*;?\s*$/gm, "").replace(/\bexport\s+(default\s+)?(?=const|function)/g, "");
  if (FORBIDDEN.test(src) || !/\b(function|const)\s+Graphic\b/.test(src) || !/<\w/.test(src)) return null;
  // try the text as it stands, then back up to earlier natural breaks
  for (let cut = src.length, tries = 0; tries < 5 && cut > 40; tries++) {
    const js = ts.transpile(src.slice(0, cut), { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 });
    try { new vm.Script(`(function(){${js}\nreturn Graphic;})`); return js; } catch { cut = Math.max(src.lastIndexOf("\n", cut - 1), src.lastIndexOf(">", cut - 2) + 1); }
  }
  return null;
}

/** Read what has arrived so far of a tool call's JSON. */
export function partialArgs(json: string): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  const re = /"(\w+)"\s*:\s*(?:"((?:[^"\\]|\\.)*)("?)|(-?[\d.]+)(?=\s*[,}]))/g;
  for (let m = re.exec(json); m; m = re.exec(json)) {
    if (m[4] !== undefined) { out[m[1]] = Number(m[4]); continue; }
    let s = m[2];
    if (!m[3]) s = s.replace(/\\(u[0-9a-f]{0,3})?$/i, "");
    try { out[m[1]] = JSON.parse(`"${s}"`); } catch { /* not decodable yet */ }
  }
  return out;
}
