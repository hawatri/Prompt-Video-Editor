import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const root = mkdtempSync(path.join(tmpdir(), "editor-safe-"));
process.env.EDITOR_PROJECTS = path.join(root, "projects");
process.env.EDITOR_SETTINGS = path.join(root, "settings.json");
const { io, peek, readSafe, replaceFile } = await import("./safe.ts");
const { commit, createProject, dir, flush, getProject, history, listProjects, onMessage, patchAsset, trail, troubles, undo } = await import("./store.ts");
const { allExports, dismissExport } = await import("./render.ts");
const { listRuns } = await import("./agents.ts");
const { resumeMedia } = await import("./media.ts");
const { sweep } = await import("./recover.ts");

const fails = (code: string) => Object.assign(new Error(code), { code }), real = { ...io };
const text = (id: string, n: number) => commit(id, [{ type: "add", clip: { id: "c" + n, kind: "text", text: "t" + n, start: n * 30, duration: 30 } }], "Add " + n, "you");

test("a file is replaced whole, with the version before it beside it", async () => {
  const f = path.join(root, "a.json");
  await Promise.all([1, 2, 3].map((n) => replaceFile(f, JSON.stringify({ n }), { keep: true })));
  assert.deepEqual([JSON.parse(readFileSync(f, "utf8")).n, JSON.parse(readFileSync(f + ".bak", "utf8")).n], [3, 2]);
  assert.deepEqual(readdirSync(root).filter((x) => /tmp|new/.test(x)), []);
});

test("a file in use is waited for, a full disk is said in plain words, and the old file stays", async () => {
  const f = path.join(root, "b.json");
  await replaceFile(f, `{"n":1}`);
  let n = 0;
  io.rename = (async (a: string, b: string) => { if (n++ < 3) throw fails("EPERM"); return real.rename(a, b); }) as typeof io.rename;
  await replaceFile(f, `{"n":2}`);
  assert.equal(readFileSync(f, "utf8"), `{"n":2}`);
  io.rename = real.rename;
  io.open = (async () => { throw fails("ENOSPC"); }) as unknown as typeof io.open;
  await assert.rejects(replaceFile(f, `{"n":3}`), /disk is full/);
  io.open = real.open;
  assert.equal(readFileSync(f, "utf8"), `{"n":2}`);
});

test("a damaged file is restored from the best copy and kept aside; without a copy it is left alone", async () => {
  const f = path.join(root, "c.json"), age = (x: { n: number }) => x.n;
  writeFileSync(f, `{"n":`); writeFileSync(f + ".bak", `{"n":4}`); writeFileSync(f + ".tmp", `{"n":5}`);
  assert.deepEqual(await peek(f, undefined, age), { value: { n: 5 }, state: "restored" });
  assert.equal(readFileSync(f, "utf8"), `{"n":`, "looking changes nothing");
  await readSafe(f, undefined, age);
  assert.equal(readFileSync(f, "utf8"), `{"n":5}`);
  assert.equal(readFileSync(path.join(root, readdirSync(root).find((x) => x.startsWith("c.damaged-"))!), "utf8"), `{"n":`);
  const g = path.join(root, "d.json");
  assert.equal((await readSafe(g)).state, "none");
  writeFileSync(g, "");
  assert.equal((await readSafe(g)).state, "damaged");
  assert.equal(readFileSync(g, "utf8"), "");
});

test("when saving fails the person is told, and it is saved as soon as it can be", async () => {
  const said: any[] = [], { id } = await createProject("full");
  onMessage((p, m) => { if (p === id && m.type === "trouble") said.push(m.text); });
  io.open = (async () => { throw fails("ENOSPC"); }) as unknown as typeof io.open;
  await text(id, 1);
  for (let i = 0; i < 50 && !said.length; i++) await new Promise((r) => setTimeout(r, 20));
  assert.match(said[0], /Not saved: The disk is full/);
  assert.equal(troubles(id).length, 1, "a window opened now hears it too");
  await text(id, 2); // editing goes on
  io.open = real.open;
  await flush();
  assert.equal(said.at(-1), null);
  assert.equal(JSON.parse(readFileSync(dir(id, "project.json"), "utf8")).clips.length, 2);
});

test("the undo history on disk is the one in memory, also after undoing and after background facts", async () => {
  const { id } = await createProject("steps"), { unfold } = await import("../shared/steps.ts");
  const onDisk = async () => { await flush(); const h = JSON.parse(readFileSync(dir(id, "history.json"), "utf8")); return unfold(JSON.parse(readFileSync(dir(id, "project.json"), "utf8")), h); };
  const plain = (x: unknown) => JSON.parse(JSON.stringify(x)), check = async () => { const d = await onDisk(), m = await trail(id); for (const k of ["undo", "redo"] as const) assert.deepEqual(plain(d[k].map((e) => e.before)), plain(m[k].map((e) => e.before)), k); return d; };
  await patchAsset(id, { id: "v", name: "v", kind: "video", file: "v.mp4", duration: 5, hasAudio: true, status: "processing", transcript: { language: "en", words: [{ t: "helo", s: 0, e: 1 }, { t: "you", s: 1, e: 2 }] } });
  for (const n of [1, 2, 3]) await text(id, n);
  await commit(id, [{ type: "word", assetId: "v", index: 0, text: "hello" }], "fix", "you");
  assert.equal((await check()).undo.length, 4);
  await undo(id, "undo"); await undo(id, "undo");
  await check();
  await patchAsset(id, { id: "v", status: "ready", proxy: "p.mp4", transcript: { language: "en", words: [{ t: "new", s: 0, e: 1 }] } });
  const d = await check();
  assert.deepEqual([d.undo.length, d.redo.length, d.undo[0].before.assets[0]?.proxy], [2, 2, "p.mp4"]);
  await undo(id, "redo"); await text(id, 9);
  assert.equal((await check()).redo.length, 0);
  assert.equal((await history(id)).done.length, 4);
});

