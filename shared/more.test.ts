import assert from "node:assert/strict";
import test from "node:test";
import { areaAt } from "./areas.ts";
import { toTimeline } from "./board.ts";
import { readSite } from "./brand.ts";
import { fill, parseTable, slots } from "./bulk.ts";
import { fits, paramsOf } from "./controls.ts";
import { roleFor } from "./crew.ts";
import { rideOn, thin, toFrame, toSource } from "./framing.ts";
import { around, marksText } from "./marks.ts";
import { correct, match, tone } from "./measure.ts";
import { type Asset, type Clip, type Project, applyEase, bezier, clipEnd, maskAt, newProject, valueAt } from "./model.ts";
import { fitMusic, sections } from "./music.ts";
import { applyOps } from "./ops.ts";
import { personLayers } from "./person.ts";
import { soundGraph, soundOf, tidySound } from "./sound.ts";

const vid = (id: string, o: Partial<Asset> = {}): Asset => ({ id, name: id + ".mp4", kind: "video", file: id + ".mp4", duration: 60, width: 1920, height: 1080, fps: 30, hasAudio: true, status: "ready", ...o });
const make = (o: Partial<Project> = {}): Project => ({ ...newProject("p", "p"), assets: [vid("m1"), vid("m2"), { ...vid("song"), kind: "audio", duration: 20, beats: Array.from({ length: 39 }, (_, i) => 0.5 + i * 0.5) }], ...o });
const add = (p: Project, clip: Partial<Clip> & Pick<Clip, "kind" | "start" | "duration">) => applyOps(p, [{ type: "add", clip }]).project;

