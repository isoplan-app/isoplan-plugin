// Takes Isoplan out for one coding agent, and off the computer with the last.
//
// What an agent has of its own goes when its plugin does: Claude Code's wake hooks, the auto-update
// the plugin turned on in settings.json and the record of the `claude` binary; another agent's by
// `ownParts`, which its installer gives, with what its hooks told the runner of its sessions. What the
// agents share (the runner and its copy, the desktop app, the pairing, the link handler, the login
// item and everything else under <claude dir>/isoplan) stays while any other agent still has the
// plugin (agents-set-up.ts), and goes with the last one.
//
// The last uninstall takes out everything install and the plugin put in place: the running runner (the
// desktop app, app.ts, when it is the runner, and its folder), the plugin's files under
// <claude dir>/isoplan, and last the hooks, so a stop part way never leaves settings.json naming a
// wake.mjs that has gone. The files a person writes there are kept: config.json, runner.json,
// secret-patterns.json, personal-data-patterns.json, and a claude-binary.json set by hand. Of the
// person's profile (isoplan-app#531) only the key for their Isoplan account goes: the counts and this
// computer's id stay, since a plugin installed again counts on from there and accounts would count
// another id's days twice. While another agent stays, its plugin goes on counting, and the key stays too.
//
// The install script's uninstall leaves wake.json as `{ "disabled": true }`, so Claude Code's plugin,
// if it is still installed, doesn't put the hook back when its data layer next starts; only the
// install script takes that away. It says nothing about any other agent: one of theirs may be set up
// beside it, or later, and it stays through theirs being uninstalled.
//
// No agent runs anything of a plugin's when it is uninstalled, so something else notices: the wake
// hook (src/wake/main.ts), the login item (src/wake/outside.ts) and the runner
// (src/runner/uninstalled-plugins.ts), which run this in the background (uninstallInBackground). That
// asks before each step whether the plugin is still uninstalled, and stops if it was installed again;
// and the hooks stay while a session wrote its files again during the wait, so a later prompt tries
// once more.

import fs from "node:fs/promises";
import path from "node:path";
import type { Source } from "@isoplan/protocol/session-id";
import { agentWords } from "../agent-words.js";
import { agentSessionsDir } from "../data-layer/agent-events/saved-state.js";
import { loadConfig } from "../data-layer/config.js";
import { nodeIo } from "../data-layer/io.js";
import { codexRecordPath } from "../runner/codex-record.js";
import { recordedAppDir } from "../runner/start.js";
import { codexUpdateLockPath, codexUpdateRecordPath } from "../update/codex-update-files.js";
import { alive, holdOff, releaseLock, takeLock } from "../wake/lock.js";
import { readWakeRecord, wakeRecordPath, type WakeRecord } from "../wake/wake.js";
import { agentsWithPluginOn, agentsSetUpPath, agentStates, isHeld, otherAgents, recordAgent, recordInstalledAgain, recordUninstalled, type AgentSetUp, type OtherAgent } from "./agents-set-up.js";
import { ownBinaryRecord } from "./claude-binary-record.js";
import { takeOutWakeHooks, type SettingsPlace } from "./claude-wake-hooks.js";
import { underInstallLock } from "./install-lock.js";
import { unregisterLinkHandler } from "./link-handler.js";
import { unregisterLoginItem, type LoginItemPlace } from "./login-item.js";
import { wakeScriptPath, type LinkHandlerPlace } from "./machine-part.js";
import { connectScriptPath } from "./runner-copy.js";
import type { Place } from "./state.js";
import { stopOurRunner, type StopOptions } from "./stop-runner.js";
import { uninstallLockPath, uninstallLogPath } from "./uninstall-lock.js";
import { readSettings, writeIfChanged, writeSettings, type Json } from "./whole-file.js";

