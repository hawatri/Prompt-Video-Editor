// A whole project as one file, to move it to another computer or keep it. It is a plain tar archive, which any
// unpacking program opens too.
import { graphic } from "./motion.ts";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { Readable, Writable } from "node:stream";
import { type Project, allClips, uid } from "../shared/model.ts";
import { EditError } from "../shared/ops.ts";
import { deleteProject } from "./files.ts";
import { createProject, dir, getProject } from "./store.ts";

const BLOCK = 512, pad = (n: number) => (BLOCK - (n % BLOCK)) % BLOCK;
export function header(name: string, size: number): Buffer {
  const b = Buffer.alloc(BLOCK);
  b.write(name, 0, 100, "utf8"); b.write("0000644\0", 100); b.write("0000000\0", 108); b.write("0000000\0", 116);
  if (size < 8 ** 11) b.write(size.toString(8).padStart(11, "0") + "\0", 124); else { b[124] = 0x80; b.writeBigUInt64BE(BigInt(size), 128); }
  b.write(Math.floor(Date.now() / 1000).toString(8).padStart(11, "0") + "\0", 136); b.write("        ", 148); b.write("0", 156); b.write("ustar\u000000", 257);
  b.write(b.reduce((n, x) => n + x, 0).toString(8).padStart(6, "0") + "\0 ", 148);
  return b;
}
export function readHeader(b: Buffer): { name: string; size: number } | null {
  if (b.every((x) => x === 0)) return null;
  const sum = parseInt(b.toString("latin1", 148, 154), 8), real = b.reduce((n, x, i) => n + (i >= 148 && i < 156 ? 32 : x), 0);
  if (sum !== real) throw new EditError("This project file is damaged");
  return { name: b.toString("utf8", 0, 100).replace(/\0.*$/s, ""), size: b[124] & 0x80 ? Number(b.readBigUInt64BE(128)) : parseInt(b.toString("latin1", 124, 135), 8) || 0 };
}

const NAME = /^media\/[\w][\w.-]{0,95}$/;
export async function packProject(pid: string, out: Writable) {
  const p = await getProject(pid);
  if (p.assets.some((a) => a.status === "processing")) throw new EditError("Some media is still being prepared. Try again in a moment.");
  const write = (b: Buffer | string) => new Promise<void>((ok, no) => out.write(b, (e) => (e ? no(e) : ok())));
  const json = Buffer.from(JSON.stringify(p)), used = new Set(p.assets.map((a) => a.id));
  await write(header("project.json", json.length)); await write(json); await write(Buffer.alloc(pad(json.length)));
  for (const f of await readdir(dir(pid, "media")).catch(() => [] as string[])) {
    if (!NAME.test("media/" + f) || !(used.has(f.split(".")[0]) || /^(font|lut)_/.test(f)) || /^part-|\.listen\.wav$/.test(f)) continue;
    const full = dir(pid, "media", f), { size } = await stat(full);
    await write(header("media/" + f, size));
    let sent = 0;
    for await (const chunk of createReadStream(full, { end: Math.max(0, size - 1) })) { if (!size) break; sent += chunk.length; await write(chunk); }
    if (sent !== size) throw new Error(`${f} changed while it was read`);
    await write(Buffer.alloc(pad(size)));
  }
  await write(Buffer.alloc(BLOCK * 2));
}

export async function unpackProject(input: Readable): Promise<Project> {
  let have = Buffer.alloc(0), p: Project | null = null;
  const it = input[Symbol.asyncIterator]();
  const more = async () => { const r = await it.next(); if (r.done) return false; have = have.length ? Buffer.concat([have, r.value]) : r.value; return true; };
  const take = async (n: number) => { while (have.length < n) if (!(await more())) throw new EditError("This project file is not complete"); const b = have.subarray(0, n); have = have.subarray(n); return b; };
  try {
    for (;;) {
      const h = readHeader(await take(BLOCK));
      if (!h) break;
      if (!p) {
        if (h.name !== "project.json" || h.size > 2e8) throw new EditError("This is not a project file of this editor");
        const old = JSON.parse((await take(h.size)).toString("utf8")) as Project;
        await take(pad(h.size));
        if (!Array.isArray(old.clips) || !Array.isArray(old.assets) || !Array.isArray(old.tracks) || old.assets.some((a) => !NAME.test("media/" + a.file))) throw new EditError("This is not a project file of this editor");
        // code of graphics is compiled again when the project is saved here, never taken from the file
        const { id: _i, updatedAt: _u, still: _s, from: _f, name, ...rest } = old;
        for (const c of [rest.clips, ...(rest.sheets ?? []).map((s) => s.clips)].flatMap(allClips)) { delete c.compiled; delete c.controls; if (c.code) Object.assign(c, graphic(c.code)); }
        p = await createProject(String(name).slice(0, 80) || "Untitled", rest);
        await mkdir(dir(p.id, "media"), { recursive: true });
        continue;
      }
      if (!NAME.test(h.name)) throw new EditError("This project file holds something unexpected, so it was not opened");
      const to = createWriteStream(path.join(dir(p.id, "media"), path.basename(h.name)));
      const put = (b: Buffer) => new Promise<void>((ok, no) => to.write(b, (e) => (e ? no(e) : ok())));
      let left = h.size;
      try { while (left) { if (!have.length && !(await more())) throw new EditError("This project file is not complete"); const b = have.subarray(0, left); have = have.subarray(b.length); left -= b.length; await put(b); } }
      finally { await new Promise<void>((ok) => to.end(() => ok())); }
      await take(pad(h.size));
    }
    if (!p) throw new EditError("This file is empty");
    return p;
  } catch (e) { if (p) await deleteProject(p.id).catch(() => rm(dir(p!.id), { recursive: true, force: true })); throw e; }
}
export const packName = (p: Project) => `${p.name.replace(/[^\p{L}\p{N} _-]/gu, "").trim().slice(0, 60) || uid("project")}.pvproject`;
