// Proves that a finished package works: starts the installed copy the way a person would, makes a video with it,
// opens it a second time, and stops it.   node installer/check.mjs <command> [arguments of the command]
//   --keep-running   leave it on, to check what an update or a removal does to a running copy
// It uses the real folders of this user, so it only runs on a build machine, or with PVE_HOME and PVE_DATA set to somewhere else.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

const args = process.argv.slice(2), keep = args[0] === "--keep-running" && !!args.shift(), win = process.platform === "win32", mac = process.platform === "darwin", wait = (ms) => new Promise((r) => setTimeout(r, ms));
if (!process.env.CI && !(process.env.PVE_HOME && process.env.PVE_DATA)) { console.error("  Set PVE_HOME and PVE_DATA to empty folders first, or it would use your real projects."); process.exit(1); }
const home = process.env.PVE_HOME ?? path.join(homedir(), "PromptVideoEditor"), data = process.env.PVE_DATA ?? (win ? path.join(process.env.LOCALAPPDATA, "PromptVideoEditor") : mac ? path.join(homedir(), "Library", "Application Support", "PromptVideoEditor") : path.join(homedir(), ".local", "share", "prompt-video-editor"));
const running = () => { try { return JSON.parse(readFileSync(path.join(data, "running.json"), "utf8")); } catch { return null; } };
const ask = async () => { const r = running(); return r && fetch(`http://127.0.0.1:${r.control}/state`, { method: "POST", headers: { "x-token": r.token }, signal: AbortSignal.timeout(3000) }).then((x) => x.json(), () => null); };
const until = async (what, f, s) => { for (const end = Date.now() + s * 1000; Date.now() < end; await wait(300)) { const x = await f(); if (x) return x; } throw new Error("Timed out: " + what); };
const go = (more = []) => { const c = spawn(args[0], [...args.slice(1), ...more], { stdio: "ignore", detached: !win }); c.on("error", (e) => { console.error("  " + e.message); }); c.unref(); return c; };
const step = (s) => console.log(`  ok  ${s}`);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };

try {
  const t0 = Date.now();
  go();
  const r = await until("the installed copy starts", async () => { const x = await ask(); if (x?.state === "failed") throw new Error(x.wrong); return x?.state === "ready" && x; }, 180), pid = running().pid;
  step(`It starts without a terminal, ready after ${((Date.now() - t0) / 1000).toFixed(1)} s at ${r.url}`);
  execFileSync(process.execPath, [path.join(import.meta.dirname, "..", "scripts", "smoke.mjs"), "--url", r.url, "--projects", path.join(home, "projects")], { stdio: "inherit", timeout: 600_000 });
  const own = readdirSync(path.join(home, "projects")).length;
  step(`Its ${own} project${own > 1 ? "s are" : " is"} in ${home}`);
  go();
  await wait(6000);
  if (running()?.pid !== pid) throw new Error("Starting it again made a second copy");
  step("Starting it again shows the same copy");
  if (!keep) {
    // the same request the Quit of the icon, the Dock and the menu make
    const q = running();
    await fetch(`http://127.0.0.1:${q.control}/quit`, { method: "POST", headers: { "x-token": q.token } });
    await until("it stops", () => !alive(pid) && !existsSync(path.join(data, "running.json")), 20);
    step("It quits when asked");
  }
} catch (e) {
  console.error("  FAILED  " + e.message);
  const log = path.join(data, "editor.log");
  if (existsSync(log)) console.error(readFileSync(log, "utf8").trim().split("\n").slice(-25).map((l) => "    " + l).join("\n"));
  process.exit(1);
}
process.exit(0);
