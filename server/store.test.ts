import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

process.env.EDITOR_PROJECTS = mkdtempSync(path.join(tmpdir(), "editor-test-"));
const { commit, createProject, flush, getProject, patchAsset, undo } = await import("./store.ts");

test("undo reverts edited words but keeps what the background jobs found", async () => {
  const { id } = await createProject("t");
  const words = [{ t: "helo", s: 0, e: 1 }];
  await patchAsset(id, { id: "v", name: "v", kind: "video", file: "v.mp4", duration: 5, hasAudio: true, status: "processing", transcript: { language: "en", words } });
  await commit(id, [{ type: "word", assetId: "v", index: 0, text: "hello" }], "fix", "you");
  await commit(id, [{ type: "words", assetId: "v", words: [{ t: "imported", s: 0, e: 1 }] }], "srt", "you");
  await patchAsset(id, { id: "v", proxy: "p.mp4", status: "ready" }); // finishes later
  const word = async () => (await getProject(id)).assets[0].transcript!.words[0].t;
  await undo(id, "undo");
  assert.equal(await word(), "hello");
  await undo(id, "undo");
  assert.equal(await word(), "helo");
  assert.equal((await getProject(id)).assets[0].proxy, "p.mp4");
  await undo(id, "redo");
  await undo(id, "redo");
  assert.equal(await word(), "imported");
  assert.equal((await getProject(id)).assets[0].status, "ready");
  await flush();
});

test("importing a .wav works, and the file itself is never touched or removed", async () => {
  const { exec, importPath, mediaPath, upgradeCopies, workWav } = await import("./media.ts");
  const src = path.join(process.env.EDITOR_PROJECTS!, "tone.wav");
  await exec("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=f=440:d=1", src]);
  const { id } = await createProject("wav"), a = await importPath(id, src);
  const state = async () => (await getProject(id)).assets.find((x) => x.id === a.id)!;
  const settled = async () => { for (let i = 0; i < 100 && (await state()).status === "processing"; i++) await new Promise((r) => setTimeout(r, 100)); };
  await settled();
  assert.equal((await state()).status, "ready");
  assert.notEqual(workWav(a.id), a.file);
  await patchAsset(id, { id: a.id, status: "error", error: "same as Input #0" }); // as left behind by the old version
  await upgradeCopies(id);
  assert.equal((await state()).status, "ready");
  assert.ok(existsSync(mediaPath(id, a.file)) && existsSync(src));
  await flush();
});
