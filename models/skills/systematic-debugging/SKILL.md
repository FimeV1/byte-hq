---
name: systematic-debugging
description: Use when fixing a bug, an error, a crash, a failing test, or anything the user says "doesn't work" or "is broken", BEFORE you edit any code. Not for new features, and not for questions about how code works.
---

# Find the cause before you fix

Rule: no fix until you can write one line saying what causes the bug and which file:line shows it.

Write each step's result as ONE short line in your reply, not in your thinking (thinking gets cut off).

1. **Error.** Read the whole error or traceback. Note the exact message and file:line.
2. **Reproduce.** Find one command that shows the bug: run the failing test, send a real request to the endpoint (not /health), run the script. If you can't make it happen, say so and gather more evidence. Don't guess.
3. **Recent changes.** `git -C <folder> log --oneline -5 -- <file>` and `git -C <folder> diff -- <file>` for the files involved.
4. **Trace back.** Where does the bad value come from? Who calls this with it? For a chain of services (bot -> proxy -> model server), check each hop with one request and find the FIRST hop where it goes wrong.
5. **Compare.** grep for similar code that works. List what is different.
6. **Cause.** Write: `Cause: <what>, because <evidence> (<file>:<line>).`
7. **Fix.** The smallest change, at the cause, not where the symptom shows. One change. No extra clean-ups.
8. **Check.** Run the step 2 command again. It must now give the right result. Then run the project's tests if it has any.

## When the fix doesn't work

- Undo it. Go back to step 4 with what you learned. Never stack a second fix on top of a failed one.
- After 3 failed fixes: STOP. Tell the user what you tried, what each attempt showed, and why the approach itself may be wrong.
- If you don't know why something happens, say "I don't know why X". Don't invent a cause.

## Go back to step 2 if you catch yourself

- writing "probably", "let me just try", "it might be";
- changing two things at once;
- fixing something you never saw fail.

<!-- Adapted for HQ's local models from obra/superpowers skills/systematic-debugging.
     Copyright (c) 2025 Jesse Vincent. MIT License: https://github.com/obra/superpowers/blob/main/LICENSE -->
