// One setup for Windows, macOS and Linux: node setup.mjs   (or: npm run setup)
// It checks what is there, asks before it installs anything on the system, and can be run again at any time.
//   --yes    say yes to every question      --check  only look, change nothing
//   --basic  skip speech recognition and cut-outs   --speech  only those (an installed copy has the rest already)
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url)), has = (f) => process.argv.includes(f), win = process.platform === "win32", mac = process.platform === "darwin";
const YES = has("--yes"), CHECK = has("--check"), BASIC = has("--basic"), SPEECH = has("--speech"), tty = process.stdin.isTTY;
const c = (n, s) => (process.stdout.isTTY ? `\x1b[${n}m${s}\x1b[0m` : s), ok = (s) => console.log(c(32, "  ok    ") + s), warn = (s) => console.log(c(33, "  note  ") + s), bad = (s) => console.log(c(31, "  need  ") + s);
const head = (s) => console.log("\n" + c(1, s));
const quiet = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: "utf8", windowsHide: true, shell: win && /\.cmd$/.test(cmd) }); return r.status === 0 ? (r.stdout || r.stderr).trim() : null; };
const show = (cmd, args) => { console.log(c(2, `        ${[cmd, ...args].join(" ")}`)); return spawnSync(cmd, args, { stdio: "inherit", cwd: ROOT, shell: win && /\.cmd$/.test(cmd) }).status === 0; };
const there = (cmd) => quiet(win ? "where.exe" : "which", [cmd]) !== null;
const asker = tty && !YES && !CHECK ? createInterface({ input: process.stdin, output: process.stdout }) : null;
const ask = async (q) => { if (CHECK) return false; if (YES) return true; if (!asker) return false; const a = (await asker.question(`        ${q} [Y/n] `)).trim().toLowerCase(); return a === "" || a === "y" || a === "yes"; };

const packages = () => (win ? (there("winget") ? "winget" : null) : mac ? (there("brew") ? "brew" : null) : ["apt-get", "dnf", "pacman", "zypper"].find(there) ?? null);
const NAMES = { ffmpeg: { winget: ["Gyan.FFmpeg"], brew: ["ffmpeg"], "apt-get": ["ffmpeg"], dnf: ["ffmpeg-free"], pacman: ["ffmpeg"], zypper: ["ffmpeg"] }, python: { winget: ["Python.Python.3.13"], brew: ["python@3.13"], "apt-get": ["python3", "python3-venv"], dnf: ["python3"], pacman: ["python"], zypper: ["python3"] } };
const LINUX_BROWSER = { "apt-get": ["libnss3", "libatk1.0-0", "libatk-bridge2.0-0", "libcups2", "libgbm1", "libxkbcommon0", "libxcomposite1", "libxdamage1", "libxrandr2", "libpango-1.0-0", "libcairo2", "libasound2"] };
/** Ask, then install with the system's own package manager. */
async function install(what, names) {
  const pm = packages(), list = names?.[pm];
  if (!pm || !list) return false;
  const sudo = !win && !mac && process.getuid?.() !== 0 ? ["sudo"] : [];
  const cmd = pm === "winget" ? ["winget", "install", "--id", list[0], "-e", "--accept-source-agreements", "--accept-package-agreements"] : pm === "brew" ? ["brew", "install", ...list] : pm === "pacman" ? [...sudo, "pacman", "-S", "--needed", "--noconfirm", ...list] : [...sudo, pm, "install", "-y", ...list];
  if (!(await ask(`Install ${what} with ${pm}?`))) return false;
  if (pm === "apt-get") show(sudo[0] ?? "apt-get", sudo[0] ? ["apt-get", "update"] : ["update"]);
  return show(cmd[0], cmd.slice(1));
}
const missing = [];

console.log(c(1, "\nPromptVideoEditor setup") + (CHECK ? " (looking only)" : ""));
if (!SPEECH) head("1. The basics");
const node = process.versions.node.split(".").map(Number);
if (SPEECH) { /* it runs on the Node.js that came with the editor */ }
else if (node[0] >= 22) ok(`Node.js ${process.versions.node}`); else { bad(`Node.js 22 or newer (this is ${process.versions.node}). Get it from https://nodejs.org, then run the setup again.`); process.exit(1); }
if (SPEECH) { /* came with the editor */ }
else if (there("ffmpeg") && there("ffprobe")) ok("FFmpeg");
else {
  const done = await install("FFmpeg", NAMES.ffmpeg);
  if (done && there("ffmpeg")) ok("FFmpeg");
  else if (done) { warn("FFmpeg is installed. Close this window and open a new one so the editor can find it."); missing.push("a new terminal window, so that FFmpeg is found"); }
  else { bad(`FFmpeg. ${win ? "winget install Gyan.FFmpeg" : mac ? "Install Homebrew from https://brew.sh, then: brew install ffmpeg" : "Install the ffmpeg package of your system."}`); missing.push("FFmpeg"); }
}

