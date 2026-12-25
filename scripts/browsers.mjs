// Drives a real browser with real mouse and key events, without any new package:
// Chrome over its DevTools protocol, and the Firefox family (Firefox, Zen) over WebDriver BiDi.
// Both always run hidden, with a brand new profile in a temporary folder. Used by scripts/ui.mjs.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { WebSocket } from "ws";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** What the app must never really do in a test: open this computer's file window or its folders. */
const STUBS = `(() => { const real = window.fetch; window.fetch = (u, o) => /\\/api\\/(projects\\/[^/]+\\/(pick|folder|reveal)|templates\\/folder)$/.test(String(u)) ? Promise.resolve(Response.json({ supported: false, added: 0 })) : real(u, o); })();`;
const serial = (fn, args) => `(${fn})(...${JSON.stringify(args)})`;

/** One request-and-answer connection. */
function talk(url, limit = 30000) {
  const ws = new WebSocket(url, { perMessageDeflate: false, maxPayload: 256 * 1024 * 1024 }), open = new Map(), heard = new Set();
  let id = 0;
  ws.on("message", (d) => {
    const m = JSON.parse(d), p = m.id !== undefined && open.get(m.id);
    if (!p) { for (const f of heard) f(m); return; }
    open.delete(m.id); clearTimeout(p.timer);
    if (m.error) p.no(new Error(`${p.method}: ${m.error.message ?? m.message ?? m.error}`)); else p.ok(m.result);
  });
  const gone = () => { for (const p of open.values()) { clearTimeout(p.timer); p.no(new Error("The browser closed")); } open.clear(); };
  ws.on("close", gone); ws.on("error", gone);
  return {
    ready: new Promise((ok, no) => { ws.once("open", ok); ws.once("error", no); }),
    hear: (f) => { heard.add(f); return () => heard.delete(f); },
    send: (method, params = {}, more = {}) => new Promise((ok, no) => {
      const n = ++id, timer = setTimeout(() => { open.delete(n); no(new Error(`${method}: no answer`)); }, limit);
      open.set(n, { ok, no, method, timer });
      ws.send(JSON.stringify({ id: n, method, params, ...more }), (e) => { if (e) { open.delete(n); clearTimeout(timer); no(e); } });
    }),
    close: () => ws.close(),
  };
}
/** Start a program and wait for the line that says where it can be reached. */
async function start(bin, args, line, env) {
  const child = spawn(bin, args, { stdio: ["ignore", "ignore", "pipe"], windowsHide: true, env: { ...process.env, ...env } });
  let said = "";
  const url = await new Promise((ok, no) => {
    const t = setTimeout(() => no(new Error(`The browser did not start: ${said.slice(-400)}`)), 60000);
    child.stderr.on("data", (d) => { said = (said + d).slice(-20000); const m = line.exec(said); if (m) { clearTimeout(t); ok(m[1]); } });
    child.once("error", (e) => { clearTimeout(t); no(e); });
    child.once("exit", (c) => { clearTimeout(t); no(new Error(`The browser stopped with code ${c}: ${said.slice(-400)}`)); });
  }).catch((e) => { child.kill(); throw e; });
  return { child, url };
}
const ended = (child, ms = 5000) => (child.exitCode !== null || child.signalCode !== null ? Promise.resolve() : Promise.race([new Promise((r) => child.once("exit", r)), wait(ms).then(() => child.kill())]));

