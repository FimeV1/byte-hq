// node dev/stalled_test.mjs: which final messages count as "announced a step and stopped" (auto.mjs announcedNextStep).
import { announcedNextStep, isRequest } from "../auto.mjs";
const cases = [
  ["Let me reproduce the bug first.", true],
  ["I found the issue in routing.py.\n\nNext I'll update config.py to add the option:", true],
  ["The config parses. Now I'll run the tests to confirm.", true],
  ["I need to check how the relay forwards models. Let me read routing.py.", true],
  ["Done — the option is wired and the linter is clean.", false],
  ["Let me know if you want me to restart the server.", false],
  ["Want me to deploy it now?", false],
  ["I've added the button. Should I also add it to the settings page?", false],
  ["All four pages are in and the code is valid.", false],
  ["Here's the summary of what changed:\n- config.py\n- app.js", false],
  ["I'll wait for you to approve the restart.", false],
  // Offers that wait for the user and promises about later.
  ["(If it becomes a tool you keep handing out, say so and I'll give it a permanent home.)", false],
  ["Pick those two and I'll give you the exact settings to type in.", false],
  ["The watcher is still running on `setup.tmp` — I'll ping you when it finishes.", false],
  // Real announcements that should still be nudged.
  ["No tools. This is a thinking conversation. Let me write it.", true],
  ["There's a junk folder in that build dir from the earlier tar — I'll clean that up too.", true],
];
// isRequest: only a request gets "Go on" after a no-tool turn.
const reqs = [
  ["Why did you act when i didn't specifically say to? Was it HQ's instructions or your own judgment", false],
  ["What does the plan agent do", false],
  ["You seem fine so far but you seem to have a high hallucination rate", false],
  ["the build felt kinda slow earlier", false],
  ["That's an automatic message why did it go it looks like a misfire", false],
  ["Yes do it because it's overtriggering rn", true],
  ["can you fix the parser?", true],
  ["Raise it everywhere to 256k but don't restart yet", true],
  ["check if the server is online", true],
  ["Set up a daily check alongside the nightly runs", true],
];
let bad = 0;
for (const [t, want] of cases) { const got = announcedNextStep(t); if (got !== want) bad++; console.log(got === want ? "ok  " : "FAIL", JSON.stringify(t).slice(0, 70), "->", got); }
for (const [t, want] of reqs) { const got = isRequest(t); if (got !== want) bad++; console.log(got === want ? "ok  " : "FAIL", "isRequest", JSON.stringify(t).slice(0, 60), "->", got); }
process.exit(bad ? 1 : 0);
