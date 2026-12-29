// The isoplan:// link handler, which the operating system runs when the floor's Connect Claude Code
// opens a link (connect.ts says what it does; src/install/link-handler.ts registers it):
//
//   node dist/connect.js <isoplan://connect?...>
//
// Install runs it from its copy beside the runner's (<claude dir>/isoplan/runner/app/dist/connect.mjs),
// which outlives plugin updates, with the mod's config.json one folder up as here. Given the link
// as an argument, it starts itself again, hidden and detached, with the link in its environment,
// says so in one line, and returns at once: the floor's set-up message has Claude run it from a shell
// whose command would otherwise wait for the dialog's answer, up to five minutes, and on Windows
// where Script Host is off the link starts node in conhost's console, which has no window, and closes at
// once. (The Mac handler and the Windows launcher pass the link in the environment, already in the
// background.) What it did, and why it didn't, goes to <claude dir>/isoplan/logs/connect.log as well
// as the dialog.
//
// isoplan://profile?code=..., which a person's own profile page opens (isoplan-app#531), connects this
// computer to their Isoplan account instead (profile/connect-profile.ts), and starts the Isoplan app.
//
// isoplan://start-runner, which the web app's "Restart Isoplan on this machine" opens, starts this
// computer's runner instead, as the login item does (src/wake/outside.ts), with no dialog and no
// window, and says in connect.log what it did. A runner already running is left as it is.
//
// /isoplan:connect (commands/connect.md), and the floor's set-up message, run it two more ways, and
// what they print is status.ts's one plain sentence:
//
//   node dist/connect.js --wait <isoplan://connect?...>   starts it as above, then reads connect.log until it says how that ended, for up to WAIT_MS (status.ts)
//   node dist/connect.js --status                         which offices this computer is connected to
//
// The same handler connects a computer for Codex, alone or beside Claude Code: what it says names the
// agents that have the plugin on here (words.ts), and ~/.claude needn't be there.
//
// `--wait` hands the copy it starts a random run id ($ISOPLAN_CONNECT_RUN), which tags each of its
// lines, so only its own lines are read, never another link's.

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Source } from "@isoplan/protocol/session-id";
import { isCodexReady, putInAsConnected } from "../codex/install/as-connected.js";
import { loadConfig } from "../data-layer/config.js";
import { claudePaths } from "../data-layer/identity.js";
import { nodeIo } from "../data-layer/io.js";
import { agentsToName } from "../install/agents-set-up.js";
import { managedDir, pluginDirsOf, pluginsDir } from "../install/state.js";
import { connectProfile } from "../profile/connect-profile.js";
import { accountsOrigin } from "../profile/origin.js";
import { openAppOutsideCaller, startOutsideCaller } from "../runner/start-outside-caller.js";
import { startFromOutside, type FromOutside } from "../wake/outside.js";
import { connect, stopReporting } from "./connect.js";
import { ask, tell } from "./dialog.js";
import { isStartRunnerLink, parseLink } from "./link.js";
import { accountHere, officesHere } from "./offices-here.js";
import { isProfileLink, parseProfileLink } from "./profile-link.js";
import { notAProfileLink, profileResultIn, profileResultOf } from "./profile-status.js";
import { resultSentence, runTag, statusSentence, waitFor, waitForResult } from "./status.js";
import { connectWords } from "./words.js";

const ENV = "ISOPLAN_CONNECT_URL";
const RUN_ENV = "ISOPLAN_CONNECT_RUN";
const run = /^[0-9a-f]{16}$/.test(process.env[RUN_ENV] ?? "") ? process.env[RUN_ENV]! : null;
const here = path.dirname(fileURLToPath(import.meta.url));
const mode = !process.env[ENV] && (process.argv[2] === "--wait" || process.argv[2] === "--status") ? process.argv[2] : null;
const link = process.env[ENV] ?? process.argv[mode ? 3 : 2];
const { dir: claudeDir, json: claudeJson } = claudePaths(process.env, os.homedir());
const logFile = path.join(claudeDir, "isoplan", "logs", "connect.log");
const defaultsPath = path.join(here, "..", "config.json");
const paths = { claudeDir, settings: path.join(claudeDir, "settings.json"), plugins: pluginsDir(claudeDir, process.env), managed: managedDir(process.platform), pluginDirs: pluginDirsOf(process.env) };
const agents = await agentsToName(paths).catch((): Source[] => []);
// Asked of Codex only where it is set up, and only for an office's link: nothing else says what is still to be done.
const ready = link && !isStartRunnerLink(link) && !isProfileLink(link) && agents.includes("codex") && (await isCodexReady(claudeDir).catch(() => false)) ? (["codex"] as const) : [];
const words = connectWords(agents, ready);
const startDetached = (link: string, run?: string) => {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url)], { detached: true, windowsHide: true, stdio: "ignore", env: { ...process.env, [ENV]: link, ...(run && { [RUN_ENV]: run }) } });
  child.unref();
  let running = true;
  child.on("exit", () => (running = false)).on("error", () => (running = false));
  return () => running;
};
const putCodexIn = async () => (agents.includes("codex") ? putInAsConnected(claudeDir).catch((err: unknown) => [`couldn't put Isoplan's hooks in Codex: ${String((err as Error)?.message ?? err)}`]) : []);
// Claude Code's plugin starts the runner again itself, at the next prompt at the latest. Beside another
// agent it is started again here, outside whatever this runs in (--wait may be run by an agent's shell).
const besideAnother = agents.some((agent) => agent !== "claude-code");
const startOutside = () => startFromOutside({ paths, spawn: startOutsideCaller, open: openAppOutsideCaller });
const startAgain = async () => (besideAnother ? [STARTED[await startOutside()]] : []);
const log = (text: string) => {
  void fs
    .mkdir(path.dirname(logFile), { recursive: true })
    .then(() => fs.appendFile(logFile, `${new Date().toISOString()} ${run ? `${runTag(run)} ` : ""}${text}\n`))
    .catch(() => {});
};
// What isoplan://start-runner did, in a sentence.
const STARTED: Record<FromOutside, string> = {
  started: "Started Isoplan on this computer.",
  running: "Isoplan was already running on this computer.",
  "held-off": "Isoplan is holding off on this computer for up to an hour (the office didn't want it, or it kept stopping); see runner.log beside this log.",
  "not-installed": `Isoplan isn't set up on this computer yet: start ${words.anyAgent} once, so the plugin sets itself up.`,
  disabled: "Isoplan's plugin is turned off on this computer, so nothing was started.",
  uninstalling: "Isoplan's plugin was uninstalled, so it is being taken off this computer.",
  off: "Isoplan no longer starts when you log in on this computer.",
};

