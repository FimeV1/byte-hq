# Changelog

## Unreleased
- **Shared browser on demand:** Chromium starts when the agent connects or you use the Browser pane, closes after 5
  idle minutes (`browser.idleMinutes`) and when HQ stops, instead of running (and restarting) all the time; a stopped
  HQ no longer leaves an orphan Chromium holding memory. Updating: close a Chromium left by the old HQ once.
- **HQ answers two kinds of permission prompt itself** (`asks.mjs`): an `external_directory` prompt from a shell
  command whose every `cd` and path really stays inside the chat's folder (links followed) is approved once; a chat
  marked **Unattended** (chat menu) gets its prompts refused at once and is told why, so it never waits for nobody.
  CONFIG.md › Shell rules.
- **Shell rules for inline scripts** (CONFIG.md › Shell rules): `python -c`, heredocs, `node -e` and `perl -e` that
  name a home path ask first, and so does any `perl -i`/`ruby -i`. Tested on OpenCode with `dev/test_rules.mjs` (13 cases).
- **No `opencode` CLI from chats:** `hq-guard` refuses the `opencode` program in any command position (any path,
  `env`/`nohup`/`npx` prefixes, `sh -c`, PowerShell), since every run leaves a hidden server running old chats; reading
  or grepping files named opencode still works. Optional `strayReaper` (CONFIG.md) stops any such server that slips through.
- **"not verified" tag** next to an answer that claims more than its turn checked: it says something is done or
  working but ran nothing (or changed files after its last command), or it quotes rough figures ("~1 GB") that no
  command in the chat printed. Hover for the reason. A label only, never a block. Tests: `dev/unverified_test.mjs`.
