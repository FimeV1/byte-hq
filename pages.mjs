// Pages: models publish single-file HTML pages that HQ shows live in the side pane (like Claude's artifacts).
//
// Storage: <dir>/<name>/v<N>.html + meta.json. Versions are never changed or deleted: an edit or a restore
// adds a new version, so every step can be undone from the pane's version picker.
//
// Models reach this through a tiny MCP endpoint (`POST /hq/pages/mcp`, JSON-RPC over plain HTTP, no SSE) with
// three tools: page_publish (whole page), page_edit (replace exact text, the cheap way to change a big page) and
// page_read. OpenCode servers send `Authorization: Bearer <token>`; the token is the `pages-token` file next to
// HQ's config.json, made on first start (see CONFIG.md, "Pages").
//
// Safety: a page is model-written code. It is served with `Content-Security-Policy: sandbox ...` (no
// allow-same-origin), so even opened in its own tab it runs as an opaque origin: it can't read HQ's cookie,
// call HQ's API as the user, or touch the HQ page around it. The pane's iframe adds the same sandbox attribute.
import fs from "node:fs";
import path from "node:path";

const MAX_PAGE = 2 << 20; // 2 MB of HTML is far more than any hand-written page
const NAME_RE = /^[a-z0-9][a-z0-9-]{0,59}$/;
// Scripts, forms, pop-ups and alert() work; same-origin, top navigation and downloads of HQ data don't.
export const PAGE_CSP = "sandbox allow-scripts allow-forms allow-modals allow-popups allow-pointer-lock";

// In the sandbox (opaque origin) localStorage/sessionStorage throw SecurityError, which would crash any page that
// saves a score or a setting. Served pages get in-memory stand-ins first: data lasts until the page reloads.
// Only when the real one throws, so a page opened some other way keeps the real storage.
const STORAGE_SHIM = `<script>(()=>{const mk=()=>{const m=new Map();return{getItem:k=>m.has(String(k))?m.get(String(k)):null,` +
  `setItem:(k,v)=>{m.set(String(k),String(v))},removeItem:k=>{m.delete(String(k))},clear:()=>m.clear(),` +
  `key:i=>[...m.keys()][i]??null,get length(){return m.size}}};for(const n of["localStorage","sessionStorage"]){` +
  `try{window[n].length}catch{try{Object.defineProperty(window,n,{value:mk(),configurable:true})}catch{}}}})()</script>`;
/** The stored page as the pane serves it: the storage stand-in goes first, before any of the page's own scripts. */
function withShim(doc) {
  const m = /<head[^>]*>/i.exec(doc) || /<html[^>]*>/i.exec(doc);
  if (!m) return STORAGE_SHIM + doc;
  const at = m.index + m[0].length;
  return doc.slice(0, at) + STORAGE_SHIM + doc.slice(at);
}

