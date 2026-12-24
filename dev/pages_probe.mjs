// Pages (pages.mjs + PagePane.tsx) on the DEV stack (:4112): publish a page that tries to escape its sandbox,
// open it in the Page tab, check it ran but couldn't reach HQ, then edit + restore and check the version picker.
import { chromium } from "playwright";
const H = "http://127.0.0.1:4112";
const mcp = (name, args) => fetch(H + "/hq/pages/mcp", { method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }).then((r) => r.json());
const page = `<!DOCTYPE html><html><body><h1 id=h>Probe v1</h1><pre id=out></pre><script>
const out = []; const say = (s) => { out.push(s); document.getElementById("out").textContent = out.join("\\n"); };
say("origin=" + origin);
try { say("parent=" + parent.document.title); } catch { say("parent=blocked"); }
try { say("cookie=" + document.cookie); } catch { say("cookie=blocked"); }
try { localStorage.setItem("k", "1"); say("storage=" + localStorage.getItem("k")); } catch (e) { say("storage=THROWS " + e.name); }
fetch("/hq/config").then((r) => r.text()).then(() => say("api=OPEN"), () => say("api=blocked"));
</script></body></html>`;
console.log((await mcp("publish", { name: "sandbox-probe", title: "Sandbox probe", html: page })).result.content[0].text);
// npx playwright install chromium, or CHROMIUM=/path/to/chrome for another build
const b = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const p = await b.newPage({ viewport: { width: 1300, height: 900 } });
const errs = []; p.on("pageerror", (e) => errs.push("PAGEERROR " + e.message));
await p.goto(H + "/"); await p.waitForTimeout(2500);
await p.click('button[aria-label="Side panel"]'); await p.click('.ptab:has-text("Page")');
await p.click('.pg-item:has-text("Sandbox probe")'); await p.waitForTimeout(1500);
const frame = p.frames().find((f) => f.url().includes("/hq/pages/sandbox-probe/"));
console.log("frame", frame?.url(), "\n" + (await frame?.locator("#out").textContent()));
console.log((await mcp("edit", { name: "sandbox-probe", edits: [{ old_text: "Probe v1", new_text: "Probe edited" }] })).result.content[0].text);
await p.click('.ptab:has-text("Changes")'); await p.click('.ptab:has-text("Page")'); await p.waitForTimeout(1000);
const versions = await p.locator(".pg-ver option").allTextContents();
console.log("versions", versions);
const vals = await p.locator(".pg-ver option").evaluateAll((os) => os.map((o) => o.value));
await p.selectOption(".pg-ver", vals[vals.length - 1]); await p.waitForTimeout(800); // oldest
console.log("old banner:", await p.locator(".pg-old").textContent());
await p.click(".pg-restore"); await p.waitForTimeout(1000);
console.log("after restore:", (await p.locator(".pg-ver option").allTextContents())[0]);
const f2 = p.frames().find((f) => f.url().includes("/hq/pages/sandbox-probe/"));
console.log("now showing", f2?.url(), await f2?.locator("#h").textContent());
await p.screenshot({ path: new URL("./pages_probe.png", import.meta.url).pathname });
console.log(errs.join("\n") || "no page errors"); await b.close();
