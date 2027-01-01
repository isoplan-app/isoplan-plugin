// The hooks module's end of the runner's pipe (client.ts), which it spawns for its session:
//
//   node dist/pipe.js --session <session id> --cwd <the session's folder> [--since <ms>] [--messages] [--ends-turns]
//
// As it starts, unless a newer version of the plugin is on disk, it puts this version's wake hook
// and the runner's copy in place and starts the runner (startMachine), as the plugin's data layer
// did, so a session that loads a new version brings the machine's runner up to it, and, in the
// background, the desktop app this version names (src/install/app.ts). With no office set up on this
// computer, it says so and waits for one before anything else (office-wait.ts). Meanwhile it asks the runner
// for the session's notices (notices.ts, isoplan-app#469), and passes the answer on unless the runner
// has already sent them with its hello, after the band's remind-me-later choices from config.json. Then it relays
// the runner's lines for the session to stdout. Claude Code ends it with the session; as a backstop
// it also ends when stdout breaks or its parent process has gone (on POSIX an orphan is re-parented,
// so a changed ppid means gone even if the old pid is reused).

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { DataLayerLine } from "../lines.js";
import { loadConfig, officesOf } from "../data-layer/config.js";
import { claudePaths } from "../data-layer/identity.js";
import { nodeIo } from "../data-layer/io.js";
import { sessionLog } from "../data-layer/report-session.js";
import { otherAgents } from "../install/agents-set-up.js";
import { appComputer, spawnHidden, startMachine, systemPlaces } from "../install/machine-start.js";
import { managedDir, newestDataLayer, pluginDirsOf, pluginsDir, type Place } from "../install/state.js";
import { profileDir } from "../profile/folder.js";
import { accountsOrigin } from "../profile/origin.js";
import { startRunner } from "../runner/start.js";
import { checkForUpdatesWithoutOffice } from "../update/check-without-office.js";
import { watchPluginVersions } from "../update/plugin-versions.js";
import { alive } from "../wake/lock.js";
import { readWakeRecord } from "../wake/wake.js";
import { relay } from "./client.js";
import { askNotices } from "./notices.js";
import { waitForOffice } from "./office-wait.js";
import { readPipeInfo, sessionEnv } from "./pipe.js";
import { watchProfileOffer } from "./profile-offer.js";

// How often it checks that its parent is still there.
const PARENT_CHECK_MS = 5000;

const value = (argv: string[], flag: string) => {
  const i = argv.indexOf(flag);
  return i >= 0 && argv[i + 1] && !argv[i + 1]!.startsWith("--") ? argv[i + 1]! : null;
};