export function createPages({ dir, log = () => {} }) {
  fs.mkdirSync(dir, { recursive: true });

  const toName = (s) => String(s || "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  const pageDir = (name) => {
    if (!NAME_RE.test(name)) throw new Error(`bad page name "${name}": use lowercase letters, digits and dashes`);
    return path.join(dir, name);
  };
  const readMeta = (name) => {
    const f = path.join(pageDir(name), "meta.json");
    return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null;
  };
  const writeMeta = (name, meta) => {
    const f = path.join(pageDir(name), "meta.json");
    fs.writeFileSync(f + ".tmp", JSON.stringify(meta, null, 2));
    fs.renameSync(f + ".tmp", f);
  };
  const html = (name, v) => fs.readFileSync(path.join(pageDir(name), `v${v}.html`), "utf8");

  function list() {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && NAME_RE.test(d.name))
      .map((d) => readMeta(d.name))
      .filter(Boolean)
      .map((m) => ({ name: m.name, title: m.title, latest: m.versions.length, updated: m.versions.at(-1).at }))
      .sort((a, b) => b.updated - a.updated);
  }

  function get(name) {
    const m = readMeta(name);
    if (!m) throw new Error(`no page named "${name}"`);
    return m;
  }

  /** Add a version. `how` says where it came from: publish, edit, or restore of vN. */
  function addVersion(name, title, content, how) {
    if (typeof content !== "string" || !content.trim()) throw new Error("html is empty");
    if (Buffer.byteLength(content) > MAX_PAGE) throw new Error("page is over 2 MB");
    const d = pageDir(name);
    fs.mkdirSync(d, { recursive: true });
    const meta = readMeta(name) || { name, title: title || name, versions: [] };
    if (title) meta.title = title;
    const v = meta.versions.length + 1;
    fs.writeFileSync(path.join(d, `v${v}.html`), content);
    meta.versions.push({ v, at: Date.now(), how, bytes: Buffer.byteLength(content) });
    writeMeta(name, meta);
    log(`page ${name} v${v} (${how})`);
    return { name, title: meta.title, version: v };
  }

  function publish({ name, title, html: content }) {
    const n = toName(name || title);
    if (!n) throw new Error("give the page a name, e.g. \"budget-chart\"");
    if (!/<html|<body|<script|<div|<canvas|<svg|<p[\s>]/i.test(content || "")) {
      throw new Error("html doesn't look like HTML: send the whole page, starting with <!DOCTYPE html>");
    }
    return addVersion(n, title, content, readMeta(n) ? "publish" : "new");
  }

  // Find `old` in `doc` exactly once. If that fails, try again ignoring differences in spaces and line breaks
  // (local models often re-indent what they quote), still requiring exactly one match.
  function locate(doc, old) {
    let at = doc.indexOf(old);
    if (at >= 0) {
      if (doc.indexOf(old, at + 1) >= 0) return { count: countOf(doc, old) };
      return { at, len: old.length };
    }
    const words = old.trim().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    if (!words.length || !words[0]) return { count: 0 };
    const re = new RegExp(words.join("\\s+"), "g");
    const hits = [...doc.matchAll(re)];
    if (hits.length !== 1) return { count: hits.length };
    return { at: hits[0].index, len: hits[0][0].length, loose: true };
  }
  const countOf = (doc, s) => doc.split(s).length - 1;

  function edit({ name, edits, base_version }) {
    const n = toName(name);
    const meta = get(n);
    const latest = meta.versions.length;
    if (base_version && Number(base_version) !== latest) {
      throw new Error(`page "${n}" is at version ${latest} now, not ${base_version} (the user may have restored an older one). page_read it again, then edit.`);
    }
    if (!Array.isArray(edits) || !edits.length) throw new Error("edits must be a list of {old_text, new_text}");
    let doc = html(n, latest);
    const notes = [];
    edits.forEach((e, i) => {
      const old = String(e?.old_text ?? "");
      if (!old) throw new Error(`edit ${i + 1}: old_text is empty`);
      const hit = locate(doc, old);
      if (hit.at === undefined) {
        throw new Error(hit.count
          ? `edit ${i + 1}: old_text appears ${hit.count} times; add more surrounding text so it appears once. Nothing was changed.`
          : `edit ${i + 1}: old_text isn't in version ${latest}; page_read it and copy the text exactly. Nothing was changed.`);
      }
      if (hit.loose) notes.push(`edit ${i + 1} matched ignoring spacing`);
      doc = doc.slice(0, hit.at) + String(e.new_text ?? "") + doc.slice(hit.at + hit.len);
    });
    return { ...addVersion(n, null, doc, "edit"), notes };
  }

  function read({ name, version }) {
    if (!name) {
      const all = list();
      return all.length ? all.map((p) => `${p.name} (v${p.latest}): ${p.title}`).join("\n") : "No pages yet.";
    }
    const n = toName(name);
    const meta = get(n);
    const v = Number(version) || meta.versions.length;
    if (!meta.versions[v - 1]) throw new Error(`page "${n}" has versions 1-${meta.versions.length}`);
    return { name: n, title: meta.title, version: v, latest: meta.versions.length, html: html(n, v) };
  }

  function restore(name, version) {
    const meta = get(name);
    const v = Number(version);
    if (!meta.versions[v - 1]) throw new Error(`no version ${version}`);
    return addVersion(name, null, html(name, v), `restore of v${v}`);
  }

  // ---- MCP ----------------------------------------------------------------------------------
  const TOOLS = [
    {
      name: "publish",
      description: "Show the user a web page in HQ's side pane: a visual, chart, game, tool or mock-up they look at or use. " +
        "Send the WHOLE page as one HTML file (inline CSS/JS; CDN scripts are fine). Same name again = new version. " +
        "Saved data (localStorage) only lasts until the page reloads. " +
        "To change part of an existing page use page_edit instead.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", description: "Short id, lowercase-with-dashes, e.g. \"sales-chart\". Reuse it to update the page." },
          title: { type: "string", description: "Title shown above the page." },
          html: { type: "string", description: "The complete HTML document, starting with <!DOCTYPE html>." },
        },
        required: ["name", "html"],
      },
    },
    {
      name: "edit",
      description: "Change part of a page by replacing text. Each old_text must appear exactly once in the current " +
        "version (include a few lines around it). All edits apply together or none do. Makes a new version.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string" },
          edits: {
            type: "array",
            items: { type: "object", properties: { old_text: { type: "string" }, new_text: { type: "string" } }, required: ["old_text", "new_text"] },
          },
          base_version: { type: "number", description: "Optional: the version you read. Refused if the page changed since." },
        },
        required: ["name", "edits"],
      },
    },
    {
      name: "read",
      description: "Read a page's HTML (latest version unless you give one). With no name, lists all pages.",
      inputSchema: { type: "object", properties: { name: { type: "string" }, version: { type: "number" } } },
    },
  ];

  const done = (r) => {
    const tag = `hq-page:${r.name}@${r.version}`; // the HQ app opens the page when it sees this
    const notes = r.notes?.length ? ` (${r.notes.join("; ")})` : "";
    return `Page "${r.title}" is now version ${r.version}${notes}. The user sees it in HQ's side pane. [${tag}]`;
  };

  async function callTool(name, args) {
    if (name === "publish") return done(publish(args || {}));
    if (name === "edit") return done(edit(args || {}));
    if (name === "read") {
      const r = read(args || {});
      return typeof r === "string" ? r : `Page "${r.title}" (${r.name}) version ${r.version} of ${r.latest}:\n\n${r.html}`;
    }
    throw new Error(`unknown tool ${name}`);
  }

  /** One JSON-RPC message in, one reply out (null for notifications). */
  async function mcp(msg) {
    const reply = (result) => ({ jsonrpc: "2.0", id: msg.id, result });
    if (msg.id === undefined || msg.id === null) return null; // notifications/initialized and friends
    switch (msg.method) {
      case "initialize":
        return reply({
          protocolVersion: msg.params?.protocolVersion || "2025-06-18",
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "hq-pages", version: "1.0.0" },
        });
      case "ping": return reply({});
      case "tools/list": return reply({ tools: TOOLS });
      case "tools/call":
        try {
          return reply({ content: [{ type: "text", text: await callTool(msg.params?.name, msg.params?.arguments) }] });
        } catch (e) {
          // Tool errors go back as a result the model can read and act on, not as a protocol error.
          return reply({ content: [{ type: "text", text: "Error: " + e.message }], isError: true });
        }
      default:
        return { jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: `method not found: ${msg.method}` } };
    }
  }

  const served = (name, v) => withShim(html(name, v));
  return { list, get, read, restore, mcp, html, served };
}
