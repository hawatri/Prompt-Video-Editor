// Does the interface really work? Opens the editor in a hidden browser with a throwaway project and uses it
// like a person: real clicks, drags and keys. No AI is used, and nothing of yours is touched.   npm run ui
//   --browser chrome|firefox|<path>   which browser (default: chrome, the one Remotion uses)
//   --only "words"                    only steps whose name contains one of these (comma separated); what they need runs too
//   --part 1/3                       only this share of "Every command runs", to run the shares side by side
//   --list                            say which steps there are     --keep   leave the temporary folder for a look
// Add a check for a new feature by adding one entry to STEPS: a name and a function that throws when something is wrong.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { find } from "./browsers.mjs";

const arg = (n) => { const i = process.argv.indexOf(n); return i < 0 ? undefined : process.argv[i + 1]; }, has = (n) => process.argv.includes(n);
const root = path.join(import.meta.dirname, ".."), PORT = process.env.UI_PORT ?? "4361", U = `http://localhost:${PORT}`, dir = mkdtempSync(path.join(tmpdir(), "pve-ui-")), wait = (ms) => new Promise((r) => setTimeout(r, ms));
// Remotion looks for its browser next to the packages, starting from the folder it was started in.
process.chdir(existsSync(path.join(root, "node_modules", ".remotion")) ? root : path.resolve(path.dirname(createRequire(import.meta.url).resolve("remotion/package.json")), "..", ".."));
const ff = (...a) => execFileSync("ffmpeg", ["-v", "error", "-y", ...a]), file = (n) => path.join(dir, n);
const get = async (p, body) => { const r = await fetch(U + p, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined); if (!r.ok) throw new Error(`${p}: ${r.status} ${await r.text()}`); return r; };
const PATIENCE = process.env.CI ? 4 : 1; // build machines are slow and have no graphics card
const until = async (what, f, s = 15) => { let last; for (const end = Date.now() + s * 1000 * PATIENCE; ; await wait(60)) { try { const x = await f(); if (x) return x; last = undefined; } catch (e) { last = e; } if (Date.now() > end) throw new Error(`Timed out: ${what}${last ? ` (${last.message})` : ""}`); } };
const same = (what, a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
const yes = (what, ok) => { if (!ok) throw new Error(what); };

/* ---- in the page ---- */
/** The middle of the first visible element that fits, and whether a click there would reach it. */
function locate(sel, text, bare) {
  const tidy = (s) => (s ?? "").replace(/\s+/g, " ").trim();
  const seen = [...document.querySelectorAll(sel)].filter((e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== "hidden"; });
  const names = (e) => [tidy(e.innerText), e.getAttribute("aria-label"), tidy(e.querySelector(":scope > span, :scope > b")?.innerText), e.title];
  const el = text == null ? seen[0] : seen.find((e) => names(e).includes(text)) ?? seen.find((e) => names(e).some((n) => n?.startsWith(text)));
  if (!el) return null;
  if (!bare) el.scrollIntoView({ block: "nearest", inline: "nearest" });
  const r = el.getBoundingClientRect(), x = Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2)), y = Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2)), hit = document.elementFromPoint(x, y);
  return { x, y, left: r.left, top: r.top, width: r.width, height: r.height, free: !!hit && (el.contains(hit) || hit.contains(el)), over: hit && `${hit.tagName.toLowerCase()}.${hit.className?.baseVal ?? hit.className}`, disabled: !!el.disabled };
}
/** What sticks out of the page sideways. Things inside a box that scrolls or cuts off are fine. */
function sideways() {
  const cut = (e) => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).overflowX !== "visible") return true; return false; };
  const out = [...document.querySelectorAll("body *")].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.height && getComputedStyle(e).visibility !== "hidden" && (r.right > innerWidth + 1 || r.left < -1) && !cut(e); }).map((e) => `${e.tagName.toLowerCase()}.${e.className?.baseVal ?? e.className}`);
  const d = document.scrollingElement;
  return { wide: d.scrollWidth - d.clientWidth, out: out.slice(0, 5) };
}

