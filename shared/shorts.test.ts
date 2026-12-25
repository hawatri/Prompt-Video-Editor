import assert from "node:assert/strict";
import test from "node:test";
import { timelineWords } from "./captions.ts";
import { type Project, clipEnd, newProject, projectDuration, sourceTime } from "./model.ts";
import { applyOps } from "./ops.ts";
import { review } from "./review.ts";
import { checkPicks, cutShort, edgesOf, editText, hookLines, laterChanged, sentences, stage, wantsShorts } from "./shorts.ts";

/** A talk of `n` sentences: eight words over 4 s, then a second of silence. */
function talk(n = 40, dots = true): Project {
  const p: Project = { ...newProject("p_talk", "Talk"), width: 1920, height: 1080 }, words = [], silences: [number, number][] = [];
  for (let i = 0; i < n; i++) { for (let k = 0; k < 8; k++) words.push({ t: k === 7 && dots ? `s${i}end.` : `s${i}w${k}`, s: i * 5 + k * 0.5, e: i * 5 + k * 0.5 + 0.45 }); silences.push([i * 5 + 3.95, i * 5 + 5]); }
  p.assets.push({ id: "m_v", name: "talk.mp4", kind: "video", file: "m_v.mp4", mini: "m_v.mini.mp4", width: 1920, height: 1080, duration: n * 5, hasAudio: true, status: "ready", transcript: { language: "en", words }, silences });
  return p;
}
const onTimeline = (p: Project) => applyOps(p, [{ type: "add", clip: { id: "c", kind: "video", assetId: "m_v", trackId: "V1", start: 0, duration: Math.round(p.assets[0].duration * p.fps) } }]).project;
const pick = (from: number, to: number) => ({ from, to, hook: "Nobody tells you this", title: "One" });
const pauses = (p: Project, track: string) => p.clips.filter((c) => c.trackId === track).flatMap((c) => (p.assets.find((a) => a.id === c.assetId)?.silences ?? []).flatMap(([a, b]): [number, number][] => { const f = Math.max(a, c.srcIn) + 0.1, t = Math.min(b, sourceTime(c, clipEnd(c), p.fps)) - 0.1, at = (x: number) => Math.round(c.start + (x - c.srcIn) * p.fps); return t > f ? [[at(f), at(t)]] : []; }));

test("a talk is read in sentences, by its full stops or else by its pauses", () => {
  for (const dots of [true, false]) { const q = stage(talk(10, dots), talk().assets[0]), said = sentences(timelineWords(stage(talk(10, dots), talk(10, dots).assets[0])), q.fps); assert.equal(said.length, 10); assert.equal(said[3].from, 15 * 30); }
  const w = (t: string, i: number) => ({ t, from: i * 10, to: i * 10 + 9, assetId: "a", index: i });
  assert.deepEqual(sentences(["Ask", "Dr.", "Who.", "यह", "अच्छा", "है।"].map(w), 30).map((x) => x.text), ["Ask Dr. Who.", "यह अच्छा है।"]);
});

test("picks go to whole sentences, and every mistake is named at once", () => {
  const q = stage(talk(), talk().assets[0]), said = timelineWords(q), ok = checkPicks(q, [pick(11.2, 33)]);
  assert.deepEqual(ok.problems, []);
  assert.equal(said[ok.fits[0].first].t, "s2w0");
  assert.equal(said[ok.fits[0].last].t, "s6end.");
  const bad = checkPicks(q, [pick(10, 34), pick(12, 38), pick(190, 400), pick(50, 53), pick(-3, 20), pick(100, 130)], { length: 30 }).problems;
  assert.equal(bad.length, 4);
  assert.match(bad[0], /Short 2.*shares too much with Short 1/);
  assert.match(bad[1], /Short 3.*inside the source.*200/);
  assert.match(bad[2], /Short 4.*15\.0 to 48\.0s/);
  assert.match(checkPicks(q, [pick(10, 34), pick(60, 90)], { count: 1 }).problems[0], /too many: 1/);
  assert.match(checkPicks(q, [pick(10, 34)], { taken: [[10, 34]] }).problems[0], /already made/);
  assert.match(checkPicks({ ...q, assets: q.assets.map((a) => ({ ...a, transcript: undefined })) }, [pick(10, 34)]).problems[0], /Nobody is heard/);
});

