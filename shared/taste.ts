// What the person changes after the agents are done says how they like things. This compares the two, without
// AI: every rule here is a measurement. Nothing about what a video says or what its files are called is kept.
import { CAPTION_STYLES, type Clip, FONTS, type Project, TEXT_ANIMATIONS, TEXT_STYLES, TRANSITIONS, clipEnd, mainTrack, maxScale, sourceTime } from "./model.ts";
import { LOOKS } from "./looks.ts";
import { same } from "./steps.ts";

export type Shape = "vertical" | "wide" | "square";
export const shapeOf = (p: { width: number; height: number }): Shape => (p.height > p.width * 1.1 ? "vertical" : p.width > p.height * 1.1 ? "wide" : "square");
export type Value = string | number;
/** Something the person did once: k what about, v what they chose, p and r in which project and after which request, w how sure. */
export type Seen = { k: string; s: Shape; v: Value; p: string; r: string; at: number; w: number };
/** One step of the edit. `root`: the request it belongs to, when agents made it. */
export type TasteStep = { before: Project; after: Project; at: number; root?: string };

type Role = "Colourist" | "Motion designer" | "Sound designer" | "Caption artist" | "Effects artist" | "Callout designer" | "Continuity checker" | "Lead editor";
const CAPTIONS: Role[] = ["Caption artist"], TITLES: Role[] = ["Motion designer", "Callout designer"], SOUND: Role[] = ["Sound designer"], COLOUR: Role[] = ["Colourist"], MOVES: Role[] = ["Effects artist"], CUT: Role[] = ["Lead editor", "Continuity checker"];
const pct = (v: Value) => `${+(+v * 100).toFixed(1)}%`, up = (v: Value) => `${+v > 0 ? "+" : ""}${Math.round(+v * 100)}%`, sec = (v: Value) => `${+(+v).toFixed(2)}s`, px = (v: Value, of?: number) => (of ? ` (${Math.round(+v * of)} px here)` : "");
/** What can be learned. `near`: numbers this close count as the same choice. `say`: one plain line, with pixels when the project is known. */
type Topic = { group: string; roles: Role[]; near?: number; is?: (v: Value) => boolean; say: (v: Value, p?: Project) => string };
const oneOf = (l: readonly string[]) => (v: Value) => l.includes(String(v)), colour = (v: Value) => /^#[0-9a-f]{3,8}$/i.test(String(v)), yes = (v: Value) => v === "yes" || v === "no";
const LOOK_LIST = Object.keys(LOOKS), REAL = TRANSITIONS.filter((t) => t !== "none");
const texty = (what: string, group: string, roles: Role[], styles: readonly string[]): Record<string, Topic> => ({
  style: { group, roles, is: oneOf(styles), say: (v) => `${what}: text_style ${v}` }, font: { group, roles, is: oneOf(FONTS), say: (v) => `${what}: font ${v}` },
  size: { group, roles, near: 0.012, say: (v, p) => `${what}: font_size about ${pct(v)} of the frame width${px(v, p?.width)}` }, place: { group, roles, near: 0.05, say: (v, p) => `${what}: y around ${up(v)} of the height${px(v, p?.height)}` },
  upper: { group, roles, is: yes, say: (v) => `${what}: ${v === "yes" ? "in capitals (uppercase true)" : "not in capitals (uppercase false)"}` }, colour: { group, roles, is: colour, say: (v) => `${what}: color ${v}` }, accent: { group, roles, is: colour, say: (v) => `${what}: accent ${v}` },
  animation: { group, roles, is: oneOf(TEXT_ANIMATIONS), say: (v) => `${what}: animation ${v}` },
});
const under = (prefix: string, t: Record<string, Topic>) => Object.fromEntries(Object.entries(t).map(([k, x]) => [`${prefix}.${k}`, x]));
export const TOPICS: Record<string, Topic> = {
  ...under("captions", texty("Captions", "Captions", CAPTIONS, CAPTION_STYLES)),
  "captions.words": { group: "Captions", roles: CAPTIONS, near: 1, say: (v) => `Captions: words_per_line ${Math.round(+v)}` },
  "captions.keep": { group: "Captions", roles: CAPTIONS, is: yes, say: () => "Captions: leave them out unless asked; the person takes them away" },
  ...under("titles", texty("Titles", "Titles", TITLES, TEXT_STYLES)),
  "titles.seconds": { group: "Titles", roles: TITLES, near: 0.6, say: (v) => `Titles: on screen for about ${sec(v)}` },
  "titles.keep": { group: "Titles", roles: TITLES, is: yes, say: () => "Titles and graphics: use fewer; the person takes most of them away" },
  "music.volume": { group: "Sound", roles: SOUND, near: 0.04, say: (v) => `Music: volume about ${+(+v).toFixed(2)}` },
  "music.fade": { group: "Sound", roles: SOUND, near: 0.6, say: (v) => `Music: fade_out about ${sec(v)}` },
  "music.keep": { group: "Sound", roles: SOUND, is: yes, say: () => "Music: leave it out unless asked; the person takes it away" },
  "effects.volume": { group: "Sound", roles: SOUND, near: 0.12, say: (v) => `Sound effects: volume about ${+(+v).toFixed(2)}` },
  "effects.keep": { group: "Sound", roles: SOUND, is: yes, say: () => "Sound effects: use fewer; the person takes most of them away" },
  "cuts.kind": { group: "Transitions", roles: MOVES, is: oneOf(TRANSITIONS), say: (v) => (v === "none" ? "Transitions: plain cuts, no transitions between shots" : `Transitions: ${v}`) },
  "cuts.seconds": { group: "Transitions", roles: MOVES, near: 0.15, say: (v) => `Transitions: transition_duration about ${sec(v)}` },
  ...Object.fromEntries(REAL.map((t): [string, Topic] => [`cuts.no ${t}`, { group: "Transitions", roles: MOVES, is: yes, say: () => `Transitions: avoid ${t}; the person takes it out` }])),
  punch: { group: "Cutting", roles: [...MOVES, "Lead editor"], near: 0.05, say: (v) => (+v <= 1.005 ? "Punch-ins: none, leave the scale at 1" : `Punch-ins: scale about ${+(+v).toFixed(2)}`) },
  look: { group: "Colour", roles: COLOUR, is: oneOf(LOOK_LIST), say: (v) => (v === "none" ? "Looks: none, natural colour" : `Looks: ${v}`) },
  "look.strength": { group: "Colour", roles: COLOUR, near: 0.15, say: (v) => `Looks: look_strength about ${+(+v).toFixed(2)}` },
  ...Object.fromEntries(LOOK_LIST.filter((l) => l !== "none").map((l): [string, Topic] => [`look.no ${l}`, { group: "Colour", roles: COLOUR, is: yes, say: () => `Looks: avoid ${l}; the person takes it off` }])),
  air: { group: "Cutting", roles: CUT, near: 0.06, say: (v) => `Cuts in speech: leave about ${sec(v)} of air next to the words` },
  pause: { group: "Cutting", roles: CUT, near: 0.2, say: (v) => `Pauses in speech: no longer than about ${sec(v)} (longer_than in remove_pauses)` },
  "broll.seconds": { group: "Cutting", roles: ["Lead editor"], near: 0.8, say: (v) => `B-roll: about ${sec(v)} per shot` },
  "broll.keep": { group: "Cutting", roles: ["Lead editor"], is: yes, say: () => "B-roll: use less; the person takes most of it away" },
};
/** Is this a value that belongs to the topic? Keeps odd text out of prompts, whoever wrote it. */
export const fits = (k: string, v: unknown): v is Value => { const t = Object.hasOwn(TOPICS, k) ? TOPICS[k] : undefined; return !!t && (t.is ? typeof v === "string" && t.is(v) : typeof v === "number" && Number.isFinite(v)); };