- **Model switch note:** when the model changes mid-chat (the picker, or Auto's backup), the new model is told which
  earlier replies another model wrote, so it checks their conclusions instead of building on them as its own.
- **A chat that outgrew its context recovers**, Auto or not: a "too long" error compacts and carries on.
- **Writing speed** (tok/s) next to an answer's token count, timed from its first word to its last.
- **Copy chats:** starting work on the live folder instead of a copy asks first; a folder that briefly fails the git
  check is retried before HQ gives up.
- **Remarks aren't tasks:** the stall nudge only fires after a request, and `models/working.md` says an observation
  or a "Is there a way to…?" question gets an answer, not a change.
- **Pages:** models can publish a single-file HTML page (a chart, a small game, a mock-up) with `page_publish`, and
  change it with `page_edit`. It opens in the side pane's new **Page** tab, sandboxed so it can't act as you in HQ, with
  every version kept and **Restore**. Set up: CONFIG.md › Pages; details and safety rules: docs/pages.md.
- **No guessed waits.** The model instructions (`models/working.md`) say to wait on the sign that a job is done,
  checked every few seconds with a limit, instead of `sleep`ing for a guessed time that usually outlasts the job.
- **Faster review rounds.** Every finding is labelled [BLOCKER] or [MINOR], and a [BLOCKER] must say how it breaks
  (`Breaks when:`, optionally a `Check:` command), otherwise HQ shows it as minor. The fix message asks the model to run
  each check first and only fix what really fails, with the proof quoted. The reviewer sees the shell commands the work
  ran and their output. The review after a fix round is a short **fix check** of the earlier blockers only.
- **The changed code comes with the review:** the reviewer gets the changed files (whole when short, otherwise the code
  around each change) instead of reading them one at a time, so a review takes one or two steps instead of ten.
- **"Try it:"** when nothing the work ran shows the change working for real (only type checks, greps or builds), the
  review names the one real test to run; the card offers to send it, and Auto spends one round on it.
- Fixed: a `Breaks when:` written under a [FIXED] point could make HQ show a real blocker as minor.
- **The reviewer is never the model that did the work** when both Auto models are set up: a model shares its own blind
  spots and favours its own output. With only one Auto model, it still reviews its own work (the log says so).
- **Re-reviews see earlier rounds:** a chat's next review is shown the last two review rounds and the worker's answers,
  so a point the worker already settled with a test or a live request isn't raised again unless the change touches it.
- **Background button** on a running shell command in the chat: moves the command to the background (OpenCode's
  session background endpoint), so you can keep chatting; the job shows in the Background strip and the model gets
  its result when it finishes.
- **Copy chats carry on after Apply:** the next message in a chat whose copy was applied or discarded first gets a
  fresh copy of the live project (the chat keeps its history), so a second change can be tested and applied too.
  Before this, the chat was left on a folder that no longer existed, the model could make a worktree of its own,
  and Apply then refused it. An earlier Apply whose Restart wasn't pressed keeps its Restart button. Copy chats are
  also told never to make their own worktree or move the chat.
- **Tests run by HQ in every copy chat:** when a turn that changed files ends, HQ runs the project's Test in the copy
  (Auto chats already did, before their review) and shows the result in the copy bar. Copy chats are told to run only
  quick checks themselves.
- **Review card: "Fix these anyway"** on a review that passed but still listed optional points.

## 0.5.0
- **Desktop app** for macOS, Windows and Linux (`desktop/`): download, open, chat. It bundles OpenCode 2.4.4 (pinned
  with checksums) and HQ's server, runs both on `127.0.0.1` with random passwords, signs its window in by itself, and
  turns on the model guard, instructions and skills. Closing the window keeps HQ in the tray/menu bar; Start at login,
  update notices and crash recovery are in its menu. Installers are built by `.github/workflows/desktop.yml`; they
  aren't signed with a paid certificate yet (desktop/README.md says how to open them).
- **Settings › Auto**: pick Auto's main and fallback model in the app (saved to the config, used from the next message).
  With none picked, Auto uses the machine's default model instead of refusing. It also picks the idle-compaction model
  (off / the chat's own model / one model, saved to `auto.idleCompact`); an "i" beside it says the pick is never
  started or interrupted for a summary, and a busy pick just waits for the next pass (about 10 min).
- Works with **OpenCode 2.4.4** (it lists no models for a second after starting; HQ and selftest wait for it).
- Settings shows where HQ's config file really is.

## 0.4.0
- **Live updates that don't get stuck.** HQ pings open event streams every 15 s and the page reopens a stream that goes
  quiet, so a connection that died silently (common on phones back from the background) no longer leaves a chat on an
  old view until you reload. Chats no longer spin forever after a turn ends while the connection was down, a resync
  mid-turn keeps what already streamed and your reading position, and "No output for…" says when it's HQ that lost
  the connection rather than the model being quiet.
- **Messages sent mid-turn steer the model**: they reach it after its current step instead of after the whole turn.
  The queued row's **Later** button holds one for the end of the turn.
- **Background jobs** the model starts (shell commands with `background: true`, background subagents) are listed above
  the message box with their age, and a finished job's result shows in the chat.
- **Faster loads.** Message lists leave out big base64 data the page never shows (pictures a tool read, attached
  videos); attached pictures load from a link when they scroll into view. The model still gets everything. A machine
  that's switched off is noticed once and fails instantly instead of slowing every request by 4 s. HQ gzips its files.
- **"Go on"** (`auto.goOn`, default 2): a turn that ends by announcing a step it didn't take ("Let me run the tests.")
  gets "Go on: do that now." instead of looking finished.
- **Sidebar:** Archive a chat from its menu (the **Archived** section restores it); each list shows its newest 3 chats
  behind "Show N more"; empty machines are hidden. `auto.tidy` (on by default) archives test-greeting chats and copy
  chats applied or discarded over a day ago. Nothing is deleted.
- **Big changes need a review before Apply** (projects.json `bigChange`, default 6 files / 250 lines, docs not
  counted); press Apply again within 15 minutes to apply anyway. Optional `needsTest` makes Test fail when a change
  touches matching code without a matching test. See CONFIG.md › Projects.
- **`plugins/hq-guard`** (optional OpenCode plugin): edits that differ only in spacing land, a model is stopped after 3
  failed edits to one file, nudged after 20 calls without a change, and questions the card can't answer are sent back.
- **`models/`** (optional): standing instructions and two skills (find the cause before fixing; prove it before saying
  done) that help small models.
- Enter sends on a keyboard, Shift+Enter is a new line, Cmd/Ctrl+Enter always sends; on a phone Enter is a new line.
- A crash while drawing the page shows what broke and a Reload button instead of a blank window.
- iOS: no text autosizing, no dark strip under the app on foldable inner screens, and composer chips go icon-only on
  phones.

## 0.3.1
- **Idle compaction** (`auto.idleCompact`, off by default): big Auto chats are summarised while they sit idle, so the
  next message doesn't re-read the whole chat on a local model whose cache has gone. Choose any model on that machine
  to write the summary (`idleCompact.model`, e.g. a small one that's always loaded), or leave it to the chat's own
  model; the chat keeps its own model afterwards. It never touches a running chat, waits while the summarising model
  is busy, and never starts the primary for it. See CONFIG.md.
- README › Keep it running: OpenCode now starts with the computer on Linux (systemd) and macOS (launchd) too, reading
  its password from `~/.config/hq-app/opencode.env` instead of the service file; HQ's service waits for it.
- Closing a steps log or card no longer leaves a grey, unpainted area in Safari until the next scroll.

## 0.3.0
- **Windows.** HQ now runs on Windows 10 and 11, with a one-command installer for PowerShell:
  `irm https://raw.githubusercontent.com/FimeV1/byte-hq/main/install.ps1 | iex`. It does what the macOS/Linux one does
  (OpenCode 2 is installed by OpenCode's own installer in Git Bash), never asks for admin rights and never changes
  PowerShell settings. `run_opencode.ps1`, `run_hq.ps1` and `start_all.ps1` (for a Task Scheduler log-on task) start the
  servers in the background; they keep running when the window closes.
- **Fix: Apply, Test and Settings › Git on a Windows machine.** OpenCode runs commands on Windows through cmd.exe in a
  way that hands quoted arguments to programs with their quotes still on (OpenCode 2.2.7 and 2.3.0), so Apply failed
  at "making the patch" and Settings › Git's commands failed. HQ's own commands on Windows now go to PowerShell
  (encoded, so cmd can't change them) with literal single-quoted arguments. Commands you write yourself (a project's
  test command, release commands) still run exactly as typed. Tested with a project folder named `it's a proj`.
- `npm run selftest -- --full` makes its test folder a git repository (OpenCode only tracks changes inside one), so
  the diff and undo checks no longer fail on a fresh machine.

## 0.2.1
- **One-command install** for macOS and Linux:
  `curl -fsSL https://raw.githubusercontent.com/FimeV1/byte-hq/main/install.sh | bash`. It checks git and Node.js,
  installs OpenCode 2 if it's missing (asks before replacing OpenCode 1), downloads or updates HQ, starts an OpenCode
  server with a generated password, runs setup with that server filled in, builds and offers to start HQ. Never uses
  sudo; run it again to update.
- `run_opencode.sh`: starts an OpenCode server for HQ in the background; its password is kept in
  `~/.config/hq-app/opencode.env` (readable only by you).
- HQ started with `run_hq.sh` no longer stops when the terminal that started it closes (Node.js undoes `nohup`).
- `run_hq.sh` stops the previous HQ only if that process id still belongs to HQ.
- README: install OpenCode 2 with its v2 installer; the plain installer and npm still give OpenCode 1.

## 0.2.0
- Settings › Git: every project's git state at a glance — whether the folder is a repository, its branch, its remote
  (Public/Private for GitHub remotes), commits ahead of and behind the last fetch, uncommitted files, and the problems
  in plain words ("no remote", "out of sync: 1 to push, 0 to pull", …). A "Needs attention" filter, a per-project
  **Fetch** button, a per-project
  **Connect to a repo** and **Check login**, and machines that aren't answering shown as such. **Connect** pastes a URL (https,
  ssh or scp form), which HQ validates and shows as the exact `git remote add origin …` it will run before running it;
  **Check login** runs a `git push --dry-run` (it pushes nothing) and explains in plain words what a failure means — no login
  saved, an untrusted host key, a missing permission, or a branch that just needs a pull. A GitHub
  remote's "Public/Private" badge now reads **Private or not found** when an unauthenticated call 404s. Read-only apart from
  the fetch and the connect: HQ never pushes from here.
- **Push guard for public repos.** On a public GitHub repo, one click (after confirming what it does) installs a
  `pre-push` hook where git runs it — `.git/hooks` (or the shared git dir for a linked worktree). A repo that sets
  `core.hooksPath` to a tracked folder like `.husky` is left alone: writing HQ's hook there would add a file to the repo.
   From then on a push is checked before it happens: a branch deletion or a
  force-push is refused, a file that looks like a secret is refused (`sk-`/`ghp_`/`github_pat_`/`AKIA`/Slack tokens, a
  private-key block, a `password`/`secret`/`token` value in a config file, any `.env`), and a file over 50 MB is refused.
  It scans only what the push adds: the files it adds, changes or renames, plus the lines every commit of the push adds (so a key committed and deleted again before the tip is still caught), and a block names the commit, file and line — never the secret itself. A hook
  that isn't HQ's is never overwritten; normal pushes and pulls are never affected, and `git push --no-verify` skips the
  guard when you decide to.
- Reviews of a copy chat cover the whole copy (what Apply commits), not just the last turn, and the newest review names
  the commit.
- Picking a smaller model for a big chat compacts it first, with the current model, so the next step fits.
- When an Auto chat runs out of room partway through a turn, Auto compacts it and carries on (once per 10 minutes).
- Optional `auto.midTurnAt`: a turn that grows past that many tokens is paused, the chat compacted, and the model
  told to carry on (for setups that turn off OpenCode's own compaction, or whose long chats get slow before they're
  full).
- A review that runs out of room is run again on the other Auto model when that one has a bigger window, instead of
  being lost. A review that ends without a verdict (empty, crashed, or only OpenCode's compaction summary) is
  reported as "the review gave no verdict", never as "review looks good".
- **Review checklists** (`review-checklists.md`): a change to guard-type code (push hooks, secret scanners, permission
  checks, logins) gets a review that must try the known ways around it, and ask for a real test of any it can't rule
  out. Reviewers are also told to check the change's docs and comments against the code, and to read only the lines
  they need.
- After an OpenCode server restarts, open pages reconnect and catch up instead of silently stopping updates
  (no new steps or approval prompts until reloaded).
- Apply refuses a change that adds a git repository inside the project (a model's test fixtures or a stray
  clone), which git would otherwise commit as a broken link.

## 0.1.0 (first public release)
- Chat with models on one or more OpenCode servers, from desktop or phone (installable, with notifications).
- Project chats work on a git copy: test, review, then apply to the real project as one commit.
- Auto: main model when free, fallback when busy, independent read-only review and fix rounds.
- Settings › Models: hosted APIs, local model servers (Ollama, LM Studio, llama.cpp, vLLM) and cloud providers,
  without editing config files.
- Settings › Servers: add, change and remove OpenCode servers in the app (each is tested before it's saved).
- Test a model: HQ checks a model can make tool calls (so it can edit files) when you add it, and on demand.
- Failed replies are explained in plain words with the fix; Byte API help for keys, tool access and credit, showing
  the key's balance, tool access and limits, with a button to ask for tool access.
- Saved prompts: type / in the message box.
- Plain chats: Chat (no tools, short prompt, any model) by default, Agent when you want files and commands.
- Images and videos from the Byte API in the chat (keys with that permission): kept by HQ, part of the chat's history.
- Custom instructions, memory (`/remember`) and personas, told to every chat on every device.
- Edit and resend a message; ask another model (in a branch, to compare); read answers aloud.
- Pin chats and put them in folders; export a chat as Markdown, or print / save it as PDF.
- Web search in Chat mode, per chat (OpenCode's built-in search; the model lists its sources).
- Dictation: the mic button types what you say (HQ's voice server, else the browser's speech recognition).
- PDFs attached in the message box go to the model as their text, so every model can read them.
- Tokens used under each answer, and for the whole chat.
- Images and videos gallery (Settings); deleting a chat deletes its own images and videos, a branch keeps what it shows.
- Dark theme by default, light theme in Settings; voice conversation; a shared browser; search across chats; links & logins.
- `npm run setup` wizard, `npm run selftest`, and a mock model for developing without real models.
