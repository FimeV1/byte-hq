// Stray OpenCode reaper.
//
// Any opencode CLI command (`opencode models`, `opencode run`, ...) quietly starts an `opencode serve --service`
// on whatever XDG data dir it was given. Run with HQ's dirs (a chat checking a config edit, say), that service
// outlives the command and keeps running old chats in the background, holding the GPU, and nothing says why.
// hq-guard refuses the CLI in chats; this is the net for anything that still gets through (a script, your own
// terminal, a new subcommand).
//
// Every minute: an `opencode serve --service` older than graceS whose XDG_DATA_HOME is one of `dataDirs` (your
// OpenCode servers' data dirs, config "strayReaper") is stopped (TERM, then KILL), logged, and pushed to your phone.
// Servers started as `opencode serve --hostname .. --port ..` never match. A --service on any other data dir is only
// logged, once. Off when no dataDirs are set, and on Windows (no `ps`).
import { execFile } from "node:child_process";
import os from "node:os";
import path from "node:path";

const run = (cmd, args) => new Promise((res) => execFile(cmd, args, { timeout: 10_000, maxBuffer: 4 << 20 }, (e, out) => res(e ? "" : String(out))));

// ps etime: [[dd-]hh:]mm:ss -> seconds
export function etimeSeconds(s) {
  const m = String(s).trim().match(/^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/);
  if (!m) return 0;
  return (+(m[1] || 0)) * 86400 + (+(m[2] || 0)) * 3600 + (+m[3]) * 60 + (+m[4]);
}

export function createStrayReaper({ log = console.log, notify = async () => {}, everyMs = 60_000, graceS = 90, dataDirs = [] } = {}) {
  const ignored = new Set();   // pids already logged as "not HQ's store"
  const hq = dataDirs.map((d) => path.resolve(String(d).startsWith("~") ? path.join(os.homedir(), String(d).slice(1)) : d));

  async function tick() {
    // The program (first word of args) decides, never the command text: a shell whose script merely MENTIONS
    // "opencode serve --service" (a pgrep, this very check run by hand) must not match (caught in testing).
    // (ps `comm` is cut to 16 chars on macOS, so it can't be used.)
    const out = await run("ps", ["-Ao", "pid=,etime=,args="]);
    const reaped = [];
    for (const line of out.split("\n")) {
      const m = line.trim().match(/^(\d+)\s+(\S+)\s+(\S+)\s+serve\s+--service\b/);
      if (!m || path.basename(m[3]) !== "opencode") continue;
      const pid = Number(m[1]), age = etimeSeconds(m[2]);
      if (age < graceS) continue;
      const env = await run("ps", ["eww", "-o", "command=", "-p", String(pid)]);
      const dataHome = (env.match(/(?:^|\s)XDG_DATA_HOME=(\S+)/) || [])[1];
      if (!dataHome || !hq.includes(path.resolve(dataHome))) {
        if (!ignored.has(pid)) { ignored.add(pid); log(`stray-oc: leaving pid ${pid} (opencode --service on ${dataHome || "the default data dir"}, not an HQ chat store)`); }
        continue;
      }
      try { process.kill(pid, "SIGTERM"); } catch { continue; }
      await new Promise((r) => setTimeout(r, 5000));
      try { process.kill(pid, 0); process.kill(pid, "SIGKILL"); } catch {}
      const why = `pid ${pid}, up ${Math.round(age / 60)} min, on ${dataHome}`;
      log(`stray-oc: STOPPED a stray opencode --service (${why}): something ran the opencode CLI with HQ's data dir`);
      reaped.push(why);
    }
    if (reaped.length) {
      await notify("HQ stopped a stray OpenCode server",
        `It was running HQ chats in the background (${reaped.join("; ")}). Something ran the opencode CLI; hq.log has details.`).catch(() => {});
    }
    return reaped;
  }

  let timer = null;
  return {
    tick,
    start() { if (!hq.length || process.platform === "win32") return this; if (!timer) { timer = setInterval(() => tick().catch((e) => log(`stray-oc: ${e.message}`)), everyMs); timer.unref(); } return this; },
    stop() { clearInterval(timer); timer = null; },
  };
}