/** Everything a step can use. */
function kit(page, browser) {
  const t = {
    page, browser, U, get, until, same, yes, wait, file, id: "",
    js: (f, ...a) => page.js(f, ...a),
    at: (sel, text) => page.js(locate, sel, text),
    see: (sel, text, s) => until(`${text ?? sel} to appear`, () => page.js(locate, sel, text, true), s),
    gone: (sel, text, s) => until(`${text ?? sel} to go away`, async () => !(await page.js(locate, sel, text, true)), s),
    /** Wait until it is there and nothing covers it, then click it with the mouse. */
    click: async (sel, text, o = {}) => {
      let last;
      const p = await until(`a click on ${text ?? sel}`, async () => { last = await page.js(locate, sel, text); if (last && !last.free) throw new Error(`covered by ${last.over}`); return last && !last.disabled && last; }, o.s);
      const x = o.x === undefined ? p.x : p.left + (o.x < 0 ? p.width : 0) + o.x, y = o.y === undefined ? p.y : p.top + o.y;
      await page.move(x, y);
      for (let i = 1; i <= (o.count ?? 1); i++) { await page.down(o.button, i); await page.up(o.button, i); }
      return p;
    },
    drag: async (x0, y0, x1, y1, steps = 8) => { await page.move(x0, y0); await page.down(); for (let i = 1; i <= steps; i++) { await page.move(x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps); await wait(16); } await page.up(); },
    key: (k) => page.key(k),
    /** Load the page again, and wait until the old one is really gone. */
    reload: async () => { await page.js(() => { window.old = true; setTimeout(() => location.reload(), 30); }); await until("the page to load again", () => page.js(() => !window.old && document.readyState === "complete")); },
    /** Replace what is in a field and leave it. */
    fill: async (sel, text, value) => { await t.click(sel, text); await t.all(); await page.type(String(value)); await page.key("Enter"); },
    /** The number field of the inspector with this label. */
    field: async (label, value) => {
      const p = await until(`the field ${label}`, () => page.js((l) => { const f = [...document.querySelectorAll(".right .field, .right .slider")].find((e) => e.querySelector("label > span")?.innerText === l)?.querySelector("input:not([type=range]), textarea"); f?.scrollIntoView({ block: "center" }); const r = f?.getBoundingClientRect(); return r && { x: r.left + r.width / 2, y: r.top + r.height / 2, v: f.value }; }, label));
      if (value === undefined) return p.v;
      await page.move(p.x, p.y); await page.down(); await page.up();
      await t.all(); await page.type(String(value)); await page.key("Enter");
    },
    /** The saved project, as it is on disk. */
    project: () => JSON.parse(readFileSync(path.join(file("projects"), readdirSync(file("projects")).find((f) => f.endsWith(t.id)), "project.json"), "utf8")),
    /** Wait until the saved project looks like this. */
    saved: (what, f, s) => until(what, () => { const p = t.project(); return f(p) && p; }, s),
    clip: (kind, n = 0) => t.project().clips.filter((c) => c.kind === kind).sort((a, b) => a.start - b.start)[n],
    /** Click a clip on the timeline, away from its edges. */
    pick: async (c, o) => {
      const sel = `[data-clip="${c.id}"]`, p = await t.see(sel), at = { x: Math.min(p.width / 2, 30), y: p.height * 0.62, ...o };
      // The names of the tracks lie over the start of a scrolled timeline: bring the exact spot out from under them.
      await until(`the clip ${c.id} to be in reach`, () => page.js((sel, x, y) => {
        const e = document.querySelector(sel), r = e?.getBoundingClientRect(); if (!r) return false;
        const px = r.left + (x < 0 ? r.width : 0) + x, over = document.elementFromPoint(px, r.top + y);
        if (over && e.contains(over)) return true;
        const s = document.querySelector(".timeline .scroller"), b = s.getBoundingClientRect();
        if (px < b.left + b.width / 2) s.scrollLeft -= 200; else s.scrollLeft += 200;
        e.scrollIntoView({ block: "nearest", inline: "nearest" });
        return false;
      }, sel, at.x, at.y));
      return t.click(sel, undefined, at);
    },
    /** Where the playhead is: the clock says it, or in a window without one its place over the clips. */
    frame: () => page.js(() => { const k = document.querySelector(".clock span"); if (k) return +k.innerText.split(" / ")[0]; const c = document.querySelector("[data-clip]"), n = +/\((\d+) frames\)/.exec(c.title)[1]; return Math.round((document.querySelector(".playhead").getBoundingClientRect().left - document.querySelector(".lane").getBoundingClientRect().left) / (c.getBoundingClientRect().width / n)); }),
    /** Put the playhead on a frame with the ruler, then step to it exactly. */
    seek: async (f) => {
      const fps = t.project().fps, r = await page.js(() => { const s = document.querySelector(".scroller"), r = document.querySelector(".ruler .marks, .ruler").getBoundingClientRect(), c = document.querySelector("[data-clip]"); s.scrollLeft = 0; return { x: document.querySelector(".lane").getBoundingClientRect().left, y: r.top + r.height / 2, px: c.getBoundingClientRect().width, id: c.dataset.clip }; });
      const px = r.px / t.project().clips.find((c) => c.id === r.id).duration;
      await page.move(r.x + (f + 0.2) * px, r.y); await page.down(); await page.up();
      for (let i = 0; i < 40; i++) { const now = await t.frame(); if (now === f) return; await page.key(now < f ? "Right" : "Left"); await wait(20); }
      throw new Error(`The playhead does not reach frame ${f} (${fps} fps)`);
    },
    /** Open the command search. The editor ignores the key while another window is still closing. */
    search: () => until("the command search to open", async () => {
      if (await page.js(locate, '.dialog[aria-label="Search commands"] input', undefined, true)) return true;
      if (!(await page.js(() => !!document.querySelector(".dialog")))) { await page.key("Ctrl+K"); await wait(100); }
      return page.js(locate, '.dialog[aria-label="Search commands"] input', undefined, true);
    }),
    /** Run a command by its name, through the command search. */
    /** Select everything in the field. The key for it differs between systems. */
    all: () => page.js(() => document.activeElement.select()),
    command: async (label, maybe) => {
      await t.search();
      await page.type(label);
      await until(`the command ${label}`, () => page.js((l) => [...document.querySelectorAll(".results button span")].some((e) => e.innerText === l), label), 5);
      await page.js((l) => [...document.querySelectorAll(".results button")].find((e) => e.querySelector("span").innerText === l).scrollIntoView({ block: "center" }), label);
      // What was possible a moment ago may not be any more, such as Redo after another edit.
      if (maybe && (await page.js((l) => [...document.querySelectorAll(".results button")].find((e) => e.querySelector("span").innerText === l).disabled, label))) { await page.key("Esc"); return false; }
      // On a slow machine the list is still getting shorter: click once the row is possible, rests in one place and is really under the mouse.
      let was = "";
      const p = await until(`the command ${label} to be ready`, async () => {
        const r = await page.js((l) => {
          const b = [...document.querySelectorAll(".results button")].find((e) => e.querySelector("span").innerText === l), q = document.querySelector('.dialog[aria-label="Search commands"] input');
          if (!b || b.disabled || q.value !== l) return null;
          const r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
          return b.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
        }, label), now = JSON.stringify(r), rests = !!r && now === was;
        was = now;
        return rests && r;
      });
      await page.move(p.x, p.y); await page.down(); await page.up();
      await t.gone('.dialog[aria-label="Search commands"]');
    },
    /** Wait until nothing is being worked on. */
    calm: (s = 60) => until("the work to finish", () => page.js(() => !document.querySelector(".state .spin")), s),
    history: async () => (await get(`/api/projects/${t.id}/history`)).json(),
    /** Take back everything done since `n` steps were on the list. */
    back: async (n) => { const h = await t.history(); if (h.done.length !== n) await get(`/api/projects/${t.id}/history`, { to: n }); await t.written(); },
    /** Wait until the file on disk, which the steps read, is as new as what the editor holds. */
    written: () => until("the project to be written", async () => t.project().updatedAt >= (await (await get(`/api/projects/${t.id}/size`)).json()).updatedAt),
    fits: async (what) => { const r = await page.js(sideways); if (r.wide > 0 || r.out.length) throw new Error(`${what} is wider than the window${r.wide > 0 ? ` by ${r.wide} px` : ""}: ${r.out.join(", ")}`); },
    note: (s) => console.log(`        ${s}`),
  };
  return t;
}

