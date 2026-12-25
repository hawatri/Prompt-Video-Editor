import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { cpus, totalmem } from "node:os";
import path from "node:path";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import express, { type NextFunction, type Request, type Response } from "express";
import { WebSocketServer } from "ws";
import { ELEMENTS } from "../shared/elements.ts";
import { projectDuration } from "../shared/model.ts";
import { EditError } from "../shared/ops.ts";
import { serveApp } from "./web.ts";
import { engines, modelsForKey } from "./engines.ts";
import { STILLS, type StillFormat, createStill, cutOut, cutoutReady, grabFrame, imageMakers, makeImage, placePicture, shapeOf, stillsOf } from "./pictures.ts";
import { exportPrefs, publicSettings, saveSettings, settings } from "./settings.ts";
import { cutPeople, getPersonModel, peopleState, personReady, retryPeople } from "./people.ts";
import { reframe } from "./reframe.ts";
import { reviewProject } from "./review.ts";
import { dub, dubInfo, removeDub, sample } from "./dub.ts";
import { languageState, startTranslation } from "./translate.ts";
import { noVoice, voiceFile, voicesFolder, voicesFor } from "./voices.ts";
import { isLang } from "../shared/scripts.ts";
import { cleanup } from "./cleanup.ts";
import { findSpeakers } from "./speakers.ts";
import { addStock, searchStock } from "./stock.ts";
import { templates, templatesFolder } from "./templates.ts";
import { closeRuns, continueRun, family, listRuns, onFinished, runForToken, startRun, stopRun } from "./agents.ts";
import { recover } from "./recover.ts";
import { changeTaste, learn, tasteList } from "./taste.ts";
import { cacheState, schedule, stopCache } from "./cache.ts";
import { autoExport } from "./autoexport.ts";
import { clean, deleteProject, duplicateProject, openPage, pickFiles, show, storage, writeGraphics } from "./files.ts";
import { importStream, mediaPath, retryMedia, transcribe, upgradeCopies } from "./media.ts";
import { keepPitch, freeze, process as processMedia, snapshot as snapshotFrame, splitScenes } from "./jobs.ts";
import { deleteSaved, insertSaved, libraryRoot, listSaved, renameSaved, saveItem } from "./library.ts";
import { basicFile, searchSounds } from "./sfx.ts";
import { createTools, placeSound } from "./mcp.ts";
import { shortRoutes } from "./shorts.ts";
import { compileMotion } from "./motion.ts";
import { allExports, cancelExport, dismissExport, restartExport, renderFrame, toJpg, closeRenderer, type Format, getBundle, startExport } from "./render.ts";
import { ROOT, commit, createProject, dir, emit, flush, getProject, history, jump, listProjects, onMessage, onSaved, snapshot, troubles, undo, undoRun } from "./store.ts";

