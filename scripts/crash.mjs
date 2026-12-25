// Does it survive being killed? Starts the editor on a spare port with throwaway projects, ends the process
// the hard way at bad moments (while saving, importing, exporting, during an agent's work), damages files the
// way a power cut does, and starts it again. No AI is used: a stand-in answers on the next port.
//   npm run crash        PORT=4351 node scripts/crash.mjs burst damage   runs only those parts
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";

const dir = mkdtempSync(path.join(tmpdir(), "pve-crash-")), PORT = Number(process.env.PORT ?? 4397), U = `http://127.0.0.1:${PORT}`, wait = (ms) => new Promise((r) => setTimeout(r, ms));
const PROJECTS = path.join(dir, "projects"), SETTINGS = path.join(dir, "settings.json"), only = process.argv.slice(2);
const env = { ...process.env, PORT: String(PORT), EDITOR_OPEN: "", EDITOR_PROJECTS: PROJECTS, EDITOR_LIBRARY: path.join(dir, "library"), EDITOR_SETTINGS: SETTINGS, EDITOR_PYTHON: process.execPath }; // no speech model here: it is not what is tested
const get = async (p, body) => { const r = await fetch(U + p, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined), j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error ?? `${p}: ${r.status}`); return j; };
const until = async (what, f, s = 60, every = 150) => { for (const end = Date.now() + s * 1000; Date.now() < end; await wait(every)) { const x = await Promise.resolve().then(f).catch(() => null); if (x) return x; } throw new Error("Timed out: " + what); };
const must = (ok, what) => { if (!ok) throw new Error(what); };

let server, log = "";
async function start() {
  server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { env, stdio: ["ignore", "pipe", "pipe"] });
  for (const s of [server.stdout, server.stderr]) s.on("data", (d) => { log = (log + d).slice(-6000); });
  await until("the editor starts", async () => { await get("/api/projects"); return true; }, 90);
}
/** Like a crash or the power going: no chance to tidy up. */
async function kill() { if (!server || server.exitCode !== null) return; const gone = new Promise((r) => server.once("exit", r)); server.kill("SIGKILL"); await gone; }
const again = async () => { await kill(); await start(); };

