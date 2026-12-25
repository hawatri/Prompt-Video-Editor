import assert from "node:assert/strict";
import test from "node:test";
import { captionLines } from "./captions.ts";
import { dubState, fitDub, undub, voiceLevel } from "./dub.ts";
import { toSrt } from "./interchange.ts";
import { type Clip, type Project, clipEnd, newProject } from "./model.ts";
import { type Op, applyOps } from "./ops.ts";
import { review } from "./review.ts";
import { extraFonts, gap, isLang, isRtl, joinText, langName, sameLang, tokens, weight, wrongLetters } from "./scripts.ts";
import { languagesOf, phrases, segmentsOf, showLanguage, toTranslate, translatedLines, twoRows, units } from "./translate.ts";

// Three sentences: words 0-4, 5-14 (with a comma after 10) and 15-18, half a second a word, a breath between sentences.
const SAID = "Hello my dear old friends. Today we cook some fresh pasta, and eat it together. It is really easy.".split(" ");
const words = SAID.map((t, i) => { const at = i * 0.5 + (i > 4 ? 1 : 0) + (i > 14 ? 1 : 0); return { t, s: at, e: at + 0.4 }; });
const make = (): Project => {
  const p = newProject("p", "test");
  p.assets.push({ id: "v", name: "talk.mp4", kind: "video", file: "v.mp4", duration: 14, width: 1080, height: 1920, hasAudio: true, status: "ready", transcript: { language: "en", words } });
  return applyOps(p, [{ type: "add", clip: { id: "a", kind: "video", assetId: "v", start: 0, duration: 360 } }, { type: "add", clip: { id: "cap", kind: "captions", start: 0, duration: 360, y: 300, lang: "es" } }]).project;
};
const run = (p: Project, ...ops: Op[]) => applyOps(p, ops).project;
const ES = [{ from: 0, to: 5, t: "Hola, mis queridos amigos." }, { from: 5, to: 15, t: "Hoy cocinamos pasta fresca, y luego la comemos juntos." }, { from: 15, to: 19, t: "Es muy fácil." }];
const spanish = (p = make()) => run(p, { type: "translate", assetId: "v", lang: "es", segs: ES });
const cap = (p: Project, id = "cap") => p.clips.find((c) => c.id === id)!;
const show = (p: Project) => captionLines(p, cap(p)).map((l) => joinText(l.words.map((w) => w.t))).join(" | ");
const near = (a: number, b: number, by = 1) => assert.ok(Math.abs(a - b) <= by, `${a} is not near ${b}`);

test("speech falls into sentences, and long ones are split at a comma or a breath", () => {
  assert.deepEqual(phrases(words), [[0, 5], [5, 15], [15, 19]]);
  const long = Array.from({ length: 40 }, (_, i) => ({ t: i === 17 ? "word," : "word", s: i * 0.3, e: i * 0.3 + 0.25 })), ps = phrases(long);
  assert.equal(ps[0][0], 0); assert.equal(ps.at(-1)![1], 40);
  ps.slice(1).forEach((x, i) => assert.equal(x[0], ps[i][1], "nothing lost between phrases"));
  assert.ok(ps.some(([a]) => a === 18), "breaks after the comma");
  assert.ok(ps.every(([a, b]) => weight(long.slice(a, b).map((w) => w.t).join(" ")) <= 84));
});

test("a translation is shown while its phrase is said", () => {
  const p = spanish(), ls = captionLines(p, cap(p));
  assert.equal(show(p), "Hola, mis queridos amigos. | Hoy cocinamos pasta fresca, | y luego la comemos juntos. | Es muy fácil.");
  near(ls[0].from, 0); near(ls[1].from, words[5].s * 30); near(ls[3].from, words[15].s * 30);
  assert.ok(ls.every((l, i) => !ls[i + 1] || l.to <= ls[i + 1].from + 1e-6));
  assert.deepEqual(toTranslate(p, "es"), []);
});

