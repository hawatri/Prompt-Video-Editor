// Starts an installed copy of the editor without a terminal: finds the folders, starts the server, opens the browser
// when it is ready, and uses the copy that is already running if there is one. The Windows tray program, the Mac app
// and the Linux starter all run this file with the Node.js that came with them.
//   (nothing)   start, or show the running copy     --quit    stop it, everything saved
//   --folder    open the folder with the projects   --setup   install speech recognition and cut-outs, in a terminal
import { randomBytes } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import net from "node:net";
import { homedir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const win = process.platform === "win32", mac = process.platform === "darwin", has = (f) => process.argv.includes(f), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const APP = path.resolve(import.meta.dirname, ".."), BIN = path.join(APP, "..", "bin");
// The person's work, in plain sight. Not in Documents: that is often copied to a cloud, and video projects are far too big for it.
const HOME = process.env.PVE_HOME ?? path.join(homedir(), "PromptVideoEditor");
// Settings (with keys in them), what the editor made for itself, the log. Never inside the program's own folder, so updates cannot touch it.
const DATA = process.env.PVE_DATA ?? (win ? path.join(process.env.LOCALAPPDATA ?? path.join(homedir(), "AppData", "Local"), "PromptVideoEditor") : mac ? path.join(homedir(), "Library", "Application Support", "PromptVideoEditor") : path.join(process.env.XDG_DATA_HOME ?? path.join(homedir(), ".local", "share"), "prompt-video-editor"));
const RUNNING = path.join(DATA, "running.json"), LOG = path.join(DATA, "editor.log"), VENV = path.join(DATA, "venv");
const HOW = win ? "Right-click the editor’s icon next to the clock and choose “Set up speech and cut-outs”." : mac ? "Open “Set up speech and cut-outs” from the disk image or the app’s Resources folder." : "Run “prompt-video-editor --setup” in the editor’s folder.";

const show = (what) => { if (process.env.PVE_NO_OPEN) return; const [c, a] = win ? ["explorer.exe", [what]] : mac ? ["open", [what]] : ["xdg-open", [what]]; spawn(c, a, { detached: true, stdio: "ignore" }).on("error", () => {}).unref(); };
/** One line for the program that started this one. */
const real = process.stdout.write.bind(process.stdout);
process.stdout.on("error", () => {}); process.stderr.on("error", () => {});
const tell = (s) => real(s + "\n");
const other = () => { try { return JSON.parse(readFileSync(RUNNING, "utf8")); } catch { return null; } };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
const talk = async (r, what) => { try { const x = await fetch(`http://127.0.0.1:${r.control}/${what}`, { method: "POST", headers: { "x-token": r.token }, signal: AbortSignal.timeout(3000) }); return x.ok ? await x.json() : null; } catch { return null; } };

if (has("--quit")) {
  const r = other(), said = r && (await talk(r, "quit"));
  if (said) for (const end = Date.now() + 15000; Date.now() < end && alive(r.pid); ) await wait(150);
  // Files stay locked while a program runs. After 15 seconds an update must be able to go on, and the project was saved long ago.
  if (said && alive(r.pid)) try { process.kill(r.pid, "SIGKILL"); } catch { /* just gone */ }
  if (said && win) await wait(1000); // programs it had started let go of their files
  if (r && (said || !alive(r.pid))) rmSync(RUNNING, { force: true });
  tell(said ? "@stopped" : "@not running");
} else if (has("--folder")) { mkdirSync(path.join(HOME, "projects"), { recursive: true }); show(HOME); }
else if (has("--setup")) {
  mkdirSync(DATA, { recursive: true });
  const r = spawnSync(process.execPath, [path.join(APP, "setup.mjs"), "--speech"], { stdio: "inherit", cwd: DATA, env: { ...process.env, EDITOR_VENV: VENV } });
  process.exitCode = r.status ?? 1;
} else await start();

async function start() {
  mkdirSync(DATA, { recursive: true });
  let state = "starting", url = "", wrong = "";
  const token = randomBytes(18).toString("hex"), mine = { pid: process.pid, token, control: 0 };
  const control = createServer((q, s) => {
    if (q.method !== "POST" || q.headers["x-token"] !== token) return void s.writeHead(403).end();
    s.setHeader("Content-Type", "application/json");
    s.end(JSON.stringify({ state, url, wrong }));
    if (q.url === "/quit") setTimeout(() => (process.listenerCount("SIGTERM") ? process.emit("SIGTERM") : process.exit(0)), 50);
  });
  await new Promise((ok) => control.listen(0, "127.0.0.1", ok));
  mine.control = control.address().port;

  // Only one copy: the first to write the file runs, everybody else shows that one.
  for (let tries = 0; ; tries++) {
    try { writeFileSync(RUNNING, JSON.stringify(mine), { flag: "wx", mode: 0o600 }); break; } catch (e) { if (e.code !== "EEXIST") return fail(`The folder ${DATA} cannot be written: ${e.message}`); }
    const r = other();
    let x = r && (await talk(r, "state"));
    if (x) {
      for (const end = Date.now() + 180_000; x?.state === "starting" && Date.now() < end; x = await talk(r, "state")) await wait(400);
      if (x?.state === "ready") { show(x.url); tell(`@already ${x.url}`); return process.exit(0); }
    }
    if (tries > 1) rmSync(RUNNING, { force: true }); else await wait(400); // left behind by a crash, or half written this very moment
    if (tries > 8) return fail("Another copy of the editor is stuck. Restart the computer and try again.");
  }
  process.on("exit", () => { if (other()?.token === token) rmSync(RUNNING, { force: true }); });

  if (existsSync(LOG)) try { renameSync(LOG, LOG + ".old"); } catch { /* open in another program */ }
  const log = createWriteStream(LOG, { flags: "a" });
  log.on("error", () => {});
  let last = "";
  process.stdout.write = process.stderr.write = (s, a, b) => { last = (last + s).slice(-1500); log.write(s, typeof a === "string" ? a : undefined); (typeof a === "function" ? a : b)?.(); return true; };
  const broke = (e) => { if (state === "ready") return console.error(e); fail(String(e?.message ?? e)); };
  process.on("uncaughtException", broke); process.on("unhandledRejection", broke);
  process.on("exit", (c) => { if (state === "starting" && !wrong) tell(`@failed ${(last.trim().split("\n").at(-1) || `code ${c}`).slice(0, 300)}`); });

  try {
    const free = (p) => new Promise((ok) => { const s = net.createServer().once("error", () => ok(false)).once("listening", () => s.close(() => ok(true))); s.listen(p, "127.0.0.1"); });
    let port = Number(process.env.PORT) || 4310;
    if (!process.env.PORT) while (!(await free(port)) && port < 4330) port++;
    for (const d of ["projects", "library"]) mkdirSync(path.join(HOME, d), { recursive: true });
    // Remotion keeps the browser it draws with under the folder it is started in. One that was packed with the program is used first.
    const packed = existsSync(path.join(APP, "node_modules", ".remotion")), place = path.join(DATA, "browser");
    if (!packed) { mkdirSync(place, { recursive: true }); writeFileSync(path.join(place, "package.json"), '{ "private": true }\n'); }
    process.chdir(packed ? APP : place);
    const node = path.dirname(process.execPath);
    Object.assign(process.env, {
      PORT: String(port), EDITOR_OPEN: "", EDITOR_BUILT: "1", EDITOR_CACHE: path.join(DATA, "cache"), EDITOR_VENV: VENV, EDITOR_SETUP: HOW,
      EDITOR_PROJECTS: path.join(HOME, "projects"), EDITOR_LIBRARY: path.join(HOME, "library"), EDITOR_SETTINGS: path.join(DATA, "settings.json"),
      PATH: [BIN, ...paths(), node].join(path.delimiter),
    });
    const { register } = await import("tsx/esm/api");
    register();
    await import(pathToFileURL(path.join(APP, "server", "index.ts")).href);
    url = `http://localhost:${port}`;
    for (const end = Date.now() + 120_000; ; await wait(200)) { if ((await fetch(url + "/api/projects").catch(() => null))?.ok) break; if (Date.now() > end) throw new Error("The editor did not answer within two minutes"); }
    state = "ready";
    tell(`@ready ${url}`);
    show(url);
    if (!packed) {
      const { ensureBrowser } = await import("@remotion/renderer");
      await ensureBrowser({ logLevel: "error", onBrowserDownload: () => { console.log("Fetching the small browser that draws previews and exports (once)"); return { version: null, onProgress: () => {} }; } }).then(() => console.log("The drawing browser is ready"), (e) => console.error("The drawing browser could not be fetched; the editor tries again when it needs it:", e.message));
    }
  } catch (e) { fail(String(e?.message ?? e)); }

  function fail(why) {
    wrong = why; state = "failed";
    tell(`@failed ${why.replace(/\s+/g, " ").slice(0, 400)}`);
    const text = `PromptVideoEditor could not start. ${why.slice(0, 300)}`;
    if (!process.env.PVE_NO_OPEN) {
      if (mac) spawnSync("osascript", ["-e", "on run a", "-e", "display alert (item 1 of a)", "-e", "end run", text], { timeout: 60000 });
      else if (!win && !spawnSync("zenity", ["--error", "--text", text], { timeout: 60000 }).pid) spawnSync("notify-send", ["PromptVideoEditor", text]);
    }
    process.exit(1);
  }
}

/** Programs started from a menu get a shorter PATH than a terminal has, and then Claude Code and the others are not found. */
function paths() {
  const now = (process.env.PATH ?? "").split(path.delimiter);
  if (win) return now;
  const said = spawnSync(process.env.SHELL || "/bin/sh", ["-ilc", 'printf "@@%s@@" "$PATH"'], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] }).stdout;
  return [...new Set([...(/@@(.*)@@/s.exec(said ?? "")?.[1].split(":") ?? []), ...now, ...["/opt/homebrew/bin", "/usr/local/bin", path.join(homedir(), ".local", "bin")]])].filter(Boolean);
}
