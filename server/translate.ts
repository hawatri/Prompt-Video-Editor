// Translating captions and dubbing, as tools for agents, and the short run behind "Translate captions…".
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Step } from "../shared/cursor.ts";
import { projectDuration, uid } from "../shared/model.ts";
import { type Op, EditError } from "../shared/ops.ts";
import { isLang, langName, roomFor, weight, wrongLetters } from "../shared/scripts.ts";
import { type Task, languagesOf, showLanguage, spokenLang, toTranslate, units } from "../shared/translate.ts";
import { type Run, listRuns, onFinished, startRun } from "./agents.ts";
import { dub, voiceLang } from "./dub.ts";
import { getProject } from "./store.ts";
import { noVoice, voicesFor } from "./voices.ts";

const BATCH = 60;
const given = new Map<string, { tasks: Task[]; saved?: boolean }>(); // by run and language: the phrases it was last shown
onFinished((r) => { for (const k of given.keys()) if (k.startsWith(r.id + " ")) given.delete(k); });

/** Check a batch against what was asked. Every phrase has to be there, with words in it; nothing is saved otherwise. */
export function checkBatch(want: Task[], got: { id: string; text: string }[], lang: string): { errors: string[]; notes: string[] } {
  const ids = new Set(want.map((t) => t.id)), seen = new Map<string, string>(), errors: string[] = [], notes: string[] = [];
  const list = (l: string[]) => l.slice(0, 12).join(", ") + (l.length > 12 ? ` and ${l.length - 12} more` : "");
  const twice = got.filter((g) => { const had = seen.has(g.id); seen.set(g.id, g.text); return had; }).map((g) => g.id), odd = got.filter((g) => !ids.has(g.id)).map((g) => g.id);
  const lost = want.filter((t) => !seen.has(t.id)).map((t) => t.id), empty = got.filter((g) => !/[\p{L}\p{N}]/u.test(g.text)).map((g) => g.id);
  if (lost.length) errors.push(`Missing: ${list(lost)}`);
  if (odd.length) errors.push(`Not asked for: ${list(odd)}`);
  if (twice.length) errors.push(`Given twice: ${list(twice)}`);
  if (empty.length) errors.push(`Empty: ${list(empty)}`);
  if (!errors.length && wrongLetters(got.map((g) => g.text), lang)) errors.push(`This is not written in the letters of ${langName(lang)}`);
  const long = want.filter((t) => weight(seen.get(t.id) ?? "") > roomFor(t.seconds + 0.4, "en") * 1.35).map((t) => t.id);
  if (long.length) notes.push(`Hard to read in the time there is, shorten these if you can and save them again: ${list(long)}`);
  return { errors, notes };
}

type Ctx = { run: Run; point: (s: Step[]) => void; did: (ops: Op[], label: string, safe?: boolean) => Promise<unknown>; mayEdit: () => void; guard: (fn: (a: any) => Promise<{ content: { type: "text"; text: string }[] }>) => any };
const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
const language = z.string().describe("language code, e.g. hi, es, pt-BR, zh, zh-Hant");
const lang = (l: string) => { if (!isLang(l)) throw new EditError(`"${l}" is not a language code. Use one like hi, es or pt-BR.`); return l; };

