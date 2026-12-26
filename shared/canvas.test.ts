import assert from "node:assert/strict";
import test from "node:test";
import { type Card, freeSpot, lineUp, reading, toShots, underneath } from "./canvas.ts";
import { toTimeline } from "./board.ts";
import { type Project, newProject, projectDuration } from "./model.ts";
import { type Op, applyOps } from "./ops.ts";

const run = (p: Project, ...ops: Op[]) => applyOps(p, ops).project, put = (id: string, patch: Partial<Card>): Op => ({ type: "card", id, patch });
const base = () => { const p = newProject("p", "t"); p.assets.push({ id: "v", name: "dog.mp4", kind: "video", file: "v.mp4", duration: 4, status: "ready" } as never, { id: "m", name: "song.mp3", kind: "audio", file: "m.mp3", duration: 60, status: "ready" } as never); return run(p, put("a", { text: "A dog runs", x: 400, y: 10 }), put("b", { text: "It sleeps", x: 0, y: 0 }), put("f", { kind: "media", assetId: "v", x: 0, y: 400, w: 280, h: 158 }), put("s", { kind: "media", assetId: "m", x: 400, y: 400 })); };
const ids = (l: Card[]) => l.map((c) => c.id).join("");

test("cards are added, changed and removed, and arrows to a removed card go too", () => {
  const p = run(base(), put("b", { to: ["a", "a", "b"] }));
  assert.deepEqual(p.cards!.find((c) => c.id === "b")!.to, ["a"]);
  assert.equal(p.cards!.find((c) => c.id === "b")!.text, "It sleeps");
  assert.equal(run(p, { type: "card", id: "a", patch: null }).cards!.find((c) => c.id === "b")!.to, undefined);
  assert.throws(() => run(p, put("x", { kind: "media", assetId: "nope" })));
  assert.ok(Number.isFinite(run(p, put("y", { x: NaN, w: -5 })).cards!.at(-1)!.x));
  assert.equal(ids(run(p, { type: "deleteAsset", id: "v" }).cards!), "abs");
});
test("the board is read row by row, or along the arrows, also in a ring", () => {
  assert.equal(ids(reading(base().cards!)), "bafs");
  assert.equal(ids(reading(run(base(), put("a", { to: ["f"] }), put("f", { to: ["b"] })).cards!)), "afbs");
  assert.equal(reading(run(base(), put("a", { to: ["b"] }), put("b", { to: ["a"] })).cards!).length, 4);
});
test("files and notes become shots: a joined note describes its file, a song lies underneath", () => {
  const p = run(base(), put("a", { to: ["f"] })), { ops, ids: made, music } = toShots(p, p.cards!), q = run(p, ...ops);
  assert.equal(made.length, 2); assert.deepEqual(music, ["m"]);
  assert.deepEqual(q.board!.map((s) => [s.note, s.assetId]).sort(), [["A dog runs", "v"], ["It sleeps", undefined]]);
  const r = run(q, ...toTimeline(q, made)), end = projectDuration(r), z = run(r, ...underneath(r, music, 0, end));
  assert.equal(projectDuration(z), end); assert.equal(z.clips.filter((c) => c.kind === "audio").length, 1);
});
test("lining up and free places never lay one card on another", () => {
  let p = base(); for (let i = 0; i < 12; i++) p = run(p, put("n" + i, { text: "x", ...freeSpot(p, 200, 140) }));
  const clash = (l: Card[]) => l.some((a, i) => l.slice(i + 1).some((b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h));
  assert.ok(!clash(p.cards!)); assert.ok(!clash(run(p, ...lineUp(p.cards!)).cards!));
});
