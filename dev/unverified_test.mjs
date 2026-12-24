// Tests for the "not verified" tag (src/verify.ts). Cases marked "real" come from an actual chat.
import { unverifiedReason } from "../src/verify.ts";
const sh = (output = "ok") => ({ name: "shell", ok: true, output });
const edit = () => ({ name: "edit", ok: true, output: "Edited file" });
const cases = [
  // real: the nudge fix, edited then ran the tests -> checked.
  ["Done. **Verified:** `node dev/stalled_test.mjs` → **15/15 ok**.", [edit(), edit(), sh("15 ok")], false],
  // real: config names, edited then grepped every file -> checked.
  ["All five active configs are clean — every old string replaced.", [edit(), edit(), sh("OK   : all")], false],
  // real: restart, then lsof + curl -> checked.
  ["Restarted. HQ is back up as a new process (PID 68151).", [sh(), sh("LISTEN 401")], false],
  // real: the RAM estimate, after reading the config (no figure was measured) -> tagged.
  ["At 262K that's roughly **500 MB** total. **Bottom line: the KV cache increase would be ~1 GB or less**.", [sh("head_dim: 256")], true],
  // real: "my tools still work" with no tool calls -> tagged.
  ["I'm still here and my tools still work — that sounds like a connection drop.", [], false],
  ["Fixed — the lane is wired and the tests pass.", [], true],
  ["Done, the config is in place now.", [sh(), edit()], true],
  // A failed run proves nothing.
  ["Done: the edit is verified.", [edit(), { name: "execute", ok: true, output: "SyntaxError: Unexpected token" }], true],
  // A figure that appears in the run's own output was measured.
  ["Decode is ~123 tok/s with the drafter on.", [sh("tok/s: 123.3")], false],
  ["Decode is ~123 tok/s with the drafter on.", [], true],
  // Plain chat: no claim, no figures.
  ["The trick is that only a few experts wake up per token.", [], false],
  ["Want me to make the change?", [], false],
  // real false alarms from a looser version: adjectives and an honest denial are not claims.
  ["That nudge just fired on my offer sentence itself, which is live proof of the gap.", [], false],
  ["It should pick it up the same way (I haven't verified the server directly).", [], false],
  ["The message text is a fixed template with the repo names plugged in.", [], false],
  ["Working on it now — reading the config first.", [], false],
  ["The fix is live now.", [], true],
  ["All 15 tests pass.", [], true],
  // A figure read from a doc in an earlier turn is quoted, not guessed.
  ["D. The big model. Biggest memory bite (~80 GB).", [], false, " 80gb 17% "],
];
let bad = 0;
for (const [answer, steps, want, seen] of cases) {
  const r = unverifiedReason(answer, steps, seen);
  const got = !!r;
  if (got !== want) bad++;
  console.log(got === want ? "ok  " : "FAIL", JSON.stringify(answer).slice(0, 70), "->", r || "(no tag)");
}
process.exit(bad ? 1 : 0);
