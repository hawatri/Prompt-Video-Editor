import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { projectDuration } from "../shared/model.ts";

process.env.EDITOR_PROJECTS = mkdtempSync(path.join(tmpdir(), "editor-shorts-"));
process.env.EDITOR_SETTINGS = path.join(process.env.EDITOR_PROJECTS, "settings.json");
process.env.EDITOR_PERSON_MODEL = path.join(process.env.EDITOR_PROJECTS, "none.onnx");
const { enqueue, keepOpening, madeFrom, makeShorts, polish, pump, shareMedia } = await import("./shorts.ts");
const { deleteProject, duplicateProject } = await import("./files.ts");
const { mediaPath } = await import("./media.ts");
const { commit, createProject, dir, flush, getProject, listProjects, patchAsset, patchFrom, undo } = await import("./store.ts");
const { editText } = await import("../shared/shorts.ts");
const { createHash } = await import("node:crypto");
const sha = (x: string) => createHash("sha1").update(x).digest("hex").slice(0, 16);

async function talk() {
  const { id } = await createProject("Talk", { width: 1920, height: 1080 }), words = Array.from({ length: 160 }, (_, i) => ({ t: i % 8 === 7 ? "end." : `w${i}`, s: Math.floor(i / 8) * 5 + (i % 8) * 0.5, e: Math.floor(i / 8) * 5 + (i % 8) * 0.5 + 0.45 }));
  for (const f of ["m_v.mp4", "m_v.view.mp4", "m_v.mini.mp4", "m_v.peaks", "m_v.listen.wav", "m_gone.mp4"]) writeFileSync(mediaPath(id, f), f);
  await patchAsset(id, { id: "m_v", name: "talk.mp4", kind: "video", file: "m_v.mp4", proxy: "m_v.view.mp4", mini: "m_v.mini.mp4", width: 1920, height: 1080, duration: 100, hasAudio: true, status: "ready", transcriptStatus: "done", transcript: { language: "en", words }, silences: Array.from({ length: 20 }, (_, i) => [i * 5 + 3.95, i * 5 + 5]) });
  return id;
}
const pick = (from: number, to: number, title = "One") => ({ from, to, title, hook: "Look at this" });
const settled = async (id: string) => { for (let i = 0; i < 100 && (await getProject(id)).from!.todo?.includes("frame"); i++) await new Promise((r) => setTimeout(r, 20)); };

test("shorts are projects of their own that share the files and know where they came from", async () => {
  const id = await talk(), made = await makeShorts(id, [pick(10, 34, "First"), pick(50, 74, "Second")], { media: "m_v", run: "r1" });
  assert.equal(made.length, 2);
  const s = await getProject(made[0].id);
  await settled(s.id);
  assert.deepEqual([s.name, s.width, s.height, s.from!.id, s.from!.kind, s.from!.media], ["First", 1080, 1920, id, "short", "m_v"]);
  assert.equal(s.assets[0].transcript!.words.length, 160);
  assert.deepEqual(readdirSync(mediaPath(s.id)).sort(), ["m_v.mini.mp4", "m_v.mp4", "m_v.peaks", "m_v.view.mp4"]);
  assert.equal(statSync(mediaPath(s.id, "m_v.mini.mp4")).ino, statSync(mediaPath(id, "m_v.mini.mp4")).ino, "linked, not copied");
  assert.equal((await getProject(id)).clips.length, 0, "the source is left alone");
  assert.equal((await listProjects()).find((x) => x.id === s.id)!.from!.name, "Talk");
  const m = await madeFrom(id);
  assert.deepEqual(m.shorts.map((x) => [x.name, x.state, x.polished]), [["First", "ready", false], ["Second", "ready", false]]);
  await assert.rejects(makeShorts(id, [pick(12, 34)], { media: "m_v", run: "r1" }), /already made/);
  await assert.rejects(makeShorts(id, [pick(20, 44), pick(500, 540)], { media: "m_v" }), /Nothing was made yet[\s\S]*Short 2/);
  assert.equal((await madeFrom(id)).shorts.length, 2, "all or nothing");
  await assert.rejects(makeShorts(id, [pick(10, 34)]), /timeline is empty/);
  assert.equal((await duplicateProject(s.id)).from, undefined);
  await deleteProject(id);
  assert.equal((await getProject(s.id)).clips.length > 0, true, "a short outlives its source");
  assert.equal(readFileSync(mediaPath(s.id, "m_v.mp4"), "utf8"), "m_v.mp4");
  await flush();
});

