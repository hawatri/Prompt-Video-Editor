import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const root = mkdtempSync(path.join(tmpdir(), "editor-taste-"));
process.env.EDITOR_PROJECTS = path.join(root, "projects");
process.env.EDITOR_SETTINGS = path.join(root, "settings.json");
const { commit, createProject, flush, getProject, undoRun } = await import("./store.ts");
const { changeTaste, learn, tasteList, tasteNote } = await import("./taste.ts");

let n = 0;
/** The agents add captions, the person makes them bigger. */
async function video(size: number, wide = false) {
  const { id } = await createProject("My secret holiday", wide ? { width: 1920, height: 1080 } : {}), c = "c" + ++n;
  await commit(id, [{ type: "add", clip: { id: c, kind: "captions", start: 0, duration: 90, fontSize: 50, trackId: "V4" } }], "Captions", "agent", "run" + n);
  await commit(id, [{ type: "update", id: c, patch: { fontSize: size } }], "Size", "you");
  await learn(id);
  return { id, run: "run" + n };
}
const note = async (id: string, role = "Caption artist") => tasteNote(await getProject(id), role, [], true);

test("learned from two videos, told to the right agents, removed for good, and switched off", async () => {
  const a = await video(86.4);
  assert.equal(await note(a.id), "", "once is not enough");
  const b = await video(86.4);
  assert.match(await note(b.id), /This comes last.*\n- Captions: font_size about 8% of the frame width \(86 px here\)/);
  assert.equal(await note(b.id, "Colourist"), "");
  assert.equal(await note((await video(100, true)).id), "", "wide videos are separate");
  const file = readFileSync(path.join(root, "taste.json"), "utf8");
  assert.ok(!/secret|holiday/i.test(file));

  const [line] = (await tasteList()).learned;
  assert.deepEqual([line.shape, line.group, line.projects], ["vertical", "Captions", 2]);
  await changeTaste({ edit: { id: line.id, text: "Big captions\nplease" } });
  assert.match(await note(b.id), /- Big captions please$/);
  await changeTaste({ on: false });
  assert.equal(await note(b.id), "");
  await changeTaste({ on: true, remove: line.id });
  await learn(a.id); await learn(b.id); // the same old changes are still in the undo history
  assert.equal((await tasteList()).learned.length, 0);
  assert.equal(await note(b.id), "");
  await new Promise((r) => setTimeout(r, 5));
  await video(86.4); await video(86.4);
  assert.equal((await tasteList()).learned.length, 1, "seen anew");
  await flush();
});

test("undoing a whole request counts, and the person's own rules reach everyone", async () => {
  for (let i = 0; i < 2; i++) { const { id } = await createProject("x"), run = "undone" + i; await commit(id, [{ type: "add", clip: { kind: "text", text: "Hi", start: 0, duration: 60, trackId: "V3" } }], "Title", "agent", run); await undoRun(id, new Set([run])); await learn(id); }
  assert.ok((await tasteList()).learned.some((x) => /use fewer/.test(x.text)));
  await changeTaste({ add: "  Never use\u0000 emoji " });
  const { id } = await createProject("y");
  for (const role of ["Colourist", "Editor", "Lead editor"]) assert.match(await note(id, role), /- Never use emoji/);
  await assert.rejects(changeTaste({ add: " " }), /Write/);
  await assert.rejects(changeTaste({ add: "x".repeat(300) }), /under/);
  await assert.rejects(changeTaste({ edit: { id: "vertical/__proto__", text: "x" } }), /no longer/);
  await flush();
});

test("agents have no way to write rules", async () => {
  assert.ok(!/taste/i.test(readFileSync(path.join(import.meta.dirname, "mcp.ts"), "utf8")), "no tool touches them");
  const hidden = readFileSync(path.join(import.meta.dirname, "..", "src", "remotion", "Motion.tsx"), "utf8");
  for (const x of ["fetch", "XMLHttpRequest", "WebSocket", "navigator", "document"]) assert.ok(hidden.includes(`"${x}"`), `their graphics cannot reach ${x}`);
});
