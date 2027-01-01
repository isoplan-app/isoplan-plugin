// Makes a release of the plugin on this branch: `pnpm release-plugin <version>`. Merged to main, it is out, for
// Claude Code, which goes by the version, and for Codex, which gets the copy (codex-release.mjs). Run it again,
// with the same version, when something on the branch changes after it, or main was merged in.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { MANIFEST, PLUGIN, RELEASED, releasedBefore, shipped, versionHere, wrongWithTheRelease } from "./codex-release.mjs";

const root = path.resolve(import.meta.dirname, "..");
const mod = path.join(root, PLUGIN);

function stop(why) {
  console.error(why);
  process.exit(1);
}

const isNewer = (a, b) => a.localeCompare(b, "en", { numeric: true }) > 0;

const version = process.argv[2] ?? "";
if (!/^\d+\.\d+\.\d+$/.test(version)) stop("Say which version it is to be: pnpm release-plugin <version>, such as 1.2.3");
const released = releasedBefore(root) ?? versionHere(root);
if (version === released) stop(`${released} is released already: name a newer version.`);
if (!isNewer(version, released)) stop(`${released} is released, which is newer than ${version}: name a newer version.`);

for (const file of [MANIFEST, ".codex-plugin/plugin.json", "package.json"]) {
  const at = path.join(mod, file);
  fs.writeFileSync(at, fs.readFileSync(at, "utf8").replace(/("version":\s*)"[^"]*"/, `$1"${version}"`));
}
if (spawnSync(process.execPath, ["build.mjs"], { cwd: mod, stdio: "inherit", windowsHide: true }).status !== 0) stop("The plugin couldn't be built, so nothing is released.");

const copy = path.join(root, RELEASED);
fs.rmSync(copy, { recursive: true, force: true });
for (const file of shipped(root)) fs.cpSync(path.join(mod, file), path.join(copy, file));

const wrong = wrongWithTheRelease(root);
if (wrong) stop(wrong);
console.log(`Version ${version} is ready, for Claude Code and for Codex. Commit all of it, and merge it to main: with that it is out.`);