/* ---- Chrome ---- */
// [key, code, number]; letters and digits are worked out
const KEYS = { Enter: ["Enter", "Enter", 13], Esc: ["Escape", "Escape", 27], Del: ["Delete", "Delete", 46], Backspace: ["Backspace", "Backspace", 8], Tab: ["Tab", "Tab", 9], Space: [" ", "Space", 32], Home: ["Home", "Home", 36], End: ["End", "End", 35], Left: ["ArrowLeft", "ArrowLeft", 37], Up: ["ArrowUp", "ArrowUp", 38], Right: ["ArrowRight", "ArrowRight", 39], Down: ["ArrowDown", "ArrowDown", 40], Shift: ["Shift", "ShiftLeft", 16], Ctrl: ["Control", "ControlLeft", 17], Alt: ["Alt", "AltLeft", 18] };
const MODS = { Alt: 1, Ctrl: 2, Shift: 8 }, BUTTONS = { left: 0, middle: 1, right: 2 };
export async function chrome(bin, { width, height, profile }) {
  mkdirSync(profile, { recursive: true });
  const { child, url } = await start(bin, ["--headless", "--remote-debugging-port=0", `--user-data-dir=${profile}`, `--window-size=${width},${height}`, "--no-first-run", "--no-default-browser-check", "--mute-audio", "--hide-scrollbars=false", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows",
    ...(process.platform === "linux" ? ["--no-sandbox", "--disable-dev-shm-usage"] : []), "about:blank"], /DevTools listening on (ws:\/\/\S+)/);
  const c = talk(url), pages = new Map(), fresh = [];
  await c.ready;
  c.hear((m) => {
    if (m.method === "Target.attachedToTarget" && m.params.targetInfo.type === "page") { const p = page(m.params.sessionId, m.params.targetInfo.targetId); pages.set(m.params.sessionId, p); fresh.push(p); void p.setUp().catch(() => {}); }
    else if (m.method === "Target.detachedFromTarget") { const p = pages.get(m.params.sessionId); if (p) p.closed = true; pages.delete(m.params.sessionId); }
    else if (m.sessionId) pages.get(m.sessionId)?.heard(m);
  });
  function page(sessionId, targetId) {
    const send = (method, params) => c.send(method, params, { sessionId }), problems = [], choosers = [];
    let held = 0, at = { x: 0, y: 0 };
    const mouse = (type, more) => send("Input.dispatchMouseEvent", { type, ...at, buttons: held ? 1 : 0, ...more });
    const press = (type, name, mods) => {
      const [key, code, n] = KEYS[name] ?? (/^[a-z]$/i.test(name) ? [mods & 8 ? name.toUpperCase() : name.toLowerCase(), "Key" + name.toUpperCase(), name.toUpperCase().charCodeAt(0)] : /^\d$/.test(name) ? [name, "Digit" + name, name.charCodeAt(0)] : [name, "", 0]);
      const text = type === "keyDown" && !(mods & 3) ? (key.length === 1 ? key : key === "Enter" ? "\r" : undefined) : undefined;
      return send("Input.dispatchKeyEvent", { type: type === "keyDown" && !text ? "rawKeyDown" : type, key, code, windowsVirtualKeyCode: n, nativeVirtualKeyCode: n, modifiers: mods, ...(text ? { text } : {}) });
    };
    const me = {
      problems, closed: false,
      setUp: async () => {
        await Promise.all([send("Page.enable"), send("Runtime.enable"), send("Log.enable"), send("Network.enable"), send("Page.addScriptToEvaluateOnNewDocument", { source: STUBS }), send("Page.setInterceptFileChooserDialog", { enabled: true }), c.send("Browser.setDownloadBehavior", { behavior: "deny" })]);
        await send("Runtime.runIfWaitingForDebugger");
      },
      heard: ({ method, params: p }) => {
        if (method === "Runtime.exceptionThrown") problems.push({ kind: "error", text: p.exceptionDetails.exception?.description ?? p.exceptionDetails.text });
        else if (method === "Runtime.consoleAPICalled" && (p.type === "error" || p.type === "assert")) problems.push({ kind: "console", text: p.args.map((a) => a.value ?? a.description ?? "").join(" ") });
        else if (method === "Log.entryAdded" && p.entry.level === "error" && p.entry.source !== "network") problems.push({ kind: "console", text: p.entry.text });
        else if (method === "Network.responseReceived" && p.response.status >= 400) problems.push({ kind: "http", status: p.response.status, text: `${p.response.status} ${p.response.url}` });
        else if (method === "Page.javascriptDialogOpening") { me.asked.push(p.message); void send("Page.handleJavaScriptDialog", { accept: p.type === "beforeunload" }).catch(() => {}); }
        else if (method === "Page.fileChooserOpened") choosers.push(p);
      },
      asked: [],
      js: async (fn, ...args) => {
        const r = await send("Runtime.evaluate", { expression: serial(fn, args), awaitPromise: true, returnByValue: true, userGesture: false });
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
        return r.result.value;
      },
      goto: (to) => send("Page.navigate", { url: to }),
      size: (w, h) => send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false }),
      move: (x, y) => { at = { x, y }; return mouse("mouseMoved", held ? { button: "left" } : {}); },
      down: (button = "left", clickCount = 1) => { held = button === "left" ? 1 : 0; return mouse("mousePressed", { button, clickCount, buttons: button === "right" ? 2 : 1 }); },
      up: (button = "left", clickCount = 1) => { held = 0; return mouse("mouseReleased", { button, clickCount, buttons: 0 }); },
      key: async (combo) => {
        const names = combo.split(/\+(?=.)/), last = names.pop();
        let mods = 0;
        for (const n of names) { mods |= MODS[n]; await press("keyDown", n, mods); }
        await press("keyDown", last, mods); await press("keyUp", last, mods);
        for (const n of names.reverse()) { mods &= ~MODS[n]; await press("keyUp", n, mods); }
      },
      type: (text) => send("Input.insertText", { text }),
      /** Answer the "choose files" window that a click opened. */
      choose: async (files) => {
        for (const end = Date.now() + 15000; !choosers.length; await wait(50)) if (Date.now() > end) throw new Error("No file window opened");
        await send("DOM.setFileInputFiles", { files, backendNodeId: choosers.shift().backendNodeId });
      },
      dropChoosers: () => { choosers.length = 0; },
      shot: async (file) => writeFileSync(file, Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64")),
      close: () => c.send("Target.closeTarget", { targetId }).catch(() => {}),
    };
    return me;
  }
  const { product } = await c.send("Browser.getVersion");
  await c.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
  for (const end = Date.now() + 10000; !fresh.length; await wait(30)) if (Date.now() > end) throw new Error("No page opened");
  const first = fresh.shift();
  await first.setUp();
  await first.size(width, height);
  return { name: product, family: "chrome", page: first, opened: () => fresh.shift(), close: async () => { await c.send("Browser.close").catch(() => {}); await ended(child); c.close(); } };
}

