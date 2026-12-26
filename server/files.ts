// Where things are on disk, and how much room they take.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { constants } from "node:fs";
import { copyFile, mkdir, readdir, rm, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { type Project, allClips } from "../shared/model.ts";
import { EditError } from "../shared/ops.ts";
import { place } from "./jobs.ts";
import { exec, importPath, mediaPath } from "./media.ts";
import { exporting } from "./render.ts";
import { createProject, dir, forget, getProject, listProjects } from "./store.ts";

/** Show a folder or file in Explorer / Finder. */
export function show(target: string, select = false) {
  if (!existsSync(target)) throw new EditError("That is no longer there");
  const [cmd, args] = process.platform === "win32" ? ["explorer.exe", select ? ["/select,", target] : [target]] : process.platform === "darwin" ? ["open", select ? ["-R", target] : [target]] : ["xdg-open", [select ? path.dirname(target) : target]];
  spawn(cmd as string, args as string[], { detached: true, stdio: "ignore" }).unref();
}

/** Open the editor in the usual browser. */
export function openPage(url: string) {
  const [cmd, args] = process.platform === "win32" ? ["explorer.exe", [url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  spawn(cmd as string, args as string[], { detached: true, stdio: "ignore" }).on("error", () => {}).unref();
}

async function size(folder: string, test: (f: string) => boolean = () => true): Promise<number> {
  let n = 0;
  for (const e of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
    const f = path.join(folder, e.name);
    if (e.isDirectory()) n += await size(f, test);
    else if (test(e.name)) n += (await stat(f).catch(() => null))?.size ?? 0;
  }
  return n;
}
const light = (f: string) => /^m_[a-z0-9]+\.(view\.mp4|mini\.mp4|proxy\.mp4|strip\.jpg|peaks|db|listen\.wav|person\.png|sdr\.mp4|sound-\w+\.m4a|object-[\w-]+\.mp4|person-\d+-\d+\.mp4)$/.test(f);

export async function storage(pid: string) {
  const p = await getProject(pid), media = dir(pid, "media"), used = new Set(p.assets.map((a) => a.id));
  return {
    folder: dir(pid), originals: await size(media, (f) => !light(f) && used.has(f.split(".")[0])), previews: await size(media, (f) => light(f) && used.has(f.split(".")[0])),
    unused: await size(media, (f) => !used.has(f.split(".")[0])), smooth: (await size(dir(pid, "cache"))) + (await size(dir(pid, "parts"))), exports: await size(dir(pid, "exports")),
  };
}
/** Remove what can be made again: the smooth preview, kept pieces of exports, and files of media that was deleted from the project. */
export async function clean(pid: string) {
  const p = await getProject(pid), used = new Set(p.assets.map((a) => a.id)), media = dir(pid, "media");
  if (exporting(pid)) throw new EditError("An export is using these files. Try again when it is done.");
  for (const f of ["cache", "parts"]) await rm(dir(pid, f), { recursive: true, force: true });
  for (const f of await readdir(media).catch(() => [] as string[])) if (!used.has(f.split(".")[0]) && !/^(font|lut)_/.test(f)) await unlink(path.join(media, f)).catch(() => {});
}
/** A second project with the same edit, to try another direction. Originals are linked, so it takes little room. */
export async function duplicateProject(pid: string) {
  const { id: _id, name, updatedAt: _u, still: _s, from: _f, trial: _t, ...rest } = await getProject(pid);
  if (rest.assets.some((a) => a.status === "processing")) throw new EditError("Some media is still being prepared. Try again in a moment.");
  const p = await createProject(`${name} copy`.slice(0, 80), structuredClone(rest));
  try {
    const originals = new Set(rest.assets.map((a) => a.file));
    for (const f of await readdir(dir(pid, "media")).catch(() => [] as string[])) {
      if (!rest.assets.some((a) => a.id === f.split(".")[0]) && !/^(font|lut)_/.test(f)) continue;
      const from = mediaPath(pid, f), to = mediaPath(p.id, f);
      // light copies may be made again in place, so each project needs its own
      if (originals.has(f)) await place(from, to); else await copyFile(from, to, constants.COPYFILE_FICLONE);
    }
  } catch (e) { await deleteProject(p.id); throw e; }
  return p;
}
export async function deleteProject(pid: string) {
  const p = await getProject(pid).catch(() => null); // a damaged project can be deleted too
  if (!p?.still) for (const s of await listProjects(true)) if (s.of === pid) await deleteProject(s.id);
  const folder = dir(pid);
  await forget(pid);
  await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}

/** The code of every motion graphic, as files you can read and keep. */
const written = new Map<string, string>();
export async function writeGraphics(p: Project) {
  const all = allClips(p.clips).filter((c) => c.kind === "motion" && c.code), sum = JSON.stringify(all.map((c) => [c.name, c.code]));
  if (written.get(p.id) === sum) return;
  written.set(p.id, sum);
  const folder = dir(p.id, "graphics"), keep = new Set<string>();
  if (all.length) await mkdir(folder, { recursive: true });
  for (const c of all) {
    let name = c.name.replace(/[^\p{L}\p{N} _-]/gu, "").trim().slice(0, 50) || "Graphic";
    for (let i = 2, b = name; keep.has(name + ".tsx"); i++) name = `${b} ${i}`;
    keep.add(name + ".tsx");
    await writeFile(path.join(folder, name + ".tsx"), c.code!);
  }
  for (const f of await readdir(folder).catch(() => [] as string[])) if (f.endsWith(".tsx") && !keep.has(f)) await unlink(path.join(folder, f)).catch(() => {});
}

/** The normal Windows "Open file" window. Files picked here are linked, not copied, when they are on the same drive. */
export async function pickFiles(pid: string, role?: "reference") {
  if (process.platform !== "win32") return { supported: false, added: 0 };
  await getProject(pid);
  const filter = "Media|*.mp4;*.mov;*.mkv;*.webm;*.avi;*.m4v;*.mts;*.mp3;*.wav;*.m4a;*.aac;*.flac;*.ogg;*.png;*.jpg;*.jpeg;*.webp;*.gif;*.heic;*.heif|All files|*.*";
  const script = `[Console]::OutputEncoding=[Text.Encoding]::UTF8;Add-Type -AssemblyName System.Windows.Forms;$o=New-Object Windows.Forms.Form -Property @{TopMost=$true;ShowInTaskbar=$false;Opacity=0;StartPosition='CenterScreen'};$o.Show();$o.Activate();$d=New-Object Windows.Forms.OpenFileDialog;$d.Multiselect=$true;$d.Title='${role ? "Choose a style reference" : "Import media"}';$d.Filter='${filter}';if($d.ShowDialog($o) -eq 'OK'){$d.FileNames -join [char]10};$o.Close()`;
  const out = (await exec("powershell.exe", ["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-Command", script])).toString("utf8");
  const files = out.split("\n").map((f) => f.trim()).filter((f) => f && existsSync(f));
  const failed: string[] = [];
  for (const f of files) await importPath(pid, f, role).catch((e) => failed.push(`${path.basename(f)}: ${e.message}`));
  if (failed.length) throw new EditError(failed.join(". "));
  return { supported: true, added: files.length };
}
