# Instructions and skills for the models (optional)

Small and local models do much better with a few standing rules. These are the ones HQ's own maintainer uses, made
general. Add them to an OpenCode server's config (`~/.config/opencode/opencode.jsonc` on the computer it runs on):

```jsonc
"instructions": ["/full/path/to/hq/models/working.md"]
```

and copy (or link) the two folders in `skills/` into a `skills/` folder next to that config file. Restart the server.

- `working.md`: act instead of asking, answer the user mid-task first, think less and use tools more, least new code,
  stay in the folder, small exact edits.
- `skills/systematic-debugging`: find the cause (with file:line) before fixing a bug.
- `skills/verification-before-completion`: run the check that proves it before saying "done".

Models rarely open a skill on their own; `working.md` tells them when to. Both skills are adapted from
[obra/superpowers](https://github.com/obra/superpowers) (MIT); the credit is at the bottom of each file.
