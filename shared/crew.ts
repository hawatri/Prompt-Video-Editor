/** Specialists that can work beside the lead editor. Each owns one part of the video, so any number of them
 *  can work at once without getting in each other's way. In order of how often an edit needs them. */
export const CREW = [
  { role: "Colourist", area: "colour only: looks, wheels, brightness, contrast, saturation and other grading on V1 and V2, or one adjustment layer. Match shots to each other first. Never move, trim, add or remove picture clips.",
    prep: "look at the footage (and the reference, if there is one), then use test_grade on a frame of each main clip, comparing two or three options, until you know the exact settings each clip needs" },
  { role: "Motion designer", area: "track V3 only: titles, callouts and motion graphics. Draw custom ones with add_motion_graphic when the request, template or reference calls for designed graphics; built-in elements are fine for simple ones.",
    prep: "read the template if there is one, study the references' on-screen graphics and the transcript, and decide which moments deserve a graphic and what it says. If the request, template or reference calls for an opening title, build it now with add_motion_graphic at 0s on V3: that is the one graphic you may place before the cut is final" },
  { role: "Sound designer", area: "sound only: effects on A1, music on A2, ducking, volumes, fades and voice clean-up. Use effects from search_sounds, few and quiet. The finished video must have sound: if there is no music, build a bed from the footage's own sound.",
    prep: "check pauses, beats and speech, and search for the few sound effects you expect to need, collect_sound the best ones, and measure them with get_audio" },
  { role: "Caption artist", area: "track V4 only: one captions clip, its style, and misheard words (fix_word). Then check finished frames for text that is unreadable, off-screen or overlapping, and fix only captions.",
    prep: "read the transcript closely and correct misheard words, spelling and names right away with fix_word (allowed before the cut is final); check the pauses and phrasing, and look at footage and the reference to choose a caption position and style that covers nobody's face" },
  { role: "Effects artist", area: "transitions and movement of the picture clips on V1 and V2: transition types and lengths, movement keyframes (scale, x, y, rotation), blur moves, flashes and shakes. Leave colour to the Colourist. Never change where a clip starts or ends.",
    prep: "study how the reference moves between shots, look at the footage for natural movement and direction, and decide which few joins and moments deserve an effect; most cuts should stay plain" },
  { role: "Callout designer", area: "small supporting graphics (labels, lower thirds, arrows, counters, progress bars) on a visual track of your own: create it with add_track, named Callouts. Leave titles to the Motion designer, and keep clear of titles and captions.",
    prep: "read the transcript and look at the footage for names, numbers, places and objects a viewer would want pointed out, and check list_saved for elements the person already uses" },
  { role: "Continuity checker", area: "the joins between shots on V1 and V2: look at frames on both sides of every cut for black gaps, stray single frames, clipped words, jarring repeats and badly framed subjects. Fix them only with framing (scale, x, y) and slips of up to 0.2s. Report anything that needs a real re-cut.",
    prep: "look through the footage noting where shots are shaky, blurred or badly framed, so you know what to look for in the cut" },
] as const;
/** What people see: a meme name, and the job in small letters. The roles above stay the names agents work with. */
export const MEMES: Record<string, [name: string, task: string]> = {
  "Lead editor": ["Gigachad", "lead editor"], Editor: ["Chill Guy", "editor"], "Thumbnail designer": ["Surprised Pikachu", "thumbnails"], Translator: ["Confused Travolta", "translation"],
  Colourist: ["Doge", "colour"], "Motion designer": ["Nyan Cat", "titles and graphics"], "Sound designer": ["Keyboard Cat", "sound and music"], "Caption artist": ["Yapper", "captions"],
  "Effects artist": ["Dramatic Chipmunk", "effects and transitions"], "Callout designer": ["Pointing Spider-Man", "callouts"], "Continuity checker": ["This Is Fine Dog", "checks every cut"],
};
/** The job to show beside a name; nothing for runs from before the names existed. */
export const taskOf = (r: { role: string; name?: string }) => (MEMES[r.role] && r.name?.startsWith(MEMES[r.role][0]) ? MEMES[r.role][1] : "");
export const MOST_AGENTS = CREW.length + 1;
/** What Auto starts with for the first edit of a project. */
export const FIRST_EDIT = 5;
export type Agents = "auto" | number;

