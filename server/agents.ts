// Each prompt starts an AI program (see engines.ts) that edits the live timeline
// through the tools in mcp.ts. Several can work at once; edits land one at a time.
import { brandNote } from "./brands.ts";
import { type Agents, CREW, MEMES, FIRST_EDIT, MOST_AGENTS, autoBrief, leadBrief, pickCrew, specialistBrief } from "../shared/crew.ts";
import { type ShortsWish, wantsShorts } from "../shared/shorts.ts";
import { CURSOR_COLORS } from "../shared/cursor.ts";
import { uid } from "../shared/model.ts";
import { EditError, type Op } from "../shared/ops.ts";
import { dir, emit, getProject } from "./store.ts";
import { compilePartial, partialArgs } from "./motion.ts";
import { type Happening, type Live, engines, helperModel, launch } from "./engines.ts";
import { type EngineId, settings } from "./settings.ts";
import { STILL, SYSTEM, TRANSLATOR } from "./prompt.ts";
import { templateNote } from "./templates.ts";
import { readSafe, replaceFile } from "./safe.ts";
import { tasteNote } from "./taste.ts";

export type RunEvent = { kind: "text"; text: string } | { kind: "tool"; id: string; label: string; status: "running" | "ok" | "error"; detail?: string };
export type Run = {
  id: string; projectId: string; parentId?: string; role: string; name: string; slot: number; prompt: string; model: string; engine?: EngineId;
  status: "running" | "done" | "error" | "stopped"; error?: string; events: RunEvent[]; edits: number;
  crew?: boolean; // part of a crew: the lead, or (with parentId) one of its specialists
  mayHire?: boolean; // Auto: may bring in specialists
  templates?: string[]; // styles in force for this request
  shorts?: ShortsWish; // this run looks for shorts, with the choices of the person
  interrupted?: boolean; // the editor was closed or killed while it worked
  context?: string; // what was selected when it was asked
  continues?: string; // the stopped run this one goes on with
  home?: string; // working on a copy: the project it is for, where the person sees it
  steps?: { label: string; ops: Op[]; at: number }[]; taken?: boolean; // its changes, to choose from
  guest?: string; // a program of the person's own that came in from outside
  startedAt: number; endedAt?: number; sessionId?: string;
};

const MAX_RUNNING = 16;
const runs = new Map<string, Run>();
const procs = new Map<string, Live>();
const tokens = new Map<string, string>(); // token -> run id
const loaded = new Map<string, Promise<void>>();

export const runForToken = (t: string) => runs.get(tokens.get(t) ?? "");

export async function listRuns(pid: string) {
  let load = loaded.get(pid);
  if (!load) loaded.set(pid, (load = (async () => {
    const old = (await readSafe<Run[]>(dir(pid, "runs.json"), Array.isArray)).value ?? [];
    // Still marked as running: the editor went away under it.
    for (const r of old) if (!runs.has(r.id)) runs.set(r.id, r.status === "running" ? { ...r, status: "stopped", interrupted: true, events: r.events.map((e) => (e.kind === "tool" && e.status === "running" ? { ...e, status: "error" as const } : e)) } : r);
  })().catch((e) => { loaded.delete(pid); throw e; })));
  await load;
  return [...runs.values()].filter((r) => (r.home ?? r.projectId) === pid || r.projectId === pid).sort((a, b) => a.startedAt - b.startedAt);
}
const finished = new Set<(r: Run) => void>();
/** Told about every run that ends, however it ended. */
export const onFinished = (f: (r: Run) => void) => void finished.add(f);
export const family = (id: string) => new Set([id, ...[...runs.values()].filter((r) => r.parentId === id).map((r) => r.id)]);