/* ---- Firefox family ---- */
const PREFS = { "media.volume_scale": "0.0", "media.navigator.streams.fake": true, "media.navigator.permission.disabled": true, "permissions.default.desktop-notification": 2, "dom.disable_open_during_load": false, "browser.shell.checkDefaultBrowser": false, "browser.aboutwelcome.enabled": false, "zen.welcome-screen.seen": true, "datareporting.policy.dataSubmissionEnabled": false, "toolkit.telemetry.enabled": false, "app.update.auto": false, "app.update.enabled": false, "browser.download.useDownloadDir": true, "browser.download.folderList": 2, "browser.download.manager.showWhenStarting": false, "browser.sessionstore.resume_from_crash": false, "extensions.update.enabled": false };
const CODES = { Enter: "\uE007", Esc: "\uE00C", Del: "\uE017", Backspace: "\uE003", Tab: "\uE004", Space: " ", Home: "\uE011", End: "\uE010", Left: "\uE012", Up: "\uE013", Right: "\uE014", Down: "\uE015", Shift: "\uE008", Ctrl: "\uE009", Alt: "\uE00A" };
export async function firefox(bin, { width, height, profile }) {
  mkdirSync(path.join(profile, "downloads"), { recursive: true });
  writeFileSync(path.join(profile, "user.js"), Object.entries({ ...PREFS, "browser.download.dir": path.join(profile, "downloads") }).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});\n`).join(""));
  const { child, url } = await start(bin, ["--headless", "--no-remote", "--profile", profile, "--remote-debugging-port", "0", "about:blank"], /WebDriver BiDi listening on (ws:\/\/\S+)/, { MOZ_HEADLESS_WIDTH: String(width), MOZ_HEADLESS_HEIGHT: String(height), MOZ_CRASHREPORTER_DISABLE: "1" });
  const c = talk(`${url}/session`), pages = new Map(), fresh = [];
  await c.ready;
  const { capabilities } = await c.send("session.new", { capabilities: { alwaysMatch: { unhandledPromptBehavior: { default: "dismiss", file: "ignore" } } } }).catch(() => c.send("session.new", { capabilities: {} }));
  c.hear(({ method, params: p }) => {
    if (method === "browsingContext.contextCreated" && !p.parent && !pages.has(p.context)) { const n = page(p.context); pages.set(p.context, n); fresh.push(n); }
    else if (method === "browsingContext.contextDestroyed") { const n = pages.get(p.context); if (n) n.closed = true; }
    else pages.get(p?.source?.context ?? p?.context)?.heard({ method, params: p });
  });
  await c.send("session.subscribe", { events: ["browsingContext.contextCreated", "browsingContext.contextDestroyed", "browsingContext.userPromptOpened", "log.entryAdded", "network.responseCompleted"] });
  const files = await c.send("session.subscribe", { events: ["input.fileDialogOpened"] }).then(() => true, () => false);
  await c.send("script.addPreloadScript", { functionDeclaration: `() => { ${STUBS} }` });
  function page(context) {
    const problems = [], choosers = [];
    const act = (actions) => c.send("input.performActions", { context, actions });
    const mouse = (...actions) => act([{ type: "pointer", id: "mouse", parameters: { pointerType: "mouse" }, actions }]);
    const me = {
      problems, closed: false, asked: [],
      heard: ({ method, params: p }) => {
        if (method === "log.entryAdded" && p.level === "error") problems.push({ kind: p.type === "javascript" ? "error" : "console", text: `${p.text ?? ""}${p.stackTrace?.callFrames?.[0] ? ` (${p.stackTrace.callFrames[0].url}:${p.stackTrace.callFrames[0].lineNumber})` : ""}` });
        else if (method === "network.responseCompleted" && p.response.status >= 400) problems.push({ kind: "http", status: p.response.status, text: `${p.response.status} ${p.response.url}` });
        else if (method === "browsingContext.userPromptOpened") me.asked.push(p.message);
        else if (method === "input.fileDialogOpened") choosers.push(p);
      },
      js: async (fn, ...args) => {
        const r = await c.send("script.evaluate", { expression: `Promise.resolve(${serial(fn, args)}).then((x) => JSON.stringify(x ?? null))`, target: { context }, awaitPromise: true });
        if (r.type === "exception") throw new Error(r.exceptionDetails.text);
        return JSON.parse(r.result.value) ?? undefined;
      },
      goto: (to) => c.send("browsingContext.navigate", { context, url: to, wait: "complete" }),
      size: (w, h) => c.send("browsingContext.setViewport", { context, viewport: { width: w, height: h } }),
      move: (x, y) => mouse({ type: "pointerMove", x: Math.round(x), y: Math.round(y), duration: 0 }),
      down: (button = "left") => mouse({ type: "pointerDown", button: BUTTONS[button] }),
      up: (button = "left") => mouse({ type: "pointerUp", button: BUTTONS[button] }),
      key: (combo) => {
        const names = combo.split(/\+(?=.)/), v = names.map((n) => CODES[n] ?? (names.length === 1 || /^\d$/.test(n) ? n : names.includes("Shift") ? n.toUpperCase() : n.toLowerCase()));
        return act([{ type: "key", id: "keys", actions: [...v.map((value) => ({ type: "keyDown", value })), ...v.reverse().map((value) => ({ type: "keyUp", value }))] }]);
      },
      type: (text) => act([{ type: "key", id: "keys", actions: [...text].flatMap((value) => [{ type: "keyDown", value }, { type: "keyUp", value }]) }]),
      choose: async (list) => {
        if (!files) throw new Error("This browser is too old to answer a file window");
        for (const end = Date.now() + 15000; !choosers.length; await wait(50)) if (Date.now() > end) throw new Error("No file window opened");
        await c.send("input.setFiles", { context, element: choosers.shift().element, files: list });
      },
      dropChoosers: () => { choosers.length = 0; },
      shot: async (file) => writeFileSync(file, Buffer.from((await c.send("browsingContext.captureScreenshot", { context })).data, "base64")),
      close: () => c.send("browsingContext.close", { context }).catch(() => {}),
    };
    return me;
  }
  // Zen opens a second window while it starts. Only the window in front gets focus events, which the fields need: take a tab that has them.
  let first;
  for (const end = Date.now() + 15000; ; await wait(300)) {
    const { context } = await c.send("browsingContext.create", { type: "tab" });
    await c.send("browsingContext.activate", { context });
    await wait(200);
    first = pages.get(context) ?? page(context);
    pages.set(context, first);
    if (await first.js(() => document.hasFocus())) break;
    if (Date.now() > end) throw new Error("The browser window never came to the front");
    await first.close();
  }
  await first.size(width, height);
  fresh.length = 0;
  return { name: `${capabilities.browserName} ${capabilities.browserVersion}`, family: "firefox", page: first, opened: () => fresh.shift(), close: async () => { await c.send("browser.close").catch(() => {}); await ended(child); c.close(); } };
}

/** Where the asked-for browser is. "chrome" is the small one Remotion already uses. */
export async function find(want = "chrome") {
  if (existsSync(want)) return { bin: want, open: /firefox|zen|librewolf|waterfox|floorp/i.test(path.basename(want)) ? firefox : chrome };
  if (want === "chrome") { const { ensureBrowser } = await import("@remotion/renderer"); return { bin: (await ensureBrowser({ logLevel: "error" })).path, open: chrome }; }
  if (want !== "firefox") throw new Error(`No browser at ${want}. Use --browser chrome, firefox or a full path.`);
  const all = process.platform === "win32" ? ["Mozilla Firefox\\firefox.exe", "Zen Browser\\zen.exe"].flatMap((f) => [process.env.ProgramFiles, process.env.LOCALAPPDATA].map((d) => path.join(d ?? "", f)))
    : process.platform === "darwin" ? ["/Applications/Firefox.app/Contents/MacOS/firefox", "/Applications/Zen.app/Contents/MacOS/zen"] : ["/usr/bin/firefox", "/snap/bin/firefox", "/usr/bin/zen-browser"];
  const bin = all.find((f) => existsSync(f));
  if (!bin) throw new Error("No Firefox or Zen found. Give the full path with --browser.");
  return { bin, open: firefox };
}
