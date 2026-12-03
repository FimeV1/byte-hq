// HQ desktop: one app that runs everything HQ needs on this computer, with no terminal.
//
// On launch it starts two background servers and shows HQ in a window:
//   1. OpenCode 2 (bundled, pinned in opencode.lock.json) on 127.0.0.1, with its own config and data inside the
//      app's data folder, so it never touches an OpenCode you installed yourself. HQ's plugin (plugins/hq-guard),
//      model instructions (models/working.md) and skills (models/skills) are switched on there.
//   2. HQ's server (server.mjs) on 127.0.0.1, run by Electron's own Node, with a config the app writes on first launch.
// Both use random passwords kept in the app's data folder (readable only by you). The window signs in by itself.
// Closing the window keeps HQ running in the tray/menu bar (so Auto, reviews and long jobs carry on); Quit stops both.
import { app, BrowserWindow, Menu, Notification, Tray, clipboard, dialog, nativeImage, session, shell } from "electron";
import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WIN = process.platform === "win32";
const MAC = process.platform === "darwin";
// Packaged: everything is in the app's resources. From source (npm start): the staged copy in build/.
const RES = app.isPackaged ? process.resourcesPath : path.join(HERE, "build");
const HQ_DIR = path.join(RES, "hq");
const OC_BIN = app.isPackaged
  ? path.join(RES, "opencode", WIN ? "opencode.exe" : "opencode")
  : path.join(RES, "opencode", `${{ darwin: "mac", win32: "win" }[process.platform] || process.platform}-${process.arch}`, WIN ? "opencode.exe" : "opencode");
const ICON = path.join(HQ_DIR, "dist", "icon-512.png");
const RELEASES = "https://api.github.com/repos/FimeV1/byte-hq/releases/latest";
const RELEASE_PAGE = "https://github.com/FimeV1/byte-hq/releases/latest";

// HQ_DESKTOP_DATA: another data folder (for testing a build without touching your real one).
if (process.env.HQ_DESKTOP_DATA) app.setPath("userData", path.resolve(process.env.HQ_DESKTOP_DATA));
// HQ_DESKTOP_SMOKE: start everything without showing a window, save a screenshot of HQ, print the result, quit.
const SMOKE = process.env.HQ_DESKTOP_SMOKE === "1";
const DATA = app.getPath("userData"); // macOS ~/Library/Application Support/HQ, Windows %APPDATA%\HQ, Linux ~/.config/HQ
const LOGS = path.join(DATA, "logs");
const STATE_FILE = path.join(DATA, "desktop.json");
const HQ_CONFIG = path.join(DATA, "config.json");
const OC_HOME = path.join(DATA, "opencode");
const OC_CONFIG_DIR = path.join(OC_HOME, "config", "opencode");
const OC_PID = path.join(DATA, "opencode.pid");
const HQ_PID = path.join(DATA, "hq.pid");

let win = null;
let tray = null;
let quitting = false;
let state = {};
let chatsDir = os.homedir();
const kids = { opencode: null, hq: null };
const restarts = { opencode: [], hq: [] };

