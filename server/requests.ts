// How requests reach the agents: at once, after the work in progress, or instead of it; and "show me first",
// where an agent works on a hidden copy and the person ticks which of its changes to take over.
import { refuse } from "./taste.ts";
import { mkdir, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { roleFor } from "../shared/crew.ts";
import { type Step, stepFor } from "../shared/cursor.ts";
import { type Mark, marksText } from "../shared/marks.ts";
import { uid } from "../shared/model.ts";
import { EditError, type Op, applyOps } from "../shared/ops.ts";
import { type Run, listRuns, onFinished, patchRun, startRun, stopRun } from "./agents.ts";
import { deleteProject, duplicateProject } from "./files.ts";
import { place } from "./jobs.ts";
import { mediaPath } from "./media.ts";
import { replaceFile } from "./safe.ts";
import { commit, dir, emit, getProject, listProjects, markTrial, onCommit } from "./store.ts";
import { keepVersion } from "./versions.ts";

export type Ask = { projectId: string; prompt: string; model?: string; agents?: "auto" | number; context?: string; marks?: string[]; propose?: boolean };
export type Waiting = { id: string; prompt: string; at: number; ask: Ask };
const lines = new Map<string, Waiting[]>(), held = new Set<string>();
const file = (pid: string) => dir(pid, "queue.json");
export async function waiting(pid: string): Promise<Waiting[]> {
  let l = lines.get(pid);
  if (!l) lines.set(pid, (l = existsSync(file(pid)) ? await readFile(file(pid), "utf8").then(JSON.parse).catch(() => []) : []));
  return l!;
}
const told = async (pid: string) => { const l = await waiting(pid); emit(pid, { type: "queue", queue: l.map(({ ask: _a, ...w }) => w) }); await replaceFile(file(pid), JSON.stringify(l)).catch(() => {}); };
const live = async (pid: string) => (await listRuns(pid)).filter((r) => r.status === "running" && !r.guest);

/** next: when the agents are done. instead: stop them and go on with this. now: beside them. */
export async function request(o: Ask, when: "now" | "next" | "instead" = "now"): Promise<Run | { waiting: string }> {
  const busy = await live(o.projectId);
  if (when === "next" && busy.length) {
    const w = { id: uid("w"), prompt: o.prompt || `${o.marks?.length} marked changes`, at: Date.now(), ask: o };
    (await waiting(o.projectId)).push(w);
    await told(o.projectId);
    return { waiting: w.id };
  }
  if (when === "instead" && busy.length) {
    held.add(o.projectId);
    try {
      const tops = busy.filter((r) => !r.parentId), edits = busy.reduce((n, r) => n + r.edits, 0);
      for (const r of tops) stopRun(r.id);
      const note = `You were working on this and the person interrupted you: “${tops.map((r) => r.prompt).join("” and “").slice(0, 3000)}”. ${edits} edit${edits === 1 ? " is" : "s are"} on the timeline already. What they say now corrects or adds to that request: re-read the timeline, keep what still fits, change what does not, and finish both.`;
      return await go({ ...o, context: [o.context, note].filter(Boolean).join("\n") });
    } finally { held.delete(o.projectId); }
  }
  return go(o);
}
export async function dropWaiting(pid: string, id: string) { const l = await waiting(pid), i = l.findIndex((w) => w.id === id); if (i >= 0) l.splice(i, 1); await told(pid); }
export async function startWaiting(pid: string) {
  const l = await waiting(pid), w = l.shift();
  if (!w) return;
  await told(pid);
  await go(w.ask).catch((e: Error) => emit(pid, { type: "trouble", kind: "note", text: `The next request could not start: ${e.message}` }));
}

async function go(o: Ask): Promise<Run> {
  const p = await getProject(o.projectId), marks = (p.marks ?? []).filter((m) => o.marks?.includes(m.id) && !m.done);
  if (!o.prompt.trim() && !marks.length) throw new EditError("Write what you want changed");
  await keepVersion(o.projectId, `Before: ${(o.prompt || marks.map((m) => m.text).join(", ")).slice(0, 80)}`, true).catch((e) => console.warn("No version was kept:", e.message));
  if (o.propose) return propose(o, marks);
  if (!marks.length) return startRun(o);
  // Everybody gets the marks that are theirs, so several are worked on at the same time.
  const by = new Map<string, Mark[]>();
  for (const m of marks) { const r = (o.agents ?? "auto") === "auto" ? m.role ?? roleFor(m) ?? "" : ""; by.set(r, [...(by.get(r) ?? []), m]); }
  const asked = (l: Mark[]) => `${o.prompt.trim() ? `${o.prompt.trim()}\n\n` : ""}The person pointed at ${l.length === 1 ? "this" : "these places"} in the video:\n${marksText(p, l)}\n\nDo exactly what each one asks, only there. view_mark shows the spot. Call finish_marks with the ids as soon as each is done.`;
  const mine = by.get("") ?? [], roles = [...by.keys()].filter(Boolean);
  if (!roles.length || (roles.length === 1 && !mine.length)) return startRun({ ...o, prompt: asked(marks), says: o.prompt || marks[0].text, agents: o.agents ?? 1 });
  // Work that moves things in time goes first, or the others would place theirs against the old times.
  const others = roles.map((role) => ({ role, prompt: asked(by.get(role)!) }));
  if (mine.length) return startRun({ ...o, prompt: asked(mine), says: o.prompt || `${marks.length} marked changes`, team: others });
  const [first, ...rest] = others;
  return startRun({ ...o, prompt: first.prompt, says: o.prompt || `${marks.length} marked changes`, role: first.role, agents: 1, beside: rest });
}

/* ---- show me first ---- */
async function propose(o: Ask, marks: Mark[]): Promise<Run> {
  const copy = await duplicateProject(o.projectId), prompt = [o.prompt, marks.length ? `The person pointed at these places:\n${marksText(await getProject(o.projectId), marks)}` : ""].filter(Boolean).join("\n\n");
  await markTrial(copy.id, o.projectId);
  try {
    return await startRun({ ...o, prompt, says: o.prompt || `${marks.length} marked changes`, projectId: copy.id, home: o.projectId, agents: 1,
      context: [o.context, "You are working on a copy. The person will look at your changes and choose which to take. So make each change a step of its own with edit_timeline and a clear summary, let the steps depend on each other as little as possible, and do not mix unrelated changes in one step."].filter(Boolean).join("\n") });
  } catch (e) { await deleteProject(copy.id).catch(() => {}); throw e; }
}
onCommit((id, ops, label, runId, before) => {
  if (!runId) return;
  void (async () => {
    const run = (await listRuns(id)).find((r) => r.id === runId);
    if (!run?.home) return;
    const steps: Step[] = ops.map((op) => stepFor(before, op)), t = steps.map((s) => s.target).find((x) => x.kind === "frame" || x.kind === "clip");
    const c = t?.kind === "clip" ? before.clips.find((x) => x.id === t.id) : undefined, at = t?.kind === "frame" ? t.frame : c ? c.start + Math.floor(c.duration / 2) : 0;
    patchRun(run.id, { steps: [...(run.steps ?? []), { label, ops, at }] });
  })();
});
/** Take over the ticked steps of a proposal as one edit. Steps that no longer fit are named, not forced. */
export async function takeOver(pid: string, runId: string, picks: number[]): Promise<{ taken: number; skipped: string[] }> {
  const run = (await listRuns(pid)).find((r) => r.id === runId);
  if (!run?.home || run.home !== pid || !run.steps) throw new EditError("There is no proposal to take over");
  if (run.status === "running") throw new EditError("Wait until the agent is done");
  if (run.taken) throw new EditError("This proposal was already used");
  const from = await getProject(run.projectId), skipped: string[] = [], good: Op[] = [];
  let p = await getProject(pid), taken = 0;
  // what the agent brought in (sounds, stock, pictures, graphics) comes along
  await mkdir(mediaPath(pid), { recursive: true });
  const news = from.assets.filter((a) => !p.assets.some((x) => x.id === a.id) && a.status === "ready");
  const files = await import("node:fs/promises").then((f) => f.readdir(mediaPath(from.id)).catch(() => [] as string[]));
  for (const [i, s] of run.steps.entries()) {
    // What was left out counts like an edit the person took back, so the agents learn from it.
    if (!picks.includes(i)) { try { refuse(pid, { before: p, after: applyOps(p, s.ops).project, at: Date.now(), root: run.id }); } catch { /* it needed another one */ } continue; }
    const need = news.filter((a) => JSON.stringify(s.ops).includes(a.id) && !p.assets.some((x) => x.id === a.id));
    try {
      const ops: Op[] = [...need.map((asset): Op => ({ type: "addAsset", asset })), ...s.ops];
      p = applyOps(p, ops).project;
      for (const a of need) for (const f of files) if (f.split(".")[0] === a.id) await place(mediaPath(from.id, f), mediaPath(pid, f));
      for (const f of files) if (/^(font|lut)_/.test(f)) await place(mediaPath(from.id, f), mediaPath(pid, f));
      good.push(...ops); taken++;
    } catch (e) { skipped.push(`${s.label}: ${(e as Error).message}`); }
  }
  if (good.length) await commit(pid, good, `Take over ${taken} change${taken === 1 ? "" : "s"}`, "agent", run.id);
  patchRun(run.id, { taken: true, edits: taken });
  await deleteProject(run.projectId).catch(() => {});
  return { taken, skipped };
}
export async function dropProposal(pid: string, runId: string) {
  const run = (await listRuns(pid)).find((r) => r.id === runId);
  if (!run?.home || run.home !== pid) throw new EditError("There is no proposal");
  if (run.status === "running") stopRun(run.id);
  patchRun(run.id, { taken: true, edits: 0 });
  await deleteProject(run.projectId).catch(() => {});
}
/** Copies left behind by a crash go away once nobody can use them any more. */
export async function sweepTrials() {
  for (const t of await listProjects("trial")) {
    const runs = t.trial ? await listRuns(t.trial).catch(() => [] as Run[]) : [];
    if (!runs.some((r) => r.projectId === t.id && !r.taken)) await deleteProject(t.id).catch(() => {});
  }
}

onFinished((r) => {
  const pid = r.home ?? r.projectId;
  if (r.parentId || held.has(pid)) return;
  // A person who presses stop wants quiet, not the next thing.
  setTimeout(() => void live(pid).then((l) => { if (!l.length && r.status !== "stopped" && !held.has(pid)) return startWaiting(pid); }).catch(() => {}), 300);
});
