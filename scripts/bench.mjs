// How good is the first cut? Gives your AI real jobs in throwaway projects, checks every result by rule,
// and compares it with the last time. It uses your AI plan or credit, so it only starts with --yes.
//   npm run bench -- --yes                      every case
//   npm run bench -- --yes --only name          one case      --agents 1..8 or auto
// A case is a folder in bench/cases with brief.txt and media files. Names starting with "reference" are style
// references. A first line such as "1920x1080" in brief.txt sets the format; 1080x1920 is the default.
import { spawn, execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const root = path.join(import.meta.dirname, ".."), home = process.env.BENCH_DIR ?? path.join(root, "bench"), cases = path.join(home, "cases"), results = path.join(home, "results");
const args = process.argv.slice(2), opt = (n) => { const i = args.indexOf("--" + n); return i < 0 ? undefined : args[i + 1]; }, wait = (ms) => new Promise((r) => setTimeout(r, ms));
const PORT = process.env.BENCH_PORT ?? "4398", U = `http://localhost:${PORT}`, LIMIT = 25 * 60_000;

/** Two starters from the bundled artwork, so there is something to run on day one. Yours say more: add them. */
function starters() {
  const from = (...p) => path.join(root, "skills", ...p), land = (f) => from("dreamy-landscape-explainer", "pictures", f);
  const make = (name, brief, files) => { const d = path.join(cases, name); mkdirSync(d, { recursive: true }); writeFileSync(path.join(d, "brief.txt"), brief + "\n"); for (const f of files) if (existsSync(f)) copyFileSync(f, path.join(d, path.basename(f))); };
  const music = readdirSync(from("kit", "music")).find((f) => /upbeat/.test(f)) ?? readdirSync(from("kit", "music"))[0];
  make("pictures-to-music", "Make a 12 second vertical video from these pictures, cut to the music, with a short title at the start.", ["cream-valley.jpg", "door-dusk.jpg", "mailbox-hill.jpg", "peach-valley.jpg"].map(land).concat(from("kit", "music", music)));
  make("wide-title", "1920x1080\nMake a calm 8 second opening for a travel channel called Slow Roads. Use the pictures and add quiet music.", ["cream-valley.jpg", "peach-valley.jpg"].map(land));
}
if (!existsSync(cases) || !readdirSync(cases).length) starters();
const list = readdirSync(cases, { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(path.join(cases, d.name, "brief.txt"))).map((d) => d.name).filter((n) => !opt("only") || n === opt("only"));
if (!list.length) { console.error(`No case found in ${cases}`); process.exit(1); }
if (!args.includes("--yes")) { console.log(`${list.length} cases in ${cases}: ${list.join(", ")}\nEvery case is a full edit by your AI and uses your plan or credit. Start with: npm run bench -- --yes`); process.exit(0); }

const old = existsSync(results) ? readdirSync(results).sort().reverse().map((d) => path.join(results, d, "result.json")).filter(existsSync).map((f) => JSON.parse(readFileSync(f, "utf8"))) : [];
const dir = mkdtempSync(path.join(tmpdir(), "pve-bench-")), out = path.join(results, new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-"));
mkdirSync(out, { recursive: true });
const server = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], { cwd: root, env: { ...process.env, PORT, EDITOR_OPEN: "", EDITOR_SETTINGS: process.env.EDITOR_SETTINGS ?? path.join(root, "settings.json"), EDITOR_PROJECTS: path.join(dir, "projects"), EDITOR_LIBRARY: path.join(dir, "library") }, stdio: ["ignore", "ignore", "inherit"] });
const call = async (p, body) => { const r = await fetch(U + p, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined); if (!r.ok) throw new Error(`${p}: ${r.status} ${(await r.text()).slice(0, 300)}`); return r; };

async function one(name) {
  const folder = path.join(cases, name), text = readFileSync(path.join(folder, "brief.txt"), "utf8").trim(), size = /^(\d+)x(\d+)\s*\n/.exec(text), brief = size ? text.slice(size[0].length).trim() : text;
  const p = await (await call("/api/projects", { name, width: +(size?.[1] ?? 1080), height: +(size?.[2] ?? 1920), fps: 30 })).json();
  for (const f of readdirSync(folder).filter((f) => f !== "brief.txt")) {
    const r = await fetch(`${U}/api/projects/${p.id}/import?name=${encodeURIComponent(f)}${/^reference/i.test(f) ? "&role=reference" : ""}`, { method: "POST", body: readFileSync(path.join(folder, f)) });
    if (!r.ok) throw new Error(`${f} could not be imported: ${await r.text()}`);
  }
  let project = null;
  const runs = new Map(), exports = new Map(), ws = new WebSocket(`ws://localhost:${PORT}/ws?project=${p.id}`);
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.type === "run") runs.set(m.run.id, m.run); if (m.type === "project") project = m.project; if (m.type === "export") exports.set(m.export.id, m.export); };
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error("No connection to the editor")); });
  const t0 = Date.now(), agents = opt("agents") ?? "auto", run = await (await call(`/api/projects/${p.id}/prompt`, { prompt: brief, agents: agents === "auto" ? "auto" : +agents })).json();
  const busy = () => [...runs.values()].some((r) => r.status === "running");
  while (!runs.has(run.id) || busy()) { if (Date.now() - t0 > LIMIT) { await call(`/api/runs/${run.id}/stop`, {}); throw new Error("Not finished after 25 minutes"); } await wait(500); }
  const seconds = Math.round((Date.now() - t0) / 1000), all = [...runs.values()], main = runs.get(run.id);
  await wait(2500); // auto export, when it is on, is part of the job
  while ([...exports.values()].some((x) => x.status === "running")) { if (Date.now() - t0 > LIMIT) break; await wait(500); }
  ws.close();
  if (main.status !== "done") throw new Error(main.error ?? `The run ended as ${main.status}`);
  const review = await (await call(`/api/projects/${p.id}/review`)).json(), { length, fps } = await (await call(`/api/projects/${p.id}/size`)).json();
  const shots = Array.from({ length: 9 }, (_, i) => Math.floor(((i + 0.5) / 9) * length));
  for (const [i, f] of shots.entries()) writeFileSync(path.join(dir, `${i}.jpg`), Buffer.from(await (await call(`/api/projects/${p.id}/frame/${f}?w=480`)).arrayBuffer()));
  execFileSync("ffmpeg", ["-v", "error", "-y", "-i", path.join(dir, "%d.jpg"), "-vf", "tile=9x1:padding=6", "-frames:v", "1", path.join(out, `${name}.jpg`)]);
  if (project) writeFileSync(path.join(out, `${name}.project.json`), JSON.stringify(project));
  return { name, seconds, length: +(length / fps).toFixed(1), edits: all.reduce((n, r) => n + r.edits, 0), agents: all.length, checked: all.some((r) => r.events.some((e) => e.kind === "tool" && /Checking the edit/.test(e.label))), refused: all.reduce((n, r) => n + r.events.filter((e) => e.kind === "tool" && e.status === "error").length, 0), exports: [...exports.values()].map((x) => ({ status: x.status, auto: !!x.auto, seconds: x.seconds, ...(x.error ? { error: x.error } : {}) })), faults: review.faults, hints: review.hints, findings: review.findings.map((f) => ({ rule: f.rule, level: f.level, at: +(f.from / fps).toFixed(2), text: f.text })) };
}

