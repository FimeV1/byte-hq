---
name: verification-before-completion
description: Use before you say something is done, fixed, working or passing, and before you finish any task that changed files, settings or a server.
---

# Prove it before you say it

Before you write "done", "fixed", "works" or "passes":

1. Pick the check that proves it (table below).
2. Run it now, in full. Output from earlier in the chat doesn't count.
3. Read the output and the exit code.
4. Report what it showed, e.g. `Ran pytest tests/test_x.py -> 12 passed, 0 failed.`

A failed or impossible check is a fine answer. Say it plainly.

| Claim | Proof | NOT proof |
|---|---|---|
| Tests pass | the test command shows 0 failures | "should pass now" |
| Bug fixed | the command that showed the bug now gives the right result | "I changed the code" |
| Python file is fine | importing or running it works | `py_compile` only (that checks syntax) |
| Server or endpoint works | a real request with real input, and you read the reply | /health is OK, the process is running |
| Web page works | load it in the browser; the text snapshot shows what you expect | the build succeeded |
| Config change took effect | read the live value back after the reload | "I edited the file" |
| Bot or server code change is live | it was restarted after the edit | the file is saved |
| Another model or subagent says it's done | you looked at the git diff yourself | its report |

## When you can't check it

This happens when checking needs a restart of a live service, the user's login, other hardware, or a machine that is off. Don't restart live services to check. Finish with:

`Not verified: <why>. To check: <exact command or step>.`

Don't use "should", "probably", "seems to", "Done!" or "Perfect!" about anything you haven't checked.

<!-- Adapted for HQ's local models from obra/superpowers skills/verification-before-completion.
     Copyright (c) 2025 Jesse Vincent. MIT License: https://github.com/obra/superpowers/blob/main/LICENSE -->