// ---- small helpers -------------------------------------------------------------------------------------
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return d; } };
function writePrivate(f, text) {
  fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 });
  fs.writeFileSync(f + ".tmp", text, { mode: 0o600 });
  fs.renameSync(f + ".tmp", f);
}
const saveState = () => writePrivate(STATE_FILE, JSON.stringify(state, null, 2) + "\n");
const logFile = (name) => fs.openSync(path.join(LOGS, name), "a");
const note = (m) => fs.appendFileSync(path.join(LOGS, "desktop.log"), `${new Date().toISOString()} ${m}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function portFree(port) {
  return new Promise((ok) => {
    const s = net.createServer().once("error", () => ok(false)).once("listening", () => s.close(() => ok(true)));
    s.listen(port, "127.0.0.1");
  });
}
function anyFreePort() {
  return new Promise((ok, fail) => {
    const s = net.createServer().once("error", fail).once("listening", () => { const p = s.address().port; s.close(() => ok(p)); });
    s.listen(0, "127.0.0.1");
  });
}
/** The port this app used last time if it's still free, else a new one (remembered, so bookmarks keep working). */
async function port(key) {
  if (state[key] && (await portFree(state[key]))) return state[key];
  state[key] = await anyFreePort();
  saveState();
  return state[key];
}
const basic = (user, pw) => "Basic " + Buffer.from(`${user}:${pw}`).toString("base64");
async function answers(url, auth, ms = 1500) {
  try { return (await fetch(url, { headers: { authorization: auth }, signal: AbortSignal.timeout(ms) })).status; } catch { return 0; }
}

/** macOS and Linux apps started from the Dock or a menu get a bare PATH; models' shell commands need the user's
 *  (git, node, python, brew…). Ask the login shell once. */
function loginPath() {
  if (WIN) return process.env.PATH;
  try {
    const sh = process.env.SHELL || (MAC ? "/bin/zsh" : "/bin/bash");
    const out = execFileSync(sh, ["-ilc", 'printf "__HQPATH__%s" "$PATH"'], { encoding: "utf8", timeout: 4000, stdio: ["ignore", "pipe", "ignore"] });
    const p = out.split("__HQPATH__").pop().trim();
    if (p) return p;
  } catch {}
  return [process.env.PATH, "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"].filter(Boolean).join(path.delimiter);
}

/** Stop a child and everything it started (a model's shell commands, MCP servers). */
function killTree(child) {
  if (!child?.pid || child.exitCode !== null) return;
  try {
    if (WIN) execFileSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else process.kill(-child.pid, "SIGTERM"); // detached: the child leads its own process group
  } catch {
    try { child.kill(); } catch {}
  }
}

// ---- first launch: passwords and configs --------------------------------------------------------------------
function ensureSetup(hqPort, ocPort) {
  fs.mkdirSync(LOGS, { recursive: true });
  if (!state.ocPassword) state.ocPassword = crypto.randomBytes(24).toString("base64url");
  if (!state.hqPassword) state.hqPassword = crypto.randomBytes(24).toString("base64url");
  saveState();

  // A plain chat works in its own folder, not the whole home folder.
  const chats = process.env.HQ_DESKTOP_DATA ? path.join(DATA, "HQ Chats") : path.join(os.homedir(), "HQ Chats");
  fs.mkdirSync(chats, { recursive: true });
  chatsDir = chats;

  // HQ's config: written once, then only the ports and passwords are kept in step (Settings may change the rest).
  const cfg = readJSON(HQ_CONFIG, null) || {
    name: "HQ",
    // No browser pane by default: it needs a separate Chromium (CONFIG.md › Shared browser).
    browser: false,
    // Phone notifications need HTTPS and a contact address: set them up by hand if you want them (CONFIG.md).
    push: false,
    auto: {},
  };
  cfg.listen = [{ host: "127.0.0.1", port: hqPort }];
  cfg.auth = { user: "hq", password: state.hqPassword };
  const local = { id: "local", label: "This computer", url: `http://127.0.0.1:${ocPort}`, user: "opencode", password: state.ocPassword, home: os.homedir(), chatsDir: chats };
  cfg.backends = Array.isArray(cfg.backends) && cfg.backends.length ? cfg.backends : [local];
  const i = cfg.backends.findIndex((b) => b.id === "local");
  if (i >= 0) cfg.backends[i] = { ...cfg.backends[i], url: local.url, user: local.user, password: local.password };
  writePrivate(HQ_CONFIG, JSON.stringify(cfg, null, 2) + "\n");

  // The bundled OpenCode's own config. This file is the app's (rewritten every launch); models you add in HQ go to
  // opencode.json beside it, which OpenCode merges with this one.
  const ocConfig = {
    $schema: "https://opencode.ai/config.json",
    update: "disable", // the app ships its own tested OpenCode; updates come with the app
    plugins: [path.join(HQ_DIR, "plugins", "hq-guard")],
    instructions: [path.join(HQ_DIR, "models", "working.md")],
    skills: [path.join(HQ_DIR, "models", "skills")],
  };
  fs.mkdirSync(OC_CONFIG_DIR, { recursive: true });
  writePrivate(path.join(OC_CONFIG_DIR, "opencode.jsonc"),
    "// Written by the HQ desktop app on every launch: changes here are lost. Add models in HQ (Settings › Models).\n" +
    JSON.stringify(ocConfig, null, 2) + "\n");
}

