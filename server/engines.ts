// The AI programs that can drive the editor. Each is started with only the editor's own tools and
// turned into the same small stream of events, so the rest of the app never needs to know which one it is.
import { type ChildProcess, execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import { EditError } from "../shared/ops.ts";
import { apiModels, runApi } from "./llm.ts";
import { type EngineId, keyFor, settings } from "./settings.ts";
import { ROOT } from "./store.ts";

export type Happening =
  | { type: "session"; id: string } | { type: "text"; delta: string; fresh?: boolean }
  | { type: "tool"; id: string; name: string; input?: any } | { type: "json"; id: string; delta: string }
  | { type: "result"; id: string; error?: string };
export type Job = { id: string; system: string; prompt: string; url: string; model: string; resume?: string; on: (h: Happening) => void };
export type Live = { stop: () => void; done: Promise<void> };
const WORK = path.join(ROOT, ".cache", "agents");

/* ---- finding programs ---- */
const found = new Map<string, string | null>();
/** The real program behind a name on PATH. npm puts .cmd shims there on Windows; those need a shell, so look behind them. */
async function locate(name: string, behind: string[]): Promise<string | null> {
  if (process.env[`${name.toUpperCase()}_BIN`]) return process.env[`${name.toUpperCase()}_BIN`]!;
  if (found.get(name)) return found.get(name)!;
  const win = process.platform === "win32";
  const lines = await new Promise<string[]>((ok) => execFile(win ? "where.exe" : "which", win ? [name] : ["-a", name], { windowsHide: true }, (_e, out) => ok(String(out ?? "").split(/\r?\n/).filter(Boolean))));
  let hit: string | null = null;
  for (const f of lines) {
    const inner = behind.map((b) => path.join(path.dirname(f), "node_modules", b)).find(existsSync);
    if (inner) { hit = inner; break; }
    // the launcher itself names the program, wherever this version keeps it
    if (win && f.toLowerCase().endsWith(".cmd")) {
      const m = /"%(?:~dp0|dp0%)\\?((?:node_modules)\\[^"%]+\.(?:exe|m?js))"/i.exec(await readFile(f, "utf8").catch(() => ""));
      const real = m && path.join(path.dirname(f), m[1]);
      if (real && existsSync(real)) { hit = real; break; }
    }
    if (!win || f.toLowerCase().endsWith(".exe")) { hit = f; break; }
  }
  found.set(name, hit);
  return hit;
}
const arch = process.arch === "arm64" ? "arm64" : "x64";
const BIN: Record<Exclude<EngineId, "api">, () => Promise<string | null>> = {
  claude: () => locate("claude", ["@anthropic-ai/claude-code/bin/claude.exe"]),
  codex: () => locate("codex", [`@openai/codex/node_modules/@openai/codex-win32-${arch}/vendor/${arch === "x64" ? "x86_64" : "aarch64"}-pc-windows-msvc/bin/codex.exe`, "@openai/codex/bin/codex.js"]),
  opencode: () => locate("opencode", [`opencode-ai/node_modules/opencode-windows-${arch}/bin/opencode.exe`, "opencode-ai/bin/opencode.exe", "opencode-ai/bin/opencode"]),
};
const viaNode = (bin: string, args: string[]): [string, string[]] => (/\.(js|mjs)$|[\\/]bin[\\/]opencode$/.test(bin) && process.platform === "win32" ? [process.execPath, [bin, ...args]] : [bin, args]);
const ask = async (bin: string, args: string[], ms = 15000) => { const [c, a] = viaNode(bin, args); return new Promise<{ ok: boolean; out: string }>((done) => execFile(c, a, { windowsHide: true, timeout: ms, maxBuffer: 20e6 }, (e, o, x) => done({ ok: !e, out: String(o) + String(x) }))); };

