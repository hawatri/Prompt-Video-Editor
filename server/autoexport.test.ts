import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import type { Run } from "./agents.ts";

process.env.EDITOR_PROJECTS = mkdtempSync(path.join(tmpdir(), "editor-auto-"));
process.env.EDITOR_SETTINGS = path.join(process.env.EDITOR_PROJECTS, "settings.json");
const { builds, remember } = await import("./autoexport.ts");
const { exportPrefs, saveSettings, settings } = await import("./settings.ts");
const { duplicateProject } = await import("./files.ts");
const { allExports, levelling } = await import("./render.ts");
const { exec, mediaPath } = await import("./media.ts");
const { commit, createProject, dir, flush, getProject, listProjects, patchAsset } = await import("./store.ts");

const run = (id: string, o: Partial<Run> = {}): Run => ({ id, projectId: "p", role: "Editor", name: id, slot: 0, prompt: "", model: "", status: "done", events: [], edits: 0, startedAt: 0, ...o });

test("a build is a finished request that changed something, once everyone is done", () => {
  const w = new Set(["a"]);
  assert.deepEqual(builds([run("a", { edits: 2 })], w), ["a"]);
  assert.deepEqual(builds([run("a")], w), [], "nothing was changed");
  assert.deepEqual(builds([run("a"), run("k", { parentId: "a", edits: 1 })], w), ["a"], "a specialist did the work");
  assert.deepEqual(builds([run("a", { edits: 2 }), run("k", { parentId: "a", status: "running" })], w), [], "the crew is still busy");
  assert.deepEqual(builds([run("a", { edits: 2, status: "stopped" })], w), []);
  assert.deepEqual(builds([run("a", { edits: 2, status: "error" })], w), []);
  assert.deepEqual(builds([run("old", { edits: 9 }), run("a", { edits: 1 })], w), ["a"], "earlier requests do not count again");
});

test("export choices are checked and remembered, and never lose the rest of the settings", async () => {
  const d = (await settings()).export;
  assert.equal(d.auto, false);
  assert.deepEqual(exportPrefs(d, { format: "exe", quality: "ultra", scale: 9, auto: "yes", level: 1 }), d);
  await saveSettings({ keys: { pexels: "abcdefgh1234" } });
  await saveSettings({ export: { auto: true, format: "hevc" } });
  const s = await settings();
  assert.deepEqual([s.export.auto, s.export.format, s.export.quality, s.keys.pexels], [true, "hevc", "best", "abcdefgh1234"]);
});

test("keeping only the newest removes earlier auto exports and nothing else", async () => {
  const { id } = await createProject("e"), f = (n: string) => dir(id, "exports", n);
  for (const n of ["mine.mp4", "one.mp4", "two.mp4", "three.mp4"]) writeFileSync(f(n), n);
  await remember(id, "one.mp4", false);
  await remember(id, "two.mp4", false);
  assert.ok(existsSync(f("one.mp4")));
  await remember(id, "three.mp4", true);
  assert.deepEqual((await allExports(id)).map((x) => x.name).sort(), ["mine.mp4", "three.mp4"]);
  assert.deepEqual(JSON.parse(readFileSync(dir(id, "auto-exports.json"), "utf8")), ["three.mp4"]);
});

test("a duplicate is independent of the project it came from", async () => {
  const { id } = await createProject("Reel");
  writeFileSync(mediaPath(id, "m_a.mp4"), "original"); writeFileSync(mediaPath(id, "m_a.proxy.mp4"), "light"); writeFileSync(mediaPath(id, "m_gone.mp4"), "left over");
  await patchAsset(id, { id: "m_a", name: "a", kind: "video", file: "m_a.mp4", proxy: "m_a.proxy.mp4", duration: 5, hasAudio: true, status: "ready" });
  await commit(id, [{ type: "add", clip: { id: "c", kind: "video", assetId: "m_a", trackId: "V1", start: 0, duration: 60 } }], "x", "you");
  const q = await duplicateProject(id);
  assert.notEqual(q.id, id);
  assert.equal(q.name, "Reel copy");
  assert.ok(!existsSync(mediaPath(q.id, "m_gone.mp4")));
  writeFileSync(mediaPath(q.id, "m_a.proxy.mp4"), "changed");
  assert.equal(readFileSync(mediaPath(id, "m_a.proxy.mp4"), "utf8"), "light");
  await commit(q.id, [{ type: "delete", ids: ["c"] }], "x", "you");
  assert.equal((await getProject(id)).clips.length, 1);
  assert.equal((await listProjects()).find((x) => x.id === id)!.cover, `/media/${id}/m_a.strip.jpg`);
  await patchAsset(id, { id: "m_a", status: "processing" });
  await assert.rejects(duplicateProject(id), /being prepared/);
  await flush();
});

test("loudness is brought to -14 LUFS without going over full scale, and silence is left alone", async () => {
  const f = (n: string) => path.join(process.env.EDITOR_PROJECTS!, n), make = (n: string, src: string) => exec("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", src, "-ac", "2", "-ar", "48000", f(n)]);
  await Promise.all([make("quiet.wav", "sine=f=500:d=6,volume=0.5"), make("none.wav", "anullsrc=d=3")]);
  assert.deepEqual(await levelling(f("none.wav")), []);
  await exec("ffmpeg", ["-v", "error", "-y", "-i", f("quiet.wav"), ...(await levelling(f("quiet.wav"))), f("out.wav")]);
  const gain = Number(/volume=(-?[\d.]+)dB/.exec((await levelling(f("out.wav")))[1])![1]);
  assert.ok(Math.abs(gain) < 0.6, `still ${gain} dB away`);
  assert.equal(statSync(f("out.wav")).size > 0, true);
});