const pending = new Map<string, NodeJS.Timeout>();
const writing = new Map<string, NodeJS.Timeout>();
function changed(r: Run) {
  // Written down while it works too, so a crash does not take the request with it.
  const pid = r.home ?? r.projectId;
  if (!writing.has(pid)) writing.set(pid, setTimeout(() => { writing.delete(pid); void persist(pid).catch(() => {}); }, 1000));
  if (pending.has(r.id)) return;
  pending.set(r.id, setTimeout(() => { pending.delete(r.id); emit(pid, { type: "run", run: r }); }, 140));
}
export function patchRun(id: string, patch: Partial<Run>) { const r = runs.get(id); if (r) { Object.assign(r, patch); changed(r); } }
/** Somebody's own AI program at work through the connection for outside programs. */
export function guestRun(pid: string, name: string): Run {
  const had = [...runs.values()].find((r) => r.guest === name && r.projectId === pid && r.status === "running");
  if (had) return had;
  const busy = [...runs.values()].filter((r) => r.projectId === pid && r.status === "running"), slot = CURSOR_COLORS.map((_, i) => i).find((n) => !busy.some((r) => r.slot === n)) ?? 0;
  const run: Run = { id: uid("r"), projectId: pid, role: "Editor", name, guest: name, slot, prompt: `${name} is editing from outside`, model: "", status: "running", events: [], edits: 0, startedAt: Date.now() };
  runs.set(run.id, run);
  changed(run);
  return run;
}
/** Write down what an outside program does, as for our own agents. */
export function guestDid(run: Run, id: string, name: string, input: unknown, status: "running" | "ok" | "error", detail?: string) {
  const had = run.events.find((e) => e.kind === "tool" && e.id === id) as Extract<RunEvent, { kind: "tool" }> | undefined;
  if (had) Object.assign(had, { status, detail }); else run.events.push({ kind: "tool", id, label: toolLabel(name, input ?? {}), status });
  if (run.events.length > 400) run.events.splice(0, 100);
  changed(run);
}
export function endGuest(run: Run) { if (run.status !== "running") return; run.status = "done"; run.endedAt = Date.now(); changed(run); finished.forEach((f) => f(run)); }
const persist = async (pid: string) => replaceFile(dir(pid, "runs.json"), JSON.stringify((await listRuns(pid)).slice(-60)), { keep: true });

