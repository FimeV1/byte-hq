// Pin another OpenCode version for the app: writes opencode.lock.json with each platform's tarball and sha512 from
// the npm registry. Test it first (README › Updating OpenCode), then commit the lock file.
//   node scripts/lock-opencode.mjs 2.4.4
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const version = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(version || "")) throw new Error("usage: node scripts/lock-opencode.mjs <version, e.g. 2.4.4>");
const targets = ["darwin-arm64", "darwin-x64", "linux-x64", "linux-arm64", "windows-x64"];
const lock = { version, targets: {} };
for (const t of targets) {
  const r = await fetch(`https://registry.npmjs.org/@opencode%2fcli-${t}/${version}`);
  if (!r.ok) throw new Error(`OpenCode ${version} isn't published for ${t} (${r.status})`);
  const d = await r.json();
  lock.targets[t] = { tarball: d.dist.tarball, integrity: d.dist.integrity };
}
const file = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "opencode.lock.json");
fs.writeFileSync(file, JSON.stringify(lock, null, 2) + "\n");
console.log(`Pinned OpenCode ${version} for ${targets.join(", ")}`);
