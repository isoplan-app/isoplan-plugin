// Who is Isoplan's app on the made-up computer. The plugin starts one as soon as Codex opens, outside
// everything of Codex's (src/codex/install), and by default that is not to happen: the kit runs its own
// (isoplan-app.ts), which a test can stop and start. So a process that does nothing holds the app's lock
// for the whole test. With `installs`, the plugin's own is left to start, and is stopped as the test ends.

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { killTree } from "../src/install/stop-runner.js";
import { runnerLockPath } from "../src/runner/start.js";
import type { Computer } from "./made-up-computer.js";
import { processesHere } from "./processes.js";
import { sleep } from "./screen.js";

// A lock not written for 90 seconds counts as nobody's.
const REFRESH_MS = 20_000;

/** Keeps the plugin from starting an app of its own; gives back what ends that. */
export function holdRunnersPlace({ claudeDir }: Computer): () => void {
  fs.mkdirSync(path.dirname(runnerLockPath(claudeDir)), { recursive: true });
  const holder = spawn(process.execPath, ["-e", "setInterval(() => {}, 60000)"], { stdio: "ignore", windowsHide: true });
  const write = () => fs.writeFileSync(runnerLockPath(claudeDir), JSON.stringify({ pid: holder.pid, engine: "app" }));
  write();
  const refreshing = setInterval(write, REFRESH_MS);
  return () => {
    clearInterval(refreshing);
    holder.kill();
  };
}

/** Stops the app that the plugin started, and whatever else of Isoplan's is at work for this computer outside Codex. */
export async function stopInstalledApp({ claudeDir }: Computer): Promise<void> {
  // One that Windows was asked to start a moment ago may still come.
  for (let quiet = 0; quiet < 3; await sleep(500)) {
    const ours = processesHere().filter(({ command }) => command.toLowerCase().replaceAll("\\", "/").includes(`${claudeDir.toLowerCase().replaceAll("\\", "/")}/isoplan/`));
    // Its own folder is in the command of each. What they started goes with them; taskkill leaves a stranger whose long gone parent had the same number (tested).
    for (const { pid } of ours) killTree(pid);
    quiet = ours.length ? 0 : quiet + 1;
  }
}
