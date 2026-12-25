import assert from "node:assert/strict";
import test from "node:test";
import { type Project, type Word, clipEnd, newProject, sourceTime } from "./model.ts";
import { type Op, applyOps } from "./ops.ts";
import { assign, followSpeakers, shotsFor, stretches, voicesOn } from "./speakers.ts";

const run = (p: Project, ...ops: Op[]) => applyOps(p, ops).project;
/** Turns of [speaker, seconds], a word every half second; camera b runs 2 s behind and stops at `ends`. */
function talk(turns: [number, number][], ends = 60): Project {
  const words: Word[] = [];
  for (const [who, len] of turns) for (let i = 0; i < len * 2; i++) { const s = words.length * 0.5; words.push({ t: "w" + words.length, s: s + 0.1, e: s + 0.4, who }); }
  const p = newProject("p", "t"), total = words.length / 2;
  p.assets.push(...["a", "b", "c"].map((id) => ({ id, name: id + ".mp4", kind: "video" as const, file: id, duration: id === "b" ? ends : 60, hasAudio: true, status: "ready" as const, ...(id === "a" ? { transcript: { language: "en", words }, speakers: [{ name: "Ann" }, { name: "Bo" }] } : {}) })));
  return run(p, { type: "add", clip: { id: "x", kind: "video", assetId: "a", start: 0, duration: total * 30 } }, { type: "multicam", id: "x", angles: [{ assetId: "a", at: 0 }, { assetId: "b", at: 2 }, { assetId: "c", at: 0 }], remove: [] });
}
const cams = { "a:0": "a", "a:1": "b" };
const cut = (p: Project) => p.clips.filter((c) => c.kind === "video").sort((x, y) => x.start - y.start).map((c) => [c.assetId, c.start, clipEnd(c)]);

test("speakers are stored on words, can be named and corrected, and undoing a step is possible", () => {
  let p = talk([[0, 2], [1, 2]]);
  assert.deepEqual(voicesOn(p).map((v) => [v.name, v.color]), [["Ann", "#ffd23f"], ["Bo", "#6fd3ff"]]);
  const a = () => p.assets.find((x) => x.id === "a")!;
  p = run(p, assign(a(), 0, 1, "bo"));
  assert.deepEqual(a().transcript!.words.map((w) => w.who), [1, 1, 0, 0, 1, 1, 1, 1]);
  p = run(p, assign(a(), 7, 7, "Cy"));
  assert.deepEqual([a().speakers!.map((s) => s.name), a().transcript!.words[7].who], [["Ann", "Bo", "Cy"], 2]);
  const old = p; // the browser and the server apply edits with a shared media list: the step before must stay as it was
  p = applyOps(p, [{ type: "speakers", assetId: "a", names: [{ name: "Dee", color: "red" }], who: [[0, 7, 0]] }], true).project;
  assert.deepEqual([a().speakers, old.assets.find((x) => x.id === "a")!.speakers!.length], [[{ name: "Dee" }], 3]);
  for (const bad of [[0, 99, 0], [0, 1, 5], [2, 1, 0]] as [number, number, number][]) assert.throws(() => run(p, { type: "speakers", assetId: "a", who: [bad] }));
  assert.deepEqual(stretches([0, 0, 1, null, null]), [[0, 1, 0], [2, 2, 1], [3, 4, null]]);
});
test("cameras follow the speaker, in step, and a quick yes does not cut", () => {
  const p = talk([[0, 4], [1, 4], [0, 1], [1, 3], [0, 4]]), q = run(p, ...followSpeakers(p, "x", cams, 1.5));
  assert.deepEqual(cut(q), [["a", 0, 120], ["b", 120, 360], ["a", 360, 480]]);
  for (const c of q.clips.filter((x) => x.kind === "video")) assert.ok(Math.abs(sourceTime(c, c.start, 30) - (c.start / 30 + (c.assetId === "b" ? 2 : 0))) < 0.001);
  assert.deepEqual(q.clips.filter((c) => c.kind === "audio").map((c) => [c.start, c.duration]), [[0, 480]]);
  assert.equal(shotsFor(p, 0, 480, cams, 0.5).length, 5);
  assert.deepEqual(followSpeakers(q, "x", cams, 1.5), []); // nothing left to do
});
test("other people on other cameras, clips already cut, cameras that stopped", () => {
  const p = talk([[0, 4], [1, 4], [0, 4]]), split = run(p, { type: "split", ids: ["x"], frame: 60 }, { type: "angle", id: "x", assetId: "c", frame: 30 });
  const q = run(split, ...followSpeakers(split, "x", cams));
  assert.deepEqual(cut(q).map(([a, s]) => [a, s]), [["a", 0], ["a", 30], ["a", 60], ["b", 120], ["a", 240]]);
  assert.deepEqual(cut(run(p, ...followSpeakers(p, "x", { "a:1": "b" }))).map(([a]) => a), ["a", "b", "a"]); // nobody chose a camera for Ann: hers stays
  const short = talk([[0, 4], [1, 4], [0, 4]], 5), r = run(short, ...followSpeakers(short, "x", cams));
  assert.deepEqual(cut(r).map(([a]) => a), ["a"]); // camera b had stopped before Bo spoke
});