test("the first cut is vertical, tight, whole and free of faults", () => {
  const p = talk(), q = stage(p, p.assets[0]), words = timelineWords(q), { fits } = checkPicks(q, [pick(10, 34)]), at = edgesOf(q, words, fits[0].first, fits[0].last), s = cutShort(q, at, { hook: "Nobody tells you this about pauses", captions: true, pauses });
  assert.deepEqual([s.width, s.height], [1080, 1920]);
  assert.deepEqual(timelineWords(s).map((w) => w.t), words.slice(fits[0].first, fits[0].last + 1).map((w) => w.t), "every word and no other");
  assert.ok(projectDuration(s) < 23 * 30 && projectDuration(s) > 19 * 30, `${projectDuration(s)}`);
  assert.equal(s.clips.filter((c) => c.kind === "captions")[0].duration, projectDuration(s));
  const main = s.clips.filter((c) => c.trackId === "V1");
  assert.equal(main.length, 5);
  assert.deepEqual(main.map((c) => c.scale), [1, 1.1, 1, 1.1, 1]);
  assert.deepEqual(review(s).findings.filter((x) => x.level === "fault"), []);
  assert.ok(!review(s).findings.some((x) => ["buttons", "reading", "captions", "jumps", "offscreen"].includes(x.rule)));
  assert.equal(cutShort(q, at, { hook: "x", captions: false, pauses }).clips.some((c) => c.kind === "captions"), false);
});

test("from an edited timeline only picture and voices come along", () => {
  let p = onTimeline(talk());
  p.assets.push({ id: "m_s", name: "song.mp3", kind: "audio", file: "m_s.mp3", duration: 300, hasAudio: true, status: "ready" });
  p = applyOps(p, [{ type: "add", clip: { kind: "audio", assetId: "m_s", trackId: "A2", start: 0, duration: 6000 } }, { type: "add", clip: { kind: "text", text: "Old title", start: 300, duration: 300 } }, { type: "add", clip: { kind: "captions", start: 0, duration: 6000 } },
    { type: "add", clip: { id: "pip", kind: "video", assetId: "m_v", trackId: "V2", start: 0, duration: 6000, srcIn: 0, volume: 0, x: 595, y: -335, scale: 0.32 } }, { type: "track", id: "V1", patch: { locked: true } }, { type: "nest", ids: ["pip"], name: "Inset" }]).project;
  const q = stage(p);
  assert.deepEqual(q.clips.map((c) => c.kind).sort(), ["video", "video"]);
  assert.ok(q.tracks.every((t) => t.sync && !t.locked && /^[AV]\d+$/.test(t.id)));
  const pip = q.clips.find((c) => c.scale < 1)!;
  assert.deepEqual([Math.round(pip.x), Math.round(pip.y)], [335, -596], "the inset keeps its corner");
  const s = cutShort(q, [300, 1020], { hook: "Hi", captions: true, pauses: () => [] });
  assert.equal(projectDuration(s), 720);
  assert.equal(sourceTime(s.clips.find((c) => c.trackId === "V1")!, 0, 30), 10);
});

test("a hook is broken into balanced lines that fit", () => {
  assert.equal(hookLines("Stop doing this", 1080).text, "Stop doing this");
  const h = hookLines("Why most people never finish what they start", 1080);
  assert.equal(h.text.split("\n").length, 3);
  for (const l of h.text.split("\n")) assert.ok(l.length * h.size * 0.6 <= 1080 * 0.81, l);
  assert.ok(hookLines("Donaudampfschifffahrtsgesellschaft", 1080).size < 60);
});

test("requests for several shorts are recognised, ordinary edits are not", () => {
  for (const t of ["make 5 shorts from this", "Find a few good clips out of the podcast", "cut three vertical reels from this video"]) assert.ok(wantsShorts(t), t);
  for (const t of ["make a short video", "make a reel from these clips", "shorten this", "remove the last 2 clips"]) assert.ok(!wantsShorts(t), t);
});

test("another version's timeline comes in as one edit, and bad ones are refused", () => {
  const p = onTimeline(talk()), v = applyOps(p, [{ type: "cutRange", from: 0, to: 60 }, { type: "add", clip: { kind: "text", text: "Why?", start: 0, duration: 60 } }, { type: "addTrack", kind: "visual", name: "Mine" }]).project;
  const from = { tracks: v.tracks, clips: v.clips, width: v.width, height: v.height, fps: v.fps }, k = applyOps(p, [{ type: "timeline", from }]).project;
  assert.equal(editText(k), editText(v));
  assert.notEqual(editText(k), editText(p));
  assert.equal(k.id, p.id);
  k.clips[0].start = 999;
  assert.notEqual(v.clips[0].start, 999, "it is a copy");
  assert.throws(() => applyOps({ ...p, assets: [] }, [{ type: "timeline", from }]), /not in this project/);
  assert.throws(() => applyOps(p, [{ type: "timeline", from: { ...from, tracks: from.tracks.slice(1) } }]), /No track/);
  assert.throws(() => applyOps(p, [{ type: "timeline", from: { ...from, fps: NaN } }]), /fps/);
});

test("an opening that also changed later parts is noticed", () => {
  const p = onTimeline(talk());
  assert.equal(laterChanged(p, applyOps(p, [{ type: "cutRange", from: 0, to: 90 }]).project), false);
  assert.equal(laterChanged(p, applyOps(p, [{ type: "add", insert: true, clip: { kind: "video", assetId: "m_v", trackId: "V1", start: 0, duration: 60, srcIn: 100 } }]).project), false);
  assert.equal(laterChanged(p, applyOps(p, [{ type: "cutRange", from: 3000, to: 3300 }]).project), true);
});
