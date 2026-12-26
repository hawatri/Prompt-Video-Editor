// Builds what people download: a setup program for Windows, a disk image for macOS, a .tar.gz for Linux, each for the
// computer it runs on. The result holds its own Node.js and FFmpeg, so nothing has to be installed first.
//   node installer/build.mjs                    everything, into dist/   (used by .github/workflows/installer.yml)
//   --stage-only   stop before the package      --out <folder>   somewhere else than dist/
// To try the parts without downloading or installing anything:
//   --node <file>  --ffmpeg <folder>  --browser <folder .remotion>  --no-modules
// Layout: runtime/ Node.js, bin/ FFmpeg, app/ the editor with its packages, licenses/. Nothing of the person is ever in there.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, cpSync, createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { icons } from "./icons.mjs";

const here = import.meta.dirname, root = path.join(here, ".."), arg = (n) => { const i = process.argv.indexOf(n); return i < 0 ? undefined : process.argv[i + 1]; }, has = (n) => process.argv.includes(n);
const win = process.platform === "win32", mac = process.platform === "darwin", target = `${process.platform}-${process.arch}`, pins = JSON.parse(readFileSync(path.join(here, "pins.json"), "utf8"));
const out = path.resolve(arg("--out") ?? path.join(root, "dist")), stage = path.join(out, "stage"), loads = path.join(out, "downloads"), version = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version;
const say = (s) => console.log(`\n== ${s}`), run = (cmd, args, o = {}) => execFileSync(cmd, args, { stdio: "inherit", ...o }), exe = (n) => (win ? n + ".exe" : n);
const files = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : [path.join(d, e.name)]));

async function sha(file) { const h = createHash("sha256"); for await (const b of createReadStream(file)) h.update(b); return h.digest("hex"); }
/** Download once, and never use a file that is not exactly the expected one. */
async function fetched([url, want], name = path.basename(new URL(url).pathname)) {
  const file = path.join(loads, `${want.slice(0, 12)}-${name}`);
  mkdirSync(loads, { recursive: true });
  for (let i = 1; !existsSync(file); i++) {
    console.log(`   ${url}`);
    try { const r = await fetch(url, { signal: AbortSignal.timeout(600_000) }); if (!r.ok) throw new Error(`${r.status} for ${url}`); writeFileSync(file + ".part", Buffer.from(await r.arrayBuffer())); renameSync(file + ".part", file); } catch (e) { if (i > 3) throw e; await new Promise((r) => setTimeout(r, 5000 * i)); }
  }
  const got = await sha(file);
  if (got !== want) { rmSync(file); throw new Error(`${name} is not the expected file.\n  expected ${want}\n  got      ${got}`); }
  return file;
}
function unpack(file, name) {
  const to = path.join(out, "unpacked", name);
  mkdirSync(to, { recursive: true });
  // the tar of Windows and macOS also reads zip files; the one that comes with Git does not
  run(win ? path.join(process.env.SystemRoot, "System32", "tar.exe") : "tar", ["-xf", file, "-C", to]);
  return to;
}
const take = (from, to) => { mkdirSync(path.dirname(to), { recursive: true }); copyFileSync(from, to); if (!win) chmodSync(to, 0o755); };

if (!pins.node[target]) throw new Error(`There is no installer for ${target}`);
for (const d of ["stage", "unpacked"]) rmSync(path.join(out, d), { recursive: true, force: true });
mkdirSync(path.join(stage, "licenses"), { recursive: true });

say("The editor");
const app = path.join(stage, "app"), KEEP = /^(server\/(?!.*\.test\.ts$)|shared\/(?!.*\.test\.ts$)|src\/|skills\/|graphics\/|scripts\/(browser|pve)\.mjs$|NOTICE\.md$|installer\/(launch\.mjs|prebuild\.ts)$|index\.html$|package(-lock)?\.json$|tsconfig\.json$|vite\.config\.ts$|setup\.mjs$|requirements\.txt$|LICENSE$)/;
// what git knows, plus new files that are not ignored: never caches, projects or settings
for (const f of execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root }).toString().split("\0")) if (KEEP.test(f) && existsSync(path.join(root, f))) { mkdirSync(path.dirname(path.join(app, f)), { recursive: true }); copyFileSync(path.join(root, f), path.join(app, f)); }

