// Sets Isoplan up for Claude Code on this computer. The plugin's data layer does it whenever it
// starts; the install script (main.ts) does the same without a session.
//
// An install has two parts, since another agent's plugin may share the computer
// (agents-set-up.ts). The computer's (machine-part.ts) is the runner's copy, wake.mjs and the records
// beside it, the isoplan:// link handler and the login item; an install of another agent's puts the
// same in place (installMachinePart). Claude Code's own is the wake hook (src/wake), one command in
// its settings.json on UserPromptSubmit and one on Stop (claude-wake-hooks.ts), and
// claude-binary.json, the `claude` binary the runner's fork runs (claude-binary-record.ts).
//
// The link handler, which the floor's Connect Claude Code opens, and the login item, which starts the
// runner when this person logs in, are registered by an install given `linkHandler` and `loginItem`:
// the install script's and the plugin's. The login item is taken out while `startAtLogin` in
// runner.json is off. Since the plugin's data layer installs as each session starts, a plugin update
// and a change to runner.json reach it at the next session; the item itself also takes itself out
// at login once the setting is off (src/wake/outside.ts), for a person who no longer opens Claude
// Code.
//
// Each file is written whole beside its target and moved over it (whole-file.ts), so neither Claude
// Code nor a running hook reads half of one. Taking it all out again is uninstall.ts's.

import fs from "node:fs/promises";
import { readWakeRecord } from "../wake/wake.js";
import { recordClaudeBinary } from "./claude-binary-record.js";
import { checkWakeHooks, hasWakeHooks, putInWakeHooks, type SettingsPlace } from "./claude-wake-hooks.js";
import type { LoginItemPlace } from "./login-item.js";
import { clearFailedUninstall, putMachineFiles, registerWithSystem, wakeScriptPath, type LinkHandlerPlace } from "./machine-part.js";
import { pluginState, type Place } from "./state.js";
import { isUsedByOthers } from "./uninstall.js";
import { INSTALL_WAIT_MS, uninstallLockPath, uninstallLogPath, waitForUninstall } from "./uninstall-lock.js";

export { recordedState } from "./agents-set-up.js";
export { nodeScriptOf, WAKE_EVENTS, wakeCommand } from "./claude-wake-hooks.js";
export { wakeScriptPath, type LinkHandlerPlace } from "./machine-part.js";
export { connectScriptPath, copiedAs, RUNNER_FILES, runnerAppDir } from "./runner-copy.js";
export { killTree, processCommand, stopOurRunner, type StopOptions } from "./stop-runner.js";
export { settleMs, uninstall, UNINSTALL_RECHECK_MS, UNINSTALL_RETRY_MS, uninstallInBackground, type Uninstalled, type UninstallOptions } from "./uninstall.js";
export { INSTALL_WAIT_MS, isUninstalling, uninstallLockPath, uninstallLogPath } from "./uninstall-lock.js";
export { readSettings, writeSettings } from "./whole-file.js";

/** Claude Code's config folder, which gets isoplan/wake.mjs and isoplan/wake.json, the settings.json the hooks go in, and where its plugin records are. */
export interface Paths extends Place, SettingsPlace {
  claudeDir: string;
}

/** The data layer wake.json names, or null when there is none (never installed, or uninstalled). */
export const recordedDataLayer = async (claudeDir: string): Promise<string | null> => (await readWakeRecord(claudeDir)).dataLayer;

/**
 * Copies `wakeSource` (dist/wake.js) into place, records `dataLayer`, and adds or updates the hooks.
 * With `runnerFrom` (the plugin's folder) it copies the runner too, and records the copy.
 * Returns what it changed, [] when it was all there. Throws when settings.json can't be merged.
 * With `auto` (the plugin's data layer) it does nothing once the hook has been uninstalled, but
 * finish what that uninstall left (a wake.mjs no hook names), or once Claude Code lists the plugin
 * `dataLayer` belongs to as uninstalled: a session that loaded it before then still runs it.
 *
 * A background uninstall that is running is waited for, up to `waitMs`; one still running then
 * leaves the plugin's data layer doing nothing (its next start tries again), and the install
 * script failing. An uninstall that failed, or whose process has gone, leaves its lock and log,
 * which go now, since the plugin is wanted after all.
 */
export async function installWake(
  paths: Paths,
  dataLayer: string,
  wakeSource: string,
  {
    auto = false,
    runnerFrom,
    findClaude,
    waitMs = INSTALL_WAIT_MS,
    linkHandler,
    loginItem,
  }: { auto?: boolean; runnerFrom?: string; findClaude?: () => Promise<string | null>; waitMs?: number; linkHandler?: LinkHandlerPlace; loginItem?: LoginItemPlace } = {},
): Promise<string[]> {
  const { claudeDir } = paths;
  if (auto && (await readWakeRecord(claudeDir)).disabled) return finishOptOut(paths);
  if (auto && (await pluginState(paths, dataLayer)) === "uninstalled") return [];
  if (!(await waitForUninstall(claudeDir, waitMs))) {
    if (auto) return [];
    throw new Error(`an uninstall is running (${uninstallLockPath(claudeDir)}); try again once it is done`);
  }
  await checkWakeHooks(paths);
  return [
    // The script and its record go first, so the hooks never name a script that isn't there.
    ...(await putMachineFiles({ claudeDir, by: { agent: "claude-code", dataLayer }, runnerFrom, wakeSource, waitMs })),
    ...(await recordClaudeBinary(claudeDir, findClaude)),
    ...(await clearFailedUninstall(claudeDir, "claude-code")),
    ...(runnerFrom ? await registerWithSystem({ claudeDir, runnerFrom, linkHandler, loginItem }) : []),
    ...(await putInWakeHooks(paths)),
  ];
}

// After an uninstall that leaves the opt-out, what it left: a wake.mjs no hook names, and its lock
// and log. While another agent uses the computer's part, wake.mjs is that agent's too, and stays.
async function finishOptOut(paths: Paths): Promise<string[]> {
  const { claudeDir } = paths;
  if ((await hasWakeHooks(paths)) || !(await waitForUninstall(claudeDir, 0))) return [];
  const changes: string[] = [];
  const left = (await isUsedByOthers(paths, "claude-code")) ? [] : [wakeScriptPath(claudeDir)];
  for (const file of [...left, uninstallLogPath(claudeDir), uninstallLockPath(claudeDir)]) {
    if (await fs.rm(file).then(() => true, () => false)) changes.push(`removed ${file}, left by an uninstall`);
  }
  return changes;
}
