// Download the OpenCode 2 binary the desktop app bundles, for one platform, and check it against opencode.lock.json.
//   node scripts/fetch-opencode.mjs                  this computer's platform
//   node scripts/fetch-opencode.mjs darwin-x64       another one (darwin|linux|windows)-(arm64|x64)
// Puts it in build/opencode/<electron os>-<arch>/ (mac|linux|win, as electron-builder's ${os} names them).
// The lock file pins the version and each tarball's sha512 (from the npm registry); a mismatch stops the build.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const lock = JSON.parse(fs.readFileSync(path.join(here, "..", "opencode.lock.json"), "utf8"));
const target = process.argv[2] || `${{ win32: "windows" }[process.platform] || process.platform}-${process.arch}`;
const entry = lock.targets[target];
if (!entry) throw new Error(`no OpenCode build for ${target} in opencode.lock.json (have: ${Object.keys(lock.targets).join(", ")})`);
const [os_, arch] = target.split("-");
const outDir = path.join(here, "..", "build", "opencode", `${{ darwin: "mac", windows: "win" }[os_] || os_}-${arch}`);
const exe = os_ === "windows" ? "opencode.exe" : "opencode";
const stamp = path.join(outDir, ".version");
if (fs.existsSync(path.join(outDir, exe)) && fs.existsSync(stamp) && fs.readFileSync(stamp, "utf8").trim() === `${lock.version} ${entry.integrity}`) {
  console.log(`OpenCode ${lock.version} for ${target} already in ${outDir}`);
  process.exit(0);
}

console.log(`Downloading OpenCode ${lock.version} for ${target}…`);
const r = await fetch(entry.tarball);
if (!r.ok) throw new Error(`download failed: ${r.status} ${entry.tarball}`);
const buf = Buffer.from(await r.arrayBuffer());
const [algo, want] = entry.integrity.split("-");
const got = crypto.createHash(algo).update(buf).digest("base64");
if (got !== want) throw new Error(`checksum mismatch for ${target}: the download isn't the file opencode.lock.json pins`);

fs.mkdirSync(path.dirname(outDir), { recursive: true });
const tmp = fs.mkdtempSync(path.join(path.dirname(outDir), ".fetch-"));
try {
  fs.writeFileSync(path.join(tmp, "cli.tgz"), buf);
  execFileSync("tar", ["-xzf", "cli.tgz"], { cwd: tmp }); // tar ships with macOS, Linux and Windows 10+
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  fs.copyFileSync(path.join(tmp, "package", "bin", exe), path.join(outDir, exe));
  fs.chmodSync(path.join(outDir, exe), 0o755);
  for (const f of ["LICENSE", "LICENSE.md"]) {
    if (fs.existsSync(path.join(tmp, "package", f))) fs.copyFileSync(path.join(tmp, "package", f), path.join(outDir, "OPENCODE-LICENSE"));
  }
  fs.writeFileSync(stamp, `${lock.version} ${entry.integrity}\n`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`OpenCode ${lock.version} for ${target} -> ${path.join(outDir, exe)}`);
