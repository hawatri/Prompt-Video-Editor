// Does it really work on this computer? Starts the editor on a spare port with a throwaway project,
// imports a clip, adds a title, checks a frame and exports a video. No AI is used.   npm run smoke
//   --url <address> --projects <folder>   check a copy that is already running (installer/check.mjs does)
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const arg = (n) => { const i = process.argv.indexOf(n); return i < 0 ? undefined : process.argv[i + 1]; };
const dir = mkdtempSync(path.join(tmpdir(), "pve-")), PORT = process.env.SMOKE_PORT ?? "4399", there = arg("--url"), U = there ?? `http://localhost:${PORT}`, projects = arg("--projects") ?? path.join(dir, "projects"), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const server = there ? null : spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env: { ...process.env, PORT, EDITOR_OPEN: "", EDITOR_PROJECTS: projects, EDITOR_LIBRARY: path.join(dir, "library"), EDITOR_SETTINGS: path.join(dir, "settings.json") }, stdio: "inherit" });
const get = async (p, body) => { const r = await fetch(U + p, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined); if (!r.ok) throw new Error(`${p}: ${r.status} ${await r.text()}`); return r; };
const until = async (what, f, s = 180) => { for (const end = Date.now() + s * 1000; Date.now() < end; await wait(500)) { const x = await Promise.resolve().then(f).catch(() => null); if (x) return x; } throw new Error("Timed out: " + what); };
const step = (s) => console.log(`  ok  ${s}`);
let code = 0;
try {
  await until("the editor starts", async () => (await get("/api/projects")).ok);
  if (!/<div id="root"/.test(await (await get("/")).text())) throw new Error("The page is missing");
  step("The editor starts and serves its page");
  const clip = path.join(dir, "clip.mp4");
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=2", "-f", "lavfi", "-i", "sine=f=330:d=2", "-pix_fmt", "yuv420p", "-c:a", "aac", clip]);
  const p = await (await get("/api/projects", { name: "Smoke", width: 640, height: 360, fps: 30 })).json();
  const folder = path.join(projects, readdirSync(projects).find((f) => f.endsWith(p.id))), project = () => JSON.parse(readFileSync(path.join(folder, "project.json"), "utf8"));
  const a = await (await fetch(`${U}/api/projects/${p.id}/import?name=clip.mp4`, { method: "POST", body: readFileSync(clip) })).json();
  await until("the clip is prepared", () => project().assets.some((x) => x.status === "ready" && x.mini));
  step("A clip is imported and prepared");
  await get(`/api/projects/${p.id}/ops`, { label: "Smoke", ops: [{ type: "add", clip: { kind: "video", assetId: a.id, trackId: "V1", start: 0, duration: 60 } }, { type: "add", clip: { kind: "text", text: "It works", start: 0, duration: 60 } }] });
  const jpg = Buffer.from(await (await get(`/api/projects/${p.id}/frame/30?w=640`)).arrayBuffer());
  if (jpg.length < 5000) throw new Error("The frame is empty");
  step("A finished frame is drawn");
  await get(`/api/projects/${p.id}/export`, { format: "mp4", quality: "good", scale: 1 });
  const out = await until("the export", () => { const f = readdirSync(path.join(folder, "exports")).find((x) => x.endsWith(".mp4")), full = f && path.join(folder, "exports", f); return full && execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", full], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); });
  if (Math.abs(out - 2) > 0.2) throw new Error(`The export is ${out}s long, not 2s`);
  step("A video is exported");
} catch (e) { console.error("  FAILED  " + e.message); code = 1; }
if (!server) { /* somebody else started it */ } else if (process.platform === "win32") try { execFileSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { stdio: "ignore" }); } catch { /* already gone */ } else server.kill();
await wait(1500);
rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
process.exit(code);
