// The two tools for finding shorts in a long video: reading it by the sentence, and cutting the moments that were picked.
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { timelineWords } from "../shared/captions.ts";
import type { Step } from "../shared/cursor.ts";
import { type Asset, type Project, projectDuration } from "../shared/model.ts";
import { EditError } from "../shared/ops.ts";
import { MOST_SHORTS, sentences, stage } from "../shared/shorts.ts";
import type { Run } from "./agents.ts";
import { hurry } from "./media.ts";
import { makeShorts } from "./shorts.ts";
import { getProject } from "./store.ts";

type Answer = { content: { type: "text"; text: string }[] };
const text = (t: string): Answer => ({ content: [{ type: "text", text: t }] });
const media = z.string().optional().describe("a media file; leave out for the video on the timeline");

export function addShortTools(server: McpServer, run: Run, guard: <A>(fn: (a: A) => Promise<any>) => (a: A) => Promise<any>, point: (s: Step[]) => void) {
  const pid = run.projectId;
  const find = (p: Project, id?: string): Asset | undefined => { if (!id) return undefined; const a = p.assets.find((x) => x.id === id || x.name === id); if (!a) throw new EditError(`No media “${id}”. Available: ${p.assets.map((x) => `${x.id} (${x.name})`).join(", ") || "none"}`); return a; };
  const show = (p: Project, a: Asset | undefined, ts: number[], label: string) => point(ts.map((t) => ({ target: a ? { kind: "source", media: a.id, t } : { kind: "frame", frame: Math.round(t * p.fps) }, label })));

  server.registerTool("read_talk", { description: "Everything that is said, one sentence per line with its start and end in seconds. Much shorter than get_transcript: use it to choose moments in long recordings. Times are timeline seconds, or seconds in the file when `media` is given.",
    inputSchema: { media, from: z.number().optional(), to: z.number().optional() }, annotations: { readOnlyHint: true } },
    guard(async ({ media: id, from = 0, to = Infinity }: { media?: string; from?: number; to?: number }) => {
      let p = await getProject(pid), a = find(p, id);
      const later = () => p.assets.find((x) => (a ? x.id === a.id : p.clips.some((c) => c.assetId === x.id)) && (x.status === "processing" || x.transcriptStatus === "queued" || x.transcriptStatus === "running"));
      for (let i = 0; i < 160 && run.status === "running" && later(); i++) {
        if (i === 0) { hurry(later()!.id); point([{ target: { kind: "source", media: later()!.id, t: 0 }, label: "Listening for speech" }]); }
        await new Promise((ok) => setTimeout(ok, 500));
        p = await getProject(pid); a = find(p, id);
      }
      if (later()) return text("The transcript is still being made. Call read_talk again in a moment.");
      if (!a && !p.clips.length) return text(`The timeline is empty. Read a media file: ${p.assets.filter((x) => x.hasAudio && !x.role).map((x) => `${x.id} “${x.name}”, ${Math.round(x.duration)}s`).join("; ") || "none has sound"}.`);
      const q = stage(p, a), said = sentences(timelineWords(q), q.fps), s = (f: number) => f / q.fps, mine = said.filter((x) => s(x.to) >= from && s(x.from) <= to), end = projectDuration(q) / q.fps;
      if (!said.length) return text("Nobody is heard speaking, or there is no transcript. Call transcribe to make one.");
      show(p, a, [0.1, 0.35, 0.6, 0.85].map((k) => Math.max(0, from) + (Math.min(end, to) - Math.max(0, from)) * k), "Reading what is said");
      return text(`${said.length} sentences in ${end.toFixed(1)}s.\n` + mine.map((x) => `${s(x.from).toFixed(1)}-${s(x.to).toFixed(1)} ${x.text}`).join("\n"));
    }) as any);

  server.registerTool("make_shorts", { description: `Turn moments of a long video into shorts. Each becomes its own vertical 1080x1920 project with the words cut cleanly, pauses removed, captions, a hook title and the person kept in frame. The open project is not changed. Give all moments in one call (at most ${MOST_SHORTS}); edges move to whole sentences, moments may not overlap, and nothing is made if one of them is wrong.`,
    inputSchema: { media, shorts: z.array(z.object({ from: z.number().describe("seconds, where the first sentence starts"), to: z.number().describe("seconds, where the last sentence ends"), hook: z.string().max(90).describe("words on screen in the first seconds, at most 8"), title: z.string().max(80).describe("name of the short"), reason: z.string().max(300).describe("why somebody stops for this, one sentence, shown to the person") })).min(1).max(MOST_SHORTS),
      captions: z.boolean().default(true), polish: z.boolean().default(false).describe("true sends one more agent to each short to refine it, which costs more: only when the person asks for polished or finished shorts") } },
    guard(async (o: { media?: string; shorts: { from: number; to: number; hook: string; title: string; reason: string }[]; captions: boolean; polish: boolean }) => {
      const p = await getProject(pid), a = find(p, o.media), w = run.shorts;
      show(p, a, o.shorts.map((x) => Math.max(0, x.from)), "Cutting a short");
      const made = await makeShorts(pid, o.shorts, { media: a?.id, captions: w?.captions ?? o.captions, polish: w?.polish ?? o.polish, count: w?.count, length: w?.length, run: run.id });
      return text(`Made ${made.length}:\n${made.map((x) => `“${x.name}” from ${x.from.toFixed(1)}-${x.to.toFixed(1)}s, ${x.seconds.toFixed(1)}s long`).join("\n")}\nThe person finds them under File, Shorts from this video, and on the start page. Report briefly which moments you chose and why.`);
    }) as any);
}
