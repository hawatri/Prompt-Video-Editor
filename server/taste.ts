// What the agents have learned about the person's taste, and the rules the person wrote themselves. Kept in
// one small file beside the settings, on this computer only. Agents get to read it and have no way to write it.
import path from "node:path";
import type { Project } from "../shared/model.ts";
import { EditError } from "../shared/ops.ts";
import { type Pref, type Seen, type TasteStep, TOPICS, fits, forRole, observe, preferences, remember, shapeOf } from "../shared/taste.ts";
import { listRuns } from "./agents.ts";
import { readSafe, replaceFile, setAside } from "./safe.ts";
import { FILE as SETTINGS } from "./settings.ts";
import { type Entry, note, onHand, trail } from "./store.ts";

type Rule = { id: string; text: string };
type Taste = { on: boolean; seen: Seen[]; gone: Record<string, number>; said: Record<string, string>; rules: Rule[] };
// gone: removed by the person at that time, what was seen before it no longer counts. said: a learned line in the person's own words.
const FILE = path.join(path.dirname(SETTINGS), "taste.json"), MOST_RULES = 30, LONGEST = 240;
let now: Promise<Taste> | undefined;
const load = () => (now ??= (async (): Promise<Taste> => {
  const r = await readSafe<Partial<Taste>>(FILE), t = r.value ?? {};
  if (r.state === "damaged") { await setAside(FILE); note("The file with what the agents have learned was damaged, so they start learning again."); }
  const words = (o: unknown, is: (v: unknown) => boolean) => Object.fromEntries(Object.entries(o && typeof o === "object" ? o : {}).filter(([k, v]) => Object.hasOwn(TOPICS, k.slice(k.indexOf("/") + 1)) && is(v)));
  return {
    on: t.on !== false, seen: (Array.isArray(t.seen) ? t.seen : []).filter((x) => x && fits(x.k, x.v) && typeof x.at === "number" && typeof x.w === "number"),
    gone: words(t.gone, (v) => typeof v === "number") as Taste["gone"], said: words(t.said, (v) => typeof v === "string") as Taste["said"],
    rules: (Array.isArray(t.rules) ? t.rules : []).filter((x) => x && typeof x.id === "string" && typeof x.text === "string").slice(0, MOST_RULES),
  };
})().catch((e) => { now = undefined; throw e; }));
/** Change the file, or leave everything as it was when it cannot be written. */
async function write(t: Taste) { const old = await load(); now = Promise.resolve(t); try { await replaceFile(FILE, JSON.stringify(t), { keep: true }); } catch (e) { now = Promise.resolve(old); throw e; } }

/* ---- learning ---- */
/** The undo steps as before and after, with the request each belongs to. */
function pairs(entries: readonly Entry[], end: Project, rootOf: (run?: string) => string): TasteStep[] {
  return entries.map((e, i) => ({ before: e.before, after: entries[i + 1]?.before ?? end, at: e.at ?? 0, ...(e.author === "agent" ? { root: rootOf(e.runId) } : {}) }));
}
const refused = new Map<string, TasteStep[]>();
/** A proposed change the person did not want. */
export function refuse(pid: string, s: TasteStep) { refused.set(pid, [...(refused.get(pid) ?? []), s].slice(-60)); }
/** Compare what the agents made in this project with what it is now. */
export async function learn(pid: string): Promise<void> {
  const t = await load();
  if (!t.on) return;
  const { project, undo, redo } = await trail(pid);
  if (project.still || (!refused.has(pid) && ![...undo, ...redo].some((e) => e.author === "agent"))) return;
  const parent = new Map((await listRuns(pid)).map((r) => [r.id, r.parentId])), rootOf = (run = "?") => parent.get(run) ?? run;
  // Undone steps hold the state after them; the one before is the step undone later, or the project as it is.
  const back = [...redo].reverse(), taken = back.map((e, i): TasteStep => ({ before: back[i - 1]?.before ?? project, after: e.before, at: e.at ?? 0, ...(e.author === "agent" ? { root: rootOf(e.runId) } : {}) }));
  const { seen, whole } = observe(project, pairs(undo, project, rootOf), [...taken, ...(refused.get(pid) ?? [])], undo.length > 290), fresh = await load();
  const next = remember(fresh.seen, seen, pid, whole);
  if (fresh.on && JSON.stringify(next) !== JSON.stringify(fresh.seen)) await write({ ...fresh, seen: next });
}
const timers = new Map<string, NodeJS.Timeout>();
onHand((pid) => { clearTimeout(timers.get(pid)); timers.set(pid, setTimeout(() => { timers.delete(pid); void learn(pid).catch((e) => console.error("Learning:", e.message)); }, 1500)); });

