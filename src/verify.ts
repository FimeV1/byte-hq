/**
 * "Not verified" tag. A model can write a guess in exactly the same confident tone as a checked result: in one
 * chat it reported a test-backed fix and a memory estimate ~3x too low with the same certainty. This looks at a
 * finished turn and says when its answer claims more than the turn's own tool calls back up, so the user knows
 * which answers to check. It never blocks anything; it only labels. Tests: dev/unverified_test.mjs.
 */
import type { Msg, Part } from "./types";

export type Step = { name: string; ok: boolean; output: string };

const EDIT_TOOLS = /^(edit|write|multiedit|patch|apply_patch)$/;
const RUN_TOOLS = /^(shell|bash|execute)$/;
// Status claims ("Done.", "is fixed", "tests pass"), not adjectives ("a fixed template", "which is live proof") and
// not honest denials ("I haven't verified the server"): tuned on a real chat, where a looser version misfired 3x.
const STATUS = "done|fixed|verified|confirmed|installed|synced|restarted|live|working|in place";
const CLAIMS = [
  /(?:^|[.!:\n]\s*)(?:done|fixed|verified|confirmed|installed|synced|restarted|all set)\b/i,                                     // "Done." "Fixed —" at a sentence start
  new RegExp(`\\b(?:is|are|it's|that's|now|been|all) (?:now )?(?:${STATUS})(?=\\s*[.,;:!)\\n—–-]|\\s+(?:and|on|in|at|now|again|everywhere|everything)\\b|\\s*$)`, "i"),
  /\b(?:tests?|all \d+|\d+\/\d+) (?:\w+ )?pass(?:es|ed)?\b/i,
  /\b(?:now works|works now)\b/i,
];
const NEGATED = /(?:\b(?:not|never|no longer|unless|if|whether)|n't)\s+(?:\w+\s+){0,2}$/i;
const claims = (t: string) =>
  CLAIMS.some((re) => {
    const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
    for (const m of t.matchAll(g)) if (!NEGATED.test(t.slice(Math.max(0, (m.index || 0) - 30), m.index))) return true;
    return false;
  });
// A rough figure with a unit: "~1 GB", "roughly 500 MB", "about 3x".
const ESTIMATE =
  /(?:~|≈|\broughly\s|\babout\s|\baround\s|\bapprox(?:imately)?\s|\bestimated?\s(?:at\s)?)\s*(\d[\d.,]*)\s*(gb|mb|kb|tb|gib|mib|tok\/s|tokens?|ms|seconds?|secs?|minutes?|mins?|%|x\b|×)/gi;

/** A run that errored or only produced a syntax error proves nothing. */
const ranOk = (s: Step) => s.ok && RUN_TOOLS.test(s.name) && !/^\s*(SyntaxError|ReferenceError|Error:)/.test(s.output);

/** "80gb", "17%": a figure keyed with its unit, so a bare "80" elsewhere doesn't count as a source. */
const FIGURE = /(\d[\d.,]*)\s*(gb|mb|kb|tb|gib|mib|tok\/s|tokens?|ms|seconds?|secs?|minutes?|mins?|%|x\b|×)/gi;
const figureKey = (n: string, u: string) => n.replace(/,/g, "") + u.toLowerCase().replace(/s$/, "");
export function figuresIn(text: string): string[] {
  return [...String(text).slice(0, 200_000).matchAll(FIGURE)].map((m) => figureKey(m[1], m[2]));
}

/**
 * `seen`: figures from tool outputs in EARLIER turns of the same chat (" 80gb 17% "). A number the model read from
 * a doc two turns ago is quoted, not guessed.
 */
export function unverifiedReason(answer: string, steps: Step[], seen = ""): string {
  const text = String(answer || "").replace(/[*_`]/g, "");   // "roughly **500 MB**" must still read as a figure
  if (!text.trim()) return "";
  const why: string[] = [];
  if (claims(text)) {
    const lastEdit = steps.map((s) => s.ok && EDIT_TOOLS.test(s.name)).lastIndexOf(true);
    const lastRun = steps.map(ranOk).lastIndexOf(true);
    if (!steps.length) why.push("It says something is done or working, but it ran nothing this turn.");
    else if (lastEdit > lastRun) why.push("It changed files after its last command, so the final version was never run.");
  }
  const outputs = steps.filter(ranOk).map((s) => s.output).join("\n");
  const guessed = [...text.matchAll(ESTIMATE)]
    .filter((m) => !outputs.includes(m[1]) && !seen.includes(` ${figureKey(m[1], m[2])} `))
    .map((m) => m[0].trim());
  if (guessed.length) why.push(`Rough figures it didn't measure this turn: ${[...new Set(guessed)].slice(0, 3).join(", ")}.`);
  return why.join(" ");
}

/** The turn's tool calls in order, as Steps. */
export function stepsOf(items: Msg[]): Step[] {
  const out: Step[] = [];
  for (const m of items) {
    if (m.type !== "assistant") continue;
    for (const p of m.content as Part[]) {
      if (p.type !== "tool") continue;
      const st = p.state;
      const output = st.status === "completed" ? (st.content || []).map((c) => c.text || "").join("\n") : "";
      out.push({ name: p.name, ok: st.status === "completed", output });
    }
  }
  return out;
}

// Per message object: a finished message is never replaced, so long chats aren't rescanned on every streamed token.
const figCache = new WeakMap<object, string[]>();
function figuresOfMsg(m: Msg): string[] {
  if (m.type !== "assistant") return [];
  let f = figCache.get(m);
  if (!f) figCache.set(m, (f = stepsOf([m]).flatMap((st) => figuresIn(st.output))));
  return f;
}

/** For each turn, the figures its earlier turns' tool outputs contained, as " key key " strings. */
export function seenFigures(turns: { items: Msg[] }[]): string[] {
  const all = new Set<string>();
  return turns.map((t) => {
    const before = all.size ? ` ${[...all].join(" ")} ` : "";
    for (const m of t.items) for (const k of figuresOfMsg(m)) all.add(k);
    return before;
  });
}
