import assert from "node:assert/strict";
import test from "node:test";
import { coverSize, follow, holds, panBox, type Seen } from "./framing.ts";
import { type Clip, type Project, clipEnd, newProject, valueAt } from "./model.ts";
import { type Op, applyOps } from "./ops.ts";
import { contrast, review } from "./review.ts";

// 20 words, one a second, each 0.6s long, with a pause after every word but none long enough to matter
const words = Array.from({ length: 40 }, (_, i) => ({ t: "word" + i, s: i * 0.5 + 0.02, e: i * 0.5 + 0.46 }));
const clean = (): Project => {
  const p = newProject("p", "test");
  p.assets.push(
    { id: "v", name: "talk.mp4", kind: "video", file: "v.mp4", duration: 20, width: 1080, height: 1920, hasAudio: true, status: "ready", transcript: { language: "en", words } },
    { id: "w", name: "wide.mp4", kind: "video", file: "w.mp4", duration: 20, width: 1920, height: 1080, hasAudio: false, status: "ready" },
    { id: "m", name: "song.mp3", kind: "audio", file: "m.mp3", duration: 60, hasAudio: true, status: "ready" },
  );
  return applyOps(p, [
    { type: "add", clip: { id: "a", kind: "video", assetId: "v", start: 0, duration: 120 } },
    { type: "add", clip: { id: "b", kind: "video", assetId: "v", start: 120, duration: 120, srcIn: 6, scale: 1.12 } },
    { type: "add", clip: { id: "cap", kind: "captions", start: 0, duration: 240, y: 300 } },
    { type: "add", clip: { id: "t", kind: "text", text: "Three tips", start: 0, duration: 60, y: -400 } },
    { type: "add", clip: { id: "mus", kind: "audio", assetId: "m", start: 0, duration: 240, trackId: "A2", volume: 0.12, fadeOut: 30 } },
  ]).project;
};
const run = (p: Project, ...ops: Op[]) => applyOps(p, ops).project;
const rules = (p: Project, loud?: Parameters<typeof review>[1]) => review(p, loud).findings.map((x) => x.rule);
const only = (p: Project, rule: string) => { const f = review(p).findings; assert.deepEqual(f.map((x) => x.rule), [rule]); return f[0]; };

test("a good edit has nothing to fix", () => assert.deepEqual(review(clean()).findings, []));
test("an empty project and a still have nothing to say", () => {
  assert.deepEqual(review(newProject("p", "x")).findings, []);
  assert.deepEqual(review({ ...clean(), still: {} }).findings, []);
});

test("a gap is a black picture, unless something covers it", () => {
  const p = run(clean(), { type: "trim", id: "a", edge: "end", frame: 105 });
  const f = review(p).findings.find((x) => x.rule === "black")!;
  assert.deepEqual([f.level, f.from, f.to], ["fault", 105, 120]);
  assert.ok(!rules(run(p, { type: "add", clip: { kind: "video", assetId: "w", trackId: "V2", start: 90, duration: 60, panX: 0.2 } })).includes("black"));
});

test("music past the picture is found, and its fix ends them together", () => {
  const p = run(clean(), { type: "trim", id: "mus", edge: "end", frame: 300 }), f = only(p, "tail"), q = run(p, ...f.fix!.ops);
  assert.equal(clipEnd(q.clips.find((c) => c.id === "mus")!), 240);
  assert.deepEqual(review(q).findings, []);
});

test("a cut inside a word needs both the transcript and the sound to say so", () => {
  const p = run(clean(), { type: "trim", id: "a", edge: "end", frame: 112, ripple: true }); // 3.73s, in the middle of word 7
  assert.ok(rules(p, () => true).includes("clipped"));
  assert.ok(!rules(p, () => false).includes("clipped"), "quiet at the cut: the transcript was off");
  assert.ok(!rules(run(clean(), { type: "split", ids: ["a"], frame: 112 }), () => true).includes("clipped"), "a split that plays on loses nothing");
});

test("words must stay long enough to read, in the frame, and off the captions", () => {
  assert.equal(only(run(clean(), { type: "trim", id: "t", edge: "end", frame: 12 }), "reading").level, "fault");
  assert.equal(only(run(clean(), { type: "update", id: "t", patch: { y: -950 } }), "offscreen").level, "fault");
  assert.equal(only(run(clean(), { type: "update", id: "t", patch: { y: -800 } }), "buttons").level, "hint");
  assert.equal(only(run(clean(), { type: "update", id: "t", patch: { y: 310 } }), "overlap").level, "fault");
});

test("loud music under speech is found, and its fix is enough", () => {
  const p = run(clean(), { type: "update", id: "mus", patch: { volume: 0.7 } }), f = only(p, "music");
  assert.deepEqual(review(run(p, ...f.fix!.ops)).findings, []);
  assert.deepEqual(rules(run(p, { type: "track", id: "A2", patch: { volume: 0.2 } })), [], "the track fader counts too");
});

test("no sound, stray frames, uncovered edges and missing captions", () => {
  assert.ok(rules(run(clean(), { type: "track", id: "V1", patch: { muted: true } }, { type: "delete", ids: ["mus"] })).includes("silent"));
  assert.ok(rules(run(clean(), { type: "add", clip: { kind: "video", assetId: "w", trackId: "V2", start: 30, duration: 2 } })).includes("flash"));
  assert.ok(rules(run(clean(), { type: "update", id: "a", patch: { x: 200 } })).includes("edges"));
  assert.ok(!rules(run(clean(), { type: "update", id: "a", patch: { x: 200, scale: 1.4 } })).includes("edges"));
  assert.deepEqual(rules(run(clean(), { type: "delete", ids: ["cap"] })), ["captions"]);
});

