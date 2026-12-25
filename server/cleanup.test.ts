import assert from "node:assert/strict";
import test from "node:test";
import { type Slip, cleanOps, cutFrames, findSlips, slipsText } from "../shared/cleanup.ts";
import { captionLines, timelineWords } from "../shared/captions.ts";
import { type Project, type Word, newProject, projectDuration } from "../shared/model.ts";
import { type Op, applyOps } from "../shared/ops.ts";
import { earOf } from "./cleanup.ts";
import { pieceKey } from "./cache.ts";

/** "well um/ we |0.9| go": words of 0.3 s with 0.06 s between them; / means no gap at all, |n| a pause of n seconds. */
function say(text: string, language = "en", drift = 0): Project {
  const words: Word[] = [], silences: [number, number][] = [], db: number[] = [], sound = (n: number, v: number) => { for (let i = 0; i < Math.round(n * 100); i++) db.push(v); };
  sound(0.3, -65);
  for (const x of text.split(" ")) {
    const pause = /^\|([\d.]+)\|$/.exec(x), t = db.length / 100;
    if (pause) { sound(+pause[1], -65); if (+pause[1] >= 0.25) silences.push([t, t + +pause[1]]); continue; }
    if (x === "~") { sound(0.3, -20); continue; } // a sound the transcript knows nothing of
    const tight = x.endsWith("/");
    sound(0.3, -20);
    words.push({ t: x.replace("/", "").replace(/_/g, " "), s: +(t + drift).toFixed(3), e: +(t + 0.3 + drift).toFixed(3) });
    if (!tight) sound(0.06, -60);
  }
  sound(0.3, -65);
  const p = newProject("p", "talk"), l = { db: Float32Array.from(db), peak: new Uint8Array(db.length) };
  p.assets.push({ id: "v", name: "v.mp4", kind: "video", file: "v.mp4", duration: db.length / 100, hasAudio: true, status: "ready", silences, transcript: { language, words } });
  const q = applyOps(p, [{ type: "add", clip: { id: "a", kind: "video", assetId: "v", start: 0, duration: 99999 } }]).project;
  ears.set(q, l);
  return q;
}
const ears = new WeakMap<Project, Parameters<typeof earOf>[0]>();
const find = (p: Project) => { const l = ears.get(p); return findSlips(p, () => (l ? earOf(l) : null)); };
const brief = (p: Project) => find(p).map((x) => `${x.kind} ${x.sure}: ${x.text}`);
const heard = (p: Project) => timelineWords(p).map((w) => w.t).join(" ");
const cut = (p: Project, f: (x: Slip) => boolean = (x) => x.on) => applyOps(p, cleanOps(p, find(p).filter(f))).project;

