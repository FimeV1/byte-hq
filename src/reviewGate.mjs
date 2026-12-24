// Review gate: shared by the server (auto.mjs) and the review card (ReviewCard.tsx).
//
// A review that only reads the diff flags many things that aren't real, and a fix round for each of them turns a
// small change into hours of review rounds. A verdict is only reliable when it rests on something that runs, so:
//   - a [BLOCKER] must say how it breaks (`Breaks when:`), or HQ shows it as [MINOR];
//   - the fix round asks the worker to run the reviewer's `Check:` first and only fix what really fails;
//   - the review after a fix round only checks those blockers (auto.mjs reviewPrompt, fix check).

const FIX_INTRO = "independently reviewed your last changes and reported:";
const DOWNGRADE = "[MINOR] (HQ: no way to make it fail was given, so this counts as minor)";

/** Is this user message a fix round HQ (or the review card) sent? */
export function isFixRound(text) {
  return String(text || "").includes(FIX_INTRO);
}

/**
 * Relabel every [BLOCKER] that doesn't say how it breaks as [MINOR], and turn `VERDICT: FIX` into `VERDICT: OK`
 * when no blocker is left. Returns { text, downgraded }. Text without labels is returned unchanged.
 */
export function gateReview(text) {
  const src = String(text || "");
  const marks = [...src.matchAll(/\[(BLOCKER|MINOR|FIXED)\]/gi)];
  if (!marks.some((m) => m[1].toUpperCase() === "BLOCKER")) return { text: src, downgraded: 0 };
  let out = "", at = 0, downgraded = 0;
  marks.forEach((m, i) => {
    // A blocker's text runs to the next [BLOCKER] or [MINOR]: a [FIXED] item in between doesn't end it (a fix check
    // wrote its blocker, then a [FIXED] item, then the blocker's `Breaks when:` line).
    const next = marks.slice(i + 1).find((x) => x[1].toUpperCase() !== "FIXED");
    const end = next ? next.index : src.length;
    const chunk = src.slice(m.index, end).replace(/^\s*VERDICT:.*$/im, "");
    out += src.slice(at, m.index);
    // "Breaks when: n/a" (or none, unknown) is no way to break.
    if (m[1].toUpperCase() === "BLOCKER" && !/breaks when\W{0,4}:(?!\W*(n\/?a|none|unknown|not applicable)\b)\W*\w/i.test(chunk)) {
      out += DOWNGRADE;
      downgraded++;
    } else out += m[0];
    at = m.index + m[0].length;
  });
  out += src.slice(at);
  if (!/\[BLOCKER\]/i.test(out)) out = out.replace(/VERDICT:\s*FIX/i, "VERDICT: OK");
  return { text: out, downgraded };
}

export function tryItLine(review) {
  return (/^\W*try it\W{0,4}:\s*(.+)$/im.exec(String(review || ""))?.[1] || "").trim();
}

/**
 * The "try it for real" message: the review found nothing to fix but the change was never run on its normal path.
 * Same intro as a fix round, so the next review is a fix check and earlierRounds reads it.
 */
export function tryPrompt(label, review) {
  const findings = String(review || "").replace(/^\s*VERDICT:.*$/gim, "").trim();
  return `${label} ${FIX_INTRO}\n\n${findings}\n\n` +
    `Fix every [BLOCKER] that really fails (there may be none). The review says the change hasn't been run for real yet: ` +
    `do this test now and quote what you ran and what came back: ${tryItLine(review)}\n` +
    "If it works, change nothing and say so. If it fails, fix the cause and run the test again. " +
    "Leave [MINOR] points alone unless the fix is a line or two.";
}

/** The fix-round message (Auto and the review card). The review comes first, then "Fix the real problems it found". */
export function fixPrompt(label, review) {
  const findings = String(review || "").replace(/^\s*VERDICT:.*$/gim, "").trim();
  return `${label} ${FIX_INTRO}\n\n${findings}\n\n` +
    "Fix the real problems it found. First, for each [BLOCKER] with a `Check:` line, run that check (or the closest safe " +
    "command if it would change real data). If it shows the problem doesn't happen, quote the command and its output and " +
    "leave that code alone. Fix the ones that do fail, then run something that shows each fix works (the check, a test or " +
    "a real request) and quote the command and its output. Leave [MINOR] points alone unless the fix is a line or two. " +
    "If you disagree with a point, say why instead of changing the code.";
}