say("Node.js and FFmpeg");
if (arg("--node")) take(arg("--node"), path.join(stage, "runtime", exe("node")));
else { const d = path.join(unpack(await fetched(pins.node[target]), "node")), inner = path.join(d, readdirSync(d)[0]); take(path.join(inner, win ? "node.exe" : "bin/node"), path.join(stage, "runtime", exe("node"))); copyFileSync(path.join(inner, "LICENSE"), path.join(stage, "licenses", "Node.js LICENSE.txt")); }
if (arg("--ffmpeg")) for (const n of ["ffmpeg", "ffprobe"]) take(path.join(arg("--ffmpeg"), exe(n)), path.join(stage, "bin", exe(n)));
else {
  for (const [i, pin] of pins.ffmpeg[target].entries()) for (const f of files(unpack(await fetched(pin), "ffmpeg" + i))) {
    if (/^(ffmpeg|ffprobe)(\.exe)?$|\.dll$/.test(path.basename(f))) take(f, path.join(stage, "bin", path.basename(f)));
    else if (/^LICENSE/i.test(path.basename(f))) copyFileSync(f, path.join(stage, "licenses", "FFmpeg LICENSE of the build.txt"));
  }
  copyFileSync(await fetched(pins.ffmpeg.license), path.join(stage, "licenses", "FFmpeg GPL-3.0.txt"));
}
const node = path.join(stage, "runtime", exe("node"));
for (const n of ["ffmpeg", "ffprobe"]) console.log("   " + execFileSync(path.join(stage, "bin", exe(n)), ["-version"]).toString().split("\n")[0]);

say("Packages");
// a slow moment of the network should not cost the whole build
for (let i = 1; !has("--no-modules"); i++) try { run(win ? "npm.cmd" : "npm", ["ci", "--omit=dev", "--no-audit", "--no-fund", "--fetch-retries=5"], { cwd: app, shell: win }); break; } catch (e) { if (i === 3) throw e; console.log(`   Trying again (${i + 1} of 3)`); }
if (arg("--browser")) cpSync(arg("--browser"), path.join(app, "node_modules", ".remotion"), { recursive: true });

say("The page and the renderer");
run(node, ["--import", "tsx", "installer/prebuild.ts"], { cwd: app, env: { ...process.env, EDITOR_PROJECTS: path.join(out, "none"), EDITOR_LIBRARY: path.join(out, "none") } });
for (const n of ["app", "renderer"]) if (!existsSync(path.join(app, ".cache", n, "index.html"))) throw new Error(`The build of ${n} is missing`);
rmSync(path.join(app, "node_modules", ".cache"), { recursive: true, force: true });

say("Licences");
const list = [], packs = path.join(app, "node_modules");
if (existsSync(packs)) for (const f of files(packs).filter((f) => path.basename(f) === "package.json" && /node_modules[\\/](@[^\\/]+[\\/])?[^\\/]+[\\/]package\.json$/.test(f))) { try { const j = JSON.parse(readFileSync(f, "utf8")); if (j.name && j.version) list.push(`${j.name} ${j.version}: ${typeof j.license === "string" ? j.license : j.license?.type ?? "see its folder"}`); } catch { /* a test file of some package */ } }
copyFileSync(path.join(root, "LICENSE"), path.join(stage, "licenses", "PromptVideoEditor LICENSE.txt"));
writeFileSync(path.join(stage, "licenses", "READ ME.txt"), `PromptVideoEditor ${version} is MIT licensed. It comes together with other programs that have their own licences.

FFmpeg ${pins.ffmpeg.version} (bin/) is a separate program that the editor starts. It is licensed under the GNU GPL version 3, see "FFmpeg GPL-3.0.txt".
  This build:  ${(pins.ffmpeg[target] ?? []).map(([u]) => u).join("\n               ")}
  Its source:  ${pins.ffmpeg.source}
  How it was built, with the sources of the libraries inside: ${mac ? "https://git.martin-riedl.de/ffmpeg/build-script" : "https://github.com/BtbN/FFmpeg-Builds"}

Node.js ${pins.node.version} (runtime/): MIT, see "Node.js LICENSE.txt". Source: https://github.com/nodejs/node

Remotion draws the previews and exports. It is NOT open source in the usual sense: it is free for individuals, for non-profits and for
companies of up to 3 people. Larger companies need a licence of their own from https://www.remotion.dev/license to use this editor.

The small Chromium that Remotion draws with is not in this package${arg("--browser") ? " as published (this copy was built with one inside)" : ". It is fetched from Remotion on the first start and has its licence next to it"}.
Speech recognition and cut-outs (Python packages, optional) are fetched only when you ask for them.

The editing styles in app/skills are MIT licensed, see app/skills/LICENSE and app/skills/NOTICE.md.

Packages in app/node_modules, each with its licence in its own folder:
${[...new Set(list)].sort().join("\n")}
`);
console.log(`   ${new Set(list).size} packages`);