test("fillers are found, and only clear ones are chosen", () => {
  const p = say("So um we went uh home, you know, and it was, like, great");
  assert.deepEqual(brief(p), ["filler high: um", "filler high: uh", "filler high: you know,", "filler high: like,"]);
  assert.equal(heard(cut(p)), "So we went home, and it was, great");
  assert.deepEqual(brief(say("The first is, ah, the small one")), ["filler medium: ah,"]);
  for (const ok of ["Ah that is nice", "Do you know what I mean", "I like it and you know him", "It looks like rain today", "What I mean is this", "The UM campus is near"]) assert.deepEqual(brief(say(ok)), [], ok);
});
test("um is a word in German and Portuguese", () => {
  assert.deepEqual(brief(say("Es geht um das Haus er kommt", "de")), []);
  assert.deepEqual(brief(say("Eu tenho um carro", "pt")), []);
  assert.deepEqual(brief(say("Es geht ähm uhm weiter", "de")), ["filler high: uhm"]);
});
test("Hindi fillers are suggestions and doubled words are grammar", () => {
  assert.deepEqual(brief(say("Main ghar gaya, matlab, wahan sab the", "hi")), ["filler low: matlab,"]);
  assert.ok(find(say("dheere dheere chalo aur alag alag jao", "hi")).every((x) => x.sure === "low" && !x.on));
});
test("stutters go, emphasis stays", () => {
  assert.equal(heard(cut(say("I I was going to to the shop"))), "I was going to the shop");
  assert.equal(heard(cut(say("I was I was going wh- what now"))), "I was going what now");
  assert.equal(heard(cut(say("I um I was there"))), "I was there");
  for (const t of ["It was very very good", "No, no, that is fine", "Bye bye everyone here", "Call five five two now", "I know that that works", "We won. We won."]) assert.deepEqual(find(say(t)).filter((x) => x.on), [], t);
  assert.equal(find(say("It was very very good"))[0].sure, "low");
});
test("of a sentence said again the last complete one stays", () => {
  const again = say("Today we look at three cameras. |0.5| Sorry, let me start again. |0.5| Today we look at three cameras. |0.4| The first is small.");
  assert.equal(heard(cut(again, (x) => x.on || x.kind === "pause")), "Today we look at three cameras. The first is small.");
  const start = say("So today we are going |0.8| so today we are going to build a table. It is easy.");
  assert.equal(heard(cut(start)), "so today we are going to build a table. It is easy.");
  const last = find(say("Today we look at three cameras. |0.5| Today we look at |0.8| The first is small."));
  assert.deepEqual(last.filter((x) => x.kind === "take").map((x) => [x.text, x.sure]), [["Today we look at", "medium"]]);
  for (const t of ["This is how you win. This is how you lose.", "I have five big apples. I have six big apples."]) assert.deepEqual(find(say(t)).filter((x) => x.on), [], t);
});
test("long pauses keep a breath, short ones are left alone", () => {
  const p = say("one |2| thing |0.5| here |0.9| now"), l = find(p);
  assert.deepEqual(l.map((x) => [x.kind, x.sure, x.to - x.from]), [["pause", "high", 50], ["pause", "medium", 17]]);
  assert.equal(heard(cut(p, () => true)), heard(p));
});
test("cuts sit on the sound even when the transcript is off, and never in a neighbour", () => {
  for (const drift of [-0.08, 0, 0.08]) {
    const p = say("we went |0.3| um |0.3| home again", "en", drift), x = find(p)[0], db = ears.get(p)!.db;
    assert.equal(x.kind, "filler");
    const lost = [...db.slice(Math.round((x.from / p.fps) * 100), Math.round((x.to / p.fps) * 100))].filter((v) => v > -30).length;
    assert.ok(lost >= 29 && lost <= 31, `${drift}: ${lost} loud moments cut`); // the whole "um", nothing else
  }
  const joined = find(say("we went/ um/ home again"))[0];
  assert.deepEqual([joined.sure, joined.on], ["medium", false]); // no gap to cut in
});
test("a sound between silences that has no words is pointed out", () => {
  assert.deepEqual(brief(say("we went |0.4| ~ |0.4| home")), ["filler medium: A sound without words"]);
});
test("somebody else talking at the same time makes a cut unsure; locked and free tracks are left out", () => {
  let p = say("we um went home today");
  const l = ears.get(p)!, put = (ops: Op[]) => { p = applyOps(p, ops).project; ears.set(p, l); };
  p.assets.push({ id: "o", name: "o.wav", kind: "audio", file: "o.wav", duration: 5, hasAudio: true, status: "ready", transcript: { language: "en", words: [{ t: "yes", s: 0.1, e: 2 }] } });
  put([{ type: "add", clip: { id: "b", kind: "audio", assetId: "o", start: 0, duration: 90 } }]);
  assert.equal(find(p).find((x) => x.text === "um")!.on, false);
  put([{ type: "delete", ids: ["b"] }, { type: "track", id: "V1", patch: { locked: true } }]);
  assert.deepEqual(find(p), []);
});
test("everything is one list of cuts from the end, which keeps other tracks in step", () => {
  const p = applyOps(say("So um we we went |2| um home now"), [{ type: "add", clip: { id: "t", kind: "text", text: "x", start: 120, duration: 20 } }]).project, x = say("So um we we went |2| um home now");
  const ops = cleanOps(x, find(x).filter((s) => s.on)), done = applyOps(p, ops).project;
  assert.ok(ops.length === 2 && ops.every((o, i) => o.type === "cutRange" && (!i || o.to < (ops[i - 1] as typeof o).from)));
  assert.equal(projectDuration(p) - projectDuration(done), cutFrames(ops));
  assert.equal(heard(done), "So we went home now");
  assert.match(slipsText(x, find(x)), /f-a-1-1 SURE filler/);
  assert.deepEqual(cleanOps(newProject("e", "e"), [{ from: 0, to: 10 }, { from: 5, to: 20 }, { from: 40, to: 50 }]), [{ type: "cutRange", from: 40, to: 50 }, { type: "cutRange", from: 0, to: 20 }]);
});

test("a cut does not leave a flash of the shot before", () => {
  const p = applyOps(say("one |2| thing here"), [{ type: "split", ids: ["a"], frame: 75 }]).project, l = [{ from: 25, to: 72 }];
  assert.deepEqual(cleanOps(p, l), [{ type: "cutRange", from: 25, to: 75 }]);
  assert.deepEqual(cleanOps(p, [{ from: 25, to: 60 }]), [{ type: "cutRange", from: 25, to: 60 }]);
  const spoken = applyOps(say("one |2| thing here"), [{ type: "split", ids: ["a"], frame: 85 }]).project;
  assert.deepEqual(cleanOps(spoken, [{ from: 25, to: 81 }]), [{ type: "cutRange", from: 25, to: 81 }]); // "thing" begins at 80
});
test("speaker colours reach the picture only when captions show them", () => {
  const put = (p: Project, ...ops: Op[]) => applyOps(p, ops).project, base = put(say("hi there |0.3| yes sure"), { type: "add", clip: { id: "k", kind: "captions", start: 0, duration: 60 } }), key = (p: Project) => pieceKey(p, 0, 60);
  const named = put(base, { type: "speakers", assetId: "v", names: [{ name: "Ann" }, { name: "Bo" }], who: [[0, 1, 0], [2, 3, 1]] });
  assert.equal(key(named), key(base)); // finding speakers must not redo finished pieces
  const on = put(named, { type: "update", id: "k", patch: { speakerColors: true } }), lines = captionLines(on, on.clips.find((c) => c.id === "k")!);
  assert.deepEqual(lines.map((l) => l.words.map((w) => w.t + w.color)), [["hi#ffd23f", "there#ffd23f"], ["yes#6fd3ff", "sure#6fd3ff"]]);
  const red = (p: Project) => put(p, { type: "speakers", assetId: "v", names: [{ name: "Ann", color: "#ff0000" }, { name: "Bo" }] });
  assert.notEqual(key(on), key(named));
  assert.notEqual(key(red(on)), key(on));
  const nested = put(on, { type: "nest", ids: ["a", "k"] });
  assert.notEqual(key(red(nested)), key(nested));
});