if (!SPEECH) {
  head("2. The editor");
  const npm = win ? "npm.cmd" : "npm", fresh = () => existsSync(path.join(ROOT, "node_modules", "remotion"));
  if (CHECK) fresh() ? ok("Packages are installed") : bad("Packages: npm install");
  else if (show(npm, ["install", "--no-audit", "--no-fund"])) ok("Packages are installed"); else { bad("npm install did not finish. Check the message above and your internet connection."); process.exit(1); }
  if (!CHECK && !mac && !win && LINUX_BROWSER[packages()] && quiet("dpkg", ["-s", "libnss3"]) === null) await install("the libraries the preview browser needs", LINUX_BROWSER);
  if (CHECK) existsSync(path.join(ROOT, "node_modules", ".remotion")) ? ok("Preview browser is ready") : warn("The preview browser is downloaded on first use");
  else if (show(process.execPath, ["scripts/browser.mjs"])) ok("Preview browser is ready"); else warn("The preview browser could not be fetched now. The editor tries again on first use.");
}

head(SPEECH ? "Speech recognition and cut-outs" : "3. Speech recognition and cut-outs");
const venv = process.env.EDITOR_VENV ?? path.join(ROOT, ".venv"), own = path.join(venv, win ? "Scripts/python.exe" : "bin/python"), TEST = "import whisper, onnxruntime, numpy, PIL, rembg";
const works = (py) => quiet(py, ["-c", TEST]) !== null;
const system = () => ["python3.13", "python3.12", "python3.11", ...(win ? ["py", "python"] : ["python3"])].find((p) => { const v = quiet(p, ["-c", "import sys;print(sys.version_info[0]*100+sys.version_info[1])"]); return v && +v >= 310; });
if (BASIC) warn("Skipped. Captions, transcripts and cut-outs stay off until you run the setup without --basic.");
else if (existsSync(own) && works(own)) ok("Speech recognition and cut-outs are installed");
else if (!existsSync(own) && works(win ? "python" : "python3")) ok("Speech recognition and cut-outs work with your own Python");
else if (await ask("Install them? They need Python and about 1.5 GB. Without them, captions, transcripts and cut-outs stay off.")) {
  let py = system();
  if (!py && (await install("Python", NAMES.python))) py = system();
  if (!py) { bad("Python 3.10 or newer from https://python.org, then run the setup again"); missing.push("Python"); }
  else {
    const made = existsSync(own) || show(py, ["-m", "venv", venv]) || (there("apt-get") && (await install("Python's venv module", { "apt-get": ["python3-venv"] })) && show(py, ["-m", "venv", "--clear", venv]));
    // the plain Linux build of torch brings gigabytes for NVIDIA cards; the small one does the same job here
    const small = !win && !mac ? show(own, ["-m", "pip", "install", "--disable-pip-version-check", "torch", "--index-url", "https://download.pytorch.org/whl/cpu"]) : true;
    if (made && small && show(own, ["-m", "pip", "install", "--disable-pip-version-check", "-r", "requirements.txt"]) && works(own)) ok("Speech recognition and cut-outs are installed");
    else { bad("Speech recognition and cut-outs could not be installed. The editor works without them; see “If something goes wrong” in the README."); missing.push("speech recognition and cut-outs (optional)"); }
  }
} else warn("Not installed. Run the setup again whenever you want captions, transcripts or cut-outs.");

if (!SPEECH) {
  head("4. The AI that edits");
  const ais = [["claude", "Claude Code", "npm install -g @anthropic-ai/claude-code, then: claude"], ["codex", "Codex", "npm install -g @openai/codex, then: codex login"], ["opencode", "OpenCode", "npm install -g opencode-ai, then: opencode auth login"]], mine = ais.filter(([b]) => there(b));
  for (const [, n] of mine) ok(`${n} found`);
  if (!mine.length) { warn("No AI program found. Install one of these, or paste an API key in the editor under File > Settings:"); for (const [, n, how] of ais) console.log(`          ${n.padEnd(12)} ${how}`); }
}

head(missing.length ? "Almost there" : "All set");
if (missing.length) console.log("  Still needed: " + missing.join(", "));
if (SPEECH) console.log(missing.length ? "" : "  Quit the editor and start it again, so that it finds them.\n");
else if (!missing.some((m) => !/optional/.test(m))) console.log(`  Start the editor:  ${c(1, win ? "double-click “Start Editor.bat”, or: npm start" : mac ? "double-click “Start Editor.command”, or: npm start" : "./start.sh, or: npm start")}\n  Then open:         http://localhost:4310\n`);
if (SPEECH && asker) await asker.question("  Press Enter to close. ");
asker?.close();
process.exit(missing.some((m) => !/optional/.test(m)) ? 1 : 0);
