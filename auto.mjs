// Auto mode: HQ picks the model and reviews the work itself, so you never have to decide.
//
// How it chooses (settings in config.auto, see config.example.json):
//   - Worker AND reviewer: the PRIMARY model when it's available (healthy, and your optional busy check says the
//     machine isn't busy), otherwise the FALLBACK model.
//   - A fallback loaded only for a review can be unloaded straight after it (optional fallback.unload).
//   - Long chats are compacted before a primary turn once they pass compactAt tokens.
//   - Pictures: if the primary can't see images, an optional vision model describes them as text first.
//
// Runs in the HQ server (not the browser), so it keeps working when your phone is locked.
// A chat is in Auto mode when its OpenCode session metadata has hqAuto: true.
// For tests, config.auto.fakeState replaces the availability check with a fixed {up, busy, reason}.
import { syncHandoff } from "./handoff.mjs";
import { createAsks } from "./asks.mjs";
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { commitLine } from "./copies.mjs";
import { fixPrompt, gateReview, isFixRound, tryItLine, tryPrompt } from "./src/reviewGate.mjs";

/**
 * Shrink a picture to 1600 px on its long side (JPEG) before a vision model reads it: a full-size phone screenshot
 * costs ~3x the vision tokens. Not below 1600 px: smaller images made models misread text. Uses macOS's sips;
 * on other systems (or if anything fails) the original picture is used.
 */
