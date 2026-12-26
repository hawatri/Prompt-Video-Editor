// Look at a web page the way a visitor does: pictures of its parts and what it says, as material for a video.
// It runs in the small hidden browser that also draws exports, in a fresh profile, and may only load from the open internet.
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ensureBrowser } from "@remotion/renderer";
import { WebSocket } from "ws";
import { freeSpot, lineUp } from "../shared/canvas.ts";
import { uid } from "../shared/model.ts";
import { EditError, type Op, applyOps } from "../shared/ops.ts";
import { onInternet } from "./brands.ts";
import { calm, importFile } from "./media.ts";
import { type Author, commit, emit, getProject } from "./store.ts";

export type Page = { url: string; title: string; about: string; parts: { title: string; text: string }[]; pictures: { name: string; id: string }[] };
export function address(s: string): URL {
  let u: URL; try { u = new URL(/^https?:\/\//i.test(s.trim()) ? s.trim() : `https://${s.trim()}`); } catch { throw new EditError("That is not a web address"); }
  if (!u.hostname.includes(".") || u.username || u.password) throw new EditError("That is not a web address");
  return u;
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* What runs inside the page. */
const TIDY = `(() => { const s = document.createElement("style"); s.textContent = '[id*="cookie" i],[class*="cookie" i],[id*="consent" i],[class*="consent" i],#onetrust-consent-sdk,.cky-consent-container,#CybotCookiebotDialog,[class*="intercom" i],[id*="chat-widget" i]{display:none!important} html{scroll-behavior:auto!important}'; document.documentElement.append(s); })()`;
const READ = `(() => {
  const t = (e) => (e?.innerText ?? "").replace(/\\s+/g, " ").trim(), seen = new Set(), parts = [], H = document.documentElement.scrollHeight, tops = [0];
  for (const h of document.querySelectorAll("h1,h2,h3")) { const name = t(h), r = h.getBoundingClientRect(); if (!name || name.length > 160 || !r.width || seen.has(name)) continue; seen.add(name); let text = "", e = h; for (let i = 0; i < 3 && !text; i++) { e = e.parentElement; if (!e || e === document.body) break; text = [...e.querySelectorAll("p,li")].map(t).filter((x) => x.length > 20 && x !== name).slice(0, 4).join(" "); } parts.push({ title: name, text: text.slice(0, 420) }); }
  for (const e of document.querySelectorAll("main section, body > section, main > div > *, main > *, article > *, h2")) { const r = e.getBoundingClientRect(); if (r.width > innerWidth * .5 && (r.height > 300 || e.tagName === "H2")) tops.push(Math.round(r.top + scrollY - (e.tagName === "H2" ? 140 : 0))); }
  const at = []; for (const y of tops.sort((a, b) => a - b)) if (y >= 0 && (!at.length || y - at[at.length - 1] > 620)) at.push(Math.min(y, Math.max(0, H - innerHeight)));
  const m = (n) => document.querySelector('meta[name="' + n + '"],meta[property="' + n + '"]')?.content ?? "";
  return { title: (m("og:site_name") || document.title).slice(0, 120), about: (m("description") || m("og:description")).slice(0, 400), parts: parts.slice(0, 24), at: [...new Set(at)], height: H };
})()`;

async function look(url: URL): Promise<{ read: Omit<Page, "pictures"> & { at: number[]; height: number }; shots: { name: string; data: Buffer }[] }> {
  const { path: bin } = (await ensureBrowser({ logLevel: "error" })) as { path: string }, work = await mkdtemp(path.join(tmpdir(), "cve-site-"));
  const c = spawn(bin, ["--headless", "--remote-debugging-port=0", `--user-data-dir=${work}`, "--mute-audio", "--hide-scrollbars", "--no-first-run", "--disable-extensions", "--disable-background-networking", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp", ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"], { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
  calm(c.pid);
  let ws: WebSocket | undefined;
  try {
    const where = await new Promise<string>((ok, no) => { let s = ""; const t = setTimeout(() => no(new EditError("The hidden browser did not start")), 30_000); c.stderr.on("data", (d) => { s += d; const m = /DevTools listening on (ws:\/\/\S+)/.exec(s); if (m) { clearTimeout(t); ok(m[1]); } }); c.once("error", () => { clearTimeout(t); no(new EditError("The hidden browser did not start")); }); c.once("exit", () => { clearTimeout(t); no(new EditError("The hidden browser stopped")); }); });
    ws = new WebSocket(where, { perMessageDeflate: false, maxPayload: 200e6 }); await new Promise((ok, no) => { ws!.once("open", ok); ws!.once("error", no); });
    let n = 0, sid = "", refused = ""; const open = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>(), known = new Map<string, Promise<boolean>>();
    const send = (method: string, params: object = {}, session = sid) => new Promise<any>((ok, no) => { const id = ++n, t = setTimeout(() => { open.delete(id); no(new EditError("The page did not answer in time")); }, 45_000); open.set(id, { ok: (v) => { clearTimeout(t); ok(v); }, no: (e) => { clearTimeout(t); no(e); } }); ws!.send(JSON.stringify({ id, method, params, ...(session ? { sessionId: session } : {}) })); });
    ws.on("message", (d) => {
      const m = JSON.parse(String(d));
      if (m.id) { const p = open.get(m.id); open.delete(m.id); if (m.error) p?.no(new Error(m.error.message)); else p?.ok(m.result); return; }
      if (m.method !== "Fetch.requestPaused") return;
      // Every address the page asks for is looked up: a page must not reach this computer or the home network.
      const { requestId, request, resourceType } = m.params; let u: URL | null = null; try { u = new URL(request.url); } catch { /* refused below */ }
      const fine = u && /^https?:$/.test(u.protocol) && resourceType !== "Media" ? known.get(u.hostname) ?? known.set(u.hostname, onInternet(u.hostname).then(() => true, () => false)).get(u.hostname)! : Promise.resolve(u?.protocol === "data:");
      void fine.then((y) => { if (!y && resourceType === "Document" && !refused) refused = u?.hostname ?? "that address"; return send(y ? "Fetch.continueRequest" : "Fetch.failRequest", y ? { requestId } : { requestId, errorReason: "AccessDenied" }, m.sessionId); }).catch(() => {});
    });
    const { targetId } = await send("Target.createTarget", { url: "about:blank" }, ""); sid = (await send("Target.attachToTarget", { targetId, flatten: true }, "")).sessionId;
    await send("Browser.setDownloadBehavior", { behavior: "deny" }, "").catch(() => {});
    await Promise.all([send("Page.enable"), send("Network.enable"), send("Fetch.enable", { patterns: [{ urlPattern: "*" }] }), send("Network.setBlockedURLs", { urls: ["ws://*", "wss://*"] }).catch(() => {}), send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1.5, mobile: false })]);
    const js = async (expression: string) => (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result?.value, shot = async (clip?: object) => Buffer.from((await send("Page.captureScreenshot", { format: "jpeg", quality: 90, ...(clip ? { clip, captureBeyondViewport: true } : {}) })).data, "base64");
    const settle = async (most: number) => { for (const end = Date.now() + most; Date.now() < end; await wait(250)) if (await js("document.readyState === 'complete' && [...document.images].filter((i) => i.getBoundingClientRect().top < innerHeight * 1.2).every((i) => i.complete)")) break; await wait(500); };
    const went = await send("Page.navigate", { url: url.href });
    if (refused) throw new EditError("That address is not on the internet"); if (went.errorText) throw new EditError(`${url.hostname} could not be opened`);
    await settle(15_000); await js(TIDY);
    // walk through once, so that pictures load and parts that appear on scrolling are there
    await js(`(async () => { for (let y = 0; y < Math.min(document.documentElement.scrollHeight, 14000); y += 600) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 140)); } scrollTo(0, 0); })()`); await wait(400);
    const read = await js(READ), shots: { name: string; data: Buffer }[] = [];
    if (!read || (!read.parts.length && !read.about && read.height < 200)) throw new EditError("There is nothing to see on that page");
    for (const [i, y] of (read.at as number[]).slice(0, 8).entries()) { await js(`scrollTo(0, ${y})`); await settle(2500); shots.push({ name: i ? `Page part ${i + 1}` : "Page top", data: await shot() }); }
    await js("scrollTo(0, 0)"); await wait(200); shots.push({ name: "Whole page", data: await shot({ x: 0, y: 0, width: 1440, height: Math.min(7000, Math.max(900, read.height)), scale: 1 / 1.5 }) });
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2.5, mobile: true }); await wait(900); await js(TIDY); shots.push({ name: "On a phone", data: await shot() });
    return { read: { ...read, url: url.href }, shots };
  } finally { ws?.close(); c.kill(); await new Promise<void>((ok) => { if (c.exitCode !== null) return ok(); c.once("exit", () => ok()); setTimeout(ok, 3000); }); await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => {}); }
}
export const pageText = (s: Page) => [`${s.title}, ${s.url}`, s.about, ...s.parts.map((x) => `- ${x.title}${x.text ? `: ${x.text}` : ""}`), s.pictures.length ? `Pictures now in the project: ${s.pictures.map((x) => `${x.id} ${x.name}`).join(", ")}` : ""].filter(Boolean).join("\n");
/** Look, bring the pictures into Media, and lay everything on the board. */
export async function readSite(pid: string, where: string, author: Author, runId?: string): Promise<Page> {
  const url = address(where), tell = (progress: number | null, error?: string) => emit(pid, { type: "task", task: { id: "site", label: `Looking at ${url.hostname}`, progress, error } });
  await onInternet(url.hostname); tell(0);
  const work = await mkdtemp(path.join(tmpdir(), "cve-shots-"));
  try {
    const { read, shots } = await look(url), pictures: Page["pictures"] = [], short = url.hostname.replace(/^www\./, "");
    for (const s of shots) { const f = path.join(work, `${s.name}.jpg`); await writeFile(f, s.data); pictures.push({ name: s.name, id: (await importFile(pid, `${short}, ${s.name}.jpg`, f)).id }); }
    const page: Page = { url: read.url, title: read.title, about: read.about, parts: read.parts, pictures };
    let p = await getProject(pid); const ops: Op[] = [], mine: string[] = [], put = (patch: object, w: number, h: number) => { const id = uid("n"), op: Op = { type: "card", id, patch: { ...freeSpot(p, w, h), w, h, ...patch } }; p = applyOps(p, [op]).project; ops.push(op); mine.push(id); };
    put({ kind: "title", text: read.title || short }, 480, 60);
    put({ kind: "note", text: [read.about, url.href].filter(Boolean).join("\n\n"), color: "#7cc7ff" }, 260, 180);
    for (const x of read.parts.slice(0, 10)) put({ kind: "note", text: `${x.title}${x.text ? `\n\n${x.text.slice(0, 160)}` : ""}` }, 220, 160);
    for (const x of pictures) put({ kind: "media", assetId: x.id }, x.name === "On a phone" ? 130 : 300, x.name === "On a phone" ? 281 : x.name === "Whole page" ? 300 : 188);
    for (const op of lineUp(p.cards!.filter((c) => mine.includes(c.id)))) ops.push(op);
    await commit(pid, ops, `Look at ${short}`, author, runId); tell(null);
    return page;
  } catch (e) { tell(null, (e as Error).message); throw e; } finally { await rm(work, { recursive: true, force: true }).catch(() => {}); }
}
