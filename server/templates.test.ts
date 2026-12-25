import assert from "node:assert/strict";
import test from "node:test";
import { newProject } from "../shared/model.ts";
import { applyOps } from "../shared/ops.ts";
import { compareStyles } from "./reference.ts";
import { design, kitList, mentioned, readTemplate, templateNote, templates } from "./templates.ts";

test("every installed template has a name, a drawing and readable design notes without shell commands", async () => {
  const all = await templates();
  assert.equal(all.filter((t) => !t.own).length, 31);
  for (const t of all) {
    assert.ok(t.name && t.about && t.art.split(" ").length >= 4, t.id);
    const s = await readTemplate(t.id);
    assert.ok(s.length > 4000 && s.length < 60_000, `${t.id} ${s.length}`);
    assert.doesNotMatch(s.split("---- The template ----")[1], /```(bash|sh)/, t.id);
  }
  assert.match(await kitList(), /bed-calm[\s\S]*whoosh-1[\s\S]*burn-02/);
});

test("templates are found in a request, and only real ones", () => {
  const all = [{ id: "glowing-keywords" }, { id: "simple-cuts" }];
  assert.deepEqual(mentioned("Use @glowing-keywords, then /simple-cuts. Mail me@simple-cuts and 1/2", all), ["glowing-keywords", "simple-cuts"]);
  assert.deepEqual(mentioned("@nothing here", all), []);
});

test("agents hear about chosen and named templates, and about nothing when there are none", async () => {
  const p = newProject("p", "t");
  assert.deepEqual(await templateNote(p, "trim the second clip"), { ids: [], note: "" });
  const q = applyOps(p, [{ type: "project", patch: { templates: ["museum-poster-reel", "museum-poster-reel", "../x"] } }]).project;
  assert.deepEqual(q.templates, ["museum-poster-reel"]);
  const r = await templateNote(q, "make it like @glowing-keywords");
  assert.deepEqual(r.ids, ["glowing-keywords", "museum-poster-reel"]);
  assert.match(r.note, /in the request: glowing-keywords[\s\S]*for this project: museum-poster-reel/);
  assert.equal(applyOps(q, [{ type: "project", patch: { templates: [] } }]).project.templates, undefined);
});

test("a template can never read files outside its folder", async () => {
  for (const f of ["../../package.json", "..\\kit\\x.md", "C:/Windows/win.ini"]) await assert.rejects(readTemplate("glowing-keywords", f), /not in this template/);
  await assert.rejects(readTemplate("../server"), /No template/);
});

test("program instructions are left out of the design notes", () => {
  const s = design("---\nname: x\n---\n# X\n## Needs\n- a Mac\n## Look\nBold.\n```bash\nrm -rf x\n```\n```css\na{}\n```\n## Files\nz");
  assert.match(s, /## Look\nBold\.[\s\S]*a\{\}/);
  assert.doesNotMatch(s, /Mac|rm -rf|Files/);
});

test("each reference can be for one thing", () => {
  const p = newProject("p", "t"), a = (id: string) => ({ id, name: id + ".mp4", kind: "video" as const, file: id, duration: 9, hasAudio: true, status: "ready" as const });
  p.assets.push(a("m1"), a("m2"));
  const q = applyOps(p, [{ type: "assetRole", id: "m1", role: "reference", aim: "pace" }, { type: "assetRole", id: "m2", role: "reference" }]).project;
  assert.match(compareStyles(q.assets.map((x) => ({ a: x, s: { cuts: [], frames: [], text: "", shot: 1.2 } }))), /m1 "m1\.mp4" for its pacing and cuts: median shot 1\.2s\n2\. m2 "m2\.mp4": median/);
  const back = applyOps(q, [{ type: "assetRole", id: "m1", role: null }]).project.assets[0];
  assert.equal(back.aim ?? back.role, undefined);
});
