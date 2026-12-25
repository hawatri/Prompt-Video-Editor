import assert from "node:assert/strict";
import test from "node:test";
import { type Asset, type Project, newProject } from "./model.ts";
import { MEDIA_OPS, type Op, applyOps } from "./ops.ts";
import { type Saved, delta, patch, same, share, unfold } from "./steps.ts";

const talk: Asset = { id: "v", name: "v.mp4", kind: "video", file: "v.mp4", duration: 60, hasAudio: true, status: "ready", transcript: { language: "en", words: Array.from({ length: 40 }, (_, i) => ({ t: "w" + i, s: i, e: i + 0.5 })) } };
const OPS: Op[][] = [
  [{ type: "add", clip: { id: "a", kind: "video", assetId: "v", start: 0, duration: 300 } }], [{ type: "add", clip: { id: "t", kind: "text", text: "Hi", trackId: "V3", start: 0, duration: 60 } }],
  [{ type: "split", ids: ["a"], frame: 100 }], [{ type: "update", id: "t", patch: { fontSize: 90, mask: undefined } }], [{ type: "word", assetId: "v", index: 7, text: "seven" }], [{ type: "marker", frame: 12, name: "m" }],
  [{ type: "cutRange", from: 50, to: 80 }], [{ type: "addAsset", asset: { ...talk, id: "n", transcript: undefined } }], [{ type: "deleteAsset", id: "n" }], [{ type: "project", patch: { name: "New", fps: 25 } }], [{ type: "range", in: 3, out: 40 }], [{ type: "range", in: null, out: null }], [{ type: "delete", ids: ["t"] }],
];
const play = () => {
  const states: Project[] = [{ ...newProject("p", "t"), assets: [talk], updatedAt: 1 }];
  for (const ops of OPS) { const old = states.at(-1)!, r = share(old, applyOps(old, ops, true).project, ops.some((o) => MEDIA_OPS.includes(o.type))); states.push({ ...r.project, updatedAt: old.updatedAt + 1 }); }
  return states;
};
const disk = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

test("what an edit did not touch stays the same object", () => {
  const s = play(), text = (p: Project) => p.clips.find((c) => c.id === "t");
  assert.equal(text(s[2]), text(s[3]));
  assert.notEqual(text(s[3]), text(s[4]));
  assert.ok(same({ a: 1, b: undefined }, { a: 1 }) && !same({ a: 1 }, { a: 1, b: 2 }) && !same([1], { 0: 1 }));
});

test("every step can be walked back and forth from what is on disk", () => {
  const s = play();
  for (let i = 1; i < s.length; i++) {
    assert.deepEqual(disk(patch(s[i], disk(delta(s[i], s[i - 1])))), disk(s[i - 1]), `undo of ${OPS[i - 1][0].type}`);
    assert.deepEqual(disk(patch(s[i - 1], disk(delta(s[i - 1], s[i])))), disk(s[i]), `redo of ${OPS[i - 1][0].type}`);
  }
  assert.ok(JSON.stringify(delta(s[5], s[4])).length < 200, "one corrected word must not store the whole transcript");
});

test("history is matched to the project it belongs to", () => {
  const s = play(), now = s.at(-1)!, undo = s.slice(0, -1).map((_, i): Saved => ({ l: "s" + i, a: "you", d: disk(delta(s[i + 1], s[i])) })).reverse();
  const all = unfold(now, { head: now.updatedAt, undo, redo: [] });
  assert.equal(all.undo.length, OPS.length);
  assert.deepEqual(disk(all.undo[0].before), disk(s[0]));
  // the project on disk is two edits older than the history
  const old = unfold(s.at(-3)!, { head: now.updatedAt, undo, redo: undo });
  assert.equal(old.undo.length, OPS.length - 2);
  assert.equal(old.redo.length, 0);
  assert.deepEqual(disk(old.undo[3].before), disk(s[3]));
  assert.equal(unfold({ ...now, updatedAt: 999 }, { head: now.updatedAt, undo, redo: [] }).undo.length, 0, "history of some other state is not used");
});
