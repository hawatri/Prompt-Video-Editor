import assert from "node:assert/strict";
import test from "node:test";
import { clipShowing, stepFor } from "./cursor.ts";
import { cssEffects, lookFilter } from "./looks.ts";
import { duck, soundOffset } from "./auto.ts";
import { fromSrt, toSrt } from "./interchange.ts";
import { captionLines, timelineWords } from "./captions.ts";
import { type Project, clipEnd, edges, inner, nestLength, newProject, sourceTime, valueAt } from "./model.ts";
import { flat } from "./nest.ts";
import { type Op, applyOps, drift, mates } from "./ops.ts";

const base = (): Project => {
  const p = newProject("p", "test");
  p.assets.push(
    { id: "v", name: "talk.mp4", kind: "video", file: "v.mp4", duration: 20, hasAudio: true, status: "ready",
      transcript: { language: "en", words: Array.from({ length: 20 }, (_, i) => ({ t: "w" + i, s: i + 0.2, e: i + 0.8 })) } },
    { id: "m", name: "song.mp3", kind: "audio", file: "m.mp3", duration: 60, hasAudio: true, status: "ready" },
  );
  return applyOps(p, [
    { type: "add", clip: { id: "a", kind: "video", assetId: "v", start: 0, duration: 90 } },
    { type: "add", clip: { id: "b", kind: "video", assetId: "v", start: 90, duration: 90, srcIn: 5 } },
    { type: "add", clip: { id: "c", kind: "video", assetId: "v", start: 180, duration: 90, srcIn: 10 } },
    { type: "add", clip: { id: "t", kind: "text", text: "hi", start: 200, duration: 30 } },
    { type: "add", clip: { id: "mus", kind: "audio", assetId: "m", start: 0, duration: 270, trackId: "A2" } },
  ]).project;
};
const run = (p: Project, ...ops: Op[]) => applyOps(p, ops).project;
const get = (p: Project, id: string) => p.clips.find((c) => c.id === id)!;
const noOverlap = (p: Project) => {
  for (const t of p.tracks) {
    const cs = p.clips.filter((c) => c.trackId === t.id).sort((a, b) => a.start - b.start);
    for (let i = 1; i < cs.length; i++) assert.ok(clipEnd(cs[i - 1]) <= cs[i].start, `overlap on ${t.id}`);
  }
};

test("split keeps source continuous", () => {
  const p = run(base(), { type: "split", ids: ["b"], frame: 120 });
  const r = p.clips.find((c) => c.start === 120 && c.trackId === "V1")!;
  assert.equal(get(p, "b").duration, 30);
  assert.equal(r.srcIn, 6);
  assert.equal(r.duration, 60);
});

test("ripple trim end pulls later clips and overlays, not music", () => {
  const p = run(base(), { type: "trim", id: "a", edge: "end", frame: 80, ripple: true });
  assert.deepEqual([get(p, "b").start, get(p, "c").start, get(p, "t").start], [80, 170, 190]);
  assert.equal(get(p, "mus").duration, 270);
  noOverlap(p);
});

test("ripple trim start keeps the clip in place and advances the source", () => {
  const p = run(base(), { type: "trim", id: "b", edge: "start", frame: 105, ripple: true });
  assert.equal(get(p, "b").start, 90);
  assert.equal(get(p, "b").srcIn, 5.5);
  assert.equal(get(p, "b").duration, 75);
  assert.equal(get(p, "c").start, 165);
});

test("ripple extend, both edges", () => {
  let p = run(base(), { type: "trim", id: "a", edge: "end", frame: 100, ripple: true });
  assert.equal(get(p, "b").start, 100);
  assert.equal(get(p, "a").duration, 100);
  p = run(base(), { type: "trim", id: "b", edge: "start", frame: 80, ripple: true });
  assert.equal(get(p, "b").start, 90);
  assert.equal(get(p, "b").duration, 100);
  assert.ok(Math.abs(get(p, "b").srcIn - (5 - 10 / 30)) < 1e-9);
  assert.equal(get(p, "c").start, 190);
  noOverlap(p);
});

