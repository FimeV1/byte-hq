// HQ guard: an OpenCode 2.x server plugin that stops local models burning time on failed edits.
//
// Why: a local model once spent ~45 min on ONE mis-indented line it had written itself. The edit tool needs an
// exact copy of the old text, the model couldn't count runs of spaces, and nothing told it to stop, so it re-read
// the same 5 lines ~90 times and retried the edit 6 times, even after calling it "cosmetic".
//
// 1. Spacing-tolerant edits: when an edit's oldString isn't in the file exactly but matches exactly ONE place
//    once spaces/tabs are ignored, the plugin swaps in the file's real text (and re-indents newString to match),
//    so the edit lands instead of failing.
// 2. Stop rule: after MAX_FAILS failed changes in a row to one file, or MAX_INSPECTS look-ups of a file whose
//    edit already failed, the next call is refused with a message telling the model to stop and report to the
//    user in 3 lines (and to skip it if it's cosmetic). The block lifts when the user sends a message.
// 3. After 20 tool calls without a file change, a note asks the model to make the change or name the one thing
//    it still needs to find out.
// 4. Questions the user can't fully answer on the question form (pick an option AND type something, or two
//    questions in one) are refused, with how to ask instead.
//
// Loaded by OpenCode from the "plugins" list in opencode.jsonc (README › Keep models on track). Log: LOG below.
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { homedir } from "node:os";

const LOG = process.env.HQ_GUARD_LOG || join(homedir(), ".hq-app", "hq-guard.log");
const MAX_FAILS = Number(process.env.HQ_GUARD_MAX_FAILS || 3);
const MAX_INSPECTS = Number(process.env.HQ_GUARD_MAX_INSPECTS || 6);
const EDIT_TOOLS = new Set(["edit", "write", "patch", "apply_patch", "multiedit"]);
const INSPECT_TOOLS = new Set(["read", "shell", "bash", "grep", "glob"]);
// After many tool calls without changing a file, a model is usually re-reading and re-reasoning, not progressing.
const NO_CHANGE_NUDGE = Number(process.env.HQ_GUARD_NO_CHANGE_NUDGE || 20);

try { mkdirSync(dirname(LOG), { recursive: true }); } catch {}
const log = (m) => { try { appendFileSync(LOG, `${new Date().toISOString()} ${m}\n`); } catch {} };
const files = new Map();          // `${session}\n${abs path}` -> { fails, inspects, lastError }
const flexMatched = new Map();    // tool call id -> note for the result
const blocked = new Set();        // tool call ids this plugin refused (their error isn't counted again)
const sinceChange = new Map();    // session -> tool calls since its last successful file change

const keyOf = (sid, p) => `${sid}\n${p}`;
const stateOf = (sid, p) => {
  const k = keyOf(sid, p);
  if (!files.has(k)) files.set(k, { fails: 0, inspects: 0, lastError: "" });
  return files.get(k);
};
const absPath = (p, dir) => (typeof p !== "string" || !p ? null : isAbsolute(p) ? p : dir ? resolve(dir, p) : null);
const pathOf = (t, dir) => absPath(t.input?.path ?? t.input?.filePath ?? t.input?.file_path, dir);
const firstLine = (s) => String(s || "").split("\n")[0].slice(0, 200);

function stopMessage(file, st, why) {
  const err = firstLine(String(st.lastError || "").split(file).join(basename(file)).replace(/\. It must match exactly.*$/, ""));
  return [
    `HQ STOP: ${why} (${basename(file)})` + (err ? `. Last error: ${err}` : "") + ".",
    "Do not try again and do not inspect the file to work out why.",
    "Your next message goes to the user, in 3 short lines:",
    "1) what you were changing, 2) what keeps failing, 3) whether it matters.",
    "If it is cosmetic (spacing, alignment, a comment), say so and carry on with the rest of the task without it.",
    `Changes to ${basename(file)} stay blocked until the user replies.`,
  ].join("\n");
}

// ---- spacing-tolerant matching -------------------------------------------------------------------------
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const lead = (s) => s.match(/^[ \t]*/)[0];