/** Stop a server this app started before it crashed (its pid is in pidFile), but only if that pid is still running
 *  our program: after a restart of the computer the number can belong to anything. */
async function reclaim(pidFile, isOurs) {
  const old = Number(fs.existsSync(pidFile) ? fs.readFileSync(pidFile, "utf8") : 0);
  if (!old || old === process.pid) return;
  let cmd = "";
  try {
    cmd = WIN
      ? execFileSync("tasklist", ["/FI", `PID eq ${old}`, "/FO", "CSV", "/NH"], { encoding: "utf8", windowsHide: true })
      : execFileSync("ps", ["-p", String(old), "-o", "command="], { encoding: "utf8" });
  } catch {}
  if (!cmd || !isOurs(cmd)) return;
  note(`stopping a server left from an earlier run (pid ${old})`);
  const alive = () => { try { process.kill(old, 0); return true; } catch { return false; } };
  if (WIN) { try { execFileSync("taskkill", ["/pid", String(old), "/T", "/F"], { stdio: "ignore" }); } catch {} }
  else { try { process.kill(-old, "SIGTERM"); } catch { try { process.kill(old, "SIGTERM"); } catch {} } }
  for (let i = 0; i < 12 && alive(); i++) await sleep(250);
  if (alive()) { try { process.kill(old, "SIGKILL"); } catch {} }
}

// ---- the two servers -------------------------------------------------------------------------------------
const ENV_PATH = loginPath();

async function startOpenCode(ocPort) {
  if (!fs.existsSync(OC_BIN)) throw new Error(`OpenCode is missing from the app (${OC_BIN}). Reinstall HQ.`);
  const env = {
    ...process.env,
    PATH: ENV_PATH,
    OPENCODE_SERVER_PASSWORD: state.ocPassword,
    XDG_CONFIG_HOME: path.join(OC_HOME, "config"),
    XDG_DATA_HOME: path.join(OC_HOME, "data"),
    XDG_STATE_HOME: path.join(OC_HOME, "state"),
    XDG_CACHE_HOME: path.join(OC_HOME, "cache"),
    HQ_GUARD_LOG: path.join(LOGS, "hq-guard.log"),
  };
  const out = logFile("opencode.log");
  const child = spawn(OC_BIN, ["serve", "--hostname", "127.0.0.1", "--port", String(ocPort)], {
    // Started in the chats folder: the folder OpenCode starts in is loaded (and watched) like a project.
    cwd: chatsDir, env, stdio: ["ignore", out, out], detached: !WIN, windowsHide: true,
  });
  kids.opencode = child;
  fs.writeFileSync(OC_PID, String(child.pid));
  child.on("exit", (code) => onExit("opencode", code, () => startOpenCode(ocPort)));
  const auth = basic("opencode", state.ocPassword);
  for (let i = 0; i < 120 && child.exitCode === null; i++) {
    if ((await answers(`http://127.0.0.1:${ocPort}/api/info`, auth)) === 200) break;
    await sleep(250);
  }
  if (child.exitCode !== null) throw new Error("OpenCode stopped while starting.");
  // OpenCode 2.4 lists no models for a moment while it loads its folder: wait for that, so HQ doesn't open on
  // "add models" when there are some.
  for (let i = 0; i < 16; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${ocPort}/api/model`, { headers: { authorization: auth }, signal: AbortSignal.timeout(2000) });
      if ((await r.json())?.data?.length) break;
    } catch {}
    await sleep(250);
  }
}

async function startHQ(hqPort) {
  const out = logFile("hq.log");
  const child = spawn(process.execPath, [path.join(HQ_DIR, "server.mjs")], {
    cwd: HQ_DIR,
    // NODE_PATH: HQ's runtime packages (web-push) are in vendor/ (scripts/stage.mjs says why).
    env: { ...process.env, PATH: ENV_PATH, ELECTRON_RUN_AS_NODE: "1", NODE_PATH: path.join(HQ_DIR, "vendor"), HQ_CONFIG, HQ_DETACHED: "1" },
    stdio: ["ignore", out, out], detached: !WIN, windowsHide: true,
  });
  kids.hq = child;
  fs.writeFileSync(HQ_PID, String(child.pid));
  child.on("exit", (code) => onExit("hq", code, async () => { await startHQ(hqPort); win?.reload(); }));
  const auth = basic("hq", state.hqPassword);
  for (let i = 0; i < 80 && child.exitCode === null; i++) {
    if ((await answers(`http://127.0.0.1:${hqPort}/hq/config`, auth)) === 200) return;
    await sleep(250);
  }
  throw new Error("HQ's server didn't start.");
}