async function shrinkPicture(dataUri) {
  const m = /^data:(image\/[\w.+-]+);base64,(.*)$/s.exec(dataUri || "");
  if (!m || process.platform !== "darwin") return dataUri;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hq-pic-"));
  try {
    const src = path.join(dir, "in"), out = path.join(dir, "out.jpg");
    fs.writeFileSync(src, Buffer.from(m[2], "base64"));
    await new Promise((res, rej) => execFile("/usr/bin/sips", ["-Z", "1600", "-s", "format", "jpeg", "-s", "formatOptions", "85", src, "--out", out], { timeout: 20_000 }, (e) => (e ? rej(e) : res())));
    return "data:image/jpeg;base64," + fs.readFileSync(out).toString("base64");
  } catch {
    return dataUri;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const REVIEW_RULES = [
  { action: "*", resource: "*", effect: "deny" }, // in order: deny everything, then allow reading
  { action: "read", resource: "*", effect: "allow" },
  { action: "grep", resource: "*", effect: "allow" },
  { action: "glob", resource: "*", effect: "allow" },
];
const MAX_FIX_ROUNDS = 2;
// Known ways around guard-type code, added to reviews of changes that match (see the file itself).
const CHECKLISTS = path.join(path.dirname(new URL(import.meta.url).pathname), "review-checklists.md");

/**
 * OpenCode names a chat once, from its first message, so a "hi" to test a model leaves it called "Greeting".
 * The sidebar tidy (auto.tidy) archives such chats when nothing real happened in them.
 */
export const GENERIC_TITLE = /^(|.*\bgreetings?\b.*|hi|hey|hello|new (chat|session).*|untitled|test(ing)?|casual (chat|conversation)|small talk|check[- ]?in)$/i;
const TEST_OPENER = /^\s*(hi|hey|hiya|hello|yo|sup|howdy|test(ing)?|ping|you there|are you there|good (morning|afternoon|evening)|continue|go on|carry on|keep going|ok(ay)?|yes|yep|thanks|thank you)[\s!.?,:)]*$/i;
/** The first message that says what the chat is about: skips "hi"/"test"/"ok" fillers and HQ's own nudges. */
export function titleSource(userTexts) {
  return userTexts.map((t) => String(t || "").trim()).find((t) => t && !TEST_OPENER.test(t) && !t.startsWith("Go on: do that now.")) || "";
}

/**
 * True when a model's final message announces a next step without doing it ("Let me reproduce the bug first.") and
 * isn't handing over to the user. Local models often end a turn like this: the harness treats a reply with no tool
 * call as finished, so the task just stops. Tests: dev/stalled_test.mjs.
 */
export function announcedNextStep(text) {
  const t = String(text || "").trim();
  if (!t) return false;
  const last = t.split(/\n\s*\n/).filter((p) => p.trim()).pop().trim();      // last paragraph
  if (last.includes("?")) return false;                                          // asking the user something
  if (/\b(let me know|wait for (you|your)|if you('d| would) like|want me to|shall i|should i|would you like|when you're ready|up to you|your call)\b/i.test(last)) return false;
  if (/\b(done|finished|complete[sd]?|all set|that's it|in place now|is now (live|working|fixed))\b[^.]*\.?\s*$/i.test(last)) return false;
  // Offers that wait for the user ("pick those two and I'll…", "say so and I'll…") and promises about later ("I'll ping
  // you when it finishes") are not a step the model forgot to take.
  if (/\b(say so|tell me|pick|choose|send me|give me|confirm|point me)\b[^.!?]*\band (i'll|i will)\b/i.test(last)) return false;
  if (/\bi('ll| will) (ping|tell|let|update|notify) you\b|\b(when|once) it('s| is)? (finishes|finished|done|ready|completes)\b/i.test(last)) return false;
  const tail = last.split(/(?<=[.!])\s+/).slice(-2).join(" ");                   // last two sentences
  return /\b(let me|let's|i'll|i will|i'm going to|i am going to|next,? i|now i|first,? i|going to|i need to|next step)\b/i.test(tail);
}

/**
 * The user asked a plain question or made a remark rather than a request ("why did you do that?", "what does this
 * agent do", "the build felt slow earlier"). An "I'll…" ending a no-tool reply to that is part of the answer, and a
 * "Go on" nudge would only push the model into acting on something nobody asked for. Requests phrased as questions
 * ("can you fix X?") and anything starting with an instruction still count as requests. Tests: dev/stalled_test.mjs.
 */
export function isRequest(text) {
  const t = String(text || "").trim().toLowerCase();
  if (!t) return false;
  if (/\b(can|could|would|will) you\b|\bplease\b|\b(i want|i'd like|i need) (you )?to\b|\blet's\b|\bgo ahead\b|\bdo it\b|\byes\b/.test(t)) return true;
  // Starts with an instruction verb ("fix the parser", "check if the server is up", "raise it everywhere").
  return /^(add|fix|make|check|run|build|change|update|raise|lower|set|put|remove|delete|rename|move|write|create|restart|install|test|try|find|show|list|look|open|use|switch|sync|turn|tighten|grade|rerun|compare|search|send|ship|push|deploy|merge|clean|split|edit)\b/.test(t);
}

export function createAuto({ config, backends, log = console.log, notify = null, testCopy = null, projects = () => [] }) {
  const A = {
    // { providerID, modelID, label, health?: url, start?: shell command, busyCheck?: shell command,
    //   images?: boolean (can it see pictures), llamaServerUrl?: url (cache save/restore around reviews) }
    primary: null,
    // { providerID, modelID, label, images?: boolean, unload?: { statusUrl, offUrl, token } }
    fallback: null,
    vision: null, // { url: Ollama-style /api/chat URL, model } — describes pictures for a primary that can't see them
    compactAt: 90_000,
    midTurnAt: 0, // tokens partway through a turn that make Auto pause, compact and carry on; 0 = off (OpenCode's own compaction)
    // Compact big Auto chats while they sit idle (off by default: it runs a model in the background, which costs money
    // on a paid API). { afterMin, minTokens, everyMin, model: { providerID, modelID } }; model defaults to the chat's own.
    // If that model is busy, the chat is skipped and retried on the next pass (everyMin later). If it IS the Auto
    // primary, the primary is never started or interrupted for a summary — pick a quieter model, or accept the delay.
    idleCompact: false,
    // A turn that ends by announcing a step it didn't take ("Let me run the tests.") gets "Go on: do that now.", at
    // most this many times per message from the user; 0 = off.
    goOn: 2,
    // Archive (never delete) chats that are only a test greeting, or whose copy was applied/discarded over a day ago.
    tidy: true,
    fakeState: null,
    ...(config.auto || {}),
  };
  const COMPACT_AT = A.compactAt;
  // let: Settings › Auto can change the models while HQ runs (setModels below).
  let PRIMARY = A.primary?.label || "the main model";
  let FALLBACK = A.fallback?.label || "the fallback model";

  // A machine answers 503 for a few seconds while it reloads a folder it hasn't used lately: retry.
  const call = async (b, method, p, body, tries = 4) => {
    for (let i = 1; ; i++) {
      try {
        return await call1(b, method, p, body);
      } catch (e) {
        if (i >= tries || !/-> 503 /.test(e.message)) throw e;
        await new Promise((r) => setTimeout(r, 1500 * i));
      }
    }
  };
  const call1 = async (b, method, p, body) => {
    const auth = b.user ? { authorization: "Basic " + Buffer.from(`${b.user}:${b.password}`).toString("base64") } : {};
    const r = await fetch(b.url.replace(/\/$/, "") + "/api" + p, {
      method,
      headers: { ...auth, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(60_000),
    });
    const t = await r.text();
    if (!r.ok) throw new Error(`${method} ${p} -> ${r.status} ${t.slice(0, 160)}`);
    return t ? JSON.parse(t) : null;
  };
  const getMeta = async (b, sid) => (await call(b, "GET", `/session/${sid}`)).data.metadata || {};
  const setMeta = async (b, sid, patch) => call(b, "PATCH", `/session/${sid}`, { metadata: { ...(await getMeta(b, sid)), ...patch } });

  // ---- is the primary model available? -----------------------------------------------------------
  /** Run a shell command; resolves to its trimmed output, or null if it failed or timed out. */
  function sh(cmd, timeoutMs = 15_000) {
    return new Promise((resolve) => {
      const p = spawn(process.platform === "win32" ? "cmd" : "sh", process.platform === "win32" ? ["/c", cmd] : ["-c", cmd], { stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      p.stdout.on("data", (d) => (out += d));
      const t = setTimeout(() => p.kill(), timeoutMs);
      p.on("close", (code) => (clearTimeout(t), resolve(code === 0 ? out.trim() : null)));
      p.on("error", () => (clearTimeout(t), resolve(null)));
    });
  }
  const up = (u) => fetch(u, { signal: AbortSignal.timeout(2500) }).then((r) => r.ok).catch(() => false);

  // primary.busyCheck: any command (it may ssh to another machine). Exit 0 with output = busy, and the output is the
  // reason shown in HQ (e.g. the name of a running game). Exit 0 with no output = free. Failure = unreachable.
  let stateCache = { at: 0, v: null };
  async function primaryState() {
    if (A.fakeState) return A.fakeState;
    if (!A.primary) return { up: false, busy: false, reason: "no primary model is set" };
    if (stateCache.v && Date.now() - stateCache.at < 30_000) return stateCache.v;
    let busy = false, reason = "";
    if (A.primary.busyCheck) {
      const out = await sh(A.primary.busyCheck);
      if (out == null) {
        const v = { up: false, busy: false, reason: "its machine isn't answering" };
        stateCache = { at: Date.now(), v };
        return v;
      }
      busy = !!out;
      reason = out.split("\n")[0].slice(0, 60);
    }
    const v = { up: A.primary.health ? await up(A.primary.health) : true, busy, reason };
    stateCache = { at: Date.now(), v };
    return v;
  }

  /**
   * Start the primary model (primary.start) and wait for its health URL. A server that answers 503 while it loads
   * (llama.cpp's llama-server does) gets up to 4 minutes, since a first load from a cold disk can take more than 90 s;
   * one that never answers at all, 90 s. Falling back too early would send the job to the fallback model needlessly.
   */
  async function startPrimary() {
    if (A.fakeState) return !!A.fakeState.up;
    if (!A.primary?.start || !A.primary.health) return false;
    log(`auto: starting ${PRIMARY}`);
    if ((await sh(A.primary.start)) == null) return false;
    const t0 = Date.now();
    let loading = false;
    while (Date.now() - t0 < (loading ? 240_000 : 90_000)) {
      await new Promise((r) => setTimeout(r, 2000));
      const code = await fetch(A.primary.health, { signal: AbortSignal.timeout(2500) }).then((r) => r.status).catch(() => 0);
      if (code === 200) {
        stateCache.at = 0;
        log(`auto: ${PRIMARY} ready after ${Math.round((Date.now() - t0) / 1000)} s`);
        return true;
      }
      if (code === 503 && !loading) (loading = true), log(`auto: ${PRIMARY} is loading`);
    }
    log(`auto: ${PRIMARY} not ready after ${Math.round((Date.now() - t0) / 1000)} s${loading ? " (still loading)" : " (no answer)"}`);
    return false;
  }

  /** Text descriptions of pictures from the vision model (config.auto.vision), for a primary that can't see images. */
  async function describePictures(pictures) {
    if (!A.vision?.url || !A.vision?.model) throw new Error("no vision model is set");
    const prompt =
      "A coding assistant can't see this picture. In under 250 words: say what it shows (app, screen, file), then list the " +
      "text that matters exactly as written (titles, selected items, messages, errors, code), say how things differ in colour, " +
      "brightness or size where it shows, and point out anything highlighted, circled or visibly wrong. Describe only: don't judge, answer or comment on any request in it. No preamble.";
    const out = [];
    for (const [i, f] of pictures.entries()) {
      const small = await shrinkPicture(f.uri);
      const r = await fetch(A.vision.url, {
        method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(60_000),
        body: JSON.stringify({
          model: A.vision.model, stream: false, think: false, options: { temperature: 0.2, num_predict: 500 },
          messages: [{ role: "user", content: prompt, images: [small.slice(small.indexOf(",") + 1)] }],
        }),
      });
      if (!r.ok) throw new Error(`vision model ${r.status}`);
      const t = (await r.json()).message?.content?.trim();
      if (!t) throw new Error("vision model returned nothing");
      out.push(pictures.length > 1 ? `Picture ${i + 1}${f.name ? ` (${f.name})` : ""}:\n${t}` : t);
    }
    return out.join("\n\n");
  }

  /** The model for work and reviews: {ref, role, label, why}, or null if neither is set or available. */
  async function pickModel(b, { start = true, images = false } = {}) {
    const models = (await call(b, "GET", `/model?location[directory]=${encodeURIComponent(b.chatsDir || b.home || "/")}`)).data;
    const find = (m) => m && models.find((x) => x.providerID === m.providerID && x.id === m.modelID);
    const primary = find(A.primary), fallback = find(A.fallback);
    const fb = (why) => (fallback ? { ref: { id: fallback.id, providerID: fallback.providerID }, role: "fallback", label: FALLBACK, why } : null);
    // A picture the primary can't see goes to a fallback that can.
    if (images && A.primary?.images === false && A.fallback?.images) return fb(`the message has a picture (${PRIMARY} can't see images)`);
    const s = await primaryState();
    if (primary && !s.busy && (s.up || (start && (await startPrimary())))) {
      return { ref: { id: primary.id, providerID: primary.providerID }, role: "primary", label: PRIMARY, why: "it's available" };
    }
    const why = !primary ? `${PRIMARY} isn't set up on this machine` : s.busy ? `its machine is busy${s.reason ? ` (${s.reason})` : ""}` : s.reason || `${PRIMARY} isn't running`;
    const got = fb(why) || (primary ? { ref: { id: primary.id, providerID: primary.providerID }, role: "primary", label: PRIMARY, why: "no fallback is set" } : null);
    if (got || A.primary || A.fallback) return got;
    // Auto with no models chosen yet (a fresh install): use the machine's default model until one is picked in
    // Settings › Auto, rather than refusing every message.
    const def = (await call(b, "GET", `/model/default?location[directory]=${encodeURIComponent(b.chatsDir || b.home || "/")}`).catch(() => null))?.data;
    return def?.id ? { ref: { id: def.id, providerID: def.providerID }, role: "default", label: def.name || def.id, why: "no Auto models chosen yet (Settings › Auto)" } : null;
  }

  // ---- reviews --------------------------------------------------------------------------------
  /**
   * The review-checklists.md sections whose `when:` pattern matches this change's file names or added lines, as one
   * text block, or "". Guard-type code (push hooks, secret scanners, permission checks) tends to pass a plain review
   * with known kinds of holes; the checklist makes the reviewer try them. Read on every call so edits apply at once;
   * a broken pattern only skips its own section.
   */
  function guardChecklist(files) {
    let text;
    try { text = fs.readFileSync(A.checklists || CHECKLISTS, "utf8"); } catch { return ""; }
    files = files.filter((f) => !/\.(md|txt)$/i.test(f.file)); // docs describe guards; they aren't one
    const hay = files.map((f) => f.file + "\n" + (f.patch || "").split("\n").filter((l) => l.startsWith("+")).join("\n")).join("\n");
    const out = [];
    for (const sec of text.split(/^## /m).slice(1)) {
      const [title, ...rest] = sec.split("\n");
      const when = rest.find((l) => l.startsWith("when:"))?.slice(5).trim();
      let re = null;
      try { re = when ? new RegExp(when, "i") : null; } catch { log(`review checklist "${title}": bad when: pattern`); }
      if (re?.test(hay)) out.push(`${title.trim()}:\n${rest.filter((l) => l.startsWith("- ")).join("\n")}`);
    }
    return out.join("\n\n");
  }

  /**
   * The changed files as they are now, for the review prompt: a code file of up to 400 lines whole, a longer one as
   * 60 lines either side of each change (merged), with line numbers. Docs and data files are left out (the diff shows
   * them). At most 40,000 characters in all; a file that can't be read is skipped. Read through OpenCode
   * (`/api/fs/read`), so it works on every machine.
   */
  async function reviewContext(b, dir, files, max = 40_000) {
    if (!dir) return "";
    const auth = b.user ? { authorization: "Basic " + Buffer.from(`${b.user}:${b.password}`).toString("base64") } : {};
    const out = [];
    let used = 0;
    for (const f of files) {
      if (used >= max) break;
      if (f.status === "deleted" || /\.(md|txt|json|lock|csv|svg|css)$/i.test(f.file) || /(^|\/)(dist|node_modules)\//.test(f.file)) continue;
      const rel = String(f.file).replace(/^\/+/, "");
      const r = await fetch(`${b.url.replace(/\/$/, "")}/api/fs/read/${rel.split("/").map(encodeURIComponent).join("/")}?location[directory]=${encodeURIComponent(dir)}`,
        { headers: auth, signal: AbortSignal.timeout(15_000) }).catch(() => null);
      if (!r?.ok) continue;
      const lines = (await r.text()).split("\n");
      let ranges = [[1, lines.length]];
      if (lines.length > 400) {
        ranges = [];
        for (const m of String(f.patch || "").matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
          const s = Math.max(1, +m[1] - 60), e = Math.min(lines.length, +m[1] + +(m[2] ?? 1) + 60);
          if (ranges.length && s <= ranges[ranges.length - 1][1] + 1) ranges[ranges.length - 1][1] = Math.max(ranges[ranges.length - 1][1], e);
          else ranges.push([s, e]);
        }
        if (!ranges.length) continue;
      }
      const w = String(lines.length).length;
      let text = `### ${rel} (${lines.length} lines${lines.length > 400 ? ", around the changes" : ""})\n` +
        ranges.map(([s, e]) => lines.slice(s - 1, e).map((l, i) => `${String(s + i).padStart(w)}| ${l}`).join("\n")).join("\n…\n");
      if (used + text.length > max) text = text.slice(0, max - used) + "\n[cut: the rest is too long for the prompt]";
      used += text.length;
      out.push("```\n" + text + "\n```");
    }
    return out.join("\n\n");
  }

  function reviewPrompt(request, files, forCopy = false, earlier = [], evidence = "", confirm = "", context = "") {
    // The changed code up front: a reviewer that read files one at a time took 8-15 steps; with the code in the
    // prompt it can answer in one or two. See reviewContext.
    const ctx = context
      ? ["The changed files as they are now, with line numbers (the whole file when it's short, otherwise the code around each",
         "change). Use this instead of reading these files again; read other files only when you need them.", context, ""]
      : [];
    let diff = files.map((f) => `### ${f.file} (+${f.additions} -${f.deletions}, ${f.status})\n${f.patch}`).join("\n\n");
    if (diff.length > 60000) diff = diff.slice(0, 60000) + "\n\n[diff cut at 60,000 characters]";
    const guard = guardChecklist(files);
    // Fix check: the review after a fix round only checks the blockers that round was about. Full re-reviews kept
    // finding new things to call blockers, so every fix round led to another one.
    if (confirm) {
      return [
        "You are checking a fix that another assistant made. An earlier review found the problems below, and the assistant",
        "was asked to fix the real ones. You have not seen its conversation, only the problems, its diff and what it ran.", "",
        "The problems the earlier review raised:", '"""', confirm.slice(0, 6000), '"""', "", "The fix (unified diff):", "```diff", diff, "```", "",
        ...ctx,
        ...(evidence ? ["What the assistant ran while fixing (real tool output, not its claims):", evidence, ""] : []),
        "You can read and search the project's files; you cannot change anything. Grep first, then read only the lines you need.",
        "For each [BLOCKER] above, one finding: [FIXED] if the diff or the output above shows it's solved, or if the output shows",
        "it never happened; otherwise [BLOCKER] with what is still broken. Don't look for new problems, except a bug this diff adds",
        "on the normal path: report that as a [BLOCKER] too. Ignore the earlier [MINOR] points.",
        "Every [BLOCKER] needs a line `Breaks when: <the steps or input that make it fail>`, and if a command could show it, a line",
        "`Check: <one safe shell command>`. If you can't say how it breaks, it isn't a blocker. Under 200 words.",
        "End with exactly one line: `VERDICT: FIX` if there is at least one [BLOCKER], otherwise `VERDICT: OK`.",
      ].join("\n");
    }
    return [
      "You are reviewing a code change that another assistant made. You have not seen its conversation or reasoning, only the request and the result.",
      "", `The request it was given:\n"""\n${request.slice(0, 4000)}\n"""`, "", "The change (unified diff):", "```diff", diff, "```", "",
      ...ctx,
      ...(evidence
        ? ["What the assistant ran while making the change (real tool output, not its claims). Don't ask for something to be",
           "verified when this output already shows it working:", evidence, ""]
        : []),
      "You can read and search the project's files to check surrounding code; you cannot change anything.",
      "Your context window is limited: grep first, then read only the lines you need (offset/limit), not whole large files.",
      "Report only what matters: bugs, regressions, missed cases, things that don't do what was asked, and risks for a live system.",
      "Check every claim the change's docs, comments and changelog make against what the code really does.",
      ...(guard
        ? ["", "This change decides what is allowed or blocked, so reading it is not enough: TRY TO GET PAST IT. List the ways someone",
           "could get around it: every relevant item below, plus any others you think of. For each, trace the code and say whether it",
           "is caught. Any case you can't rule out by reading is a FIX: ask for a real test of that case (a throwaway repo or",
           "script in an ignored folder such as dev/throwaway/) and for the fix if it fails. Known holes for this kind of code:", "", guard, ""]
        : []),
      // Earlier rounds: a re-review sees only the diff, so it kept raising a problem the worker had already settled with
      // a live test. Show it the earlier findings and the worker's answers.
      ...(earlier.length
        ? ["", "This chat has been reviewed before. The earlier review findings and what the worker answered (oldest first):", "",
           ...earlier.flatMap((r, i) => [`--- Round ${i + 1}: findings`, '"""', r.review, '"""', `--- Round ${i + 1}: the worker's answer`, '"""', r.reply || "(no answer)", '"""', ""]),
           "A point the worker settled with something it ran (a test, a live request, command output) is settled: don't raise it",
           "again just because the repo doesn't show that evidence. Raise it only if this diff changes that code again, or you can",
           "show the evidence is wrong (file and line, or why the test didn't test it). Report what is still open or new.", ""]
        : []),
      `For each: the file and line, what is wrong, why, and the fix. Skip style nitpicks. Under ${guard ? 450 : 300} words.`,
      // Severity: lets HQ say when nothing serious is left, and a blocker must say how it fails, so it can be run
      // instead of argued about (src/reviewGate.mjs shows a [BLOCKER] without `Breaks when:` as [MINOR]).
      "Start every finding with [BLOCKER] or [MINOR]. BLOCKER: breaks what the user will actually use (the normal path), loses",
      "or corrupts data on a path that really happens, is a security or safety hole, or doesn't do what was asked. MINOR:",
      "everything else: paths that need something else to fail first, unlikely edge cases, cleanups, docs.",
      "Every [BLOCKER] needs a line `Breaks when: <the steps or input that make it fail>`, and if a command could show it, a",
      "line `Check: <one safe shell command that shows the failure>`. If you can't say how it breaks, it isn't a blocker:",
      "make it [MINOR].",
      // The copy is committed to the live project as one git commit, and the chat title is often stale by
      // then, so the reviewer — which has just read the request and the whole diff —
      // writes the commit subject.
      ...(forCopy
        ? ["Write exactly one line starting with `COMMIT: ` — at most 72 characters, in the imperative, describing what THIS change does (not the request and not the review). Plain words only: no quotes, backticks, dollar signs or trailing punctuation."]
        : []),
      // Try it: with the worker's commands shown, a reviewer took "the endpoint exists in the binary" as proof that a
      // feature worked. Ask for the one real test instead.
      "If what the assistant ran doesn't show the change working on its normal path (only type checks, greps, builds or",
      "reading), add one line before the verdict: `Try it: <the one real test, by hand or by command, that would show it works>`.",
      "Leave it out when the output above already shows a real run of the change.",
      "End with exactly one line: `VERDICT: FIX` if there is at least one [BLOCKER], otherwise `VERDICT: OK` (MINOR points alone are OK).",
    ].join("\n");
  }

  const waitIdle = async (b, sid, maxMs = 20 * 60_000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < maxMs) {
      await new Promise((r) => setTimeout(r, 3000));
      if (!(await call(b, "GET", "/session/active")).data[sid]) return true;
    }
    return false;
  };
  const lastText = (msgs) => {
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i];
      if (m.type !== "assistant") continue;
      const t = m.content.filter((p) => p.type === "text").map((p) => p.text).join("\n").trim();
      if (t) return t;
    }
    return "";
  };

  async function fallbackStatus() {
    const u = A.fallback?.unload;
    if (!u?.statusUrl) return null;
    return fetch(u.statusUrl, { signal: AbortSignal.timeout(5000) }).then((r) => r.json()).catch(() => ({ active: true }));
  }
  /** Unload the fallback model if it was loaded only for this review (fallback.unload: statusUrl, offUrl, token). */
  async function unloadFallbackIfOnlyForReview(before) {
    const u = A.fallback?.unload;
    if (!u?.offUrl || !before || before.active) return; // not configured, or it was already loaded for something else
    const st = await fallbackStatus();
    if (!st?.active || st.running_jobs) return;
    await fetch(u.offUrl, { method: "POST", headers: u.token ? { "x-token": u.token } : {}, signal: AbortSignal.timeout(60_000) }).catch(() => {});
    log(`auto: ${FALLBACK} unloaded after the review`);
  }

  // A llama-server primary holds one conversation's cache at a time, so a review on it would throw away the worker's
  // cache. Started with --slot-save-path, llama-server can save the cache to disk and load it back: do that around
  // the review (only when primary.llamaServerUrl is set).
  async function slot(action) {
    if (A.fakeState || !A.primary?.llamaServerUrl) return false;
    try {
      const r = await fetch(`${A.primary.llamaServerUrl.replace(/\/$/, "")}/slots/0?action=${action}`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ filename: "hq-worker.bin" }), signal: AbortSignal.timeout(120_000),
      });
      if (!r.ok) return log(`auto: worker cache ${action} not available (${r.status})`), false;
      const j = await r.json().catch(() => ({}));
      log(`auto: worker cache ${action}d (${j.n_saved ?? j.n_restored ?? "?"} tokens)`);
      return true;
    } catch (e) {
      return log(`auto: worker cache ${action} failed: ${e.message}`), false;
    }
  }

  /** The other Auto model (primary <-> fallback) when it's available and has a bigger context window than `pick`, else null. */
  async function biggerReviewer(b, pick) {
    const models = (await call(b, "GET", `/model?location[directory]=${encodeURIComponent(b.chatsDir || b.home || "/")}`)).data;
    const find = (m) => m && models.find((x) => x.providerID === m.providerID && x.id === m.modelID);
    const ctx = (m) => m?.limit?.context || 0;
    const now = models.find((x) => x.providerID === pick.ref.providerID && x.id === pick.ref.id);
    const role = pick.role === "primary" ? "fallback" : "primary";
    const m = find(role === "primary" ? A.primary : A.fallback);
    if (!m || (m.providerID === pick.ref.providerID && m.id === pick.ref.id) || ctx(m) <= ctx(now)) return null;
    if (role === "primary") {
      const s = await primaryState();
      if (!s.up || s.busy) return null; // never start the primary just for a second try
    }
    return { ref: { id: m.id, providerID: m.providerID }, role, label: role === "primary" ? PRIMARY : FALLBACK, why: `the ${pick.label} review ran out of room` };
  }

  /** The review a fix-round message carried (the text between "reported:" and HQ's instructions). */
  function fixRoundFindings(t) {
    return t.slice(t.indexOf("reported:")).replace(/^.*?reported:\s*/s, "").replace(/\n\n(Fix the real problems it found|The user wants them fixed too)[\s\S]*$/, "")
      .replace(/^\s*(COMMIT|VERDICT):.*$/gim, "").trim();
  }

  /** A turn's real evidence for its review: the last shell commands it ran with their output, and its final message. */
  function turnEvidence(msgs) {
    const end = msgs.findIndex((m, i) => i > 0 && m.type === "user");
    const turn = end > 0 ? msgs.slice(0, end) : msgs;
    const runs = turn.filter((m) => m.type === "assistant").flatMap((m) => (m.content || []).filter((p) => p.type === "tool" && (p.name === "shell" || p.name === "bash")));
    const shown = runs.slice(-8).map((p) => {
      const st = p.state || {};
      const out = (st.content || []).map((c) => c.text || "").join("\n") || st.error?.message || "";
      return `$ ${String(st.input?.command || "").slice(0, 300)}\n${out.length > 600 ? "…" + out.slice(-600) : out}`.trim();
    });
    const said = lastText(turn).slice(0, 1500);
    return [
      shown.length ? "```\n" + shown.join("\n\n") + "\n```" : "(It ran no shell commands this turn.)",
      said ? `Its final message (its own claims: check them):\n"""\n${said}\n"""` : "",
    ].filter(Boolean).join("\n");
  }

  /**
   * Never review with the model that did the work: a model shares its own blind spots and favours its own output when
   * judging it, even when it isn't told the output is its own. If Auto's pick is the chat's model, use the other Auto
   * model (main <-> fallback) when it is set up; with only one model, it reviews its own work (and the log says so).
   */
  async function otherThanWorker(b, pick, worker) {
    if (!pick || !worker || pick.ref.providerID !== worker.providerID || pick.ref.id !== worker.id) return pick;
    const models = (await call(b, "GET", `/model?location[directory]=${encodeURIComponent(b.chatsDir || b.home || "/")}`)).data;
    const find = (m) => m && models.find((x) => x.providerID === m.providerID && x.id === m.modelID);
    const role = pick.role === "primary" ? "fallback" : "primary";
    const m = find(role === "primary" ? A.primary : A.fallback);
    if (!m || (m.providerID === worker.providerID && m.id === worker.id)) {
      log(`auto: ${pick.label} did this work and no other Auto model is set up, so it reviews its own work`);
      return pick;
    }
    if (role === "primary") {
      const s = await primaryState();
      if (s.busy || (!s.up && !(await startPrimary()))) {
        log(`auto: ${pick.label} did this work and ${PRIMARY} isn't available, so it reviews its own work`);
        return pick;
      }
    }
    return { ref: { id: m.id, providerID: m.providerID }, role, label: role === "primary" ? PRIMARY : FALLBACK, why: `${pick.label} did the work` };
  }

  /** Earlier review rounds in this chat: [{review, reply}], the last 2, from the fix-round messages HQ sent (Auto or the review card). */
  async function earlierRounds(b, sid) {
    const msgs = (await call(b, "GET", `/session/${sid}/message?limit=200`)).data.reverse();
    const rounds = [];
    for (let i = 0; i < msgs.length; i++) {
      const t = msgs[i].type === "user" ? String(msgs[i].text || "") : "";
      const at = t.indexOf("independently reviewed your last changes");
      if (at < 0) continue;
      let j = i + 1;
      while (j < msgs.length && !(msgs[j].type === "idle" && msgs[j].outcome === "succeeded")) j++;
      const review = t.slice(at).replace(/^.*?:\s*/s, "").replace(/\n\n(Fix the real problems it found|The user wants them fixed too)[\s\S]*$/, "")
        .replace(/^\s*(COMMIT|VERDICT):.*$/gim, "").trim(); // its own verdict/commit lines: the new reviewer must not echo them
      rounds.push({ review: review.slice(0, 3000), reply: lastText(msgs.slice(i + 1, j)).slice(0, 3000) });
    }
    return rounds.slice(-2);
  }

  /** Review one turn's changes in a read-only child chat, with the same model choice as the work. */
  async function reviewTurn(b, ses, turnId, request, files, whole = false) {
    let pick = await otherThanWorker(b, await pickModel(b), ses.model);
    if (!pick) return log(`auto ${ses.id}: no reviewer available`), null;
    const saved = pick.role === "primary" ? await slot("save") : false;
    let fallbackBefore = pick.role === "fallback" ? await fallbackStatus() : null;
    const isCopy = !!ses.metadata?.hqCopy?.worktree;
    // What the worker really ran this turn, and whether the turn was a fix round (then only a fix check).
    const all = (await call(b, "GET", `/session/${ses.id}/message?limit=200`)).data.reverse();
    const at = all.findIndex((m) => m.id === turnId);
    const turnText = at >= 0 ? String(all[at].text || "") : "";
    const confirm = isFixRound(turnText) ? fixRoundFindings(turnText) : "";
    const evidence = at < 0 ? "" : turnEvidence(all.slice(at));
    const earlier = confirm ? [] : await earlierRounds(b, ses.id).catch((e) => (log(`auto ${ses.id}: earlier reviews not read: ${e.message}`), []));
    if (earlier.length) log(`auto ${ses.id}: review includes ${earlier.length} earlier round(s)`);
    const context = await reviewContext(b, ses.location?.directory, files, confirm ? 20_000 : 40_000)
      .catch((e) => (log(`auto ${ses.id}: changed files not read for the review: ${e.message}`), ""));
    const runReview = async (p) => {
      const child = (await call(b, "POST", "/session", {
        location: ses.location, parentID: ses.id, model: p.ref, permissions: REVIEW_RULES,
        title: `${confirm ? "Fix check" : "Review"}: ${request.slice(0, 60)}`, metadata: { hqReview: true, turn: turnId, label: p.label },
      })).data;
      log(`auto ${ses.id}: reviewing with ${p.label} (${p.why})`);
      await call(b, "POST", `/session/${child.id}/prompt`, { text: reviewPrompt(request, files, isCopy, earlier, evidence, confirm, context) });
      await waitIdle(b, child.id);
      return { child, msgs: (await call(b, "GET", `/session/${child.id}/message?limit=50`)).data.reverse() };
    };
    let { child, msgs } = await runReview(pick);
    // After OpenCode compacts a review chat, its last text can be the compaction summary rather than a review: without
    // a VERDICT line it is no review at all (it would otherwise read as "nothing to fix").
    const reviewOf = (ms) => {
      const t = lastText(ms);
      return ms.some((m) => m.type === "compaction") && !/VERDICT:/i.test(t) ? "" : t;
    };
    let review = reviewOf(msgs);
    // A reviewer that reads a lot of files can outgrow its window, and the review is lost. Run it again once on the
    // other Auto model when that one has a bigger window; the failed review chat is unmarked so the review card shows
    // the new one.
    const err = [...msgs].reverse().find((m) => m.type === "assistant")?.error?.message || "";
    const outgrew = /context size|exceeds the available context|context length|context window|too long/i.test(err) || msgs.some((m) => m.type === "compaction");
    if (!review && outgrew) {
      const other = await biggerReviewer(b, pick).catch((e) => (log(`auto ${ses.id}: ${e.message}`), null));
      if (other) {
        log(`auto ${ses.id}: the ${pick.label} review ran out of room (${err.slice(0, 80) || "its chat was compacted"}); reviewing again with ${other.label}`);
        await setMeta(b, child.id, { hqReview: false }).catch(() => {});
        if (other.role === "fallback" && !fallbackBefore) fallbackBefore = await fallbackStatus();
        pick = other;
        ({ child, msgs } = await runReview(pick));
        review = reviewOf(msgs);
      } else {
        log(`auto ${ses.id}: the ${pick.label} review ran out of room and no Auto model with a bigger window is available`);
      }
    }
    // Commit subject for a copy: one line per reviewed turn, kept in the chat's metadata so Apply can use it.
    // The same turn can be reviewed twice (Auto and the review card), so keep the first. Saved straight after
    // the review is read: Apply only waits while the review chat is active, so a later save could miss it.
    if (isCopy) {
      const m = /^COMMIT:\s*(.+?)\s*$/im.exec(review || "");
      const line = m ? commitLine(m[1]) : "";
      if (line) {
        try {
          const meta = await getMeta(b, ses.id);
          const list = Array.isArray(meta.hqCommitLines) ? meta.hqCommitLines : [];
          // A whole-copy review replaces earlier lines for the same turn: it has seen everything since.
          if (whole) await setMeta(b, ses.id, { hqCommitLines: [...list.filter((x) => !(x && x.turn === turnId)), { turn: turnId, line, whole: true }] });
          else if (!list.some((x) => x && x.turn === turnId)) await setMeta(b, ses.id, { hqCommitLines: [...list, { turn: turnId, line }] });
        } catch (e) { log(`auto ${ses.id}: could not save COMMIT line: ${e.message}`); }
      } else {
        log(`auto ${ses.id}: reviewer gave no COMMIT line; Apply will fall back to the chat title`);
      }
    }
    if (saved) await slot("restore"); // the worker continues from its own cache
    await unloadFallbackIfOnlyForReview(fallbackBefore);
    // A [BLOCKER] that doesn't say how it breaks counts as [MINOR] (the review card shows the same).
    return { pick, review: gateReview(review).text };
  }

  const busy = new Set(); // chats Auto is reviewing right now

  /** Tokens in the chat's context now: the last measured step, or 0 when a compaction came after it (newest first). */
  async function contextNow(b, sid) {
    const msgs = (await call(b, "GET", `/session/${sid}/message?limit=30`)).data;
    const i = msgs.findIndex((m) => (m.type === "assistant" && m.tokens) || m.type === "compaction");
    const last = i >= 0 && msgs[i].type === "assistant" ? msgs[i] : null;
    return last ? last.tokens.input + (last.tokens.cache?.read || 0) + last.tokens.output : 0;
  }
  /**
   * Compact and wait for it. The summary is written by the chat's CURRENT model, or by `use` ({ id, providerID }) when
   * given, in which case the chat's own model is put back afterwards. Throws if it fails.
   */
  async function compactAndWait(b, sid, use = null) {
    const ses = use ? (await call(b, "GET", `/session/${sid}`)).data : null;
    const swap = !!(use && ses?.model && (use.providerID !== ses.model.providerID || use.id !== (ses.model.id || ses.model.modelID)));
    if (swap) {
      log(`compact ${sid}: summarising with ${use.providerID}/${use.id} instead of ${ses.model.providerID}/${ses.model.id || ses.model.modelID}`);
      await call(b, "POST", `/session/${sid}/model`, { model: use });
    }
    try {
      const older = (await call(b, "GET", `/session/${sid}/message?limit=30`)).data.find((m) => m.type === "compaction")?.id;
      await call(b, "POST", `/session/${sid}/compact`, {});
      for (let i = 0; i < 72; i++) {
        await new Promise((r) => setTimeout(r, 5000));
        const c = (await call(b, "GET", `/session/${sid}/message?limit=30`)).data.find((m) => m.type === "compaction" && m.id !== older);
        if (c?.status === "failed") throw new Error(`compaction failed: ${c.error?.message || "no reason given"}`);
        if (c?.status === "completed") return;
      }
      throw new Error("compaction didn't finish within 6 minutes");
    } finally {
      if (swap) await call(b, "POST", `/session/${sid}/model`, { model: { id: ses.model.id || ses.model.modelID, providerID: ses.model.providerID } })
        .catch((e) => log(`compact ${sid}: couldn't put the model back: ${e.message}`));
    }
  }
  const contextLimit = async (b, ref) => {
    if (!ref) return 0;
    const models = (await call(b, "GET", `/model?location[directory]=${encodeURIComponent(b.chatsDir || b.home || "/")}`)).data;
    return models.find((m) => m.id === ref.id && m.providerID === ref.providerID)?.limit?.context || 0;
  };

  /**
   * One long turn can still outgrow the model's window: Auto compacts before sending a message, not during a turn. When
   * a chat's step fails with nothing written and the previous step held over 85% of that model's context (or the server
   * says the prompt is too long), compact and carry on, at most once per chat in 10 minutes (a chat that keeps failing
   * for another reason is left to you). Every top-level chat, Auto or not: a plain chat that overflows is stuck too.
   */
  const recovered = new Map();
  const asks = createAsks({ call, log }); // permission prompts HQ answers itself (asks.mjs)
  async function recoverFull(b, sid) {
    try {
      if (Date.now() - (recovered.get(sid) || 0) < 600_000) return;
      const ses = (await call(b, "GET", `/session/${sid}`)).data;
      if (ses.parentID) return; // a sub-agent's chat: its parent deals with it
      const msgs = (await call(b, "GET", `/session/${sid}/message?limit=10`)).data; // newest first
      const failed = msgs.find((m) => m.type === "assistant");
      const wrote = failed?.content?.some((p) => p.type === "tool" || ((p.type === "text" || p.type === "reasoning") && p.text?.trim()));
      if (!failed?.error || failed.error.type === "aborted" || wrote) return;
      const prev = msgs.find((m) => m.type === "assistant" && m !== failed && m.tokens);
      const ctx = prev ? prev.tokens.input + (prev.tokens.cache?.read || 0) + prev.tokens.output : 0;
      const limit = await contextLimit(b, failed.model);
      // A server's "prompt is too long" (llama.cpp, vLLM, OpenAI-style context_length_exceeded) means full whatever the
      // last count said: a step can add far more than the previous one measured.
      const tooLong = /too long|context[_ ]length|context size|exceeds the available context/i.test(failed.error.message || "");
      if (!tooLong && (!limit || ctx < limit * 0.85)) return;
      recovered.set(sid, Date.now());
      log(`auto ${sid}: a step failed at ${ctx} of ${limit} tokens (${failed.error.message}): compacting, then carrying on`);
      try {
        await compactAndWait(b, sid);
      } catch (e) {
        return log(`auto ${sid}: ${e.message}; leaving it to you`);
      }
      const carryOn = "The chat ran out of room partway through your last step, so it was compacted. Carry on from where " +
        "you were: check the current state (git status, the files you were changing) rather than relying on memory, and read only what you need.";
      if (ses.metadata?.hqAuto) await routeAndSend(b, sid, carryOn, true);
      else await call(b, "POST", `/session/${sid}/prompt`, { text: carryOn });
    } catch (e) {
      log(`auto ${sid}: recovering a full chat failed: ${e.message}`);
    }
  }

  /**
   * A copy chat is applied as ONE commit of everything in the copy, so its review covers the whole copy (the copy
   * folder against the commit it started from, new files included), with the first request and later messages.
   * Returns null for a chat that isn't a live copy: those keep reviewing the last turn.
   */
  async function wholeCopyScope(b, ses) {
    const c = ses.metadata?.hqCopy;
    if (!c?.worktree || c.applied || c.discarded) return null;
    const msgs = (await call(b, "GET", `/session/${ses.id}/message?limit=200`)).data.reverse(); // oldest first
    const users = msgs.filter((m) => m.type === "user" && !m.pending && (m.text || "").trim());
    if (!users.length) return null;
    const files = (await call(b, "GET", `/vcs/diff?mode=working&untracked=files&context=3&location[directory]=${encodeURIComponent(c.worktree)}`)).data;
    const later = users.slice(1).slice(-5).map((m) => "- " + m.text.trim().replace(/\s+/g, " ").slice(0, 400));
    const request = users[0].text.trim().slice(0, 2600) +
      (later.length ? `\n\n(Later messages in the same chat${users.length > 6 ? ", the last five" : ""}:)\n${later.join("\n")}` : "") +
      "\n\n(The change below is the WHOLE copy so far, which is what gets applied as one commit.)";
    return { files, request };
  }

  // HQ's own nudges are user messages too: they're skipped when counting, so they can't reset the count.
  const GO_ON_TEXT = "Go on: do that now.";
  async function goOnIfStalled(b, sid, ses) {
    const max = Number(A.goOn) || 0;
    if (max <= 0) return false;
    const msgs = (await call(b, "GET", `/session/${sid}/message?limit=60`)).data.reverse();
    const lastIdle = [...msgs].reverse().find((m) => m.type === "idle");
    if (lastIdle?.outcome !== "succeeded") return false;
    const lastUser = [...msgs].reverse().find((m) => m.type === "user" && !String(m.text || "").startsWith(GO_ON_TEXT));
    const lastAsst = [...msgs].reverse().find((m) => m.type === "assistant");
    if (!lastUser || !lastAsst) return false;
    const parts = lastAsst.content || [];
    if (parts.some((p) => p.type === "tool")) return false;
    // A no-tool reply to a plain question or remark is an answer, not stalled work.
    if (!isRequest(lastUser.text)) return false;
    const text = parts.filter((p) => p.type === "text").map((p) => p.text).join("\n").trim();
    if (!announcedNextStep(text)) return false;
    const meta = ses.metadata || {};
    const count = meta.hqGoOn?.for === lastUser.id ? Number(meta.hqGoOn.n || 0) : 0;
    if (count >= max) return false;
    await setMeta(b, sid, { hqGoOn: { for: lastUser.id, n: count + 1 } });
    log(`auto ${sid}: turn ended announcing a step it didn't take ("${text.slice(-80).replace(/\s+/g, " ")}"): go on (${count + 1}/${max})`);
    const say = GO_ON_TEXT + " (Your last message said what you'd do next, but the turn ended without doing it.)";
    if (meta.hqAuto) await routeAndSend(b, sid, say, true);
    else await call(b, "POST", `/session/${sid}/prompt`, { text: say });
    return true;
  }
  /** Non-Auto copy chats: run the copy's tests once per finished turn that changed files (afterTurn). */
  async function testAfterTurn(b, sid, meta) {
    const msgs = (await call(b, "GET", `/session/${sid}/message?limit=200`)).data.reverse();
    if ([...msgs].reverse().find((m) => m.type === "idle")?.outcome !== "succeeded") return;
    let start = null; // the turn that just ended starts at the first prompt after the previous idle marker
    for (let i = msgs.length - 1, seenIdle = false; i >= 0; i--) {
      if (msgs[i].type === "idle") {
        if (seenIdle) break;
        seenIdle = true;
      } else if (msgs[i].type === "user") start = msgs[i];
    }
    if (!start || meta.hqTestedTurn === start.id) return;
    const files = (await call(b, "GET", `/session/${sid}/diff?from=${start.id}&context=0`)).data;
    if (!files.length) return;
    await setMeta(b, sid, { hqTestedTurn: start.id });
    const t = await testCopy(b, sid).catch((e) => ({ ok: false, summary: `couldn't run the tests: ${e.message}` }));
    log(`copy ${sid}: tests after the turn ${t.ok ? "passed" : "FAILED"} (${t.summary})`);
  }

  async function afterTurn(b, sid) {
    if (busy.has(sid)) return;
    busy.add(sid);
    try {
      const ses = (await call(b, "GET", `/session/${sid}`)).data;
      const meta = ses.metadata || {};
      // Any chat (Auto or not): a turn that ended by announcing a step it didn't take gets "go on" instead of being
      // treated as finished (and Auto's review waits, since the task isn't done).
      if (!ses.parentID && !meta.hqCopy?.applied && !meta.hqCopy?.discarded && (await goOnIfStalled(b, sid, ses))) return;
      // Not Auto: HQ still runs a copy's tests when a turn that changed files ends, so the model doesn't have to run long
      // suites itself. The result shows in the copy bar; nothing is sent to the chat, and no review starts.
      if (!meta.hqAuto && !ses.parentID) {
        if (testCopy && meta.hqCopy?.worktree && !meta.hqCopy.applied && !meta.hqCopy.discarded) await testAfterTurn(b, sid, meta);
        return;
      }
      if (!meta.hqAuto || ses.parentID) return;
      // A copy that's already applied or discarded has no folder left: nothing to review or fix (2026-11-15: a review
      // still running at Apply saw its copy vanish, and Auto sent the model a fix round for a copy that no longer existed).
      if (meta.hqCopy?.applied || meta.hqCopy?.discarded) return;
      const msgs = (await call(b, "GET", `/session/${sid}/message?limit=200`)).data.reverse();
      const lastIdle = [...msgs].reverse().find((m) => m.type === "idle");
      if (lastIdle?.outcome !== "succeeded") return;
      // The turn that just ended starts at the first prompt after the previous idle marker.
      let start = null;
      for (let i = msgs.length - 1, seenIdle = false; i >= 0; i--) {
        if (msgs[i].type === "idle") {
          if (seenIdle) break;
          seenIdle = true;
        } else if (msgs[i].type === "user") start = msgs[i];
      }
      if (!start || meta.hqReviewed === start.id) return;
      const files = (await call(b, "GET", `/session/${sid}/diff?from=${start.id}&context=3`)).data;
      if (!files.length) {
        // A fix round that changed nothing (the model disagreed, or explained instead): the job is done.
        if (meta.hqFixRounds) {
          await setMeta(b, sid, { hqFixRounds: 0, hqReviewed: start.id });
          if (notify) notify(b, sid, ses, `Finished on the ${b.label || b.id} · after the review`);
        }
        return;
      }
      await setMeta(b, sid, { hqReviewed: start.id });

      // Working on a copy: the tests must pass in the copy before anything else.
      if (testCopy && meta.hqCopy && !meta.hqCopy.applied && !meta.hqCopy.discarded) {
        const t = await testCopy(b, sid).catch((e) => ({ ok: false, summary: `couldn't run the tests: ${e.message}`, steps: [] }));
        log(`auto ${sid}: tests in the copy ${t.ok ? "passed" : "FAILED"} (${t.summary})`);
        const rounds = Number(meta.hqFixRounds || 0);
        if (!t.ok) {
          if (rounds < MAX_FIX_ROUNDS) {
            await setMeta(b, sid, { hqFixRounds: rounds + 1, hqReviewed: null });
            const failed = (t.steps || []).filter((s) => s.exit !== 0).map((s) => `### ${s.name} (exit ${s.exit})\n\`\`\`\n${s.output.slice(-2500)}\n\`\`\``).join("\n\n");
            await routeAndSend(b, sid, `The tests failed in the copy:\n\n${failed || t.summary}\n\nFix the code so they pass. Don't change or skip the tests themselves.`, true);
          } else if (notify) notify(b, sid, ses, `Finished on the ${b.label || b.id} · tests still failing`);
          return;
        }
      }

      const whole = await wholeCopyScope(b, ses).catch((e) => (log(`auto ${sid}: whole-copy review scope failed, reviewing the turn: ${e.message}`), null));
      const r = whole?.files.length
        ? await reviewTurn(b, ses, start.id, whole.request, whole.files, true)
        : await reviewTurn(b, ses, start.id, String(meta.hqAutoRequest || start.text || ""), files);
      if (!r) return;
      const { pick, review } = r;
      const where = b.label || b.id;

      const rounds = Number(meta.hqFixRounds || 0);
      // No verdict (an empty review, or one cut short): say so, never "looks good", and send no fix round.
      if (!/VERDICT:\s*(OK|FIX)/i.test(review || "")) {
        log(`auto ${sid}: the ${pick.label} review gave no verdict`);
        if (notify) notify(b, sid, ses, `Finished on the ${where} · the review gave no verdict: check the changes yourself`);
        if (rounds) await setMeta(b, sid, { hqFixRounds: 0 });
        return;
      }
      const fix = /VERDICT:\s*FIX/i.test(review);
      const tryIt = !fix && tryItLine(review); // nothing to fix, but never run for real: one round to try it
      if (notify && !((fix || tryIt) && rounds < MAX_FIX_ROUNDS)) {
        // One notification per job, when it's really done (not between fix rounds).
        const outside = (await api.outsideEdits(b, ses).catch(() => [])).length;
        const note = outside ? ` · ${outside} file${outside > 1 ? "s" : ""} outside its folder not reviewed` : "";
        notify(b, sid, ses, (fix ? `Finished on the ${where} · the review still found problems` : `Finished on the ${where} · review looks good`) + note);
      }
      // Applied or discarded while the review ran: don't send a fix round into a copy that's gone.
      const nowCopy = (await call(b, "GET", `/session/${sid}`)).data.metadata?.hqCopy;
      if ((fix || tryIt) && (nowCopy?.applied || nowCopy?.discarded)) {
        log(`auto ${sid}: review found problems, but the copy was already ${nowCopy.applied ? "applied" : "discarded"}; no fix round`);
        return;
      }
      if (tryIt && rounds < MAX_FIX_ROUNDS) {
        // Nothing to fix, but the change was never run for real: one round to try it (fix only if it fails).
        await setMeta(b, sid, { hqFixRounds: rounds + 1 });
        await routeAndSend(b, sid, tryPrompt(pick.label, review), true);
      } else if (fix && rounds < MAX_FIX_ROUNDS) {
        await setMeta(b, sid, { hqFixRounds: rounds + 1 });
        await routeAndSend(b, sid, fixPrompt(pick.label, review), true);
      } else if (rounds) {
        await setMeta(b, sid, { hqFixRounds: 0 });
      }
    } catch (e) {
      log(`auto ${sid}: ${e.message}`);
    } finally {
      busy.delete(sid);
    }
  }

  /** Pick the model, compact if the primary would be swamped, then send. */
  async function routeAndSend(b, sid, text, isFix = false, files = undefined) {
    const isImage = (f) => /^data:image\//.test(f.uri || "") || /\.(png|jpe?g|gif|webp|heic)$/i.test(f.name || "");
    const pictures = (files || []).filter(isImage);
    // A real picture earlier in the chat is re-sent with every later message, so a primary that can't see images can't
    // take the chat any more.
    const hist = (await call(b, "GET", `/session/${sid}/message?limit=200`).catch(() => ({ data: [] }))).data;
    const pictureInHistory = hist.some((m) => m.type === "user" && (m.files || []).some((f) => /^image\//.test(f.mime || "")));
    let pick = await pickModel(b, { images: pictureInHistory });
    if (!pick) throw new Error("no model can answer: set config.auto.primary / fallback, and check they're running");
    if (pictures.length && pick.role === "primary" && A.primary?.images === false) {
      // The primary can't see images: the vision model describes them and the primary gets the text instead. If that
      // fails, the primary works from the user's words alone (it can usually tell what's meant).
      const described = await describePictures(pictures).catch((e) => (log(`auto ${sid}: describing the picture failed: ${e.message}`), null));
      const n = pictures.length;
      text += described
        ? `\n\n[${n > 1 ? `${n} pictures were` : "A picture was"} attached. You can't see images, so a vision model described ${n > 1 ? "them" : "it"}:]\n${described}`
        : `\n\n[${n > 1 ? `${n} pictures were` : "A picture was"} attached but couldn't be described (no vision model available). Work from the text; ask if you need to know what ${n > 1 ? "they show" : "it shows"}.]`;
      files = (files || []).filter((f) => !isImage(f));
      pick = { ...pick, why: `${pick.why} · ${described ? "picture described by the vision model" : "picture left out (no vision model)"}` };
    }
    if (pick.role === "primary") {
      // A compaction newer than the last measured step means that count is out of date: contextNow returns 0 then.
      const ctx = await contextNow(b, sid);
      if (ctx > COMPACT_AT) {
        log(`auto ${sid}: ${ctx} tokens in context, compacting before the ${PRIMARY} turn`);
        await call(b, "POST", `/session/${sid}/compact`, {});
      }
    }
    await call(b, "POST", `/session/${sid}/model`, { model: pick.ref });
    if (!isFix) await setMeta(b, sid, { hqAuto: true, hqFixRounds: 0, hqAutoRequest: text.slice(0, 4000) });
    await syncHandoff(b, sid, log); // the new model is told earlier replies were another model's (handoff.mjs)
    await call(b, "POST", `/session/${sid}/prompt`, { text, ...(files?.length ? { files } : {}) });
    return pick;
  }

  // ---- watch every machine for finished turns ---------------------------------------------------
  async function watch(b) {
    // Ends when the machine is removed in Settings; an edit aborts the stream so it reconnects with the new address.
    while (!b.removed) {
      const ctl = new AbortController();
      (b.watchers ||= new Set()).add(ctl);
      try {
        const auth = b.user ? { authorization: "Basic " + Buffer.from(`${b.user}:${b.password}`).toString("base64") } : {};
        const r = await fetch(b.url.replace(/\/$/, "") + "/api/event", { headers: auth, signal: ctl.signal });
        const reader = r.body.getReader();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += Buffer.from(value).toString();
          let i;
          while ((i = buf.indexOf("\n\n")) >= 0) {
            const line = buf.slice(0, i).split("\n").find((l) => l.startsWith("data:"));
            buf = buf.slice(i + 2);
            if (!line) continue;
            try {
              const ev = JSON.parse(line.slice(5));
              if (ev.type === "session.execution.succeeded") afterTurn(b, ev.data.sessionID);
              else if (ev.type === "session.execution.failed") recoverFull(b, ev.data.sessionID);
              else if (ev.type === "permission.asked") asks.onAsk(b, ev.data).catch((e) => log(`asks: ${e.message}`));
            } catch { /* not JSON */ }
          }
        }
      } catch { /* server down: retry */ } finally {
        b.watchers.delete(ctl);
      }
      if (!b.removed) await new Promise((r) => setTimeout(r, 5000));
    }
  }
  for (const b of backends.values()) watch(b);

  // ---- a turn that keeps growing -------------------------------------------------------------------
  // OpenCode compacts a chat that's about to overflow by itself, unless its config says `"compaction": {"auto": false}`.
  // With that off, or when long chats get slow well before they're full, set auto.midTurnAt: every 30 s, an Auto chat
  // whose last step measured over midTurnAt tokens is stopped, compacted and told to carry on. Once per chat in
  // 10 minutes, so a chat that compacts badly is left to you rather than looped. Off when midTurnAt is 0 or unset.
  const midTurnDone = new Map(); // sid -> when
  let midTurnRunning = false;
  async function midTurnPass() {
    if (midTurnRunning) return;
    midTurnRunning = true;
    try {
      for (const b of backends.values()) {
        if (b.removed) continue;
        const active = await call1(b, "GET", "/session/active").then((r) => Object.keys(r.data || {})).catch(() => []);
        for (const sid of active) {
          if (busy.has(sid) || Date.now() - (midTurnDone.get(sid) || 0) < 600_000) continue;
          const ses = await call1(b, "GET", `/session/${sid}`).then((r) => r.data).catch(() => null);
          if (!ses?.metadata?.hqAuto || ses.parentID) continue;
          const at = A.midTurnAt;
          const ctx = await contextNow(b, sid).catch(() => 0);
          if (ctx < at) continue;
          midTurnDone.set(sid, Date.now());
          log(`auto ${sid}: ${ctx} tokens partway through a turn (limit ${at}): stopping it to compact, then carrying on`);
          busy.add(sid);
          try {
            await call(b, "POST", `/session/${sid}/interrupt`);
            for (let i = 0; i < 24 && (await call1(b, "GET", "/session/active").then((r) => !!r.data?.[sid]).catch(() => false)); i++) {
              await new Promise((r) => setTimeout(r, 5000));
            }
            await compactAndWait(b, sid);
            await routeAndSend(b, sid, "Your turn grew too long, so it was paused and the chat compacted. Carry on from where " +
              "you were: check the current state (git status, the files you were changing) rather than relying on memory, and read only what you need.", true);
          } catch (e) {
            log(`auto ${sid}: mid-turn compaction failed: ${e.message}; leaving it to you`);
          } finally {
            busy.delete(sid);
          }
        }
      }
    } finally {
      midTurnRunning = false;
    }
  }
  // ---- compact big chats while they're idle (auto.idleCompact) -----------------------------------------
  // A model server's cache for an idle chat is gone after a while, so the next message re-reads the whole chat (slow on
  // a local model). With auto.idleCompact set, an Auto chat idle for afterMin minutes and holding over minTokens is
  // compacted in the background, so the next message starts small. The summary is written by idleCompact.model when
  // set (any model on that machine, e.g. a cheap or always-loaded one), else by the chat's own model. Never a running
  // chat; never while the summarising model is busy with another chat; never starts the primary for it (it must be up
  // and not busy); one chat per pass; each idle stretch is tried once.
  let idleRunning = false;
  const sameModel = (a, b) => a && b && a.providerID === b.providerID && (a.id || a.modelID) === (b.id || b.modelID);
  async function idleCompactPass() {
    if (idleRunning) return;
    idleRunning = true;
    try {
      // Read live: Settings › Auto can turn it on, off or re-point the model while HQ runs.
      const IDLE = A.idleCompact ? { afterMin: 30, minTokens: 50_000, everyMin: 10, ...(typeof A.idleCompact === "object" ? A.idleCompact : {}) } : null;
      if (!IDLE) return;
      for (const b of backends.values()) {
        if (b.removed) continue;
        let active;
        try { active = (await call1(b, "GET", "/session/active")).data || {}; } catch { continue; } // machine off
        const busyModels = [];
        for (const id of Object.keys(active)) {
          const m = (await call1(b, "GET", `/session/${id}`).catch(() => null))?.data?.model;
          if (m) busyModels.push(m);
        }
        let available = null; // the machine's model list, fetched once when needed
        const dirs = new Set([b.chatsDir || b.home, ...projects().filter((p) => p.backend === b.id).map((p) => p.directory)].filter(Boolean));
        for (const dir of dirs) {
          const list = (await call1(b, "GET", `/session?limit=100&location[directory]=${encodeURIComponent(dir)}`).catch(() => null))?.data || [];
          for (const ses of list) {
            const meta = ses.metadata || {}, t = ses.time || {};
            if (ses.parentID || !meta.hqAuto || active[ses.id] || !ses.model) continue;
            if (meta.hqCopy?.applied || meta.hqCopy?.discarded) continue;
            if (!t.idle || (t.busy || 0) > t.idle || Date.now() - t.idle < IDLE.afterMin * 60_000) continue;
            if (meta.hqIdleCompactTried === t.idle) continue; // this idle stretch was already handled
            const ctx = await contextNow(b, ses.id).catch(() => 0);
            if (ctx < IDLE.minTokens) continue;
            const want = IDLE.model?.providerID && (IDLE.model.modelID || IDLE.model.id)
              ? { id: IDLE.model.modelID || IDLE.model.id, providerID: IDLE.model.providerID }
              : { id: ses.model.id || ses.model.modelID, providerID: ses.model.providerID };
            available ||= (await call(b, "GET", `/model?location[directory]=${encodeURIComponent(b.chatsDir || b.home || "/")}`).catch(() => ({ data: [] }))).data;
            if (!available.some((m) => sameModel(m, want))) { log(`idle ${ses.id}: ${want.providerID}/${want.id} isn't on ${b.label || b.id}; skipped`); continue; }
            if (busyModels.some((m) => sameModel(m, want))) continue; // try again next pass
            if (sameModel(want, { id: A.primary?.modelID, providerID: A.primary?.providerID })) {
              const st = await primaryState();
              if (!st.up || st.busy) continue; // never start or interrupt the primary just for a summary
            }
            await setMeta(b, ses.id, { hqIdleCompactTried: t.idle });
            log(`idle ${ses.id}: idle ${Math.round((Date.now() - t.idle) / 60_000)} min with ${ctx} tokens: compacting (summary by ${want.providerID}/${want.id})`);
            try {
              await compactAndWait(b, ses.id, want);
              log(`idle ${ses.id}: compacted`);
            } catch (e) {
              log(`idle ${ses.id}: ${e.message}`);
            }
            return; // one per pass: the next pass re-checks what's busy
          }
        }
      }
    } catch (e) {
      log(`idle compaction: ${e.message}`);
    } finally {
      idleRunning = false;
    }
  }
  // ---- sidebar tidy (auto.tidy) ----------------------------------------------------------------------
  // Every 15 min on every machine, ARCHIVE (never delete; the sidebar's Archived section restores them) root chats that
  // aren't pinned or running and are: only a test greeting ("hi") with no model work, idle over an hour; or a copy chat
  // whose copy was applied or discarded over a day ago (its folder is gone, the chat is history).
  async function tidyPass() {
    for (const b of backends.values()) {
      const list = await call1(b, "GET", "/session?limit=300").then((r) => r.data || []).catch(() => []);
      const running = await call1(b, "GET", "/session/active").then((r) => r.data || {}).catch(() => ({}));
      for (const s of list) {
        if (s.parentID || s.time?.archived || running[s.id] || s.metadata?.hqPinned) continue;
        const idle = Date.now() - (s.time?.updated || s.time?.created || Date.now());
        const copy = s.metadata?.hqCopy;
        let why = "";
        if ((copy?.applied || copy?.discarded) && idle > 24 * 3600_000) why = `its copy was ${copy.applied ? "applied" : "discarded"} over a day ago`;
        else if (GENERIC_TITLE.test(String(s.title || "").trim()) && idle > 3600_000) {
          const msgs = (await call1(b, "GET", `/session/${s.id}/message?limit=60`)).data;
          const users = msgs.filter((m) => m.type === "user").map((m) => m.text);
          const replies = msgs.filter((m) => m.type === "assistant");
          // Only a real test: nothing but greetings from the user AND no work by the model (a "Hi" + "Continue" chat
          // can hold hours of work).
          const worked = replies.length > 3 || replies.some((m) => (m.content || []).some((p) => p.type === "tool"));
          if (users.length && !titleSource(users) && !worked) why = "only a test greeting, idle over an hour";
        }
        if (!why) continue;
        await call1(b, "PATCH", `/session/${s.id}`, { archived: true });
        log(`tidy ${b.id} ${s.id} "${s.title || ""}": archived (${why})`);
      }
    }
  }
  if (A.tidy) {
    setTimeout(() => tidyPass().catch((e) => log(`tidy: ${e.message}`)), 60_000).unref?.();
    setInterval(() => tidyPass().catch((e) => log(`tidy: ${e.message}`)), 15 * 60_000).unref?.();
  }

  setInterval(() => idleCompactPass().catch(() => {}), 10 * 60_000).unref?.(); // shortcut: fixed 10-min pass; the pass itself reads the setting, everyMin is config-file only

  if (A.midTurnAt > 0) setInterval(() => midTurnPass().catch((e) => log(`mid-turn compaction: ${e.message}`)), 30_000).unref?.();

  const api = {
    /** True when Auto will review this chat's last turn (so the notifier leaves it to Auto). */
    /**
     * Files the latest turn changed OUTSIDE the chat's folder with the edit/write tools (only possible after you said
     * yes to external_directory). OpenCode's diff — and so the review — can't see them, so they are named.
     */
    async outsideEdits(b, ses) {
      const dir = (ses.location?.directory || "").replace(/[\\/]+$/, "");
      const msgs = (await call(b, "GET", `/session/${ses.id}/message?limit=200`)).data.reverse();
      let i = msgs.length - 1;
      if (msgs[i]?.type === "idle") i--; // the marker that ended this turn
      const out = new Set();
      for (; i >= 0 && msgs[i].type !== "idle"; i--) {
        if (msgs[i].type !== "assistant") continue;
        for (const p of msgs[i].content || []) {
          if (p.type !== "tool" || !/^(edit|write|patch|multiedit|apply_patch)$/.test(p.name || "")) continue;
          const f = p.state?.input?.path || p.state?.input?.filePath || p.state?.input?.file_path;
          if (typeof f === "string" && /^([\\/]|[A-Za-z]:)/.test(f) && !f.startsWith(dir + "/") && !f.startsWith(dir + "\\")) out.add(f);
        }
      }
      return [...out];
    },

    async willReview(b, ses) {
      if (!ses.metadata?.hqAuto) return false;
      const msgs = (await call(b, "GET", `/session/${ses.id}/message?limit=200`)).data.reverse();
      let start = null;
      for (let i = msgs.length - 1, seenIdle = false; i >= 0; i--) {
        if (msgs[i].type === "idle") {
          if (seenIdle) break;
          seenIdle = true;
        } else if (msgs[i].type === "user") start = msgs[i];
      }
      if (!start) return false;
      return (await call(b, "GET", `/session/${ses.id}/diff?from=${start.id}`)).data.length > 0;
    },
    /** Pick the model and send the message (used for every message in an Auto chat). */
    async send(backendId, sid, text, files) {
      const b = backends.get(backendId);
      if (!b) throw new Error("unknown machine");
      const pick = await routeAndSend(b, sid, text, false, files);
      return { label: pick.label, why: pick.why };
    },
    /**
     * Switch a chat to another model (picked by hand). When the chat already holds more than 80% of the new model's
     * context, compact it FIRST with the current model, which can still read all of it, so the next step fits.
     */
    async switchModel(backendId, sid, ref) {
      const b = backends.get(backendId);
      if (!b) throw new Error("unknown machine");
      const limit = await contextLimit(b, ref);
      const ctx = await contextNow(b, sid);
      let compacted = false;
      if (limit && ctx > limit * 0.8) {
        log(`switch ${sid}: ${ctx} tokens won't fit ${ref.providerID}/${ref.id} (${limit}): compacting with the current model first`);
        await compactAndWait(b, sid);
        compacted = true;
      }
      await call(b, "POST", `/session/${sid}/model`, { model: ref });
      return { compacted, ctx, limit };
    },
    /** Review one turn now (the review card's Yes), without the automatic fix round. */
    async review(backendId, sid, turnId) {
      const b = backends.get(backendId);
      if (!b) throw new Error("unknown machine");
      const ses = (await call(b, "GET", `/session/${sid}`)).data;
      const whole = await wholeCopyScope(b, ses).catch(() => null);
      if (whole?.files.length) {
        reviewTurn(b, ses, turnId, whole.request, whole.files, true).catch((e) => log(`review ${sid}: ${e.message}`));
        return { ok: true, whole: true };
      }
      const msgs = (await call(b, "GET", `/session/${sid}/message?limit=200`)).data;
      const request = msgs.find((m) => m.id === turnId)?.text || "";
      const files = (await call(b, "GET", `/session/${sid}/diff?from=${turnId}&context=3`)).data;
      if (!files.length) throw new Error("that turn changed no files");
      reviewTurn(b, ses, turnId, request, files).catch((e) => log(`review ${sid}: ${e.message}`)); // runs in the background
      return { ok: true };
    },
    /** What Auto would use right now (never starts anything). */
    /** Settings › Auto: the models Auto uses now. */
    models() {
      const pick = (m) => (m ? { providerID: m.providerID, modelID: m.modelID, label: m.label || "", images: m.images } : null);
      return { primary: pick(A.primary), fallback: pick(A.fallback), idleCompact: A.idleCompact ? { model: pick(typeof A.idleCompact === "object" ? A.idleCompact.model : null) } : null };
    },
    /** Settings › Auto: switch models while running. A model's extras (start, busyCheck…) stay only if it's the same model. */
    setModels(primary, fallback, idle = undefined) {
      const keep = (old, m) => (m && old && old.providerID === m.providerID && old.modelID === m.modelID ? { ...old, ...m } : m);
      A.primary = keep(A.primary, primary);
      A.fallback = keep(A.fallback, fallback);
      if (idle !== undefined) A.idleCompact = idle === null ? false : idle === "own" ? true : { model: idle };
      PRIMARY = A.primary?.label || "the main model";
      FALLBACK = A.fallback?.label || "the fallback model";
      return { primary: A.primary, fallback: A.fallback };
    },
    async status(backendId) {
      const b = backends.get(backendId);
      if (!b) throw new Error("unknown machine");
      const p = await pickModel(b, { start: false }).catch(() => null);
      return { primary: await primaryState(), next: p && { label: p.label, why: p.why } };
    },
    /** Start watching a machine added while HQ runs (Settings › Servers). */
    watch,
    _reviewPrompt: reviewPrompt, // for tests
    _earlierRounds: earlierRounds, // for tests
    _turnEvidence: turnEvidence, // for tests
    _reviewContext: reviewContext, // for tests
    _fixRoundFindings: fixRoundFindings, // for tests
    _otherThanWorker: otherThanWorker, // for tests

  };
  return api;
}