// The runner's state and its pipe's socket folder (pipe/, on macOS and Linux), the machine's pairing credential (pairing.json) and its locks (pairing.lock
// while a pairing is under way, pairing.write.lock while the file is written), and the sessions'
// traces: locks, logs, title files, released-report hashes, the hooks module's marks of the questions
// it waits on (waits/), owner answers waiting for their session (answers/), taken and unsent
// handoffs' briefs and launchers (handoffs/), the hooks module's record of each session's context
// window (windows/), each office's list of repos and pairing lock (offices/),
// the one list and lock a version before #105 kept (approved.json, pairing.lock), the update
// checks' records and locks (src/update), the locks of a link handler's or login item's registration
// that was killed part way (link-handler.lock, login-item.lock) and an install's (install.lock), the launchers and tasks of starts
// outside the floor (starts/), owner messages waiting for their session (messages/), what the hooks modules
// say of a multiplayer session's conversation, without its words (heard/), GitHub repos'
// current names (remote-names.json), the empty folder git runs with as its hooks (no-hooks/),
// the marks that each agent's headless commands were introduced (introduced*.json), what the other coding agents'
// hooks told of their sessions (agent-sessions/), where Codex is (codex.json), and the key of the
// person's profile (profile/account.json).
// Removed before the hooks. clones/, experts/ and the folder runner.json's clonesFolder names are kept.
const WRITTEN = ["runner", "pipe", "pairing.json", "pairing.lock", "pairing.write.lock", "live", "logs", "titles", "released", "waits", "answers", "handoffs", "windows", "offices", "approved.json", "update.json", "update.lock", "codex-update.json", "codex-update.lock", "link-handler.lock", "login-item.lock", "install.lock", "starts", "messages", "heard", "remote-names.json", "no-hooks", "introduced.json", "introduced-codex.json", "agent-sessions", "codex.json", "profile/account.json"];
// What a session's data layer writes as it runs, so may come back during an uninstall.
const SESSION_TRACES = ["live", "titles", "released", "waits", "answers", "windows", "offices", "approved.json", "update.json", "update.lock", "messages", "heard", "introduced.json", "introduced-codex.json"];

/** What an agent other than Claude Code has in its own files, taken out: says what it changed. */
export type OwnParts = Partial<Record<OtherAgent, (setUp: AgentSetUp) => Promise<string[]>>>;

export interface UninstallOptions {
  /** The agent whose plugin goes; Claude Code when it isn't given. */
  agent?: Source;
  /** Takes out what the other agents have in their own files, for each that goes. */
  ownParts?: OwnParts;
  /** For Claude Code: leave wake.json marked `"disabled": true`, so a plugin still installed doesn't put the hook back. */
  optOut?: boolean;
  /** How long to wait, once the runner is stopped and the session locks are gone, for what they end to stop writing (`settleMs`). */
  settleMs?: number;
  /**
   * Asked before each step that removes something: false (the plugin is installed again) stops
   * there. Given, the hooks also stay while a session wrote its files again during the wait.
   */
  confirm?: () => Promise<boolean>;
  runner?: StopOptions;
  /** Where the operating system keeps the link handler, to take it out. */
  linkHandler?: Omit<LinkHandlerPlace, "node">;
  /** Where the operating system keeps the login item, to take it out. */
  loginItem?: Omit<LoginItemPlace, "node">;
}

/** What uninstall changed, and whether it got to the end; one that stopped says why last. */
export interface Uninstalled {
  changes: string[];
  isDone: boolean;
}

// Collects what an uninstall removed.
function removals() {
  const changes: string[] = [];
  const remove = async (file: string) => {
    if (!(await exists(file))) return;
    // Retried, for a file on Windows that a stopping process or a scanner still has open.
    await fs.rm(file, { recursive: true, force: true, maxRetries: 5 });
    if (!changes.includes(`removed ${file}`)) changes.push(`removed ${file}`);
  };
  const stopped = (why: string): Uninstalled => ({ changes: [...changes, why], isDone: false });
  return { changes, remove, stopped };
}

// An agent a newer copy of the plugin recorded, which this one doesn't know, goes by its record's name.
const nameOf = (agent: Source) => (agentWords(agent) as { name: string } | undefined)?.name ?? agent;

const installedAgain = (agent: Source) => `stopped: ${nameOf(agent)} lists the plugin as installed again`;

/** Takes Isoplan out for one agent: its own part alone while another still has the plugin, else everything. */
export async function uninstall(paths: Place & SettingsPlace, options: UninstallOptions = {}): Promise<Uninstalled> {
  const { agent = "claude-code" } = options;
  return (await isUsedByOthers(paths, agent)) ? leave(paths, agent, options) : uninstallAll(paths, agent, options);
}

/** Whether an agent other than `agent` still has the plugin here, so what they share stays. */
export async function isUsedByOthers(place: Place, agent: Source): Promise<boolean> {
  return Object.entries(await agentStates(place)).some(([other, state]) => other !== agent && isHeld(state));
}

const writeRecord = (claudeDir: string, record: WakeRecord) => writeIfChanged(wakeRecordPath(claudeDir), JSON.stringify(record, null, 2) + "\n");

