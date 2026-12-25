// Panes can live in windows of their own. Every window has its own connection to the server for the
// project itself; what is only on screen (playhead, selection, tool...) is shared here, directly
// between the windows of this browser.
import type { Op } from "../../shared/ops.ts";

export const PANES = { agent: "Agent", bin: "Media", preview: "Preview", side: "Inspector", time: "Timeline" } as const;
export type Pane = keyof typeof PANES;
const asked = new URLSearchParams(location.search).get("pane");
/** Set in a detached window: the one pane it shows. */
export const solo: Pane | null = asked && asked in PANES ? (asked as Pane) : null;

export type Msg = { t: "state"; patch: Record<string, unknown> } | { t: "frame"; f: number } | { t: "cmd"; c: string; a?: number } | { t: "ops"; ops: Op[] | null } | { t: "here"; pane: Pane } | { t: "bye"; pane: Pane } | { t: "ask" } | { t: "home"; pane: Pane };
const me = Math.random().toString(36).slice(2), project = () => location.hash.slice(1);
const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("video-editor");
const listeners = new Set<(m: Msg) => void>();
export const say = (m: Msg) => channel?.postMessage({ ...m, me, project: project() });
export const hear = (f: (m: Msg) => void) => { listeners.add(f); return () => void listeners.delete(f); };
if (channel) channel.onmessage = (e) => { if (e.data.me !== me && e.data.project === project()) listeners.forEach((f) => f(e.data)); };

const SIZE: Record<Pane, [number, number]> = { agent: [420, 820], bin: [460, 760], preview: [1100, 720], side: [400, 820], time: [1300, 420] };
/** Open a pane in its own window. Must run directly from a click, or the browser blocks it. */
export function popOut(pane: Pane, tab = false): boolean {
  const [w, h] = SIZE[pane], x = window.open(`${location.pathname}?pane=${pane}${location.hash}`, `video-editor-${pane}`, tab ? "" : `popup,width=${Math.min(w, screen.availWidth)},height=${Math.min(h, screen.availHeight)}`);
  if (!x) return false;
  return true;
}
if (solo) {
  hear((m) => { if (m.t === "ask") say({ t: "here", pane: solo }); if (m.t === "home" && m.pane === solo) window.close(); });
  addEventListener("pagehide", () => say({ t: "bye", pane: solo }));
}
