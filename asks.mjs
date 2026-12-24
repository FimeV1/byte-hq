// Permission prompts HQ answers by itself.
//
// 1. OpenCode judges a shell command's folders by their text: a link that leads back into the project asks, and some
//    versions read each `cd` from the chat's folder, not from where the earlier `cd` left it: a command
//    like `cd assets/models && ls ... ; cd ../.. && sed -n 60,90p scripts/util/lib.gd` stays inside the project but
//    asks for external_directory on the folder above, and the chat waits until someone notices. HQ replays the
//    command's cd steps itself and approves that one prompt ("once") only when every cd and every path in the command
//    lands inside the chat's folder (symlinks followed). Anything it can't follow (variables, ~, cd -, cd in a pipe or
//    a background job, a folder not on this machine) is left for the user.
// 2. A chat the user marks Unattended (metadata hqUnattended) gets every other prompt refused at once, and is told
//    why so it carries on without it. Refusing never widens access. Tests: dev/asks_test.mjs.
import fs from "node:fs";
import path from "node:path";

/** Real path of p, following symlinks on the part of it that exists. */
function real(p) {
  let head = p, tail = "";
  for (;;) {
    try { return path.join(fs.realpathSync(head), tail); } catch { /* not there yet */ }
    const up = path.dirname(head);
    if (up === head) return p;
    tail = path.join(path.basename(head), tail);
    head = up;
  }
}

const inside = (root, p) => {
  const r = real(root), x = real(p);
  return x === r || x.startsWith(r + path.sep);
};

/** Split a shell command into [separator, words] steps; null if it can't be read safely. */
function steps(cmd) {
  if (/[$`~]|<\(|>\(/.test(cmd)) return null; // variables, command substitution, home, process substitution
  const out = [];
  let words = [], word = "", sep = "start", quote = "";
  const endWord = () => { if (word) words.push(word); word = ""; };
  const endStep = (next) => { endWord(); if (words.length) out.push([sep, words]); words = []; sep = next; };
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (quote) { if (c === quote) quote = ""; else word += c; continue; }
    if (c === "'" || c === '"') { quote = c; continue; }
    if (c === "\\") { word += cmd[++i] ?? ""; continue; }
    if (c === "&" && cmd[i + 1] === "&") { endStep("&&"); i++; continue; }
    if (c === "|" && cmd[i + 1] === "|") { endStep("||"); i++; continue; }
    if (c === ";" || c === "\n") { endStep(";"); continue; }
    if (c === "|") { endStep("|"); continue; }
    if (c === "&") { endStep("&"); continue; }
    if (c === "(" || c === ")") return null; // subshells: cd inside them doesn't carry on
    if (/\s/.test(c)) { endWord(); continue; }
    word += c;
  }
  if (quote) return null;
  endStep("end");
  return out;
}

/**
 * Does every cd and every path-like word in this shell command stay inside root? true / false, or null when it
 * can't tell (then the prompt is left to the user).
 */
export function staysInside(cmd, root) {
  const all = steps(String(cmd || ""));
  if (!all) return null;
  let cwd = root;
  for (let i = 0; i < all.length; i++) {
    const [sep, words] = all[i];
    const nextSep = all[i + 1]?.[0];
    if (words[0] === "cd") {
      // A cd before or after a pipe / background job runs in its own process: where it leaves the folder isn't knowable here.
      if (sep === "|" || sep === "&" || nextSep === "|" || nextSep === "&") return null;
      const to = words[1];
      if (!to || to === "-" || words.length > 2) return null;
      cwd = path.resolve(cwd, to);
      if (!inside(root, cwd)) return false;
      continue;
    }
    for (const w of words.slice(1)) {
      if (w.startsWith("-") && !w.includes("/")) continue; // a flag
      const v = w.includes("=") && !w.startsWith("/") ? w.slice(w.indexOf("=") + 1) : w; // --out=path
      if (!v.includes("/") && v !== "..") continue; // not a path
      if (/^[a-z]+:\/\//i.test(v)) continue; // a URL
      // Globs and sed scripts contain "/": judge the part before any glob or regex character.
      const plain = v.split(/[*?[\]{}]/)[0];
      if (!plain) continue;
      if (!inside(root, path.resolve(cwd, plain))) return false;
    }
  }
  return true;
}

export function createAsks({ call, log }) {
  const handled = new Set();
  /** A permission.asked event (data = the request, or { permission: request }). */
  async function onAsk(b, data) {
    const p = data?.permission || data;
    if (!p?.id || !p.sessionID || handled.has(p.id)) return;
    handled.add(p.id);
    const sid = p.sessionID;
    const ses = (await call(b, "GET", `/session/${sid}`).catch(() => null))?.data;
    if (!ses) return;
    const root = ses.location?.directory || "";

    // 1. A shell prompt for a folder outside, from a command that never leaves the chat's folder.
    if (p.action === "external_directory" && p.source?.type === "tool" && root && fs.existsSync(root)) {
      const msg = (await call(b, "GET", `/session/${sid}/message?limit=10`).catch(() => null))?.data?.find((m) => m.id === p.source.messageID);
      const part = msg?.content?.find((x) => x.type === "tool" && x.id === p.source.id);
      const cmd = part?.name === "shell" || part?.name === "bash" ? part?.state?.input?.command : null;
      const verdict = cmd ? staysInside(cmd, root) : null;
      if (verdict === true) {
        await call(b, "POST", `/session/${sid}/permission/${p.id}/reply`, { decision: "once" })
          .then(() => log(`asks ${sid}: approved external_directory ${(p.resources || []).join(", ")}: the command stays in ${root} (${cmd.slice(0, 160)})`))
          .catch((e) => log(`asks ${sid}: couldn't approve: ${e.message}`));
        return;
      }
      if (cmd) log(`asks ${sid}: left for the user (${verdict === false ? "the command really leaves the folder" : "can't follow its cd steps"}): ${cmd.slice(0, 160)}`);
    }

    // 2. Unattended chats: refuse at once and tell the model, so it carries on instead of waiting for nobody.
    if (ses.metadata?.hqUnattended) {
      const what = `${p.action} ${(p.resources || []).join(", ")}`;
      await call(b, "POST", `/session/${sid}/permission/${p.id}/reply`, { decision: "reject" }).catch(() => {});
      log(`asks ${sid}: refused ${what} (unattended chat)`);
      // The refusal ends the model's turn: wait for it to stop, then explain.
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        const active = (await call(b, "GET", "/session/active").catch(() => ({ data: {} }))).data || {};
        if (!active[sid]) break;
      }
      await call(b, "POST", `/session/${sid}/prompt`, {
        text: `HQ refused: ${what}. This chat is unattended (nobody is here to approve prompts), so anything that needs approval is refused: stay inside the project folder (use paths from the project root instead of cd ..), don't delete files with rm, and don't touch anything outside it. Carry on with your task from where you are, without that.`,
      }).catch((e) => log(`asks ${sid}: couldn't tell the chat about the refusal: ${e.message}`));
    }
  }
  return { onAsk };
}
