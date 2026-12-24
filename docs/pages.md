# Pages: live HTML pages in HQ's side pane

HQ's version of Claude's artifacts: a model publishes one HTML file, and you see it running in the side pane's
**Page** tab, with every version kept and a Restore button.

## What you see

- A model calls `page_publish` or `page_edit` in the open chat → the side pane opens on the **Page** tab and shows
  the new version. The tool row in the chat gets an **Open vN** button for that exact version.
- The bar above the page has:
  - a page picker (every page, newest first);
  - a version picker: `vN · how · when`, where *how* is `new`, `publish`, `edit` or `restore of vN`;
  - **Restore**: only shown on an older version. It copies that version as a new newest one, so nothing is lost;
  - a reload button and an **open in a new tab** button. The page stays sandboxed in its own tab too.
- With no page open, the tab lists all pages.

## What the model gets

Three tools from the `page` MCP server (set it up as in [CONFIG.md](../CONFIG.md#pages-page-mcp)):

| Tool | Does |
|---|---|
| `page_publish(name, title?, html)` | Saves the whole page as a new version (a new page if the name is new). `name` is turned into `lowercase-with-dashes`. |
| `page_edit(name, edits[], base_version?)` | Replaces `old_text` with `new_text`. Each `old_text` must appear exactly once; if not, it tries again ignoring spaces and line breaks (still exactly once). All edits apply together or none do. `base_version` refuses the edit if the page has moved on (e.g. you restored an older version). |
| `page_read(name?, version?)` | The page's HTML; with no name, the list of pages. |

Every error says what to do next ("appears 3 times; add more surrounding text", "page_read it and copy the text
exactly") and says nothing was changed. A successful result ends with `[hq-page:<name>@<version>]`: the app looks
for that tag to open the pane and add the button, so don't change its format without changing `src/store.ts` and
`src/Chat.tsx`.

`models/working.md` has one line telling models when to use it.

## How it fits together

```
model ─► OpenCode server ─► POST http://<HQ>/hq/pages/mcp   (Bearer pages token)
                                │  pages.mjs: saves vN.html + meta.json
                                ▼
                <config folder>/pages/<name>/v1.html, v2.html, …, meta.json
                                ▲
HQ app (PagePane.tsx) ─► GET /hq/pages, /hq/pages/<name>, /hq/pages/<name>/vN   (normal HQ login)
                     └► POST /hq/pages/<name>/restore {version}
```

| Piece | File |
|---|---|
| Storage, edit matching, MCP endpoint | `pages.mjs` |
| HTTP routes + token check | `server.mjs` (`pagesMcp`, `pagesRoute`, the `/hq/pages/mcp` check before the login gate) |
| Page tab | `src/PagePane.tsx`, tab in `src/App.tsx`, styles at the end of `src/styles.css` (`.pg*`) |
| Auto-open on a finished tool | `src/store.ts` (`session.tool.success`, `openPage`) |
| Tool row label + Open button | `src/Chat.tsx` (`describeTool`, `ToolRow`) |

**Token.** OpenCode servers can't log in, so the MCP endpoint takes a token instead. HQ makes it once as `pages-token`
(mode 600) next to its `config.json`, beside `secret`. The token works for `/hq/pages/mcp` only, nothing else. To
change it: delete the file, restart HQ, update each OpenCode server's config and restart those servers.

**Where pages are kept.** `pages/` next to `config.json`, or `"pagesDir"` in the config. The dev stack
(`dev/config.dev.json`) uses `dev/pages/` and its own token.

## Safety: what must never change

A page is code a model wrote. It must never be able to act as you inside HQ.

- Pages are served with `Content-Security-Policy: sandbox allow-scripts allow-forms allow-modals allow-popups
  allow-pointer-lock` (`PAGE_CSP` in `pages.mjs`), and the iframe has the same `sandbox` attribute. **Never add
  `allow-same-origin` or `allow-top-navigation`** to either. Without them the page runs as an opaque origin (`null`):
  it can't read HQ's cookie, can't call `/oc/…` or `/hq/…` as you, and can't touch the HQ page around it. The CSP
  header is what protects the **open in a new tab** button and a direct link; the iframe attribute alone wouldn't.
- The pages token must stay limited to `/hq/pages/mcp`. Anyone holding it can only publish and read pages.
- Versions are never changed or deleted. Restore and edit always add a version.
- Size limit 2 MB per version; names are `[a-z0-9-]`, max 60, so a name can't leave the pages folder.

These rules are also in `review-checklists.md` ("Pages and sandboxed model HTML"), so a review of any change to
these files is checked against them.

Pages can load scripts from the internet (CDN libraries are fine) and can make network requests: the sandbox stops
them acting as you in HQ, not from reaching the web. Treat a page like any other code the model wrote for you.

## Testing

- `node dev/pages_probe.mjs` with the dev stack running (`sh dev/restart_hq.sh`): publishes a page that tries to escape
  (reads `origin`, `parent.document`, `document.cookie`, fetches `/hq/config`), opens it in the Page tab, then edits,
  picks the old version and restores. Every escape line must say `blocked`, with `origin=null` and `storage=1`.
- A real chat: ask for "a little page with a bouncing ball and a colour button", then for a change.

## Not built (on purpose)

- **Sharing links.** Pages need HQ's login. To share one, open it in a new tab and save the file.
- **Pages tied to a chat.** Pages are global (one list); the chat's tool rows point at them.
- **Deleting pages.** Remove `<config folder>/pages/<name>/` by hand.
- **Saved data, live data or connectors**, like Claude's page databases. In the sandbox `localStorage` and
  `sessionStorage` throw `SecurityError`, which would crash a game that saves a score. So `pages.mjs` puts an
  in-memory stand-in at the top of every served page (`STORAGE_SHIM`): the page works, but its data is gone when it
  reloads. The publish tool's description tells models this. Real saving would need an API from HQ, which means a
  way out of the sandbox, so design it carefully first.