/* ---- comparing ---- */
type Kind = "captions" | "titles" | "music" | "effects" | "main" | "broll" | null;
function kindOf(p: Project, c: Clip): Kind {
  if (c.kind === "captions") return "captions";
  if (c.kind === "text" || c.kind === "motion") return "titles";
  const t = p.tracks.find((x) => x.id === c.trackId);
  if (c.kind === "audio") return !t ? null : !t.sync ? "music" : c.link ? null : "effects";
  return c.kind === "video" || c.kind === "image" ? (c.trackId === mainTrack(p) ? "main" : "broll") : null;
}
/** The level of music while someone speaks: its volume, or the lowest point it is ducked to. */
const level = (c: Clip) => (c.keyframes?.volume?.length ? Math.min(...c.keyframes.volume.map((k) => k.v)) : c.volume);
const real = (t?: string) => (t && t !== "none" ? t : "none");
type Found = [k: string, v: Value];
/** What one clip says: as the agents left it, and as it is now. */
function styles(p: Project, kind: Kind, was: Clip, c: Clip): Found[] {
  const out: Found[] = [], num = (k: string, a: number, b: number, least: number) => { if (Math.abs(a - b) >= least) out.push([k, +b.toFixed(4)]); }, word = (k: string, a: unknown, b: unknown) => { if (b !== undefined && a !== b) out.push([k, b as Value]); };
  if (kind === "captions" || kind === "titles") {
    const own = c.kind !== "motion"; // graphics written by agents have their own type inside
    if (own) {
      word(`${kind}.style`, was.textStyle, c.textStyle); word(`${kind}.font`, was.font, c.font); word(`${kind}.animation`, was.animation, c.animation);
      word(`${kind}.upper`, was.uppercase ? "yes" : "no", c.uppercase ? "yes" : "no"); num(`${kind}.size`, ((was.fontSize ?? 0) * was.scale) / p.width, ((c.fontSize ?? 0) * c.scale) / p.width, 0.003);
      num(`${kind}.place`, was.y / p.height, c.y / p.height, 0.015);
    }
    word(`${kind}.colour`, was.color, c.color); word(`${kind}.accent`, was.accent, c.accent);
    if (kind === "captions") num("captions.words", was.wordsPerLine ?? 0, c.wordsPerLine ?? 0, 1); else num("titles.seconds", was.duration / p.fps, c.duration / p.fps, 0.2);
  } else if (kind === "music") { num("music.volume", level(was), level(c), 0.01); num("music.fade", was.fadeOut / p.fps, c.fadeOut / p.fps, 0.15); }
  else if (kind === "effects") num("effects.volume", level(was), level(c), 0.03);
  else if (kind === "main" || kind === "broll") {
    const a = real(was.transition), b = real(c.transition);
    if (a !== b) { out.push(["cuts.kind", b]); if (a !== "none") out.push([`cuts.no ${a}`, "yes"]); if (b !== "none") out.push([`cuts.no ${b}`, "no"]); }
    if (a !== "none" && b !== "none") num("cuts.seconds", (was.transitionFrames ?? 0) / p.fps, (c.transitionFrames ?? 0) / p.fps, 0.04);
    const l = was.look ?? "none", m = c.look ?? "none";
    if (l !== m) { out.push(["look", m]); if (l !== "none") out.push([`look.no ${l}`, "yes"]); if (m !== "none") out.push([`look.no ${m}`, "no"]); }
    if (m !== "none" && (l === m || (c.lookStrength ?? 1) !== 1)) num("look.strength", l === m ? was.lookStrength ?? 1 : -1, c.lookStrength ?? 1, 0.04); // full strength is what a new look starts with, not a choice
    if (kind === "main" && maxScale(was) >= 1 && maxScale(c) >= 1 && maxScale(c) <= 1.8 && (maxScale(was) > 1.005 || maxScale(c) > 1.005)) num("punch", maxScale(was), maxScale(c), 0.015);
    if (kind === "broll") num("broll.seconds", was.duration / p.fps, c.duration / p.fps, 0.25);
  }
  return out;
}
/** Silence left between the words and the start or end of a clip, in seconds; null when the edge is in the middle of sound. */
function airAt(p: Project, c: Clip, edge: "start" | "end"): number | null {
  const s = p.assets.find((a) => a.id === c.assetId)?.silences;
  if (!s || c.kind !== "video" && c.kind !== "audio") return null;
  const t = edge === "start" ? c.srcIn : sourceTime(c, clipEnd(c), p.fps), hit = s.find(([a, b]) => t >= a - 0.005 && t <= b + 0.005);
  return hit ? Math.max(0, edge === "start" ? hit[1] - t : t - hit[0]) / c.speed : null;
}
/** The longest pause in the speech on the main track, in seconds. */
function longestPause(p: Project): number | null {
  const id = mainTrack(p), l = p.clips.filter((c) => c.trackId === id && !c.disabled).sort((a, b) => a.start - b.start);
  let most = -1, run = 0, spoke = false;
  for (const c of l) {
    const s = p.assets.find((a) => a.id === c.assetId)?.silences;
    if (!s || c.kind !== "video") { run = 0; spoke = false; continue; }
    const from = c.srcIn, to = sourceTime(c, clipEnd(c), p.fps);
    let at = from;
    for (const [a, b] of s) {
      if (b <= from || a >= to) continue;
      if (a > at + 0.02) { if (spoke) most = Math.max(most, run); run = 0; spoke = true; }
      run += (Math.min(b, to) - Math.max(a, from)) / c.speed; at = Math.min(b, to);
    }
    if (to > at + 0.02) { if (spoke) most = Math.max(most, run); run = 0; spoke = true; }
  }
  return most < 0 ? null : most;
}
const middle = (l: number[]) => [...l].sort((a, b) => a - b)[Math.floor((l.length - 1) / 2)];
const onlyMoved = (a: Clip, b: Clip) => same({ ...a, start: 0 }, { ...b, start: 0 });