function flexRegex(old) {
  const lines = old.replace(/\r\n/g, "\n").split("\n");
  const parts = lines.map((l, i) => {
    const body = l.trim();
    const first = i === 0, last = i === lines.length - 1;
    if (!body) return "[ \\t]*";
    const core = body.split(/[ \t]+/).map(esc).join("[ \\t]+");
    // A first line given WITH indentation means "a whole line": anchor it to a line start. Without, it is a
    // fragment that starts mid-line, so keep its start exact. Same for the end of the last line.
    const pre = first ? (lead(l) ? "(?:^|(?<=\\n))[ \\t]*" : "") : "[ \\t]*";
    const post = last && !/[ \t]$/.test(l) ? "" : "[ \\t]*";
    return pre + core + post;
  });
  return new RegExp(parts.join("\\r?\\n"), "g");
}

function reindent(newString, modelIndent, realIndent) {
  if (modelIndent === realIndent) return newString;
  return newString.split("\n").map((l) => (l.startsWith(modelIndent) && l.trim() ? realIndent + l.slice(modelIndent.length) : l)).join("\n");
}

const norm = (l) => l.trim().split(/[ \t]+/).join(" ");

// Lines of newString that just repeat an old line (unchanged context the model copied with its own spacing)
// get the file's real text back, so a fuzzy match never re-spaces lines the model didn't mean to change.
function restoreContext(oldString, real, newString) {
  const oldLines = oldString.replace(/\r\n/g, "\n").split("\n");
  const realLines = real.replace(/\r\n/g, "\n").split("\n");
  if (oldLines.length !== realLines.length) return null;
  const pool = new Map();
  oldLines.forEach((l, i) => { const k = norm(l); if (k) pool.set(k, [...(pool.get(k) || []), realLines[i]]); });
  return newString.split("\n").map((l) => {
    const q = pool.get(norm(l));
    return q && q.length ? q.shift() : l;
  }).join("\n");
}

// Per-line indentation: each old line's indent maps to the real line's indent (spaces vs tabs, 13 vs 12...).
// A new line takes the mapping of the longest old indent it starts with.
function reindentLines(oldString, real, newString) {
  const o = oldString.replace(/\r\n/g, "\n").split("\n"), r = real.replace(/\r\n/g, "\n").split("\n");
  if (o.length !== r.length) return reindent(newString, lead(oldString), lead(real));
  const pairs = new Map();
  o.forEach((l, i) => { if (l.trim() && !pairs.has(lead(l))) pairs.set(lead(l), lead(r[i])); });
  const keys = [...pairs.keys()].sort((a, b) => b.length - a.length);
  return newString.split("\n").map((l) => {
    if (!l.trim()) return l;
    const k = keys.find((k) => l.startsWith(k) && (k.length > 0 || lead(l) === ""));
    return k === undefined ? l : pairs.get(k) + l.slice(k.length);
  }).join("\n");
}

// Returns { exact: bool, fixed: {oldString, newString} | null, count }
function tryMatch(text, oldString, newString) {
  if (text.includes(oldString)) return { exact: true, fixed: null, count: 1 };
  if (!oldString.trim()) return { exact: false, fixed: null, count: 0 };
  const hits = [...text.matchAll(flexRegex(oldString))];
  if (hits.length !== 1) return { exact: false, fixed: null, count: hits.length };
  const real = hits[0][0];
  // An edit that only changes spacing is the point of the edit: take newString as written (it is the
  // spacing the model wants). Otherwise fix indentation per line and give unchanged context lines back
  // their real text.
  if (norm(oldString.replace(/\n/g, " ")) === norm(newString.replace(/\n/g, " "))) {
    return { exact: false, count: 1, fixed: { oldString: real, newString } };
  }
  const re = reindentLines(oldString, real, newString);
  return { exact: false, count: 1, fixed: { oldString: real, newString: restoreContext(oldString, real, re) ?? re } };
}

// ---- questions the user can't fully answer --------------------------------------------------------------
// A model asked "which option, AND what's the exact model tag? Reply with the tag too" as ONE question with two
// options. The form lets the user pick an option OR type an answer, not both, so they picked one and the model then
// complained it hadn't been given the tag (a tag it should have looked up itself). Refuse such questions before the
// user sees them and say how to ask instead.
const ASKS_FOR_TYPING = /\b(reply with|tell me (the|what|which|its|your)|in your (reply|answer)|type (in |out )?(the|it|your)|also (give|send|tell)|let me know the)\b/i;