// Marks wake.json so Claude Code's plugin leaves the hook out, keeping where the runner is for the agents that stay.
async function optOutClaude(claudeDir: string, runner?: string | null): Promise<string[]> {
  const record: WakeRecord = { disabled: true, ...(runner && { runner }) };
  return (await writeRecord(claudeDir, record)) ? [`marked the wake hook as uninstalled in ${wakeRecordPath(claudeDir)}, so the plugin won't put it back`] : [];
}

/**
 * Takes out what `agent` alone has, for the agents that stay: they go on with the runner, the pairing
 * and the rest. The runner reads what wake.json says of Claude Code as it goes (recordedState), so it
 * stops reporting its sessions without starting again. Throws when settings.json can't be merged into.
 */
async function leave(paths: Place & SettingsPlace, agent: Source, { optOut = false, confirm, ownParts = {} }: UninstallOptions): Promise<Uninstalled> {
  const { claudeDir } = paths;
  const { changes, remove, stopped } = removals();
  if (confirm && !(await confirm())) return stopped(installedAgain(agent));
  if (agent === "claude-code") {
    // Before update.json, which records it, goes.
    const autoUpdate = await takeOutAutoUpdate(paths);
    if (autoUpdate) changes.push(autoUpdate);
    for (const name of ["update.json", "update.lock"]) await remove(path.join(claudeDir, "isoplan", name));
    const binary = await ownBinaryRecord(claudeDir);
    if (binary.isOurs) await remove(binary.file);
    changes.push(...binary.said);
    // The opt-out goes in before the hooks go, as in uninstallAll; without one the data layer stays
    // recorded until they have, so an uninstall that can't take them out is tried again.
    if (optOut) changes.push(...(await underInstallLock(claudeDir, async () => optOutClaude(claudeDir, (await readWakeRecord(claudeDir)).runner))));
    changes.push(...(await takeOutWakeHooks(paths)));
    if (!optOut) {
      await underInstallLock(claudeDir, async () => {
        const { runner, dataLayer } = await readWakeRecord(claudeDir);
        if (!runner) return remove(wakeRecordPath(claudeDir));
        if (dataLayer && (await writeRecord(claudeDir, { runner }))) changes.push(`took Claude Code's data layer out of ${wakeRecordPath(claudeDir)}`);
      });
    }
  } else {
    const setUp = (await otherAgents(claudeDir))[agent];
    if (setUp) changes.push(...((await ownParts[agent]?.(setUp)) ?? []));
    const told = agentSessionsDir(claudeDir, agent);
    await remove(told);
    await fs.rmdir(path.dirname(told)).catch(() => {}); // unless another agent's are in it
    if (agent === "codex") for (const file of [codexRecordPath, codexUpdateRecordPath, codexUpdateLockPath]) await remove(file(claudeDir));
    if (await underInstallLock(claudeDir, () => recordAgent(claudeDir, agent, null))) changes.push(`took ${nameOf(agent)} out of ${agentsSetUpPath(claudeDir)}`);
  }
  await remove(uninstallLogPath(claudeDir));
  await remove(uninstallLockPath(claudeDir));
  const names = (await agentsWithPluginOn(paths)).map(nameOf).join(" and ");
  changes.push(`kept the runner, the pairing and the rest of what the agents share${names ? `, which ${names} still uses` : ""}`);
  return { changes, isDone: true };
}

/**
 * Takes out everything install and the plugin put in place, in this order: the other agents' own
 * parts; the running runner; under <claude dir>/isoplan the session locks; a wait of `settleMs`; the runner's copy and its records (environment, ledger, lock),
 * the pairing credential, the logs, the title files and the released-report hashes, and
 * claude-binary.json unless it was set by hand; then the wake
 * hooks in settings.json, and wake.mjs and wake.json. What else is in the folder, the files a
 * person writes, is kept, and the folder goes once it is empty. Throws when settings.json can't be
 * merged, with the hooks and wake.mjs still in place and settings.json not written.
 */