test("trim cannot run past the source", () => {
  const p = run(base(), { type: "trim", id: "c", edge: "end", frame: 9999 });
  assert.equal(get(p, "c").duration, 300);
  const q = run(base(), { type: "trim", id: "a", edge: "start", frame: -50 });
  assert.equal(get(q, "a").srcIn, 0);
});

test("roll moves only the cut", () => {
  const p = run(base(), { type: "roll", leftId: "a", rightId: "b", frame: 96 });
  assert.equal(get(p, "a").duration, 96);
  assert.equal(get(p, "b").start, 96);
  assert.equal(clipEnd(get(p, "b")), 180);
  assert.ok(Math.abs(get(p, "b").srcIn - 5.2) < 1e-9);
});

test("ripple delete and cutRange", () => {
  const p = run(base(), { type: "delete", ids: ["b"], ripple: true });
  assert.equal(get(p, "c").start, 90);
  assert.equal(get(p, "t").start, 110);
  const q = run(base(), { type: "cutRange", from: 30, to: 60 });
  const v = q.clips.filter((c) => c.trackId === "V1");
  assert.deepEqual(v.map((c) => [c.start, c.duration, c.srcIn]), [[0, 30, 0], [30, 30, 2], [60, 90, 5], [150, 90, 10]]);
});

test("speed change ripples", () => {
  const p = run(base(), { type: "speed", id: "a", speed: 2, ripple: true });
  assert.equal(get(p, "a").duration, 45);
  assert.equal(get(p, "b").start, 45);
  const q = run(base(), { type: "speed", id: "a", speed: 0.5, ripple: true });
  assert.equal(get(q, "a").duration, 180);
  assert.equal(get(q, "b").start, 180);
  noOverlap(q);
});

test("moving onto another clip overwrites it", () => {
  const p = run(base(), { type: "move", ids: ["c"], delta: -60 });
  assert.equal(get(p, "b").duration, 30);
  noOverlap(p);
});

test("insert splits what is under it", () => {
  const p = run(base(), { type: "add", insert: true, clip: { id: "n", kind: "video", assetId: "v", start: 45, duration: 30, srcIn: 15 } });
  assert.deepEqual(p.clips.filter((c) => c.trackId === "V1").map((c) => [c.start, c.duration]), [[0, 45], [45, 30], [75, 45], [120, 90], [210, 90]]);
});

test("closeGaps", () => {
  const p = run(base(), { type: "delete", ids: ["a"] }, { type: "closeGaps", trackId: "V1" });
  assert.deepEqual([get(p, "b").start, get(p, "c").start], [0, 90]);
});

test("a failing batch changes nothing; locked tracks refuse", () => {
  const p = base();
  const before = JSON.stringify(p);
  assert.throws(() => run(p, { type: "delete", ids: ["a"] }, { type: "delete", ids: ["nope"] }));
  assert.equal(JSON.stringify(p), before);
  assert.throws(() => run(p, { type: "track", id: "V1", patch: { locked: true } }, { type: "delete", ids: ["a"] }), /locked/);
});

test("fps change keeps cuts touching", () => {
  const p = run(base(), { type: "project", patch: { fps: 24 } });
  assert.equal(clipEnd(get(p, "a")), get(p, "b").start);
  assert.equal(clipEnd(get(p, "b")), get(p, "c").start);
});

test("trim keeps keyframes locked to the picture", () => {
  let p = run(base(), { type: "update", id: "b", patch: { keyframes: { scale: [{ f: 0, v: 1 }, { f: 60, v: 2, ease: "linear" }] } } });
  const before = valueAt(get(p, "b"), "scale", 45);
  p = run(p, { type: "trim", id: "b", edge: "start", frame: 120 });
  assert.equal(valueAt(get(p, "b"), "scale", 15), before);
});

