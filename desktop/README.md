# HQ desktop app

HQ in one app: download, open, chat. No Node.js, no terminal, no OpenCode install.

The app runs everything on your computer: a bundled OpenCode 2 server and HQ's own server, both on `127.0.0.1` with
random passwords, and HQ in a window that signs in by itself. It starts with OpenCode's few free cloud models, so you
can try it straight away; add your own (Ollama, LM Studio, llama.cpp, the Byte API, OpenAI, Anthropic…) in
**Settings › Models**, and pick Auto's main and fallback model in **Settings › Auto**.

Also switched on in the app: HQ's model guard (`plugins/hq-guard`), the standing instructions and the two skills in
`models/`. The shared browser pane is off (it needs a separate Chromium; CONFIG.md › Shared browser).

## Install
Download the file for your computer from the [latest release](https://github.com/FimeV1/byte-hq/releases/latest).

| Computer | File | First launch |
|---|---|---|
| Mac with Apple silicon (M1 and later) | `HQ-…-mac-arm64.dmg` | Open it and drag HQ to Applications. The first time, macOS says it can't check the app: open **System Settings › Privacy & Security**, scroll down, **Open Anyway**. |
| Mac with Intel | `HQ-…-mac-x64.dmg` | The same. |
| Windows 10 or 11 | `HQ-…-win-x64.exe` | Run it. If SmartScreen says "Windows protected your PC": **More info › Run anyway**. |
| Linux | `HQ-…-linux-x86_64.AppImage` (or the `.deb`) | `chmod +x` the AppImage and run it. |

Why the warnings: the builds aren't signed with a paid Apple or Microsoft certificate. They are built by this
repository's own [GitHub workflow](../.github/workflows/desktop.yml) from the code you can read here.

**git** is needed for projects (HQ makes changes on a git copy you can test and review). macOS offers to install it
the first time it's needed (or run `xcode-select --install`); on Windows install [Git for Windows](https://git-scm.com/download/win).

## Using it
- Closing the window keeps HQ running in the menu bar (macOS) or tray (Windows, Linux), so long jobs, Auto and reviews
  carry on. **Quit HQ** in that menu stops everything.
- The same menu: **Start HQ when you log in**, **Open in your browser** (sign in as `hq` with **Copy browser login**),
  **Show logs**, and a notice when a new version is out (download it and install over the old one; your chats and
  settings stay).
- Plain chats work in `~/HQ Chats`. For a project, use **New Project** and pick its folder.

## Where things are
| What | macOS | Windows | Linux |
|---|---|---|---|
| Settings, passwords, logs | `~/Library/Application Support/HQ` | `%APPDATA%\HQ` | `~/.config/HQ` |
| HQ's config | `config.json` there | | |
| OpenCode's config, chats and keys | `opencode/` there (separate from any OpenCode you installed yourself) | | |

The files with passwords are readable only by you. To start over, quit HQ and delete that folder.

## Building it yourself
You need Node.js 22+ and git.
```sh
npm install            # in the repo root (HQ itself)
cd desktop && npm install
npm start              # run from source (downloads OpenCode, builds HQ, opens the app)
npm run dist           # installers for this computer in desktop/release/
```
`npm run dist -- --mac --x64` (or `--win`, `--linux`) picks another target; Windows installers are best built on
Windows. The [workflow](../.github/workflows/desktop.yml) builds all of them.

Test a build without touching your own data: `HQ_DESKTOP_DATA=/tmp/hq-test HQ_DESKTOP_SMOKE=1 <app executable>` starts
everything hidden, prints what HQ shows, saves a screenshot in that folder and quits.

### Updating OpenCode
The app bundles one OpenCode version, pinned with checksums in `opencode.lock.json`.
1. `node scripts/lock-opencode.mjs <version>`
2. `npm run fetch-opencode`, then run HQ's checks against it: start `build/opencode/<platform>/opencode serve` on the
   dev stack's port (see the repo's AGENTS.md) and run `node selftest.mjs --full`.
3. Commit the lock file, and add the version to the "tested with" list in `selftest.mjs` and README.md.

## Files
| File | What it does |
|---|---|
| `main.mjs` | The app: starts OpenCode and HQ's server, writes their configs on first launch, the window, tray, start at login, update notice, crash recovery |
| `scripts/stage.mjs` | Builds HQ's UI and copies what the app runs into `build/hq` (runtime packages go in `vendor/`) |
| `scripts/fetch-opencode.mjs` | Downloads the pinned OpenCode for a platform and checks its sha512 |
| `scripts/lock-opencode.mjs` | Pins another OpenCode version |
| `package.json` | Electron and electron-builder versions, and the installer settings (`build`) |