async function uninstallAll(paths: Place & SettingsPlace, agent: Source, { optOut = false, settleMs = 0, confirm, runner = {}, linkHandler, loginItem, ownParts = {} }: UninstallOptions): Promise<Uninstalled> {
  const { changes, remove, stopped } = removals();
  const dir = path.dirname(wakeScriptPath(paths.claudeDir));
  const isStillGone = async () => !confirm || ((await confirm()) && !(await isUsedByOthers(paths, agent)));
  const reinstalled = installedAgain(agent);
  // Claude Code's own part, when it was ever set up here: its settings.json isn't read, or made, for another agent's sake.
  const wake = await readWakeRecord(paths.claudeDir);
  const hasClaude = agent === "claude-code" || wake.dataLayer !== null;
  const keepsOptOut = optOut || (agent !== "claude-code" && wake.disabled);

  // It runs wake.mjs, which goes last; one that can't be taken out runs nothing once that has gone. Where
  // Claude Code has no hooks it is what finishes an uninstall that was cut off, so there it goes last too.
  const takeOutLoginItem = async () => {
    if (!loginItem) return;
    const unregistered = unregisterLoginItem({ ...loginItem, claudeDir: paths.claudeDir, script: wakeScriptPath(paths.claudeDir) });
    changes.push(...(await unregistered.catch((err: unknown) => [`couldn't take out the runner's start at login: ${String((err as Error)?.message ?? err)}`])));
  };

  if (!(await isStillGone())) return stopped(reinstalled);
  // First, so one that fails leaves the runner and the login item to try again.
  for (const [other, setUp] of Object.entries(await otherAgents(paths.claudeDir))) changes.push(...((await ownParts[other as OtherAgent]?.(setUp)) ?? []));
  // Read before the runner's folder, which records it, goes.
  const appDir = await recordedAppDir(paths.claudeDir);
  if (await stopOurRunner(paths.claudeDir, runner)) changes.push("stopped the runner, which answered for this machine's sessions");
  // The desktop app (app.ts), stopped with the runner it is, or switched off. Its launcher lets its
  // files go a moment after the app exits, so this tries for a while; an app folder left behind
  // doesn't stop the rest.
  if (appDir && (await exists(appDir))) {
    await fs.rm(appDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }).then(
      () => changes.push(`removed ${appDir}`),
      (err: Error) => changes.push(`couldn't remove the desktop app at ${appDir}: ${err.message}`),
    );
  }
  // Before update.json, which records it, goes.
  const autoUpdate = hasClaude ? await takeOutAutoUpdate(paths) : null;
  if (autoUpdate) changes.push(autoUpdate);
  // Before the copy it runs goes with the runner's. One that can't be taken out runs nothing once that copy has gone.
  if (linkHandler) {
    const unregistered = unregisterLinkHandler({ ...linkHandler, claudeDir: paths.claudeDir, script: connectScriptPath(paths.claudeDir) });
    changes.push(...(await unregistered.catch((err: unknown) => [`couldn't take out the isoplan:// link handler: ${String((err as Error)?.message ?? err)}`])));
  }
  if (hasClaude) await takeOutLoginItem();
  await remove(path.join(dir, "live"));
  if (settleMs) await new Promise((r) => setTimeout(r, settleMs));
  for (const name of WRITTEN) {
    if (!(await isStillGone())) return stopped(reinstalled);
    await remove(path.join(dir, name));
  }
  const binary = await ownBinaryRecord(paths.claudeDir);
  if (binary.isOurs) await remove(binary.file);
  changes.push(...binary.said);
  if (confirm && (await Promise.all(SESSION_TRACES.map((name) => exists(path.join(dir, name))))).includes(true)) {
    return stopped("stopped: a session still running the plugin wrote its files again; the hook stays, to try again on a later prompt");
  }
  if (!(await isStillGone())) return stopped(reinstalled);
  // The opt-out goes in first, so a stop after the hooks have gone still keeps the plugin from
  // putting them back; its data layer then finishes what is left (installWake).
  if (keepsOptOut) changes.push(...(await optOutClaude(paths.claudeDir)));
  if (hasClaude) changes.push(...(await takeOutWakeHooks(paths)));
  if (!hasClaude) await takeOutLoginItem();
  await remove(wakeScriptPath(paths.claudeDir));
  if (!keepsOptOut) await remove(wakeRecordPath(paths.claudeDir));
  await remove(agentsSetUpPath(paths.claudeDir));
  await remove(uninstallLogPath(paths.claudeDir));
  await remove(uninstallLockPath(paths.claudeDir));
  if (await fs.rmdir(dir).then(() => true, () => false)) changes.push(`removed ${dir}`);
  return { changes, isDone: true };
}

