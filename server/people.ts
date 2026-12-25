// Masks for words behind the person: made in the background as soon as an edit needs one, and kept.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Project } from "../shared/model.ts";
import { EditError } from "../shared/ops.ts";
import { type Stretch, allNeeds, missingMasks } from "../shared/person.ts";
import { calm, mediaPath } from "./media.ts";
import { PYTHON } from "./python.ts";
import { ROOT, emit, getProject, patchAsset } from "./store.ts";

/** Robust Video Matting (GPL-3.0). It is downloaded when first wanted and is not part of the editor. */
const MODEL = { url: "https://github.com/PeterL1n/RobustVideoMatting/releases/download/v1.0.0/rvm_mobilenetv3_fp32.onnx", sha256: "88d4531297118f595bf2fd60f6f566aec2e559393802d1f436c380f0cbbd2828" };
export const PERSON_MODEL = process.env.EDITOR_PERSON_MODEL ?? path.join(ROOT, ".cache", "models", "rvm_mobilenetv3_fp32.onnx");
export const personReady = () => existsSync(PERSON_MODEL);
let getting: Promise<void> | undefined;
/** Only on the person's say-so, from the button that names the file and its size. */
export const getPersonModel = () => (getting ??= (async () => {
  if (personReady()) return;
  const r = await fetch(MODEL.url, { signal: AbortSignal.timeout(180_000) }).catch(() => null);
  if (!r?.ok) throw new EditError("The cut-out model could not be downloaded. Check the internet connection and try again.");
  const b = Buffer.from(await r.arrayBuffer());
  if (createHash("sha256").update(b).digest("hex") !== MODEL.sha256) throw new EditError("The downloaded model is not the expected file, so it was not used.");
  await mkdir(path.dirname(PERSON_MODEL), { recursive: true });
  await writeFile(PERSON_MODEL + ".tmp", b);
  await rename(PERSON_MODEL + ".tmp", PERSON_MODEL);
})().finally(() => { getting = undefined; }));

export type PeopleState = Record<string, { name: string; progress: number; error?: string }>;
const states = new Map<string, PeopleState>();
export const peopleState = (pid: string) => states.get(pid) ?? {};
const tell = (pid: string, id: string, s: PeopleState[string] | null) => { const all = { ...peopleState(pid) }; if (s) all[id] = s; else delete all[id]; states.set(pid, all); emit(pid, { type: "people", people: all }); };

const failed = new Set<string>(), keyOf = (pid: string, s: Stretch) => `${pid} ${s.asset.id} ${Math.round(s.from)} ${Math.round(s.to)}`;
const todo = (p: Project) => (personReady() ? missingMasks(p).filter((s) => !failed.has(keyOf(p.id, s))) : []);
/** Is a mask still being made that this project's picture depends on? */
export const peoplePending = (p: Project) => todo(p).length > 0;

let line: Promise<unknown> = Promise.resolve(); // one at a time, over all projects: each uses most of the processor
const busy = new Map<string, Promise<void>>();
/** Make every mask the project needs now. Called after each change; does nothing when there is nothing to do. */
export function cutPeople(p: Project): Promise<void> {
  const now = busy.get(p.id);
  if (now) return now;
  if (!todo(p).length) return Promise.resolve();
  const job = (async () => {
    for (let s = todo(await getProject(p.id))[0]; s; s = todo(await getProject(p.id))[0]) {
      const me = s, mine = line.then(() => make(p.id, me));
      line = mine.catch(() => {});
      await mine.catch((e: Error) => { failed.add(keyOf(p.id, me)); console.error("Person cut-out:", e.message); tell(p.id, me.asset.id, { name: me.asset.name, progress: 0, error: e.message }); });
    }
  })().catch((e) => console.error("Person cut-out:", e.message)).finally(() => busy.delete(p.id));
  busy.set(p.id, job);
  return job;
}
export async function retryPeople(pid: string) {
  for (const k of failed) if (k.startsWith(pid + " ")) failed.delete(k);
  states.delete(pid);
  emit(pid, { type: "people", people: {} });
  void cutPeople(await getProject(pid));
}
/** Wait until words really are behind people, for exports and for agents that want to look. */
export async function peopleDone(pid: string, ms = 600_000, stopped = () => false) {
  const until = Date.now() + ms;
  while (Date.now() < until && !stopped() && peoplePending(await getProject(pid))) { void cutPeople(await getProject(pid)); await new Promise((r) => setTimeout(r, 400)); }
}

async function make(pid: string, s: Stretch) {
  const p = await getProject(pid), a = p.assets.find((x) => x.id === s.asset.id), still = a?.kind === "image";
  if (!a || !missingMasks(p).some((x) => x.asset.id === a.id)) return; // taken away while it was waiting
  // the light copy has the same timing as the original and is far quicker to read
  const rate = (a.fps ?? 30) > 31 ? 30 : a.fps ?? 30, from = Math.floor(s.from * rate) / rate, to = s.to, file = still ? `${a.id}.person.png` : `${a.id}.person-${Math.round(from * 1000)}-${Math.round(to * 1000)}.mp4`;
  const out = mediaPath(pid, file), tmp = mediaPath(pid, `${a.id}.tmp-person${still ? ".png" : ".mp4"}`);
  tell(pid, a.id, { name: a.name, progress: 0 });
  let nobody = false;
  try {
    await new Promise<void>((ok, no) => {
      const c = spawn(PYTHON, [path.join(import.meta.dirname, "matte.py"), PERSON_MODEL, mediaPath(pid, still ? a.file : a.proxy ?? a.file), tmp, ...(still ? [] : [String(from), String(to - from), String(rate)])], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      calm(c.pid);
      let err = "", dropped = false, at = 0;
      c.stdout.on("data", (d) => {
        const t = String(d), n = /@@ ([\d.]+)\s*$/.exec(t);
        if (t.includes("@@ nobody")) nobody = true;
        if (n && Date.now() - at > 400) {
          at = Date.now();
          tell(pid, a.id, { name: a.name, progress: +n[1] });
          void getProject(pid).then((q) => { if (!allNeeds(q).some((x) => x.asset.id === a.id)) { dropped = true; c.kill(); } }, () => { dropped = true; c.kill(); });
        }
      });
      c.stderr.on("data", (d) => (err = (err + d).slice(-2000)));
      c.on("error", () => no(new Error("Cut-outs need Python. Run: npm run setup")));
      c.on("close", (code) => (dropped ? no(new Dropped()) : code === 0 ? ok() : no(new Error(/No module named '?(\w+)/.test(err) ? `Cut-outs need the Python package ${/No module named '?(\w+)/.exec(err)![1]}. Run: npm run setup` : `The person could not be cut out: ${err.trim().split("\n").at(-1) ?? "unknown error"}`))));
    });
    if (!nobody) await rename(tmp, out);
    const seg = { from: still ? 0 : from, to: still ? 0 : to, file: nobody ? "" : file }, old = (await getProject(pid)).assets.find((x) => x.id === a.id)?.people ?? [];
    await patchAsset(pid, { id: a.id, people: [...old.filter((x) => x.from < seg.from || x.to > seg.to), seg] });
    tell(pid, a.id, null);
  } catch (e) {
    tell(pid, a.id, null);
    if (!(e instanceof Dropped)) throw e;
  } finally { await rm(tmp, { force: true }).catch(() => {}); }
}
class Dropped extends Error {}
