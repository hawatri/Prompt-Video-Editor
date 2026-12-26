import assert from "node:assert/strict";
import test from "node:test";
import { readLottie } from "./lottie.ts";
import { type Project, newProject } from "./model.ts";
import { type Op, applyOps } from "./ops.ts";
import { MIDDLE, type Quad, moveCorner, pinMatrix, quadAt, sound } from "./pin.ts";

const run = (p: Project, ...ops: Op[]) => applyOps(p, ops).project;
const base = () => run(newProject("p", "t"), { type: "add", clip: { id: "a", kind: "text", text: "Hi", start: 0, duration: 60, x: 100, y: 200, fontSize: 80, keyframes: { x: [{ f: 0, v: 0 }, { f: 30, v: 540 }] } } });
/** Where a point of the box lands on screen. */
const land = (m: string, x: number, y: number) => { const v = m.slice(9, -1).split(",").map(Number), w = v[3] * x + v[7] * y + v[15]; return [(v[0] * x + v[4] * y + v[12]) / w, (v[1] * x + v[5] * y + v[13]) / w]; };

test("a pinned box lands with each corner on its corner", () => {
  const q: Quad = [0.2, 0.1, 0.7, 0.2, 0.8, 0.9, 0.1, 0.6], m = pinMatrix(q, 1080, 1920);
  for (const [i, [x, y]] of [[0, 0], [1080, 0], [1080, 1920], [0, 1920]].entries()) { const [a, b] = land(m, x, y); assert.ok(Math.abs(a - q[i * 2] * 1080) < 0.5 && Math.abs(b - q[i * 2 + 1] * 1920) < 0.5, `corner ${i}: ${a}, ${b}`); }
  assert.deepEqual(land(pinMatrix([0, 0, 1, 0, 1, 1, 0, 1], 100, 50), 30, 20).map(Math.round), [30, 20]);
});
test("corners that cross are refused, and a path is kept in step by a trim and a change of speed", () => {
  assert.ok(sound(MIDDLE) && !sound([0, 0, 1, 1, 1, 0, 0, 1]));
  assert.throws(() => run(base(), { type: "update", id: "a", patch: { corners: { q: [0, 0, 1, 1, 1, 0, 0, 1] } } }));
  const to = MIDDLE.map((v) => v + 0.1) as Quad, p = run(base(), { type: "update", id: "a", patch: { corners: { q: MIDDLE, path: [[0, MIDDLE], [40, to]] } } }), at = (q: Project, f: number) => { const c = q.clips.find((x) => f >= x.start && f < x.start + x.duration)!; return +quadAt(c, f - c.start)[0].toFixed(3); };
  assert.equal(at(p, 20), 0.3);
  const cut = run(p, { type: "trim", id: "a", edge: "start", frame: 10 });
  assert.equal(at(cut, 20), 0.3);
  const k = moveCorner(p.clips[0].corners!, 20, 0, 0.2, 0.3);
  assert.equal(+quadAt({ corners: k }, 20)[0].toFixed(3), 0.2); assert.equal(quadAt({ corners: k }, 20)[2], quadAt(p.clips[0], 20)[2]);
});
test("several timelines: a copy in another shape, back and forth, nothing lost", () => {
  const p = base(), q = run(p, { type: "sheet", do: "add", id: "w", name: "Wide", width: 1920, height: 1080 });
  assert.equal(q.width, 1920); assert.equal(q.clips.length, 1); assert.notEqual(q.clips[0].id, "a");
  assert.equal(q.clips[0].keyframes!.x![1].v, 960); assert.equal(q.clips[0].fontSize, 80);
  const r = run(q, { type: "update", id: q.clips[0].id, patch: { text: "Wide words" } }, { type: "sheet", do: "open", id: "main" });
  assert.deepEqual(r.clips, p.clips); assert.equal(r.width, p.width);
  assert.equal(run(r, { type: "sheet", do: "open", id: "w" }).clips[0].text, "Wide words");
  assert.throws(() => run(r, { type: "sheet", do: "open", id: "nope" }));
  assert.equal(run(r, { type: "sheet", do: "remove", id: "w" }).sheets, undefined);
  assert.equal(run(p, { type: "sheet", do: "add", id: "e", empty: true }).clips.length, 0);
});
test("deleting media also takes it out of the timelines that wait", () => {
  const p = newProject("p", "t"); p.assets.push({ id: "i", name: "i.png", kind: "image", file: "i.png", duration: 0, status: "ready" } as never);
  const q = run(p, { type: "add", clip: { id: "c", kind: "image", assetId: "i", start: 0, duration: 30 } }, { type: "sheet", do: "add", id: "w", empty: true }, { type: "deleteAsset", id: "i" }, { type: "sheet", do: "open", id: "main" });
  assert.equal(q.clips.length, 0);
});
test("a Lottie file keeps its drawing and loses programs and addresses", () => {
  const l = readLottie(JSON.stringify({ v: "5", fr: 30, ip: 0, op: 60, w: 100, h: 100, layers: [{ ks: { r: { a: 0, k: 5, x: "var $bm_rt = fetch('http://x')" }, p: { x: { k: 1 } } } }], assets: [{ id: "a", u: "http://x/", p: "y.png", e: 0 }] })), s = JSON.stringify(l);
  assert.ok(!s.includes("fetch") && !s.includes("http"));
  assert.ok(s.includes('"r":{"a":0,"k":5}') && s.includes('"x":{"k":1}'));
  assert.throws(() => readLottie("{}")); assert.throws(() => readLottie("<svg>"));
});
