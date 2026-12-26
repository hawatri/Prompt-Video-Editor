// Words behind the person. A clip marked `behind` is drawn as usual, then the people in the pictures
// under it are drawn again on top, cut out with a mask that server/people.ts makes once per stretch of footage.
import { type Asset, type Clip, type Project, clipEnd, inner, sourceTime, transitionInto } from "./model.ts";

/** One stretch of one picture clip whose person comes back in front, right after track `above`. */
export type PersonLayer = { clip: Clip; above: string; from: number; to: number; mask: string; maskFrom: number };
type Need = { clip: Clip; asset: Asset; above: string; from: number; to: number; a: number; b: number; object?: string };
type Range = [number, number];

export const isCutout = (a?: Asset) => !!a?.madeBy?.startsWith("cutout:"); // nothing around the subject: it is its own mask
const union = (l: Range[]) => l.sort((x, y) => x[0] - y[0]).reduce<Range[]>((out, [a, b]) => { const last = out.at(-1); if (last && a <= last[1]) last[1] = Math.max(last[1], b); else out.push([a, b]); return out; }, []);
const without = (l: Range[], [a, b]: Range): Range[] => l.flatMap(([x, y]): Range[] => (b <= x || a >= y ? [[x, y]] : [[x, Math.min(y, a)] as Range, [Math.max(x, b), y] as Range].filter(([m, n]) => n > m)));
/** Does this clip hide everything under it? */
const covers = (c: Clip, a?: Asset) => (c.kind === "video" || c.kind === "image") && !c.behind && c.fit !== "contain" && !isCutout(a) && c.opacity >= 1 && !c.keyframes?.opacity && c.scale >= 0.99 && !(c.keyframes?.scale ?? []).some((k) => k.v < 0.99) && Math.abs(c.x) < 2 && Math.abs(c.y) < 2 && !c.crop?.l && !c.crop?.t && !c.crop?.r && !c.crop?.b && !c.mask && !c.chroma && !c.rotation && (!c.blend || c.blend === "normal");

export function personNeeds(p: Project): Need[] {
  if (!p.clips.some((c) => c.behind)) return [];
  const tracks = p.tracks.filter((t) => t.kind === "visual" && !t.hidden), on = tracks.map((t) => p.clips.filter((c) => c.trackId === t.id && !c.disabled)), out: Need[] = [], assets = new Map(p.assets.map((a) => [a.id, a]));
  tracks.forEach((t, i) => {
    const hidden = on[i].filter((c) => c.behind && c.kind !== "adjust");
    for (const object of new Set(hidden.map((c) => c.behindOf))) {
    const words = union(hidden.filter((c) => c.behindOf === object).map((c): Range => [c.start, clipEnd(c)]));
    for (let j = 0; j < i; j++) for (const c of on[j]) {
      const asset = assets.get(c.assetId ?? "");
      if (!asset || (c.kind !== "video" && c.kind !== "image") || c.behind || (c.blend && c.blend !== "normal")) continue;
      const thing = object ? asset.objects?.find((o) => o.id === object) : undefined;
      if (object && !thing) continue;
      const next = on[j].find((n) => n.start === clipEnd(c)), into = next && transitionInto(p, next), end = clipEnd(c) + (into?.prev.id === c.id ? into.frames : 0);
      let parts = words.map(([a, b]): Range => [Math.max(a, c.start), Math.min(b, end)]).filter(([a, b]) => b > a);
      for (let k = j + 1; k < i; k++) for (const x of on[k]) if (covers(x, assets.get(x.assetId ?? ""))) parts = parts.flatMap((r) => without([r], [x.start + Math.max(x.fadeIn, x.transition && x.transition !== "none" ? x.transitionFrames ?? 0 : 0), clipEnd(x) - x.fadeOut]));
      // something that was tracked is only known for the stretch it was tracked in
      if (thing && c.kind === "video") { const at = (t: number) => c.start + ((t - c.srcIn) / c.speed) * p.fps; parts = parts.map(([a, b]): Range => [Math.max(a, Math.ceil(at(thing.from) - 0.01)), Math.min(b, Math.floor(at(thing.to) + 0.01))]).filter(([a, b]) => b > a); }
      for (const [from, to] of parts) out.push({ ...(object ? { object } : {}), clip: c, asset, above: t.id, from, to, a: c.kind === "image" ? 0 : sourceTime(c, from, p.fps), b: c.kind === "image" ? 0 : Math.min(asset.duration, sourceTime(c, to, p.fps)) });
    }
    }
  });
  return out;
}

/** The same, with what happens inside nested clips. */
export const allNeeds = (p: Project): Need[] => [...personNeeds(p), ...p.clips.filter((c) => c.nest).flatMap((c) => allNeeds(inner(p, c)))];
const maskFor = (n: Need) => n.object ? n.asset.objects?.find((o) => o.id === n.object) : n.asset.people?.find((s) => s.from <= n.a + 0.02 && s.to >= n.b - 0.02);
export const personLayers = (p: Project): PersonLayer[] => personNeeds(p).flatMap((n) => {
  if (isCutout(n.asset) && !n.object) return [{ clip: n.clip, above: n.above, from: n.from, to: n.to, mask: "", maskFrom: 0 }];
  const s = maskFor(n);
  return s?.file ? [{ clip: n.clip, above: n.above, from: n.from, to: n.to, mask: s.file, maskFrom: s.from }] : [];
});

export type Stretch = { asset: Asset; from: number; to: number };
/** Footage that still needs a mask, with room at both ends so small trims need no new one. */
export function missingMasks(p: Project, room = 1): Stretch[] {
  const by = new Map<string, { asset: Asset; l: Range[] }>();
  for (const n of allNeeds(p)) if (!n.object && !isCutout(n.asset) && n.asset.status === "ready" && !maskFor(n)) {
    const x = by.get(n.asset.id) ?? { asset: n.asset, l: [] };
    x.l.push(n.clip.kind === "image" ? [0, 0] : [Math.max(0, n.a - room), Math.min(n.asset.duration, n.b + room)]);
    by.set(n.asset.id, x);
  }
  return [...by.values()].flatMap(({ asset, l }) => union(l).map(([from, to]) => ({ asset, from, to })));
}
/** For a clip marked `behind`: is there anybody for it to be behind? */
export function behindState(p: Project, c: Clip): "none" | "waiting" | "empty" | "ready" {
  const mine = personNeeds(p).filter((n) => n.above === c.trackId && n.from < clipEnd(c) && n.to > c.start);
  if (!mine.length) return "none";
  const got = mine.map((n) => (isCutout(n.asset) ? "yes" : maskFor(n)?.file));
  return got.some((x) => x === undefined) ? "waiting" : got.some(Boolean) ? "ready" : "empty";
}
