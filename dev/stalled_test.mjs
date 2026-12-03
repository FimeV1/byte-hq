// node dev/stalled_test.mjs: which final messages count as "announced a step and stopped" (auto.mjs announcedNextStep).
import { announcedNextStep } from "../auto.mjs";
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
];
let bad = 0;
for (const [t, want] of cases) { const got = announcedNextStep(t); if (got !== want) bad++; console.log(got === want ? "ok  " : "FAIL", JSON.stringify(t).slice(0, 70), "->", got); }
process.exit(bad ? 1 : 0);