test("it follows cuts, a new order and speed", () => {
  let p = run(spanish(), { type: "cutRange", from: 0, to: 105 }); // the first sentence goes
  assert.match(show(p), /^Hoy cocinamos/); near(captionLines(p, cap(p))[0].from, 0);
  p = run(spanish(), { type: "split", ids: ["a"], frame: 270 }); // the last sentence moves to the front
  const last = p.clips.find((c) => c.kind === "video" && c.start === 270)!;
  p = run(p, { type: "insertMove", ids: [last.id], at: 0 });
  assert.match(show(p), /^Es muy fácil\. \| Hola/);
  p = run(spanish(), { type: "speed", id: "a", speed: 2, ripple: false });
  near(captionLines(p, cap(p))[1].from, words[5].s * 15);
});

test("a phrase across several cuts stays one phrase", () => {
  const p = run(spanish(), { type: "split", ids: ["a"], frame: 150 });
  assert.equal(units(p, "es").units.length, 3);
  // a filler word cut out of the middle does not break it either
  const q = run(spanish(), { type: "cutRange", from: Math.round(words[8].s * 30) - 1, to: Math.round(words[8].e * 30) + 1 });
  assert.equal(show(q), show(p)); assert.deepEqual(toTranslate(q, "es"), []);
});

test("half a phrase shows its half, and can be translated by itself without losing the whole", () => {
  const cutAt = Math.round(words[10].s * 30) - 2, p = run(spanish(), { type: "cutRange", from: cutAt, to: 360 });
  assert.equal(show(p), "Hola, mis queridos amigos. | Hoy cocinamos pasta fresca,");
  const [t] = toTranslate(p, "es");
  assert.deepEqual([t.why, t.from, t.to, t.src, t.was], ["cut", 5, 10, "Today we cook some fresh pasta,".split(" ").slice(0, 5).join(" "), ES[1].t]);
  const q = run(p, { type: "translate", assetId: "v", lang: "es", segs: [{ from: t.from, to: t.to, t: "Hoy hacemos pasta" }] });
  assert.match(show(q), /Hoy hacemos pasta$/); assert.deepEqual(toTranslate(q, "es"), []);
  assert.match(show(run(q, { type: "trim", id: "a", edge: "end", frame: 360 })), /y luego la comemos juntos/, "the whole phrase is back when its words are");
});

test("a corrected word marks only its phrase, which stays on screen until it is done again", () => {
  const p = run(spanish(), { type: "word", assetId: "v", index: 9, text: "pizza" });
  assert.equal(show(p), show(spanish()));
  const todo = toTranslate(p, "es");
  assert.deepEqual(todo.map((t) => [t.why, t.id, t.was]), [["changed", "v:5-15", ES[1].t]]);
  assert.match(todo[0].src, /pizza/);
  assert.deepEqual(toTranslate(run(p, { type: "translate", assetId: "v", lang: "es", segs: [{ from: 5, to: 15, t: "Hoy pizza." }] }), "es"), []);
  assert.deepEqual(toTranslate(run(p, { type: "word", assetId: "v", index: 9, text: SAID[9] }), "es"), [], "putting the word back is enough");
});

test("a new transcript keeps phrases whose words are still there, and drops the others", () => {
  const p = spanish(), a = p.assets[0];
  a.transcript = { language: "en", words: [{ t: "Um", s: 0, e: 0.02 }, ...words.map((w) => ({ ...w, s: w.s + 0.03, e: w.e + 0.03 }))] };
  assert.deepEqual(segmentsOf(a, "es").map((s) => [s.from, s.to, s.stale]), [[1, 6, false], [6, 16, false], [16, 20, false]]);
  a.transcript = { language: "en", words: words.slice(0, 9).map((w) => ({ ...w, t: "x" + w.t, s: w.s + 5, e: w.e + 5 })) };
  assert.deepEqual(segmentsOf(a, "es"), []);
});

test("words without a translation are asked for in whole phrases", () => {
  const p = make();
  assert.deepEqual(toTranslate(p, "es").map((t) => [t.from, t.to, t.why]), [[0, 5, "new"], [5, 15, "new"], [15, 19, "new"]]);
  assert.equal(captionLines(p, cap(p)).length, 0);
  assert.deepEqual(toTranslate(run(p, { type: "cutRange", from: 75, to: 360 }), "es").map((t) => t.id), ["v:0-5"], "only what is on the timeline");
});

