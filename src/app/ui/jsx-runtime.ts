// React's own functions with one step before them: texts of page elements go through tr(). Files in src/app ask
// for this at their top. src/remotion does not, since what is in the video must never be translated.
import * as R from "react/jsx-runtime";
import { tr, translating } from "./lang.ts";
export { Fragment } from "react/jsx-runtime";
export type { JSX } from "react";

const SAID = ["title", "aria-label", "placeholder", "alt", "label"];
const text = (x: unknown) => (typeof x === "string" ? tr(x) : x);
export function said(type: unknown, props: any): any {
  if (!translating() || typeof type !== "string" || !props || props.translate === "no") return props;
  const out = { ...props };
  // An option without a value has its text as value, and that must stay what the code expects.
  if (type === "option" && props.value === undefined && typeof props.children === "string") out.value = props.children;
  for (const k of SAID) if (typeof out[k] === "string") out[k] = tr(out[k]);
  if (type !== "textarea" && type !== "code") out.children = Array.isArray(props.children) ? props.children.map(text) : text(props.children);
  if (out.children === undefined) delete out.children;
  return out;
}
export const jsx = (t: any, p: any, k?: any) => R.jsx(t, said(t, p), k);
export const jsxs = (t: any, p: any, k?: any) => R.jsxs(t, said(t, p), k);
