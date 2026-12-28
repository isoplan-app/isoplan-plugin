// The counter's one-shot program (isoplan-app#531), which the Isoplan app starts now and then, hidden:
//
//   node dist/count-usage.js [--folder <folder>] [--within <ms>]
//
// It counts this computer's Claude Code and Codex sessions into `<claude dir>/isoplan/profile`, or
// the folder named, and ends: 0 once counted, or when another count is running, the person turned
// counting off (`countUsage` in config.json) or deleted their profile, 1 when it couldn't, or not all
// of it `--within` the time it was given, from its start: then the next one goes on from there. It
// sends nothing anywhere. It runs at a low priority, since nobody waits for it.

import { realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { claudePaths } from "../data-layer/claude-paths.js";
import { loadSettings, type Config } from "../data-layer/config.js";
import { nodeIo } from "../data-layer/io.js";
import { countingStopped } from "../profile/counting.js";
import { claudeCodeReader } from "./claude/reader.js";
import { readCodexUsage } from "./codex/reader.js";
import { codexDaysOfDefaultFolder, leavingOut } from "./codex/whose-codex.js";
import { countUsage } from "./count.js";
import { loadModelNames } from "./model-names.js";

/** Where the totals and the history are kept. */
export const profileFolder = (claudeDir: string) => path.join(claudeDir, "isoplan", "profile");

/** Counts once with the mod's settings in `appDir` and the person's own over them. */
export async function countHere({ appDir, claudeDir, home, folder, log, outOfTime }: { appDir: string; claudeDir: string; home: string; folder: string; log: (line: string) => void; outOfTime?: () => boolean }): Promise<Awaited<ReturnType<typeof countUsage>> | "off"> {
  const own = path.join(claudeDir, "isoplan");
  const config = await loadSettings<Config>(nodeIo({ run: null }), path.join(appDir, "config.json"), path.join(own, "config.json"));
  if (!config.countUsage) return "off";
  const stopped = () => countingStopped(folder);
  if (await stopped()) return "stopped";
  const names = await loadModelNames(path.join(appDir, "usage-model-names.json"), path.join(own, "usage-model-names.json"), log);
  const codexThere = await codexDaysOfDefaultFolder(claudeDir, home);
  const readers = {
    "claude-code": claudeCodeReader({ claudeDir, home, names, touchedTools: config.touchedTools, shellTools: config.shellTools }),
    ...(codexThere !== "all" && { codex: leavingOut(codexThere, readCodexUsage) }),
  };
  return countUsage({ folder, readers, names, log, stopped, ...(outOfTime && { outOfTime }) });
}

// Run as dist/count-usage.js, it counts; imported (its tests), it does nothing.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(path.resolve(process.argv[1]))).href) {
  try {
    os.setPriority(os.constants.priority.PRIORITY_LOW);
  } catch {
    // Not allowed here: it counts at the usual priority.
  }
  const home = os.homedir();
  const claudeDir = path.resolve(claudePaths(process.env, home).dir);
  const given = (name: string) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);
  const named = given("--folder");
  const folder = named ? path.resolve(named) : profileFolder(claudeDir);
  const within = Number(given("--within")) || Infinity;
  const log = (line: string) => void process.stderr.write(`${line}\n`);
  try {
    const how = await countHere({ appDir: path.join(path.dirname(fileURLToPath(import.meta.url)), ".."), claudeDir, home, folder, log, outOfTime: () => performance.now() > within });
    if (how === "cut-short") {
      log("couldn't count everything in the time it has; the next count goes on from there");
      process.exitCode = 1;
    }
  } catch (err) {
    log(`couldn't count: ${(err as NodeJS.ErrnoException).code ?? (err as Error).name}`);
    process.exitCode = 1;
  }
}