test("bad translations are refused, and a language can be forgotten", () => {
  const p = make(), bad = (o: object) => assert.throws(() => run(p, { type: "translate", assetId: "v", lang: "es", segs: [{ from: 0, to: 5, t: "a", ...o }] }));
  bad({ t: "  " }); bad({ to: 99 }); bad({ from: 5 }); bad({ from: -1 });
  assert.throws(() => run(p, { type: "translate", assetId: "v", lang: "../x", segs: [] }));
  assert.throws(() => run(p, { type: "update", id: "cap", patch: { lang: "not a language" } }));
  assert.equal(cap(run(p, { type: "update", id: "cap", patch: { lang: "" } })).lang, undefined);
  assert.deepEqual(languagesOf(spanish()), ["es"]);
  assert.deepEqual(languagesOf(run(spanish(), { type: "translate", assetId: "v", lang: "es", segs: null })), []);
});

test("saving a translation never changes the step before it", () => {
  const p = make(), before = JSON.stringify(p);
  applyOps(p, [{ type: "translate", assetId: "v", lang: "es", segs: ES }], true);
  assert.equal(JSON.stringify(p), before);
});

test("captions in the language that is spoken need no translation", () => {
  const p = run(make(), { type: "update", id: "cap", patch: { lang: "en-GB" } });
  assert.match(show(p), /^Hello my dear old friends\./); assert.deepEqual(toTranslate(p, "en-GB"), []);
  assert.equal(show(run(p, { type: "cutRange", from: 0, to: 30 })).startsWith("dear old friends."), true, "exactly the words that are left");
  assert.ok(!sameLang("zh", "zh-Hant")); assert.ok(sameLang("pt", "pt-BR")); assert.ok(!sameLang("", "en"));
});

test("two languages at once, each on its own track, and the review accepts them", () => {
  let p = run(spanish(), { type: "update", id: "cap", patch: { lang: "" } });
  p = run(p, ...showLanguage(p, "es", "under", 360, "cap2"));
  assert.notEqual(cap(p).trackId, cap(p, "cap2").trackId);
  assert.ok(cap(p, "cap2").y > cap(p).y);
  assert.equal(joinText(captionLines(p, cap(p))[0].words.map((w) => w.t)), "Hello my dear old"); assert.match(joinText(captionLines(p, cap(p, "cap2"))[0].words.map((w) => w.t)), /^Hola/);
  const rules = (q: Project) => review(q).findings.map((f) => f.rule).filter((r) => ["captions", "translation", "dub", "music", "overlap"].includes(r));
  assert.deepEqual(rules(p), []);
  assert.deepEqual(rules(run(p, { type: "split", ids: ["cap2"], frame: 200 })), [], "one language may be in several clips");
  assert.deepEqual(rules(run(p, { type: "word", assetId: "v", index: 9, text: "pizza" })), ["translation"]);
  assert.deepEqual(rules(run(p, { type: "trim", id: "cap2", edge: "end", frame: 200 })), ["captions"]);
  assert.deepEqual(rules(run(p, { type: "translate", assetId: "v", lang: "es", segs: null })), ["translation"]);
  assert.deepEqual(showLanguage(p, "es", "under", 360, "x"), [], "already on screen");
  const third = cap(run(p, ...showLanguage(p, "hi", "under", 360, "cap3")), "cap3");
  assert.ok(third.y > cap(p, "cap2").y + 80 || third.y < cap(p).y - 100, "a third language finds a free place"); assert.ok(Math.abs(third.y) < 960 * 0.95);
});

test("subtitles can be saved per language", () => {
  const p = spanish(), s = toSrt(p, "es");
  assert.match(s, /^1\n00:00:00,000 --> 00:00:0\d,\d+\nHola, mis queridos amigos\.\n/); assert.match(toSrt(p), /Hello my dear/); assert.match(toSrt(run(p, { type: "delete", ids: ["cap"] }), "es"), /Hoy cocinamos/);
  assert.equal(twoRows("short", "es"), "short");
  const [a, b] = twoRows("Hoy cocinamos pasta fresca, y luego la comemos todos juntos", "es").split("\n");
  assert.deepEqual([a, b], ["Hoy cocinamos pasta fresca,", "y luego la comemos todos juntos"]);
});

