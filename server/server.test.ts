import assert from "node:assert/strict";
import test from "node:test";
import { newProject } from "../shared/model.ts";
import { applyOps } from "../shared/ops.ts";
import { alignWords, snapCut } from "./analysis.ts";
import { pauses, toOps } from "./mcp.ts";
import { CREW, MOST_AGENTS, leadBrief, pickCrew } from "../shared/crew.ts";
import { compileMotion } from "./motion.ts";

test("word edges are pulled out of silence", () => {
  const sil: [number, number][] = [[5.46, 7.92], [10.06, 12.11]];
  const w = alignWords([{ s: 4.82, e: 5.6 }, { s: 7.3, e: 8.12 }, { s: 8.42, e: 8.62 }, { s: 11.6, e: 12.26 }], sil);
  assert.deepEqual(w, [{ s: 4.82, e: 5.46 }, { s: 7.92, e: 8.12 }, { s: 8.42, e: 8.62 }, { s: 12.11, e: 12.26 }]);
});

test("cuts snap to the edge of speech", () => {
  const db = new Float32Array(400).fill(-60);
  for (let i = 100; i < 200; i++) db[i] = -20; // sound from 1.00 to 2.00 s
  const l = { db, peak: new Uint8Array(400) };
  for (const t of [0.9, 1.0, 1.08]) { const x = snapCut(l, t, "in"); assert.ok(x > 0.9 && x < 1.0, `in ${t} -> ${x}`); }
  for (const t of [1.92, 2.0, 2.1]) { const x = snapCut(l, t, "out"); assert.ok(x > 2.0 && x < 2.1, `out ${t} -> ${x}`); }
});

const talk = () => {
  const p = newProject("p", "t");
  p.assets.push({ id: "v", name: "v.mp4", kind: "video", file: "v.mp4", duration: 10, hasAudio: true, status: "ready", silences: [[2, 3], [5, 5.3], [8, 10]] });
  return applyOps(p, [{ type: "add", clip: { id: "a", kind: "video", assetId: "v", start: 0, duration: 300 } }]).project;
};

test("pauses become frame ranges with a breath left in", () => {
  assert.deepEqual(pauses(talk(), "V1", 0.5, 0.1), [[63, 87], [243, 300]]);
});

test("agent batches see their own earlier edits and fail as a whole", () => {
  const p = talk();
  const ops = toOps(p, [
    { op: "add", id: "title", kind: "text", text: "Hi", at: 1, duration: 2 },
    { op: "keyframes", id: "title", property: "scale", keys: [{ t: 0, v: 0.5 }, { t: 0.5, v: 1 }] },
    { op: "cut_range", from: 0, to: 1 },
    { op: "slip", id: "a", by: 0.004 },
  ]);
  const q = applyOps(p, ops).project;
  assert.equal(q.clips.find((c) => c.id === "title")!.start, 0);
  assert.equal(q.clips.find((c) => c.id === "a")!.srcIn, 1.004);
  assert.throws(() => toOps(p, [{ op: "split", id: "a", at: 1 }, { op: "split", id: "zz", at: 1 }]), /Edit 2/);
});

test("motion code is compiled and unsafe constructs refused", () => {
  assert.match(compileMotion(`export default function Graphic({ width }: { width: number }) { return <AbsoluteFill style={{ width }} />; }`), /React\.createElement/);
  for (const bad of ["eval('1')", "(()=>{}).constructor('x')()", "import('x')"]) assert.throws(() => compileMotion(`const Graphic = () => { ${bad}; return null; }`));
  assert.throws(() => compileMotion("const Other = () => null"));
});

test("a style reference's picture can never be placed in the video", () => {
  const p = talk();
  p.assets.push({ ...p.assets[0], id: "ref", name: "ref.mp4", role: "reference" });
  assert.throws(() => toOps(p, [{ op: "add", kind: "video", media: "ref", at: 0 }]), /style reference/);
  assert.equal(toOps(p, [{ op: "add", kind: "audio", media: "ref", at: 0 }]).length, 1); // its music, when asked for
  assert.throws(() => applyOps(p, [{ type: "assetRole", id: "v", role: "reference" }]), /already used/);
  assert.equal(applyOps(p, [{ type: "assetRole", id: "ref", role: null }]).project.assets[1].role, undefined);
});

test("crews of any size: the request decides who comes first, the lead covers the rest", () => {
  assert.deepEqual(pickCrew(1, "anything"), []);
  assert.deepEqual(pickCrew(2, "fix the music volume").map((c) => c.role), ["Sound designer"]);
  assert.deepEqual(pickCrew(3, "add captions and smoother transitions").map((c) => c.role), ["Caption artist", "Effects artist"]);
  assert.equal(pickCrew(5, "make a reel").length, 4);
  assert.equal(new Set(pickCrew(99, "x")).size, CREW.length);
  assert.equal(MOST_AGENTS, 8);
  assert.match(leadBrief(["Sound designer"]), /crew of 2[\s\S]*Nobody on this crew covers: colour, titles and graphics, captions/);
});
