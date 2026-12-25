// The editor's own page. Normally a small finished build, made again only when its files change;
// with EDITOR_DEV=1 (npm run dev) Vite serves the source and reloads it on every change.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import type { Server } from "node:http";
import path from "node:path";
import express, { type Express } from "express";
import { CACHE, ROOT } from "./store.ts";

const configFile = path.join(ROOT, "vite.config.ts");
/** Changes when any of these files change. */
export async function fingerprint(folders: string[]): Promise<string> {
  const h = createHash("sha1");
  const walk = async (f: string): Promise<void> => {
    const s = await stat(f).catch(() => null);
    if (!s) return;
    if (s.isDirectory()) { for (const x of (await readdir(f)).sort()) await walk(path.join(f, x)); return; }
    h.update(`${path.relative(ROOT, f)} ${s.size} ${Math.round(s.mtimeMs)}\n`);
  };
  for (const f of folders) await walk(path.join(ROOT, f));
  return h.digest("hex").slice(0, 16);
}

/** Make a folder once for a given state of the source, and reuse it on later starts. */
export async function kept(name: string, folders: string[], make: (out: string) => Promise<unknown>): Promise<string> {
  const shipped = path.join(ROOT, ".cache", name);
  if (process.env.EDITOR_BUILT && existsSync(path.join(shipped, ".made"))) return shipped; // an installed copy: made once, when it was packed
  const out = path.join(CACHE, name), mark = path.join(out, ".made"), print = await fingerprint([...folders, "package-lock.json"]);
  if ((await readFile(mark, "utf8").catch(() => "")) === print) return out;
  const fresh = `${out}-${process.pid}`;
  await rm(fresh, { recursive: true, force: true });
  await make(fresh);
  await writeFile(path.join(fresh, ".made"), print);
  await rm(out, { recursive: true, force: true });
  await rename(fresh, out);
  return out;
}

export const makeApp = () => kept("app", ["src", "shared", "index.html", "vite.config.ts"], async (outDir) => { const { build } = await import("vite"); await build({ root: ROOT, configFile, logLevel: "warn", build: { outDir, emptyOutDir: true } }); });

export async function serveApp(app: Express, http: Server) {
  if (!process.env.EDITOR_DEV) {
    try {
      const out = await makeApp();
      app.use("/assets", express.static(path.join(out, "assets"), { immutable: true, maxAge: "1y", fallthrough: false }));
      app.use((req, res, next) => { if (req.method !== "GET" || !existsSync(path.join(out, "index.html"))) return next(); res.setHeader("Cache-Control", "no-cache"); res.sendFile("index.html", { root: out }); });
      return;
    } catch (e) { console.error("The light build failed, so the source is served instead:", (e as Error).message); }
  }
  const { createServer } = await import("vite");
  const vite = await createServer({ root: ROOT, configFile, appType: "spa", server: { middlewareMode: true, hmr: { server: http } } });
  app.use(vite.middlewares);
}
