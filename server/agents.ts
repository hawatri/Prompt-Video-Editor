// Each prompt starts a headless Claude Code process that edits the live timeline
// through the tools in mcp.ts. Several can work at once; edits land one at a time.
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import { type Agents, CREW, FIRST_EDIT, MOST_AGENTS, autoBrief, leadBrief, pickCrew, specialistBrief } from "../shared/crew.ts";
import { CURSOR_COLORS } from "../shared/cursor.ts";
import { uid } from "../shared/model.ts";
import { EditError } from "../shared/ops.ts";
import { ROOT, dir, emit, getProject } from "./store.ts";
import { compilePartial, partialArgs } from "./motion.ts";
import { SYSTEM } from "./prompt.ts";

export type RunEvent = { kind: "text"; text: string } | { kind: "tool"; id: string; label: string; status: "running" | "ok" | "error"; detail?: string };
export type Run = {
  id: string; projectId: string; parentId?: string; role: string; name: string; slot: number; prompt: string; model: string;
  status: "running" | "done" | "error" | "stopped"; error?: string; events: RunEvent[]; edits: number;
  crew?: boolean; // part of a crew: the lead, or (with parentId) one of its specialists
  mayHire?: boolean; // Auto: may bring in specialists
  startedAt: number; endedAt?: number; sessionId?: string;
};
export const MODELS = ["opus", "sonnet", "haiku"];

const MAX_RUNNING = 16;
const runs = new Map<string, Run>();
const procs = new Map<string, ChildProcess>();
const tokens = new Map<string, string>(); // token -> run id
const loaded = new Set<string>();
const WORK = path.join(ROOT, ".cache", "agents");

export const runForToken = (t: string) => runs.get(tokens.get(t) ?? "");

export async function listRuns(pid: string) {
  if (!loaded.has(pid)) {
    loaded.add(pid);
    const old: Run[] = await readFile(dir(pid, "runs.json"), "utf8").then(JSON.parse, () => []);
    for (const r of old) if (!runs.has(r.id)) runs.set(r.id, r.status === "running" ? { ...r, status: "stopped" } : r);
  }
  return [...runs.values()].filter((r) => r.projectId === pid).sort((a, b) => a.startedAt - b.startedAt);
}
export const family = (id: string) => new Set([id, ...[...runs.values()].filter((r) => r.parentId === id).map((r) => r.id)]);

const pending = new Map<string, NodeJS.Timeout>();
function changed(r: Run) {
  if (pending.has(r.id)) return;
  pending.set(r.id, setTimeout(() => { pending.delete(r.id); emit(r.projectId, { type: "run", run: r }); }, 140));
}
const persist = async (pid: string) => writeFile(dir(pid, "runs.json"), JSON.stringify((await listRuns(pid)).slice(-60)));

/** Specialists run on the faster model; the lead keeps the one that was chosen. */
export const helperModel = (m: string) => (m === "opus" ? "sonnet" : m);

let exe: string | undefined;
function claudeExe(): string {
  if (exe) return exe;
  if (process.env.CLAUDE_BIN) return (exe = process.env.CLAUDE_BIN);
  let found: string[] = [];
  try {
    found = execFileSync(process.platform === "win32" ? "where.exe" : "which", ["claude"], { encoding: "utf8" }).split(/\r?\n/).filter(Boolean);
  } catch { /* handled below */ }
  for (const f of found) {
    // npm installs a .cmd shim on Windows; run the program behind it so no shell is involved
    const real = path.join(path.dirname(f), "node_modules", "@anthropic-ai", "claude-code", "bin", "claude.exe");
    if (existsSync(real)) return (exe = real);
    if (process.platform !== "win32" || f.toLowerCase().endsWith(".exe")) return (exe = f);
  }
  throw new EditError("Claude Code was not found. Install it, run `claude` once to sign in, then restart the editor.");
}

