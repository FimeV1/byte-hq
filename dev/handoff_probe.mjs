// Model handoff note (handoff.mjs). Part 1: the note's text from message lists (no server). Part 2 (dev stack + dev
// HQ on :4112, with the mock started as MOCK_DUMP=<file> sh dev/run_dev_backend.sh): a chat moves from one mock
// model to the other through HQ's proxy, and the request the mock gets carries the note once, at the swap.
// Run: node dev/handoff_probe.mjs [dumpfile]
import fs from "node:fs";
import { handoffText } from "../handoff.mjs";

let bad = 0;
const ok = (cond, what) => (console.log(`${cond ? "ok  " : "FAIL"} ${what}`), cond || bad++);
const mainM = { providerID: "main", id: "mock-main" }, backupM = { providerID: "backup", id: "mock-backup" };
const names = { "main/mock-main": "Mock main model", "backup/mock-backup": "Mock backup model" };
const A = (model) => ({ type: "assistant", model: { ...model, variant: "default" } });

ok(handoffText([A(mainM), { type: "user" }, A(mainM)], mainM, names) === "", "same model all along: no note");
ok(handoffText([], backupM, names) === "", "new chat: no note");
const t = handoffText([A(mainM), { type: "user" }], backupM, names);
ok(t.includes("you are Mock backup model") && t.includes("written by Mock main model, not by you"), "main -> backup names both");
ok(handoffText([A(mainM)], { ...backupM, variant: "high" }, names).includes("written by Mock main model"), "variant ignored for the current model");
const smallM = { providerID: "mock", id: "mock" };
ok(handoffText([A(backupM), A(mainM), A(smallM)], backupM, { ...names, "mock/mock": "Mock Model 1B" }).includes("written by Mock Model 1B and Mock main model"), "two others listed oldest first");
const cp = { type: "compaction", status: "completed", model: mainM, time: { created: Date.UTC(2026, 11, 19, 14, 32) } };
const afterCp = handoffText([A(backupM), cp, A(smallM)], backupM, names);
ok(afterCp.includes("checkpoint") && afterCp.includes("written by Mock main model") && !afterCp.includes("Mock Model 1B"), "after a compaction: only the checkpoint's author, nothing before it");
ok(handoffText([A(backupM), { ...cp, model: backupM }, A(mainM)], backupM, names) === "", "own checkpoint, own replies after it: no note");

const DUMP = process.argv[2];
if (DUMP) {
  const U = "http://127.0.0.1:4112/oc/dev/api";
  const api = async (m, p, body) => {
    const r = await fetch(U + p, { method: m, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    const x = await r.text();
    if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${x.slice(0, 200)}`);
    return x ? JSON.parse(x) : null;
  };
  const idle = async (sid) => {
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 500));
      if (!(await api("GET", "/session/active")).data[sid]) return;
    }
    throw new Error("turn did not finish");
  };
  const send = async (sid, text) => (await api("POST", `/session/${sid}/prompt`, { text }), await idle(sid), JSON.parse(fs.readFileSync(DUMP, "utf8")));
  const notes = (d) => d.messages.filter((m) => JSON.stringify(m.content).includes("hq-handoff")).length;
  const sid = (await api("POST", "/session", { location: { directory: new URL("./project", import.meta.url).pathname }, model: mainM })).data.id;
  try {
    const d1 = await send(sid, "hello one");
    ok(notes(d1) === 0, "main model's first turn: no note");
    await api("POST", `/session/${sid}/model`, { model: backupM });
    const d2 = await send(sid, "hello two");
    ok(d2.model === backupM.id && notes(d2) === 1, "after the swap: the backup model's request has the note");
    ok(JSON.stringify(d2.messages.slice(1, d1.messages.length)) === JSON.stringify(d1.messages.slice(1)), "history before the swap unchanged (cache-friendly)");
    const d3 = await send(sid, "hello three");
    ok(notes(d3) === 1, "next backup turn: still one note, not repeated");
    await api("POST", `/session/${sid}/model`, { model: mainM });
    const d4 = await send(sid, "hello four");
    ok(notes(d4) === 2 && JSON.stringify(d4.messages.at(-2).content).includes("you are Mock main model"), "back on main: a new note naming the backup's turns");
  } finally {
    await api("DELETE", `/session/${sid}`).catch(() => {});
  }
}
console.log(bad ? `\n${bad} failed` : "\nall passed");
process.exit(bad ? 1 : 0);
