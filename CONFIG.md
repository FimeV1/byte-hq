# HQ settings (`~/.config/hq-app/config.json`)

`npm run setup` writes the basics for you. This page lists everything, including the optional extras.
Keep the file private (the setup makes it readable only by you): it holds your HQ login and your servers' passwords.

## Basics
| Key | What |
|---|---|
| `name` | App name shown in the title bar. |
| `listen` | `[{ "host": "127.0.0.1", "port": 4110 }]`. Use `127.0.0.1` and put HTTPS in front (Tailscale Serve, Caddy, nginx) to reach HQ from other devices. |
| `auth` | `{ "user", "password" }` for the sign-in page (password: 8+ characters). Without it HQ only starts on a `127.0.0.1` address. Changing the password signs every device out. |
| `backends` | Your OpenCode servers ("machines"): `{ "id", "label", "url", "user", "password", "home", "chatsDir" }`. `home`/`chatsDir` may be relative (`./project`) to the config file. Easiest to change in HQ: **Settings › Servers** (add, change, remove; HQ tests each one first and keeps the previous file as `config.json.bak`). |
| `projectsFile`, `prefsFile` | Where projects and synced preferences are kept (default: next to the config). |
| `browser` | `false` to turn off the shared browser, or `{ "port", "profile" }`. |

## Models
Models live on each OpenCode server, not in this file. Add them in HQ (**Settings › Models**, or **Add models…** in the
model menu) or during `npm run setup`:
- **Hosted APIs and model servers** (the Byte API, Ollama, LM Studio, llama.cpp, vLLM, any OpenAI-compatible address):
  HQ writes them to `opencode.json` in that server's global OpenCode config folder, which OpenCode merges with your own
  config and reloads by itself. HQ only edits that file if HQ created it (it keeps a record in `models/` next to this
  config). If you already have your own `opencode.json` there, HQ shows you the lines to add instead.
  The same file holds HQ's **Chat** agent (`hq-chat`: a short system prompt and no tools), which plain chats use; HQ
  adds it the first time you start a plain chat. With your own `opencode.json`, plain chats use the coding agent.
- **Cloud providers OpenCode knows** (OpenAI, Anthropic, OpenRouter and ~300 more): just a key, stored by OpenCode.

Each model gets an explicit context size and image setting, because OpenCode's defaults (200K, images on) would stop
Auto from compacting long chats on a smaller local model. Set the context to what the server really runs with.

**Test** (in Settings › Models, before or after adding) asks the model once to call a harmless test tool. Coding needs
tool calls, and a model or server without them still chats, so without the test the only sign is that it never edits
anything. Results are kept in `models/checks.json` next to this config, and a model that was never tried is tested
quietly the first time you pick it. For the Byte API, HQ first asks the API what the key may do (no tokens used), so a
key without tool access or credit shows straight away; **Settings › Byte API help** shows the key's balance, tool access
and limits, and has an **Ask for tool access** button. A key that was waiting for tool access is looked at again by itself.

## Images and videos
With a Byte API key that has the image (or video) permission, the composer gets a picture button, and `/image …` or
`/video …` makes one. HQ saves each file in `media/` next to this config and serves it only to people logged in to HQ;
the chat keeps a line saying what was made, so the model knows about it. `media/index.json` records which chats show
each file: deleting a chat deletes the files only it shows (a branch of the chat keeps its pictures). **Settings ›
Images and videos** lists them all, with the space they take, a link to each one's chat, and Delete.

## Web search, dictation, PDFs
- **Search the web** (the Chat / Agent menu, Chat mode only): the chat may use OpenCode's own `websearch` (Exa's free
  public search, no key) and `webfetch`, and nothing else; the model is asked to list its sources. It needs a model
  with tool calls. Agent mode already has these tools.
- **Dictation**: the mic button records until you press it again, then types what you said. It uses HQ's voice server
  when one is set up (`voice` in the config), else the browser's own speech recognition (Chrome, Edge and Safari send
  that audio to their maker). Microphones need https or localhost.
