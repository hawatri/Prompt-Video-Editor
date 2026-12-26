// Takes the pictures of the README and the landing page again, from a throwaway project made of the bundled artwork.
//   node scripts/pictures.mjs [--only point,colour]      they go to docs/images
// Nothing of yours is touched and no AI is used: where an agent is needed, a small stand-in answers.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { find } from "./browsers.mjs";

const root = path.join(import.meta.dirname, ".."), dir = mkdtempSync(path.join(tmpdir(), "pve-pictures-")), out = path.join(root, "docs", "images"), PORT = "4377", U = `http://localhost:${PORT}`, wait = (ms) => new Promise((r) => setTimeout(r, ms));
const at = process.argv.indexOf("--only"), only = at > 0 ? process.argv[at + 1].split(",") : null, ff = (...a) => execFileSync("ffmpeg", ["-v", "error", "-y", ...a]), art = (n) => path.join(root, "skills/dreamy-landscape-explainer/pictures", n);
const post = async (u, body) => { const r = await fetch(U + "/api" + u, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`${u}: ${j.error}`); return j; };
const until = async (what, f, s = 40) => { for (const end = Date.now() + s * 1000; Date.now() < end; await wait(100)) { const x = await Promise.resolve(f()).catch(() => null); if (x) return x; } throw new Error("Timed out: " + what); };
const SHOWN = ["none", "glitch", "vhs", "crt", "film", "halftone", "dither", "duotone", "sketch", "bloom", "edges", "heat", "rain", "underwater", "rays", "stained", "comic", "gameboy", "ledwall", "xray"];
const W = 1600, H = 900;
mkdirSync(out, { recursive: true });

/* the footage: slow moves over painted landscapes */
const CLIPS = [["Sunrise valley", "cream-valley.jpg", "z='1+0.0009*on'"], ["Flower hill", "mailbox-hill.jpg", "z='1.12-0.0007*on'"], ["Peach clouds", "peach-valley.jpg", "z='1.1':x='on*0.5'"], ["Door at dusk", "door-dusk.jpg", "z='1+0.0008*on'"]];
await Promise.all(CLIPS.map(([n, f, z]) => new Promise((ok, no) => { const c = spawn("ffmpeg", ["-v", "error", "-y", "-i", art(f), "-vf", `scale=2880:-2,zoompan=${z}:d=150:s=1920x1080:fps=30`, "-t", "5", "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p", path.join(dir, n + ".mp4")]); c.on("exit", (x) => (x ? no(new Error("ffmpeg")) : ok())); })));