test("captions follow the cut", () => {
  let p = run(base(), { type: "add", clip: { id: "cap", kind: "captions", start: 0, duration: 270 } });
  assert.deepEqual(timelineWords(p).map((w) => w.t), ["w0", "w1", "w2", "w5", "w6", "w7", "w10", "w11", "w12"]);
  p = run(p, { type: "delete", ids: ["b"], ripple: true });
  assert.deepEqual(timelineWords(p).map((w) => w.t), ["w0", "w1", "w2", "w10", "w11", "w12"]);
  assert.equal(get(p, "cap").duration, 180);
  const w10 = timelineWords(p)[3];
  assert.ok(Math.abs(sourceTime(get(p, "c"), w10.from, 30) - 10.2) < 1e-9);
  assert.ok(captionLines(p, get(p, "cap")).every((l, i, a) => !a[i + 1] || l.to <= a[i + 1].from));
});

test("detached audio stays in sync", () => {
  const p = run(base(), { type: "detachAudio", id: "b" });
  const a = p.clips.find((c) => c.kind === "audio" && c.assetId === "v")!;
  assert.deepEqual([a.start, a.duration, a.srcIn], [90, 90, 5]);
  assert.equal(get(p, "b").volume, 0);
});

test("every edit gives the cursor somewhere to go", () => {
  const p = base();
  assert.deepEqual(stepFor(p, { type: "trim", id: "a", edge: "end", frame: 80 }).target, { kind: "clip", id: "a", edge: "end" });
  assert.deepEqual(stepFor(p, { type: "cutRange", from: 30, to: 60 }).target, { kind: "frame", frame: 30, track: "V1" });
  assert.equal(clipShowing(p, "v", 5.5)?.id, "b");
  assert.equal(clipShowing(p, "v", 19), undefined);
});

test("effects: neutral by default, clamped, animatable, one step for many clips", () => {
  let p = base();
  assert.equal(cssEffects(get(p, "a"), 0), "");
  assert.equal(lookFilter("none"), null);
  assert.equal(lookFilter("warm", 0), null);
  p = run(p, { type: "updateMany", ids: ["a", "b"], patch: { look: "warm", lookStrength: 0.5, brightness: 1.2, blur: 999 } });
  assert.deepEqual([get(p, "a").look, get(p, "b").brightness, get(p, "b").blur, get(p, "c").look], ["warm", 1.2, 200, undefined]);
  p = run(p, { type: "update", id: "c", patch: { keyframes: { blur: [{ f: 0, v: 20 }, { f: 10, v: 0, ease: "linear" }] } } });
  assert.equal(cssEffects(get(p, "c"), 5), "blur(10px)");
  assert.throws(() => run(p, { type: "update", id: "a", patch: { look: "nope" } }), /Available/);
});

test("subtitles: import, keep their own breaks, survive the round trip", () => {
  const file = "\ufeff1\r\n00:00:00,500 --> 00:00:01,000\r\n<i>One</i> two\r\n\r\n2\r\n00:00:01.000 --> 00:00:02.000\r\nयह\r\nहिंदी\r\n";
  const words = fromSrt(file);
  assert.deepEqual(words.map((w) => [w.t, !!w.b]), [["One", true], ["two", false], ["यह", true], ["हिंदी", false]]);
  const p = run(base(), { type: "words", assetId: "v", words });
  assert.match(toSrt(p), /^1\n00:00:00,500 --> 00:00:01,000\nOne two\n\n2\n00:00:01,000 --> /);
  assert.deepEqual(fromSrt("not subtitles"), []);
});