/** A server that stops on its own is started again, up to 5 times in 5 minutes. */
function onExit(name, code, restart) {
  note(`${name} exited (${code})`);
  if (quitting) return;
  const now = Date.now();
  restarts[name] = restarts[name].filter((t) => now - t < 5 * 60_000);
  if (restarts[name].length >= 5) {
    dialog.showErrorBox("HQ", `${name === "hq" ? "HQ's server" : "OpenCode"} keeps stopping. The logs are in ${LOGS}.`);
    return;
  }
  restarts[name].push(now);
  setTimeout(() => restart().catch((e) => note(`restart ${name}: ${e.message}`)), 1500);
}

// ---- window, tray, menus -------------------------------------------------------------------------------
const hqURL = () => `http://127.0.0.1:${state.hqPort}/`;

function showWindow() {
  if (!win) return createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createWindow() {
  const b = state.bounds || {};
  win = new BrowserWindow({
    width: b.width || 1280, height: b.height || 860, x: b.x, y: b.y, minWidth: 420, minHeight: 500,
    title: "HQ", backgroundColor: "#111317", icon: ICON, show: false,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true },
  });
  win.once("ready-to-show", () => { if (!SMOKE && !process.argv.includes("--hidden") && !app.getLoginItemSettings().wasOpenedAtLogin) win.show(); });
  win.loadURL(hqURL());
  // Links to other sites open in the normal browser; the window only ever shows HQ.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url) && !url.startsWith(hqURL())) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (!url.startsWith(hqURL())) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); }
  });
  const remember = () => { if (win && !win.isMinimized() && !win.isMaximized()) { state.bounds = win.getBounds(); saveState(); } };
  win.on("resize", remember);
  win.on("move", remember);
  win.on("close", (e) => {
    if (quitting) return;
    e.preventDefault();
    win.hide();
    if (!MAC && !state.toldAboutTray) {
      state.toldAboutTray = true;
      saveState();
      new Notification({ title: "HQ is still running", body: "Chats and reviews carry on. Open or quit HQ from its icon in the tray." }).show();
    }
  });
}

function startAtLogin() {
  if (process.platform === "linux") return fs.existsSync(path.join(os.homedir(), ".config", "autostart", "hq.desktop"));
  return app.getLoginItemSettings().openAtLogin;
}
function setStartAtLogin(on) {
  if (process.platform === "linux") {
    const f = path.join(os.homedir(), ".config", "autostart", "hq.desktop");
    if (!on) return fs.rmSync(f, { force: true });
    const exe = process.env.APPIMAGE || process.execPath;
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, `[Desktop Entry]\nType=Application\nName=HQ\nExec="${exe}" --hidden\nX-GNOME-Autostart-enabled=true\n`);
    return;
  }
  app.setLoginItemSettings({ openAtLogin: on, args: ["--hidden"] });
}

