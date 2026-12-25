// Which Python runs speech recognition and cut-outs: the one `npm run setup` made, else the system's.
import { existsSync } from "node:fs";
import path from "node:path";
import { ROOT } from "./store.ts";

const win = process.platform === "win32", own = path.join(process.env.EDITOR_VENV ?? path.join(ROOT, ".venv"), win ? "Scripts/python.exe" : "bin/python");
export const PYTHON = process.env.EDITOR_PYTHON ?? (existsSync(own) ? own : win ? "python" : "python3");
/** How to get the parts that need it. An installed copy has its own way, without a terminal. */
export const SETUP = process.env.EDITOR_SETUP ?? "Run: npm run setup";
