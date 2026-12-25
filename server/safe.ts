// Files that must never be lost. A new version is written beside the old one, pushed to the disk and then put in
// its place in one step, so a crash or a power cut leaves either the old file or the new one, never half of one.
import { copyFile, link, open, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { EditError } from "../shared/ops.ts";

/** The steps that touch the disk; tests replace them to act out a full or locked disk. */
export const io = { open, rename, link, copyFile };
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const BUSY = new Set(["EBUSY", "EPERM", "EACCES"]), codeOf = (e: unknown) => (e as NodeJS.ErrnoException)?.code ?? "";

/** Something went wrong with the disk, in words a person can act on. */
export class DiskError extends EditError {}
export function plain(e: unknown, what = "the file"): string {
  const c = codeOf(e);
  return c === "ENOSPC" || c === "EDQUOT" || /no space left on device/i.test((e as Error)?.message ?? "") ? "The disk is full. Free some space"
    : BUSY.has(c) ? `Another program is using ${what}, or it may not be changed` : c === "EROFS" ? "The disk can only be read, not written" : c === "ENOENT" || c === "ENODEV" || c === "EIO" ? `${what} could not be reached. Is the disk still connected?` : (e as Error)?.message ?? String(e);
}

/** Rename, waiting briefly while a virus scanner, backup or search index has the file open (common on Windows). */
export async function swap(from: string, to: string, patience = 1500) {
  const end = Date.now() + patience;
  for (let ms = 10; ; ms = Math.min(250, ms * 2)) try { return await io.rename(from, to); } catch (e) { if (!BUSY.has(codeOf(e)) || Date.now() > end) throw e; await pause(ms); }
}

const lines = new Map<string, Promise<unknown>>();
/** Replace a file whole. `keep` leaves the version before it beside it as .bak. Writes to one file wait for each other. */
export function replaceFile(file: string, data: string, o: { keep?: boolean; mode?: number } = {}): Promise<void> {
  const job = (lines.get(file) ?? Promise.resolve()).catch(() => {}).then(async () => {
    const tmp = file + ".tmp";
    try {
      const f = await io.open(tmp, "w", o.mode);
      try { await f.writeFile(data); await f.sync(); } finally { await f.close(); }
      if (o.keep) await second(file).catch(() => {}); // a missing second copy must not stop the first from being saved
      await swap(tmp, file);
    } catch (e) { throw Object.assign(new DiskError(plain(e, path.basename(file))), { code: codeOf(e) }); }
  });
  lines.set(file, job);
  void job.catch(() => {}).then(() => { if (lines.get(file) === job) lines.delete(file); });
  return job;
}
/** Bring the second copy up to date, once things are quiet. A real copy: damage to one does not reach the other. */
export function mirror(file: string): Promise<void> {
  const job = (lines.get(file) ?? Promise.resolve()).catch(() => {}).then(async () => { await io.copyFile(file, file + ".bak.new"); await swap(file + ".bak.new", file + ".bak", 200); }).catch(() => {}); // the older copy is still there
  lines.set(file, job);
  void job.then(() => { if (lines.get(file) === job) lines.delete(file); });
  return job;
}
/** Give the current version a second name. It costs nothing: the next save leaves this one untouched. */
async function second(file: string) {
  const bak = file + ".bak", next = bak + ".new";
  await rm(next, { force: true });
  await io.link(file, next).catch((e) => (codeOf(e) === "ENOENT" ? Promise.reject(e) : io.copyFile(file, next)));
  await swap(next, bak, 200);
}

const parse = <T>(s: string, valid: (x: any) => boolean): T | null => { try { const x = JSON.parse(s); return valid(x) ? x : null; } catch { return null; } };
async function read(file: string): Promise<string | null> {
  for (let n = 0; ; n++) try { return await readFile(file, "utf8"); } catch (e) {
    if (["ENOENT", "ENOTDIR"].includes(codeOf(e))) return null;
    if (!BUSY.has(codeOf(e)) || n > 8) throw new DiskError(plain(e, path.basename(file))); // in use is not the same as damaged
    await pause(100);
  }
}
/** `ok`: fine. `restored`: it was damaged or gone, and this is the last good version. `damaged`: nothing readable is left. `none`: there never was one. */
export type Found<T> = { value: T | null; state: "ok" | "restored" | "damaged" | "none" };
/** Look at a file and the copies beside it, without changing anything. */
export async function peek<T>(file: string, valid: (x: any) => boolean = (x) => !!x && typeof x === "object", age: (x: T) => number = () => 0): Promise<Found<T>> {
  const now = await read(file), tmp = await read(file + ".tmp"), main = now === null ? null : parse<T>(now, valid), next = tmp === null ? null : parse<T>(tmp, valid);
  // A complete new version that never got into place holds the latest work.
  if (main) return { value: next && age(next) > age(main) ? next : main, state: "ok" };
  const bak = await read(file + ".bak"), old = bak === null ? null : parse<T>(bak, valid);
  const best = next && (!old || age(next) >= age(old)) ? next : old;
  if (best) return { value: best, state: now === null && next === best ? "ok" : "restored" };
  return { value: null, state: now === null && tmp === null && bak === null ? "none" : "damaged" };
}
/** Read a file, putting the last good version back if it is damaged. The damaged file is kept, never thrown away. */
export async function readSafe<T>(file: string, valid?: (x: any) => boolean, age?: (x: T) => number): Promise<Found<T>> {
  const r = await peek<T>(file, valid, age);
  if (r.state !== "restored") return r;
  await setAside(file);
  await replaceFile(file, JSON.stringify(r.value)).catch(() => {}); // the next save tries again
  return r;
}
/** Keep a copy of a damaged file under a name nothing else uses. */
export async function setAside(file: string) {
  const e = path.extname(file), to = `${file.slice(0, -e.length || undefined)}.damaged-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-")}${e}`;
  await io.copyFile(file, to).catch((x) => { if (codeOf(x) !== "ENOENT") console.error("Could not keep the damaged file:", x.message); });
}