export type EngineInfo = { id: EngineId; name: string; installed: boolean; ready: boolean; note: string; models: string[]; def: string };
let checked: { at: number; list: Promise<EngineInfo[]> } | null = null;
/** What is installed and signed in on this computer. */
export function engines(fresh = false): Promise<EngineInfo[]> {
  if (!checked || fresh || Date.now() - checked.at > 10 * 60_000) checked = { at: Date.now(), list: look() };
  return checked.list;
}
async function look(): Promise<EngineInfo[]> {
  const [claude, codex, open] = await Promise.all([BIN.claude(), BIN.codex(), BIN.opencode()]);
  const s = await settings();
  return Promise.all([
    (async (): Promise<EngineInfo> => ({ id: "claude", name: "Claude Code", installed: !!claude, ready: !!claude, note: claude ? "Uses your Claude plan" : "Not installed", models: ["opus", "sonnet", "haiku"], def: "opus" }))(),
    (async (): Promise<EngineInfo> => {
      const base = { id: "codex" as const, name: "Codex", installed: !!codex, models: [] as string[], def: "" };
      if (!codex) return { ...base, ready: false, note: "Not installed" };
      const [who, list] = await Promise.all([ask(codex, ["login", "status"]), ask(codex, ["debug", "models"])]);
      let models: string[] = [];
      try { const j = JSON.parse(list.out.slice(list.out.indexOf("{"))); models = j.models.filter((m: any) => m.visibility !== "hide").map((m: any) => m.slug); } catch { /* the default model still works */ }
      const signed = /logged in/i.test(who.out) && !/not logged in/i.test(who.out);
      return { ...base, ready: signed, models, note: signed ? (/chatgpt/i.test(who.out) ? "Uses your ChatGPT plan" : "Signed in") : "Run “codex login” once in a terminal" };
    })(),
    (async (): Promise<EngineInfo> => {
      const base = { id: "opencode" as const, name: "OpenCode", installed: !!open, models: [] as string[], def: "" };
      if (!open) return { ...base, ready: false, note: "Not installed" };
      const models = (await ask(open, ["models"], 25000)).out.split(/\r?\n/).filter((l) => /^[\w-]+\/\S+$/.test(l));
      return { ...base, ready: models.length > 0, models, note: models.length ? "Uses the providers you connected in OpenCode" : "Run “opencode auth login” once in a terminal" };
    })(),
    (async (): Promise<EngineInfo> => {
      const local = s.provider === "custom" && /localhost|127\.0\.0\.1/.test(s.customBase), key = !!(await keyFor(s.provider)) || local;
      return { id: "api", name: "API key", installed: true, ready: key, note: key ? "Billed to your key" : "Add a key to use this", models: [], def: s.provider === "anthropic" ? "claude-opus-5-6" : "" };
    })(),
  ]);
}
export const modelsForKey = () => apiModels();

