// Editing styles the person can pick or mention. Each is a folder in skills/ with a SKILL.md, the format
// Claude skills use. They were written for other tools, so agents get their design rules, not their programs.
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import type { Asset, Project } from "../shared/model.ts";
import { EditError } from "../shared/ops.ts";
import { importFile } from "./media.ts";
import { ROOT, getProject, patchAsset } from "./store.ts";

export const SKILLS = process.env.EDITOR_SKILLS ?? path.join(ROOT, "skills");
const ID = /^[a-z0-9][a-z0-9_-]{1,60}$/i;

/** `art` tells the picker what to draw: background, text colour, accent, then the parts of the picture. */
export type Template = { id: string; name: string; about: string; group: string; wide: boolean; art: string; note?: string; own?: boolean };
const VOICE = "Best with your own narration.";
const KNOWN: Record<string, [name: string, about: string, art: string, note?: string]> = {
  "split-screen-whiteboard": ["Split-screen whiteboard", "You below, a paper board above that draws what you say", "#5a5148 #222 #ff7a2f low board boxes"],
  "numbered-list-overlay": ["Numbered list", "A list builds above your head, one example card per item", "#5a5148 #fff #ffb52e person list card"],
  "gradient-backdrop-explainer": ["Gradient backdrop", "Dark gradient, big headline pairs and simple diagrams", "#1b1f3a #fff #8f7bff person serif frame"],
  "giant-text-behind-head": ["Giant headline", "One huge headline, repeated, that arrives a new way each time", "#3b4a52 #fff #46d7ff person huge"],
  "stacked-word-captions": ["Stacked words", "Bold white words above your head that pile up, with a slow zoom", "#4b4440 #fff #ddd person stack"],
  "video-on-top-reaction": ["Video on top", "Clips play on the top half while you talk underneath", "#3d3a44 #fff #ff7a2f low clip"],
  "dark-spotlight-text": ["Dark spotlight", "A dark room, one soft light and big quiet type", "#0b0b0d #fff #bbb spot small huge"],
  "glass-ui-graphics": ["Glass graphics", "Glass phones, tiles and orbs, one colour world per sentence", "#101a3a #fff #ff8a3c person phone orb"],
  "big-word-app-cards": ["Big word and app cards", "One big word at a time with floating app cards", "#51483f #fff #ff8a3c person word tiles"],
  "scrapbook-collage": ["Scrapbook collage", "Paper cut-outs, tape and torn edges around you", "#e8dcc6 #2a2420 #d8542f paper small tape word"],
  "glowing-keywords": ["Glowing keywords", "Glowing words above your head and trails of light", "#2a2430 #fff2cf #ffc14d person glow"],
  "chrome-serif-text": ["Chrome serif", "Large metallic serif words over a dark, filmic picture", "#17181c #dfe4ea #9fb0c4 person serif"],
  "paper-pop-out": ["Paper pop-out", "You on a band of warm paper, a new picture every two seconds", "#f4ecdf #1d1b19 #ef5a2a paper low card"],
  "demo-board-shorts": ["Demo board", "A clean board above you shows every step you explain", "#f6f6f4 #222 #2f7bff low board cursor"],
  "long-video-to-reels": ["Long video to reel", "Finds the strongest moment and cuts it into a captioned reel", "#39424a #fff #ffcf3f person caption"],
  "podcast-clip-styles": ["Podcast clip", "One scene and one picture idea per sentence, five looks", "#3a2a20 #f7ead6 #e0a35c person serif bars"],
  "dreamy-landscape-explainer": ["Dreamy landscape", "Soft storybook places, glass cards and a peach headline", "#f3c6a5 #fff #ffe2cd hills serif card", VOICE],
  "museum-poster-reel": ["Museum poster", "Gold objects and big poster type that glide past", "#14120f #f2e6cf #c79a4b poster orb huge", VOICE],
  "paper-cutout-explainer": ["Paper cut-out story", "Handmade paper pictures, stop-motion and a narrator", "#7fa6b8 #fff #e9633b paper hills tape word", VOICE],
  "clean-grey-explainer": ["Clean grey explainer", "Light grey, calm, one floating object at a time", "#e6e7e9 #1c1d1f #ff6a3d tile word", VOICE],
  "product-launch-promo": ["Product launch", "A fast launch film: hero words and screens that build themselves", "#fafafa #161616 #ff6a1f huge window", VOICE],
  "feature-news-reel": ["Feature news", "Explains something new with a rebuilt screen and a cursor", "#ffffff #161616 #2f7bff window cursor word", VOICE],
  "faceless-broll-reel": ["B-roll list", "Quiet B-roll with numbered items and bold text on top", "#2e3b34 #fff #ffd166 hills list"],
  "narrated-motion-graphics": ["Narrated motion graphics", "Type, diagrams and sound that follow a voice", "#0a0a0a #fff #c6ff3d huge bars", VOICE],
  "saas-product-demo": ["Software demo", "Your app's screens, rebuilt, with a moving cursor", "#eef0f6 #15161a #6b5cff window cursor", VOICE],
  "youtube-split-captions": ["Split captions", "Key words land on both sides of your face, chapter cards", "#47525a #fff #ffb52e person sides"],
  "youtube-hook-intro": ["Hook intro", "A fast opening of 20 to 40 seconds from your best lines", "#3a3f46 #fff #ffffff side bar"],
  "flower-collage-intro": ["Flower collage intro", "Flowers, paper and film burns in a dense opening", "#f3ead9 #17233f #ff7a2f paper small flowers word"],
  "youtube-full-edit": ["Full YouTube edit", "A whole video: tight cuts, clean sound, figures over your footage", "#454d52 #fff #ff7a2f person boxes"],
  "youtube-broll-edit": ["YouTube with B-roll", "Clean cuts, and the real thing on screen whenever you name it", "#4a4f55 #fff #4d9dff side window"],
  "youtube-simple-cuts": ["Simple cuts", "Clean cuts and very little else", "#565049 #fff #ddd person"],
};