function badQuestion(input) {
  const qs = Array.isArray(input?.questions) ? input.questions : [];
  for (const q of qs) {
    const opts = Array.isArray(q?.options) ? q.options : [];
    if (!opts.length) continue;
    const text = [q.question, ...opts.map((o) => o?.description)].filter(Boolean).join(" ");
    const marks = (String(q.question || "").match(/\?/g) || []).length;
    if (ASKS_FOR_TYPING.test(text) || marks >= 2) {
      return [
        "HQ: this question was not shown to the user. On the question form they can pick ONE option or type ONE answer,",
        "never both, so a question that offers options and also asks them to type something (or asks two things at once)",
        "can't be answered in full. Ask again in ONE call with each thing as its own entry in the `questions` list (they",
        "see them together on one card and answer each): one question with options for the decision, another for any",
        "value, with the likely values as options (they can still type their own). Before asking for a fact (a tag, path,",
        "file name, size, port), look it up yourself; ask the user only for decisions and things only they know.",
      ].join("\n");
    }
  }
  return null;
}

// ---- the opencode CLI: HARD LINE ------------------------------------------------------------------------
// Any opencode CLI command (`opencode models`, `opencode run`, even `--version`) quietly starts an `opencode serve
// --service` on the data dir it was given. Run by a chat with HQ's dirs (say, to check a config edit), that service
// outlives the command and keeps running old chats in the background, holding the GPU, until someone finds it. So the
// binary is refused in any command position, whatever the subcommand. Mentions are fine (grep/cat/ps/pgrep/which:
// the word isn't the command). stray_oc.mjs in HQ is the net for anything that still gets through.
const PRE = String.raw`(?:^|[\n;&|(\x60{]|\$\(|\b(?:sh|bash|zsh|cmd|powershell|pwsh)(?:\.exe)?\s+(?:[-/]\w+\s+)*["']?)\s*`;
const WRAP = String.raw`(?:(?:[A-Za-z_][A-Za-z0-9_]*=\S*|sudo|nohup|exec|env|command|time|timeout\s+\S+|xargs|npx|bunx|bun\s+x|pnpm\s+dlx|npm\s+exec|Start-Process(?:\s+-FilePath)?|&)\s+)*`;
const OC_CLI = new RegExp(PRE + WRAP + String.raw`["']?(?:[^\s;&|"'()]*[\/\\])?opencode(?:\.exe|\.cmd|\.ps1)?["']?(?=$|[\s;&|)"'])`, "i");
const opencodeCli = (cmd) => typeof cmd === "string" && OC_CLI.test(cmd);
const OC_CLI_MSG = [
  "HQ HARD STOP: never run the opencode program (any subcommand, any path: models, run, serve, --version, all of it).",
  "Every opencode command starts a hidden OpenCode server on the chat database that keeps running old chats after",
  "your command ends, in the background, until someone finds it. There is no safe form.",
  "Do it another way:",
  "- check a config edit: the servers hot-reload opencode.jsonc; read the OpenCode server log for errors after saving,",
  "  and check the file parses (comments + trailing commas are fine):",
  "  node -e \"new Function('return '+require('fs').readFileSync('PATH/opencode.jsonc','utf8'))(); console.log('parses')\"",
  "- check a model works: curl its endpoint directly (POST <base>/v1/chat/completions with a 1-line prompt, max_tokens 5)",
  "- see what models HQ offers: read the provider blocks in opencode.jsonc",
  "- start/stop/restart an OpenCode server, or anything you can't check another way: stop and ask the user.",
  "Do not look for a way round this (aliases, copies of the binary, scripts that call it). Carry on with the rest of the task.",
].join("\n");