test("own easing curves start at 0 and end at 1", () => {
  assert.ok(Math.abs(bezier(0.5, [0.42, 0, 0.58, 1]) - 0.5) < 1e-3);
  for (const e of ["back", "spring", "bounce", [0.1, 1.3, 0.4, 1]] as const) { assert.ok(Math.abs(applyEase(0, e as never)) < 0.02, String(e)); assert.ok(Math.abs(applyEase(1, e as never) - 1) < 0.01, String(e)); }
  assert.throws(() => applyOps(add(make(), { id: "c", kind: "text", text: "x", start: 0, duration: 30 }), [{ type: "update", id: "c", patch: { keyframes: { x: [{ f: 0, v: 1, ease: [1, 2] as never }] } } }]), /four numbers/);
});
test("masks move by keyframes and keep their own values otherwise", () => {
  const c = { mask: { shape: "ellipse", x: 0.1, y: 0, w: 0.5, h: 0.5, feather: 0, round: 0, invert: false }, keyframes: { maskX: [{ f: 0, v: 0, ease: "linear" }, { f: 10, v: 1, ease: "linear" }] } } as unknown as Clip;
  assert.equal(maskAt(c, 5).x, 0.5); assert.equal(maskAt(c, 5).w, 0.5);
});
test("a place on screen and in the footage convert both ways", () => {
  const p = add(make(), { id: "c", kind: "video", assetId: "m1", start: 0, duration: 90, scale: 1.4, x: 60, y: -90, panX: 0.4 }), c = p.clips[0], r = { x: 0.3, y: 0.7, w: 0.2, h: 0.1 }, back = toFrame(p, c, p.assets[0], toSource(p, c, p.assets[0], r, 4), 4);
  for (const k of ["x", "y", "w", "h"] as const) assert.ok(Math.abs(back[k] - r[k]) < 1e-9);
  // 16:9 footage in a 9:16 video: the middle stays the middle, and a third of the width is much less of the footage
  const s = toSource(p, { ...c, scale: 1, x: 0, y: 0, panX: 0 }, p.assets[0], { x: 0.5, y: 0.5, w: 1, h: 1 }, 0);
  assert.ok(Math.abs(s.x - 0.5) < 1e-9 && Math.abs(s.w - (1080 / 1920) ** 2) < 1e-6 && Math.abs(s.h - 1) < 1e-9);
});
test("a title rides on what was tracked and keeps its distance", () => {
  let p = add(make({ width: 1920, height: 1080 }), { id: "v", kind: "video", assetId: "m1", start: 0, duration: 90 });
  p = add(p, { id: "t", kind: "text", text: "Me", start: 30, duration: 30, x: 100, y: -200 });
  const boxes = Array.from({ length: 91 }, (_, i) => [i / 30, 0.2 + i * 0.005, 0.5, 0.1, 0.1] as [number, number, number, number, number]), k = rideOn(p, p.clips.find((c) => c.id === "t")!, p.clips.find((c) => c.id === "v")!, p.assets[0], boxes, 30, false)!, t = { ...p.clips.find((c) => c.id === "t")!, keyframes: k };
  assert.ok(Math.abs(valueAt(t, "x", 0) - 100) < 3); assert.ok(Math.abs(valueAt(t, "x", 20) - (100 + 20 * 0.005 * 1920)) < 4); assert.ok(k.x!.length < 5, "a straight way needs few keys");
  assert.equal(thin([{ f: 0, v: 0 }, { f: 1, v: 5 }, { f: 2, v: 0 }], 1).length, 3);
});
test("a hidden area follows its path and is gone while the thing is", () => {
  const a = { x: 0, y: 0, w: 0.1, h: 0.1, how: "blur" as const, path: [[0, 0.1, 0.5, 0.1, 0.1], [0.5, 0.3, 0.5, 0.1, 0.1], [4, 0.9, 0.5, 0.1, 0.1]] as [number, number, number, number, number][] };
  assert.ok(Math.abs(areaAt(a, 0.25)!.x - 0.2) < 1e-9); assert.equal(areaAt(a, 2), null); assert.equal(areaAt(a, 9), null);
});
test("words can go behind a tracked thing, only while it was tracked", () => {
  let p = make(); p.assets[0].objects = [{ id: "o1", name: "Car", from: 1, to: 2, file: "car.mp4", boxes: [] }];
  p = add(p, { id: "v", kind: "video", assetId: "m1", start: 0, duration: 90 }); p = add(p, { id: "t", kind: "text", text: "FAST", start: 0, duration: 90, behind: true, behindOf: "o1" });
  assert.deepEqual(personLayers(p).map((l) => [l.from, l.to, l.mask]), [[30, 60, "car.mp4"]]);
});
test("automatic colour pulls a dark blue picture towards neutral, and leaves a good one alone", () => {
  const px = (f: (i: number) => number[]) => Uint8Array.from(Array.from({ length: 900 }, (_, i) => f(i)).flat()), dark = correct(tone(px((i) => [i / 9, i / 8, i / 6.4]))), good = correct(tone(px((i) => { const v = 10 + i / 3.75; return [v, v, v]; })));
  assert.ok(dark.brightness! > 1.1 && dark.temperature! > 0.1, JSON.stringify(dark)); assert.ok(Math.abs(good.brightness! - 1) < 0.08 && Math.abs(good.temperature!) < 0.02, JSON.stringify(good));
  const warm = tone(px((i) => [40 + i / 5, 36 + i / 5.5, 28 + i / 6.5])), cool = tone(px((i) => [28 + i / 6.5, 36 + i / 5.5, 40 + i / 5]));
  assert.ok(match(cool, warm).temperature! > 0.15); assert.ok(match(warm, cool).temperature! < -0.15); assert.ok(Math.abs(match(warm, warm).temperature!) < 0.01);
});
test("music is cut to the picture with a fade, or repeated on the beat without a hole", () => {
  const base = add(make(), { id: "m", kind: "audio", assetId: "song", start: 0, duration: 600, trackId: "A2" }), short = applyOps(base, fitMusic(base, base.clips[0], base.assets[2], 300)).project;
  assert.equal(clipEnd(short.clips[0]), 300); assert.ok(short.clips[0].fadeOut > 10);
  const long = applyOps(base, fitMusic(base, base.clips[0], base.assets[2], 1800)).project, l = long.clips.filter((c) => c.kind === "audio").sort((a, b) => a.start - b.start);
  assert.equal(clipEnd(l.at(-1)!), 1800); l.slice(1).forEach((c, i) => { assert.equal(c.start, clipEnd(l[i])); const beat = (c.srcIn - 0.5) / 0.5; assert.ok(Math.abs(beat - Math.round(beat)) < 1e-6); });
});
test("a song falls into parts by how loud it is", () => {
  const beats = Array.from({ length: 128 }, (_, i) => i * 0.5), db = Float32Array.from({ length: 6400 }, (_, i) => (i < 1600 ? -30 : i < 4800 ? -12 : -32)), s = sections(db, beats);
  assert.deepEqual(s.map((x) => x.name), ["Intro", "Peak", "Outro"]); assert.ok(Math.abs(s[1].from - 16) < 0.6);
});
test("sound settings are cleaned, named and turned into one filter", () => {
  assert.equal(tidySound({ denoise: 0, low: 0 }), undefined); assert.deepEqual(tidySound({ low: 99, place: "moon" as never }), { low: 12 });
  assert.match(soundGraph({ pitch: 3, place: "hall" }), /asetrate=.*asplit.*amix.*\[out\]$/);
  const a = vid("m1", { sounds: [{ key: JSON.stringify([["low", 3]]), file: "x.m4a" }] });
  assert.equal(soundOf({ sound: { low: 3 } }, a), "x.m4a"); assert.equal(soundOf({ sound: { low: 4 } }, a), null); assert.equal(soundOf({}, a), undefined);
});
test("one project makes many videos from a table", () => {
  const rows = parseTable('name;photo\n"Ana; Maria";m2.mp4\nBo;gone\n'); assert.deepEqual(rows[0], { name: "Ana; Maria", photo: "m2.mp4" });
  let p = add(make(), { id: "t", kind: "text", text: "Hi {{ Name }}!", start: 0, duration: 30 }); p = add(p, { id: "v", kind: "video", assetId: "m1", name: "{{photo}}", start: 0, duration: 30 });
  assert.deepEqual(slots(p).sort(), ["Name", "photo"]);
  const one = fill(p, rows[0]); assert.equal(one.project.clips.find((c) => c.id === "t")!.text, "Hi Ana; Maria!"); assert.equal(one.project.clips.find((c) => c.id === "v")!.assetId, "m2"); assert.deepEqual(one.problems, []);
  assert.equal(fill(p, rows[1]).problems.length, 1); assert.equal(p.clips.find((c) => c.id === "t")!.text, "Hi {{ Name }}!");
});
test("graphic settings take only what fits", () => {
  const c = [{ key: "n", type: "number" as const, label: "N", value: 5, min: 0, max: 10 }, { key: "c", type: "color" as const, label: "C", value: "#ffffff" }];
  assert.deepEqual(paramsOf(c, { n: 99, c: "red;}", x: 1 }), { n: 10, c: "#ffffff" }); assert.equal(fits(c[0], "abc"), undefined);
});
test("a marked wish says where, when and what, and finds its specialist", () => {
  const p = add(make(), { id: "t", kind: "text", text: "Hello", start: 30, duration: 60 }), box = around([[[0.7, 0.1], [0.9, 0.2]]]), s = marksText(p, [{ id: "k", kind: "change", text: "make it bigger", at: 0, from: 60, to: 60, box, clip: "t" }]);
  assert.match(s, /at 2\.00s, in the top right/); assert.match(s, /"Hello"/);
  assert.equal(roleFor({ text: "too dark here" }), "Colourist"); assert.equal(roleFor({ text: "music is too loud" }), "Sound designer"); assert.equal(roleFor({ text: "cut this earlier" }), undefined);
});
test("a plan becomes clips once, in its order", () => {
  let p = applyOps(make(), [{ type: "shot", id: "s1", patch: { note: "Wide", seconds: 2, assetId: "m1", srcIn: 3 } }, { type: "shot", id: "s2", patch: { note: "Close", seconds: 1 } }, { type: "shot", id: "s2", at: 0 }]).project;
  assert.deepEqual(p.board!.map((s) => s.id), ["s2", "s1"]); p = applyOps(p, toTimeline(p)).project;
  assert.deepEqual(p.clips.map((c) => [c.kind, c.start, c.duration]), [["text", 0, 30], ["video", 30, 60]]); assert.deepEqual(toTimeline(p), []);
});
test("a web page gives a first brand kit", () => {
  const b = readSite(`<title>Acme | Tools</title><meta name="theme-color" content="#0a7cff"><link rel="apple-touch-icon" href="/i.png"><link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@700">`, `:root{--accent:#ff5500} a{color:#0a7cff} body{background:#0b0b12;font-family:"Space Grotesk",sans-serif}`, "https://acme.test/x");
  assert.equal(b.name, "Acme"); assert.equal(b.fonts.title, "Space Grotesk"); assert.equal(b.logoUrl, "https://acme.test/i.png"); assert.deepEqual([b.colors.main, b.colors.accent].sort(), ["#0a7cff", "#ff5500"]);
});
