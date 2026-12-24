// Shell permission rules on the DEV OpenCode (:4298, mock model): sends "shellcmd: <cmd>" for each case in
// dev/rule_cases.json and reports whether OpenCode asked first or just ran it. Rules: dev/xdg/config/opencode/opencode.jsonc.
const B = "http://127.0.0.1:4298", H = { Authorization: "Basic " + Buffer.from("opencode:dev").toString("base64"), "Content-Type": "application/json" };
const PROJ = new URL("./project", import.meta.url).pathname;
const L = "location[directory]=" + encodeURIComponent(PROJ);
const api = async (m, p, b) => { const r = await fetch(B + p + (p.includes("?") ? "&" : "?") + L, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined }); const t = await r.text(); try { return JSON.parse(t); } catch { return t; } };
const fs = await import("node:fs");
const cases = JSON.parse(fs.readFileSync(new URL("./rule_cases.json", import.meta.url), "utf8"));
let bad = 0;
for (const [cmd, want] of cases) {
  const s = await api("POST", "/api/session", { location: { directory: PROJ } });
  const sid = (s.data || s).id;
  await api("POST", `/api/session/${sid}/prompt`, { text: "shellcmd: " + cmd });
  let got = "?";
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 250));
    const p = await api("GET", `/api/session/${sid}/permission`);
    const list = p.data || p;
    if (Array.isArray(list) && list.length) { got = "ask"; break; }
    const m = await api("GET", `/api/session/${sid}/message?limit=10`);
    if (JSON.stringify(m).includes("Ran it.")) { got = "allow"; break; }
  }
  if (got !== want) bad++;
  console.log((got === want ? "ok  " : "FAIL") + `  want ${want.padEnd(5)} got ${got.padEnd(5)}  ${cmd}`);
  await api("POST", `/api/session/${sid}/interrupt`); await api("DELETE", `/api/session/${sid}`);
}
console.log(bad ? `${bad} wrong` : "all as expected"); process.exit(bad ? 1 : 0);
