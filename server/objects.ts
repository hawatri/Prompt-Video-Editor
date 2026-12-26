// Follow anything that is pointed at: where it is over time, and its outline.
import { type Quad, quadAt, sound as flat } from "../shared/pin.ts";
import { spawn } from "node:child_process";
import { rename, rm } from "node:fs/promises";
import path from "node:path";
import type { Area } from "../shared/areas.ts";
import { rideOn, toFrame, toSource } from "../shared/framing.ts";
import type { Box } from "../shared/marks.ts";
import { type Asset, type Clip, clipEnd, sourceTime, uid } from "../shared/model.ts";
import { EditError, type Op } from "../shared/ops.ts";
import { calm, mediaPath } from "./media.ts";
import { FOLDER, needModel } from "./models.ts";
import { PYTHON, SETUP } from "./python.ts";
import { type Author, commit, emit, getProject, patchAsset } from "./store.ts";

const LONGEST = 60;
export type Found = NonNullable<Asset["objects"]>[number];
let line: Promise<unknown> = Promise.resolve();
/** `box` is on screen, in shares of the frame, at timeline frame `at`. */
export async function trackObject(pid: string, clipId: string, at: number, box: Box, name: string): Promise<{ asset: string; object: Found }> {
  needModel("track");
  const p = await getProject(pid), c = p.clips.find((x) => x.id === clipId), a = p.assets.find((x) => x.id === c?.assetId);
  if (!c || c.kind !== "video" || !a) throw new EditError("Choose a video clip and something in it");
  if (at < c.start || at >= clipEnd(c)) throw new EditError("Put the playhead on the clip");
  const s = toSource(p, c, a, { x: box.x + box.w / 2, y: box.y + box.h / 2, w: box.w, h: box.h }, at - c.start), cl = (v: number) => Math.min(1, Math.max(0, v));
  const b = [cl(s.x - s.w / 2), cl(s.y - s.h / 2), cl(s.x + s.w / 2), cl(s.y + s.h / 2)];
  if (b[2] - b[0] < 0.004 || b[3] - b[1] < 0.004) throw new EditError("Draw a box around something in the picture");
  const now = sourceTime(c, at, p.fps), end = Math.min(a.duration, sourceTime(c, clipEnd(c), p.fps)), from = Math.max(c.srcIn, Math.min(now - LONGEST / 2, end - LONGEST)), to = Math.min(end, from + LONGEST), rate = Math.min(30, Math.round(a.fps ?? 30));
  const id = uid("o"), file = `${a.id}.object-${id}.mp4`, tmp = mediaPath(pid, `part-${file}`), key = `object ${id}`, tell = (progress: number | null, error?: string) => emit(pid, { type: "task", task: { id: key, label: `Following ${name}`, progress, error } });
  tell(0);
  const mine = line.then(() => new Promise<Found["boxes"]>((ok, no) => {
    const k = spawn(PYTHON, [path.join(import.meta.dirname, "sam.py"), FOLDER, mediaPath(pid, a.proxy ?? a.file), tmp, from.toFixed(4), Math.max(0.1, to - from).toFixed(4), String(rate), JSON.stringify({ t: now - from, box: b })], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
    calm(k.pid);
    let out = "", err = "", last = 0;
    k.stdout.on("data", (d) => { out += d; const n = [...String(d).matchAll(/@@ ([\d.]+)/g)].at(-1); if (n && Date.now() - last > 400) { last = Date.now(); tell(+n[1]); } });
    k.stderr.on("data", (d) => (err = (err + d).slice(-2000)));
    k.on("error", () => no(new EditError(`Following an object needs Python. ${SETUP}`)));
    k.on("close", (code) => { const lacks = /No module named '?(\w+)/.exec(err); if (code) return no(new EditError(lacks ? `Following an object needs the Python package ${lacks[1]}. ${SETUP}` : `It could not be followed: ${err.trim().split("\n").at(-1) ?? "unknown error"}`)); ok([...out.matchAll(/@@BOX ([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+)/g)].map((m) => m.slice(1).map(Number) as Found["boxes"][number])); });
  }));
  line = mine.catch(() => {});
  try {
    const boxes = await mine;
    if (!boxes.some((x) => x[3] > 0)) throw new EditError(`${name} could not be found in the picture. Draw the box a little larger`);
    await rename(tmp, mediaPath(pid, file));
    const object: Found = { id, name: name.slice(0, 40) || "Object", from, to, file, boxes };
    await patchAsset(pid, { id: a.id, objects: [...((await getProject(pid)).assets.find((x) => x.id === a.id)?.objects ?? []), object] });
    tell(null);
    return { asset: a.id, object };
  } catch (e) { tell(null, (e as Error).message); throw e; } finally { await rm(tmp, { force: true }).catch(() => {}); }
}

const objectOf = async (pid: string, id: string) => { const p = await getProject(pid); for (const a of p.assets) { const o = a.objects?.find((x) => x.id === id); if (o) return { p, a, o }; } throw new EditError("That object is not known. Track it first"); };
/** Hide a tracked thing wherever this footage is used in the clip. */
export async function hideObject(pid: string, clipId: string, object: string, how: Area["how"], author: Author, runId?: string) {
  const { p, a, o } = await objectOf(pid, object), c = p.clips.find((x) => x.id === clipId);
  if (!c || c.assetId !== a.id) throw new EditError("That clip does not show the tracked object");
  // some room around it, and few enough points to keep the project small
  const seen = o.boxes.filter((b) => b[3] > 0), path = seen.filter((_, i) => i % 3 === 0 || i === seen.length - 1).map(([t, x, y, w, h]) => [t, +x.toFixed(4), +y.toFixed(4), +(w * 1.18).toFixed(4), +(h * 1.18).toFixed(4)] as [number, number, number, number, number]);
  await commit(pid, [{ type: "update", id: c.id, patch: { areas: [...(c.areas ?? []), { x: path[0][1], y: path[0][2], w: path[0][3], h: path[0][4], how, round: true, path }] } }], `Hide ${o.name}`, author, runId);
}
/** Let titles, graphics or pictures go with a tracked thing. */
export async function attach(pid: string, ids: string[], object: string, at: number, size: boolean, author: Author, runId?: string) {
  const { p, a, o } = await objectOf(pid, object), ops: Op[] = [];
  for (const c of p.clips.filter((x) => ids.includes(x.id) && x.kind !== "audio")) {
    const on = p.clips.find((x) => x.assetId === a.id && x.id !== c.id && x.start < clipEnd(c) && clipEnd(x) > c.start), keyframes = on && rideOn(p, c, on, a, o.boxes, at, size);
    if (!keyframes) throw new EditError(`${c.name} is not on screen at the same time as ${o.name}`);
    ops.push({ type: "update", id: c.id, patch: { keyframes, follows: { assetId: a.id, object } } });
  }
  if (!ops.length) throw new EditError("Select the title, graphic or picture that should go with it");
  await commit(pid, ops, `Go with ${o.name}`, author, runId);
}
/** Put clips behind the thing instead of behind people. */
export async function behindObject(pid: string, ids: string[], object: string, author: Author, runId?: string) { await objectOf(pid, object); await commit(pid, [{ type: "updateMany", ids, patch: { behind: true, behindOf: object } as Partial<Clip> }], "Behind the object", author, runId); }
/** Follow the flat thing a pinned clip lies on, so the clip stays on its corners. */
export async function followCorners(pid: string, clipId: string, at: number, author: Author, runId?: string) {
  const p = await getProject(pid), c = p.clips.find((x) => x.id === clipId);
  if (!c?.corners) throw new EditError("Fit the clip onto four corners first");
  if (at < c.start || at >= clipEnd(c)) throw new EditError("Put the playhead on the clip, where its corners are right");
  const layer = (x: Clip) => p.tracks.findIndex((t) => t.id === x.trackId), on = p.clips.filter((x) => x.kind === "video" && !x.disabled && x.id !== c.id && layer(x) < layer(c) && at >= x.start && at < clipEnd(x)).sort((a, b) => layer(b) - layer(a))[0], a = p.assets.find((x) => x.id === on?.assetId);
  if (!on || !a) throw new EditError("There is no video under this clip at the playhead");
  const q = quadAt(c, at - c.start), corner = (x: number, y: number) => { const s = toSource(p, on, a, { x, y, w: 0, h: 0 }, at - on.start); return [s.x, s.y]; }, src = [0, 1, 2, 3].flatMap((i) => corner(q[i * 2], q[i * 2 + 1]));
  const first = Math.max(c.start, on.start), last = Math.min(clipEnd(c), clipEnd(on)), from = Math.max(0, sourceTime(on, first, p.fps)), to = Math.min(a.duration, sourceTime(on, last, p.fps)), now = sourceTime(on, at, p.fps);
  if (to - from > LONGEST) throw new EditError(`A screen can be followed for up to ${LONGEST} seconds. Split the clip first`);
  const key = `object corners ${c.id}`, tell = (progress: number | null, error?: string) => emit(pid, { type: "task", task: { id: key, label: "Following the screen", progress, error } });
  tell(0);
  try {
    const out = await new Promise<string>((ok, no) => {
      const k = spawn(PYTHON, [path.join(import.meta.dirname, "corners.py"), mediaPath(pid, a.proxy ?? a.file), from.toFixed(4), Math.max(0.05, to - from).toFixed(4), "30", JSON.stringify({ t: now - from, q: src })], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      calm(k.pid);
      let said = "", err = "", then = 0;
      k.stdout.on("data", (d) => { said += d; const n = [...String(d).matchAll(/@@ ([\d.]+)/g)].at(-1); if (n && Date.now() - then > 400) { then = Date.now(); tell(+n[1]); } });
      k.stderr.on("data", (d) => (err = (err + d).slice(-2000)));
      k.on("error", () => no(new EditError(`Following a screen needs Python. ${SETUP}`)));
      k.on("close", (code) => { const lacks = /No module named '?(\w+)/.exec(err); if (code) no(new EditError(lacks ? `Following a screen needs the Python package ${lacks[1]}. ${SETUP}` : `It could not be followed: ${err.trim().split("\n").at(-1) ?? "unknown error"}`)); else ok(said); });
    });
    const seen = JSON.parse(/^== (.*)$/m.exec(out)?.[1] ?? "[]") as [number, number[]][];
    if (seen.length < 2 && last - first > 2) throw new EditError("The screen could not be followed. Put the corners on its frame exactly, on a sharp picture");
    const path2 = seen.flatMap(([t, s]): [number, Quad][] => { const f = on.start + ((from + t - on.srcIn) / on.speed) * p.fps, qs = [0, 1, 2, 3].flatMap((i) => { const r = toFrame(p, on, a, { x: s[i * 2], y: s[i * 2 + 1], w: 0, h: 0 }, f - on.start); return [+r.x.toFixed(5), +r.y.toFixed(5)]; }) as Quad; return flat(qs) ? [[+(f - c.start).toFixed(2), qs]] : []; });
    await commit(pid, [{ type: "update", id: c.id, patch: { corners: { q, path: path2 } } }], "Stay on the screen", author, runId);
    const lost = to - (from + (seen.at(-1)?.[0] ?? 0)) > 0.3 || (seen[0]?.[0] ?? 0) > 0.3;
    tell(null);
    return { looks: path2.length, lost };
  } catch (e) { tell(null, (e as Error).message); throw e; }
}
