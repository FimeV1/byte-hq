// asks.mjs: staysInside() path cases (offline), then, with "live", the dev stack (:4298 OpenCode + mock, HQ :4112
// running Auto, logging to dev/hq.log): a false-alarm external_directory prompt is approved, a real one is left pending, and in an Unattended
// chat a real one is refused and the chat carries on.
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { staysInside } from "../asks.mjs";
let bad = 0;
const ok = (c, name) => { if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + name); };
const root = fs.mkdtempSync(path.join(os.tmpdir(), "asks-"));
fs.mkdirSync(path.join(root, "assets/models/nature"), { recursive: true }); fs.mkdirSync(path.join(root, "scripts"));
fs.symlinkSync("/usr", path.join(root, "usrlink"));
const cases = [
  ["cd assets/models/nature && ls -la; cd ../../.. && sed -n 60,90p scripts/lib.gd", true],
  ["cd assets && cd models && cat nature/x.txt", true],
  ["ls -la src/ && grep -rn foo .", true],
  ["sed -i 's/a\\/b/c/' scripts/x.gd", true],
  ["find . -name '*.gd' | head", true],
  ["curl -s https://example.com/a/b", true],
  ["python3 tools/x.py --out=build/y.json", true],
  ["cd .. && ls", false],
  ["cat /etc/hosts", false],
  ["cd assets && cat ../../secret", false],
  ["ls usrlink/bin", false],
  ["cd $HOME && ls", null],
  ["cd ~/x", null],
  ["cd - && ls", null],
  ["ls | cd assets", null],
  ["(cd assets && ls)", null],
  ["echo 'unclosed", null],
];
for (const [cmd, want] of cases) { const got = staysInside(cmd, root); ok(got === want, `${JSON.stringify(want)}: ${cmd}`); }
fs.rmSync(root, { recursive: true, force: true });

if (process.argv[2] === "live") {
  const U = "http://127.0.0.1:4298/api", A = { Authorization: "Basic " + Buffer.from("opencode:dev").toString("base64") };
  const dir = new URL("./project", import.meta.url).pathname;
  const api = async (m, p, body) => (await fetch(U + p + (p.includes("?") ? "&" : "?") + "location[directory]=" + encodeURIComponent(dir),
    { method: m, headers: { ...A, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined })).text().then((t) => { try { return JSON.parse(t); } catch { return {}; } });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const text = async (sid) => JSON.stringify(await api("GET", `/session/${sid}/message?limit=20`));
  const run = async (prompt, meta) => {
    const sid = (await api("POST", "/session", { location: { directory: dir } })).data.id;
    if (meta) await api("PATCH", `/session/${sid}`, { metadata: meta });
    await api("POST", `/session/${sid}/prompt`, { text: prompt });
    return sid;
  };
  const wait = async (sid, pred, n = 40) => { for (let i = 0; i < n; i++) { await sleep(500); if (await pred(sid)) return true; } return false; };
  const pending = async (sid) => ((await api("GET", `/session/${sid}/permission`)).data || []).length > 0;
  // OpenCode treats the whole git worktree as inside and allows /tmp, so the false alarm is a link in the OS temp dir
  // (/var/folders on macOS) that leads back into the project: OpenCode asks, HQ follows the link and approves once.
  const link = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "asks-link-")), "proj");
  fs.symlinkSync(dir, link);
  const s1 = await run(`shellcmd: cd ${link}/demo-app && ls`);
  const approved = () => fs.readFileSync(new URL("./hq.log", import.meta.url), "utf8").includes(`approved external_directory ${link}`);
  ok(await wait(s1, async (s) => (await text(s)).includes("Ran it.")) && approved(), "live: a path that leads back inside -> OpenCode asked, HQ approved, the turn finished");
  fs.rmSync(path.dirname(link), { recursive: true, force: true });
  const s2 = await run("outsideask please");
  ok(await wait(s2, pending) && (await sleep(4000), await pending(s2)), "live: a real outside cd -> still waiting for the user");
  const s3 = await run("outsideask please", { hqUnattended: true });
  ok(await wait(s3, async (s) => (await text(s)).includes("This chat is unattended"), 60), "live: unattended -> refused and told why");
  for (const s of [s1, s2, s3]) { await api("POST", `/session/${s}/interrupt`).catch(() => {}); await api("DELETE", `/session/${s}`).catch(() => {}); }
}
console.log(bad ? `${bad} failed` : "all passed"); process.exit(bad ? 1 : 0);