/** Everything the person changed in what the agents made, request by request. `taken`: steps that were undone and can still be redone, in the order they were made.
 *  `whole` lists the requests whose every step was seen (`short`: the oldest steps are missing): for those, what is not reported is not there. */
export function observe(project: Project, steps: TasteStep[], taken: TasteStep[] = [], short = false): { seen: Seen[]; whole: string[] } {
  if (project.still) return { seen: [], whole: [] };
  const s = shapeOf(project), out: Seen[] = [];
  type Mine = { root: string; base: Clip; kind: Kind; p: Project; hand: number };
  const mine = new Map<string, Mine>(), found = new Map<string, { root: string; k: string; v: Value[]; at: number }>(), counts = new Map<string, { made: number; gone: number; at: number }>(), air = new Map<string, { v: number[]; at: number }>();
  const note = (root: string, k: string, v: Value, at: number) => { if (!fits(k, v)) return; const id = `${root} ${k}`, f = found.get(id) ?? { root, k, v: [], at: 0 }; f.v.push(v); f.at = Math.max(f.at, at); found.set(id, f); };
  const settle = (m: Mine, p: Project, c: Clip | undefined) => {
    if (m.kind && m.kind !== "main") { const id = `${m.root} ${m.kind}`, n = counts.get(id) ?? { made: 0, gone: 0, at: 0 }; n.made++; if (!c && m.hand) { n.gone++; n.at = Math.max(n.at, m.hand); } counts.set(id, n); }
    if (!c || !m.hand || m.base === c) return;
    for (const [k, v] of styles(p, m.kind, m.base, c)) note(m.root, k, v, m.hand);
    if (m.kind === "main") for (const e of ["start", "end"] as const) { const a = airAt(m.p, m.base, e), b = airAt(p, c, e); if (b !== null && Math.abs((a ?? 0) - b) >= 1 / p.fps && b < 1.5) { const x = air.get(m.root) ?? { v: [], at: 0 }; x.v.push(+b.toFixed(3)); x.at = Math.max(x.at, m.hand); air.set(m.root, x); } }
  };
  const cut = new Map<string, Project>(), after = new Map<string, { p: Project; hand: number }>(); // how each request left the picture, and what became of it
  let last: string | undefined; // the request that cut the picture last
  for (const x of steps) {
    const was = new Map(x.before.clips.map((c) => [c.id, c])), at = x.at, track1 = mainTrack(x.before);
    // Cutting the picture shortens what lies above it. That says nothing about the titles.
    const next = x.root === undefined ? new Map(x.after.clips.map((c) => [c.id, c])) : null, ripple = !!next && x.before.clips.some((c) => c.trackId === track1 && (next.get(c.id)?.duration ?? 0) < c.duration);
    let main = false;
    for (const c of x.after.clips) {
      const b = was.get(c.id);
      was.delete(c.id);
      if (b === c) continue;
      const m = mine.get(c.id);
      if (x.root === undefined) {
        if (m && ripple && m.kind !== "main" && b) m.base = { ...m.base, duration: m.base.duration + c.duration - b.duration };
        if (m && !(b && onlyMoved(b, c))) m.hand = at;
        continue;
      }
      if (b && onlyMoved(b, c)) continue;
      if (m && m.root !== x.root && b) settle(m, x.before, b);
      const kind = kindOf(x.after, c);
      main ||= kind === "main";
      mine.set(c.id, { root: x.root, base: c, kind, p: x.after, hand: 0 });
    }
    for (const id of was.keys()) { // taken away in this step
      const m = mine.get(id);
      if (x.root !== undefined) { main ||= m?.kind === "main"; mine.delete(id); continue; }
      if (m) { m.hand = at; settle(m, x.after, undefined); mine.delete(id); }
    }
    if (x.root !== undefined && main) { last = x.root; cut.set(x.root, x.after); after.set(x.root, { p: x.after, hand: 0 }); }
    else if (x.root === undefined && last && after.has(last)) after.set(last, { p: x.after, hand: at });
  }
  const now = new Map(project.clips.map((c) => [c.id, c]));
  for (const [id, m] of mine) settle(m, project, now.get(id));
  for (const [root, { p, hand }] of after) { const a = longestPause(cut.get(root)!), b = longestPause(p); if (hand && a !== null && b !== null && Math.abs(a - b) >= 0.12) note(root, "pause", +b.toFixed(2), hand); }
  for (const [root, x] of air) note(root, "air", middle(x.v), x.at);
  for (const [id, n] of counts) { const [root, kind] = id.split(" "); if (n.gone && n.gone * 2 > n.made) note(root, `${kind}.keep`, "no", n.at); }

  const add = (root: string, k: string, v: Value, at: number, w: number) => out.push({ k, s, v, p: project.id, r: root, at, w });
  for (const { root, k, v, at } of found.values()) {
    // Several clips changed after one request are one choice: the usual one.
    if (typeof v[0] === "number") add(root, k, middle(v as number[]), at, 1);
    else { const n = new Map<Value, number>(); for (const x of v) n.set(x, (n.get(x) ?? 0) + 1); add(root, k, [...n].sort((a, b) => b[1] - a[1])[0][0], at, 1); }
  }
  // A request that was undone as a whole. The less it did, the clearer it is what was not liked.
  const left = new Set(steps.map((x) => x.root)), undone = new Map<string, Set<string>>(), when = new Map<string, number>();
  for (const x of taken) {
    if (x.root === undefined || left.has(x.root)) continue;
    const l = undone.get(x.root) ?? new Set<string>(), was = new Map(x.before.clips.map((c) => [c.id, c]));
    undone.set(x.root, l);
    when.set(x.root, x.at);
    for (const c of x.after.clips) {
      const b = was.get(c.id), kind = kindOf(x.after, c);
      if (b === c) continue;
      if (kind === "main" || kind === "broll") { if (real(c.transition) !== real(b?.transition) && real(c.transition) !== "none") l.add(`cuts.no ${c.transition}`); if (c.look && c.look !== "none" && c.look !== b?.look) l.add(`look.no ${c.look}`); }
      if (!b && kind && kind !== "main") l.add(`${kind}.keep`);
      if (!b && kind === "main") l.add("cut");
    }
  }
  for (const [root, l] of undone) for (const k of l) if (Object.hasOwn(TOPICS, k)) add(root, k, k.endsWith(".keep") ? "no" : "yes", when.get(root)!, l.size === 1 ? 1 : 0.5);
  const whole = [...new Set([...steps, ...taken].map((x) => x.root).filter((x) => x !== undefined))].filter((r) => !short || r !== steps[0]?.root);
  return { seen: out, whole };
}