const toolLabel = (name: string, input: any): string => {
  switch (name.replace(/^mcp__editor__/, "")) {
    case "get_timeline": return "Reading the timeline";
    case "get_transcript": return "Reading the transcript";
    case "transcribe": return "Transcribing " + (input.media ?? "");
    case "get_audio": return "Measuring pauses and beats";
    case "view_source": return input.times ? `Watching footage (${input.times.length} frames)` : "Watching footage";
    case "view_timeline": return input.times ? `Checking ${input.times.length} finished frames` : "Checking finished frames";
    case "build_cut": return input.segments ? `Cutting ${input.segments.length} segments` : "Planning the cut";
    case "remove_pauses": return "Removing pauses";
    case "edit_timeline": return input.summary ?? "Editing";
    case "add_motion_graphic": return input.summary ?? "Building a graphic";
    case "cut_ready": return "Cut is final, crew can start";
    case "wait_for_cut": return "Waiting for the final cut";
    case "collect_sound": return "Collecting a sound";
    case "test_grade": return `Testing ${input.look ?? "a grade"}`;
    case "study_reference": return "Studying the reference";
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

export async function startRun(o: { projectId: string; prompt: string; role?: string; parentId?: string; model?: string; context?: string; crew?: boolean; agents?: Agents; size?: number }): Promise<Run> {
  const project = await getProject(o.projectId);
  const before = await listRuns(o.projectId);
  // Auto: a full crew for the first edit; after that one lead, who calls in help when a request deserves it.
  const auto = !o.parentId && (o.agents ?? "auto") === "auto", first = !project.clips.some((c) => c.kind === "video" || c.kind === "image") && project.assets.some((a) => !a.role);
  const size = o.parentId ? o.size ?? 1 : auto ? (first ? FIRST_EDIT : 1) : Math.max(1, Math.min(MOST_AGENTS, Math.round(Number(o.agents)) || 1));
  const crew = o.parentId ? !!o.crew : size > 1, team = crew && !o.parentId, helpers = team ? pickCrew(size, o.prompt) : [], working = before.filter((r) => r.status === "running").length;
  if (working + size * +!o.parentId > MAX_RUNNING) throw new EditError(`${working} agents are already working. Wait for them to finish, stop one, or choose fewer agents.`);
  const model = MODELS.includes(o.model ?? "") ? o.model! : "opus";
  // Name and colour of the live cursor: the first ones not in use right now.
  const busy = before.filter((r) => r.status === "running");
  const slot = CURSOR_COLORS.map((_, i) => i).find((n) => !busy.some((r) => r.slot === n)) ?? 0;
  const base = o.role ?? (team ? "Lead editor" : "Editor");
  let name = base;
  for (let n = 2; busy.some((r) => r.name === name); n++) name = `${base} ${n}`;
  const run: Run = { id: uid("r"), name, slot, projectId: o.projectId, parentId: o.parentId, role: base, ...(crew ? { crew: true } : {}), ...(auto && !crew ? { mayHire: true } : {}), prompt: o.prompt, model, status: "running", events: [], edits: 0, startedAt: Date.now() };
  const bin = claudeExe();
  await mkdir(WORK, { recursive: true });
  runs.set(run.id, run);
  const token = crypto.randomUUID();
  tokens.set(token, run.id);
  const config = path.join(WORK, run.id + ".json"), system = path.join(WORK, "system.md");
  await writeFile(config, JSON.stringify({ mcpServers: { editor: { type: "http", url: `http://127.0.0.1:${process.env.EDITOR_PORT}/mcp/${token}` } } }));
  await writeFile(system, SYSTEM);

  // Continue the conversation, unless another prompt is still using it.
  const mains = before.filter((r) => !r.parentId && r.sessionId);
  const last = mains.at(-1);
  const resume = !o.parentId && last && last.status !== "running" && last.status !== "error" ? last.sessionId : undefined;

  const args = ["-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--model", model,
    "--system-prompt-file", system, "--system-prompt-snapshot", "off", // continued chats follow the current guidance, not the one they began with
    "--tools", "", "--allowedTools", "mcp__editor", "--mcp-config", config, "--strict-mcp-config",
    "--setting-sources", "", "--disable-slash-commands", ...(resume ? ["--resume", resume] : [])];
  const env: NodeJS.ProcessEnv = { ...process.env, MCP_TOOL_TIMEOUT: "1800000", MCP_TIMEOUT: "30000" };
  delete env.CLAUDECODE;
  delete env.CLAUDE_CODE_ENTRYPOINT;
  const child = spawn(bin, args, { cwd: WORK, env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  procs.set(run.id, child);
  child.stdin.on("error", () => {});
  child.stdin.end([
    o.crew ? "" : o.parentId ? `You are the ${run.role} on a team.${CREW.find((c) => c.role === run.role) ? ` Your part is ${CREW.find((c) => c.role === run.role)!.area}` : ""} The lead's brief follows. Do only this part, then report in one or two sentences.` : "",
    `Project "${project.name}", ${project.width}x${project.height} at ${project.fps}fps.`, o.context ?? "", "",
    team ? `${leadBrief(helpers.map((c) => c.role))}\n\nThe person asked for:\n${o.prompt}` : o.crew ? specialistBrief(run.role, o.prompt, size) : run.mayHire ? `${autoBrief}\n\nThe person asked for:\n${o.prompt}` : o.prompt,
  ].filter((x, i) => x || i === 3).join("\n"));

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
  let err = "", live: Extract<RunEvent, { kind: "text" }> | null = null, result: any;
  child.stderr.on("data", (d) => (err = (err + d).slice(-2000)));
  createInterface({ input: child.stdout }).on("line", (line) => {
    let m: any;
    try { m = JSON.parse(line); } catch { return; }
    if (m.session_id) run.sessionId = m.session_id;
    if (m.type === "stream_event") {
      const e = m.event;
      if (e.type === "content_block_start") drawing = e.content_block.type === "tool_use" && /add_motion_graphic$/.test(e.content_block.name) ? { json: "", at: 0, js: "" } : drawing;
      if (e.type === "content_block_delta" && e.delta.type === "input_json_delta" && drawing) { drawing.json += e.delta.partial_json; void draw(false).catch(() => {}); return; }
      if (e.type === "content_block_stop" && drawing?.json) void draw(true).catch(() => {});
      if (e.type === "content_block_start" && e.content_block.type === "text") run.events.push((live = { kind: "text", text: "" }));
      else if (e.type === "content_block_delta" && e.delta.type === "text_delta" && live) live.text += e.delta.text;
      else if (e.type === "content_block_start" && e.content_block.type === "tool_use")
        run.events.push({ kind: "tool", id: e.content_block.id, label: toolLabel(e.content_block.name, {}), status: "running" });
      else return;
    } else if (m.type === "assistant") {
      for (const b of m.message.content) if (b.type === "tool_use") {
        const label = toolLabel(b.name, b.input ?? {});
        const ev = run.events.find((x) => x.kind === "tool" && x.id === b.id) as any;
        if (ev) ev.label = label;
        else run.events.push({ kind: "tool", id: b.id, label, status: "running" });
      }
    } else if (m.type === "user" && Array.isArray(m.message?.content)) {
      for (const b of m.message.content) if (b.type === "tool_result") {
        const ev = run.events.find((x) => x.kind === "tool" && x.id === b.tool_use_id) as any;
        if (ev) {
          if (/graphic|title|badge|build|anim/i.test(ev.label) || drawing) drawn();
          ev.status = b.is_error ? "error" : "ok";
          if (b.is_error) ev.detail = (typeof b.content === "string" ? b.content : b.content?.map((c: any) => c.text ?? "").join(" ") ?? "").slice(0, 400);
        }
      }
    } else if (m.type === "result") result = m;
    else return;
    changed(run);
  });
  const finish = (code: number | null, spawnError?: string) => {
    if (!procs.delete(run.id)) return;
    tokens.delete(token);
    drawn();
    run.endedAt = Date.now();
    if (run.status === "running") {
      if (result && !result.is_error) run.status = "done";
      else {
        run.status = "error";
        run.error = spawnError ?? (result?.result || err.trim() || `Claude exited with code ${code}`);
      }
    }
    run.events = run.events.filter((e) => e.kind === "tool" || e.text.trim());
    for (const e of run.events) if (e.kind === "tool" && e.status === "running") e.status = "error";
    cuts.get(run.id)?.done();
    // A finished lead does not cut its crew off; a failed or stopped one does.
    if (run.status !== "done") for (const id of family(run.id)) if (id !== run.id) stopRun(id);
    changed(run);
    void persist(run.projectId).catch(() => {});
  };
  child.on("error", (e) => finish(null, e.message));
  child.on("close", (code) => finish(code));
  changed(run);
  if (team) {
    let done = () => {};
    const ready = new Promise<void>((ok) => (done = ok));
    cuts.set(run.id, { ready, done, note: "", final: false });
    for (const c of helpers) await startRun({ projectId: o.projectId, prompt: o.prompt, role: c.role, parentId: run.id, crew: true, size, model: helperModel(model), context: o.context })
      .catch((e) => console.error(`${c.role} could not start:`, e.message));
  }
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
  c.kill();
  changed(r);
}
export const stopAll = () => [...procs.keys()].forEach(stopRun);

export async function waitForChildren(parent: string, ms: number): Promise<string> {
  const kids = () => [...runs.values()].filter((r) => r.parentId === parent);
  const until = Date.now() + ms;
  while (Date.now() < until && kids().some((r) => r.status === "running")) await new Promise((r) => setTimeout(r, 300));
  return kids().map((r) => {
    const say = r.events.filter((e) => e.kind === "text").at(-1);
    return `${r.role} (${r.id}): ${r.status === "running" ? "still working" : `${r.status}, ${r.edits} edits. ${r.error ?? (say as any)?.text ?? ""}`}`;
  }).join("\n\n") || "You have not started any agents.";
}
