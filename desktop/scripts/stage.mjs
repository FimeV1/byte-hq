// Copy what the app runs into build/hq: HQ's server files, the built UI, the plugin, the model instructions, and
// HQ's one runtime package (web-push). The repo root must have run `npm install` (this builds the UI with it).
//   node scripts/stage.mjs
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const desktop = path.join(here, "..");
const root = path.join(desktop, "..");
const out = path.join(desktop, "build", "hq");
const rootPkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const npm = process.platform === "win32" ? "npm.cmd" : "npm";

// The app's version is HQ's version.
const deskPkgPath = path.join(desktop, "package.json");
const deskPkg = JSON.parse(fs.readFileSync(deskPkgPath, "utf8"));
if (deskPkg.version !== rootPkg.version) {
  deskPkg.version = rootPkg.version;
  fs.writeFileSync(deskPkgPath, JSON.stringify(deskPkg, null, 2) + "\n");
  console.log(`desktop version set to ${rootPkg.version}`);
}

console.log("Building HQ's UI…");
execSync(`${npm} run build`, { cwd: root, stdio: "inherit", shell: true });

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const copy = (rel) => fs.cpSync(path.join(root, rel), path.join(out, rel), { recursive: true });
// Every server module (not the terminal setup), the UI, and what the servers read at run time.
for (const f of fs.readdirSync(root)) if (f.endsWith(".mjs") && f !== "setup.mjs") copy(f);
// Plain .mjs in src/ is shared by the UI and the server (auto.mjs imports src/reviewGate.mjs); .ts there is UI only.
fs.mkdirSync(path.join(out, "src"));
for (const f of fs.readdirSync(path.join(root, "src"))) if (f.endsWith(".mjs")) copy(path.join("src", f));
for (const rel of ["dist", "review-checklists.md", "plugins", "models", "LICENSE", "README.md", "CONFIG.md"]) copy(rel);
fs.rmSync(path.join(out, "plugins", "hq-guard", "test.mjs"), { force: true });

const deps = { "web-push": rootPkg.dependencies["web-push"] };
fs.writeFileSync(path.join(out, "package.json"), JSON.stringify({ name: "hq-runtime", private: true, version: rootPkg.version, type: "module", dependencies: deps }, null, 2) + "\n");
console.log("Installing HQ's runtime package…");
execSync(`${npm} install --omit=dev --no-audit --no-fund --no-package-lock`, { cwd: out, stdio: "inherit", shell: true });
// electron-builder never copies a folder called node_modules into the app's resources, so the packages go in
// vendor/ and the app points Node at it (NODE_PATH in main.mjs). npm installs them flat; a nested node_modules
// would be dropped, so refuse one.
const nested = fs.readdirSync(path.join(out, "node_modules"), { recursive: true }).filter((f) => /[\\/]node_modules$/.test(String(f)));
if (nested.length) throw new Error(`nested node_modules would be left out of the app: ${nested.join(", ")}`);
fs.renameSync(path.join(out, "node_modules"), path.join(out, "vendor"));
console.log(`Staged HQ ${rootPkg.version} in ${out}`);