test("scripts without spaces, marks and right-to-left text", () => {
  const ja = tokens("今日は、「パスタ」を作ります。", "ja");
  assert.equal(joinText(ja), "今日は、「パスタ」を作ります。"); assert.ok(ja.length > 3); assert.ok(ja.every((t) => !/^[、。」]/.test(t) && !/「$/.test(t)));
  assert.equal(joinText(tokens("วันนี้เราทำ พาสต้า", "th")), "วันนี้เราทำ พาสต้า", "a space that means something stays");
  assert.deepEqual([gap("AI", "です"), gap("hello", "world"), gap("한국어", "말")], ["", " ", " "]);
  assert.equal(weight("कि"), 1); assert.equal(weight("漢字"), 4);
  assert.ok(isRtl("مرحبا بكم في iPhone")); assert.ok(!isRtl("Hello"));
  assert.deepEqual(extraFonts("Hello, señor"), []); assert.deepEqual(extraFonts("नमस्ते"), []); assert.deepEqual(extraFonts("مرحبا"), ["Noto Sans Arabic"]);
  assert.deepEqual([extraFonts("漢字", "zh"), extraFonts("漢字", "zh-Hant"), extraFonts("漢字", "ja"), extraFonts("かな"), extraFonts("한국어"), extraFonts("Dziękuję")], [["Noto Sans SC"], ["Noto Sans TC"], ["Noto Sans JP"], ["Noto Sans JP"], ["Noto Sans KR"], ["Noto Sans"]]);
  assert.ok(wrongLetters(["Hello"], "hi")); assert.ok(!wrongLetters(["Instagram", "नमस्ते"], "hi")); assert.ok(!wrongLetters(["Hola"], "es"));
  assert.ok(isLang("pt-BR") && isLang("zh-Hant") && !isLang("english please") && !isLang("")); assert.equal(langName("hi"), "Hindi");
});

test("fast speech gives fewer, longer lines, and long text stays while nobody speaks", () => {
  const p = run(make(), { type: "translate", assetId: "v", lang: "es", segs: [{ from: 0, to: 5, t: "Hola a todos mis muy queridos y viejos amigos de toda la vida, bienvenidos." }] });
  const ls = translatedLines(p, cap(p), "es");
  assert.ok(ls.every((l) => l.to - l.from >= 0.8 * 30 - 1)); assert.ok(ls.at(-1)!.to > words[4].e * 30 + 15);
});