/** What a browser window sees when it opens a project: everything the server tells it. */
function look(id) {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?project=${id}`), v = { ws, said: [], project: null, runs: null, exports: null, closed: null, close: () => ws.close() };
  ws.onmessage = (e) => { const m = JSON.parse(e.data); v.said.push(m); if (m.type === "project") { v.project = m.project; v.undo = m.undo; } else if (m.type === "runs") v.runs = m.runs; else if (m.type === "exports") v.exports = m.exports;
    else if (m.type === "run") v.runs = [...(v.runs ?? []).filter((r) => r.id !== m.run.id), m.run]; else if (m.type === "export") v.exports = [...(v.exports ?? []).filter((x) => x.id !== m.export.id), m.export]; };
  ws.onclose = (e) => { v.closed = { code: e.code, reason: e.reason }; };
  return v;
}
const opened = async (id) => { const v = look(id); await until("the project opens", () => (v.closed ? true : v.project && v.exports), 20); if (v.closed) throw new Error(`the project does not open: ${v.closed.reason}`); return v; };
const folder = (id) => path.join(PROJECTS, readdirSync(PROJECTS).find((f) => f.endsWith(id))), file = (id, ...f) => path.join(folder(id), ...f);
const make = (name) => get("/api/projects", { name, width: 640, height: 360, fps: 30 });
const add = (id, n, text = `Title ${n}`) => get(`/api/projects/${id}/ops`, { label: `Add ${n}`, ops: [{ type: "add", clip: { id: `c${n}`, kind: "text", text, trackId: "V3", start: n * 30, duration: 30 } }] });
const clip = (name, seconds, size, sound = true) => { const f = path.join(dir, name); if (!existsSync(f)) execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", `testsrc2=s=${size}:r=30:d=${seconds}`, ...(sound ? ["-f", "lavfi", "-i", `sine=f=330:d=${seconds}`] : []), "-pix_fmt", "yuv420p", "-preset", "ultrafast", f]); return f; };
const bring = async (id, f) => { const r = await fetch(`${U}/api/projects/${id}/import?name=${path.basename(f)}`, { method: "POST", body: readFileSync(f) }), j = await r.json(); if (!r.ok) throw new Error(j.error); return j; };

/* ---- a stand-in for the AI: adds a title, then says nothing until it is allowed to finish ---- */
const asked = []; let quick = false;
const fake = createServer((req, res) => {
  let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => {
    if (!req.url.endsWith("/chat/completions")) return void res.setHeader("Content-Type", "application/json").end(JSON.stringify({ data: [{ id: "fake" }] }));
    const q = JSON.parse(b); asked.push(q);
    const send = (delta, end) => res.write(`data: ${JSON.stringify({ choices: [{ delta, ...(end ? { finish_reason: end } : {}) }] })}\n\n`);
    res.setHeader("Content-Type", "text/event-stream");
    if (q.messages.at(-1).role === "user") { const input = { summary: "Add a title", edits: [{ op: "add", kind: "text", text: "By the agent", track: "V3", at: 0, duration: 1 }] }; send({ tool_calls: [{ index: 0, id: "t" + asked.length, function: { name: "edit_timeline", arguments: JSON.stringify(input) } }] }, "tool_calls"); res.end("data: [DONE]\n\n"); }
    else if (quick) { send({ content: "Finished." }, "stop"); res.end("data: [DONE]\n\n"); }
    else send({ content: "Still thinking" });
  });
});

const parts = {
  async burst() {
    const { id } = await make("Burst"); let n = 0;
    for (const ms of [40, 260, 430]) {
      const sent = []; let on = true;
      const work = (async () => { while (on) { const k = n++; if (!(await add(id, k).then(() => true, () => false))) break; sent.push([k, Date.now()]); } })();
      await wait(1200 + ms); const at = Date.now(); on = false; await kill(); await work.catch(() => {}); await start();
      const v = await opened(id), have = new Set(v.project.clips.map((c) => c.id)), lost = sent.filter(([k]) => !have.has(`c${k}`)), late = lost.filter(([, t]) => at - t > 1000);
      v.close();
      must(!late.length, `${late.length} edits older than a second are gone`);
      ok(`Killed after ${sent.length} quick edits: the project opens, ${lost.length} of the last second's edits lost`);
    }
    await wait(700); await again();
    const h = await get(`/api/projects/${id}/history`), before = (await opened(id)).project.clips.length;
    must(h.done.length > 0, "undo history is empty after a restart");
    await get(`/api/projects/${id}/undo`, {});
    const v = await opened(id); must(v.project.clips.length === before - 1, "undo after a restart did not take back one step"); v.close();
    ok(`Undo still works after a restart (${h.done.length} steps)`);
  },
  async damage() {
    const text = "Precious"; let i = 0;
    for (const [what, how] of [["cut in half", (f) => writeFileSync(f, readFileSync(f).subarray(0, statSync(f).size >> 1))], ["empty", (f) => writeFileSync(f, "")], ["full of zeros", (f) => writeFileSync(f, Buffer.alloc(statSync(f).size))], ["missing", (f) => unlinkSync(f)]]) {
      const { id } = await make(`Damage ${++i}`); await add(id, 1, text); await wait(400); await add(id, 2, text); await wait(2500); await kill();
      const f = file(id, "project.json"); how(f); const bytes = existsSync(f) ? readFileSync(f) : null; await start();
      must((await get("/api/projects")).some((p) => p.id === id), `a project whose file is ${what} is no longer listed`);
      const v = await opened(id); must(v.project.clips.filter((c) => c.text === text).length === 2, `a project whose file is ${what} opened with ${v.project.clips.length} of its 2 clips`);
      must(v.said.some((m) => m.type === "trouble" && m.text), `nothing was said about a project file that is ${what}`); v.close();
      must(!bytes || readdirSync(folder(id)).some((x) => /damaged/.test(x) && readFileSync(file(id, x)).equals(bytes)), "the damaged file was not kept");
      ok(`A project file that is ${what}: restored from the last good copy, and said so`);
    }
    const { id } = await make("Hopeless"); await add(id, 1); await wait(700); await kill();
    for (const x of readdirSync(folder(id))) if (/^(project|history)\./.test(x)) writeFileSync(file(id, x), "{\"id\":");
    await start();
    const v = look(id); await until("an answer", () => v.closed || v.project, 10);
    must(!v.project && /damaged/i.test(v.closed?.reason ?? ""), `no clear message for a file that cannot be saved: ${JSON.stringify(v.closed)}`);
    must(readFileSync(file(id, "project.json"), "utf8") === "{\"id\":", "the damaged file was overwritten");
    must((await get("/api/projects")).some((p) => p.id === id), "it is not listed"); ok("Nothing left to restore: says so and leaves the files alone");
  },
  async settings() {
    await get("/api/settings", { light: "on" }); await get("/api/settings", { light: "off", keys: { pexels: "abcdefgh1234" } }); await kill();
    writeFileSync(SETTINGS, ""); await start();
    const s = (await get("/api/settings")).settings; must(s.have.pexels || s.light === "on", "the choices were not restored"); ok("An empty settings file: the last good choices are back");
  },
  async imports() {
    const { id } = await make("Imports"), big = clip("big.mp4", 40, "1920x1080"), b = readFileSync(big);
    await add(id, 1);
    // killed halfway through the upload
    const req = fetch(`${U}/api/projects/${id}/import?name=big.mp4`, { method: "POST", duplex: "half", body: new ReadableStream({ async pull(c) { c.enqueue(b.subarray(0, 300_000)); await wait(60_000); } }) }).catch(() => {});
    await until("the upload begins", () => readdirSync(file(id, "media")).length > 0, 10); await wait(300); await kill(); await req; await start();
    let v = await opened(id); await until("the half file is removed", () => readdirSync(file(id, "media")).length === 0, 10); v.close(); ok("Killed during an upload: no half file stays behind");
    // killed while the light copies are being made
    const a = await bring(id, big); await until("preparing", () => readdirSync(file(id, "media")).some((f) => /view\.mp4$/.test(f)), 20); await wait(500); await kill();
    await wait(1500); await start(); v = await opened(id);
    must(v.project.assets.length === 1, "the import is not in the project");
    await until("the import is finished after a restart", () => { const x = v.project.assets.find((y) => y.id === a.id); return x.status === "ready" && x.mini && x.silences && !["queued", "running"].includes(x.transcriptStatus); }, 90); v.close();
    must(["view.mp4", "mini.mp4", "strip.jpg", "peaks", "db"].every((e) => existsSync(file(id, "media", `${a.id}.${e}`))), "some copies are missing"); ok("Killed while preparing: the import finishes by itself after a restart");
    // the original is gone as well
    await kill(); const p = JSON.parse(readFileSync(file(id, "project.json"), "utf8")); p.assets[0].status = "processing"; delete p.assets[0].mini; writeFileSync(file(id, "project.json"), JSON.stringify(p)); unlinkSync(file(id, "media", a.file)); await start();
    v = await opened(id); const bad = await until("a missing file is reported", () => v.project.assets.find((x) => x.status === "error" && x.error), 15); v.close(); must(/missing|no longer/i.test(bad.error), bad.error); ok("A media file that is gone: marked, not “processing” for ever");
  },
  async exports() {
    const { id } = await make("Export"), a = await bring(id, clip("mid.mp4", 24, "1280x720"));
    let v = await opened(id); await until("the clip is ready", () => v.project.assets[0]?.mini && v.project.assets[0].status === "ready");
    await get(`/api/projects/${id}/ops`, { label: "x", ops: [{ type: "add", clip: { kind: "video", assetId: a.id, trackId: "V1", start: 0, duration: 700 } }, { type: "add", clip: { kind: "text", text: "Hello", trackId: "V3", start: 0, duration: 700 } }] });
    const x = await get(`/api/projects/${id}/export`, { format: "mp4", quality: "good", scale: 1 });
    await until("some pieces are done", () => existsSync(file(id, "parts")) && readdirSync(file(id, "parts")).filter((f) => /^[0-9a-f]+\.mp4$/.test(f)).length >= 2, 90, 50); await kill(); v.close(); await wait(1000); await start();
    v = await opened(id); const old = v.exports.find((y) => y.name === x.name); must(old?.status === "stopped", `the interrupted export is ${old ? `shown as ${old.status}` : "not shown"}`);
    must(!readdirSync(file(id, "exports")).length, `left in exports: ${readdirSync(file(id, "exports"))}`); must(!readdirSync(file(id, "parts")).some((f) => /^(tmp|list)-/.test(f)), "half pieces were left behind"); ok("Killed during an export: shown as stopped, nothing half finished left");
    const y = await get(`/api/exports/${old.id}/restart`, { project: id }), done = await until("the export finishes", () => v.exports.find((z) => z.id === y.id && z.status !== "running"), 120);
    must(done.status === "done", done.error); must(done.reused > 0, "finished pieces were not used again"); must(!v.exports.some((z) => z.id === old.id) || (await opened(id)).exports.every((z) => z.id !== old.id), "the stopped one is still listed"); v.close();
    const s = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file(id, "exports", done.name)]).toString()); must(Math.abs(s - 700 / 30) < 0.2, `it is ${s}s long`); ok(`Started again: finished with ${Math.round(done.reused * 100)}% reused`);
  },
  async runs() {
    await get("/api/settings", { engine: "api", provider: "custom", customBase: `http://127.0.0.1:${PORT + 1}/v1`, models: { api: "fake" } });
    const { id } = await make("Runs"); quick = false; const seen = asked.length;
    const r = await get(`/api/projects/${id}/prompt`, { prompt: "Add a title that says hello", agents: 1 });
    await until("the agent edits and thinks", () => asked.length >= seen + 2, 30); await wait(1500); await again();
    let v = await opened(id); const old = v.runs.find((x) => x.id === r.id); must(old, "the request is gone"); must(old.status === "stopped" && old.interrupted, `it is shown as ${old.status}`);
    must(old.events.every((e) => e.kind !== "tool" || e.status !== "running"), "a step is still turning"); must(old.edits === 1 && v.project.clips.length === 1, "its edit is gone"); ok("Killed while an agent worked: its edit is kept, the request is marked as stopped");
    quick = true; const from = asked.length, next = await get(`/api/runs/${r.id}/continue`, { project: id }); await until("it finishes", () => v.runs.find((x) => x.id === next.id && x.status === "done"), 30); v.close();
    const said = JSON.stringify(asked[from].messages); must(said.includes("Add a title that says hello") && /cut off|interrupted/i.test(said), "the agent was not told what to continue"); ok("Continue: the agent gets the request again and knows it was cut off");
  },
  async locked() {
    if (process.platform !== "win32") return ok("A locked file: only happens on Windows, skipped");
    const { id } = await make("Locked"); await add(id, 1); await wait(700); const v = await opened(id), f = file(id, "project.json");
    const hold = spawn("powershell.exe", ["-NoProfile", "-Command", `$f=[IO.File]::Open('${f}','Open','Read','None'); 'held'; Start-Sleep 60`], { stdio: ["ignore", "pipe", "ignore"] }); await new Promise((r) => hold.stdout.once("data", r)); holding = hold;
    await add(id, 2); await until("the person is told", () => v.said.some((m) => m.type === "trouble" && /not saved/i.test(m.text ?? "")), 20);
    await add(id, 3); must((await get("/api/projects")).some((p) => p.id === id), "editing stopped"); hold.kill();
    await until("it is saved once the file is free", () => JSON.parse(readFileSync(f, "utf8")).clips.length === 3, 20); await until("the warning goes", () => v.said.filter((m) => m.type === "trouble").at(-1).text === null, 10); v.close(); ok("A locked project file: says so, goes on, and saves when it is free");
  },
};

let bad = 0, holding; const ok = (s) => console.log(`  ok  ${s}`);
await new Promise((r) => fake.listen(PORT + 1, "127.0.0.1", r));
try {
  await start();
  for (const [name, f] of Object.entries(parts)) if (!only.length || only.includes(name)) try { await f(); } catch (e) { bad++; console.error(`  FAILED  ${name}: ${e.message}`); try { JSON.parse(readFileSync(SETTINGS, "utf8")); } catch { rmSync(SETTINGS, { force: true }); await again(); } if (server.exitCode !== null) { console.error(`  the editor itself stopped:\n${log.slice(-1500)}`); await start(); } }
} catch (e) { bad++; console.error("  FAILED  " + e.message + "\n" + log.slice(-1500)); }
if (process.platform === "win32") try { execFileSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { stdio: "ignore" }); } catch { /* already gone */ } else await kill();
fake.closeAllConnections(); fake.close();
await wait(1000);
holding?.kill();
try { rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 500 }); } catch { console.log(`  (could not remove ${dir})`); }
process.exit(bad ? 1 : 0);
