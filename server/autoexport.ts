// "Export after every build": when the agents have finished a request, the whole video is exported
// with the settings of the Deliver page. Unchanged stretches are reused, so this is quick after small edits.
import { unlink } from "node:fs/promises";
import { type Run, listRuns } from "./agents.ts";
import { type Format, cancelExport, listExports, startExport } from "./render.ts";
import { readSafe, replaceFile } from "./safe.ts";
import { settings } from "./settings.ts";
import { dir, emit, getProject } from "./store.ts";

/** Which requests are finished and changed something. Nothing counts while anyone is still working. */
export function builds(runs: Run[], waiting: Set<string>): string[] {
  if (runs.some((r) => r.status === "running")) return [];
  return runs.filter((r) => !r.parentId && waiting.has(r.id) && r.status === "done" && runs.some((x) => (x.id === r.id || x.parentId === r.id) && x.edits > 0)).map((r) => r.id);
}

const waiting = new Map<string, Set<string>>(), timers = new Map<string, NodeJS.Timeout>();
export async function autoExport(r: Run) {
  if (r.home) return; // a proposal: nothing was edited yet
  const pid = r.projectId;
  if (!waiting.has(pid)) waiting.set(pid, new Set());
  waiting.get(pid)!.add(r.parentId ?? r.id);
  // Runs of one crew end shortly after each other.
  clearTimeout(timers.get(pid));
  timers.set(pid, setTimeout(() => { timers.delete(pid); void look(pid).catch((e) => console.error("Auto export:", e.message)); }, 1200));
}

async function look(pid: string) {
  const runs = await listRuns(pid), mine = waiting.get(pid) ?? new Set<string>();
  if (runs.some((r) => r.status === "running")) return; // the last one to finish comes back here
  const ready = builds(runs, mine);
  waiting.delete(pid);
  const o = (await settings()).export, p = await getProject(pid);
  if (!ready.length || !o.auto || p.still || !p.clips.length) return;
  // The older version is out of date. What it has drawn so far is kept and used again.
  for (const x of listExports(pid)) if (x.auto && x.status === "running") cancelExport(x.id);
  const x = await startExport(p, { ...o, format: o.format as Format, range: false }, true);
  while (listExports(pid).find((y) => y.id === x.id)?.status === "running") await new Promise((ok) => setTimeout(ok, 500));
  if (listExports(pid).find((y) => y.id === x.id)?.status !== "done") return;
  await remember(pid, x.name, o.newest && !x.folder);
}

/** Note which files were made here, so "keep only the newest" can never remove one the person exported. */
export async function remember(pid: string, name: string, only: boolean) {
  const file = dir(pid, "auto-exports.json"), old = (await readSafe<string[]>(file, Array.isArray)).value ?? [], left: string[] = [];
  for (const n of old) {
    if (!only || n === name) { left.push(n); continue; }
    const gone = await unlink(dir(pid, "exports", n)).then(() => true, (e: NodeJS.ErrnoException) => e.code === "ENOENT");
    if (!gone) left.push(n); // open in a player: tried again next time
    else emit(pid, { type: "exportGone", name: n });
  }
  await replaceFile(file, JSON.stringify([...new Set([...left, name])]));
}