test("one damaged project neither hides itself nor the others", async () => {
  const a = await createProject("Good"), folder = path.join(process.env.EDITOR_PROJECTS!, "Holiday p_broken1");
  mkdirSync(folder); writeFileSync(path.join(folder, "project.json"), `{"id":"p_bro`);
  mkdirSync(path.join(process.env.EDITOR_PROJECTS!, "Husk p_empty1", "media"), { recursive: true }); // killed before anything was written
  const l = await listProjects();
  assert.ok(l.some((p) => p.id === a.id && !p.damaged));
  assert.deepEqual(l.filter((p) => p.damaged).map((p) => [p.id, p.name]), [["p_broken1", "Holiday"]]);
  await assert.rejects(getProject("p_broken1"), /damaged/);
  await assert.rejects(getProject("p_empty1"), /not found/);
  assert.equal(readFileSync(path.join(folder, "project.json"), "utf8"), `{"id":"p_bro`);
});

test("runs and exports that were cut off are shown as stopped", async () => {
  const { id } = await createProject("cut off"), options = { format: "mp4", quality: "good", scale: 1, range: false, captions: true };
  const run = { id: "r_1", projectId: id, role: "Editor", name: "x", slot: 0, prompt: "p", model: "", status: "running", events: [{ kind: "tool", id: "t", label: "Editing", status: "running" }], edits: 1, startedAt: 1 };
  writeFileSync(dir(id, "runs.json"), JSON.stringify([run]));
  const [r, twice] = await Promise.all([listRuns(id), listRuns(id)]);
  assert.deepEqual([r[0].status, r[0].interrupted, (r[0].events[0] as { status: string }).status, twice.length], ["stopped", true, "error", 1]);
  writeFileSync(dir(id, "exports", "whole.mp4"), "x");
  writeFileSync(dir(id, "exports.json"), JSON.stringify([{ id: "x_1", name: "half.mp4", options }, { id: "x_2", name: "whole.mp4", options }]));
  assert.deepEqual((await allExports(id)).map((x) => [x.name, x.status]), [["half.mp4", "stopped"], ["whole.mp4", "done"]]);
  await dismissExport(id, "x_1");
  assert.deepEqual(JSON.parse(readFileSync(dir(id, "exports.json"), "utf8")), []);
});

test("half-made files from before this start are cleared away, everything else stays", async () => {
  const { id } = await createProject("sweep"), f = (...x: string[]) => dir(id, ...x), old = ["media/part-m_a.mp4", "media/m_b.tmp-person.mp4", "parts/tmp-x.mp4", "parts/list-1.txt", "cache/tmp-1.mp4"], stay = ["media/m_b.mp4", "media/m_left.mp4", "parts/abc.mp4", "cache/preview-1.mp4", "exports/film.mp4", "media/part-m_new.mp4"];
  for (const d of ["parts", "cache", "exports/film.mp4.parts-ab"]) mkdirSync(f(d), { recursive: true });
  for (const x of [...old, ...stay]) { writeFileSync(f(x), "x"); if (!x.includes("new")) utimesSync(f(x), 1000, 1000); }
  utimesSync(f("exports/film.mp4.parts-ab"), 1000, 1000);
  await sweep(id);
  assert.deepEqual([...old, "exports/film.mp4.parts-ab"].filter((x) => existsSync(f(x))), []);
  assert.deepEqual(stay.filter((x) => !existsSync(f(x))), []);
});

test("an import that was cut off is finished, or marked when its file is gone", async () => {
  const { exec, mediaPath } = await import("./media.ts"), { id } = await createProject("import");
  await exec("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=f=440:d=1", mediaPath(id, "m_a.wav")]);
  const base = { kind: "audio" as const, duration: 1, hasAudio: true, status: "processing" as const };
  await patchAsset(id, { id: "m_a", name: "a", file: "m_a.wav", ...base });
  await patchAsset(id, { id: "m_b", name: "b", file: "m_b.wav", ...base });
  await resumeMedia(id);
  const get = async (x: string) => (await getProject(id)).assets.find((a) => a.id === x)!;
  for (let i = 0; i < 100 && (await get("m_a")).status === "processing"; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal((await get("m_a")).status, "ready");
  assert.ok((await get("m_a")).silences && existsSync(mediaPath(id, "m_a.db")));
  assert.match((await get("m_b")).error!, /missing/);
  await flush();
});