test("ducking holds music down for every word and lifts it in long pauses", () => {
  const p = base();
  const words = p.assets[0].transcript!.words;
  p.assets[0].transcript!.words = words.filter((w) => w.s < 1 || w.s > 10); // long pause in the middle
  const q = run(p, ...duck(p, ["mus"], 0.1, 0.6)), m = get(q, "mus");
  for (const w of timelineWords(q)) for (const f of [w.from, w.to]) assert.ok(Math.abs(valueAt(m, "volume", Math.round(f)) - 0.1) < 0.02, `${w.t} at ${f}`);
  assert.equal(valueAt(m, "volume", 100), 0.6);
});

test("thumbnails: everything lasts the whole picture, outlines are clamped and drawn", () => {
  const p = { ...newProject("s", "still"), still: { of: "v" } };
  const q = run(p, { type: "add", clip: { id: "t1", kind: "text", text: "Hi", start: 90, duration: 500 } });
  assert.deepEqual([get(q, "t1").start, get(q, "t1").duration, get(q, "t1").animation], [0, p.fps, "none"]);
  const o = run(q, { type: "update", id: "t1", patch: { outline: 999, outlineColor: "#ff0000" } });
  assert.equal(get(o, "t1").outline, 60);
  assert.match(cssEffects(get(o, "t1"), 0), /drop-shadow\(.*#ff0000/);
});

test("clips can be put between others, and nothing is lost", () => {
  const p = run(base(), { type: "insertMove", ids: ["c"], at: 90 });
  assert.deepEqual(["a", "c", "b"].map((id) => get(p, id).start), [0, 90, 180]);
  assert.equal(get(p, "t").start, 110, "the title follows the clip it sits on");
  assert.equal(get(p, "mus").start, 0);
  noOverlap(p);
  const q = run(base(), { type: "insertMove", ids: ["a"], at: 270 });
  assert.deepEqual(["b", "c", "a"].map((id) => get(q, id).start), [0, 90, 180]);
  const r = run(base(), { type: "insertMove", ids: ["a"], at: 225 }); // in the middle of c
  assert.equal(r.clips.filter((c) => c.trackId === "V1").reduce((n, c) => n + c.duration, 0), 270);
  noOverlap(r);
  const s = run(base(), { type: "move", ids: ["b"], delta: 0, trackId: "V2" }, { type: "insertMove", ids: ["b"], at: 0, trackId: "V1" });
  assert.deepEqual(["b", "a", "c"].map((id) => get(s, id).start), [0, 90, 270]);
  noOverlap(s);
});

test("adding aside pushes only as far as needed, on one track", () => {
  const p = run(base(), { type: "add", clip: { id: "t2", kind: "text", text: "x", start: 190, duration: 30 }, insert: "aside" });
  assert.equal(get(p, "t").start, 220);
  assert.equal(get(p, "c").start, 180);
});

test("several clips change track together and stop at the edge", () => {
  const p = run(base(), { type: "move", ids: ["a", "b"], delta: 0, lift: 1 });
  assert.deepEqual([get(p, "a").trackId, get(p, "b").trackId, get(p, "c").trackId], ["V2", "V2", "V1"]);
  assert.equal(get(run(base(), { type: "move", ids: ["a", "t"], delta: 0, lift: 5 }), "a").trackId, "V2");
});

test("a speed ramp covers the same footage without holes and can be undone", () => {
  for (const ripple of [true, false]) {
    const b0 = run(base(), { type: "update", id: "a", patch: { keyframes: { scale: [{ f: 0, v: 1 }, { f: 45, v: 2 }] } } });
    const p = run(b0, { type: "ramp", id: "a", points: [{ at: 0, speed: 1 }, { at: 1, speed: 3 }], ripple });
    const cs = p.clips.filter((c) => c.ramp).sort((x, y) => x.start - y.start);
    assert.ok(cs.length > 4);
    cs.forEach((c, i) => { if (i) { assert.equal(c.start, clipEnd(cs[i - 1])); assert.ok(Math.abs(sourceTime(cs[i - 1], c.start, 30) - c.srcIn) < 1e-6); assert.ok(c.speed > cs[i - 1].speed); } });
    const end = clipEnd(cs.at(-1)!);
    assert.ok(Math.abs(sourceTime(cs.at(-1)!, end, 30) - 3) < 1e-6);
    assert.ok(end < 90);
    assert.equal(get(p, "b").start, ripple ? end : 90);
    noOverlap(p);
    const half = cs.find((c) => sourceTime(c, clipEnd(c), 30) >= 1.5)!, at = Math.round(((1.5 - half.srcIn) / half.speed) * 30);
    assert.ok(Math.abs(valueAt(half, "scale", at) - 2) < 0.01, "keyframes stay on their footage");
    const back = run(p, { type: "ramp", id: cs[3].id, points: [], ripple });
    assert.equal(back.clips.filter((c) => c.ramp).length, 0);
    assert.deepEqual([get(back, "a").duration, get(back, "a").speed, get(back, "a").groupId, get(back, "a").keyframes!.scale![1].f], [90, 1, undefined, 45]);
  }
});

test("multicam: cameras switch in time, sound stays, a short camera hands back", () => {
  const p0 = base();
  p0.assets.push({ id: "w", name: "wide.mp4", kind: "video", file: "w.mp4", duration: 4, hasAudio: true, status: "ready" });
  const p = run(p0, { type: "add", clip: { id: "w1", kind: "video", assetId: "w", start: 0, duration: 60, trackId: "V2" } }, { type: "multicam", id: "a", angles: [{ assetId: "v", at: 0 }, { assetId: "w", at: 2 }], remove: ["w1"] });
  assert.ok(!p.clips.some((c) => c.id === "w1"));
  assert.equal(get(p, "a").volume, 0);
  assert.ok(p.clips.some((c) => c.kind === "audio" && c.assetId === "v" && c.duration === 90));
  const q = run(p, { type: "angle", id: "a", assetId: "w", frame: 30 }), cs = q.clips.filter((c) => c.trackId === "V1" && c.start < 90).sort((x, y) => x.start - y.start);
  assert.deepEqual(cs.map((c) => [c.assetId, c.start, c.duration, c.srcIn]), [["v", 0, 30, 0], ["w", 30, 30, 3], ["v", 60, 30, 2]]);
  assert.throws(() => run(p, { type: "angle", id: "a", assetId: "w", frame: 80 }));
});

test("cameras are lined up by their sound", () => {
  let s = 7;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const scene = Uint8Array.from({ length: 6000 }, () => (rnd() < 0.04 ? 200 : 20) + rnd() * 20);
  const a = scene.slice(0, 5000), b = scene.slice(730, 5600).map((v) => v * 0.5 + rnd() * 6);
  assert.ok(Math.abs(soundOffset(a, b)! + 7.3) < 0.021);
  assert.equal(soundOffset(a, Uint8Array.from({ length: 4000 }, () => rnd() * 60)), null);
});

test("slide moves a clip between its neighbours and nothing else", () => {
  const p = run(base(), { type: "slide", id: "b", delta: 20 });
  assert.deepEqual(["a", "b", "c"].map((id) => [get(p, id).start, get(p, id).duration]), [[0, 110], [110, 90], [200, 70]]);
  assert.ok(Math.abs(get(p, "c").srcIn - (10 + 20 / 30)) < 1e-6);
  assert.equal(get(p, "b").srcIn, 5);
  noOverlap(run(base(), { type: "slide", id: "b", delta: 5000 }));
  noOverlap(run(base(), { type: "slide", id: "b", delta: -5000 }));
  assert.throws(() => run(base(), { type: "slide", id: "a", delta: 5 }));
  const s = run(base(), { type: "detachAudio", id: "b" }, { type: "slide", id: "b", delta: 20 });
  assert.equal(s.clips.find((c) => c.kind === "audio" && c.link)!.start, 110, "linked sound comes along");
});

test("replace keeps place, length and keyframes", () => {
  const p0 = base();
  p0.assets.push({ id: "n", name: "new.mp4", kind: "video", file: "n.mp4", duration: 9, hasAudio: false, status: "ready" });
  const p = run(p0, { type: "update", id: "b", patch: { scale: 1.4, keyframes: { opacity: [{ f: 0, v: 0 }, { f: 9, v: 1 }] } } }, { type: "replace", id: "b", assetId: "n", srcIn: 2 }), b = get(p, "b");
  assert.deepEqual([b.assetId, b.start, b.duration, b.srcIn, b.scale, b.keyframes!.opacity!.length], ["n", 90, 90, 2, 1.4, 2]);
  const r = run(p0, { type: "ramp", id: "b", points: [{ at: 0, speed: 1 }, { at: 1, speed: 2 }], ripple: true }, { type: "replace", id: "b", assetId: "n" });
  assert.ok(r.clips.filter((c) => c.ramp).every((c) => c.assetId === "n"));
  assert.throws(() => run(p0, { type: "replace", id: "b", assetId: "m" }));
});

test("detached sound stays linked, shows its drift, and follows speed and ramps", () => {
  const p = run(base(), { type: "detachAudio", id: "b" }), a = p.clips.find((c) => c.kind === "audio" && c.link)!;
  assert.equal(drift(p, a), 0);
  assert.deepEqual(new Set(mates(p, ["b"])), new Set(["b", a.id]));
  const off = run(p, { type: "move", ids: [a.id], delta: 7 });
  assert.equal(drift(off, get(off, a.id)), -7);
  assert.equal(drift(run(off, { type: "move", ids: [a.id], delta: -7 }), a), 0);
  const cut = run(p, { type: "split", ids: ["b"], frame: 120 });
  assert.deepEqual(mates(cut, ["b"]), ["b"], "sound shared by two pictures stays put");
  const fast = run(p, { type: "speed", id: "b", speed: 2, ripple: true }), fa = get(fast, a.id);
  assert.deepEqual([fa.start, fa.duration, fa.speed, get(fast, "c").start], [90, 45, 2, 135]);
  // a ramp in the middle of a long shared sound
  const q = run(p, { type: "split", ids: ["b"], frame: 120 }), right = q.clips.find((c) => c.start === 120 && c.trackId === "V1")!;
  const r = run(q, { type: "ramp", id: right.id, points: [{ at: 0, speed: 1 }, { at: 1, speed: 3 }], ripple: true }), v = r.clips.filter((c) => c.kind === "video" && c.ramp), s = r.clips.filter((c) => c.kind === "audio" && c.ramp);
  assert.deepEqual(s.map((c) => [c.start, c.duration, +c.srcIn.toFixed(4), +c.speed.toFixed(4)]), v.map((c) => [c.start, c.duration, +c.srcIn.toFixed(4), +c.speed.toFixed(4)]));
  noOverlap(r);
  const back = run(r, { type: "ramp", id: v[2].id, points: [], ripple: true });
  assert.equal(back.clips.filter((c) => c.ramp).length, 0);
  assert.equal(back.clips.filter((c) => c.kind === "audio" && c.link).reduce((n, c) => n + c.duration, 0), 90);
  noOverlap(back);
});

test("nest, trim, split, edit inside and take apart again", () => {
  const p = run(base(), { type: "nest", ids: ["b", "c", "t"], name: "Scene" }), n = p.clips.find((c) => c.kind === "nest")!;
  assert.deepEqual([n.trackId, n.start, n.duration, nestLength(n), p.clips.length], ["V1", 90, 180, 180, 3]);
  assert.deepEqual(timelineWords(p).map((w) => [w.t, Math.round(w.from)]), timelineWords(base()).map((w) => [w.t, Math.round(w.from)]), "words are heard at the same moments");
  const cut = run(p, { type: "split", ids: [n.id], frame: 150 }), r = cut.clips.find((c) => c.start === 150)!;
  assert.deepEqual([r.kind, r.srcIn, r.duration], ["nest", 2, 120]);
  assert.deepEqual(timelineWords(cut).map((w) => w.t), timelineWords(p).map((w) => w.t));
  const trimmed = run(p, { type: "trim", id: n.id, edge: "start", frame: 120, ripple: false });
  assert.equal(get(trimmed, n.id).srcIn, 1);
  assert.equal(get(run(trimmed, { type: "trim", id: n.id, edge: "end", frame: 999, ripple: false }), n.id).duration, 150, "never longer than what is inside");
  const grown = run(p, { type: "inside", id: n.id, ops: [{ type: "trim", id: "b", edge: "end", frame: 120, ripple: true }] });
  assert.equal(get(grown, n.id).duration, 210);
  const less = run(p, { type: "inside", id: n.id, ops: [{ type: "delete", ids: ["c"], ripple: true }] });
  assert.equal(get(less, n.id).duration, 90);
  assert.throws(() => run(p, { type: "inside", id: n.id, ops: [{ type: "delete", ids: ["b", "c", "t"] }] }));
  const back = run(p, { type: "unnest", id: n.id });
  assert.deepEqual(back.clips.map((c) => [c.id, c.trackId, c.start, c.duration, c.srcIn]), base().clips.map((c) => [c.id, c.trackId, c.start, c.duration, c.srcIn]));
  const part = run(cut, { type: "unnest", id: r.id });
  assert.equal(part.clips.filter((c) => c.trackId === "V1" && c.kind === "video").reduce((s, c) => s + c.duration, 0), 90 + 120);
  noOverlap(part);
  const twice = run(p, { type: "nest", ids: ["a", n.id] }), deep = flat(twice);
  assert.deepEqual(deep.clips.filter((c) => c.kind === "video").map((c) => [c.start, c.duration, c.srcIn]), base().clips.filter((c) => c.kind === "video").map((c) => [c.start, c.duration, c.srcIn]));
  assert.equal(inner(p, get(p, n.id)).clips.length, 3);
  assert.equal(run(p, { type: "project", patch: { fps: 60 } }).clips.find((c) => c.nest)!.nest!.clips.find((c) => c.id === "c")!.start, 180);
  assert.ok(!run(p, { type: "deleteAsset", id: "v" }).clips.some((c) => c.kind === "video" || c.nest?.clips.some((x) => x.assetId === "v")));
});

test("transitions at free ends stop when something touches", () => {
  const p = run(base(), { type: "update", id: "c", patch: { out: "wipe", outFrames: 12 } }, { type: "update", id: "a", patch: { transition: "slide", transitionFrames: 10, alone: true } });
  assert.deepEqual([edges(p, get(p, "c")), edges(p, get(p, "a"))], [{ enter: 0, exit: 12 }, { enter: 10, exit: 0 }]);
  const q = run(p, { type: "update", id: "b", patch: { out: "wipe", outFrames: 12 } });
  assert.equal(edges(q, get(q, "b")).exit, 0);
});

test("room is made without losing anything, and tracks can go but not the main one", () => {
  const p = run(base(), { type: "makeRoom", trackId: "V1", at: 45, len: 30 });
  assert.equal(p.clips.filter((c) => c.trackId === "V1").reduce((n, c) => n + c.duration, 0), 270);
  assert.ok(!p.clips.some((c) => c.trackId === "V1" && c.start < 75 && clipEnd(c) > 45));
  assert.ok(!run(base(), { type: "deleteTrack", id: "V3" }).clips.some((c) => c.id === "t"));
  assert.throws(() => run(base(), { type: "deleteTrack", id: "V1" }));
  const quick = applyOps(p, [{ type: "move", ids: ["t"], delta: 5 }], true).project;
  assert.equal(quick.assets[0], p.assets[0]);
  assert.notEqual(quick.clips[0], p.clips[0]);
});