export default {
  id: "hq-guard",
  setup(api) {
    const dir = api.location?.directory;
    log(`loaded for ${dir}`);

    api.tool.hook("execute.before", (t) => {
      const sid = t.sessionID;
      const tool = t.tool;

      // Before everything else: no tool that runs a command may start the opencode CLI (see OC_CLI_MSG).
      const runs = [t.input?.command, t.input?.cmd, t.input?.script];
      if (runs.some(opencodeCli)) {
        log(`BLOCK-OPENCODE-CLI ${tool} session=${sid} ${String(runs.find(opencodeCli)).slice(0, 200)}`);
        throw new Error(OC_CLI_MSG);
      }

      if (tool === "question") {
        const why = badQuestion(t.input);
        if (why) {
          log(`BAD-QUESTION session=${sid} ${JSON.stringify(t.input).slice(0, 300)}`);
          throw new Error(why);
        }
        return;
      }

      if (EDIT_TOOLS.has(tool)) {
        const file = pathOf(t, dir);
        if (!file) return;
        const st = stateOf(sid, file);
        if (st.fails >= MAX_FAILS) {
          blocked.add(t.id);
          log(`BLOCK ${tool} ${file} (fails=${st.fails}) session=${sid}`);
          throw new Error(stopMessage(file, st, `${st.fails} changes in a row have failed`));
        }
        if (tool !== "edit" || typeof t.input?.oldString !== "string" || t.input?.replaceAll) return;
        let text;
        try { text = readFileSync(file, "utf8"); } catch { return; }   // new/unreadable file: let the tool decide
        const m = tryMatch(text, t.input.oldString, t.input.newString ?? "");
        if (m.exact) return;
        if (m.fixed) {
          t.input = { ...t.input, ...m.fixed };
          flexMatched.set(t.id, "HQ note: your oldString differed from the file only in spacing, so the file's real text was used and newString re-indented to match. You don't need to retry this edit.");
          log(`FLEX ${file} session=${sid}`);
          return;
        }
        // It will fail. If this is the last allowed failure, refuse it now with the stop message.
        if (st.fails + 1 >= MAX_FAILS) {
          st.fails += 1;
          st.lastError = m.count > 1 ? `oldString matches ${m.count} places` : "oldString not found in the file";
          blocked.add(t.id);
          log(`STOP ${file} (fails=${st.fails}) session=${sid}`);
          throw new Error(stopMessage(file, st, `${st.fails} changes in a row have failed`));
        }
        return;
      }

      if (INSPECT_TOOLS.has(tool)) {
        // Count look-ups of files whose edit already failed (the "print it with dots" loop).
        const cmd = String(t.input?.command ?? t.input?.pattern ?? "");
        const target = pathOf(t, dir);
        for (const [k, st] of files) {
          const [s, file] = k.split("\n");
          if (s !== sid || st.fails === 0) continue;
          if (target !== file && !cmd.includes(basename(file))) continue;
          st.inspects += 1;
          if (st.inspects > MAX_INSPECTS) {
            blocked.add(t.id);
            log(`BLOCK-INSPECT ${tool} ${file} (inspects=${st.inspects}) session=${sid}`);
            throw new Error(stopMessage(file, st, `you have looked at it ${st.inspects - 1} times since a change to it failed`));
          }
        }
      }
    });

    api.tool.hook("execute.after", (t) => {
      if (!(EDIT_TOOLS.has(t.tool) && t.status === "completed")) {
        const n = (sinceChange.get(t.sessionID) || 0) + 1;
        sinceChange.set(t.sessionID, n);
        if (n >= NO_CHANGE_NUDGE && (n - NO_CHANGE_NUDGE) % 10 === 0 && t.status === "completed") {
          log(`NUDGE ${n} calls without a file change session=${t.sessionID}`);
          try {
            t.result.content = [...(t.result.content || []), { type: "text", text:
              `HQ note: that is ${n} tool calls since your last file change. If you know what to change, make the change now. ` +
              "If you don't, say in one or two sentences what you still need to find out, then find out that one thing." }];
          } catch {}
        }
      } else sinceChange.set(t.sessionID, 0);
      if (!EDIT_TOOLS.has(t.tool)) return;
      const file = pathOf(t, dir);
      if (!file) return;
      const st = stateOf(t.sessionID, file);
      if (blocked.delete(t.id)) return;
      if (t.status === "error") {
        st.fails += 1;
        st.lastError = t.error?.message || "";
        log(`FAIL ${t.tool} ${file} (fails=${st.fails}) session=${t.sessionID}`);
        return;
      }
      if (t.status === "completed") {
        st.fails = 0; st.inspects = 0; st.lastError = "";
        const note = flexMatched.get(t.id);
        if (note) {
          flexMatched.delete(t.id);
          try { t.result.content = [...(t.result.content || []), { type: "text", text: note }]; } catch {}
        }
      }
    });

    // The user's reply lifts every block in that session.
    try {
      api.session.hook("prompt", (p) => {
        const sid = p?.sessionID;
        if (!sid) return;
        for (const k of [...files.keys()]) if (k.startsWith(sid + "\n")) files.delete(k);
        sinceChange.delete(sid);
        log(`RESET on new prompt session=${sid}`);
      });
    } catch (e) { log(`session.hook unavailable: ${e}`); }
  },
};
export { tryMatch, badQuestion, opencodeCli };  // for tests (test.mjs)
