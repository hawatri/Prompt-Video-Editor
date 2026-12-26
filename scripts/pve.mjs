#!/usr/bin/env node
// The editor from the command line. It talks to the editor that is running on this computer.
//   node scripts/pve.mjs list | open <project> | export <project> [format] | import <project> <files...> | say <project> "request" | mcp
import { basename, resolve } from "node:path";
import { createReadStream, statSync } from "node:fs";
import { createInterface } from "node:readline";
const base = `http://127.0.0.1:${process.env.PORT ?? 4310}`, [cmd, who, ...rest] = process.argv.slice(2);
const fail = (t) => { console.error(t); process.exit(1); };
async function api(u, body, raw) {
  const r = await fetch(base + "/api" + u, body === undefined && !raw ? {} : { method: "POST", ...(raw ?? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) }).catch(() => fail(`The editor is not running at ${base}. Start it with npm start.`)), j = await r.json().catch(() => ({}));
  return r.ok ? j : fail(j.error ?? `Failed (${r.status})`);
}
const find = async () => { const l = await api("/projects"); return l.find((p) => p.id === who) ?? l.find((p) => p.name.toLowerCase() === who?.toLowerCase()) ?? fail(who ? `No project “${who}”` : "Which project?"); };
/** Messages of the project until `done` says stop. */
const watch = (id, on) => new Promise((ok, no) => { const w = new WebSocket(`${base.replace("http", "ws")}/ws?project=${id}`); w.onmessage = (e) => { const v = on(JSON.parse(e.data)); if (v !== undefined) { w.close(); ok(v); } }; w.onerror = () => no(new Error("The connection was lost")); });
if (cmd === "list") for (const p of await api("/projects")) console.log(`${p.id}  ${p.width}x${p.height}  ${p.seconds.toFixed(1).padStart(7)}s  ${p.name}`);
else if (cmd === "open") console.log(`http://localhost:${process.env.PORT ?? 4310}/#${(await find()).id}`);
else if (cmd === "export") {
  const p = await find(), x = await api(`/projects/${p.id}/export`, { format: rest[0] ?? "mp4" });
  let last = "";
  const r = await watch(p.id, (m) => { const e = m.type === "export" && m.export.id === x.id ? m.export : m.type === "exports" ? m.exports.find((y) => y.id === x.id) : null; if (!e) return; const s = `${Math.round(e.progress * 100)}%`; if (s !== last && process.stderr.isTTY) process.stderr.write(`\r${e.stage} ${(last = s)}   `); return e.status === "running" ? undefined : e; });
  if (process.stderr.isTTY) process.stderr.write("\n");
  for (const n of r.check?.notes ?? []) console.error(`Look at this: ${n}`);
  r.status === "done" ? console.log(r.name) : fail(r.error ?? r.status);
} else if (cmd === "import") {
  const p = await find();
  for (const f of rest) { const full = resolve(f); if (!statSync(full, { throwIfNoEntry: false })?.isFile()) fail(`${f} is not a file`); const a = await api(`/projects/${p.id}/import?name=${encodeURIComponent(basename(full))}`, undefined, { headers: { "Content-Type": "application/octet-stream" }, body: createReadStream(full), duplex: "half" }); console.log(`${a.id}  ${a.name}`); }
} else if (cmd === "say") {
  const p = await find(), r = await api(`/projects/${p.id}/prompt`, { prompt: rest.join(" ") });
  const seen = new Set(), e = await watch(p.id, (m) => { for (const x of m.type === "run" ? [m.run] : m.type === "runs" ? m.runs : []) { if (x.id !== r.id) continue; for (const v of x.events) if (v.kind === "tool" && !seen.has(v.id)) { seen.add(v.id); console.error(`- ${v.label}`); } if (x.status !== "running") return x; } });
  console.log(e.events.filter((v) => v.kind === "text").at(-1)?.text ?? e.status);
  if (e.status !== "done") fail(e.error ?? e.status);
} else if (cmd === "mcp") {
  // For programs that start their tools as a command: passes messages on to the editor.
  const { settings: { guests } } = await api("/settings");
  if (!guests?.on) fail("Switch on “Let my own AI work in the editor” in Settings first.");
  let open = 0, ended = false;
  for await (const line of createInterface({ input: process.stdin })) { if (!line.trim()) continue; open++; void fetch(`${base}/mcp/guest/${guests.key}`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: line }).then(async (r) => { const t = await r.text(); for (const l of t.startsWith("{") ? [t] : t.split("\n").filter((x) => x.startsWith("data: ")).map((x) => x.slice(6))) if (l.trim()) process.stdout.write(l.trim() + "\n"); }).catch((e) => console.error(e.message)).finally(() => { if (!--open && ended) process.exit(0); }); }
  ended = true; if (!open) process.exit(0);
} else console.log(`Usage: node scripts/pve.mjs <command>\n  list                               all projects\n  open <project>                     its address\n  import <project> <files...>        bring files in\n  export <project> [format]          mp4 (default), hevc, webm, prores, gif, mp3, srt, vtt, premiere, resolve, finalcut, capcut\n  say <project> "make it shorter"    ask the agents\n  mcp                                let another AI program use the editor`);