// Takes out the `"autoUpdate": true` the update check put on its marketplace's entry in settings.json
// (src/update), only when update.json records that it did and the entry is still exactly as it left
// it. When unsure (the person set it, or changed the entry since), auto-update stays on.
async function takeOutAutoUpdate({ claudeDir, settings }: SettingsPlace): Promise<string | null> {
  let added: unknown;
  try {
    added = (JSON.parse(await fs.readFile(path.join(claudeDir, "isoplan", "update.json"), "utf8")) as { autoUpdateOn?: unknown }).autoUpdateOn;
  } catch {
    return null;
  }
  const { marketplace, entry: left } = (added && typeof added === "object" ? added : {}) as { marketplace?: unknown; entry?: unknown };
  if (typeof marketplace !== "string" || typeof left !== "string") return null;
  const current = await readSettings(settings);
  const known = current.extraKnownMarketplaces as Json | undefined;
  const entry = known && typeof known === "object" ? (known[marketplace] as Json | undefined) : undefined;
  if (!entry || typeof entry !== "object" || entry.autoUpdate !== true || JSON.stringify(entry) !== left) return null;
  delete entry.autoUpdate;
  await writeSettings(settings, current);
  return `took out the auto-update the plugin turned on for the ${marketplace} marketplace in ${settings}`;
}

/** How long a background uninstall waits to read Claude Code's records a second time before it starts. */
export const UNINSTALL_RECHECK_MS = 5000;

/** How long a background uninstall that failed holds off trying again. */
export const UNINSTALL_RETRY_MS = 24 * 3600000;

/**
 * One background uninstall, for what notices that an agent lists the plugin as uninstalled:
 * `uninstall` for each such agent, asking before each step whether it still does. It holds the
 * uninstall's lock throughout, so two never run at once. One that fails (a settings.json that doesn't
 * parse, say) says why in uninstall.log and holds off for UNINSTALL_RETRY_MS, keeping the hooks and
 * wake.mjs; deleting uninstall.json lets the next prompt try at once. One that stops because a session
 * wrote its files again says so there too, and the next prompt tries again; one that stops because the
 * plugin was installed again just ends. It starts only once the agent's records still say
 * uninstalled `recheckMs` after the reading that started it, so a record rewritten during an
 * update never counts.
 */
export async function uninstallInBackground(
  paths: Place & SettingsPlace,
  { settleMs = 0, runner = {}, linkHandler, loginItem, ownParts, now = Date.now, recheckMs = UNINSTALL_RECHECK_MS }: Pick<UninstallOptions, "settleMs" | "runner" | "linkHandler" | "loginItem" | "ownParts"> & { now?: () => number; recheckMs?: number } = {},
): Promise<void> {
  const lock = uninstallLockPath(paths.claudeDir);
  if (!(await takeLock(lock, process.pid, alive, false, now()))) return;
  await new Promise((r) => setTimeout(r, recheckMs));
  const isGone = async (agent: Source) => (await agentStates(paths))[agent] === "uninstalled";
  const log = (text: string) => fs.appendFile(uninstallLogPath(paths.claudeDir), `${new Date(now()).toISOString()} ${text}\n`).catch(() => {});
  let going: Source = "claude-code";
  try {
    for (const agent of Object.keys(await agentStates(paths)) as Source[]) {
      // The last one takes the others' records with it, so each is asked for again.
      if (!(await isGone(agent))) continue;
      going = agent;
      if (agent !== "claude-code") await underInstallLock(paths.claudeDir, () => recordUninstalled(paths.claudeDir, agent));
      const { changes, isDone } = await uninstall(paths, { agent, settleMs, runner, linkHandler, loginItem, ownParts, confirm: () => isGone(agent) });
      if (isDone) continue;
      const why = changes[changes.length - 1]!;
      if (!why.includes("installed again")) await log(why);
    }
    // Where it can't be written now, the runner does it (src/runner/uninstalled-plugins.ts).
    await recordInstalledAgain(paths.claudeDir).catch(() => {});
    await releaseLock(lock, process.pid);
  } catch (err) {
    await log(`couldn't finish uninstalling Isoplan's plugin: ${(err as Error).message}. Trying again in a day, or delete ${lock} to try on the next prompt.`);
    await holdOff(lock, process.pid, now() + UNINSTALL_RETRY_MS, { agent: going });
  }
}

/**
 * How long uninstall waits for a data layer to see its lock has gone: two of its passes
 * (`streamSeconds`, with `defaultsPath` the mod's config.json and the person's config.json over
 * it) and a second. Ten seconds when the config can't be read.
 */
export async function settleMs(claudeDir: string, defaultsPath: string): Promise<number> {
  const config = await loadConfig(nodeIo(), defaultsPath, path.join(claudeDir, "isoplan", "config.json")).catch(() => null);
  return config ? (2 * config.streamSeconds + 1) * 1000 : 10000;
}

const exists = (file: string) => fs.stat(file).then(() => true, () => false);
