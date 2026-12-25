// Speech clean-up (shared/cleanup.ts) with the measured sound, so cuts land beside words and not in them.
import { type Cleanup, type Ear, findSlips } from "../shared/cleanup.ts";
import { timelineWords } from "../shared/captions.ts";
import { type Project, allClips } from "../shared/model.ts";
import { type Levels, snapCut } from "./analysis.ts";
import { levels } from "./media.ts";
import { talking } from "./review.ts";

export function earOf(l: Levels): Ear {
  const voice = [...l.db].sort((a, b) => a - b)[Math.floor(l.db.length * 0.9)] ?? -20;
  return {
    snap: (t, edge, low, high) => Math.max(low, Math.min(high, snapCut(l, t, edge, Math.max(0.03, Math.min(0.2, high - t, t - low) || 0.03)))),
    loud: (t) => talking(l, t, voice),
  };
}
export async function cleanup(p: Project): Promise<Cleanup> {
  const used = new Set(allClips(p.clips).map((c) => c.assetId)), ears = new Map<string, Ear | null>();
  for (const a of p.assets) if (used.has(a.id) && a.transcript?.words.length) ears.set(a.id, await levels(p.id, a.id).then((l) => l && earOf(l), () => null));
  return { updatedAt: p.updatedAt, slips: findSlips(p, (id) => ears.get(id) ?? null), words: timelineWords(p).length };
}