export function languageTools(server: McpServer, { run, point, did, mayEdit, guard }: Ctx) {
  const pid = run.projectId;
  server.registerTool("get_phrases_to_translate", { description: `What is said on the timeline and has no translation yet, phrase by phrase, plus phrases whose words were corrected or cut since. Up to ${BATCH} at a time. Then translate them and call save_translations.`,
    inputSchema: { language }, annotations: { readOnlyHint: true } },
    guard(async ({ language: l }: { language: string }) => {
      const p = await getProject(pid), all = toTranslate(p, lang(l)), now = all.slice(0, BATCH);
      if (!all.length) return text(units(p, l).units.length ? `Everything said on the timeline is available in ${langName(l)}. Nothing to translate.` : "Nothing is said on the timeline, or the speech has no transcript yet (see transcribe).");
      given.set(`${run.id} ${l}`, { tasks: now });
      point([now[0], now.at(-1)!].map((t) => ({ target: { kind: "frame", frame: Math.round(t.at * p.fps) }, label: "Reading what is said" })));
      return text([`From ${langName(spokenLang(p))} to ${langName(l)}. ${all.length} phrase${all.length > 1 ? "s" : ""} to do${all.length > now.length ? `, the first ${now.length} here` : ""}. In order of the video, so read them as one text. (max N) is how many characters read comfortably in the time.`,
        ...now.map((t) => `${t.id} (max ${t.max})${t.why === "changed" ? ` [words corrected; was: ${t.was}]` : t.why === "cut" ? ` [only part of the phrase is left; whole: ${t.was}]` : ""}: ${t.src}`)].join("\n"));
    }));
  server.registerTool("save_translations", { description: "Save the phrases from get_phrases_to_translate, all of them in one call, each translated and none empty. They are timed by themselves and follow every later edit.",
    inputSchema: { language, phrases: z.array(z.object({ id: z.string(), text: z.string() })).min(1), show: z.enum(["under", "replace", "none"]).default("none").describe("also put them on screen: under the captions there are, or instead of them. Does nothing when this language is already on screen") } },
    guard(async ({ language: l, phrases, show }: { language: string; phrases: { id: string; text: string }[]; show: "under" | "replace" | "none" }) => {
      const p = await getProject(pid), key = `${run.id} ${lang(l)}`, had = given.get(key), want = had?.tasks ?? toTranslate(p, l).slice(0, BATCH);
      if (!want.length) throw new EditError("There was nothing to translate. Call get_phrases_to_translate first.");
      // Once a batch is saved, better versions of some of its phrases may come alone.
      const again = !!had?.saved && phrases.every((x) => want.some((w) => w.id === x.id)), asked = again ? want.filter((w) => phrases.some((x) => x.id === w.id)) : want;
      const { errors, notes } = checkBatch(asked, phrases, l);
      if (errors.length) throw new EditError(`Nothing was saved. ${errors.join(". ")}. Send all ${asked.length} phrases again.`);
      const said = new Map(phrases.map((x) => [x.id, x.text])), by = new Map<string, Task[]>();
      for (const t of asked) by.set(t.assetId, [...(by.get(t.assetId) ?? []), t]);
      const ops: Op[] = [...by].map(([assetId, ts]) => ({ type: "translate", assetId, lang: l, segs: ts.map((t) => ({ from: t.from, to: t.to, src: t.src, t: said.get(t.id)! })) }));
      if (show !== "none") ops.push(...showLanguage(p, l, show, projectDuration(p), uid("c")));
      point([{ target: { kind: "frame", frame: Math.round(asked[0].at * p.fps), track: "V4" }, label: `Writing in ${langName(l)}` }]);
      await did(ops, `Translate to ${langName(l)}`, true);
      given.set(key, { tasks: want, saved: true });
      const left = toTranslate(await getProject(pid), l).length;
      return text([`Saved ${asked.length} phrases.`, ...notes, left ? `${left} still to do: call get_phrases_to_translate again.` : `Everything said on the timeline is now available in ${langName(l)}.`].join("\n"));
    }));
  server.registerTool("list_voices", { description: "Synthetic voices that can speak a language: the computer's own, and online ones if a key is saved. Needed only when the person cares which voice dubs the video.",
    inputSchema: { language: language.optional().describe("leave out for the language that is spoken") }, annotations: { readOnlyHint: true } },
    guard(async ({ language: l }: { language?: string }) => {
      const code = voiceLang(await getProject(pid), l ? lang(l) : ""), list = await voicesFor(code);
      return text(list.length ? list.slice(0, 60).map((v) => `${v.id} "${v.name}" ${v.langs.length > 3 ? "many languages" : v.langs.join(", ")}, ${v.note}${v.from === "online" ? ", COSTS MONEY: only when the person asked for it" : ""}`).join("\n") : noVoice(code));
    }));
  server.registerTool("dub_voice", { description: "Speak the video with a synthetic voice, in a language it is translated to (save_translations first) or the words as they are. One sound per phrase on a track of its own, timed to the original, which is turned down. Run it again after edits: it replaces the last dub and only makes what changed. Never offer to copy the voice of a real person; that is not possible here.",
    inputSchema: { language: language.optional().describe("leave out to speak the original words"), voice: z.string().optional().describe("id from list_voices; default is the computer's first voice for the language"), original_level: z.number().min(0).max(1).default(0.1).describe("how loud the original voice stays: 0 silent, 1 unchanged") } },
    guard(async ({ language: l, voice, original_level }: { language?: string; voice?: string; original_level: number }) => {
      mayEdit();
      point([{ target: { kind: "frame", frame: 0, track: "A1" }, label: "Speaking the script" }]);
      const r = await dub(pid, { lang: l ? lang(l) : "", voice, level: original_level }, "agent", run.id, () => run.status !== "running");
      run.edits++;
      return text([`Dubbed ${r.phrases} phrases with ${r.voice}; the original voice is at ${Math.round(r.level * 100)}%.`, r.faster ? `${r.faster} speak faster to fit.` : "", r.late ? `${r.late} start more than half a second late, because the text is long; shorter translations would fix that.` : "",
        r.cut.length ? `These do not fit before the end of the video: ${r.cut.map((x) => `“${x.slice(0, 60)}”`).join(", ")}` : "", r.missing ? `${r.missing} stretches have no translation and are not spoken.` : "", r.stale ? `${r.stale} phrases were translated before their words were corrected.` : ""].filter(Boolean).join("\n"));
    }));
}

/** The person's own request from the dialog: a small job for one agent, apart from the editing conversation. */
export async function startTranslation(pid: string, l: string, show: "under" | "replace" | "none", model?: string) {
  const p = await getProject(pid), all = toTranslate(p, lang(l));
  if (!all.length) {
    if (!units(p, l).units.length) throw new EditError("Nobody speaks on the timeline, or the speech has no transcript yet");
    throw new EditError(`Everything is available in ${langName(l)} already`);
  }
  if ((await listRuns(pid)).some((r) => r.status === "running" && r.role === "Translator" && r.prompt.includes(`(${l})`))) throw new EditError(`An agent is already translating to ${langName(l)}`);
  return startRun({ projectId: pid, agents: 1, role: "Translator", model, prompt: `Translate the captions to ${langName(l)} (${l}), ${all.length} phrase${all.length > 1 ? "s" : ""}. ${{ under: "Show them below the captions there are.", replace: "Show them instead of the captions there are.", none: "Do not put them on screen." }[show]}` });
}
/** Where every language stands, for the dialog. */
export async function languageState(pid: string) {
  const p = await getProject(pid), codes = new Set([...languagesOf(p), ...p.clips.flatMap((c) => (c.lang ? [c.lang] : []))]);
  return { spoken: spokenLang(p), languages: [...codes].map((code) => { const { units: us, missing } = units(p, code), todo = toTranslate(p, code); return { code, name: langName(code), phrases: us.length, missing: missing.length, stale: todo.filter((t) => t.why !== "new").length, shown: p.clips.some((c) => c.lang === code && !c.disabled) }; }) };
}
