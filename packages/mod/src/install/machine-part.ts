// The computer's part of an install, the same whichever coding agent's plugin it comes from: the
// runner's copy, wake.mjs, which the login item runs, what wake.json and agents-set-up.json say, the
// isoplan:// link handler and the login item. None of it is an agent's own set-up: Claude Code's
// hooks in settings.json are claude-wake-hooks.ts's, put in by installWake (install.ts), and nothing
// here reads or writes that file, so a computer without Claude Code never gets one.
//
// Everything is under <claude dir>/isoplan, also where Claude Code isn't installed, so the agents on
// one computer find the same runner and the same pairing (isoplan-app#489).

import fs from "node:fs/promises";
import path from "node:path";
import type { Source } from "@isoplan/protocol/session-id";
import { agentWords } from "../agent-words.js";
import { readRecordFile } from "../wake/record-file.js";
import { wakeRecordIn, wakeRecordPath, wakeScriptPath, type WakeRecord } from "../wake/wake.js";
import { recordAgent, setUpState, type AgentSetUp, type OtherAgent } from "./agents-set-up.js";
import { underInstallLock } from "./install-lock.js";
import { registerLinkHandler, type LinkHandler } from "./link-handler.js";
import { registerLoginItem, startsAtLogin, unregisterLoginItem, type LoginItemPlace } from "./login-item.js";
import { connectScriptPath, copyRunner, pluginCopy, replaces, runnerAppDir, runnerCopiedFrom, runnerScriptPath } from "./runner-copy.js";
import { heldOffFor, INSTALL_WAIT_MS, uninstallLockPath, uninstallLogPath, waitForUninstall } from "./uninstall-lock.js";
import { writeIfChanged } from "./whole-file.js";

export { wakeScriptPath } from "../wake/wake.js";

/** Where the operating system keeps the link handler: what link-handler.ts needs besides the copy's path. */
export type LinkHandlerPlace = Omit<LinkHandler, "claudeDir" | "script">;

/** Whose install it is, and what is recorded of it: Claude Code's data layer in wake.json, or another agent's entry in agents-set-up.json. */
export type InstalledBy = { agent: "claude-code"; dataLayer: string } | { agent: OtherAgent; setUp: AgentSetUp };

export interface MachineFiles {
  claudeDir: string;
  by: InstalledBy;
  /** The plugin's folder, to copy the runner from; without it only wake.mjs is copied. */
  runnerFrom?: string;
  /** The plugin's dist/wake.js. */
  wakeSource: string;
  waitMs?: number;
}

/**
 * Copies the runner and wake.mjs into place, unless another agent's newer copy of the plugin put them there
 * (runner-copy.ts), and records who installed them. Says what it changed.
 */
export async function putMachineFiles({ claudeDir, by, runnerFrom, wakeSource, waitMs = INSTALL_WAIT_MS }: MachineFiles): Promise<string[]> {
  return underInstallLock(
    claudeDir,
    async () => {
      const changes: string[] = [];
      const script = wakeScriptPath(claudeDir);
      const mine = runnerFrom ? await pluginCopy(by.agent, runnerFrom) : null;
      const isOurs = !mine || replaces(mine, await runnerCopiedFrom(claudeDir));
      if (runnerFrom && mine && isOurs && (await copyRunner(claudeDir, runnerFrom, mine))) changes.push(`copied the runner to ${runnerAppDir(claudeDir)}`);
      // wake.mjs goes with the runner it starts; one that has gone is put back from any copy.
      if ((isOurs || !(await exists(script))) && (await writeIfChanged(script, await fs.readFile(wakeSource, "utf8")))) changes.push(`copied the wake hook to ${script}`);
      const runner = runnerFrom ? runnerScriptPath(claudeDir) : undefined;
      if (by.agent === "claude-code") {
        const record: WakeRecord = { dataLayer: by.dataLayer, ...(runner && { runner }) };
        if (await writeRecord(claudeDir, record)) changes.push(`recorded the data layer at ${by.dataLayer}${runner ? ` and the runner at ${runner}` : ""}`);
        return changes;
      }
      // What wake.json says of Claude Code, its data layer or that it was opted out there, is left as it
      // is; one that can't be read now isn't written over, and the next start tries again.
      const wake = await readRecordFile(wakeRecordPath(claudeDir));
      if (wake.kind === "unreadable") throw wake.err;
      const { dataLayer, disabled } = wakeRecordIn(wake);
      if (runner && (await writeRecord(claudeDir, disabled ? { disabled, runner } : dataLayer ? { dataLayer, runner } : { runner }))) changes.push(`recorded the runner at ${runner}`);
      if (await recordAgent(claudeDir, by.agent, by.setUp)) changes.push(`recorded that Isoplan is set up for ${agentWords(by.agent).name}, whose plugin is in ${by.setUp.plugin}`);
      return changes;
    },
    waitMs,
  );
}

