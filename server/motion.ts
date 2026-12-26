import { type Control, fits } from "../shared/controls.ts";
import type { Clip } from "../shared/model.ts";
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

/** The settings a graphic offers, read from `const controls = { ... }` without running any of its code. */
export function controlsOf(code: string): Control[] | undefined {
  if (!/\bcontrols\s*=/.test(code)) return undefined;
  const file = ts.createSourceFile("graphic.tsx", code, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX);
  let node: ts.Expression | undefined;
  for (const s of file.statements) if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) if (ts.isIdentifier(d.name) && d.name.text === "controls") node = d.initializer;
  while (node && (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node))) node = node.expression;
  const bad = () => new EditError("controls must be a plain object, such as { size: { type: \"number\", label: \"Size\", value: 40, min: 10, max: 90 } }, with written-out values only");
  const read = (n: ts.Expression): unknown => {
    if (ts.isStringLiteralLike(n)) return n.text;
    if (ts.isNumericLiteral(n)) return Number(n.text);
    if (ts.isPrefixUnaryExpression(n) && n.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(n.operand)) return -Number(n.operand.text);
    if (n.kind === ts.SyntaxKind.TrueKeyword || n.kind === ts.SyntaxKind.FalseKeyword) return n.kind === ts.SyntaxKind.TrueKeyword;
    if (ts.isArrayLiteralExpression(n)) return n.elements.map(read);
    if (ts.isObjectLiteralExpression(n)) return Object.fromEntries(n.properties.map((p) => { if (!ts.isPropertyAssignment(p) || !(ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) throw bad(); return [p.name.text, read(p.initializer)]; }));
    throw bad();
  };
  if (!node || !ts.isObjectLiteralExpression(node)) return undefined;
  const all = read(node) as Record<string, Record<string, unknown>>, KINDS = ["text", "number", "color", "choice", "switch", "image", "font"];
  const out = Object.entries(all).slice(0, 24).map(([key, v]): Control => {
    const n = (k: string) => (typeof v[k] === "number" ? { [k]: v[k] } : {});
    if (!/^[a-zA-Z]\w{0,30}$/.test(key) || !v || !KINDS.includes(String(v.type))) throw new EditError(`The setting “${key}” needs a type: ${KINDS.join(", ")}`);
    const c = { key, type: v.type as Control["type"], label: String(v.label ?? key.replace(/([A-Z])/g, " $1").replace(/^./, (x) => x.toUpperCase())).slice(0, 40), value: "" as Control["value"], ...n("min"), ...n("max"), ...n("step"), ...(Array.isArray(v.options) ? { options: v.options.map(String).slice(0, 40) } : {}) } as Control;
    const value = fits(c, v.value ?? v.default ?? (c.type === "text" || c.type === "image" ? "" : undefined));
    if (value === undefined) throw new EditError(`The setting “${key}” needs a value that fits its type`);
    return { ...c, value };
  });
  return out.length ? out : undefined;
}
/** What a graphic clip holds besides its place: the code, made ready to run, and its settings. */
export const graphic = (code: string): Pick<Clip, "code" | "compiled" | "controls"> => ({ code, compiled: compileMotion(code), controls: controlsOf(code) });
