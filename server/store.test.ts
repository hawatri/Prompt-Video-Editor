import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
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