/* ---- the steps, in order. `needs` names earlier steps that must have run ---- */
const START = ["Create a project", "First question: which AI", "Import files", "Add clips to the timeline"];
/** A step that leaves the project as it found it, so that the next one starts from the same place. */
const tidyAfter = (run) => async (t) => {
  await t.page.goto(`${U}/#${t.id}`); await t.see(".editor .timeline [data-clip]");
  const n = (await t.history()).done.length, old = await (await get("/api/settings")).json(), was = old.settings ?? old;
  await run(t);
  for (let i = 0; i < 3; i++) await t.key("Esc");
  await t.calm(); await t.back(n);
  await get("/api/settings", { ...(was.engine ? { engine: was.engine } : {}), provider: was.provider, customBase: was.customBase, asked: true });
  await t.js(() => { localStorage.removeItem("keys"); localStorage.removeItem("lang"); }); await t.reload();
  await t.see(".pages [role=tab]", "Edit"); await t.click(".pages [role=tab]", "Edit"); await t.see(".editor .timeline [data-clip]"); await t.key("Shift+Z");
};
const STEPS = [
  { name: "Create a project", run: async (t) => {
    await t.page.goto(U);
    await t.see("h1", "New video");
    await t.click('input[placeholder="Untitled"]');
    await t.page.type("Interface check");
    await t.click(".format", "9:16");
    await t.click("button.primary", "Create");
    t.id = await t.until("the project to open", () => t.js(() => document.querySelector(".editor") && location.hash.slice(1)));
    same("The name", t.project().name, "Interface check");
  } },
  { name: "First question: which AI", run: async (t) => {
    await t.see('.dialog[aria-label="Which AI should edit?"]');
    await t.click(".dialog button.primary", "Start editing");
    await t.gone(".dialog");
    await t.until("the answer to be saved", () => JSON.parse(readFileSync(file("settings.json"), "utf8")).asked);
  } },
  { name: "Import files", run: async (t) => {
    await t.key("Ctrl+I");
    await t.page.choose(["wide.mp4", "second.mp4", "music.m4a", "picture.png"].map(file));
    await t.saved("the files to be prepared", (p) => p.assets.length === 4 && p.assets.every((a) => a.status === "ready" && (a.kind !== "video" || a.mini)), 60);
    await t.see(".asset", undefined);
  } },
  { name: "Add clips to the timeline", run: async (t) => {
    for (const [i, n] of ["wide.mp4", "second.mp4", "music.m4a"].entries()) { await t.click(`button[aria-label="Add ${n} to the timeline"]`); await t.saved(`${n} on the timeline`, (p) => p.clips.length === i + 1); await t.until(`${n} to be selected`, () => t.js((n) => document.querySelector(".right")?.innerText.includes(n), n)); }
    const p = t.project();
    same("The order", p.clips.map((c) => `${c.kind} ${c.start}`).sort(), ["audio 0", "video 0", "video 120"]);
    await t.key("Shift+Z");
    await t.seek(60);
  } },
  { name: "Split with a key", needs: START, run: async (t) => {
    await t.key("Esc"); await t.seek(60); await t.key("S");
    const p = await t.saved("two halves", (p) => p.clips.filter((c) => c.kind === "video").length === 3);
    same("The cut", p.clips.filter((c) => c.kind === "video").map((c) => c.start).sort((a, b) => a - b), [0, 60, 120]);
  } },
  { name: "Trim by dragging an edge", needs: ["Split with a key"], run: async (t) => {
    const c = t.clip("video", 2), p = await t.see(`[data-clip="${c.id}"]`), px = p.width / c.duration, y = p.top + p.height * 0.7;
    await t.drag(p.left + p.width - 3, y, p.left + p.width - 3 - 30 * px, y);
    const now = await t.saved("a shorter clip", (q) => q.clips.find((x) => x.id === c.id).duration < c.duration);
    yes("The trim is far from where the mouse let go", Math.abs(c.duration - now.clips.find((x) => x.id === c.id).duration - 30) <= 6);
  } },
  { name: "Drag a clip past its neighbour", needs: ["Split with a key"], run: async (t) => {
    const a = t.clip("video", 0), c = t.clip("video", 2), p = await t.see(`[data-clip="${c.id}"]`), to = await t.see(`[data-clip="${a.id}"]`), y = p.top + p.height * 0.62;
    await t.drag(p.left + 30, y, to.left + 12, y, 14);
    await t.saved("the clip in front", (q) => q.clips.find((x) => x.id === c.id).start === 0);
    const v = t.project().clips.filter((x) => x.kind === "video").sort((x, y) => x.start - y.start);
    yes("The clips do not follow each other", v.every((x, i) => !i || x.start === v[i - 1].start + v[i - 1].duration));
  } },
  { name: "Undo and redo", needs: ["Drag a clip past its neighbour"], run: async (t) => {
    const moved = t.clip("video", 0).id, order = () => t.clip("video", 0).id;
    await t.click(".timeline .tools button", "Undo: ");
    await t.until("the move to be undone", () => order() !== moved);
    await t.until("Redo to be possible", () => t.js(() => [...document.querySelectorAll(".timeline .tools button")].some((b) => !b.disabled && /^Redo: /.test(b.getAttribute("aria-label") ?? b.title))));
    await t.key("Ctrl+Y");
    await t.until("the move to be redone", () => order() === moved);
    await t.key("Ctrl+Z");
    await t.until("the move to be undone with a key", () => order() !== moved);
  } },
  { name: "Delete and close the gap", needs: ["Split with a key"], run: async (t) => {
    const c = t.clip("video", 1), end = Math.max(...t.project().clips.filter((x) => x.kind === "video").map((x) => x.start + x.duration));
    await t.pick(c); await t.key("Shift+Del");
    const p = await t.saved("the clip to go", (q) => !q.clips.some((x) => x.id === c.id));
    same("The end of the picture", Math.max(...p.clips.filter((x) => x.kind === "video").map((x) => x.start + x.duration)), end - c.duration);
  } },
  { name: "A title", needs: START, run: async (t) => {
    await t.key("Esc"); await t.seek(10); await t.key("T");
    await t.saved("the title", (p) => p.clips.some((c) => c.kind === "text"));
    await t.click(".right [role=tab]", "Text"); await t.click(".right textarea"); await t.all(); await t.page.type("Hello there"); await t.click(".right h2");
    await t.saved("the new words", (p) => p.clips.some((c) => c.text === "Hello there"));
    await t.until("the words in the picture", () => t.js(() => /Hello/.test(document.querySelector(".screen").innerText.replace(/\s+/g, ""))));
  } },
  { name: "Captions from subtitles", needs: START, run: async (t) => {
    await t.pick(t.clip("video"));
    await t.command("Import subtitles (SRT) for selected clip…");
    await t.page.choose([file("words.srt")]);
    await t.saved("the words", (p) => p.assets.some((a) => a.transcript?.words.length > 3));
    await t.key("Esc"); await t.key("C");
    const p = await t.saved("the captions", (q) => q.clips.some((c) => c.kind === "captions"));
    yes("The captions cover nothing", p.clips.find((c) => c.kind === "captions").duration > 60);
  } },
  { name: "Inspector values and keyframes", needs: START, run: async (t) => {
    const c = t.clip("video"), now = () => t.project().clips.find((x) => x.id === c.id), scale = () => now().keyframes?.scale ?? [];
    await t.seek(5); await t.pick(c); await t.click(".right [role=tab]", "Video");
    await t.field("Scale", 120);
    await t.until("the new size", () => now().scale === 1.2);
    await t.click(".right button", "Add Scale keyframe");
    await t.until("a keyframe", () => scale().length === 1);
    await t.seek(35);
    await t.field("Scale", 160);
    await t.until("a second keyframe", () => scale().length === 2);
    same("The keyframes", scale().map((k) => [k.f, k.v]), [[5, 1.2], [35, 1.6]]);
    await t.seek(20);
    const half = +(await t.field("Scale"));
    yes(`Between the keyframes the size is ${half}%`, half > 121 && half < 159);
    await t.click(".right [role=tab]", "Time"); await t.field("Fade in", 6);
    await t.until("the fade", () => now().fadeIn === 6);
  } },
  { name: "Colour", needs: START, run: async (t) => {
    const c = t.clip("video"), now = () => t.project().clips.find((x) => x.id === c.id);
    await t.pick(c); await t.click(".pages [role=tab]", "Colour");
    const d = await t.see('.disc[aria-label="Shadows colour"]');
    await t.drag(d.x, d.y, d.x + d.width * 0.2, d.y);
    await t.until("the shadows to change", () => now().lift?.some((v) => v !== 0));
    await t.click(".right [role=tab]", "Colour");
    await t.click(".right .looks button:nth-child(3)");
    await t.until("a look", () => now().look && now().look !== "none");
    await t.click(".pages [role=tab]", "Edit");
  } },
  { name: "Work on the picture itself", needs: START, run: tidyAfter(async (t) => {
    const now = (id) => t.project().clips.find((x) => x.id === id);
    await t.key("Esc"); await t.seek(20); const had = new Set(t.project().clips.map((x) => x.id)); await t.key("T");
    const c = (await t.saved("a title", (p) => p.clips.some((x) => !had.has(x.id)))).clips.find((x) => !had.has(x.id));
    let h = await t.see(".handles");
    await t.drag(h.x, h.y, h.x + 40, h.y + 60);
    await t.until("the title to move", () => now(c.id).y > 20);
    h = await t.see(".handles .size:nth-child(3)"); const s = now(c.id).scale ?? 1;
    await t.drag(h.x, h.y, h.x + 40, h.y + 25);
    await t.until("the title to grow", () => (now(c.id).scale ?? 1) > s + 0.05);
    h = await t.see(".handles .turn");
    await t.drag(h.x, h.y, h.x + 60, h.y + 10);
    await t.until("the title to turn", () => Math.abs(now(c.id).rotation ?? 0) > 3);
    h = await t.see(".handles"); await t.page.move(h.x, h.y); for (const n of [1, 2]) { await t.page.down("left", n); await t.page.up("left", n); }
    await t.see(".ontext"); await t.all(); await t.page.type("Typed here"); await t.key("Ctrl+Enter");
    await t.until("the typed words", () => now(c.id).text === "Typed here");
  }) },
  { name: "Point at a change, and comment", needs: START, run: tidyAfter(async (t) => {
    await t.key("Esc"); await t.seek(15);
    const s = await t.see(".hit"), at = (x, y) => [s.left + s.width * x, s.top + s.height * y];
    await t.click(".ptools button", "Point"); await t.drag(...at(0.3, 0.3), ...at(0.6, 0.5));
    await t.see(".dialog.small input"); await t.page.type("Make this brighter"); await t.key("Enter");
    const p = await t.saved("the change on the list", (q) => q.marks?.some((m) => m.kind === "change" && m.text === "Make this brighter"));
    yes("The drawing is not kept", p.marks[0].lines?.[0]?.length > 2 && p.marks[0].box);
    await t.see(".changes li");
    await t.click(".ptools button", "Comment"); await t.drag(...at(0.2, 0.6), ...at(0.4, 0.8));
    await t.see(".dialog.small input"); await t.page.type("Nice shot"); await t.key("Enter");
    await t.saved("the comment", (q) => q.marks.some((m) => m.kind === "comment" && m.text === "Nice shot"));
    await t.see(".comments .note"); await t.see(".pin");
    await t.click("[role=tab]", "Media");
    await t.key("Esc"); await t.key("V");
  }) },
  { name: "Colour in depth, effects and hidden parts", needs: START, run: tidyAfter(async (t) => {
    const c = t.clip("video"), now = () => t.project().clips.find((x) => x.id === c.id);
    await t.pick(c); await t.click(".right [role=tab]", "Colour");
    await t.see(".right .tone > svg");
    const q = await t.at(".right .tone > svg");
    await t.drag(q.left + q.width * 0.5, q.top + q.height * 0.5, q.left + q.width * 0.5, q.top + q.height * 0.3);
    await t.until("a curve", () => now().curves?.m?.length === 3);
    await t.click('.right .hues button[aria-label="green"]'); await t.field("Lightness", 40); await t.until("green to change", () => now().hsl?.green?.[2] === 0.4);
    await t.click('.right button', "Choose a .cube file"); await t.page.choose([file("warm.cube")]);
    await t.until("the LUT", () => now().lut?.name);
    await t.click(".right [role=tab]", "Effects");
    await t.js(() => { const s = [...document.querySelectorAll(".right select")].find((e) => [...e.options].some((o) => o.value === "duotone")); s.value = "duotone"; s.dispatchEvent(new Event("change", { bubbles: true })); });
    await t.until("the effect", () => now().fx === "duotone");
    await t.click(".right button", "Draw over it");
    const s = await t.see(".hit"); await t.drag(s.left + s.width * 0.3, s.top + s.height * 0.4, s.left + s.width * 0.6, s.top + s.height * 0.6);
    await t.until("the hidden part", () => now().areas?.length === 1);
    await t.command("Edit page");
  }) },
  { name: "Ready-made graphics have settings", needs: START, run: tidyAfter(async (t) => {
    await t.key("Esc"); 
    const list = (await (await get("/api/elements")).json()).filter((e) => e.controls?.length); yes("No graphic has settings", list.length > 20);
    const e = list.find((x) => x.controls.some((k) => k.type === "text")), k = e.controls.find((x) => x.type === "text");
    await get(`/api/projects/${t.id}/ops`, { label: "Add", ops: [{ type: "add", clip: { id: "c_gfx", kind: "motion", name: e.name, code: e.code, start: 0, duration: 60 } }] });
    await t.saved("the graphic", (p) => p.clips.some((x) => x.id === "c_gfx" && x.controls?.length));
    await t.key("Shift+Z"); await t.pick({ id: "c_gfx" }); await t.click(".right [role=tab]", "Settings");
    await t.field(k.label, "Seen on screen");
    await t.saved("the setting", (p) => p.clips.find((x) => x.id === "c_gfx").params?.[k.key] === "Seen on screen");
  }) },
  { name: "Plan, versions, brand kit and own shortcuts", needs: START, run: tidyAfter(async (t) => {
    await t.key("Esc"); await t.command("Plan of shots"); await t.click(".plan button", "Shot");
    await t.saved("a shot", (p) => p.board?.length === 1);
    await t.click(".shotcard textarea"); await t.page.type("A dog runs"); await t.click(".plan button", "To the timeline");
    await t.saved("the plan on the timeline", (p) => p.clips.some((c) => c.id === p.board[0].clip));
    await t.command("Versions…"); await t.click('.dialog input[aria-label="Name of the version"]'); await t.page.type("First"); await t.key("Enter");
    await t.see(".dialog .rows li", undefined, 10); await t.key("Esc");
    const n = t.project().clips.length; await get(`/api/projects/${t.id}/ops`, { label: "Remove", ops: [{ type: "delete", ids: [t.project().board[0].clip] }] });
    await t.saved("one clip less", (p) => p.clips.length < n);
    await t.command("Versions…"); await t.click(".dialog .rows button", "Bring back"); await t.saved("the version", (p) => p.clips.length === n);
    await t.command("Brand kits…"); await t.click(".dialog .brands button", "New kit"); await t.click(".dialog .brand button", "Use in this project");
    await t.saved("the brand kit", (p) => p.brand);
    await t.command("Change keyboard shortcuts…"); await t.click('.dialog input[aria-label="Search all commands"]'); await t.page.type("Taller tracks"); await t.click(".keyedit button"); await t.key("Shift+Y"); await t.click(".dialog button", "Done"); await t.gone(".dialog");
    const h = () => t.js(() => document.querySelector(".lane").getBoundingClientRect().height), was = await h(); await t.key("Shift+Y"); await t.until("the new shortcut to work", async () => (await h()) !== was); await t.key("Shift+Y");
  }) },
  { name: "Requests: show me first, redirect, wait their turn", needs: START, run: tidyAfter(async (t) => {
    // A made-up AI in place of a real one: it changes the volume or adds a marker, and takes long when it is told to.
    const heard = [], ai = http.createServer((q, r) => {
      if (q.method === "GET") return r.end('{"data":[{"id":"made-up"}]}');
      let b = ""; q.on("data", (d) => (b += d)).on("end", async () => {
        const m = JSON.parse(b).messages, ask = JSON.stringify(m.filter((x) => x.role === "user")), last = m.at(-1), say = (delta, end) => { r.write(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: end ?? null }] })}\n\n`); };
        r.writeHead(200, { "Content-Type": "text/event-stream" });
        if (last.role === "user") heard.push(ask);
        if (/take long/.test(JSON.stringify(last)) && !/instead/.test(JSON.stringify(last))) { for (let i = 0; i < 300 && !r.destroyed; i++) { say({ content: "." }); await wait(100); if (slow.stop) break; } }
        else if (last.role === "user") { say({ tool_calls: [1, 2].map((n, index) => ({ index, id: `c${heard.length}_${n}`, function: { name: "edit_timeline", arguments: JSON.stringify({ summary: `Marker ${heard.length}.${n}`, edits: [{ op: "marker", at: n, name: `m${heard.length}.${n}` }] }) } })) }, "tool_calls"); return r.end("data: [DONE]\n\n"); }
        say({ content: "Done." }, "stop"); r.end("data: [DONE]\n\n");
      });
    }), slow = { stop: false };
    await new Promise((ok) => ai.listen(0, "127.0.0.1", ok));
    try {
      await get("/api/settings", { engine: "api", provider: "custom", customBase: `http://127.0.0.1:${ai.address().port}/v1`, models: { api: "made-up", custom: "made-up" }, asked: true });
      await t.page.goto(`${U}/#${t.id}`); await t.reload(); await t.see(".editor .timeline [data-clip]");
      const names = () => (t.project().markers ?? []).map((m) => m.name), send = async (words, how = "Enter") => { await t.until("the last message to be sent", () => t.js(() => document.querySelector(".composer textarea").value === "")); await t.click(".composer textarea"); await t.page.type(words); await t.key(how); }, idle = () => t.until("the agents to finish", async () => !(await t.js(() => document.querySelector(".composer .when select"))), 20);
      const before = names().length, only = () => t.js(() => { const s = [...document.querySelectorAll(".composer select")].find((e) => [...e.options].some((o) => o.value === "1")); if (s) { s.value = "1"; s.dispatchEvent(new Event("change", { bubbles: true })); } });
      await only();
      await t.click(".composer .check", "Show me the changes first"); await send("two markers please");
      await t.see(".proposal .primary", "Take over all", 20); same("Markers before taking over", names().length, before);
      await t.click(".proposal li:nth-child(2) input"); await t.click(".proposal .primary", "Take over 1");
      await t.saved("one of the two changes", (p) => (p.markers ?? []).length === before + 1);
      await send("take long"); await t.see(".composer .when select", undefined, 10);
      await send("then this one", "Ctrl+Enter"); await t.see(".changes li.wait"); same("Waiting", names().length, before + 1);
      await send("no, do this instead"); await t.saved("the redirected work", (p) => (p.markers ?? []).length >= before + 3, 20);
      yes("The new request does not know what was interrupted", heard.some((h) => /do this instead/.test(h) && /interrupted you/.test(h)));
      await t.saved("the request that waited", (p) => (p.markers ?? []).length >= before + 5, 20); await t.gone(".changes li.wait");
      await idle();
    } finally { slow.stop = true; ai.close(); ai.closeAllConnections(); }
  }) },
  { name: "Several timelines, a screen by its corners, another language", needs: START, run: tidyAfter(async (t) => {
    await t.key("Esc"); const n = t.project().clips.length;
    await t.command("This edit as 1:1, beside this one");
    await t.saved("a square copy", (p) => p.width === p.height && p.clips.length === n && p.sheets?.length === 1);
    await t.see(".sheets [role=tab]", "1:1"); await t.click(".sheets [role=tab]", "Main");
    await t.saved("the first timeline again", (p) => p.width !== p.height && !p.sheet?.name.includes(":"));
    await t.seek(20); const had = new Set(t.project().clips.map((x) => x.id)); await t.key("T"); const c = (await t.saved("a title", (p) => p.clips.some((x) => !had.has(x.id)))).clips.find((x) => !had.has(x.id)), now = () => t.project().clips.find((x) => x.id === c.id);
    await t.command("Fit onto a screen by four corners"); await t.until("the corners", () => now().corners);
    const h = await t.see(".hit .corner"); await t.drag(h.x, h.y, h.x - 30, h.y - 40);
    await t.until("the corner to move", () => now().corners.q[0] < 0.24 && now().corners.q[2] === 0.75);
    await t.js(() => { localStorage.setItem("lang", "es"); }); await t.reload(); await t.see(".menubar button, .menus button, header button", "Archivo", 15);
    await t.click(".pages [role=tab]", "Entregar"); await t.click(".pages [role=tab]", "Editar"); await t.fits("The Spanish editor");
    await t.js(() => { localStorage.removeItem("lang"); }); await t.reload(); await t.see(".pages [role=tab]", "Deliver", 15); await t.see(".editor .timeline [data-clip]");
  }) },
  { name: "The free board", needs: START, run: tidyAfter(async (t) => {
    const cards = () => t.project().cards ?? [], at = async (id) => t.at(`[data-card="${id}"]`);
    await t.click(".pages [role=tab]", "Board"); let b = await t.see(".board");
    const spot = (x, y) => [b.left + b.width * x, b.top + b.height * y], twice = async (x, y) => { await t.page.move(x, y); for (const n of [1, 2]) { await t.page.down("left", n); await t.page.up("left", n); } };
    await twice(...spot(0.25, 0.35)); await t.see(".card textarea"); await t.page.type("A dog runs"); await t.key("Ctrl+Enter");
    const n = (await t.saved("a note", (p) => p.cards?.some((c) => c.text === "A dog runs"))).cards[0];
    await t.click(".boardbar button", "Files"); await t.page.choose([file("wide.mp4")]); await t.saved("a file on the board", (p) => p.cards?.some((c) => c.kind === "media"), 40);
    const f = cards().find((c) => c.kind === "media"); let q = await at(f.id);
    await t.drag(q.x, q.y + 10, q.x + 120, q.y + 90); await t.until("the file to move", () => { const c = cards().find((x) => x.id === f.id); return c.x > f.x + 60 && c.y > f.y + 40; });
    q = await at(n.id); await t.page.move(q.x, q.y); const j = await t.see(`[data-card="${n.id}"] .joint`), to = await at(f.id);
    await t.drag(j.x, j.y, to.x, to.y); await t.until("the arrow", () => cards().find((c) => c.id === n.id).to?.[0] === f.id);
    await t.key("Esc"); await t.key("Ctrl+A"); await t.click(".boardbar .swatch"); await t.until("a colour", () => cards().every((c) => c.color));
    if (process.env.UI_LOOK) { await t.wait(600); await t.page.shot(process.env.UI_LOOK); }
    const was = t.project().clips.length; await t.key("Esc"); await t.click(".boardbar button.primary"); await t.saved("the board on the timeline", (p) => p.clips.length === was + 1 && p.board?.some((s) => s.note === "A dog runs" && s.assetId));
    await t.see(".timeline [data-clip]"); await t.click(".pages [role=tab]", "Board"); q = await at(n.id); await t.page.move(q.x, q.y); await t.page.down(); await t.page.up(); await t.key("Del");
    await t.until("the note to go, and no clip with it", () => cards().length === 1 && t.project().clips.length === was + 1);
    await t.page.size(390, 800); await t.see(".phone .board .card"); await t.fits("The board on a phone"); await t.page.size(1500, 950);
  }) },
  { name: "Record the camera and the screen", needs: START, run: tidyAfter(async (t) => {
    const chrome = t.browser.family === "chrome", was = t.project().clips.length;
    await t.command("Record screen and camera…"); await t.see('.dialog[aria-label="Record"]');
    // Only the small Chrome shares a made-up screen without asking a person.
    if (!chrome) await t.js(() => { const b = [...document.querySelectorAll(".takes input")][0]; if (b?.checked) b.click(); });
    await t.until("the camera picture", () => t.js(() => document.querySelector(".mirror video")?.videoWidth > 0)); await t.click(".dialog button.primary", "Start recording");
    await t.see(".recbar", undefined, 12); await t.wait(1200); await t.click(".recbar button", "Pause recording"); await t.wait(700); await t.click(".recbar button", "Go on recording"); await t.wait(1300); await t.click(".recbar button", "Finish");
    const n = chrome ? 2 : 1, p = await t.saved("the recording on the timeline", (q) => q.clips.length === was + n, 40), made = p.clips.filter((c) => ["Screen", "Camera"].includes(c.name));
    same("The clips", made.map((c) => c.name).sort(), chrome ? ["Camera", "Screen"] : ["Camera"]);
    const long = made[0].duration / p.fps; yes(`The recording is ${long.toFixed(1)} s, not about 2.5 s: a pause must be left out`, long > 1.7 && long < 3.4);
    yes("The camera has no sound", p.assets.find((a) => a.id === made.find((c) => c.name === "Camera").assetId).hasAudio);
    await t.gone(".recbar");
  }) },
  { name: "Check the edit, and fix with one click", needs: START, run: async (t) => {
    await t.key("Esc"); await t.key("Shift+K");
    await t.see(".check-edit .where", undefined, 30);
    const findings = async () => (await (await get(`/api/projects/${t.id}/review`)).json()).findings, was = await findings(), one = was.find((x) => x.fix);
    yes("The check offers no fix, although the music is longer than the picture", one);
    await t.click(".check-edit li > button:not(.where)", one.fix.label);
    await t.until("the fault to be gone", async () => !(await findings()).some((x) => x.rule === one.rule && x.from === one.from));
    await t.click(".check-edit .end .primary", "Close");
    await t.gone(".check-edit");
  } },
  { name: "Keep the person in frame is offered for wide footage", needs: START, run: async (t) => {
    await t.pick(t.clip("video"), { button: "right" });
    const b = await t.see(".menu.context button", "Keep the person in frame");
    yes("It is greyed out", !b.disabled);
    await t.click(".menu.context button", "Keep the person in frame");
    // Without the model the editor has to ask first. The answer here is always no, so nothing is downloaded.
    await t.until("the question about the model", () => t.page.asked.some((m) => /rvm_mobilenetv3/.test(m)));
    await t.calm();
    await t.key("Esc");
  } },
  { name: "Every menu opens", needs: START, run: async (t) => {
    const names = await t.js(() => [...document.querySelectorAll(".top nav > div > button")].map((b) => b.innerText));
    yes("There are no menus", names.length > 8);
    for (const n of names) {
      await t.click(".top nav > div > button", n);
      const m = await t.until(`the menu ${n}`, () => t.js((n) => { const b = [...document.querySelectorAll(".top nav > div > button")].find((x) => x.innerText === n), m = b.parentElement.querySelector(".menu"), r = m?.getBoundingClientRect(); return m && { items: m.querySelectorAll("button").length, right: r.right, left: r.left, bottom: r.bottom, w: innerWidth, h: innerHeight }; }, n), 5);
      yes(`The menu ${n} is empty`, m.items > 0);
      yes(`The menu ${n} runs out of the window`, m.left >= 0 && m.right <= m.w && m.bottom <= m.h + 1);
      await t.click(".top nav > div > button", n);
      await t.gone(".top .menu");
    }
    t.note(names.join(", "));
  } },
  { name: "Every page opens", needs: START, run: async (t) => {
    for (const [n, sel] of [["Colour", ".colourdock"], ["Audio", ".mixer"], ["Thumbnails", ".right"], ["Deliver", ".deliver .go"], ["Edit", ".timeline"]]) { await t.click(".pages [role=tab]", n); await t.see(sel); await t.fits(`The page ${n}`); }
    for (const [n, sel] of [["2", ".colourdock"], ["1", ".timeline"]]) { await t.key("Shift+" + n); await t.see(sel); }
  } },
  { name: "Search, settings and shortcuts", needs: START, run: async (t) => {
    await t.key("Ctrl+K"); await t.see('.dialog[aria-label="Search commands"] input'); await t.page.type("split");
    await t.until("a short list", () => t.js(() => { const n = document.querySelectorAll(".results button").length; return n > 0 && n < 20; }));
    await t.key("Esc"); await t.gone(".dialog");
    await t.key("Shift+?"); await t.see('.dialog[aria-label="Keyboard shortcuts"]'); await t.key("Esc"); await t.gone(".dialog");
    await t.click(".top nav > div > button", "File"); await t.click(".top .menu button", "Settings, AI and keys…");
    await t.see('.dialog[aria-label="Settings"] h3', "This device");
    await t.fits("Settings");
    await t.key("Esc"); await t.gone(".dialog");
  } },
  { name: "Playback moves", needs: START, run: async (t) => {
    await t.until("the live player or the finished film", () => t.js(() => !!document.querySelector(".live > *") || !!document.querySelector("video.film")?.src));
    await t.seek(0); await wait(400);
    await t.key("Space");
    await t.until("the playhead to move", async () => (await t.frame()) > 20, 20);
    await t.key("Space");
    await t.see('.transport button[aria-label="Play"]');
    await wait(200);
    const f = await t.frame(); await wait(300);
    same("The playhead after stopping", await t.frame(), f);
  } },
  { name: "Two windows stay in step", needs: START, run: async (t) => {
    await t.click('.timeline button[aria-label="Open Timeline in its own window"]');
    const w = await t.until("a second window", () => t.browser.opened(), 20), o = kit(w, t.browser);
    o.id = t.id;
    try {
      await o.see(".solo-time .timeline [data-clip]", undefined, 30);
      await t.see(".rail.away");
      const r = await o.js(() => ({ w: document.querySelector(".solo").getBoundingClientRect().width, of: innerWidth }));
      yes(`The panel is ${r.w} px wide in a window of ${r.of} px`, r.w > r.of - 2);
      await wait(500);
      await o.seek(24);
      await t.until("the playhead in the first window", async () => (await t.frame()) === 24);
      await o.pick(t.clip("video"));
      await t.see(".right h2", t.clip("video").name);
      await t.key("Right"); await t.key("Right");
      await t.until("the playhead in the second window", async () => (await o.frame()) === 26);
      const n = t.project().clips.length;
      await o.key("S");
      await t.saved("the cut", (p) => p.clips.length > n);
      await t.until("a cut made in the second window", () => t.js((n) => document.querySelector(".pages").innerText.includes(`${n} clips`), t.project().clips.length));
      await o.key("Ctrl+Z");
      await t.saved("the cut to be undone", (p) => p.clips.length === n);
      if (w.problems.length) t.page.problems.push(...w.problems);
    } finally { await w.close(); }
    await t.see(".upper + .split, .lower .timeline");
  } },
  { name: "Phone and side pane", needs: START, run: async (t) => {
    try {
      for (const [w, h] of [[390, 844], [500, 900]]) {
        await t.page.size(w, h);
        await t.see(".editor.phone .tabbar");
        for (const n of await t.js(() => [...document.querySelectorAll(".tabbar button")].map((b) => b.innerText.trim()))) { await t.click(".tabbar button", n); await wait(150); await t.fits(`${n} at ${w} px`); }
        await t.click(".tabbar button", "Timeline"); await t.see(".sheet .timeline");
      }
      for (const w of [760, 1000]) { await t.page.size(w, 800); await t.see(".pages"); await wait(200); await t.fits(`The desk at ${w} px`); }
    } finally { await t.page.size(SIZE.width, SIZE.height); }
    await t.see(".pages");
  } },
  { name: "Every command runs", needs: START, run: async (t) => {
    const page = t.page, start = (await t.history()).done.length, done = new Set(), all = new Map(), noted = new Map();
    // Something of every kind to select, so that as many commands as possible are available.
    await t.key("Esc"); await t.seek(40); await t.key("M"); await t.key("Shift+Z");
    if (!t.clip("text")) { await t.key("T"); await t.saved("a title", (p) => p.clips.some((c) => c.kind === "text")); }
    const v = t.clip("video"), ids = { video: [v.id], sound: [t.clip("audio").id], title: [t.clip("text").id], "two videos": t.project().clips.filter((c) => c.kind === "video").slice(0, 2).map((c) => c.id) };
    const read = async () => { await t.search(); await t.see(".results button"); const l = await t.js(() => [...document.querySelectorAll(".results button")].map((b) => ({ menu: b.querySelector("small").innerText, label: b.querySelector("span").innerText, off: b.disabled }))); await t.key("Esc"); await t.gone(".dialog"); return l; };
    const choose = async (list) => { await t.key("Esc"); await t.key("Esc"); await t.key("Shift+Z"); for (const [i, id] of list.entries()) { if (i) { const p = await t.see(`[data-clip="${id}"]`); await page.js((id) => document.querySelector(`[data-clip="${id}"]`).dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, shiftKey: true, button: 0, pointerType: "mouse", clientX: 1 })), id); await page.js(() => window.dispatchEvent(new PointerEvent("pointerup"))); void p; } else await t.pick({ id }); } };
    /** Close whatever a command left open and go back to how it was. */
    const tidy = async (n) => {
      for (let i = 0; i < 6; i++) {
        const s = await t.js(() => ({ ask: !!document.querySelector(".dialog.small"), open: !!document.querySelector(".dialog, .menu"), home: !document.querySelector(".editor"), full: !!document.fullscreenElement, playing: !!document.querySelector('.transport button[aria-label="Pause"]'), inside: !!document.querySelector(".crumbs") }));
        if (s.home) { await page.js((id) => { location.hash = id; }, t.id); await t.see(".editor .timeline [data-clip]"); await t.see(".editor"); continue; }
        if (s.full) { await page.js(() => document.exitFullscreen()); continue; }
        if (s.ask) { await page.type("Check"); await t.key("Enter"); await wait(80); continue; }
        if (s.open) { await t.key("Esc"); await wait(60); continue; }
        if (s.inside) { await t.click(".crumbs button", "Main timeline"); await wait(60); continue; }
        if (s.playing) { await t.key("K"); await wait(60); continue; }
        break;
      }
      for (let w; (w = t.browser.opened()); ) { await until("the new window", () => w.js(() => !!document.querySelector(".solo")), 20); if (w.problems.length) page.problems.push(...w.problems); await w.close(); await wait(200); }
      page.dropChoosers();
      await t.calm(120);
      if (parts > 1) { await t.until("dialogs to close", async () => { if (!(await t.js(() => !!document.querySelector(".veil, .menu")))) return true; await t.key("Esc"); return false; }); await t.click(".pages [role=tab]", "Edit"); } // the command that goes back there may be in another share
      await t.back(n);
    };
    const [part, parts] = (arg("--part") ?? "1/1").split("/").map(Number), ours = (k) => [...k].reduce((n, x) => (n * 31 + x.charCodeAt(0)) >>> 0, 7) % parts === part - 1;
    const twice = /on or off|panel$|^Inspector$|Taller tracks|Safe areas|Loop playback|Curve editor|Follow agents|Record voice-over/;
    const pass = async (name, list) => {
      const n = (await t.history()).done.length, sel = async () => { if (await t.js((l) => l.some((id) => !document.querySelector(`[data-clip="${id}"]`)), list)) { await t.command("Edit page"); await t.key("Shift+Z"); } await choose(list); };
      await sel();
      const now = await read();
      for (const c of now) { const k = `${c.menu} ${c.label}`; if (ours(k) && !all.has(k)) all.set(k, c); }
      for (const c of now) {
        const k = `${c.menu} ${c.label}`;
        if (c.off || done.has(k) || !ours(k)) continue;
        done.add(k);
        const bad = page.problems.length;
        try {
          if ((await t.command(c.label, true)) === false) { done.delete(k); await t.gone(".dialog"); continue; }
          if (twice.test(c.label)) { if (c.label.startsWith("Record voice")) await t.see('[aria-label="Pause"]'); await wait(c.label.startsWith("Record voice") ? 1500 : 80); await t.command(c.label); }
          if (c.label.startsWith("Record voice")) { await t.saved("the recording on the timeline", (p) => p.clips.some((x) => /^Voice-over/.test(x.name)), 20); await t.saved("the recording to be prepared", (p) => p.assets.every((x) => x.status !== "processing"), 30); }
          await wait(60);
          const said = await t.js(() => { const n = document.querySelector(".notice.bad"), s = n?.innerText; n?.querySelector("button").click(); return s; });
          if (said) noted.set(c.label, said);
          await tidy(n);
          await sel();
          if (process.env.UI_TRACE) t.note(`${name}: ${k}${said ? ` (${said})` : ""}`);
        } catch (e) { throw new Error(`${k} (${name}): ${e.message}`); }
        const fresh = page.problems.slice(bad).filter((p) => p.kind !== "http" || p.status >= 500);
        if (fresh.length) throw new Error(`${k} (${name}): ${fresh[0].text}`);
      }
    };
    await pass("nothing selected", []);
    for (const [name, list] of Object.entries(ids)) await pass(name, list);
    // a nested clip, and the inside of it
    await choose(ids.title); await t.command("Nest into one clip…"); await t.until("the suggested name", () => t.js(() => document.querySelector(".dialog.small input")?.value)); await t.key("Enter");
    const nest = (await t.saved("a nested clip", (p) => p.clips.some((c) => c.nest))).clips.find((c) => c.nest);
    await pass("a nested clip", [nest.id]);
    await choose([nest.id]); await t.key("Enter"); await t.see(".crumbs"); await t.command("Back out of the nested clip"); await t.gone(".crumbs"); done.add("Clip Back out of the nested clip");
    const flat = (await t.history()).done.length;
    await choose(ids["two videos"]); await t.command("Make multicam from selected clips");
    const cam = (await t.saved("a multicam clip", (p) => p.clips.some((c) => c.angles))).clips.find((c) => c.angles);
    await t.seek(cam.start + 10); await pass("a multicam clip", [cam.id]); await t.back(flat);
    await t.saved("the clips to be back", (p) => !p.clips.some((c) => c.angles));
    // what is still missing: a group, a speed other than normal, keyframes, something copied, linked sound, a marked range
    await choose(ids["two videos"]); await t.key("Ctrl+G"); await t.key("I"); await t.command("Copy colour"); await t.command("Copy all settings");
    await t.saved("a group", (p) => p.clips.some((c) => c.groupId));
    await get(`/api/projects/${t.id}/ops`, { label: "Prepare", ops: [{ type: "range", in: 5, out: 50 }, { type: "updateMany", ids: [v.id], patch: { transition: "fade", keyframes: { scale: [{ f: 0, v: 1 }, { f: 10, v: 1.2 }] } } }, { type: "speed", id: v.id, speed: 1.25 }] }).catch(() => get(`/api/projects/${t.id}/ops`, { label: "Prepare", ops: [{ type: "range", in: 5, out: 50 }, { type: "updateMany", ids: [v.id], patch: { transition: "fade", keyframes: { scale: [{ f: 0, v: 1 }, { f: 10, v: 1.2 }] } } }] }));
    await get(`/api/projects/${t.id}/ops`, { label: "Prepare", ops: [{ type: "detachAudio", id: v.id }] });
    await pass("a prepared clip", [v.id]);
    const never = [...all.keys()].filter((k) => !done.has(k));
    t.note(`${done.size} of ${all.size} commands ran`);
    if (never.length) t.note(`Never available here: ${never.join("; ")}`);
    for (const [k, s] of noted) t.note(`${k} said: ${s.split("\n")[0]}`);
    yes("Most commands could not be reached", done.size > all.size * (parts > 1 ? 0.75 : 0.85));
    await t.key("Esc"); await t.command("Edit page"); await t.back(start);
  }, allow: /^4\d\d / },
  { name: "Export a video", needs: START, run: async (t) => {
    await t.key("Ctrl+E");
    await t.see(".deliver .go .primary");
    const set = async (label, value) => { const s = await t.js((l, v) => { const e = [...document.querySelectorAll(".deliver .field")].find((f) => f.querySelector("span").innerText === l).querySelector("select"); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(e, v); e.dispatchEvent(new Event("change", { bubbles: true })); return e.value; }, label, value); same(label, s, value); };
    await set("Size", "0.25"); await set("Quality", "draft"); await wait(300);
    await t.click(".deliver .go .primary", "Export");
    const name = await t.until("the export to finish", () => t.js(() => { const bad = document.querySelector(".job .bad"); if (bad) return "!" + bad.innerText; return document.querySelector('.job a[href$=".mp4"]')?.innerText; }), 180);
    yes(`The export failed: ${name}`, !name.startsWith("!"));
    const p = t.project(), full = path.join(file("projects"), readdirSync(file("projects")).find((f) => f.endsWith(t.id)), "exports", name);
    const [w, long] = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width:format=duration", "-of", "csv=p=0", full]).toString().trim().split(/\s+/).map(Number), end = Math.max(...p.clips.map((c) => c.start + c.duration)) / p.fps;
    same("The width", w, 270);
    yes(`The export is ${long} s long, the timeline ${end.toFixed(2)} s`, Math.abs(long - end) < 0.2);
    await t.click(".pages [role=tab]", "Edit");
  } },
  { name: "13 layers play smoothly", only: "firefox", run: async (t) => {
    const p = await (await get("/api/projects", { name: "Layers", width: 1920, height: 1080, fps: 30 })).json(), a = await (await fetch(`${U}/api/projects/${p.id}/import?name=wide.mp4`, { method: "POST", body: readFileSync(file("layer.mp4")) })).json();
    await get("/api/settings", { asked: true });
    t.id = p.id;
    await t.saved("the footage", (q) => q.assets[0]?.status === "ready" && q.assets[0].mini, 60);
    const more = 13 - t.project().tracks.filter((x) => x.kind === "visual").length;
    await get(`/api/projects/${p.id}/ops`, { label: "Tracks", ops: Array.from({ length: Math.max(0, more) }, () => ({ type: "addTrack", kind: "visual" })) });
    const tracks = (await t.saved("13 tracks", (q) => q.tracks.filter((x) => x.kind === "visual").length >= 13)).tracks.filter((x) => x.kind === "visual").slice(0, 13);
    await get(`/api/projects/${p.id}/ops`, { label: "Layers", ops: tracks.map((x, i) => ({ type: "add", clip: { kind: "video", assetId: a.id, trackId: x.id, start: 0, duration: 240, ...(i ? { scale: 0.24, x: -720 + ((i - 1) % 4) * 480, y: -340 + Math.floor((i - 1) / 4) * 340 } : {}) } })) });
    await t.page.goto(`${U}/#${p.id}`);
    await t.see(".timeline [data-clip]");
    same("Layers", await t.js(() => document.querySelectorAll("[data-clip]").length), 13);
    await t.until("the smooth preview", () => t.js(() => { const v = document.querySelector("video.film"); return /\/cache\//.test(v?.src ?? "") && v.readyState >= 3 && !document.querySelector(".clock em"); }), 240);
    await wait(1500);
    await t.js(() => { const v = document.querySelector("video.film"), m = (window.film = { n: 0, from: 0, to: 0, gaps: 0, pressed: performance.now() }); let last = 0; const f = (now) => { if (!v.paused) {  m.from ||= now; m.to = now; m.n++; if (last && now - last > 70) m.gaps++; last = now; } v.requestVideoFrameCallback(f); }; if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(f); m.q = v.getVideoPlaybackQuality().totalVideoFrames; });
    await t.click('.transport button[aria-label="Play"]');
    await wait(6000);
    const m = await t.js(() => { const v = document.querySelector("video.film"), q = v.getVideoPlaybackQuality(); return { ...window.film, playing: !v.paused, shown: q.totalVideoFrames - window.film.q, dropped: q.droppedVideoFrames, at: v.currentTime }; });
    await t.key("Space");
    yes("The finished film is not what plays", m.playing);
    // The browser's own count of frames shown. Its per-frame callback skips some, so that number is only a second opinion.
    const fps = (m.shown - m.dropped) / m.at, calls = ((m.n - 1) * 1000) / (m.to - m.from);
    t.note(`${fps.toFixed(1)} frames a second (${m.dropped} dropped, ${m.gaps} pauses, ${calls.toFixed(1)} frame callbacks a second), first frame ${Math.round(m.from - m.pressed)} ms after the click`);
    yes(`The film ran ${m.at.toFixed(1)} s in 6 s`, m.at > 5.6);
    yes(`Only ${fps.toFixed(1)} frames a second`, fps > 27);
  } },
];
const SIZE = { width: 1500, height: 950 };

if (has("--list")) { for (const s of STEPS) console.log(`  ${s.name}${s.only ? ` (${s.only} only)` : ""}`); rmSync(dir, { recursive: true, force: true }); process.exit(0); }
const wanted = arg("--only")?.toLowerCase().split(",").map((x) => x.trim()).filter(Boolean), chosen = new Set();
const want = (s) => { for (const n of s.needs ?? []) want(STEPS.find((x) => x.name === n)); chosen.add(s); };
for (const s of STEPS) if (!wanted || wanted.some((w) => s.name.toLowerCase().includes(w))) want(s);
if (!chosen.size) { console.error("  No step has that name. --list shows them."); process.exit(1); }

let code = 0, server, browser, said = "";
const began = Date.now();
try {
  ff("-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=4", "-f", "lavfi", "-i", "sine=f=330:d=4", "-pix_fmt", "yuv420p", "-c:a", "aac", file("wide.mp4"));
  ff("-f", "lavfi", "-i", "smptebars=s=640x360:r=30:d=3", "-f", "lavfi", "-i", "sine=f=440:d=3", "-pix_fmt", "yuv420p", "-c:a", "aac", file("second.mp4"));
  ff("-f", "lavfi", "-i", "sine=f=220:d=9", "-af", "volume=0.3", "-c:a", "aac", file("music.m4a"));
  ff("-f", "lavfi", "-i", "gradients=s=640x640:d=0.1", "-frames:v", "1", file("picture.png"));
  ff("-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=9", "-pix_fmt", "yuv420p", file("layer.mp4"));
  writeFileSync(file("warm.cube"), "TITLE \"Warm\"\nLUT_3D_SIZE 2\n0 0 0\n1 .1 0\n.1 .9 0\n1 1 0\n0 0 .8\n1 0 .8\n0 1 .8\n1 1 .8\n");
  writeFileSync(file("words.srt"), "1\n00:00:00,200 --> 00:00:01,600\nThis is a small test\n\n2\n00:00:01,800 --> 00:00:03,600\nwith words to read\n");
  writeFileSync(file("settings.json"), JSON.stringify({ light: "off" })); // small computers would only show finished film; here every computer has to do the same
  const nowhere = file("not-here"); // no AI, no Python: the same on every computer
  server = spawn(process.execPath, ["--import", pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href, path.join(root, "server", "index.ts")], { env: { ...process.env, PORT, EDITOR_OPEN: "", EDITOR_PROJECTS: file("projects"), EDITOR_LIBRARY: file("library"), EDITOR_SETTINGS: file("settings.json"), EDITOR_PERSON_MODEL: nowhere, EDITOR_PYTHON: nowhere, CLAUDE_BIN: nowhere, CODEX_BIN: nowhere, OPENCODE_BIN: nowhere }, stdio: ["ignore", "pipe", "pipe"] });
  for (const s of [server.stdout, server.stderr]) s.on("data", (d) => { said = (said + d).slice(-8000); });
  await until("the editor starts", async () => { if (server.exitCode !== null) return true; return (await get("/api/projects")).ok; }, 180);
  if (server.exitCode !== null) throw new Error(`The editor stopped: ${said}`);
  const { bin, open } = await find(arg("--browser"));
  browser = await open(bin, { ...SIZE, profile: file("profile") });
  console.log(`\n  ${browser.name}, ${SIZE.width}x${SIZE.height}\n`);
  const t = kit(browser.page, browser), broken = new Set();
  for (const s of STEPS) {
    if (!chosen.has(s) || (s.only && s.only !== browser.family)) continue;
    const lost = s.needs?.find((n) => broken.has(n));
    if (lost) { broken.add(s.name); console.log(`  skip    ${s.name} (needs: ${lost})`); continue; }
    const t0 = Date.now(), from = t.page.problems.length;
    try {
      await s.run(t);
      await wait(100);
      const bad = t.page.problems.slice(from).filter((p) => !(p.kind === "http" && s.allow?.test(p.text)));
      if (bad.length) throw new Error(`The page reported: ${bad.slice(0, 4).map((p) => p.text).join("\n          ")}`);
      console.log(`  ok      ${s.name}  ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    } catch (e) {
      code = 1; broken.add(s.name);
      const shot = path.join(process.env.UI_SHOTS ?? tmpdir(), `ui-${s.name.replace(/\W+/g, "-").toLowerCase()}.png`);
      const pic = await t.page.shot(shot).then(() => shot, () => null), tell = t.page.problems.slice(from).map((p) => p.text).filter((x) => !e.message.includes(x)).slice(0, 4);
      console.error(`  FAILED  ${s.name}\n          ${e.message}${tell.length ? `\n          The page also reported: ${tell.join("\n          ")}` : ""}${pic ? `\n          Picture: ${pic}` : ""}`);
      // leave no dialog, menu or odd size behind for the next step
      await Promise.race([(async () => { await t.page.size(SIZE.width, SIZE.height); for (let i = 0; i < 3; i++) await t.key("Esc"); await t.js(() => [...document.querySelectorAll(".pages [role=tab]")].find((b) => b.innerText === "Edit")?.click()); })().catch(() => {}), wait(5000)]);
    }
  }
} catch (e) { console.error("  FAILED  " + e.message); code = 1; }
if (code && said) console.error("\n  The server said last:\n" + said.trim().split("\n").slice(-12).map((l) => "    " + l).join("\n"));
await browser?.close().catch(() => {});
if (server?.pid) if (process.platform === "win32") try { execFileSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { stdio: "ignore" }); } catch { /* already gone */ } else server.kill();
await wait(1000);
if (has("--keep")) console.log(`  Kept: ${dir}`); else try { rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 500 }); } catch { /* the system still holds a file; it is in the temporary folder */ }
console.log(`\n  ${code ? "Something is wrong" : "All steps passed"}, ${Math.round((Date.now() - began) / 1000)} s\n`);
process.exit(code);
