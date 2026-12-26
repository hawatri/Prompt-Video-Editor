// The person's own AI program (Claude Code, Codex, anything that speaks MCP) working in this editor. Off until it is
// switched on in Settings. It gets the same tools as our agents, plus the few it needs to find its way around.
import { existsSync } from "node:fs";
import path from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { EditError } from "../shared/ops.ts";
import { type Run, endGuest, guestRun } from "./agents.ts";
import { importPath } from "./media.ts";
import { type ExportOptions, type Format, listExports, startExport } from "./render.ts";
import { exportPrefs, settings } from "./settings.ts";
import { createProject, dir, getProject, listProjects } from "./store.ts";
import { keepVersion } from "./versions.ts";

let now: { run: Run; timer: NodeJS.Timeout } | null = null, name = "Your own AI";
const IDLE = 10 * 60_000;
async function enter(pid: string): Promise<Run> {
  if (now && (now.run.projectId !== pid || now.run.status !== "running")) { clearTimeout(now.timer); endGuest(now.run); now = null; }
  if (!now) {
    await keepVersion(pid, `Before: ${name}`, true).catch(() => {});
    const run = guestRun(pid, name);
    now = { run, timer: setTimeout(() => { if (now?.run === run) { endGuest(run); now = null; } }, IDLE) };
    now.timer.unref();
  }
  now.timer.refresh();
  return now.run;
}
/** Is this the key of the open door? Compared in constant time. */
export async function knocks(key: string): Promise<boolean> {
  const g = (await settings()).guests, a = Buffer.from(key), b = Buffer.from(g.key || "-");
  return g.on && a.length === b.length && (await import("node:crypto")).timingSafeEqual(a, b);
}
export async function guest(body: { method?: string; params?: { clientInfo?: { name?: string; title?: string } } } | undefined): Promise<Run> {
  if (body?.method === "initialize") { const c = body.params?.clientInfo; name = String(c?.title || c?.name || "Your own AI").replace(/[^\p{L}\p{N} ._-]/gu, "").slice(0, 40) || "Your own AI"; }
  const pid = now?.run.projectId ?? (await listProjects())[0]?.id ?? (await createProject("Untitled")).id;
  return enter((await getProject(pid).then((p) => p.id, () => null)) ?? (await createProject("Untitled")).id);
}
export function guestTools(server: McpServer, run: Run) {
  const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] }), url = (id: string) => `http://localhost:${process.env.EDITOR_PORT}/#${id}`;
  const ok = <A>(f: (a: A) => Promise<string>) => async (a: A) => { try { return text(await f(a)); } catch (e) { return { isError: true, ...text((e as Error).message) }; } };
  server.registerTool("list_projects", { description: "The person's video projects, newest first. All other tools work on the open one, marked with *.", annotations: { readOnlyHint: true } }, ok(async () => (await listProjects()).filter((p) => !p.damaged).map((p) => `${p.id === run.projectId ? "*" : " "} ${p.id} "${p.name}" ${p.width}x${p.height}, ${p.seconds.toFixed(1)}s, changed ${new Date(p.updatedAt).toISOString()}`).join("\n") || "There are no projects yet."));
  server.registerTool("open_project", { description: "Work on another project from now on. The person can watch at the address it returns.", inputSchema: { project: z.string().describe("id or exact name") } }, ok(async ({ project }: { project: string }) => { const p = (await listProjects()).find((x) => x.id === project || x.name === project); if (!p) throw new EditError(`No project “${project}”`); await enter(p.id); return `“${p.name}” is open: ${url(p.id)}`; }));
  server.registerTool("create_project", { description: "Start a new video project and open it.", inputSchema: { name: z.string().max(80), width: z.number().int().min(16).max(7680).default(1080), height: z.number().int().min(16).max(7680).default(1920), fps: z.number().min(1).max(120).default(30) } }, ok(async (o: { name: string; width: number; height: number; fps: number }) => { const p = await createProject(o.name, { width: o.width, height: o.height, fps: o.fps }); await enter(p.id); return `Created and open: ${p.id}, ${url(p.id)}`; }));
  server.registerTool("import_media", { description: "Bring files from this computer into the open project. They are linked or copied, never changed. Speech is transcribed by itself; get_timeline shows when a file is ready.", inputSchema: { paths: z.array(z.string()).min(1).max(100).describe("full paths") } }, ok(async ({ paths }: { paths: string[] }) => { const out: string[] = []; for (const f of paths) out.push(!path.isAbsolute(f) || !existsSync(f) ? `${f}: not found, give the full path` : await importPath(run.projectId, f).then((a) => `${a.id} "${a.name}" ${a.kind}`, (e: Error) => `${f}: ${e.message}`)); return out.join("\n"); }));
  server.registerTool("export_video", { description: "Export the open project to a file, or ask how an export is going (`check`).", inputSchema: { format: z.enum(["mp4", "hevc", "webm", "prores", "gif", "mp3", "wav", "srt", "vtt", "premiere", "resolve", "finalcut", "capcut"]).default("mp4"), check: z.string().optional().describe("export id") } }, ok(async ({ format, check }: { format: string; check?: string }) => {
    const pid = run.projectId, tell = (x: ReturnType<typeof listExports>[number]) => `${x.id} ${x.status}${x.status === "running" ? ` ${Math.round(x.progress * 100)}%, ask again with check` : ""}: ${dir(pid, "exports", x.name)}${x.error ? ` ${x.error}` : ""}${x.check?.notes.length ? ` Found in the file: ${x.check.notes.join("; ")}` : ""}`;
    const o: ExportOptions = { ...exportPrefs((await settings()).export, {}), format: format as Format, range: false }, id = check ?? (await startExport(await getProject(pid), o)).id;
    for (let i = 0; i < 100; i++) { const x = listExports(pid).find((e) => e.id === id); if (!x) throw new EditError("No such export"); if (x.status !== "running" || i === 99) return tell(x); await new Promise((r) => setTimeout(r, 500)); }
    return "";
  }));
}
