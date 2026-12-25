// Which Python runs speech recognition and cut-outs: the one `npm run setup` made, else the system's.
import { existsSync } from "node:fs";
import path from "node:path";
import { ROOT } from "./store.ts";

const win = process.platform === "win32", own = path.join(ROOT, ".venv", win ? "Scripts/python.exe" : "bin/python");
export const PYTHON = process.env.EDITOR_PYTHON ?? (existsSync(own) ? own : win ? "python" : "python3");