let code = 0;
const rows = [];
try {
  for (const end = Date.now() + 120_000; ; await wait(400)) { if (await call("/api/projects").then(() => true, () => false)) break; if (Date.now() > end) throw new Error("The editor did not start"); }
  for (const name of list) {
    process.stdout.write(`${name} ... `);
    const r = await one(name).catch((e) => ({ name, error: e.message }));
    rows.push(r);
    writeFileSync(path.join(out, "result.json"), JSON.stringify({ at: new Date().toISOString(), agents: opt("agents") ?? "auto", rows }, null, 1));
    if (r.error) { code = 1; console.log(`FAILED: ${r.error}`); continue; }
    const b = old.flatMap((o) => o.rows).find((x) => x.name === name && !x.error), was = (k) => (b ? ` (was ${b[k]})` : "");
    console.log(`${r.faults} to fix${was("faults")}, ${r.hints} hints${was("hints")}, ${r.seconds}s${was("seconds")}, ${r.length}s of video, ${r.edits} edits by ${r.agents}${r.checked ? "" : ", did not check itself"}${r.exports.length ? `, exports: ${r.exports.map((x) => x.status).join(", ")}` : ""}`);
    for (const f of r.findings) console.log(`    ${f.level === "fault" ? "FIX " : "hint"} ${f.at}s ${f.text}`);
  }
  const good = rows.filter((r) => !r.error);
  console.log(`\n${good.filter((r) => !r.faults).length} of ${rows.length} without a fault. Pictures and details: ${out}`);
} catch (e) { console.error("FAILED " + e.message); code = 1; }
if (process.platform === "win32") try { execFileSync("taskkill", ["/PID", String(server.pid), "/T", "/F"], { stdio: "ignore" }); } catch { /* already gone */ } else server.kill();
await wait(1500);
rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
process.exit(code);