const ABOUT: Record<string, RegExp> = {
  Colourist: /colou?r|grade|grading|look|bright|dark|contrast|saturat|warm|cool|cinematic|vibe|exposure|rang/i,
  "Motion designer": /title|graphic|motion|animat|logo|intro|outro|hook|kinetic|infographic|design/i,
  "Sound designer": /sound|audio|music|sfx|voice|volume|loud|song|beat|noise|awaa?z|gaana/i,
  "Caption artist": /caption|subtitle|transcri|words|hindi|text|spelling/i,
  "Effects artist": /transition|effect|zoom|shake|blur|glitch|flash|speed ramp|smooth|movement/i,
  "Callout designer": /callout|label|lower third|arrow|counter|progress|badge|sticker|point out|name tag/i,
  "Continuity checker": /check|fix|gap|jump|jerk|mistake|clean up|polish|review|black frame/i,
};
/** Whose job a single wish is. Undefined when it is about the cut, or nobody in particular. */
export function roleFor(m: { text: string; cut?: boolean }): string | undefined {
  if (m.cut || /\b(cut|trim|shorten|longer|shorter|remove|delete|move|swap|replace|earlier|later|speed|slower|faster|split|shot|clip)\b/i.test(m.text)) return undefined;
  return ["Caption artist", "Sound designer", "Colourist", "Callout designer", "Effects artist", "Motion designer"].find((r) => ABOUT[r].test(m.text));
}
/** The specialists for a crew of `size`: the ones the request talks about first, then the usual order. */
export const pickCrew = (size: number, request: string) => CREW.map((c, i) => ({ c, i, hit: ABOUT[c.role].test(request) })).sort((a, b) => +b.hit - +a.hit || a.i - b.i).slice(0, Math.max(0, Math.min(CREW.length, size - 1))).map((x) => x.c);

export const leadBrief = (names: string[]) => {
  const missing = CREW.slice(0, 4).filter((c) => !names.includes(c.role));
  return `You are the lead editor of a crew of ${names.length + 1}. Already working beside you: ${names.join(", ")}. They are preparing now and place their work once your cut is final, so be quick and decisive.${names.includes("Motion designer") ? " The Motion designer may already put an opening title at 0s on V3; leave it there." : ""}
1. Read the timeline and transcript, read the template and study the references if there are any, look at the footage you need.
2. Do the picture edit: shot choice, order, trims, pacing, speed, B-roll, framing${names.includes("Effects artist") ? "" : " and the transitions between shots"} (V1, V2), plus project format. Leave your crew's parts to them.
3. Call cut_ready once, with a short note to each specialist on what the request needs from them, including anyone who should add nothing. If the request does not touch the cut at all, call it straight away.
4. After that, change no timing.${missing.length ? ` Nobody on this crew covers: ${missing.map((c) => c.role.replace("Colourist", "colour").replace("Motion designer", "titles and graphics").replace("Sound designer", "sound").replace("Caption artist", "captions")).join(", ")}. If the request, template or reference needs that, do it yourself now.` : ""} Call wait_for_agents until everyone has finished.
5. Run check_edit and check a few finished frames. Fix the faults and any clashes between their parts. Then report on the whole result in at most three sentences.`;
};

/** For Auto after the first edit: the lead judges how much help a request deserves. */
export const autoBrief = `You decide how many hands this needs. Do small and medium requests yourself, straight away. Bring in specialists with spawn_agent only when the request really has two or more separate parts that can go on at the same time, or asks for a big rework; make any changes to the cut first. Available: ${CREW.map((c) => c.role).join(", ")}.`;

export const specialistBrief = (role: string, request: string, size: number) => {
  const c = CREW.find((x) => x.role === role)!;
  return `You are the ${role} on a crew of ${size}. The person asked for:
"""
${request}
"""
Your part is ${c.area}
Start now: ${c.prep}. Then call wait_for_cut; it returns the final timeline and the lead's note to you. Place everything against those times, not the ones you saw earlier. Others are editing their own tracks at the same time: leave their work alone.
Do what the request, the lead's note, the template and the references call for, and no more. If they do not call for your part, add nothing: check your area, fix only a clear fault, and say so.
Report in one or two sentences.`;
};