/* ---- running them ---- */
function program(bin: string, args: string[], input: string | null, env: NodeJS.ProcessEnv, read: (m: any) => void, verdict: () => string | null, cwd = WORK): Live {
  const clean: NodeJS.ProcessEnv = { ...process.env, ...env };
  for (const k of ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT"]) delete clean[k];
  const [c, a] = viaNode(bin, args), child: ChildProcess = spawn(c, a, { cwd, env: clean, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  let err = "", stopped = false;
  child.stdin!.on("error", () => {});
  child.stdin!.end(input ?? undefined);
  child.stderr!.on("data", (d) => (err = (err + d).slice(-2000)));
  createInterface({ input: child.stdout! }).on("line", (l) => { let m; try { m = JSON.parse(l); } catch { return; } read(m); });
  const done = new Promise<void>((ok, no) => {
    child.on("error", (e) => no(e));
    child.on("close", (code) => {
      if (stopped) return ok();
      const bad = verdict();
      if (bad === null) ok(); else no(new Error(bad || err.trim().split("\n").slice(-3).join(" ") || `It stopped with code ${code}`));
    });
  });
  return { done, stop: () => { stopped = true; if (process.platform === "win32" && child.pid) execFile("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true }, () => {}); else child.kill(); } };
}
const words = (c: any) => (typeof c === "string" ? c : (c ?? []).map((x: any) => x.text ?? "").join(" ")).slice(0, 400);

async function claude(j: Job): Promise<Live> {
  const bin = await BIN.claude();
  if (!bin) throw new EditError("Claude Code was not found. Install it and run `claude` once to sign in, or choose another AI in Settings.");
  const config = path.join(WORK, j.id + ".json"), system = path.join(WORK, j.id + ".md");
  await writeFile(config, JSON.stringify({ mcpServers: { editor: { type: "http", url: j.url } } }));
  await writeFile(system, j.system);
  let end: any;
  const blocks = new Map<number, string>();
  return program(bin, ["-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--model", j.model || "opus",
    "--system-prompt-file", system, "--system-prompt-snapshot", "off", // continued chats follow the current guidance, not the one they began with
    "--tools", "", "--allowedTools", "mcp__editor", "--mcp-config", config, "--strict-mcp-config", "--setting-sources", "", "--disable-slash-commands", ...(j.resume ? ["--resume", j.resume] : [])],
  j.prompt, { MCP_TOOL_TIMEOUT: "1800000", MCP_TIMEOUT: "30000" }, (m) => {
    if (m.session_id) j.on({ type: "session", id: m.session_id });
    if (m.type === "stream_event") {
      const e = m.event;
      if (e.type === "content_block_start" && e.content_block.type === "tool_use") { blocks.set(e.index, e.content_block.id); j.on({ type: "tool", id: e.content_block.id, name: e.content_block.name }); }
      else if (e.type === "content_block_start" && e.content_block.type === "text") j.on({ type: "text", delta: "", fresh: true });
      else if (e.type === "content_block_delta" && e.delta.type === "text_delta") j.on({ type: "text", delta: e.delta.text });
      else if (e.type === "content_block_delta" && e.delta.type === "input_json_delta") j.on({ type: "json", id: blocks.get(e.index) ?? "", delta: e.delta.partial_json });
    } else if (m.type === "assistant") { for (const b of m.message.content) if (b.type === "tool_use") j.on({ type: "tool", id: b.id, name: b.name, input: b.input ?? {} }); }
    else if (m.type === "user" && Array.isArray(m.message?.content)) { for (const b of m.message.content) if (b.type === "tool_result") j.on({ type: "result", id: b.tool_use_id, ...(b.is_error ? { error: words(b.content) || "Failed" } : {}) }); }
    else if (m.type === "result") end = m;
  }, () => (end && !end.is_error ? null : end?.result || ""));
}


async function codex(j: Job): Promise<Live> {
  const bin = await BIN.codex();
  if (!bin) throw new EditError("Codex was not found. Install it and run `codex login`, or choose another AI in Settings.");
  const system = path.join(WORK, j.id + ".md");
  await writeFile(system, j.system);
  const off = ["shell_tool", "apps", "plugins", "multi_agent", "browser_use", "computer_use", "in_app_browser", "image_generation"].flatMap((f) => ["--disable", f]);
  const set = (k: string, v: string) => ["-c", `${k}=${JSON.stringify(v)}`];
  const options = ["--json", "--ignore-user-config", "--ignore-rules", "--skip-git-repo-check", ...off, ...set("web_search", "disabled"), ...set("sandbox_mode", "read-only"), ...set("model_instructions_file", system.replace(/\\/g, "/")),
    ...set("mcp_servers.editor.url", j.url), ...set("mcp_servers.editor.default_tools_approval_mode", "approve"), "-c", "mcp_servers.editor.tool_timeout_sec=1800", ...(j.model ? ["-m", j.model] : [])];
  let end = false, why = "";
  return program(bin, ["exec", ...(j.resume ? ["resume", ...options, j.resume, "-"] : [...options, "-"])], j.prompt, {}, (m) => {
    if (m.type === "thread.started") j.on({ type: "session", id: m.thread_id });
    else if (m.type === "turn.completed") end = true;
    else if (m.type === "turn.failed" || m.type === "error") why = m.error?.message ?? m.message ?? why;
    const it = m.item;
    if (it?.type === "agent_message" && m.type === "item.completed") j.on({ type: "text", delta: it.text, fresh: true });
    else if (it?.type === "mcp_tool_call" && m.type === "item.started") j.on({ type: "tool", id: it.id, name: it.tool, input: it.arguments ?? {} });
    else if (it?.type === "mcp_tool_call" && m.type === "item.completed") j.on({ type: "result", id: it.id, ...(it.error || it.status === "failed" || it.result?.isError || it.result?.is_error ? { error: it.error?.message ?? words(it.result?.content) ?? "Failed" } : {}) });
  }, () => (end ? null : why));
}

async function opencode(j: Job): Promise<Live> {
  const bin = await BIN.opencode();
  if (!bin) throw new EditError("OpenCode was not found. Install it and run `opencode auth login`, or choose another AI in Settings.");
  const only = { "*": "deny", "editor_*": "allow" };
  const config = { share: "disabled", autoupdate: false, mcp: { editor: { type: "remote", url: j.url, enabled: true, timeout: 1_800_000 } }, permission: only, agent: { video: { mode: "primary", prompt: j.system, permission: only } }, ...JSON.parse(process.env.EDITOR_OPENCODE_EXTRA ?? "{}") };
  let why: string | null = null, said = false;
  const known = new Set<string>();
  // An empty folder of its own, so it never picks up a project's settings.
  const cwd = path.join(WORK, "opencode");
  await mkdir(cwd, { recursive: true });
  return program(bin, ["run", "--standalone", "--agent", "video", "--format", "json", ...(j.model ? ["-m", j.model] : []), ...(j.resume ? ["--session", j.resume] : []), "--", j.prompt], null, { OPENCODE_CONFIG_CONTENT: JSON.stringify(config) }, (m) => {
    if (m.sessionID) j.on({ type: "session", id: m.sessionID });
    const p = m.part;
    if (m.type === "text" && p?.text) { said = true; j.on({ type: "text", delta: p.text, fresh: true }); }
    else if (m.type === "tool_use" && p) {
      const id = p.callID ?? p.id, st = p.state ?? {};
      if (!known.has(id)) { known.add(id); j.on({ type: "tool", id, name: String(p.tool).replace(/^editor_/, ""), input: st.input ?? {} }); }
      if (st.status === "completed" || st.status === "error") { said = true; j.on({ type: "result", id, ...(st.status === "error" ? { error: String(st.error ?? "Failed").slice(0, 400) } : {}) }); }
    } else if (m.type === "error") why = m.error?.data?.message ?? m.error?.message ?? "OpenCode reported a problem";
  }, () => why ?? (said ? null : ""), cwd);
}

export async function launch(engine: EngineId, j: Job): Promise<Live> {
  await mkdir(WORK, { recursive: true });
  return engine === "codex" ? codex(j) : engine === "opencode" ? opencode(j) : engine === "api" ? runApi(j) : claude(j);
}
/** Specialists may run on a quicker model than the lead. */
export const helperModel = (engine: string, model: string) => (engine === "claude" && model === "opus" ? "sonnet" : model);

/* ---- pictures through a ChatGPT sign-in ---- */
export async function codexImage(prompt: string, signal?: AbortSignal): Promise<string> {
  const bin = await BIN.codex(), info = (await engines()).find((e) => e.id === "codex");
  if (!bin || !info?.ready) throw new EditError("Codex is not signed in");
  await mkdir(WORK, { recursive: true });
  const off = ["shell_tool", "apps", "plugins", "multi_agent", "browser_use", "computer_use", "in_app_browser"].flatMap((f) => ["--disable", f]);
  let thread = "", why = "";
  const live = program(bin, ["exec", "--json", "--ignore-user-config", "--ignore-rules", "--skip-git-repo-check", "-s", "read-only", ...off, "--enable", "image_generation", "-"],
    `Use the image generation tool exactly once to make this picture, then reply with only the word done.\n\n${prompt}`, {}, (m) => { if (m.type === "thread.started") thread = m.thread_id; if (m.type === "turn.failed" || m.type === "error") why = m.error?.message ?? m.message ?? ""; }, () => (why ? why : null));
  signal?.addEventListener("abort", live.stop);
  await live.done;
  const { readdir } = await import("node:fs/promises"), { homedir } = await import("node:os");
  if (!/^[\w-]+$/.test(thread)) throw new EditError("No picture came back");
  const folder = path.join(process.env.CODEX_HOME ?? path.join(homedir(), ".codex"), "generated_images", thread);
  const f = (await readdir(folder).catch(() => [] as string[])).filter((x) => /\.(png|webp|jpe?g)$/i.test(x)).at(-1);
  if (!f) throw new EditError("ChatGPT did not return a picture. It may have declined the request or reached its limit.");
  return path.join(folder, f);
}