/* ---- dubbing ---- */
test("dubbed phrases never overlap and are never rushed", () => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 200; k++) {
    let at = 0; const list = Array.from({ length: 12 }, () => { at += rnd() * 40; const from = at; at += 20 + rnd() * 90; return { from, to: at, seconds: 0.4 + rnd() * 4 }; }), fits = fitDub(list, Math.ceil(at) + 20, 30);
    fits.forEach((f, i) => { assert.ok(f.tempo >= 1 && f.tempo <= 1.25); assert.ok(f.frames >= (list[i].seconds / f.tempo) * 30 - 1e-3); if (i) assert.ok(f.start > fits[i - 1].start + fits[i - 1].frames); assert.ok(Number.isInteger(f.start) && f.start >= 0); });
  }
});
test("a phrase that fits keeps its speed and its place; a long one uses the silence first", () => {
  assert.deepEqual(fitDub([{ from: 30, to: 90, seconds: 1.5 }, { from: 150, to: 200, seconds: 1 }], 300, 30).map((f) => [f.start, f.tempo, f.late, f.cut]), [[30, 1, 0, 0], [150, 1, 0, 0]]);
  assert.equal(fitDub([{ from: 30, to: 90, seconds: 3.5 }, { from: 150, to: 200, seconds: 1 }], 300, 30)[0].tempo, 1);
  const tight = fitDub([{ from: 30, to: 90, seconds: 4.4 }, { from: 150, to: 200, seconds: 1 }], 300, 30);
  assert.ok(tight[0].tempo > 1 && tight[0].tempo <= 1.25); assert.equal(tight[1].late, 0);
  const over = fitDub([{ from: 30, to: 90, seconds: 6 }, { from: 150, to: 200, seconds: 1 }], 300, 30);
  assert.ok(over[0].start < 30 && over[1].late > 0);
  assert.ok(fitDub([{ from: 0, to: 30, seconds: 5 }], 60, 30)[0].cut > 0);
});
test("the original voice goes down, keeps its captions, and comes back exactly", () => {
  const p = run(spanish(), { type: "update", id: "a", patch: { volume: 0.8 } }), quiet = run(p, ...voiceLevel(p, 0.1)), mute = run(quiet, ...voiceLevel(quiet, 0));
  const v = (q: Project) => q.clips.find((c) => c.id === "a")!;
  near(v(quiet).volume, 0.08, 1e-6); assert.ok(v(mute).volume < 0.001); assert.equal(show(mute), show(p), "captions stay although nobody is heard");
  const back = run(mute, ...voiceLevel(mute, 1));
  near(v(back).volume, 0.8, 0.01); assert.equal(v(back).dubbed, undefined);
  const hand = run(quiet, { type: "update", id: "a", patch: { volume: 1 } });
  assert.equal(v(hand).dubbed, undefined); assert.deepEqual(voiceLevel(hand, 1), []);
  const keyed = run(p, { type: "update", id: "a", patch: { keyframes: { volume: [{ f: 0, v: 1 }, { f: 90, v: 0.5 }] } } }), low = run(keyed, ...voiceLevel(keyed, 0.2));
  assert.deepEqual(v(low).keyframes!.volume!.map((k) => k.v), [0.2, 0.1]);
});
test("the original voice inside a nested clip goes down too", () => {
  const p = run(spanish(), { type: "nest", ids: ["a"] }), q = run(p, ...voiceLevel(p, 0.1)), n = (x: Project): Clip => x.clips.find((c) => c.nest)!.nest!.clips[0];
  near(n(q).volume, 0.1, 1e-6); near(n(run(q, ...voiceLevel(q, 1))).volume, 1, 1e-4);
});
test("a dub is recognised, checked against the edit, and removed cleanly", () => {
  let p = spanish();
  const us = units(p, "es").units, ops: Op[] = us.flatMap((u, i): Op[] => [{ type: "addAsset", asset: { id: "d" + i, name: "x", kind: "audio", file: `d${i}.wav`, duration: 8, hasAudio: true, status: "ready", madeBy: "dub:es:abc:1.00" } }, { type: "add", clip: { id: "c" + i, kind: "audio", assetId: "d" + i, trackId: "A1", start: Math.round(u.from), duration: 60, text: u.text } }]);
  p = run(p, ...ops, ...voiceLevel(p, 0.1));
  assert.deepEqual(dubState(p), { lang: "es", wrong: 0 });
  p = run(p, { type: "trim", id: "c1", edge: "end", frame: clipEnd(p.clips.find((c) => c.id === "c1")!) + 100 });
  assert.ok(!review(p).findings.some((f) => f.rule === "music" || f.rule === "dub"), "a voice is not music");
  assert.equal(dubState(run(p, { type: "word", assetId: "v", index: 0, text: "Hi" }, { type: "translate", assetId: "v", lang: "es", segs: [{ from: 0, to: 5, t: "Buenas." }] }))!.wrong, 2);
  const q = run(p, ...undub(p));
  assert.deepEqual([q.clips.length, q.assets.length, q.clips.find((c) => c.id === "a")!.volume, dubState(q)], [2, 1, 1, null]);
});

test("a fixed number of words per line never leaves one word alone at the end", () => {
  for (const [count, per] of [[7, 3], [10, 3], [13, 4]]) {
    const p = newProject("p", "t"), src = Array.from({ length: count }, (_, i) => ({ t: `w${i}`, s: i, e: i + 0.9 }));
    p.assets.push({ id: "v", name: "v", kind: "video", file: "v.mp4", duration: 30, hasAudio: true, status: "ready", transcript: { language: "en", words: src } });
    const q = applyOps(p, [{ type: "add", clip: { kind: "video", assetId: "v", start: 0, duration: 900 } }, { type: "translate", assetId: "v", lang: "de", segs: [{ from: 0, to: count, t: Array.from({ length: count }, (_, i) => `Wort${i}`).join(" ") }] },
      { type: "add", clip: { id: "cap", kind: "captions", start: 0, duration: 900, lang: "de", wordsPerLine: per } }]).project;
    const sizes = translatedLines(q, q.clips.find((c) => c.id === "cap")!, "de").map((l) => l.words.length);
    assert.ok(Math.min(...sizes) > 1 && Math.max(...sizes) <= per && sizes.reduce((a, b) => a + b) === count, sizes.join());
  }
});
