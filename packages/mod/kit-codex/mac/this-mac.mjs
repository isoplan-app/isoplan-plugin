// What the result says of this Mac, and of what was tested on it.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import versions from "../tested-with.json" with { type: "json" };

/** What a program prints, or "" when it isn't there or fails. */
const said = (file, ...args) => spawnSync(file, args, { encoding: "utf8", timeout: 30_000, windowsHide: true }).stdout?.trim() ?? "";
const version = (file) => (file && /\d+\.\d+\.\d+\S*/.exec(said(file, "--version"))?.[0]) || "";

/** @param {{ root: string, codex: string, claude: string, repos: { name: string, branch: string, folder: string }[] }} o */
export function thisMac({ root, codex, claude, repos }) {
  const chip = said("sysctl", "-n", "machdep.cpu.brand_string") || os.cpus()[0]?.model || "unknown chip";
  fs.writeFileSync(path.join(root, "t", "case"), "");
  const ignoresCase = fs.existsSync(path.join(root, "t", "CASE"));
  const ownCodex = version(codex);
  return [
    `macOS ${said("sw_vers", "-productVersion")} (${said("sw_vers", "-buildVersion")}), ${chip}, ${os.availableParallelism()} cores, ${Math.round(os.totalmem() / 2 ** 30)} GB, a disk that ${ignoresCase ? "ignores" : "tells apart"} upper and lower case`,
    `Node.js ${process.versions.node} for ${process.arch}, git ${version("git") || said("git", "--version")}`,
    `Codex ${versions.codex}, fetched for this check${ownCodex ? `; this Mac's own, which wasn't used, is ${ownCodex}` : "; this Mac has none of its own"}`,
    `Claude Code ${version(claude) || "isn't installed"}`,
    ...repos.filter(({ folder }) => fs.existsSync(folder)).map(({ name, branch, folder }) => `${name}: ${branch}, at ${said("git", "-C", folder, "log", "-1", "--format=%h of %cs")}`),
  ];
}