const art = path.join(out, "art");
mkdirSync(art, { recursive: true });
icons(art);
if (win) {
  say("The tray program");
  copyFileSync(path.join(art, "icon.ico"), path.join(stage, "icon.ico"));
  // the C# compiler that is part of Windows; the program needs nothing that Windows 10 and 11 do not have
  run(path.join(process.env.SystemRoot, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"), ["/nologo", "/codepage:65001", "/target:winexe", "/platform:x64", "/optimize", `/win32icon:${path.join(art, "icon.ico")}`, `/win32manifest:${path.join(here, "windows.manifest")}`, "/reference:System.Windows.Forms.dll,System.Drawing.dll", `/out:${path.join(stage, "PromptVideoEditor.exe")}`, path.join(here, "tray.cs")]);
}
if (!win) { const s = path.join(stage, mac ? "start.sh" : "prompt-video-editor"); copyFileSync(path.join(here, mac ? "mac/start.sh" : "linux/prompt-video-editor"), s); chmodSync(s, 0o755); }
const all = files(stage), longest = all.reduce((a, b) => (b.length > a.length ? b : a)).slice(stage.length + 1);
console.log(`\n   ${all.length} files, ${Math.round(all.reduce((n, f) => n + statSync(f).size, 0) / 1e6)} MB, longest path ${longest.length}: ${longest}`);
if (win && longest.length > 185) throw new Error("Windows could not unpack that path into a normal user folder");

if (!has("--stage-only")) {
  say("The package");
  const name = `PromptVideoEditor-${version}-${win ? "windows-x64" : mac ? `macos-${process.arch === "arm64" ? "apple-silicon" : "intel"}` : "linux-x64"}`;
  if (win) {
    const iscc = [process.env.ISCC, "C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe", "C:\\Program Files\\Inno Setup 6\\ISCC.exe"].find((f) => f && existsSync(f));
    if (!iscc) throw new Error("Inno Setup 6 is not installed (https://jrsoftware.org/isinfo.php)");
    run(iscc, ["/Qp", `/DVersion=${version}`, `/DStage=${stage}`, `/O${out}`, `/F${name}`, path.join(here, "windows.iss")]);
  } else if (mac) {
    const disk = path.join(out, "disk"), bundle = path.join(disk, "PromptVideoEditor.app"), res = path.join(bundle, "Contents", "Resources"), plist = path.join(bundle, "Contents", "Info.plist");
    rmSync(disk, { recursive: true, force: true }); mkdirSync(disk, { recursive: true });
    run("osacompile", ["-s", "-o", bundle, path.join(here, "mac", "app.applescript")]);
    for (const e of readdirSync(stage)) renameSync(path.join(stage, e), path.join(res, e));
    copyFileSync(path.join(art, "icon.icns"), path.join(res, "applet.icns"));
    rmSync(path.join(res, "Assets.car"), { force: true });
    const set = (k, v) => run("plutil", ["-replace", k, "-string", v, plist]);
    set("CFBundleIdentifier", "app.promptvideoeditor.editor"); set("CFBundleName", "PromptVideoEditor"); set("CFBundleDisplayName", "PromptVideoEditor"); set("CFBundleShortVersionString", version); set("CFBundleVersion", version); set("LSMinimumSystemVersion", "13.0");
    try { run("plutil", ["-remove", "CFBundleIconName", plist], { stdio: "ignore" }); } catch { /* older systems do not add it */ }
    copyFileSync(path.join(here, "mac", "setup.command"), path.join(res, "Set up speech and cut-outs.command")); chmodSync(path.join(res, "Set up speech and cut-outs.command"), 0o755);
    // Signed for nobody: without a paid Apple certificate macOS still asks, but a broken seal would be refused as “damaged”.
    run("codesign", ["--force", "--sign", "-", bundle]); run("codesign", ["--verify", "--strict", bundle]);
    symlinkSync("/Applications", path.join(disk, "Applications"));
    copyFileSync(path.join(here, "mac", "READ ME FIRST.txt"), path.join(disk, "READ ME FIRST.txt"));
    // making disk images fails now and then on busy machines
    for (let i = 1; ; i++) try { run("hdiutil", ["create", "-volname", "PromptVideoEditor", "-srcfolder", disk, "-ov", "-format", "UDZO", path.join(out, name + ".dmg")]); break; } catch (e) { if (i > 3) throw e; await new Promise((r) => setTimeout(r, 10000)); }
  } else {
    for (const f of ["prompt-video-editor.desktop", "add-to-menu.sh", "READ ME.txt"]) copyFileSync(path.join(here, "linux", f), path.join(stage, f));
    chmodSync(path.join(stage, "add-to-menu.sh"), 0o755); copyFileSync(path.join(art, "icon.png"), path.join(stage, "icon.png"));
    run("tar", ["-czf", path.join(out, name + ".tar.gz"), "--transform", "s,^stage,PromptVideoEditor,", "-C", out, "stage"]);
  }
  const made = readdirSync(out).filter((f) => f.startsWith(name) && statSync(path.join(out, f)).isFile() && !f.endsWith(".sha256"));
  if (!made.length) throw new Error("No package was made");
  for (const f of made) { writeFileSync(path.join(out, f + ".sha256"), `${await sha(path.join(out, f))}  ${f}\n`); console.log(`   ${f}, ${Math.round(statSync(path.join(out, f)).size / 1e6)} MB`); }
}