const server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { cwd: root, stdio: "ignore", windowsHide: true, env: { ...process.env, PORT, EDITOR_PROJECTS: path.join(dir, "projects"), EDITOR_LIBRARY: path.join(dir, "library"), EDITOR_SETTINGS: path.join(dir, "settings.json") } });
let browser, code = 0;
const answers = []; // what the stand-in does, one list of tool calls for each request
const ai = http.createServer((q, r) => { let b = ""; q.on("data", (d) => (b += d)).on("end", () => { if (q.method === "GET") return r.end('{"data":[{"id":"stand-in"}]}'); const last = JSON.parse(b).messages.at(-1), say = (delta, end) => r.write(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: end ?? null }] })}\n\n`), todo = last.role === "user" ? answers.shift() : null; r.writeHead(200, { "Content-Type": "text/event-stream" }); if (todo) say({ tool_calls: todo.map(([summary, edits], index) => ({ index, id: "c" + index, function: { name: "edit_timeline", arguments: JSON.stringify({ summary, edits }) } })) }, "tool_calls"); else say({ content: "Three changes, each one on its own. Tick what you like." }, "stop"); r.end("data: [DONE]\n\n"); }); });
try {
  await until("the editor", () => fetch(U + "/api/projects").then((r) => r.ok));
  await new Promise((ok) => ai.listen(0, "127.0.0.1", ok));
  await post("/settings", { asked: true });
  const { id } = await post("/projects", { name: "Dream valley", width: 1920, height: 1080, fps: 30 }), files = {};
  const bring = async (f, name) => { const r = await fetch(`${U}/api/projects/${id}/import?name=${encodeURIComponent(name)}`, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: readFileSync(f) }); files[name.split(".")[0]] = (await r.json()).id; };
  for (const [n] of CLIPS) await bring(path.join(dir, n + ".mp4"), n + ".mp4");
  await bring(path.join(root, "skills/kit/music/bed-calm.m4a"), "Calm music.m4a");
  const ws = new WebSocket(`${U.replace("http", "ws")}/ws?project=${id}`); let p; ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.type === "project") p = m.project; };
  await until("the media", () => p?.assets.length === 5 && p.assets.every((a) => a.status !== "processing"));
  const G = await (await fetch(U + "/api/elements")).json(), graphic = (name, start, duration, more = {}) => { const e = G.find((x) => x.name === name); return { type: "add", clip: { kind: "motion", name, code: e.code, text: e.text, color: e.color, accent: e.accent, start, duration, trackId: "V3", ...more } }; }, ops = (l, label) => post(`/projects/${id}/ops`, { ops: l, label });
  await ops([...CLIPS.map(([n], i) => ({ type: "add", clip: { id: "s" + i, kind: "video", name: n, assetId: files[n], srcIn: 0.4, start: i * 105, duration: 105, trackId: "V1", ...(i ? { transition: "dissolve", transitionFrames: 15 } : {}) } })),
    { type: "add", clip: { id: "music", kind: "audio", assetId: files["Calm music"], start: 0, duration: 420, trackId: "A2", volume: 0.6, fadeOut: 40 } },
    { type: "add", clip: { id: "title", kind: "text", text: "Dream valley", font: "Playfair Display", fontSize: 190, start: 12, duration: 85, trackId: "V3", animation: "blur", y: -60 } },
    graphic("Mask reveal name", 120, 75, { id: "name", text: "Flower hill" }), graphic("Line callout", 225, 75, { text: "Peach clouds" }), graphic("Glass name card", 330, 80, { text: "Door at dusk" })], "First cut");

  const { bin, open: start } = await find(); process.chdir(root);
  browser = await start(bin, { width: W, height: H, profile: path.join(dir, "profile") });
  const page = browser.page;
  const js = (f, ...a) => page.js(f, ...a), box = (sel, text) => js((s, t) => { const e = [...document.querySelectorAll(s)].find((x) => { const r = x.getBoundingClientRect(); return r.width && (!t || x.innerText.trim().startsWith(t) || x.getAttribute("aria-label") === t); }); if (!e) return null; e.scrollIntoView({ block: "nearest" }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, l: r.left, t: r.top, w: r.width, h: r.height }; }, sel, text);
  const see = (sel, text) => until(text ?? sel, () => box(sel, text), 25), click = async (sel, text) => { const b = await see(sel, text); await page.move(b.x, b.y); await page.down(); await page.up(); await wait(150); };
  const open = async () => { await page.goto("about:blank"); await page.goto(`${U}/#${id}`); await see(".editor .timeline [data-clip]"); await wait(1200); await page.key("Shift+Z"); };
  const seek = async (f) => { const b = await js((n) => { const c = document.querySelector('[data-clip="s0"]').getBoundingClientRect(), r = document.querySelector(".ruler").getBoundingClientRect(); return { x: c.left + ((n + 0.3) * c.width) / 105, y: r.top + 12 }; }, f); await page.move(b.x, b.y); await page.down(); await page.up(); await wait(700); };
  const pick = async (c) => { const b = await see(`[data-clip="${c}"]`); await page.move(b.l + Math.min(30, b.w / 2), b.t + b.h * 0.62); await page.down(); await page.up(); await wait(350); };
  const save = async (name, clip) => { await page.move(W - 3, H / 2); await wait(500); const png = path.join(dir, name + ".png"); await page.shot(png); ff("-i", png, ...(clip ? ["-vf", `crop=${clip}`] : []), "-q:v", "3", path.join(out, name + ".jpg")); console.log("  ok  " + name); };
  const drag = async (l) => { await page.move(...l[0]); await page.down(); for (const q of l.slice(1)) { await page.move(...q); await wait(12); } await page.up(); await wait(250); };
  const STEPS = {
    editor: async () => { await open(); await pick("title"); await seek(60); await save("editor"); },
    point: async () => {
      await open(); await seek(155); const s = await see(".hit"), ring = (cx, cy, rx, ry) => Array.from({ length: 30 }, (_, i) => { const a = (i / 28) * Math.PI * 2 - 2; return [s.l + s.w * (cx + rx * Math.cos(a)), s.t + s.h * (cy + ry * Math.sin(a))]; });
      for (const [r, t] of [[ring(0.455, 0.64, 0.07, 0.15), "Zoom in slowly on the flowers"], [ring(0.17, 0.16, 0.11, 0.1), "Make the sky a little warmer"]]) { await click(".ptools button", "Point"); await drag(r); await see(".dialog.small input"); await page.type(t); await page.key("Enter"); await until("the mark", () => p.marks?.some((m) => m.text === t)); await wait(300); }
      await page.key("Esc"); await see(".changes li"); await save("point"); await ops([{ type: "unmark", ids: p.marks.map((m) => m.id) }], "Clear");
    },
    colour: async () => {
      await ops([{ type: "update", id: "s2", patch: { curves: { m: [[0, 0.03], [0.3, 0.27], [0.72, 0.77], [1, 0.98]], b: [[0, 0.05], [0.5, 0.48], [1, 0.94]] }, hsl: { green: [-0.1, 0.1, 0.04], blue: [-0.05, 0.08, 0] } } }], "Grade");
      await open(); await pick("s2"); await seek(262); await click(".pages [role=tab]", "Colour"); await wait(900); await save("colour");
    },
    graphics: async () => { await ops([{ type: "delete", ids: ["name"] }, graphic("Poll result", 120, 75, { id: "poll", text: "Sea or hills?", params: { one: "Sea", two: "Hills", share: 38 } })], "A poll"); await open(); await click("[role=tab]", "Titles"); await until("the graphics", () => box(".elements button, .tiles button, .grid button")); await pick("poll"); await seek(170); await click(".right [role=tab]", "Settings"); await wait(2500); await save("graphics"); },
    plan: async () => { await ops([["Wide shot of the valley at sunrise", "s0", 3.5, "It starts with a place you have only dreamed of."], ["The red mailbox, slowly closer", "s1", 3.5, "Somebody left a letter here."], ["Clouds pass, no people", "s2", 3, ""], ["The door opens", undefined, 4, "And it is for you."]].map(([note, clip, seconds, say], i) => ({ type: "shot", id: "b" + i, patch: { note, seconds, say: say || undefined, assetId: i < 3 ? files[CLIPS[i][0]] : undefined, clip } })), "Plan"); await open(); await seek(20); await click("[role=tab]", "Plan"); await save("plan"); },
    board: async () => {
      const f = (n) => files[n], c = (id, patch) => ({ type: "card", id, patch });
      await ops([c("h1", { kind: "title", text: "Dream valley", x: 0, y: 0, w: 420, h: 60 }), c("n1", { text: "Starts with the wide valley. Nobody in it.", x: 0, y: 90, w: 230, h: 130 }), c("m1", { kind: "media", assetId: f("Sunrise valley"), x: 290, y: 90, w: 300, h: 169 }), c("n2", { text: "A letter arrives. Slowly closer to the red mailbox.", x: 0, y: 310, w: 230, h: 130, color: "#ff9ccf" }), c("m2", { kind: "media", assetId: f("Flower hill"), x: 290, y: 310, w: 300, h: 169 }), c("m3", { kind: "media", assetId: f("Peach clouds"), x: 680, y: 90, w: 300, h: 169 }), c("m4", { kind: "media", assetId: f("Door at dusk"), x: 680, y: 310, w: 300, h: 169 }), c("n3", { text: "Music: calm, no singing", x: 290, y: 530, w: 230, h: 84, color: "#7cc7ff" }), c("s1", { kind: "media", assetId: f("Calm music"), x: 560, y: 530, w: 280, h: 84 }), c("n1", { to: ["m1"] }), c("n2", { to: ["m2"] }), c("m1", { to: ["m3"] }), c("m2", { to: ["m4"] }), c("n3", { to: ["s1"] })], "Board");
      await open(); await click(".pages [role=tab]", "Board"); await see(".card"); await click('.zoomer button[aria-label="Show everything"]'); await wait(1200); await save("board");
    },
    brand: async () => { await post("/brands", { name: "Dream valley", colors: { main: "#d9563a", second: "#f3c9a5", accent: "#ffd23f", text: "#fff8ee", back: "#2b2340" }, fonts: { title: "Playfair Display", body: "Inter" }, voice: "Warm and calm, short sentences", rules: "Never more than six words on screen" }); await open(); await page.key("Ctrl+K"); await page.type("Brand kits"); await page.key("Enter"); await see(".brands .brand"); await wait(500); await save("brand"); },
    effects: async () => {
      const fx = ["none", ...Object.keys((await import(pathToFileURL(path.join(root, "shared", "fx.ts")).href)).FX)].filter((k) => process.env.ALL_FX || SHOWN.includes(k)), q = await post("/projects", { name: "Effects", width: 960, height: 540, fps: 30 }), r = await fetch(`${U}/api/projects/${q.id}/import?name=hill.jpg`, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: readFileSync(art("mailbox-hill.jpg")) }), a = (await r.json()).id;
      await until("the picture", async () => { const l = await fetch(`${U}/api/projects/${q.id}/frame/0?w=200`); return l.ok; }); await wait(800);
      await post(`/projects/${q.id}/ops`, { label: "Effects", ops: fx.map((k, i) => ({ type: "add", clip: { kind: "image", assetId: a, start: i * 30, duration: 30, trackId: "V1", fx: k, color: "#2b2340", accent: "#ffb36b" } })) });
      for (let i = 0; i < fx.length; i += 4) await Promise.all(fx.slice(i, i + 4).map(async (_, j) => writeFileSync(path.join(dir, `fx${String(i + j).padStart(2, "0")}.jpg`), Buffer.from(await (await fetch(`${U}/api/projects/${q.id}/frame/${(i + j) * 30 + 14}?w=480`)).arrayBuffer()))));
      ff("-i", path.join(dir, "fx%02d.jpg"), "-vf", `scale=${process.env.ALL_FX ? "240:135,tile=9x6" : "320:180,tile=5x4"}:padding=6:color=0x161617`, "-frames:v", "1", "-q:v", "3", process.env.ALL_FX ?? path.join(out, "effects.jpg")); console.log("  ok  effects");
    },
    wall: async () => {
      const names = ["Bar chart", "Phone frame", "Chat messages", "3D bar chart", "Checklist", "Post card", "Code window", "Pie chart", "Slam headline", "Stars review", "Poll result", "Browser window", "3D shapes", "News strap", "Search bar", "Line graph"], q = await post("/projects", { name: "Graphics", width: 960, height: 960, fps: 30 }), bg = ["#26304a", "#4a2b3f", "#244236", "#3b2f22"];
      await post(`/projects/${q.id}/ops`, { label: "Graphics", ops: names.flatMap((n, i) => [{ type: "add", clip: { kind: "motion", name: "back", code: `const Graphic = () => <AbsoluteFill style={{ background: "linear-gradient(160deg, ${bg[(i + (i >> 2)) % 4]}, #17181c)" }} />;`, start: i * 90, duration: 90, trackId: "V1" } }, graphic(n, i * 90, 90)]) });
      for (let i = 0; i < names.length; i += 4) await Promise.all(names.slice(i, i + 4).map(async (_, j) => writeFileSync(path.join(dir, `gx${String(i + j).padStart(2, "0")}.jpg`), Buffer.from(await (await fetch(`${U}/api/projects/${q.id}/frame/${(i + j) * 90 + 60}?w=480`)).arrayBuffer()))));
      ff("-i", path.join(dir, "gx%02d.jpg"), "-vf", "scale=300:300,tile=8x2:padding=6:color=0x161617", "-frames:v", "1", "-q:v", "3", path.join(out, "graphics-wall.jpg")); console.log("  ok  graphics-wall");
    },
    // Every combination of three changes, drawn for real: the landing page lets visitors tick them.
    choices: async () => {
      const to = path.join(root, "site", "img"), light = { temperature: 0.55, saturation: 1.2, brightness: 1.06 }; mkdirSync(to, { recursive: true });
      const q = await post("/projects", { name: "Choices", width: 1280, height: 720, fps: 30 }), r = await fetch(`${U}/api/projects/${q.id}/import?name=hill.jpg`, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: readFileSync(art("mailbox-hill.jpg")) }), a = (await r.json()).id; await wait(1500);
      await post(`/projects/${q.id}/ops`, { label: "All", ops: Array.from({ length: 8 }, (_, i) => [{ type: "add", clip: { kind: "image", assetId: a, start: i * 60, duration: 60, trackId: "V1", ...(i & 1 ? light : {}), ...(i & 2 ? { scale: 1.7, x: 150, y: -40 } : {}) } }, { type: "add", clip: { kind: "text", text: i & 4 ? "Flower hill" : "flower hill", start: i * 60, duration: 60, trackId: "V3", animation: "none", ...(i & 4 ? { font: "Playfair Display", fontSize: 150, y: -190 } : { font: "Inter", fontSize: 40, textStyle: "plain", y: 280 }) } }]).flat() });
      await Promise.all(Array.from({ length: 8 }, async (_, i) => writeFileSync(path.join(to, `choice-${i}.jpg`), Buffer.from(await (await fetch(`${U}/api/projects/${q.id}/frame/${i * 60 + 30}?w=1280`)).arrayBuffer())))); console.log("  ok  choices");
    },
    proposal: async () => {
      await post("/settings", { engine: "api", provider: "custom", customBase: `http://127.0.0.1:${ai.address().port}/v1`, models: { api: "your-model", custom: "your-model" } });
      answers.push([["Warmer, softer light on the hill", [{ op: "set", id: "s1", temperature: 0.55, saturation: 1.25, brightness: 1.05 }]], ["Slow push in on the flowers", [{ op: "set", id: "s1", scale: 1.25 }]], ["Bigger, calmer opening title", [{ op: "set", id: "title", font_size: 230 }]]]);
      await open(); await seek(155); await click(".composer .check", "Show me the changes first"); await click(".composer textarea"); await page.type("Make the hill feel like a summer evening"); await page.key("Enter");
      await see(".proposal .primary", "Take over"); await click(".proposal li .icon"); await until("both pictures", () => js(() => { const l = [...document.querySelectorAll(".compare img")]; return l.length === 2 && l.every((i) => i.complete && i.naturalWidth); })); await wait(500); await js(() => document.querySelector(".proposal").scrollIntoView({ block: "center" })); await save("proposal");
    },
  };
  for (const [k, f] of Object.entries(STEPS)) if (!only || only.includes(k)) await f().catch((e) => { code = 1; console.log(`  FAILED  ${k}: ${e.message}`); return page.shot(path.join(tmpdir(), `picture-${k}.png`)).catch(() => {}); });
  ws.close();
} catch (e) { console.error(e); code = 1; }
await browser?.close?.().catch(() => {});
ai.close();
if (process.platform === "win32") try { execFileSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { stdio: "ignore" }); } catch { /* gone */ } else server.kill();
await wait(800); rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 400 });
process.exit(code);