const writeRecord = (claudeDir: string, record: WakeRecord) => writeIfChanged(wakeRecordPath(claudeDir), JSON.stringify(record, null, 2) + "\n");

/** Clears what an uninstall that failed, or whose process has gone, left: its lock and log. `agent`'s plugin is wanted after all; another agent's uninstall that failed still holds off, and its log says why. */
export async function clearFailedUninstall(claudeDir: string, agent: Source): Promise<string[]> {
  const failed = await heldOffFor(claudeDir);
  if (failed && failed !== agent) return [];
  const changes: string[] = [];
  for (const file of [uninstallLogPath(claudeDir), uninstallLockPath(claudeDir)]) {
    if (await fs.rm(file).then(() => true, () => false)) changes.push(`removed ${file}, left by an uninstall that didn't finish`);
  }
  return changes;
}

export interface SystemRegistration {
  claudeDir: string;
  /** The plugin's folder, for the default of `startAtLogin` in its runner.json. */
  runnerFrom: string;
  linkHandler?: LinkHandlerPlace;
  loginItem?: LoginItemPlace;
}

/** Registers the link handler and the login item with the operating system, where each is given its place; says what it changed. The files they run are in place by now. */
export async function registerWithSystem({ claudeDir, runnerFrom, linkHandler, loginItem }: SystemRegistration): Promise<string[]> {
  const changes: string[] = [];
  // A handler that can't be registered leaves connecting to the manual way, and nothing else.
  if (linkHandler) {
    changes.push(...(await registerLinkHandler({ ...linkHandler, claudeDir, script: connectScriptPath(claudeDir) }).catch((err: unknown) => [`couldn't register isoplan:// links: ${String((err as Error)?.message ?? err)}`])));
  }
  // It runs wake.mjs. One that can't be added leaves the runner to start as before.
  if (loginItem) {
    const item = { ...loginItem, claudeDir, script: wakeScriptPath(claudeDir) };
    const on = await startsAtLogin(path.join(runnerFrom, "runner.json"), path.join(claudeDir, "isoplan", "runner.json"));
    changes.push(...(await (on ? registerLoginItem(item) : unregisterLoginItem(item)).catch((err: unknown) => [`couldn't ${on ? "set the runner to start" : "take out the runner's start"} at login: ${String((err as Error)?.message ?? err)}`])));
  }
  return changes;
}

/**
 * The whole install of an agent other than Claude Code, but for what goes in that agent's own files:
 * the computer's part, and the agent's entry in agents-set-up.json. `root` is its copy of the plugin.
 * Says what it changed, [] when it was all there. It does nothing once the agent no longer has the
 * plugin (a session that loaded it before then still runs it), and nothing while an uninstall is
 * still running after `waitMs`: the next start tries again.
 */
export async function installMachinePart({ claudeDir, agent, setUp, root, waitMs = INSTALL_WAIT_MS, linkHandler, loginItem }: { claudeDir: string; agent: OtherAgent; setUp: AgentSetUp; root: string; waitMs?: number; linkHandler?: LinkHandlerPlace; loginItem?: LoginItemPlace }): Promise<string[]> {
  if ((await setUpState(setUp)) === "uninstalled" || !(await waitForUninstall(claudeDir, waitMs))) return [];
  return [
    ...(await putMachineFiles({ claudeDir, by: { agent, setUp }, runnerFrom: root, wakeSource: path.join(root, "dist", "wake.js"), waitMs })),
    ...(await clearFailedUninstall(claudeDir, agent)),
    ...(await registerWithSystem({ claudeDir, runnerFrom: root, linkHandler, loginItem })),
  ];
}

const exists = (file: string) => fs.stat(file).then(() => true, () => false);