- **PDFs** attached in the message box are turned into text in the browser (pdf.js, loaded only when needed) and sent
  as `name.pdf.txt`, so models that can't read files still can. A PDF with no text (a scan) is sent as it is.

## Saved prompts
Type **/** in the message box to pick a saved prompt; it fills the box so you can change it before sending. Add, edit
and delete them in **Settings › Saved prompts**. They're kept with the synced preferences (`prefs.json`).

## Personal: custom instructions, memory, personas
**Settings › Personal** holds what every chat is told about you ("about you and how to answer", plus facts to remember;
`/remember …` in the message box adds one) and personas a chat can use (Chat / Agent menu). They're kept with the synced
preferences (`prefs.json`) and given to each chat as OpenCode context entries (`hq-about`, `hq-persona`) with its next
message, so they reach whichever model the chat uses. Keep secrets out of them.

## Chats: edit, compare, pin, export
- **Edit** a sent message: its reply and everything after are undone (Redo brings them back) and the text goes back into
  the box. In a project this also undoes those turns' file changes.
- **Ask another model** sends the same message in a new chat branched from just before it, so the answers can be compared.
- **Pin** and **folders** (chat menu in the sidebar) are stored in the chat itself, so they show on every device.
- **Export as Markdown** and **Print or save as PDF**: what was asked and each answer (tool steps left out).
- **Read aloud** uses the voice server when one is set up, otherwise the browser's own speech.

## Shared browser (`browser`)
HQ runs one headless Chromium that you see live in the side pane (**Browser** tab) and can click and type into. It needs
Chromium: `npx playwright install chromium` (or an installed Chrome). `"browser": false` turns it off;
`{ "port": 9335, "profile": "~/.hq-app/browser-profile" }` changes where it listens (always 127.0.0.1) and keeps its
profile. It starts logged out of everything; anything you sign in to there, the agent can use too.
Chromium only runs while it's used: HQ listens on the port itself and starts Chromium (on port + 100) when the agent
connects or you use the pane, closes it after `idleMinutes` (default 5) with neither, and closes it when HQ stops. The
agent's Playwright MCP reconnects on its next call. After updating from a version without this, a Chromium left by
the old HQ may still hold the port ("port … is in use" in the log): close it once.

To let the agent drive it, add Playwright MCP to the OpenCode config **on the same computer as HQ** (the browser only
listens on 127.0.0.1), with your paths:
```jsonc
"mcp": {
  // Not called "browser": that name clashes with OpenCode's own browser tools.
  "web": {
    "type": "local",
    "command": ["node", "/path/to/hq/node_modules/@playwright/mcp/cli.js", "--cdp-endpoint", "http://127.0.0.1:9335"],
    "enabled": true
  }
}
```
The pane then follows the agent while it browses.

## Pages (`page` MCP)
Models can publish a single-file HTML page (a chart, a small game or tool, a mock-up) that you see in the side pane's
**Page** tab, with every version kept and Restore. How it works and its safety rules: [docs/pages.md](docs/pages.md).

HQ makes a token for it on first start: `pages-token` next to this config. Add this to each OpenCode server's config,
with your HQ address (`127.0.0.1` when the server runs on the same computer) and the token file's path (copy the file
to the other computer for a server that runs elsewhere):
```jsonc
"mcp": {
  "page": {
    "type": "remote", "url": "http://127.0.0.1:4110/hq/pages/mcp", "enabled": true,
    // Plain tools, not code mode: HQ reads the tool rows to open the page.
    "codemode": false,
    "headers": { "Authorization": "Bearer {file:~/.config/hq-app/pages-token}" }
  }
}
```
Then restart the server. Pages are kept in `pages/` next to this config (`"pagesDir"` to change it).

## Auto (`auto`)
HQ picks the model, reviews the work with a read-only reviewer, and sends fixes back (up to two rounds).
With none picked, Auto uses the machine's default model. The main and fallback model can be picked in **Settings › Auto** (saved here, used from the next message; a
model's extras such as `start` and `busyCheck` are kept only while it stays the same model). The rest is set in this file.
```json
"auto": {
  "primary":  { "providerID": "llama", "modelID": "my-coder", "label": "Desktop coder",
                "health": "http://desktop:8080/health",
                "start": "ssh desktop start-model",
                "busyCheck": "ssh desktop check-busy",
                "images": false,
                "llamaServerUrl": "http://desktop:8080" },
  "fallback": { "providerID": "ollama", "modelID": "big-model", "label": "Big model", "images": true,
                "unload": { "statusUrl": "...", "offUrl": "...", "token": "..." } },
  "vision":   { "url": "http://localhost:11434/api/chat", "model": "a-vision-model" },
  "compactAt": 90000,
  "midTurnAt": 0,
  "checklists": "review-checklists.md",
  "idleCompact": { "afterMin": 30, "minTokens": 50000,
                   "model": { "providerID": "ollama", "modelID": "small-fast-model" } }
}
```
- **primary** does the work when it's available; **fallback** otherwise. Both name a model on your OpenCode servers.
- `health` (optional): a URL that answers 200 when the primary is up. `start` (optional): a command that starts it.
- `busyCheck` (optional): any command. Exit 0 with output = busy (the output is shown as the reason, e.g. a game's
  name); exit 0 with no output = free; failure = the machine isn't answering.
- `images: false` on a primary that can't see pictures: with `vision` set, pictures are described as text for it;
  without, they go to a fallback that has `images: true`.
- `llamaServerUrl` (optional): a llama-server started with `--slot-save-path`; its cache is saved around reviews.
- `fallback.unload` (optional): unload the fallback after a review it was loaded only for.
- `compactAt`: tokens in context before a primary turn compacts the chat first.
- `midTurnAt` (optional, off by default): tokens partway through a turn at which Auto pauses the chat, compacts it
  and tells the model to carry on (checked every 30 s, at most once per chat in 10 minutes). OpenCode already compacts
  a chat that's about to overflow, so set this only if you turned that off (`"compaction": {"auto": false}` in
  OpenCode's config) or if long chats get slow on your machine well before they're full.
- `checklists` (optional): the review checklist file (default: `review-checklists.md` next to `auto.mjs`). A review of
  a change that matches a section's `when:` pattern (push hooks, secret scanners, permission checks, logins…) must
  also try that section's known ways around such code.
- `idleCompact` (optional, off by default; Settings › Auto can turn it on or off and pick the model): compact big Auto
  chats while they sit idle, so the next message doesn't re-read the whole chat (a local model's cache for an idle
  chat is usually gone by then). A chat idle for `afterMin` minutes (default 30) holding over `minTokens` (default
  50,000) is summarised in the background, checked every 10 minutes, one chat at a time. `model` picks which model
  writes the summary: any model on that machine, for example a smaller one that's always loaded; without it, the
  chat's own model does. The chat keeps its own model afterwards. It never touches a running chat, waits for the
  next pass while the summarising model is busy with another chat, and never starts the primary for it.
  `"idleCompact": true` turns it on with the defaults. Off by default because it runs a model in the background,
  which costs money on a paid API.
- `goOn` (optional, default 2): local models often end a turn by announcing a step without taking it ("Let me run
  the tests."), which looks finished. When a chat's last reply has no tool call and ends like that (without asking you
  anything), HQ sends "Go on: do that now.", at most this many times per message from you. Applies to every chat on
  the machine, Auto or not. `0` turns it off.
- `tidy` (optional, default on): every 15 minutes, archive chats that are only a test greeting ("hi", "test") with no
  work done, idle over an hour, and copy chats whose copy was applied or discarded over a day ago. Pinned and
  running chats are never touched, and nothing is deleted: the sidebar's **Archived** section lists them, with Restore.
  `false` turns it off.
- When a review runs out of room, it runs once more on the other Auto model if that one is available and has a bigger
  context window.
- `"auto": false` turns Auto off.

## Projects (`projects.json`)
HQ keeps your projects next to the config. Most fields are set in the app (New Project, a project's menu). The
optional checks for work on a copy are edited in the file:
- `test`: the command **Test** runs in the copy (also set from the project's menu).
- `bigChange` (default `{ "files": 6, "lines": 250 }`): **Apply** refuses a change bigger than this (docs not
  counted) until it has been reviewed. Pressing Apply again within 15 minutes applies it anyway. Small changes apply
  straight away.
- `needsTest`: `{ "code": "<regex>", "tests": "<regex>", "say": "<hint>" }` on file paths. **Test** fails when a
  change touches a file matching `code` but no file matching `tests`, so a fix there has to bring a check with it.

## Git
No setting to file: **Settings › Git** reads live state. For each project it shows whether the folder is a git
repository, the current branch, the remote URL (any login in it is stripped before display), whether a GitHub remote
is public or private (an unauthenticated GitHub API call, cached for ten minutes), the commits ahead of and behind
the **last fetch**, the uncommitted files, the last commit, and the problems in plain words. A **Fetch** button per
project runs `git fetch --prune` (30-second timeout); opening the section never fetches, and nothing here ever pushes.
A machine that isn't answering shows *can't reach \<machine\>* for its own rows and blocks nothing else.
- **Connect to a repo**: paste a remote URL (only `https://`, `ssh://` and scp `user@host:path` forms are accepted).
  It is validated for shell metacharacters (spaces, quotes, `;` `|` `&` `<` `>` `$`, backticks, newlines, backslashes),
  shown to you as the exact `git remote add origin <url>` it will run, and runs that one command — it never overwrites an
  existing `origin`.
- **Check login**: runs `git push --dry-run --no-verify origin HEAD` (it transfers nothing and runs no local hooks, and a
  60-second timeout is a failed check, never a hang) and explains the result in plain words — no login saved, the host key
  isn't trusted, no push permission, or the branch is behind (a non-fast-forward still means the login works; the branch
  just needs a pull or rebase). A dry run sends no files, so it can't check GitHub's rule that changing `.github/workflows`
  needs a token with the workflow permission; that only shows up on a real push.
- **Push guard**: on a public GitHub repo, HQ can install a `pre-push` hook where git runs it — `.git/hooks`, or the
  shared git dir for a linked worktree (a button, after you confirm what it does). It writes only that one file — if a hook
  is already there that isn't HQ's (no `# hq-guard` marker), HQ refuses and leaves it in place, and it never overwrites
  anything else. A repo that sets `core.hooksPath` to a tracked folder like `.husky` is left alone: writing HQ's hook
  there would add a file to the repo itself, where it could get committed. From then on, every `git push` from
  that repo is checked before it happens: a branch deletion and a force-push (a non-fast-forward) are blocked; a push that
  adds or changes a file that looks like a secret is blocked — `sk-` / `ghp_` / `github_pat_` / `AKIA` / Slack `xox`
  tokens or a `…PRIVATE KEY…` block in any file, a `password` / `secret` / `token` / `api_key` assignment in a config-shaped
  file (`.ini`, `.conf`, `.yaml`, `.toml`, …), and any `.env` / `.env.*` file on its own; and a file the push would add or
  enlarge past 50 MB is blocked. The hook scans only what the push adds: the files the push adds, changes or renames (a new branch: only the commits the remote doesn't have yet),
  plus the lines every commit of the push adds — so a key committed and deleted again before the tip is still caught —
  and an incremental push stays fast even on a big repo (the first push of a very large repo can take a while). A block
  names only the commit, the file and the line number — never the secret's value, so a leak can't leak again.
  Normal pushes and pulls are never affected. `git push --no-verify` skips the guard; that is the user's own choice to make
  in their own terminal, and an agent must never use it.

## Shell rules (OpenCode `permission.bash`)
OpenCode's bash rules match the command text, so `>` redirects and `rm` can ask first, but code given on the command
line writes files without any rule seeing inside it. These ask when inline code (`python -c`, `python - <<EOF`,
`node -e`, `perl`/`ruby -e`) names a home path, and for any in-place `perl -i` / `ruby -i`. Add them to the `bash`
block of your servers' `opencode.jsonc` (after your own rules):

```jsonc
"*python* -c*/Users/*": "ask", "*python* -c*/home/*": "ask", "*python* -c*~/*": "ask", "*python* -c*C:/Users*": "ask", "*python* -c*C:\\Users*": "ask",
"*python* -c*expanduser*": "ask", "*python* -c*Path.home*": "ask",
"*python*<<*/Users/*": "ask", "*python*<<*/home/*": "ask", "*python*<<*~/*": "ask", "*python*<<*expanduser*": "ask", "*python*<<*Path.home*": "ask",
"*perl -i*": "ask", "*perl -pi*": "ask", "*perl -0pi*": "ask", "*perl -p -i*": "ask", "*perl -0777 -pi*": "ask",
"*perl -*e*/Users/*": "ask", "*perl -*e*/home/*": "ask", "*ruby -i*": "ask", "*ruby -*e*/Users/*": "ask", "*ruby -*e*/home/*": "ask",
"*node -e*/Users/*": "ask", "*node -e*/home/*": "ask", "*node -e*homedir*": "ask", "*node*<<*/Users/*": "ask", "*node*<<*/home/*": "ask"
```

Not caught: code that builds a home path from pieces (`os.environ["HOME"]`).

Folders outside the chat's own are a separate OpenCode permission, `external_directory`. With
`"external_directory": { "*": "ask", "/tmp/*": "allow" }` (next to `bash`, not inside it), HQ answers two kinds of
prompt itself (`asks.mjs`): OpenCode judges a command's folders by their text, so a path that only looks outside (a
link that leads back into the project; in some OpenCode versions, any `cd ..` after an earlier `cd`) still asks. HQ
follows the command's `cd` steps and paths (symlinks resolved) and approves that prompt once when all of them stay
inside the chat's folder. Anything it can't follow (variables, `~`,
`cd -`, a `cd` in a pipe or subshell) waits for you. A chat marked **Unattended** (chat menu) gets its prompts refused at
once and is told why, so it carries on instead of waiting for nobody. Tests: `node dev/asks_test.mjs` (add `live` on
the dev stack).

Test a rule set on the dev stack with `node dev/test_rules.mjs` (cases in
`dev/rule_cases.json`; the mock runs whatever follows `shellcmd:`).

## Optional extras
| Key | What |
|---|---|
| `push` | `{ "contact": "mailto:you@example.com" }` for phone notifications (Web Push). Use a real address: Apple rejects made-up ones. `false` turns them off. |
| `voice` | `{ "stt": "http://…/transcribe", "tts": "http://…/tts", "voice": "am_michael" }` (Whisper-style and Kokoro-style servers). |
| `notes` | "Save to guide": `{ "guide": "<MCP URL with guide_list/guide_note>", "llm": "<OpenAI-style chat URL>", "model": "…" }`. |
| `vault` | Links & logins: `{ "file": "~/links.json" }` or `{ "ssh": "user@host", "path": "~/links.json" }`. File format: `{ "links": [{ "group", "name", "url", "note" }], "items": [{ "name", "url", "user", "password", "note" }] }`. Never shown to models. |
| `credit` | Co-author line on commits applied from a copy: `{ "name": "My Assistant ({role})", "email": "…", "line": "…", "footer": "…" }`. Off by default. |
| `health` | `{ "name": "url" }` model servers to check (shown by `/hq/health`). |
| `strayReaper` | `{ "dataDirs": ["~/.local/share"] }`: your OpenCode servers' `XDG_DATA_HOME` dirs. Any `opencode` CLI command starts a hidden `opencode serve --service` on its data dir that outlives it and keeps running old chats; HQ stops one older than 90 s on these dirs and sends a push. Off when unset; not on Windows. (`hq-guard` already refuses the `opencode` CLI in chats.) |
