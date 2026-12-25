import assert from "node:assert/strict";
import test from "node:test";
import { type Project, newProject } from "./model.ts";
import { type Op, applyOps } from "./ops.ts";
import { behindState, missingMasks, personLayers, personNeeds } from "./person.ts";

const start = (): Project => {
  const p = newProject("p", "t");
  const a = (id: string, kind: "video" | "image", o = {}) => ({ id, name: id, kind, file: id, duration: kind === "video" ? 60 : 0, hasAudio: false, status: "ready" as const, ...o });
  p.assets.push(a("v", "video"), a("roll", "video"), a("cut", "image", { madeBy: "cutout:x" }));
  return run(p, { type: "add", clip: { id: "talk", kind: "video", assetId: "v", trackId: "V1", start: 0, duration: 300, srcIn: 10 } }, { type: "add", clip: { id: "t", kind: "text", text: "HI", trackId: "V3", start: 60, duration: 90 } });
};
const run = (p: Project, ...ops: Op[]) => applyOps(p, ops).project, behind = (p: Project) => run(p, { type: "update", id: "t", patch: { behind: true } });
const mask = (p: Project, from: number, to: number, file = "m.mp4") => ({ ...p, assets: p.assets.map((a) => (a.id === "v" ? { ...a, people: [{ from, to, file }] } : a)) });
const state = (p: Project) => behindState(p, p.clips.find((c) => c.id === "t")!);

test("nothing is needed until words go behind someone", () => {
  const p = start();
  assert.deepEqual([personNeeds(p).length, missingMasks(p).length], [0, 0]);
  const q = behind(p);
  assert.deepEqual(missingMasks(q).map((s) => [s.asset.id, s.from, s.to]), [["v", 11, 16]]); // 12 to 15 s, and a second around it
  assert.equal(state(q), "waiting");
  assert.equal(run(q, { type: "update", id: "t", patch: { behind: false } }).clips.find((c) => c.id === "t")!.behind, undefined);
});

test("a mask serves small trims, moves and splits, and more is asked for only when needed", () => {
  const p = mask(behind(start()), 11, 16);
  assert.deepEqual(personLayers(p).map((l) => [l.clip.id, l.above, l.from, l.to, l.mask, l.maskFrom]), [["talk", "V3", 60, 150, "m.mp4", 11]]);
  assert.equal(missingMasks(run(p, { type: "move", ids: ["t"], delta: 20 })).length, 0);
  assert.equal(missingMasks(run(p, { type: "move", ids: ["t"], delta: 90 })).length, 1);
  const cut = run(p, { type: "split", ids: ["talk"], frame: 100 });
  assert.deepEqual(personLayers(cut).map((l) => [l.from, l.to]), [[60, 100], [100, 150]]);
  assert.equal(state(p), "ready");
  assert.equal(state(mask(p, 11, 16, "")), "empty");
});

test("speed and slips are followed in source time", () => {
  const p = run(behind(start()), { type: "update", id: "talk", patch: { speed: 2 } });
  assert.deepEqual(personNeeds(p).map((x) => [x.a, x.b]), [[14, 20]]);
});

test("B-roll over the speaker hides them; a backdrop behind the person does not", () => {
  const p = mask(behind(start()), 0, 60), roll: Op = { type: "add", clip: { id: "r", kind: "video", assetId: "roll", trackId: "V2", start: 90, duration: 30 } };
  assert.deepEqual(personLayers(run(p, roll)).map((l) => [l.from, l.to]), [[60, 90], [120, 150]]);
  const small = run(p, roll, { type: "update", id: "r", patch: { scale: 0.4 } }); // picture in picture hides little
  assert.deepEqual(personLayers(small).map((l) => [l.from, l.to]), [[60, 150]]);
  const back = run(p, { type: "add", clip: { id: "bg", kind: "image", assetId: "cut", trackId: "V2", start: 0, duration: 300 } }, { type: "update", id: "bg", patch: { behind: true, fit: "cover" } });
  assert.deepEqual(personLayers(back).map((l) => [l.above, l.from, l.to]), [["V2", 0, 300], ["V3", 60, 150]]);
});

test("a picture that is already cut out needs no mask, and hidden layers none either", () => {
  let p = run(behind(start()), { type: "delete", ids: ["talk"] }, { type: "add", clip: { id: "c", kind: "image", assetId: "cut", trackId: "V2", start: 0, duration: 200, fit: "contain" } });
  assert.deepEqual([missingMasks(p).length, personLayers(p).map((l) => l.mask).join()], [0, ""]);
  assert.equal(personLayers(p).length, 1);
  p = run(p, { type: "track", id: "V2", patch: { hidden: true } } as Op);
  assert.equal(state(p), "none");
});
