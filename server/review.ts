// The edit check (shared/review.ts), with measured loudness as a second witness for clipped words.
import type { Asset, Project } from "../shared/model.ts";
import { type Review, review } from "../shared/review.ts";
import { HOP, type Levels } from "./analysis.ts";
import { levels } from "./media.ts";

export async function reviewProject(p: Project): Promise<Review> {
  const used = new Set(p.clips.map((c) => c.assetId)), spoken = p.assets.filter((a) => used.has(a.id) && a.transcript?.words.length);
  const got = new Map(await Promise.all(spoken.map(async (a) => { const l = await levels(p.id, a.id).catch(() => null); return [a.id, l && { l, voice: [...l.db].sort((x, y) => x - y)[Math.floor(l.db.length * 0.9)] ?? -20 }] as const; })));
  return review(p, (a: Asset, t: number) => { const x = got.get(a.id); return x ? talking(x.l, t, x.voice) : null; });
}
/** Is somebody in the middle of a sound here? The middle value of the 70 ms around the cut decides, since words have tiny gaps of their own. */
export const talking = (l: Pick<Levels, "db">, t: number, voice: number) => { const i = Math.round(t / HOP), near = [...l.db.slice(Math.max(0, i - 3), i + 4)].sort((a, b) => a - b); return near.length > 0 && near[near.length >> 1] > voice - 20; };