test("two agents at once, the rest wait, and what a restart cut off is shown as paused", async () => {
  const id = await talk(), made = await makeShorts(id, [pick(0, 14), pick(20, 34), pick(40, 54), pick(60, 74)], { media: "m_v" }), started: string[] = [];
  for (const m of made) { await settled(m.id); await patchFrom(m.id, { todo: ["agent"] }); }
  assert.deepEqual((await madeFrom(id)).shorts.map((x) => x.state), ["paused", "paused", "paused", "paused"]);
  await patchFrom(made[2].id, { todo: ["frame", "agent"] }); // cut off while it was being framed
  await madeFrom(id);
  await settled(made[2].id);
  assert.deepEqual((await getProject(made[2].id)).from!.todo, ["agent"], "framing goes on by itself, an agent does not");
  const start = async (p: { id: string }) => { started.push(p.id); if (p.id === made[0].id) throw new Error("No agent today"); return { id: "r_" + p.id, status: "running" }; };
  // the real starter must not run here: fill the line first, then pump with this one
  const line = (made as { id: string }[]).map((m) => m.id);
  await fill(line, start);
  assert.deepEqual(started, line.slice(0, 3));
  const now = (await madeFrom(id)).shorts;
  assert.deepEqual(now.map((x) => x.state), ["problem", "working", "working", "waiting"]);
  assert.match(now[0].note!, /No agent today/);
  await polish(made[3].id, true);
  assert.equal((await madeFrom(id)).shorts[3].state, "ready");
  await flush();
});
/** Put projects in line without letting the default starter take them. */
async function fill(ids: string[], start: (p: { id: string }) => Promise<{ id: string; status: string }>) { const { hold } = await import("./shorts.ts"); hold(() => ids.forEach(enqueue)); await pump(start); }

test("keeping an opening is one step in the original, brings its files, and can be undone", async () => {
  const id = await talk();
  await commit(id, [{ type: "add", clip: { id: "c", kind: "video", assetId: "m_v", trackId: "V1", start: 0, duration: 3000 } }], "Cut", "you");
  const p = await getProject(id), v = await createProject("Talk, other", { ...structuredClone({ ...p, id: undefined, name: undefined, updatedAt: undefined }), from: { id, name: "Talk", kind: "opening", at: 1, idea: "Question on screen", base: sha(editText(p)) } } as never);
  await shareMedia(id, v.id, p.assets);
  writeFileSync(mediaPath(v.id, "m_new.png"), "new");
  await patchAsset(v.id, { id: "m_new", name: "new.png", kind: "image", file: "m_new.png", duration: 0, hasAudio: false, status: "ready" });
  await commit(v.id, [{ type: "cutRange", from: 0, to: 60 }, { type: "add", clip: { kind: "image", assetId: "m_new", trackId: "V2", start: 0, duration: 60 } }, { type: "word", assetId: "m_v", index: 5, text: "fixed" }], "Opening", "agent");
  await keepOpening(v.id);
  const k = await getProject(id);
  assert.equal(projectDuration(k), 2940);
  assert.equal(k.assets[0].transcript!.words[5].t, "fixed");
  assert.equal(readFileSync(mediaPath(id, "m_new.png"), "utf8"), "new");
  assert.equal(editText(k), editText(await getProject(v.id)));
  await undo(id, "undo");
  const back = await getProject(id);
  assert.deepEqual([projectDuration(back), back.clips.length, back.assets[0].transcript!.words[5].t], [3000, 1, "w5"]);
  await commit(id, [{ type: "cutRange", from: 600, to: 900 }], "Mine", "you");
  await assert.rejects(keepOpening(v.id), /changed after/);
  await keepOpening(v.id, true);
  assert.equal(projectDuration(await getProject(id)), 2940);
  assert.ok(statSync(dir(v.id)).isDirectory(), "nothing is deleted");
  await flush();
});
