// /isoplan:repos's script (commands/repos.md):
//
//   node dist/repos.js
//
// Asks every office the session reports to now which repos it takes (repos.ts), and prints one
// sentence per office on whether it takes the session's repo. The folder is the one the session's
// data layer reports as, from its lock (<claude dir>/isoplan/live/<$CLAUDE_CODE_SESSION_ID>.json),
// else $CLAUDE_PROJECT_DIR, else this process's; its projects are worked out with the data layer's
// own candidatesOf (data-layer/home.ts). What goes wrong is written to <claude dir>/isoplan/logs/repos.log.

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../data-layer/config.js";
import { claudePaths } from "../data-layer/identity.js";
import { nodeIo } from "../data-layer/io.js";
import { sessionFolder } from "../session-folder.js";
import { checkReposHere } from "./check-here.js";
import { NO_OFFICE } from "./repos.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const { dir: claudeDir, json: claudeJson } = claudePaths(process.env, os.homedir());
const logFile = path.join(claudeDir, "isoplan", "logs", "repos.log");
const log = (text: string) => {
  void fs
    .mkdir(path.dirname(logFile), { recursive: true })
    .then(() => fs.appendFile(logFile, `${new Date().toISOString()} ${text}\n`))
    .catch(() => {});
};

const lines = await checkReposHere({
  claudeDir,
  claudeJson,
  folder: await sessionFolder(claudeDir),
  config: () => loadConfig(nodeIo(), path.join(here, "..", "config.json"), path.join(claudeDir, "isoplan", "config.json")),
  log,
});
process.stdout.write((lines ?? [NO_OFFICE]).join("\n") + "\n");
