// What people get of the plugin in Codex: released-for-codex/, a copy of packages/mod as it was at the last
// release, committed on main. Codex installs what its marketplace names at the newest commit of main,
// whatever version that has, and never looks at the version as Claude Code does. So it has a marketplace
// file of its own, .agents/plugins/marketplace.json, which it takes before Claude Code's, and that names
// the copy: a merge that is no release changes nothing in it. release-plugin.mjs writes it.
//
// Not the repo at a tag or a branch that moves at a release, which such a file may name too: Codex looks
// there only when main has a new commit. One that looked between the merge and the tag kept the old version
// until the next merge (tried with Codex 0.178.0 and 0.180.0). It would also have to reach github.com where
// the person's own marketplace is a mirror. With the copy the merge is the release, and git keeps it once.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export const PLUGIN = "packages/mod";
export const RELEASED = "released-for-codex";
export const MANIFEST = ".claude-plugin/plugin.json";

/** What is in packages/mod for those who make the plugin, and isn't in the copy. */
export const FOR_ITS_MAKERS = ["src", "kit", "kit-codex", "node_modules", "build.mjs", "build-codex-skills.mjs", "tsconfig.json", "vitest.config.ts"];

const git = (root, ...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 2 ** 26 });
const lines = (text) => text.split(/[\0\n]/).filter(Boolean);
/** The files in `folder` that a commit of all there is would have, by their path from there. */
const files = (root, folder) =>
  lines(git(root, "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", folder))
    .filter((file) => fs.existsSync(path.join(root, file)))
    .map((file) => file.slice(folder.length + 1));

/** The files of the plugin that people get. */
export const shipped = (root) => files(root, PLUGIN).filter((file) => !FOR_ITS_MAKERS.includes(file.split("/")[0]));

const versionIn = (text) => JSON.parse(text).version;
export const versionHere = (root) => versionIn(fs.readFileSync(path.join(root, PLUGIN, MANIFEST), "utf8"));

/** The commit of main that this branch goes on from; null where git doesn't know main. */
function base(root) {
  try {
    return git(root, "merge-base", "HEAD", "origin/main").trim();
  } catch {
    return null;
  }
}

/** The version that was released when this branch left main; null where that can't be told. */
export function releasedBefore(root) {
  const from = base(root);
  return from && versionIn(git(root, "show", `${from}:${PLUGIN}/${MANIFEST}`));
}

/** The files in which the copy isn't the plugin as it is here. */
export function differing(root) {
  // On Windows git may write the one with other line ends than the other.
  const read = (folder, file) => fs.readFileSync(path.join(root, folder, file), "latin1").replaceAll("\r\n", "\n");
  const [plugin, copy] = [new Set(shipped(root)), new Set(files(root, RELEASED))];
  return [...new Set([...plugin, ...copy])].filter((file) => !plugin.has(file) || !copy.has(file) || read(PLUGIN, file) !== read(RELEASED, file)).sort();
}

const some = (list) => list.slice(0, 5).join(", ") + (list.length > 5 ? ` and ${list.length - 5} more` : "");

/** Why this branch, merged to main, would give people in Codex something else than people in Claude Code; null when it wouldn't. */
export function wrongWithTheRelease(root) {
  const version = versionHere(root);
  const from = base(root);
  if (from && releasedBefore(root) === version) {
    const changed = lines(git(root, "diff", "--name-only", "-z", from, "--", RELEASED) + git(root, "ls-files", "-z", "--others", "--exclude-standard", "--", RELEASED));
    return changed.length ? `Version ${version} is released already, and this branch changes what people in Codex have of it: ${some(changed)}. Only a release does that (README, Release). Put it back: git checkout ${from.slice(0, 9)} -- ${RELEASED}` : null;
  }
  const other = differing(root);
  return other.length ? `Version ${version} isn't in ${RELEASED}/ as it is in ${PLUGIN}/, so people in Codex wouldn't get it: ${some(other)}. Run: pnpm release-plugin ${version}` : null;
}
