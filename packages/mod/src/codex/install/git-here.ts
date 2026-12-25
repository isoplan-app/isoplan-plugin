// Whether this computer has git, which everything Isoplan does with a repo needs. It is looked for on the
// PATH and not run: a Mac has a /usr/bin/git before git is installed, and running that opens a window
// that offers to install it.

import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

const isFile = (file: string) => fs.stat(file).then((st) => st.isFile(), () => false);
const hasAppleTools = () => new Promise<boolean>((resolve) => execFile("/usr/bin/xcode-select", ["-p"], { windowsHide: true, timeout: 5000 }, (err) => resolve(!err)));

export async function hasGit({ platform = process.platform, PATH = process.env.PATH ?? process.env.Path ?? "", hasTools = hasAppleTools } = {}): Promise<boolean> {
  const { join, delimiter } = platform === "win32" ? path.win32 : path.posix;
  for (const dir of PATH.split(delimiter)) {
    if (!dir || !(await isFile(join(dir, platform === "win32" ? "git.exe" : "git")))) continue;
    if (platform !== "darwin" || dir.replace(/\/+$/, "") !== "/usr/bin" || (await hasTools())) return true;
  }
  return false;
}

export const NO_GIT = "Isoplan needs git, and Codex can't find it on this computer: install it from https://git-scm.com/downloads, then close Codex and open it again.";