const start = () => {
  const hidden = (args: string[], cwd: string, env?: Record<string, string>) => spawn(process.execPath, args, { cwd, env, detached: true, stdio: "ignore", windowsHide: true }).on("error", () => {}).unref();
  return startFromOutside({ paths, spawn: hidden });
};

if (link && !mode && isStartRunnerLink(link)) {
  const said = STARTED[await start()];
  log(`isoplan://start-runner: ${said}`);
  process.stdout.write(said + "\n");
} else if (mode === "--status") {
  const config = await loadConfig(nodeIo(), defaultsPath, path.join(claudeDir, "isoplan", "config.json"));
  process.stdout.write(statusSentence(await officesHere(claudeDir, claudeJson, config), words) + "\n");
} else if (mode === "--wait" && link && isProfileLink(link)) {
  const parsed = parseProfileLink(link);
  if (typeof parsed === "string") {
    process.stdout.write(notAProfileLink(parsed) + "\n");
    process.exitCode = 1;
  } else {
    const id = randomBytes(8).toString("hex");
    const alive = startDetached(link, id);
    const result = await waitFor(() => fs.readFile(logFile, "utf8").catch(() => ""), (text) => profileResultOf(text, id), "died" as const, { alive });
    process.stdout.write(profileResultIn(words, result) + "\n");
    if (result !== "connected") process.exitCode = 1;
  }
} else if (mode === "--wait" && link) {
  const parsed = parseLink(link);
  if (typeof parsed === "string") {
    process.stdout.write(`Not connected, because ${parsed}; press ${words.connectButton} on the Isoplan page to try again.\n`);
    process.exitCode = 1;
  } else {
    const id = randomBytes(8).toString("hex");
    const running = startDetached(link, id);
    const result = await waitForResult(() => fs.readFile(logFile, "utf8").catch(() => ""), id, { alive: running });
    process.stdout.write(resultSentence(result, parsed.host, words) + "\n");
    if (result?.kind !== "connected") process.exitCode = 1;
  }
} else if (!process.env[ENV] && link) {
  startDetached(link);
  process.stdout.write(`A window is opening on this computer to connect ${words.agents} to Isoplan: answer it there. Run this only once. What happens is written to ${logFile}.\n`);
} else if (!link) {
  process.stderr.write("usage: node connect.js [--wait] <isoplan://connect?...>, node connect.js isoplan://start-runner, or node connect.js --status\n");
  process.exitCode = 2;
} else {
  try {
    if (isProfileLink(link)) {
      const isUp = async () => ["started", "running"].includes(await (besideAnother ? startOutside() : start()));
      await connectProfile(link, { claudeDir, origin: () => accountsOrigin(nodeIo(), defaultsPath, path.join(claudeDir, "isoplan", "config.json")), machine: os.hostname(), ask: (title, text) => ask(process.platform, title, text), tell: (title, text, problem) => tell(process.platform, title, text, problem), start: isUp, log, words });
    } else await connect(link, {
      claudeDir,
      defaultsPath,
      account: async (person) => {
        const who = await accountHere(claudeJson);
        // Without Claude Code there may be no account and no git name here: the office lists this computer under the name of whoever connected it.
        return who.name || !agents.length || agents.includes("claude-code") ? who : { ...who, name: person };
      },
      machine: os.hostname(),
      ask: (title, text) => ask(process.platform, title, text),
      tell: (title, text, problem) => tell(process.platform, title, text, problem),
      restart: async () => [...(await stopReporting(claudeDir)), ...(await putCodexIn()), ...(await startAgain())],
      log,
      words,
    });
  } catch (err) {
    log(`couldn't connect: ${String((err as Error)?.stack ?? err)}`);
    await tell(process.platform, words.title, `${words.wasnt}: ${String((err as Error)?.message ?? err)}`, true).catch(() => {});
    process.exitCode = 1;
  }
}
