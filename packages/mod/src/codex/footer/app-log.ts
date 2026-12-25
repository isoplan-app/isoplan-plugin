// Where the log of Isoplan's app on this computer is, as a person can open it: the footer names it
// wherever the log is what says why.

import os from "node:os";
import path from "node:path";
import { claudePaths } from "../../data-layer/claude-paths.js";

export function appLogFile(env: Record<string, string | undefined> = process.env, home = os.homedir()): string {
  const file = path.join(claudePaths(env, home).dir, "isoplan", "logs", "runner.log");
  const inHome = path.relative(home, file);
  return inHome.startsWith("..") || path.isAbsolute(inHome) ? file : `~/${inHome.replaceAll("\\", "/")}`;
}