let update = null; // { version, url } once a newer release is out
function buildTray() {
  const menu = Menu.buildFromTemplate([
    { label: "Open HQ", click: showWindow },
    { label: "Open in your browser", click: () => shell.openExternal(hqURL()) },
    { label: "Copy browser login (user hq)", click: () => clipboard.writeText(state.hqPassword) },
    { type: "separator" },
    { label: "Start HQ when you log in", type: "checkbox", checked: startAtLogin(), click: (i) => { setStartAtLogin(i.checked); buildTray(); } },
    ...(update ? [{ label: `Get HQ ${update.version}…`, click: () => shell.openExternal(update.url) }] : [{ label: "Check for updates", click: () => checkUpdate(true) }]),
    { label: "Show logs", click: () => shell.openPath(LOGS) },
    { type: "separator" },
    { label: "Quit HQ", click: () => app.quit() },
  ]);
  if (!tray) {
    const img = nativeImage.createFromPath(ICON).resize({ width: MAC ? 18 : 16, height: MAC ? 18 : 16 });
    tray = new Tray(img);
    tray.setToolTip("HQ");
    tray.on("click", () => (MAC ? tray.popUpContextMenu() : showWindow()));
  }
  tray.setContextMenu(menu);
}

function buildAppMenu() {
  // The standard menus: without an Edit menu, copy and paste shortcuts don't work on macOS.
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(MAC ? [{ role: "appMenu" }] : [{ label: "File", submenu: [{ label: "Close window", accelerator: "Ctrl+W", click: () => win?.hide() }, { role: "quit" }] }]),
    { role: "editMenu" },
    { label: "View", submenu: [{ role: "reload" }, { role: "toggleDevTools" }, { type: "separator" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { type: "separator" }, { role: "togglefullscreen" }] },
    { role: "windowMenu" },
    { role: "help", submenu: [{ label: "HQ on GitHub", click: () => shell.openExternal("https://github.com/FimeV1/byte-hq") }, { label: "Show logs", click: () => shell.openPath(LOGS) }] },
  ]));
}

// ---- updates: tell, don't install (unsigned builds can't update themselves on macOS) ------------------------
const newer = (a, b) => {
  const pa = a.split(".").map(Number), pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
};
async function checkUpdate(byHand = false) {
  try {
    const r = await fetch(RELEASES, { headers: { accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(10_000) });
    const rel = await r.json();
    const v = String(rel.tag_name || "").replace(/^v/, "");
    if (/^\d+\.\d+\.\d+$/.test(v) && newer(v, app.getVersion())) {
      update = { version: v, url: rel.html_url || RELEASE_PAGE };
      buildTray();
      if (state.toldUpdate !== v || byHand) {
        state.toldUpdate = v;
        saveState();
        const n = new Notification({ title: `HQ ${v} is out`, body: "Click to download it. Your chats and settings stay." });
        n.on("click", () => shell.openExternal(update.url));
        n.show();
      }
    } else if (byHand) dialog.showMessageBox({ message: `HQ ${app.getVersion()} is the newest version.` });
  } catch (e) {
    if (byHand) dialog.showMessageBox({ message: `Couldn't check for updates: ${e.message}` });
  }
}

/** HQ works on git copies of your projects. Say once, plainly, if git is missing. */
function checkGit() {
  try { execFileSync("git", ["--version"], { stdio: "ignore", env: { ...process.env, PATH: ENV_PATH }, timeout: 5000 }); return; } catch {}
  if (state.toldGit) return;
  state.toldGit = true;
  saveState();
  const how = MAC ? "Run  xcode-select --install  in Terminal (or install Xcode's command line tools)."
    : WIN ? "Install Git for Windows from git-scm.com, then restart HQ." : "Install git with your package manager, then restart HQ.";
  dialog.showMessageBox({ type: "info", message: "Projects need git", detail: `HQ makes changes on a git copy of your project, so you can test and review them before they go live. Plain chats work without it.\n\n${how}` });
}

/** HQ_DESKTOP_SMOKE=1: wait for HQ's page to draw, report what it shows, save a screenshot, quit. */
async function smoke() {
  await new Promise((ok) => (win.webContents.isLoading() ? win.webContents.once("did-finish-load", ok) : ok()));
  await sleep(4000);
  const info = await win.webContents.executeJavaScript(
    "({ title: document.title, text: document.body.innerText.slice(0, 400), login: !!document.querySelector('input[name=password]') })");
  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(DATA, "smoke.png"), img.toPNG());
  const models = await fetch(`http://127.0.0.1:${state.ocPort}/api/model`, { headers: { authorization: basic("opencode", state.ocPassword) } }).then((r) => r.json()).catch(() => null);
  const cfg = await fetch(`http://127.0.0.1:${state.ocPort}/api/config`, { headers: { authorization: basic("opencode", state.ocPassword) } }).then((r) => r.json()).catch(() => null);
  console.log("SMOKE " + JSON.stringify({ ...info, models: models?.data?.length, ocConfig: cfg?.find?.((d) => d.path?.endsWith("opencode.jsonc"))?.info, screenshot: path.join(DATA, "smoke.png") }));
  app.quit();
}