const toolLabel = (name: string, input: any): string => {
  switch (name.replace(/^mcp__editor__/, "")) {
    case "get_timeline": return "Reading the timeline";
    case "get_transcript": return "Reading the transcript";
    case "transcribe": return "Transcribing " + (input.media ?? "");
    case "get_audio": return "Measuring pauses and beats";
    case "view_source": return input.times ? `Watching footage (${input.times.length} frames)` : "Watching footage";
    case "view_timeline": return input.times ? `Checking ${input.times.length} finished frames` : "Checking finished frames";
    case "get_phrases_to_translate": return "Reading what is said";
    case "save_translations": return input.phrases ? `Translating ${input.phrases.length} phrases` : "Translating";
    case "list_voices": return "Looking for a voice";
    case "dub_voice": return "Speaking the dub";
    case "view_mark": return "Looking at a marked place";
    case "finish_marks": return "Ticking off marked changes";
    case "add_graphic": return input.clip ? "Setting up a graphic" : `Adding ${input.name ?? "a graphic"}`;
    case "auto_grade": return "Balancing colour";
    case "fit_music": return input.parts ? "Listening to the song" : "Fitting the music";
    case "search_graphics": return input.query ? `Looking for a graphic: ${input.query}` : "Looking through graphics";
    case "auto_colour": return input.like ? "Matching colour" : "Balancing colour";
    case "track_object": return `Following ${input.name ?? "an object"}`;
    case "find_footage": return input.query ? `Searching footage: ${input.query}` : "Searching footage";
    case "voice_over": return "Speaking a voice-over";
    case "plan_shots": return "Planning shots";
    case "use_font": return `Getting the font ${input.name ?? ""}`;
    case "make_media": return `Making ${input.kind ?? "media"}`;
    case "export_video": return "Exporting";
    case "check_edit": return "Checking the edit for mistakes";
    case "follow_person": return "Keeping the person in frame";
    case "read_talk": return "Reading what is said";
    case "make_shorts": return input.shorts?.length ? `Cutting ${input.shorts.length} short${input.shorts.length > 1 ? "s" : ""}` : "Cutting shorts";
    case "build_cut": return input.segments ? `Cutting ${input.segments.length} segments` : "Planning the cut";
    case "clean_speech": return input.apply?.length ? "Cleaning up speech" : "Looking for fillers and repeats";
    case "speakers": return ({ rename: "Naming a speaker", assign: "Correcting who speaks", cameras: "Switching to who speaks" } as Record<string, string>)[input.action] ?? "Finding who is speaking";
    case "remove_pauses": return "Removing pauses";
    case "edit_timeline": return input.summary ?? "Editing";
    case "add_motion_graphic": return input.summary ?? "Building a graphic";
    case "generate_image": return "Making a picture";
    case "remove_background": return "Cutting out the subject";
    case "get_story": return "Watching the video";
    case "grab_frame": return input.at !== undefined ? `Taking the frame at ${input.at}s` : "Taking a frame";
    case "search_stock": return input.query ? `Looking for B-roll: ${input.query}` : "Looking for B-roll";
    case "add_stock": return "Adding B-roll";
    case "cut_ready": return "Cut is final, crew can start";
    case "wait_for_cut": return "Waiting for the final cut";
    case "collect_sound": return "Collecting a sound";
    case "test_grade": return `Testing ${input.look ?? "a grade"}`;
    case "study_reference": return "Studying the reference";
    case "read_template": return input.template ? `Reading the ${String(input.template).replace(/[-_]/g, " ")} template` : "Reading the template";
    case "add_kit_item": return input.item ? `Adding ${String(input.item).split("/").at(-1)!.replace(/\.\w+$/, "").replace(/[-_]/g, " ")}` : "Adding a template extra";
    case "search_sounds": return input.query ? `Searching sounds: ${input.query}` : "Searching sounds";
    case "add_sound": return "Adding a sound effect";
    case "process_media": return input.effect ? `Processing: ${input.effect}` : "Processing media";
    case "auto_edit": return input.action ? `Auto edit: ${input.action}` : "Auto edit";
    case "list_saved": return "Looking through saved items";
    case "add_saved": return "Adding a saved item";
    case "add_element": return `Adding ${input.name ?? "an element"}`;
    case "spawn_agent": return `Starting ${input.role ?? "an agent"}`;
    case "wait_for_agents": return "Waiting for the other agents";
    default: return name;
  }
};

