// Codex's background server, which every window of a home shares unless `--no-daemon` is given: Codex
// starts it itself with the first window, and it goes on after the last. Its folder is made beforehand
// with its updater off, or it would fetch another version of Codex into the home.

import fs from "node:fs";
import path from "node:path";
import type { Computer } from "./made-up-computer.js";
import { runCodex } from "./run-codex.js";

export function prepareBackgroundServer(computer: Computer): void {
  stopBackgroundServer(computer);
  fs.writeFileSync(path.join(computer.codexHome, "app-server-daemon", "settings.json"), JSON.stringify({ remoteControlEnabled: false, updater: { autoUpdateEnabled: false } }));
}

/** Stops it if it runs; Codex makes its folder either way. */
export const stopBackgroundServer = (computer: Computer): string => runCodex(computer, "app-server", "daemon", "stop");
