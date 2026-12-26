import assert from "node:assert/strict";
import test from "node:test";
import { parseXml, readTimeline, rebuild, toFcpxml } from "./exchange.ts";
import { toEdl, toXml } from "./interchange.ts";
import { type Asset, type Project, newProject } from "./model.ts";
import { applyOps } from "./ops.ts";

const a = (id: string, name: string, kind: Asset["kind"] = "video"): Asset => ({ id, name, kind, file: id + ".mp4", duration: kind === "image" ? 0 : 60, width: 1920, height: 1080, fps: 30, hasAudio: kind !== "image", status: "ready" });
const p0: Project = { ...newProject("p", "Trip & fun", { width: 1920, height: 1080 }), assets: [a("m1", "beach day.mp4"), a("m2", "song.mp3", "audio"), a("m3", "sign.png", "image")] };
const p = applyOps(p0, [
  { type: "add", clip: { id: "c1", kind: "video", assetId: "m1", start: 0, duration: 90, srcIn: 5, trackId: "V1" } }, { type: "add", clip: { id: "c2", kind: "video", assetId: "m1", start: 90, duration: 60, srcIn: 20, speed: 2, trackId: "V1" } },
  { type: "add", clip: { id: "c3", kind: "image", assetId: "m3", start: 30, duration: 45, trackId: "V2" } }, { type: "add", clip: { id: "c4", kind: "audio", assetId: "m2", start: 0, duration: 150, volume: 0.5, trackId: "A1" } }, { type: "marker", frame: 90, name: "Turn" },
]).project;
const url = (c: { assetId?: string }) => { const x = p.assets.find((y) => y.id === c.assetId)!; return { url: `file://localhost/C%3a/My%20Clips/${encodeURIComponent(x.name)}`, name: x.name, asset: x }; };
const shape = (q: Pick<Project, "clips">) => q.clips.filter((c) => c.kind !== "audio").map((c) => [c.kind, c.assetId, c.start, c.duration, +c.srcIn.toFixed(2), c.speed]).sort((x, y) => (x[2] as number) - (y[2] as number));
const back = (text: string) => { const f = readTimeline(text, 30); return { f, ...rebuild(p0, f, (x) => p.assets.find((y) => y.name === x.file)) }; };

test("a timeline survives the way to Premiere's format and back", () => {
  const r = back(toXml(p, url));
  assert.deepEqual(r.missing, []);
  assert.deepEqual(shape(r.from), shape(p));
  assert.equal(r.f.pieces.find((x) => x.kind === "visual")!.path, "C:/My Clips/beach day.mp4");
  assert.deepEqual(r.from.markers!.map((m) => [m.frame, m.name]), [[90, "Turn"]]);
  assert.doesNotThrow(() => applyOps(p, [{ type: "timeline", from: r.from }]));
});
test("and the way to Final Cut Pro and back", () => {
  const r = back(toFcpxml(p, url));
  assert.deepEqual(shape(r.from), shape(p));
  const song = r.from.clips.find((c) => c.assetId === "m2")!;
  assert.ok(Math.abs(song.volume - 0.5) < 0.01 && song.duration === 150);
  assert.equal(r.from.clips.find((c) => c.assetId === "m1" && c.kind === "video")!.volume, 0, "its sound is on a track of its own, not twice");
});
test("and as a cut list, which holds the main track only", () => { assert.deepEqual(shape(back(toEdl(p)).from), shape({ clips: p.clips.filter((c) => c.trackId === "V1") })); });
test("files that are not here are named, not guessed", () => {
  const f = readTimeline(toXml(p, url)), r = rebuild(p0, f, (x) => (x.file === "song.mp3" ? p.assets[1] : undefined));
  assert.deepEqual(r.missing.sort(), ["beach day.mp4", "sign.png"]);
});
test("XML is read plainly and outside entities stay unread", () => {
  const n = parseXml(`<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a b="1 &amp; 2"><c/>&x;<d>hi</d></a>`).kids[0];
  assert.equal(n.at.b, "1 & 2"); assert.equal(n.kids.length, 2); assert.equal(n.text, "&x;");
  assert.throws(() => readTimeline("<html></html>"), /not a timeline/);
});