export async function startRun(o: { projectId: string; prompt: string; role?: string; parentId?: string; model?: string; context?: string; crew?: boolean; agents?: Agents; size?: number; engine?: EngineId; templates?: { ids: string[]; note: string }; continues?: string; shorts?: ShortsWish; home?: string; says?: string; team?: { role: string; prompt: string }[]; beside?: { role: string; prompt: string }[] }): Promise<Run> {
  const home = o.home ?? o.projectId;
  const project = await getProject(o.projectId);
  const before = await listRuns(home);
  // Auto: a full crew for the first edit; after that one lead, who calls in help when a request deserves it.
  const auto = !o.parentId && (o.agents ?? "auto") === "auto", first = !wantsShorts(o.prompt) && !project.clips.some((c) => c.kind === "video" || c.kind === "image") && project.assets.some((a) => !a.role);
  const size = o.parentId ? o.size ?? 1 : auto ? (first ? FIRST_EDIT : 1) : Math.max(1, Math.min(MOST_AGENTS, Math.round(Number(o.agents)) || 1));
  const crew = o.parentId ? !!o.crew : o.team ? true : size > 1, team = crew && !o.parentId, helpers = o.team ? CREW.filter((c) => o.team!.some((t) => t.role === c.role)) : team ? pickCrew(size, o.prompt) : [], working = before.filter((r) => r.status === "running").length;
  if (working + size * +!o.parentId > MAX_RUNNING) throw new EditError(`${working} agents are already working. Wait for them to finish, stop one, or choose fewer agents.`);
  const engine: EngineId = o.engine ?? (await settings()).engine ?? "claude", info = (await engines()).find((e) => e.id === engine)!;
  if (!o.parentId && !info.ready) throw new EditError(`${info.name} is not ready: ${info.note}. You can choose another AI in Settings.`);
  const model = o.model || (await settings()).models[engine] || info.def;
  // Name and colour of the live cursor: the first ones not in use right now.
  const busy = before.filter((r) => r.status === "running");
  const slot = CURSOR_COLORS.map((_, i) => i).find((n) => !busy.some((r) => r.slot === n)) ?? 0;
  const base = o.role ?? (team ? "Lead editor" : project.still ? "Thumbnail designer" : "Editor"), meme = MEMES[base]?.[0] ?? base;
  let name = meme;
  for (let n = 2; busy.some((r) => r.name === name); n++) name = `${meme} ${n}`;
  const style = o.templates ?? (await templateNote(project, o.prompt));
  const brand = base === "Translator" ? "" : await brandNote(project);
  const taste = base === "Translator" ? "" : await tasteNote(project, base, helpers.map((c) => c.role), crew);
  const run: Run = { id: uid("r"), name, slot, projectId: o.projectId, parentId: o.parentId, role: base, ...(o.home ? { home: o.home, steps: [] } : {}), ...(crew ? { crew: true } : {}), ...(auto && !crew ? { mayHire: true } : {}), prompt: o.says ?? o.prompt, model, engine, ...(style.ids.length ? { templates: style.ids } : {}), ...(o.context && !o.parentId ? { context: o.context.slice(0, 2000) } : {}), ...(o.shorts ? { shorts: o.shorts } : {}), ...(o.continues ? { continues: o.continues } : {}), status: "running", events: [], edits: 0, startedAt: Date.now() };
  runs.set(run.id, run);
  if (!o.parentId) void persist(home).catch(() => {});
  const token = crypto.randomUUID();
  tokens.set(token, run.id);

  // Continue the conversation, unless another prompt is still using it.
  const mains = before.filter((r) => !r.parentId && r.role !== "Translator" && r.sessionId && (r.engine ?? "claude") === engine);
  const last = mains.at(-1);
  const alone = run.role === "Translator"; // a small job of its own, outside the editing conversation
  const resume = !o.parentId && !alone && last && last.status !== "running" && last.status !== "error" ? last.sessionId : undefined;

  const prompt = [
    o.crew ? "" : o.parentId ? `You are the ${run.role} on a team.${CREW.find((c) => c.role === run.role) ? ` Your part is ${CREW.find((c) => c.role === run.role)!.area}` : ""} The lead's brief follows. Do only this part, then report in one or two sentences.` : "",
    `Project "${project.name}", ${project.width}x${project.height} at ${project.fps}fps.`, o.context ?? "", ...(style.note ? [style.note] : []), ...(brand ? [brand] : []), ...(taste ? [taste] : []), "",
    team ? `${leadBrief(helpers.map((c) => c.role))}\n\nThe person asked for:\n${o.prompt}` : o.crew ? specialistBrief(run.role, o.prompt, size) : run.mayHire ? `${autoBrief}\n\nThe person asked for:\n${o.prompt}` : o.prompt,
  ].filter((x, i, l) => x || (i > 1 && i === l.length - 2)).join("\n");

  let drawing: { json: string; at: number; js: string } | null = null;
  const draw = async (last: boolean) => {
    if (!drawing || (!last && Date.now() - drawing.at < 160)) return;
    drawing.at = Date.now();
    const a = partialArgs(drawing.json), code = String(a.code ?? "");
    if (typeof a.at !== "number" || typeof a.duration !== "number") return;
    const p = await getProject(o.projectId), fps = p.fps, js = compilePartial(code);
    if (js && drawing) drawing.js = js;
    emit(o.projectId, { type: "draft", runId: run.id, draft: { id: "draft_" + run.id, kind: "motion", name: String(a.name ?? "Graphic"), trackId: typeof a.track === "string" ? a.track : "V3", start: Math.round(a.at * fps), duration: Math.max(1, Math.round(a.duration * fps)),
      srcIn: 0, speed: 1, volume: 1, fadeIn: 0, fadeOut: 0, x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, fit: "cover", compiled: drawing?.js || undefined }, tail: code.split("\n").slice(-7).join("\n"), lines: code.split("\n").length, replaces: typeof a.replace === "string" ? a.replace : undefined });
  };
  const drawn = () => { if (drawing) { drawing = null; emit(o.projectId, { type: "draft", runId: run.id, draft: null }); } };
  let live: Extract<RunEvent, { kind: "text" }> | null = null;
  const tool = (id: string) => run.events.find((x) => x.kind === "tool" && x.id === id) as Extract<RunEvent, { kind: "tool" }> | undefined;
  const on = (h: Happening) => {
    if (h.type === "session") { run.sessionId = h.id; return; }
    if (h.type === "text") {
      if (h.fresh || !live) run.events.push((live = { kind: "text", text: "" }));
      live.text += h.delta;
    } else if (h.type === "tool") {
      live = null;
      const name = h.name.replace(/^mcp__editor__/, ""), label = toolLabel(name, h.input ?? {}), had = tool(h.id);
      if (name === "add_motion_graphic") {
        if (!drawing) drawing = { json: "", at: 0, js: "" };
        // programs that hand over the finished code at once still get their graphic shown before it is placed
        if (h.input && !drawing.json) { drawing.json = JSON.stringify(h.input); void draw(true).catch(() => {}); }
        else if (h.input) void draw(true).catch(() => {});
      }
      if (had) had.label = label; else run.events.push({ kind: "tool", id: h.id, label, status: "running" });
    } else if (h.type === "json") {
      if (!drawing || !/graphic|Drawing|Building/i.test(tool(h.id)?.label ?? "")) return;
      drawing.json += h.delta;
      void draw(false).catch(() => {});
      return;
    } else {
      const ev = tool(h.id);
      if (!ev) return;
      drawn();
      ev.status = h.error ? "error" : "ok";
      if (h.error) ev.detail = h.error;
    }
    changed(run);
  };
  const finish = (error?: string) => {
    if (!procs.delete(run.id)) return;
    tokens.delete(token);
    drawn();
    run.endedAt = Date.now();
    if (run.status === "running") { run.status = error === undefined ? "done" : "error"; if (error !== undefined) run.error = error.slice(0, 600) || `${info.name} stopped unexpectedly`; }
    run.events = run.events.filter((e) => e.kind === "tool" || e.text.trim());
    for (const e of run.events) if (e.kind === "tool" && e.status === "running") e.status = "error";
    cuts.get(run.id)?.done();
    // A finished lead does not cut its crew off; a failed or stopped one does.
    if (run.status !== "done") for (const id of family(run.id)) if (id !== run.id) stopRun(id);
    changed(run);
    void persist(run.home ?? run.projectId).catch(() => {});
    finished.forEach((f) => f(run));
  };
  procs.set(run.id, { stop: () => {}, done: Promise.resolve() });
  try {
    const job = await launch(engine, { id: run.id, system: alone ? TRANSLATOR : project.still ? SYSTEM + STILL : SYSTEM, prompt, url: `http://127.0.0.1:${process.env.EDITOR_PORT}/mcp/${token}`, model, resume, on });
    procs.set(run.id, job);
    job.done.then(() => finish(), (e: Error) => finish(e.message));
    if (run.status !== "running") job.stop(); // stopped while it was starting
  } catch (e) { finish((e as Error).message); if (!o.parentId) throw e; return run; }
  changed(run);
  if (team) {
    let done = () => {};
    const ready = new Promise<void>((ok) => (done = ok));
    cuts.set(run.id, { ready, done, note: "", final: false });
    for (const c of helpers) await startRun({ projectId: o.projectId, prompt: o.team?.find((t) => t.role === c.role)?.prompt ?? o.prompt, says: o.team ? o.says : undefined, role: c.role, parentId: run.id, crew: true, size, engine, model: helperModel(engine, model), context: o.context, templates: style })
      .catch((e) => console.error(`${c.role} could not start:`, e.message));
  }
  for (const b of o.beside ?? []) await startRun({ projectId: o.projectId, prompt: b.prompt, says: o.says, role: b.role, parentId: run.id, engine, model: helperModel(engine, model), context: o.context, templates: style }).catch((e) => console.error(`${b.role} could not start:`, e.message));
  return run;
}