/* ---- using ---- */
type Line = Pref & { text: string; own: boolean };
function lines(t: Taste, p?: Project): Line[] {
  const found = preferences(t.seen, t.gone).filter((x) => !p || x.s === shapeOf(p)), have = new Set(found.map((x) => x.id));
  // A line the person rewrote is theirs: it stays whatever is seen later.
  const kept = Object.keys(t.said).filter((id) => !have.has(id)).map((id): Pref => { const [s, ...k] = id.split("/"); return { id, k: k.join("/"), s: s as Pref["s"], v: "", projects: 0, times: 0 }; }).filter((x) => !p || x.s === shapeOf(p));
  return [...found, ...kept].map((x) => ({ ...x, own: x.id in t.said, text: t.said[x.id] ?? TOPICS[x.k].say(x.v, p) }));
}
/** The part of an agent's prompt about this person's taste: only what matters for its job. */
export async function tasteNote(p: Project, role: string, helpers: string[], crew: boolean): Promise<string> {
  const t = await load().catch(() => null);
  if (!t?.on) return "";
  const mine = p.still ? [] : forRole(lines(t, p), role, helpers, crew).slice(0, 24);
  if (!mine.length && !t.rules.length) return "";
  return ["How this person likes their videos. This comes last: the request, the template and the references all go before it. Use it where they leave the choice to you, and do not mention it in your report.",
    ...t.rules.map((r) => `- ${r.text}`), ...mine.map((x) => `- ${x.text}`)].join("\n");
}

/* ---- the list in Settings ---- */
export type TasteList = { on: boolean; learned: { id: string; shape: string; group: string; text: string; own: boolean; projects: number; times: number }[]; rules: Rule[]; watching: number };
export async function tasteList(): Promise<TasteList> {
  const t = await load(), l = lines(t), have = new Set(l.map((x) => x.id));
  return { on: t.on, rules: t.rules, watching: new Set(t.seen.filter((x) => x.at > (t.gone[`${x.s}/${x.k}`] ?? 0)).map((x) => `${x.s}/${x.k}`).filter((id) => !have.has(id))).size,
    learned: l.map((x) => ({ id: x.id, shape: x.s, group: TOPICS[x.k].group, text: x.text, own: x.own, projects: x.projects, times: x.times })) };
}
const line = (x: unknown) => { const s = String(x ?? "").replace(/[\s\p{Cc}]+/gu, " ").trim(); if (!s) throw new EditError("Write what the agents should do"); if (s.length > LONGEST) throw new EditError(`Keep it under ${LONGEST} characters`); return s; };
/** Changes made by the person in Settings: one at a time. */
export async function changeTaste(b: { on?: unknown; edit?: { id?: unknown; text?: unknown }; remove?: unknown; add?: unknown; rule?: { id?: unknown; text?: unknown }; removeRule?: unknown }): Promise<TasteList> {
  const t = structuredClone(await load()), known = (id: unknown) => { const x = lines(t).find((y) => y.id === id); if (!x) throw new EditError("That line is no longer there"); return x.id; };
  if (typeof b.on === "boolean") t.on = b.on;
  if (b.edit) t.said[known(b.edit.id)] = line(b.edit.text);
  if (b.remove !== undefined) { const id = known(b.remove); delete t.said[id]; t.gone[id] = Date.now(); t.seen = t.seen.filter((x) => `${x.s}/${x.k}` !== id); }
  if (b.add !== undefined) { if (t.rules.length >= MOST_RULES) throw new EditError(`There is room for ${MOST_RULES} rules. Remove one first.`); t.rules.push({ id: "rule_" + crypto.randomUUID().slice(0, 8), text: line(b.add) }); }
  if (b.rule) { const r = t.rules.find((x) => x.id === b.rule!.id); if (!r) throw new EditError("That rule is no longer there"); r.text = line(b.rule.text); }
  if (b.removeRule !== undefined) t.rules = t.rules.filter((x) => x.id !== b.removeRule);
  await write(t);
  return tasteList();
}