const wide = (over: Partial<Clip> = {}) => { const p = run(clean(), { type: "add", clip: { id: "x", kind: "video", assetId: "w", trackId: "V2", start: 0, duration: 300, ...over } }); return { p, c: p.clips.find((c) => c.id === "x")!, a: p.assets[1] }; };
const at = (f: (t: number) => number | null, s = 10): Seen[] => Array.from({ length: s * 4 }, (_, i) => { const x = f(i / 4); return { t: i / 4, who: x === null ? [] : [{ x, y: 0.2, w: 0.15, a: 0.1 }] }; });
/** Where the person is on screen, 0..1, once the framing is applied. */
const onScreen = (p: Project, c: Clip, x: number, f: number) => { const b = panBox(c, p.assets[1], p.width, p.height, f); return b ? b.x + b.w * x : 0.5 + (x - 0.5) * coverSize(p.assets[1], p.width, p.height)!.w; };

test("a covering picture never leaves the frame bare", () => {
  const { p, c, a } = wide();
  for (const panX of [-1, -0.3, 0.6, 1]) { const b = panBox({ ...c, panX }, a, p.width, p.height, 0)!; assert.ok(b.x <= 1e-9 && b.x + b.w >= 1 - 1e-9 && Math.abs(b.y) < 1e-9); }
  assert.equal(panBox(c, a, p.width, p.height, 0), null, "untouched clips are drawn as before");
});

test("somebody who stands still gets a still frame, in the middle", () => {
  const { p, c, a } = wide(), patch = follow(p, c, a, at((t) => 0.72 + Math.sin(t * 3) * 0.01), [])!;
  assert.ok(!patch.keyframes?.panX);
  assert.ok(Math.abs(onScreen(p, { ...c, ...patch }, 0.72, 100) - 0.5) < 0.05);
});

test("somebody who walks across stays in view the whole way", () => {
  const { p, c, a } = wide(), x = (t: number) => (t < 3 ? 0.2 : t > 7 ? 0.8 : 0.2 + ((t - 3) / 4) * 0.6), patch = follow(p, c, a, at(x), [])!, q = { ...c, ...patch };
  for (let f = 0; f < 295; f++) { const s = onScreen(p, q, x(f / 30), f); assert.ok(s > 0.12 && s < 0.88, `frame ${f}: ${s.toFixed(2)}`); }
  assert.ok(patch.keyframes!.panX!.length < 20);
});

test("one wrong look does not move the camera; a shot change jumps", () => {
  const { p, c, a } = wide();
  assert.ok(!follow(p, c, a, at((t) => (t === 5 ? 0.1 : 0.7)), [])!.keyframes?.panX);
  const q = { ...c, ...follow(p, c, a, at((t) => (t < 5 ? 0.2 : 0.8)), [5])! };
  assert.ok(Math.abs(onScreen(p, q, 0.2, 149) - 0.5) < 0.05 && Math.abs(onScreen(p, q, 0.8, 150) - 0.5) < 0.05);
  assert.equal(follow(p, c, a, at(() => null), []), null);
});

test("framing follows the speed and the in point of a clip, and survives a trim", () => {
  const { p, c, a } = wide({ speed: 2, srcIn: 2, duration: 120 }), q = run(p, { type: "update", id: "x", patch: follow(p, c, a, at((t) => (t < 6 ? 0.2 : 0.8)), [6])! });
  const x = q.clips.find((k) => k.id === "x")!;
  assert.ok(valueAt(x, "panX", 59) < -0.4 && valueAt(x, "panX", 60) > 0.4); // source second 6 plays at frame 60
  const y = run(q, { type: "trim", id: "x", edge: "start", frame: 30 }).clips.find((k) => k.id === "x")!;
  assert.ok(valueAt(y, "panX", 29) < -0.4 && valueAt(y, "panX", 30) > 0.4);
});

test("holds: calm input is one hold", () => assert.equal(holds([0.5, 0.52, 0.49, 0.51].map((v, t) => ({ t, v })), 0.05).length, 1));

test("a first frame that is still empty is named, one that is not is left alone", () => {
  const alone = run(clean(), { type: "delete", ids: ["t"] }), q = run(alone, { type: "update", id: "a", patch: { transition: "fade", alone: true, transitionFrames: 15 } }), f = review(q).findings.find((x) => x.rule === "firstframe")!;
  assert.equal(f.level, "hint");
  assert.ok(!rules(applyOps(q, f.fix!.ops).project).includes("firstframe"));
  assert.ok(!rules(run(alone, { type: "update", id: "b", patch: { transition: "fade" } })).includes("firstframe"));
});
test("letters in the colour of their box are a fault, readable ones are not", () => {
  const box = (color?: string) => rules(run(clean(), { type: "update", id: "t", patch: { textStyle: "box", accent: "#ffd23f", color } }));
  assert.ok(box("#ffe07a").includes("contrast"));
  assert.ok(!box("#111111").includes("contrast") && !box().includes("contrast"));
  assert.ok(contrast("#000", "#ffffff") > 20.9);
});
test("words under the buttons at the right are a hint, the same words higher up are fine", () => {
  assert.ok(rules(run(clean(), { type: "update", id: "t", patch: { x: 330, y: 150 } })).includes("buttons"));
  assert.ok(!rules(run(clean(), { type: "update", id: "t", patch: { x: 200, y: -300 } })).includes("buttons"));
});