/* ---- from single changes to preferences ---- */
export const FADE = 0.8;
const PER_TOPIC = 30, MOST = 1500;
/** Put new observations in the place of older ones about the same request. */
export function remember(old: Seen[], fresh: Seen[], project: string, whole: string[]): Seen[] {
  const id = (x: Seen) => `${x.p} ${x.r} ${x.s} ${x.k}`, now = new Set(fresh.map(id)), done = new Set(whole), n = new Map<string, number>();
  return [...old.filter((x) => !now.has(id(x)) && !(x.p === project && done.has(x.r))), ...fresh].sort((a, b) => b.at - a.at)
    .filter((x) => { const k = `${x.s} ${x.k}`, c = (n.get(k) ?? 0) + 1; n.set(k, c); return c <= PER_TOPIC; }).slice(0, MOST);
}
export type Pref = { id: string; k: string; s: Shape; v: Value; projects: number; times: number };
/** What was seen often enough, and agreed often enough: in two projects or three separate times. Newer counts more. */
export function preferences(seen: Seen[], gone: Record<string, number> = {}): Pref[] {
  const by = new Map<string, Seen[]>();
  for (const x of seen) { const id = `${x.s}/${x.k}`; if (x.at <= (gone[id] ?? 0) || !fits(x.k, x.v)) continue; by.set(id, [...(by.get(id) ?? []), x]); }
  const out: Pref[] = [];
  for (const [id, l] of by) {
    const list = l.sort((a, b) => b.at - a.at).map((x, i) => ({ ...x, now: x.w * FADE ** i })), t = TOPICS[list[0].k], sum = (xs: typeof list) => xs.reduce((n, x) => n + x.now, 0);
    const close = (a: Value, b: Value) => (t.near ? Math.abs(+a - +b) <= t.near + 1e-9 : a === b);
    // The value most others agree with.
    const best = list.map((c) => ({ c, by: list.filter((x) => close(x.v, c.v)) })).sort((a, b) => sum(b.by) - sum(a.by) || b.c.at - a.c.at)[0];
    const projects = new Set(best.by.map((x) => x.p)).size, times = new Set(best.by.map((x) => `${x.p} ${x.r}`)).size, sure = best.by.reduce((n, x) => n + x.w, 0);
    if (!((projects >= 2 && sure >= 1.5) || (times >= 3 && sure >= 2)) || sum(best.by) < 0.65 * sum(list)) continue;
    if (/\.no /.test(best.c.k) && best.c.v === "no") continue; // putting something in by hand only speaks against avoiding it
    if (/\.keep$/.test(best.c.k) && best.c.v !== "no") continue;
    out.push({ id, k: best.c.k, s: best.c.s, v: t.near ? +(best.by.reduce((n, x) => n + +x.v * x.now, 0) / sum(best.by)).toFixed(3) : best.c.v, projects, times });
  }
  const has = (s: Shape, k: string, v?: Value) => out.some((x) => x.s === s && x.k === k && (v === undefined || x.v === v));
  return out.filter((x) => !(/^cuts\.(no |seconds)/.test(x.k) && has(x.s, "cuts.kind", "none")) && !(/^look\.(no |strength)/.test(x.k) && has(x.s, "look", "none"))) // already said by "none"
    .sort((a, b) => Object.keys(TOPICS).indexOf(a.k) - Object.keys(TOPICS).indexOf(b.k));
}
/** Which preferences an agent needs. A lead also covers the parts nobody on the crew has. */
export function forRole<T extends { k: string }>(prefs: T[], role: string, helpers: string[], crew: boolean): T[] {
  return prefs.filter(({ k }) => { const r = TOPICS[k].roles as string[]; return r.includes(role) || (!SPECIALISTS.has(role) && (!crew || !r.some((x) => helpers.includes(x)))); });
}
const SPECIALISTS = new Set(["Colourist", "Motion designer", "Sound designer", "Caption artist", "Effects artist", "Callout designer", "Continuity checker"]);
