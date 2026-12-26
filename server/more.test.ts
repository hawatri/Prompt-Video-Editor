import assert from "node:assert/strict";
import { createWriteStream, createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";

process.env.EDITOR_PROJECTS = mkdtempSync(path.join(tmpdir(), "editor-more-"));
process.env.EDITOR_SETTINGS = path.join(process.env.EDITOR_PROJECTS, "settings.json");
const { header, packName, packProject, readHeader, unpackProject } = await import("./pack.ts");
const { judge } = await import("./quality.ts");
const { keepVersion, listVersions, restoreVersion, dropVersion } = await import("./versions.ts");
const { knocks } = await import("./guests.ts");
const { controlsOf } = await import("./motion.ts");
const { publicSettings, saveSettings, settings } = await import("./settings.ts");
const { mediaPath } = await import("./media.ts");
const { commit, createProject, flush, getProject } = await import("./store.ts");
const title = (id: string, text: string) => ({ type: "add" as const, clip: { id, kind: "text" as const, text, start: 0, duration: 60 } });

test("a project survives being packed into one file and opened again", async () => {
  const p = await createProject("Pâck me / now");
  mkdirSync(mediaPath(p.id), { recursive: true });
  writeFileSync(mediaPath(p.id, "a1.png"), Buffer.alloc(1500, 7));
  await commit(p.id, [{ type: "addAsset", asset: { id: "a1", name: "Dot.png", file: "a1.png", kind: "image", duration: 0, status: "ready" } as never }, title("c1", "Hello")], "Fill", "you");
  await flush();
  const f = path.join(process.env.EDITOR_PROJECTS!, "x.pvproject"), out = createWriteStream(f);
  await packProject(p.id, out); if (!out.writableFinished) { out.end(); await new Promise((ok) => out.once("finish", ok)); }
  const q = await unpackProject(createReadStream(f));
  assert.notEqual(q.id, p.id);
  assert.equal(q.clips.find((c) => c.kind === "text")?.text, "Hello");
  assert.deepEqual(readFileSync(mediaPath(q.id, "a1.png")), Buffer.alloc(1500, 7));
  assert.ok(!/[\\/]/.test(packName(p)));
});
test("a packed file cannot write outside its project", async () => {
  const evil = Buffer.from("bad"), body = Buffer.concat([header("../../evil.txt", evil.length), evil, Buffer.alloc(512 - evil.length), Buffer.alloc(1024)]);
  assert.equal(readHeader(header("media/a.png", 12))?.name, "media/a.png");
  await assert.rejects(unpackProject(Readable.from([body])));
  assert.ok(!existsSync(path.join(process.env.EDITOR_PROJECTS!, "..", "evil.txt")) && !existsSync(path.join(process.env.EDITOR_PROJECTS!, "evil.txt")));
  await assert.rejects(unpackProject(Readable.from([Buffer.from("not a project at all")])));
});
test("versions keep the video and bring it back", async () => {
  const p = await createProject("V");
  await commit(p.id, [title("c1", "One")], "One", "you");
  const v = (await keepVersion(p.id, "First"))!;
  await commit(p.id, [{ type: "delete", ids: ["c1"] }], "Gone", "you");
  assert.equal((await getProject(p.id)).clips.length, 0);
  await restoreVersion(p.id, v.id, "you");
  assert.equal((await getProject(p.id)).clips[0].text, "One");
  assert.ok((await listVersions(p.id)).some((x) => x.name === "First" && !x.auto));
  await dropVersion(p.id, v.id);
  assert.ok(!(await listVersions(p.id)).some((x) => x.id === v.id));
});
test("the check of a finished file names real faults and leaves meant ones alone", async () => {
  const p = await createProject("Q"), fine = { seconds: 10, black: [], still: [], quiet: [], lufs: -14, peak: -1.5 };
  await commit(p.id, [{ type: "add", clip: { id: "c1", kind: "text", text: "x", start: 0, duration: 300 } }], "x", "you");
  const q = await getProject(p.id);
  assert.deepEqual(judge(q, 0, 300, fine).notes, []);
  assert.equal(judge(q, 0, 300, { ...fine, seconds: 7 }).ok, false);
  assert.ok(judge(q, 0, 300, { ...fine, peak: 0.6 }).notes.length);
});
test("outside programs get in only when allowed and with the right key", async () => {
  await saveSettings({ guests: false });
  const old = (await settings()).guests.key;
  assert.equal(await knocks(old), false); assert.equal(await knocks(""), false);
  await saveSettings({ guests: true });
  const key = (await settings()).guests.key;
  assert.ok(key.length >= 16); assert.equal(await knocks(key), true); assert.equal(await knocks(key.slice(1)), false);
  await saveSettings({ guests: "new" });
  assert.equal(await knocks(key), false);
});
test("new service keys are kept but never shown", async () => {
  await saveSettings({ keys: { fal: "fal-secret-1", uploadpost: "up-secret-2" }, terms: ["Zoë", " ", "Kubernetes"] });
  const seen = JSON.stringify(await publicSettings());
  assert.ok(!seen.includes("secret")); assert.ok(seen.includes("Kubernetes"));
});
test("a graphic says which settings it has, and odd code gives none", () => {
  const l = controlsOf(`const controls = { size: { type: "number", label: "Size", value: 5, min: 1, max: 9 }, on: { type: "switch", label: "On", value: true } };\nfunction Graphic() { return null; }`);
  assert.deepEqual(l?.map((c) => [c.key, c.type, c.value]), [["size", "number", 5], ["on", "switch", true]]);
  assert.ok(!controlsOf("function Graphic() { return null; }")?.length);
});
test("a sharper file is at least Full HD, at most 4K, and keeps the shape and the words", async () => {
  const { piece, target } = await import("./sharper.ts");
  assert.deepEqual(target(640, 360), [1920, 1080]); assert.deepEqual(target(1080, 1920), [2160, 3840]); assert.deepEqual(target(3840, 2160), [3840, 2160]);
  const a = { id: "a", transcript: { language: "en", words: [{ t: "one", s: 0, e: 1 }, { t: "two", s: 4, e: 5 }, { t: "three", s: 9, e: 10 }] } } as never, w = piece(a, 3, 7).transcript!.words;
  assert.deepEqual(w.map((x) => [x.t, x.s, x.e]), [["two", 1, 2]]);
});
test("HDR export keeps plain HDR clips at the bottom, and says no to the others", async () => {
  const { hinders, lands, split } = await import("./hdr.ts"), { applyOps } = await import("../shared/ops.ts"), { newProject } = await import("../shared/model.ts");
  const p = newProject("h", "h"); p.width = 1280; p.height = 720; p.assets.push({ id: "v", name: "v", kind: "video", file: "v.mp4", duration: 20, width: 1920, height: 1080, hdr: true, status: "ready" } as never);
  const base = applyOps(p, [{ type: "add", clip: { id: "a", kind: "video", assetId: "v", start: 0, duration: 60 } }, title("t", "Hi")]).project, a = (q: typeof p) => q.clips.find((c) => c.id === "a")!, but = (patch: object) => { const q = applyOps(base, [{ type: "update", id: "a", patch }]).project; return hinders(q, a(q)); };
  assert.equal(hinders(base, a(base)), null);
  for (const x of [{ look: "cinematic" }, { fx: "vhs" }, { brightness: 1.2 }, { fadeIn: 10 }, { flipX: true }, { keyframes: { scale: [{ f: 0, v: 1 }, { f: 9, v: 2 }] } }]) assert.ok(but(x), JSON.stringify(x));
  assert.equal(but({ scale: 1.5, volume: 0.4 }), null);
  const s = split(base); assert.equal(s.keep.length, 1); assert.equal(s.over.clips.find((c) => c.id === "a")!.opacity, 0); assert.equal(s.over.clips.find((c) => c.id === "t")!.opacity, base.clips.find((c) => c.id === "t")!.opacity);
  assert.deepEqual(lands(base, a(base), base.assets[0], 1280, 720), { w: 1280, h: 720, x: 0, y: 0 });
  assert.deepEqual(lands(base, { ...a(base), scale: 0.5, x: 320 }, base.assets[0], 1280, 720), { w: 640, h: 360, x: 640, y: 180 });
});