process.setMaxListeners(60); // each running export adds its own exit handler
const PORT = Number(process.env.PORT ?? 4310);
process.env.EDITOR_PORT = String(PORT);
const HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
const sameOrigin = (o?: string) => !o || HOSTS.has(o.replace(/^http:\/\//, ""));

const app = express();
const http = createServer(app);
// Agents keep their connection open between tool calls; closing it on them made calls fail at random.
http.keepAliveTimeout = 30 * 60_000;
http.headersTimeout = 31 * 60_000;
http.requestTimeout = 0;

// Local only: refuse other sites (and DNS tricks) that try to talk to this server.
app.use((req, res, next) => {
  if (!HOSTS.has(req.headers.host ?? "")) return void res.status(403).end();
  const o = req.headers.origin;
  res.vary("Origin"); // a cached copy must never be reused for a renderer on another port
  if (!sameOrigin(o)) {
    // The export renderer loads its page from its own localhost port and only reads media.
    if (req.method === "GET" && req.path.startsWith("/media/") && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(o!)) res.setHeader("Access-Control-Allow-Origin", o!);
    else return void res.status(403).end();
  }
  next();
});

const h = (fn: (req: Request<any>, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
  fn(req, res).then((r) => { if (!res.headersSent) res.json(r ?? { ok: true }); }).catch(next);

app.post("/mcp/:token", express.json({ limit: "10mb" }), h(async (req, res) => {
  const run = runForToken(req.params.token);
  if (!run) return void res.status(404).json({ error: "Unknown run" });
  const server = await createTools(run);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on("close", () => { void transport.close(); void server.close(); });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
}));
app.all("/mcp/:token", (_q, res) => void res.status(405).end());

app.post("/api/projects/:id/import", h((req) => importStream(req.params.id, String(req.query.name ?? "file"), req, req.query.role === "reference" ? "reference" : undefined)));
app.use("/api", express.json({ limit: "20mb" }));
app.get("/api/projects", h(() => listProjects()));
app.post("/api/projects", h((req) => createProject(String(req.body.name || "Untitled").slice(0, 80), { width: req.body.width ?? 1080, height: req.body.height ?? 1920, fps: req.body.fps ?? 30 })));
app.post("/api/projects/:id/ops", h(async (req) => {
  const ops = req.body.ops;
  if (!Array.isArray(ops)) throw new EditError("ops must be a list");
  // Compiled code never comes from the browser: it is made here, also for what is inside nested clips.
  const bake = (c: any) => { delete c.compiled; if (c.code) c.compiled = compileMotion(c.code); for (const x of c.nest?.clips ?? []) bake(x); };
  const clean = (list: any[]) => { for (const op of list) {
    if (op.type === "inside" && Array.isArray(op.ops)) clean(op.ops);
    if ((op.type === "update" || op.type === "updateMany") && op.patch) { delete op.patch.nest; delete op.patch.compiled; if (typeof op.patch.code === "string") op.patch.compiled = compileMotion(op.patch.code); }
    if (op.type === "add" && op.clip) bake(op.clip);
    if (op.type === "timeline") for (const c of op.from?.clips ?? []) bake(c);
  } };
  clean(ops);
  return { ids: (await commit(req.params.id, ops, String(req.body.label ?? "Edit"), "you")).ids };
}));
app.post("/api/projects/:id/undo", h((req) => undo(req.params.id, "undo")));
app.post("/api/projects/:id/redo", h((req) => undo(req.params.id, "redo")));
app.post("/api/projects/:id/transcribe/:asset", h(async (req) => {
  const a = (await getProject(req.params.id)).assets.find((x) => x.id === req.params.asset);
  if (!a?.hasAudio) throw new EditError("That file has no sound");
  void transcribe(req.params.id, a.id, /^[a-z]{2}$/.test(req.body.language ?? "") ? req.body.language : "").catch(() => {});
}));
app.post("/api/projects/:id/prompt", h((req) => {
  const prompt = String(req.body.prompt ?? "").trim();
  if (!prompt) throw new EditError("Write what you want changed");
  return startRun({ projectId: req.params.id, prompt, model: req.body.model || undefined, agents: Number(req.body.agents) || "auto", context: String(req.body.context ?? "") });
}));
app.post("/api/runs/:run/stop", h(async (req) => stopRun(req.params.run)));
app.post("/api/runs/:run/continue", h((req) => continueRun(String(req.body.project), req.params.run)));
app.post("/api/projects/:id/runs/:run/undo", h((req) => undoRun(req.params.id, family(req.params.run))));
app.post("/api/projects/:id/export", h(async (req) => {
  const o = exportPrefs((await settings()).export, req.body); // what the request leaves out is as chosen on the Deliver page
  return startExport(await getProject(req.params.id), { ...o, format: o.format as Format, range: !!req.body.range, ...(req.body.lang ? { lang: code(req.body.lang) } : {}) });
}));
app.post("/api/projects/:id/duplicate", h(async (req) => { const p = await duplicateProject(req.params.id); return { id: p.id, name: p.name }; }));
app.post("/api/projects/:id/reveal", h(async (req) => {
  const name = path.basename(String(req.body.name ?? "")), full = dir(req.params.id, "exports", name);
  if (!name || !existsSync(full)) throw new EditError("That file is no longer there");
  show(full, true);
}));
app.post("/api/projects/:id/pitch", h(async (req) => ({ ids: await keepPitch(req.params.id, String(req.body.clip), "you") })));
app.post("/api/projects/:id/process", h((req) => processMedia(req.params.id, req.body.clips ?? [], String(req.body.effect), "you")));
app.post("/api/projects/:id/freeze", h((req) => freeze(req.params.id, String(req.body.clip), Number(req.body.frame), 1.5, "you")));
app.post("/api/projects/:id/reframe", h((req) => reframe(req.params.id, (req.body.clips ?? []).map(String), "you")));
app.get("/api/projects/:id/review", h(async (req) => reviewProject(await getProject(req.params.id))));
const code = (x: unknown) => { if (x && !isLang(x)) throw new EditError("Choose a language"); return x ? String(x) : ""; };
app.get("/api/projects/:id/languages", h((req) => languageState(req.params.id)));
app.post("/api/projects/:id/translate", h((req) => startTranslation(req.params.id, code(req.body.lang), ["replace", "none"].includes(req.body.show) ? req.body.show : "under", req.body.model || undefined)));
app.get("/api/projects/:id/dub", h(async (req) => { const info = await dubInfo(req.params.id, code(req.query.lang)), voices = await voicesFor(info.lang); return { ...info, voices, note: voices.length ? "" : noVoice(info.lang) }; }));
app.post("/api/projects/:id/dub", h((req) => dub(req.params.id, { lang: code(req.body.lang), voice: req.body.voice ? String(req.body.voice) : undefined, level: Number(req.body.level) }, "you")));
app.post("/api/projects/:id/undub", h((req) => removeDub(req.params.id, "you")));
app.post("/api/projects/:id/voice", h(async (req) => ({ file: await sample(req.params.id, code(req.body.lang), String(req.body.voice)) })));
app.get("/api/voices/:file", (req, res, next) => { try { res.sendFile(path.basename(voiceFile(req.params.file)), { root: voicesFolder }); } catch (e) { next(e); } });
app.get("/api/projects/:id/cleanup", h(async (req) => cleanup(await getProject(req.params.id))));
app.post("/api/projects/:id/speakers", h((req) => findSpeakers(req.params.id, Array.isArray(req.body.assets) ? req.body.assets.map(String) : undefined, Number(req.body.count) || 0, "you")));
app.post("/api/projects/:id/scenes", h(async (req) => ({ cuts: await splitScenes(req.params.id, String(req.body.clip), "you") })));
app.get("/api/projects/:id/frame/:frame", (req, res, next) => {
  const jpg = req.query.format === "jpg", small = Math.min(1280, Number(req.query.w) || 0);
  (small ? getProject(req.params.id).then((p) => renderFrame(p, Number(req.params.frame) || 0, small)) : snapshotFrame(req.params.id, Number(req.params.frame) || 0)).then(async (b) => {
    if (small) return void res.type("jpg").setHeader("Cache-Control", "no-cache").send(b);
    const name = (await getProject(req.params.id)).still ? (await getProject(req.params.id)).name.replace(/[^\p{L}\p{N} _-]/gu, "") : `frame ${req.params.frame}`;
    res.type(jpg ? "jpg" : "png").attachment(`${name}.${jpg ? "jpg" : "png"}`).send(jpg ? await toJpg(b) : b);
  }).catch(next);
});
app.get("/api/elements", h(async () => Object.fromEntries(ELEMENTS.map((e) => [e.name, compileMotion(e.code)]))));
app.get("/api/sounds", h((req) => searchSounds(String(req.query.q ?? ""), Number(req.query.longest) || 30, Number(req.query.page) || 1)));
app.get("/api/sounds/:sound/listen", (req, res, next) => { basicFile(req.params.sound).then((f) => res.sendFile(f), next); });
app.post("/api/projects/:id/sounds", h((req) => placeSound(req.params.id, String(req.body.sound), Number(req.body.at) || 0, {}, (ops, label) => commit(req.params.id, ops, label, "you")).then((id) => ({ id }))));
app.get("/api/library", h(() => listSaved()));
app.post("/api/projects/:id/library", h((req) => saveItem(req.params.id, req.body.clips ?? [], String(req.body.name ?? ""))));
app.post("/api/projects/:id/library/:item", h(async (req) => ({ ids: await insertSaved(req.params.id, req.params.item, Number(req.body.frame) || 0, "you", undefined, !!req.body.insert) })));
app.post("/api/library/:item/delete", h((req) => deleteSaved(req.params.item)));
app.post("/api/library/:item/rename", h((req) => renameSaved(req.params.item, String(req.body.name ?? ""))));
app.get("/api/projects/:id/history", h((req) => history(req.params.id)));
app.post("/api/projects/:id/history", h((req) => jump(req.params.id, Number(req.body.to))));
app.post("/api/exports/:x/cancel", h(async (req) => cancelExport(req.params.x)));
app.post("/api/exports/:x/restart", h((req) => restartExport(String(req.body.project), req.params.x)));
app.post("/api/exports/:x/dismiss", h((req) => dismissExport(String(req.body.project), req.params.x)));
app.post("/api/projects/:id/retry/:asset", h((req) => retryMedia(req.params.id, req.params.asset)));
app.get("/api/taste", h(() => tasteList()));
app.post("/api/taste", h((req) => changeTaste(req.body)));
app.get("/api/projects/:id/storage", h((req) => storage(req.params.id)));
app.post("/api/projects/:id/clean", h(async (req) => { stopCache(req.params.id); await clean(req.params.id); return storage(req.params.id); }));
app.post("/api/projects/:id/folder", h(async (req) => { await getProject(req.params.id); show(dir(req.params.id)); }));
app.post("/api/projects/:id/pick", h((req) => pickFiles(req.params.id, req.body.role === "reference" ? "reference" : undefined)));
app.post("/api/projects/:id/delete", h(async (req) => {
  if ((await listRuns(req.params.id)).some((r) => r.status === "running")) throw new EditError("Agents are still working on this project. Stop them first.");
  stopCache(req.params.id);
  for (const ws of rooms.get(req.params.id) ?? []) ws.close(4004, "Deleted");
  await deleteProject(req.params.id);
}));
shortRoutes(app, h);
app.get("/api/settings", h(async (req) => ({ settings: await publicSettings(), engines: await engines(req.query.fresh === "1"), makers: await imageMakers(), cutout: cutoutReady(), person: personReady(), power: { cores: cpus().length, memory: Math.round(totalmem() / 2 ** 30) } })));
app.post("/api/settings", h(async (req) => { const r = await saveSettings(req.body); if (req.body.keys || req.body.engine || req.body.provider || req.body.customBase) void engines(true); if (req.body.export) for (const id of rooms.keys()) emit(id, { type: "exportPrefs", prefs: r.export }); return r; }));
app.post("/api/person/model", h(async () => { await getPersonModel(); for (const id of rooms.keys()) void getProject(id).then(cutPeople).catch(() => {}); }));
app.post("/api/projects/:id/people", h((req) => retryPeople(req.params.id)));
app.get("/api/templates", h(() => templates()));
app.post("/api/templates/folder", h(async () => show(await templatesFolder())));
app.get("/api/models", h(() => modelsForKey()));
app.get("/api/projects/:id/stock", h((req) => searchStock(req.params.id, String(req.query.q ?? ""), req.query.kind === "photo" ? "photo" : "video", Number(req.query.page) || 1)));
app.post("/api/projects/:id/stock", h(async (req) => ({ id: await addStock(req.params.id, String(req.body.item), Number(req.body.at) || 0, Number(req.body.seconds) || undefined, "you") })));
app.post("/api/projects/:id/image", h(async (req) => { const p = await getProject(req.params.id), a = await makeImage(p.id, String(req.body.prompt ?? "").slice(0, 2000), shapeOf(p), req.body.by); return { id: await placePicture(p.id, a, Number(req.body.at) || 0, 3, "you", undefined, p.still ? "V1" : "V2") }; }));
app.post("/api/projects/:id/cutout", h(async (req) => {
  const p = await getProject(req.params.id), c = p.clips.find((x) => x.id === req.body.clip);
  if (c?.kind !== "image") throw new EditError("Select a picture first");
  const a = await cutOut(p.id, c.assetId!);
  await commit(p.id, [{ type: "update", id: c.id, patch: { assetId: a.id, fit: "contain", name: a.name.replace(/\.\w+$/, "") } }], "Remove background", "you");
}));
app.get("/api/projects/:id/size", h(async (req) => { const p = await getProject(req.params.id); return { length: projectDuration(p), fps: p.fps, updatedAt: p.updatedAt }; }));
app.get("/api/projects/:id/thumbnails", h(async (req) => Promise.all((await stillsOf(req.params.id)).map(async (s) => ({ ...s, busy: (await listRuns(s.id)).some((r) => r.status === "running") })))));
app.post("/api/projects/:id/thumbnails", h(async (req) => {
  const b = req.body, format = (b.format in STILLS ? b.format : "youtube") as StillFormat, brief = String(b.brief ?? "").trim().slice(0, 2000), count = b.ai ? Math.max(1, Math.min(4, Number(b.count) || 1)) : 1;
  const angles = ["the strongest moment of the video, one clear face or object", "curiosity: show the question or the contrast, not the answer", "bold type first, picture second", "the result or payoff, shown big"];
  const out = [];
  for (let i = 0; i < count; i++) {
    const p = await createStill(req.params.id, format, undefined, b.ai ? undefined : Number(b.at) || 0);
    out.push({ id: p.id });
    if (b.ai) await startRun({ projectId: p.id, agents: 1, model: b.model || undefined, prompt: `Design a finished thumbnail for this video.${brief ? ` What the person wants: ${brief}` : ""}${count > 1 ? ` This is option ${i + 1} of ${count}; make it clearly different from the others by building it around ${angles[i]}.` : ""}` });
  }
  return out;
}));
app.post("/api/projects/:id/grab", h(async (req) => { const a = await grabFrame(req.params.id, Number(req.body.at) || 0, req.body.media); return { id: await placePicture(req.params.id, a, 0, 1, "you", undefined, req.body.track === "V1" ? "V1" : "V2") }; }));

const send = { acceptRanges: true, dotfiles: "deny" as const, maxAge: "1h" };
app.get("/media/:id/:file", (req, res, next) => {
  try { res.sendFile(req.params.file, { ...send, root: mediaPath(req.params.id) }, (e) => { if (e && !res.headersSent) next(); }); } catch (e) { next(e); }
});
app.get("/exports/:id/:file", (req, res, next) => {
  try { res.sendFile(req.params.file, { ...send, root: dir(req.params.id, "exports") }, (e) => { if (e && !res.headersSent) next(); }); } catch (e) { next(e); }
});
app.get("/library/:id/:file", (req, res, next) => { res.sendFile(path.join(req.params.id, req.params.file), { ...send, root: libraryRoot }, (e) => { if (e && !res.headersSent) next(); }); });
app.get("/cache/:id/:file", (req, res, next) => {
  try { res.sendFile(req.params.file, { ...send, root: dir(req.params.id, "cache") }, (e) => { if (e && !res.headersSent) next(); }); } catch (e) { next(e); }
});
app.use(["/cache", "/library", "/media", "/exports", "/api"], (_q, res) => void res.status(404).json({ error: "Not found" }));

await serveApp(app, http);
app.use((e: Error, _q: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) return next(e);
  if (!(e instanceof EditError)) console.error(e);
  res.status(e instanceof EditError ? 400 : 500).json({ error: e.message });
});

const wss = new WebSocketServer({ noServer: true });
const rooms = new Map<string, Set<import("ws").WebSocket>>();
onFinished((r) => void autoExport(r));
onSaved((p) => { void writeGraphics(p).catch(() => {}); void cutPeople(p); });
onMessage((id, msg) => {
  if (msg.type === "project" && rooms.get(id)?.size) schedule(id, msg.change ? 900 : 3000);
  const room = rooms.get(id);
  if (!room?.size) return;
  const s = JSON.stringify(msg);
  for (const ws of room) ws.send(s);
});
http.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url ?? "/", "http://x");
  if (url.pathname !== "/ws") return; // Vite's own live-reload socket
  if (!HOSTS.has(req.headers.host ?? "") || !sameOrigin(req.headers.origin)) return void socket.destroy();
  wss.handleUpgrade(req, socket, head, async (ws) => {
    const id = url.searchParams.get("project") ?? "";
    try {
      const [snap, runs] = [await snapshot(id), await listRuns(id)];
      await recover(id);
      void learn(id);
      if (!rooms.has(id)) rooms.set(id, new Set());
      rooms.get(id)!.add(ws);
      ws.on("close", () => { rooms.get(id)?.delete(ws); if (!rooms.get(id)?.size) stopCache(id); });
      void upgradeCopies(id);
      void getProject(id).then(cutPeople);
      ws.send(JSON.stringify({ type: "people", people: peopleState(id) }));
      schedule(id, 800);
      ws.send(JSON.stringify(snap));
      ws.send(JSON.stringify({ type: "runs", runs }));
      ws.send(JSON.stringify({ type: "cache", cache: cacheState(id) }));
      ws.send(JSON.stringify({ type: "exports", exports: await allExports(id) }));
      for (const t of troubles(id)) ws.send(JSON.stringify(t));
    } catch (e) { if (!(e instanceof EditError)) console.error(e); ws.close(4004, e instanceof EditError ? e.message.slice(0, 120) : "The project could not be opened"); }
  });
});

http.on("error", (e: NodeJS.ErrnoException) => {
  console.error(e.code === "EADDRINUSE" ? `Port ${PORT} is in use. Is the editor already open? (Set PORT to use another one.)` : e);
  process.exit(1);
});
http.listen(PORT, "127.0.0.1", () => {
  console.log(`\n  PromptVideoEditor is ready: http://localhost:${PORT}\n  Keep this window open while you edit. Ctrl+C stops it.\n`);
  if (process.env.EDITOR_OPEN) openPage(`http://localhost:${PORT}`);
  getBundle().then(() => console.log("  Renderer ready"), (e) => console.error("Renderer failed to build:", e.message));
});

let closing = false;
const quit = async () => {
  if (closing) return;
  closing = true;
  await Promise.race([Promise.all([closeRuns(), flush(), closeRenderer()]), new Promise((r) => setTimeout(r, 4000))]);
  process.exit(0);
};
process.on("SIGINT", quit);
process.on("SIGTERM", quit);
process.on("SIGHUP", quit); // the window it runs in was closed
// A background job that fails must not take the editor, and everyone's unsaved work, down with it.
process.on("unhandledRejection", (e) => console.error("Something failed in the background:", e));