// ---- start --------------------------------------------------------------------------------------------
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", showWindow);
  app.on("activate", showWindow);
  app.on("before-quit", () => { quitting = true; killTree(kids.hq); killTree(kids.opencode); fs.rmSync(OC_PID, { force: true }); fs.rmSync(HQ_PID, { force: true }); });
  app.on("window-all-closed", () => {}); // keep running in the tray

  app.whenReady().then(async () => {
    state = readJSON(STATE_FILE, {});
    fs.mkdirSync(LOGS, { recursive: true });
    buildAppMenu();
    const splash = new BrowserWindow({ width: 360, height: 180, frame: false, resizable: false, show: !SMOKE, backgroundColor: "#111317" });
    splash.loadURL("data:text/html," + encodeURIComponent(
      '<body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#111317;color:#c9cdd4;font:15px -apple-system,Segoe UI,sans-serif">Starting HQ…</body>'));
    try {
      // Servers left behind by a crash of this app hold the ports (and may be an older build): stop them first.
      await reclaim(OC_PID, (cmd) => (WIN ? /"opencode\.exe"/i.test(cmd) : cmd.includes(OC_BIN) && / serve /.test(cmd)));
      await reclaim(HQ_PID, (cmd) => (WIN ? /"HQ\.exe"/i.test(cmd) : cmd.includes(path.join(HQ_DIR, "server.mjs"))));
      const ocPort = await port("ocPort");
      const hqPort = await port("hqPort");
      ensureSetup(hqPort, ocPort);
      // The window signs in to HQ by itself: every request to HQ's address carries the login.
      session.defaultSession.webRequest.onBeforeSendHeaders({ urls: [`http://127.0.0.1:${hqPort}/*`] }, (d, cb) => {
        cb({ requestHeaders: { ...d.requestHeaders, Authorization: basic("hq", state.hqPassword) } });
      });
      // Microphone (dictation, voice mode), clipboard and notifications for HQ's own pages only.
      session.defaultSession.setPermissionRequestHandler((wc, perm, ok) => ok(wc.getURL().startsWith(hqURL()) && ["media", "clipboard-sanitized-write", "notifications", "fullscreen"].includes(perm)));
      await startOpenCode(ocPort);
      await startHQ(hqPort);
      buildTray();
      createWindow();
      if (SMOKE) return smoke();
      checkGit();
      checkUpdate();
      setInterval(() => checkUpdate(), 12 * 3600_000).unref?.();
    } catch (e) {
      note(`start failed: ${e.stack || e.message}`);
      if (SMOKE) { console.log("SMOKE FAIL " + e.message); app.quit(); return; }
      const r = await dialog.showMessageBox({ type: "error", message: "HQ couldn't start", detail: `${e.message}\n\nThe logs are in ${LOGS}.`, buttons: ["Show logs", "Quit"] });
      if (r.response === 0) await shell.openPath(LOGS);
      app.quit();
    } finally {
      splash.destroy();
    }
  });
}
