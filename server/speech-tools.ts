// Agent tools for speech: clean-up suggestions, and who is speaking.
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { cleanOps, cutFrames, slipsText } from "../shared/cleanup.ts";
import type { Step } from "../shared/cursor.ts";
import { type Asset, type Project, speakerName } from "../shared/model.ts";
import { type Op, EditError } from "../shared/ops.ts";
import { assign, camPieces, followSpeakers, voicesOn } from "../shared/speakers.ts";
import type { Run } from "./agents.ts";
import { cleanup } from "./cleanup.ts";
import { findSpeakers } from "./speakers.ts";
import { getProject } from "./store.ts";

type Text = { content: { type: "text"; text: string }[] };
type Kit = { run: Run; guard: <A>(fn: (a: A) => Promise<Text>) => (a: A) => Promise<any>; did: (ops: Op[], label: string, safe?: boolean) => Promise<unknown>; mayEdit: (safe?: boolean) => void; point: (steps: Step[]) => void; asset: (p: Project, id: string) => Asset };

export function speechTools(server: McpServer, { run, guard, did, mayEdit, point, asset }: Kit) {
  const pid = run.projectId, text = (t: string): Text => ({ content: [{ type: "text", text: t }] });
  server.registerTool("clean_speech", { description: "Find filler words, stutters, sentences said twice and long pauses on the timeline. Without `apply` it only lists them, with ids and the words around each. Then call it with the ids to cut, all in one call: the cuts are one step and sit on the real edges of the sound. Leave out repeats and pauses that are meant.",
    inputSchema: { apply: z.array(z.string()).optional().describe("ids from the list") } },
    guard(async ({ apply }: { apply?: string[] }) => {
      const p = await getProject(pid), { slips } = await cleanup(p);
      point((apply?.length ? slips.filter((x) => apply.includes(x.id)) : slips).map((x) => ({ target: { kind: "frame" as const, frame: x.from }, label: apply?.length ? "Cleaning up speech" : "Listening for slips" })));
      if (!apply?.length) return text(slipsText(p, slips));
      const mine = slips.filter((x) => apply.includes(x.id)), lost = apply.filter((id) => !slips.some((x) => x.id === id));
      if (!mine.length) throw new EditError("None of these ids are on the timeline now. List them again.");
      const ops = cleanOps(p, mine);
      await did(ops, `Clean up speech, ${mine.length} cut${mine.length > 1 ? "s" : ""}`);
      return text(`Removed ${mine.length}, ${(cutFrames(ops) / p.fps).toFixed(1)}s in total. Later times have moved: read the timeline again.${lost.length ? ` Not found any more: ${lost.join(", ")}` : ""}`);
    }));

  server.registerTool("speakers", { description: "Who is speaking. `find` compares the voices in the files on the timeline (or `media`) and marks every word with a speaker; it is a good guess, not a fact, and similar voices can be taken for one, so give `count` when you know how many people there are. `rename` gives a speaker a name. `assign` gives words from..to (indexes from get_transcript with media) to a speaker. `cameras` cuts a multicam clip to whoever speaks. Names then show in get_transcript, and captions can use them with speaker_colors.",
    inputSchema: {
      action: z.enum(["find", "rename", "assign", "cameras"]), media: z.string().optional(), count: z.number().int().min(1).max(6).optional(),
      speaker: z.string().optional().describe("rename, assign: the speaker's name"), name: z.string().max(40).optional().describe("rename: the new name"),
      from: z.number().int().optional(), to: z.number().int().optional(),
      clip: z.string().optional().describe("cameras: a clip that has cameras"), cameras: z.array(z.object({ speaker: z.string(), media: z.string() })).optional().describe("which camera shows whom"), shortest_shot: z.number().min(0.3).max(20).default(1.5).describe("seconds"),
    } },
    guard(async (o: { action: string; media?: string; count?: number; speaker?: string; name?: string; from?: number; to?: number; clip?: string; cameras?: { speaker: string; media: string }[]; shortest_shot: number }) => {
      const p = await getProject(pid), is = (a: string, b?: string) => a.toLowerCase() === b?.trim().toLowerCase();
      if (o.action === "find") {
        mayEdit(true);
        const ids = o.media ? [asset(p, o.media).id] : undefined;
        point([{ target: ids ? { kind: "source", media: ids[0], t: 0 } : { kind: "frame", frame: 0, track: "V1" }, label: "Comparing voices" }]);
        const r = await findSpeakers(pid, ids, o.count ?? 0, "agent", run.id);
        run.edits++;
        return text(r.map((x) => `${x.name} (${x.id}): ${x.speakers} speaker${x.speakers > 1 ? "s" : ""}${o.count ? "" : x.speakers === 1 ? ". If you know there are more, call again with count" : `, ${x.sure > 0.8 ? "clearly different" : "not certain"}`}`).join("\n"));
      }
      if (o.action === "cameras") {
        const c = p.clips.find((x) => x.id === o.clip) ?? p.clips.find((x) => x.angles);
        if (!c?.angles) throw new EditError("There is no multicam clip. The person can make one with the command “Make multicam from selected clips”.");
        const voices = voicesOn(p), cams: Record<string, string> = {};
        if (!voices.length) throw new EditError("Nobody is marked as speaking yet. Use action find first.");
        for (const x of o.cameras ?? []) {
          const a = asset(p, x.media), mine = voices.filter((v) => is(v.name, x.speaker));
          if (!c.angles.some((g) => g.assetId === a.id)) throw new EditError(`${a.name} is not a camera of this clip. Cameras: ${c.angles.map((g) => p.assets.find((y) => y.id === g.assetId)?.name).join(", ")}`);
          if (!mine.length) throw new EditError(`Nobody is called "${x.speaker}". Heard: ${[...new Set(voices.map((v) => v.name))].join(", ")}`);
          for (const v of mine) cams[v.key] = a.id;
        }
        if (!Object.keys(cams).length) throw new EditError(`Say which camera shows whom. Heard: ${[...new Set(voices.map((v) => v.name))].join(", ")}. Cameras: ${c.angles.map((g) => p.assets.find((y) => y.id === g.assetId)?.name).join(", ")}`);
        const ops = followSpeakers(p, c.id, cams, o.shortest_shot);
        if (!ops.length) return text("The cameras already follow the speakers.");
        await did(ops, "Cameras follow the speaker");
        return text(`Done: ${ops.length} camera changes. The clip is now ${camPieces(await getProject(pid), c).length} pieces.`);
      }
      const files = p.assets.filter((a) => a.speakers && (!o.media || a.id === asset(p, o.media).id));
      if (!files.length && o.action === "rename") throw new EditError("Nobody is marked as speaking yet. Use action find first.");
      if (o.action === "rename") {
        const ops = files.flatMap((a): Op[] => (a.speakers!.some((s) => is(s.name, o.speaker)) ? [{ type: "speakers", assetId: a.id, names: a.speakers!.map((s) => (is(s.name, o.speaker) ? { ...s, name: o.name ?? s.name } : s)) }] : []));
        if (!ops.length || !o.name?.trim()) throw new EditError(`Give speaker and name. Speakers: ${files.flatMap((a) => a.speakers!.map((s) => s.name)).join(", ")}`);
        await did(ops, `${o.speaker} is ${o.name}`, true);
        return text(`Renamed to ${o.name}.`);
      }
      if (!o.media || o.from === undefined || !o.speaker?.trim()) throw new EditError("assign needs media, from, to and speaker");
      const a = asset(p, o.media);
      await did([assign(a, o.from, o.to ?? o.from, o.speaker)], `${o.speaker} speaks here`, true);
      return text(`Words #${o.from} to #${o.to ?? o.from} belong to ${o.speaker}.`);
    }));
}
/** The name to write before a word in get_transcript when somebody new begins. */
export const nameOf = (p: Project, id: string, who?: number) => (who === undefined ? "" : speakerName(p.assets.find((a) => a.id === id), who));
