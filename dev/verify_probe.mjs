// "Not verified" tag (src/verify.ts) on the DEV stack (:4112): a mock turn that edits files and then says "Done."
// without running anything gets the tag; a plain answer doesn't. Unit cases: dev/unverified_test.mjs.
import { chromium } from "playwright";
const H = "http://127.0.0.1:4112", U = H + "/oc/dev/api";
const api = async (m, p, body) => (await fetch(U + p, { method: m, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined })).json();
const idle = async (sid) => { for (let i = 0; i < 60; i++) { await new Promise((r) => setTimeout(r, 500)); if (!(await api("GET", "/session/active")).data[sid]) return; } };
const dir = new URL("./project", import.meta.url).pathname;
const sid = (await api("POST", "/session", { location: { directory: dir }, model: { providerID: "main", id: "mock-main" } })).data.id;
for (const text of ["Please edit a file", "What is a tag?"]) { await api("POST", `/session/${sid}/prompt`, { text }); await idle(sid); }
// npx playwright install chromium, or CHROMIUM=/path/to/chrome for another build
const b = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const p = await b.newPage({ viewport: { width: 1300, height: 900 } });
const errs = []; p.on("pageerror", (e) => errs.push("PAGEERROR " + e.message));
await p.goto(H + "/?open=" + encodeURIComponent(JSON.stringify({ backend: "dev", sid, dir }))); await p.waitForTimeout(4000);
const answers = await p.locator(".answer").count();
const tags = await p.evaluate(() => [...document.querySelectorAll(".answer-unverified")].map((e) => e.title));
console.log(answers + " answers, " + tags.length + " tagged\n" + tags.join("\n"));
console.log(answers === 2 && tags.length === 1 && /changed files after/.test(tags[0]) ? "PASS" : "FAIL");
await p.locator(".answer-unverified").first().scrollIntoViewIfNeeded().catch(() => {});
await p.screenshot({ path: new URL("./verify_probe.png", import.meta.url).pathname });
console.log(errs.join("\n") || "no page errors"); await b.close();
await api("DELETE", `/session/${sid}`).catch(() => {});
