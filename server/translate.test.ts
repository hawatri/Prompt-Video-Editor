import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { newProject } from "../shared/model.ts";
import { type Op, applyOps } from "../shared/ops.ts";
import type { Task } from "../shared/translate.ts";

process.env.EDITOR_PROJECTS = mkdtempSync(path.join(tmpdir(), "editor-lang-"));
process.env.EDITOR_LIBRARY = path.join(process.env.EDITOR_PROJECTS, "library");
process.env.EDITOR_SETTINGS = path.join(process.env.EDITOR_PROJECTS, "settings.json");
const { checkBatch } = await import("./translate.ts");
const { pieceKey, soundKey } = await import("./cache.ts");
const { langsOfVoice, parseEspeak, parseSay, parseWindows, voiceFile } = await import("./voices.ts");

const task = (id: string, seconds = 2): Task => ({ id, assetId: "v", from: 0, to: 1, src: "x", why: "new", at: 0, seconds, max: 40 });

test("a batch of translations is taken whole or not at all", () => {
  const want = [task("a"), task("b"), task("c", 0.5)], ok = [{ id: "a", text: "Hola" }, { id: "b", text: "Adiós" }, { id: "c", text: "Sí" }];
  assert.deepEqual(checkBatch(want, ok, "es"), { errors: [], notes: [] });
  assert.match(checkBatch(want, ok.slice(1), "es").errors.join(), /Missing: a/);
  assert.match(checkBatch(want, [...ok, { id: "z", text: "x" }], "es").errors.join(), /Not asked for: z/);
  assert.match(checkBatch(want, [...ok, ok[0]], "es").errors.join(), /twice: a/);
  assert.match(checkBatch(want, [{ id: "a", text: " … " }, ...ok.slice(1)], "es").errors.join(), /Empty: a/);
  assert.match(checkBatch(want, ok, "hi").errors.join(), /letters of Hindi/);
  assert.match(checkBatch(want, [...ok.slice(0, 2), { id: "c", text: "Esto es demasiado largo para medio segundo" }], "es").notes.join(), /shorten.*: c$/);
});

test("the smooth preview is drawn again when a translation changes, and only where", () => {
  const p0 = newProject("p", "t"), words = Array.from({ length: 10 }, (_, i) => ({ t: `w${i}.`, s: i, e: i + 0.5 }));
  p0.assets.push({ id: "v", name: "v", kind: "video", file: "v.mp4", duration: 10, hasAudio: true, status: "ready", transcript: { language: "en", words } });
  const run = (p: typeof p0, ...ops: Op[]) => applyOps(p, ops).project;
  const p = run(p0, { type: "add", clip: { id: "a", kind: "video", assetId: "v", start: 0, duration: 300 } }, { type: "add", clip: { id: "k", kind: "captions", start: 0, duration: 300 } });
  const es: Op = { type: "translate", assetId: "v", lang: "es", segs: [{ from: 0, to: 1, t: "uno" }, { from: 8, to: 9, t: "ocho" }] };
  assert.equal(pieceKey(run(p, es), 0, 60), pieceKey(p, 0, 60), "not on screen, so nothing to draw");
  const q = run(p, es, { type: "update", id: "k", patch: { lang: "es" } }), r = run(q, { type: "translate", assetId: "v", lang: "es", segs: [{ from: 0, to: 1, t: "UNO" }] });
  assert.notEqual(pieceKey(q, 0, 60), pieceKey(p, 0, 60)); assert.notEqual(pieceKey(r, 0, 60), pieceKey(q, 0, 60)); assert.equal(pieceKey(r, 240, 300), pieceKey(q, 240, 300));
  const n = run(q, { type: "nest", ids: ["a", "k"] });
  assert.notEqual(pieceKey(run(n, { type: "translate", assetId: "v", lang: "es", segs: [{ from: 0, to: 1, t: "UNO" }] }), 0, 60), pieceKey(n, 0, 60), "also inside a nested clip");
  const low = run(q, { type: "update", id: "a", patch: { volume: 0.1, dubbed: 0.1 } });
  assert.equal(pieceKey(low, 0, 60), pieceKey(q, 0, 60), "a quieter voice changes no picture"); assert.notEqual(soundKey(low), soundKey(q));
});

test("voices of every system are read, with the language they speak", () => {
  const w = parseWindows(JSON.stringify([{ id: "one:H", name: "Microsoft Hazel", lang: "en-GB", gender: "Female" }, { id: "sapi:Microsoft Hazel Desktop", name: "Microsoft Hazel Desktop", lang: "en-GB", gender: "Female" }, { id: "sapi:Microsoft Zira Desktop", name: "Microsoft Zira Desktop", lang: "en-US", gender: "Female" }]));
  assert.deepEqual(w.map((v) => [v.id, v.name, v.langs[0]]), [["one:H", "Hazel", "en-GB"], ["sapi:Microsoft Zira Desktop", "Zira", "en-US"]]);
  assert.deepEqual(parseWindows(""), []);
  assert.deepEqual(parseSay("Alice               it_IT    # Ciao!\nEddy (German (Germany)) de_DE    # Hallo!\nPersonal Voice of Ann en_US # Hi\n").map((v) => [v.name, v.langs[0]]), [["Alice", "it-IT"], ["Eddy (German (Germany))", "de-DE"]]);
  assert.deepEqual(parseEspeak("Pty Language       Age/Gender VoiceName          File                 Other Languages\n 5  hi              --/M      Hindi              inc/hi               \n 5  en-gb           --/M      English_(Great_Britain) gmw/en               (en 2)\n").map((v) => [v.id, v.name]), [["espeak:hi", "Hindi"], ["espeak:en-gb", "English (Great Britain)"]]);
  assert.deepEqual([langsOfVoice("hf_alpha"), langsOfVoice("en_US-lessac-medium"), langsOfVoice({ id: "x", language: "de_DE" }), langsOfVoice("mystery")], [["hi"], ["en-US"], ["de-DE"], []]);
  assert.throws(() => voiceFile("../../settings.json"));
});