/** Runs the pipe's end for the session the arguments name; `appDir` is the plugin's folder. */
export async function pipeMain(argv: string[], appDir: string): Promise<number> {
  const session = value(argv, "--session");
  const cwd = value(argv, "--cwd");
  if (!session || !cwd) {
    process.stderr.write("usage: node pipe.js --session <id> --cwd <dir> [--since <ms>] [--messages] [--ends-turns]\n");
    return 2;
  }
  const { dir: claudeDir } = claudePaths(process.env, os.homedir());
  const parent = process.ppid;
  let isOut = true;
  process.stdout.on("error", () => (isOut = false));
  let noticed = false; // the runner sent the session's notices with its hello, or newer handovers since
  const out = (line: DataLayerLine) => {
    if (line.type === "notices" || line.type === "handovers-waiting") noticed = true;
    if (isOut) process.stdout.write(JSON.stringify(line) + "\n");
  };
  const goOn = () => isOut && process.ppid === parent && alive(parent);
  setInterval(() => goOn() || process.exit(0), PARENT_CHECK_MS).unref();

  const here = path.join(appDir, "dist");
  const place: Place = { claudeDir, plugins: pluginsDir(claudeDir, process.env), managed: managedDir(process.platform), pluginDirs: pluginDirsOf(process.env) };
  // dist/data-layer.js names the plugin's copy, as Claude Code's records and the wake hook know it (state.ts).
  const self = path.join(here, "data-layer.js");
  // For the status line, with an office or with none.
  watchPluginVersions({ plugins: place.plugins, self, cwd, changed: (versions) => out({ type: "plugin-versions", ...versions }) });
  // An outdated copy installs nothing, so it never hands the wake hook and the runner back to older code.
  const outdated = (await newestDataLayer(place.plugins, self, cwd).catch(() => self)) !== self;
  // The desktop app installs in the background while the session runs (startMachine's `app`).
  const started = outdated ? Promise.resolve(null) : startMachine({ place, here, spawn: spawnHidden, log: (text) => out({ type: "log", text }), ...systemPlaces(), app: appComputer() }).started;

  // Once Claude Code was opted out of Isoplan (src/wake/wake.ts), its sessions find no runner, as where none is
  // installed, though another agent's plugin may keep one here.
  const isOptedOut = async () => (await readWakeRecord(claudeDir)).disabled;
  const readInfo = async (dir: string) => ((await isOptedOut()) ? null : readPipeInfo(dir));

  const io = nodeIo();
  const config = () => loadConfig(io, path.join(appDir, "config.json"), path.join(claudeDir, "isoplan", "config.json"));
  const retryMs = async () => (await config()).runnerRetrySeconds * 1000;
  // The offer to make a profile, with an office or with none, and the update check a session with no office wouldn't get.
  // While Claude Code is opted out beside another agent, what is counted here is that one's, whose Isoplan goes on.
  const isCountedForAnother = async () => (await isOptedOut()) && Object.keys(await otherAgents(claudeDir)).length > 0;
  const offerSettings = async () => ({ ...(await config()), ...((await isCountedForAnother()) && { countUsage: false }) });
  watchProfileOffer({ folder: profileDir(claudeDir), session, settings: offerSettings, url: async () => `${await accountsOrigin(io, path.join(appDir, "config.json"), path.join(claudeDir, "isoplan", "config.json"))}/profile`, out });
  const stopChecking = outdated || officesOf(await config()).length > 0 ? () => {} : checkForUpdatesWithoutOffice({ place, self, cwd, hours: async () => (await config()).updateCheckHours, log: (text) => out({ type: "log", text }) });
  if (!(await waitForOffice({ hasOffice: async () => officesOf(await config()).length > 0, out, goOn, retryMs }))) return 0;
  stopChecking();
  // The empty notices said while waiting aren't the runner's: its answer still goes on.
  noticed = false;
  void config()
    // The band's remind-me-later choices go first, so they are known by the time the band shows a handover.
    .then((c) => (out({ type: "remind-later-choices", minutes: c.remindLaterMinutes, tomorrowHour: c.remindLaterTomorrowHour }), c))
    .then((c) => askNotices({ claudeDir, session, cwd, started, readInfo, waitMs: c.noticesWaitSeconds * 1000, retryMs: c.runnerRetrySeconds * 1000, out: (line) => noticed || out(line) }))
    .then((how) => {
      if (how === "answered") return;
      // A runner from before notices never sends them: the band shows none rather than wait for them.
      if (how === "unanswered" && !noticed) out({ type: "notices", notices: [] });
      out({ type: "log", text: how === "unanswered" ? "the runner doesn't give a session's notices yet" : "the runner didn't answer for the session's notices in time; they come once it does" });
    })
    .catch((err: unknown) => out({ type: "log", text: `couldn't ask for the session's notices: ${String((err as Error)?.message ?? err)}` }));
  await started;

  const version = await fs
    .readFile(path.join(appDir, ".claude-plugin", "plugin.json"), "utf8")
    .then((text) => String((JSON.parse(text) as { version?: unknown }).version ?? "0.0.0"))
    .catch(() => "0.0.0");
  const said = sessionLog(claudeDir, session);
  await relay({
    claudeDir,
    // The session's own plugin folders and update switches go with it: the runner's environment isn't the session's.
    hello: { session, cwd, since: Number(value(argv, "--since")) || Date.now(), messages: argv.includes("--messages"), endsTurns: argv.includes("--ends-turns"), experts: true, rejections: true, multiplayer: true, agreesOnConflicts: true, root: appDir, version, env: sessionEnv(process.env) },
    out,
    goOn,
    startRunner: async () => ((await isOptedOut()) ? "not-installed" : startRunner({ claudeDir, spawn: spawnHidden })),
    readInfo,
    say: said.say,
    retryMs,
  });
  await said.flushed();
  return 0;
}

/** Runs it as the process's whole job, from a script one folder below the plugin's folder. */
export async function runPipe(scriptUrl: string): Promise<void> {
  const crash = (err: unknown): never => {
    process.stderr.write(`${String((err as Error)?.stack ?? err)}\n`);
    process.exit(1);
  };
  process.on("uncaughtException", crash).on("unhandledRejection", crash);
  process.exitCode = await pipeMain(process.argv.slice(2), path.join(path.dirname(fileURLToPath(scriptUrl)), "..")).catch(crash);
  process.exit();
}