// The lead's cut has to be final before anyone places something against it.
const cuts = new Map<string, { ready: Promise<void>; done: () => void; note: string; final: boolean }>();
export function cutReady(lead: string, note: string) {
  const c = cuts.get(lead);
  if (c) { c.note = note; c.final = true; c.done(); }
}
/** May this agent change the timeline yet? */
export const cutIsFinal = (r: Run) => !r.crew || !r.parentId || (cuts.get(r.parentId)?.final ?? true) || runs.get(r.parentId)?.status !== "running";
export async function waitForCut(r: Run, ms: number): Promise<{ ready: boolean; note: string }> {
  const c = r.parentId ? cuts.get(r.parentId) : undefined;
  if (c) await Promise.race([c.ready, new Promise((ok) => setTimeout(ok, ms))]);
  return { ready: cutIsFinal(r), note: c?.note ?? "" };
}

export function stopRun(id: string) {
  const r = runs.get(id), c = procs.get(id);
  for (const k of family(id)) if (k !== id) stopRun(k); // also when the lead itself has already finished
  if (!r || !c || r.status !== "running") return;
  r.status = "stopped";
  c.stop();
  changed(r);
}
export const stopAll = () => [...procs.keys()].forEach(stopRun);
/** The editor is closing: what is still working can be continued next time. */
export async function closeRuns() {
  const live = [...runs.values()].filter((r) => r.status === "running");
  for (const r of live) r.interrupted = true;
  stopAll();
  await Promise.all([...new Set(live.map((r) => r.projectId))].map((pid) => persist(pid).catch(() => {})));
}
/** Give a request that was cut off to a new agent, which goes on from what is already on the timeline. */
export async function continueRun(pid: string, id: string): Promise<Run> {
  const all = await listRuns(pid), r = all.find((x) => x.id === id && !x.parentId);
  if (!r || (r.status !== "stopped" && r.status !== "error")) throw new EditError("There is nothing to continue");
  // Translating and looking for shorts are jobs of their own: they start over as what they were, and skip what is done.
  if (r.role === "Translator") return startRun({ projectId: pid, prompt: r.prompt, agents: 1, role: r.role, model: r.model, continues: r.id });
  if (r.shorts) return startRun({ projectId: pid, prompt: r.prompt, agents: 1, shorts: r.shorts, continues: r.id });
  const team = all.filter((x) => x.id === id || x.parentId === id), edits = team.reduce((n, x) => n + x.edits, 0);
  const steps = team.flatMap((x) => x.events.flatMap((e) => (e.kind === "tool" && e.status === "ok" ? [e.label] : []))).slice(-10);
  const note = `The request below was started before and cut off ${r.interrupted ? "when the editor closed" : "before it was finished"}, after ${edits} edit${edits === 1 ? "" : "s"}. That work is on the timeline, except for what the person changed or took back since.${steps.length ? ` Its last steps were: ${steps.join("; ")}.` : ""} Start with get_timeline, see what is already done, and do only what is still missing.`;
  return startRun({ projectId: pid, prompt: r.prompt, context: [r.context?.replace(/\n?The request below was started before[^\n]*/, "") ?? "", note].filter(Boolean).join("\n"), agents: r.crew || r.mayHire ? "auto" : 1, continues: r.id });
}

export async function waitForChildren(parent: string, ms: number): Promise<string> {
  const kids = () => [...runs.values()].filter((r) => r.parentId === parent);
  const until = Date.now() + ms;
  while (Date.now() < until && kids().some((r) => r.status === "running")) await new Promise((r) => setTimeout(r, 300));
  return kids().map((r) => {
    const say = r.events.filter((e) => e.kind === "text").at(-1);
    return `${r.role} (${r.id}): ${r.status === "running" ? "still working" : `${r.status}, ${r.edits} edits. ${r.error ?? (say as any)?.text ?? ""}`}`;
  }).join("\n\n") || "You have not started any agents.";
}