const list = async (d: string) => readdir(d, { withFileTypes: true }).catch(() => []);
/** What a SKILL.md says about itself, in the few lines between the dashes at its top. */
const front = (md: string, key: string) => { const m = new RegExp(`^${key}:[ \\t]*(?:[>|]-?[ \\t]*\\n)?((?:.*)(?:\\n[ \\t]+.*)*)`, "m").exec(/^---\r?\n([\s\S]*?)\r?\n---/.exec(md)?.[1] ?? ""); return m?.[1].replace(/\s+/g, " ").trim().replace(/^["']|["']$/g, "") ?? ""; };

let kept: { at: number; list: Template[] } | null = null;
export async function templates(): Promise<Template[]> {
  if (kept && Date.now() - kept.at < 4000) return kept.list;
  const order = Object.keys(KNOWN), out: Template[] = [];
  for (const d of await list(SKILLS)) {
    if (!d.isDirectory() || !ID.test(d.name) || d.name === "kit") continue;
    const md = await readFile(path.join(SKILLS, d.name, "SKILL.md"), "utf8").catch(() => "");
    if (!md) continue;
    const k = KNOWN[d.name], group = await readFile(path.join(SKILLS, d.name, "info.json"), "utf8").then((s) => String(JSON.parse(s).group), () => ""), about = front(md, "description");
    out.push(k ? { id: d.name, name: k[0], about: k[1], art: k[2], note: k[3], group: /YouTube/.test(group) ? "YouTube, wide" : /Faceless/.test(group) ? "Without a face" : "On camera", wide: /YouTube/.test(group) }
      : { id: d.name, name: d.name.replace(/[-_]+/g, " ").replace(/^./, (c) => c.toUpperCase()), about: about.length > 110 ? about.slice(0, 107).replace(/\s\S*$/, "") + "…" : about, art: "#33363d #fff #ff6a3d word card", group: "Yours", wide: false, own: true });
  }
  const at = (t: Template) => (t.own ? -1 : order.indexOf(t.id));
  out.sort((a, b) => at(a) - at(b) || a.name.localeCompare(b.name));
  kept = { at: Date.now(), list: out };
  return out;
}

/** Templates written into a request as @name or /name. */
export const mentioned = (prompt: string, all: { id: string }[]) => [...new Set([...prompt.matchAll(/(?:^|[\s(,])[@/]([a-z0-9][\w-]*)/gi)].map((m) => all.find((t) => t.id.toLowerCase() === m[1].toLowerCase())?.id).filter((x): x is string => !!x))].slice(0, 4);

/** What agents are told about the templates in force for a request. */
export async function templateNote(p: Project, prompt: string): Promise<{ ids: string[]; note: string }> {
  const all = await templates(), now = mentioned(prompt, all), set = (p.templates ?? []).filter((id) => all.some((t) => t.id === id) && !now.includes(id));
  const say = (ids: string[]) => ids.map((id) => `${id} ("${all.find((t) => t.id === id)!.name}")`).join(", ");
  const lines = [
    now.length ? `The person asked for ${now.length > 1 ? "these templates" : "this template"} in the request: ${say(now)}.` : "",
    set.length ? `Template chosen for this project: ${say(set)}.${now.length ? " The one named in the request comes first where they differ." : " It sets the style of everything you design or re-cut. It is not a request in itself: a small change stays small, and work already done is only restyled when asked."}` : "",
  ].filter(Boolean);
  if (lines.length) lines.push(`Unless you have read it earlier in this conversation, call read_template before you plan${now.length + set.length > 1 ? ", once for each, and combine them into one consistent style" : ""}, then follow it for your part of the work. The person's own words always come first.`);
  return { ids: [...now, ...set], note: lines.join(" ") };
}

const GUIDE = `How to use this template here
It was written for a different program on a Mac. Take its design: the look, layout, type, colours, timing, movement, sound and the rules on what to avoid. Skip everything about installing, commands, scripts, file paths, project folders, renderers, API keys and quality-check pictures; do not mention them to the person.
Do the same with your tools:
- Words on screen: a captions clip for running captions, add_motion_graphic for designed type and anything timed word by word (take the times from get_transcript). Put several words or cards that belong together in one graphic.
- Cards, boards, windows, phones, charts, cursors, lists: add_motion_graphic, drawn in code. Write product names as text instead of drawing logos.
- Camera moves on the footage: keyframes on scale, x and y. Dark rooms and moods: grade the footage. Split layouts: scale, crop and position the clip, with a graphic or B-roll in the other part.
- Film burns, music beds, sound effects and the template's own pictures: add_kit_item. Its list is at the end.
- Fonts here: Inter, Poppins, Anton, Bebas Neue, Playfair Display, Caveat. Use Inter for clean sans faces, Anton or Bebas Neue for condensed ones, Playfair Display for serifs, Caveat for handwriting.
- Behind the head, mattes and cut-outs of the speaker: put the words, cards or picture on a track above the footage and set behind_person; people in the footage then cover them. For a studio, gradient, paper or other new background, place a full-frame graphic or image with behind_person above the footage, and further words behind the person on tracks above that. Check the edges in view_timeline: if hair or hands look rough on a plain background, prefer a darkened version of the real room. A still cut-out for stickers and collages: freeze a frame, then remove_background.
- There is no voice maker. If the template needs narration and there is none, tell the story with on-screen text and say so.
- Sizes are for 1080x1920 or 1920x1080. Scale them to this project; keep the project's format unless the person asks to change it.
- Use the person's own words, facts and footage. Names, numbers and lines in the template's examples are only examples.
If something cannot be done here, do the closest honest version and mention it in your report.`;

const TEXT = /\.(md|css|json|js|html|txt)$/i, MOST = 34_000;
async function files(id: string): Promise<string[]> {
  const out: string[] = [], root = path.join(SKILLS, id);
  const walk = async (d: string) => { for (const e of await list(d)) { const f = path.join(d, e.name); if (e.isDirectory()) await walk(f); else if (e.isFile() && TEXT.test(e.name) && e.name !== "info.json") out.push(path.relative(root, f).replaceAll("\\", "/")); } };
  await walk(root);
  return out.sort();
}
/** Leave out what only matters to the program it was written for. */
export const design = (md: string) => md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "").replace(/```(?:bash|sh|shell|console|zsh)?[ \t]*\r?\n([\s\S]*?)```[ \t]*\r?\n?/g, (all, body) => (/^```(bash|sh|shell|console|zsh)/.test(all) || /~\/|\$[A-Z]\b|python3?\b|\bnpx\b|\btools\//.test(body) ? "" : all))
  .replace(/^## (Needs|Files|Install|Setup|Set up|Deliver|Making pictures|Requirements)\b[^\n]*\n[\s\S]*?(?=^## |(?![\s\S]))/gm, "").replace(/\n{3,}/g, "\n\n").trim();

export async function readTemplate(id: string, file?: string): Promise<string> {
  const t = (await templates()).find((x) => x.id === id);
  if (!t) throw new EditError(`No template "${id}". Available: ${(await templates()).map((x) => x.id).join(", ")}`);
  const root = path.join(SKILLS, id), have = await files(id);
  const read = async (from: string, f: string) => {
    const full = path.join(SKILLS, from, f), real = await realpath(full).catch(() => ""), base = await realpath(path.join(SKILLS, from));
    if (!real.startsWith(base + path.sep) || (await stat(real)).size > 400_000) throw new EditError("That file cannot be read");
    return readFile(real, "utf8");
  };
  if (file) {
    if (!have.includes(file)) throw new EditError(`"${file}" is not in this template. Files: ${have.join(", ")}`);
    const s = await read(id, file);
    return (file.endsWith(".md") ? design(s) : s).slice(0, MOST);
  }
  const main = design(await read(id, "SKILL.md")), look = have.filter((f) => /(^|\/)(style|look|principles)\.md$/i.test(f) && !f.startsWith("examples/")).slice(0, 2);
  let out = `TEMPLATE "${t.name}" (${id})\n\n${GUIDE}\n\n---- The template ----\n${main}`;
  const rest = have.filter((f) => f !== "SKILL.md" && !look.includes(f));
  for (const f of look) { const s = design(await read(id, f)); if (out.length + s.length < MOST) out += `\n\n---- ${f} ----\n${s}`; else rest.unshift(f); }
  const pics = await pictures(id);
  return `${out}\n\n---- More to read, with read_template and "file" ----\n${rest.join(", ") || "nothing"}\n\n---- For add_kit_item ----\n${pics.length ? `This template's pictures: ${pics.map((x) => `${id}/${x}`).join(", ")}\n` : ""}${await kitList()}`;
}

/* ---- the kit: pictures, sounds, music and film burns that come with the templates ---- */
const kit = (...f: string[]) => path.join(SKILLS, "kit", ...f), names = async (d: string, ext: RegExp) => (await list(d)).filter((e) => e.isFile() && ext.test(e.name)).map((e) => e.name).sort();
const pictures = (id: string) => names(path.join(SKILLS, id, "pictures"), /\.(jpe?g|png|webp)$/i);
export async function kitList() {
  const bare = (l: string[]) => l.map((x) => x.replace(/\.\w+$/, "")).join(", ");
  return `Music beds: ${bare(await names(kit("music"), /\.m4a$/))}\nSounds: ${bare(await names(kit("sounds"), /\.wav$/))}\nFilm burns: ${bare(await names(kit("burns", "tall"), /\.mp4$/))}`;
}
export type KitItem = { asset: Asset; kind: "music" | "sound" | "burn" | "picture"; peak: number };
/** Bring one item into the project, or find it there again. */
export async function kitItem(pid: string, name: string): Promise<KitItem> {
  const p = await getProject(pid), [owner, pic] = name.split("/");
  if (!/^[\w.-]+(\/[\w.-]+)?$/.test(name) || name.includes("..")) throw new EditError("No such item");
  let file = "", kind: KitItem["kind"] = "picture", peak = 0;
  if (pic) { if (!(await pictures(ID.test(owner) ? owner : "-")).includes(pic)) throw new EditError(`No picture "${name}"`); file = path.join(SKILLS, owner, "pictures", pic); }
  else {
    const shape = p.width > p.height ? "wide" : "tall";
    for (const [k, f] of [["music", kit("music", name + ".m4a")], ["sound", kit("sounds", name + ".wav")], ["burn", kit("burns", shape, name + ".mp4")]] as const) if (existsSync(f)) { file = f; kind = k; break; }
    if (kind === "burn") peak = (JSON.parse(await readFile(kit("burns", shape, "burns.json"), "utf8"))[name + ".mp4"]?.peak_frame ?? 5) / 29.97;
  }
  if (!file) throw new EditError(`No kit item "${name}". ${await kitList()}`);
  const madeBy = `kit:${name}${kind === "burn" ? (p.width > p.height ? ":wide" : ":tall") : ""}`, had = p.assets.find((a) => a.madeBy === madeBy);
  if (had) return { asset: had, kind, peak };
  const a = await importFile(pid, path.basename(file), file);
  await patchAsset(pid, { id: a.id, madeBy });
  for (let i = 0; i < 100; i++) { // sounds and burns need their light copies first
    const now = (await getProject(pid)).assets.find((x) => x.id === a.id);
    if (now && now.status !== "processing") return { asset: now, kind, peak };
    await new Promise((r) => setTimeout(r, 150));
  }
  return { asset: { ...a, madeBy }, kind, peak };
}

export async function templatesFolder() { await mkdir(SKILLS, { recursive: true }); return SKILLS; }
