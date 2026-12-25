// Which coding agents Isoplan is set up for on this computer, and whether each still has the plugin.
// A computer has one runner, one pairing and one folder of Isoplan's, whichever agents use it, so
// what they share stays while any of them has the plugin, and goes with the last (uninstall.ts).
//
// Claude Code's part is told from wake.json, which names its data layer, and from Claude Code's own
// records (state.ts); where wake.json names none, its wake hooks in settings.json still say that
// Isoplan is set up there. Every other agent has an entry in agents-set-up.json, which its install writes:
// the agent's own config folder, and the folder that is there for as long as the agent has the
// plugin. Codex keeps a plugin in <CODEX_HOME>/plugins/cache/<marketplace>/<plugin>/<version>:
// `codex plugin remove` takes the plugin's folder away and leaves the marketplace's (run on 0.180.0),
// and an update moves versions about inside it. An update can also have the folder gone for a
// moment, so whoever acts on "uninstalled" looks again a few seconds later (uninstallInBackground).
// Turned off in Codex the folder stays, and Codex's config.toml says so (codex-plugin-switch.ts).
//
// A person may have more than one CODEX_HOME, for work and their own say, each with plugins of its own.
// The entry names the one that opened last; codex-files.json (src/codex/install/files-record.ts) has
// them all, and Codex has the plugin for as long as one of them does.
//
// As for Claude Code, unknown never counts as uninstalled, since an uninstall removes everything: a
// folder that can't be looked at, or one on a drive that may be away (folder-gone.ts), is taken as still
// installed, and so is every agent that a record which can't be read may name.
//
// A CODEX_HOME that isn't there any more, with its project say, was deleted, or moved or renamed and is
// as it was: "gone". It starts no uninstall and holds none up, and the runner doesn't run for it.
//
// That the plugin was uninstalled is told from what isn't there, and an uninstall takes more away as it
// goes, as may the person. So it is written down before anything is taken out (recordUninstalled), and one
// that was cut off is known by that. Once the plugin is there again that is taken back
// (recordInstalledAgain), or a rename long after would count as the uninstall it was once in.
//
// Kept free of zod so the wake hook starts fast.

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SOURCES, type Source } from "@isoplan/protocol/session-id";
import { codexHomeOf } from "../codex/codex-home.js";
import { codexFilesPath, codexHomesIn } from "../codex/install/files-record.js";
import { isUnknown, readRecordFile } from "../wake/record-file.js";
import { wakeRecordIn, wakeRecordPath } from "../wake/wake.js";
import { hasWakeHooks } from "./claude-wake-hooks.js";
import { isOffInCodex } from "./codex-plugin-switch.js";
import { isBehindDeadLink, isOnOtherDrive, isThere } from "./folder-gone.js";
import { underInstallLock } from "./install-lock.js";
import { normalPath, pluginState, type Place, type PluginState } from "./state.js";
import { writeIfChanged } from "./whole-file.js";

/** An agent with an entry in agents-set-up.json. */
export type OtherAgent = Exclude<Source, "claude-code">;

export interface AgentSetUp {
  /** The agent's own config folder: for Codex, CODEX_HOME. */
  home: string;
  /** The folder that is there for as long as the agent has the plugin installed, whatever its version. */
  plugin: string;
  /** As it was recorded, one of them was on another drive than Isoplan's own folder: not there, it may only be away. */
  otherDrive?: true;
  /** The plugin was seen to be uninstalled here, and Isoplan is being taken out: that stands, whatever becomes of the folder, until the plugin is there again. */
  isUninstalled?: true;
}

/** What an agent says of the plugin; "gone" when its config folder isn't there any more. */
export type AgentState = PluginState | "gone";

/** Whether the agent has the plugin, on or off, so that what the agents share stays. */
export const isHeld = (state: AgentState | undefined): boolean => state === "enabled" || state === "disabled";

export const agentsSetUpPath = (claudeDir: string) => path.join(claudeDir, "isoplan", "agents-set-up.json");

/**
 * Codex's entry, from its config folder and the folder its copy of the plugin runs from. In Codex's
 * cache that is one version's folder, which the next update removes, so the plugin's own, a level
 * up, is recorded; known by its place in the path alone, since either path may go through a link.
 */
export function codexSetUp(home: string, root: string): AgentSetUp {
  const isVersion = /[\\/]plugins[\\/]cache[\\/][^\\/]+[\\/][^\\/]+[\\/][^\\/]+$/.test(path.resolve(root));
  return { home, plugin: isVersion ? path.dirname(path.resolve(root)) : root };
}

/** `setUp` as it is recorded, with what the drives say of it now. Isoplan's own folder has to be there. */
export async function withItsDrive(claudeDir: string, { home, plugin }: AgentSetUp): Promise<AgentSetUp> {
  const own = path.dirname(agentsSetUpPath(claudeDir));
  const others = await Promise.all([home, plugin].map((at) => isOnOtherDrive(own, at)));
  return { home, plugin, ...(others.includes(true) && { otherDrive: true }) };
}

// Each agent's entry in agents-set-up.json, null for one that isn't whole. An entry of an agent this
// version doesn't know (a newer copy's) is read, kept and counted like any other. Where the file
// can't be read, or is damaged, any agent this version knows may have been in it.
async function readEntries(claudeDir: string): Promise<[OtherAgent, AgentSetUp | null][]> {
  const file = await readRecordFile(agentsSetUpPath(claudeDir));
  if (isUnknown(file)) return SOURCES.flatMap((agent): [OtherAgent, null][] => (agent === "claude-code" ? [] : [[agent, null]]));
  return Object.entries(file.kind === "read" ? file.record : {}).flatMap(([agent, value]): [OtherAgent, AgentSetUp | null][] => {
    if (agent === "claude-code") return [];
    const { home, plugin, otherDrive, isUninstalled } = (value ?? {}) as Partial<AgentSetUp>;
    return [[agent as OtherAgent, typeof home === "string" && typeof plugin === "string" ? { home, plugin, ...(otherDrive && { otherDrive }), ...(isUninstalled && { isUninstalled }) } : null]];
  });
}

/** The agents other than Claude Code that Isoplan is set up for; one whose entry can't be read is passed over. */
export async function otherAgents(claudeDir: string): Promise<Partial<Record<OtherAgent, AgentSetUp>>> {
  return Object.fromEntries((await readEntries(claudeDir)).filter(([, setUp]) => setUp)) as Partial<Record<OtherAgent, AgentSetUp>>;
}

/**
 * Records `agent`, or with null takes its entry out, and the file with the last one. True when that
 * changed it. A damaged file is written anew; one that can't be read is left, and this throws. Call it
 * under the install's lock.
 */
export async function recordAgent(claudeDir: string, agent: OtherAgent, setUp: AgentSetUp | null): Promise<boolean> {
  return writeEntry(claudeDir, agent, setUp && (await withItsDrive(claudeDir, setUp)));
}

/** Writes down that `agent` is known to have the plugin no more, as the place where that was seen. Call it under the install's lock. */
export async function recordUninstalled(claudeDir: string, agent: OtherAgent): Promise<void> {
  const entry = (await otherAgents(claudeDir))[agent];
  if (!entry || entry.isUninstalled) return;
  for (const one of [entry, ...((await otherHomes(claudeDir, agent, entry)) ?? [])]) {
    if ((await setUpState(one)) === "uninstalled") return void (await writeEntry(claudeDir, agent, { ...one, isUninstalled: true }));
  }
}

/** Takes that back for each agent whose plugin is there again. It waits for the install's lock itself, and only when there is something to take back. */
export async function recordInstalledAgain(claudeDir: string): Promise<void> {
  const again = async () => {
    const entries = Object.entries(await otherAgents(claudeDir)) as [OtherAgent, AgentSetUp][];
    const areThere = await Promise.all(entries.map(async ([, { plugin, isUninstalled }]) => isUninstalled === true && (await isThere(plugin)) === true));
    return entries.filter((_, i) => areThere[i]);
  };
  if (!(await again()).length) return;
  await underInstallLock(claudeDir, async () => {
    for (const [agent, { isUninstalled: _, ...setUp }] of await again()) await writeEntry(claudeDir, agent, setUp);
  });
}

async function writeEntry(claudeDir: string, agent: OtherAgent, setUp: AgentSetUp | null): Promise<boolean> {
  const file = agentsSetUpPath(claudeDir);
  const was = await readRecordFile(file);
  if (was.kind === "unreadable") throw was.err;
  const { [agent]: before, ...others } = was.kind === "read" ? was.record : {};
  const now = setUp ? { ...others, [agent]: setUp } : others;
  if (Object.keys(now).length) return writeIfChanged(file, JSON.stringify(now, null, 2) + "\n");
  await fs.rm(file, { force: true });
  return before !== undefined || was.kind === "damaged";
}

/** Whether an agent other than Claude Code still has the plugin, and has it on. Each keeps its switch in a way of its own; Codex's is the one known. */
export async function setUpState({ home, plugin, otherDrive, isUninstalled }: AgentSetUp): Promise<AgentState> {
  if ((await isThere(plugin)) !== false) return (await isOffInCodex(home, plugin)) ? "disabled" : "enabled";
  if (isUninstalled) return "uninstalled";
  const hasHome = await isThere(home);
  if (hasHome === null || (await isBehindDeadLink(plugin))) return "enabled";
  // With its config folder there, the drive that has the plugin in that folder is there as well, but for
  // one that is mounted right on that folder and leaves it behind, empty.
  if (hasHome) return !otherDrive || normalPath(plugin).startsWith(`${normalPath(home)}/`) ? "uninstalled" : "enabled";
  if (otherDrive) return "enabled";
  // Where Codex always looks without a CODEX_HOME nothing was moved: it has no plugin there.
  return normalPath(home) === normalPath(codexHomeOf({}, os.homedir())) ? "uninstalled" : "gone";
}

/** Whether it still has the plugin, on or off, as far as can be told. */
export const hasPlugin = async (setUp: AgentSetUp) => isHeld(await setUpState(setUp));

/**
 * What Claude Code says of the plugin, for a session in `project`; null when Isoplan isn't set up
 * there: never installed, uninstalled or opted out. A wake.json that names no data layer may have been
 * damaged, and written anew since by another agent's install, so its wake hooks are looked for before
 * that counts as none. Which copy of the plugin they were for isn't known then, so it counts as enabled.
 */
async function claudeCodeState(place: Place, project?: string): Promise<PluginState | null> {
  const file = await readRecordFile(wakeRecordPath(place.claudeDir));
  const { dataLayer, disabled } = wakeRecordIn(file);
  if (dataLayer) return pluginState(place, dataLayer, project);
  if (disabled) return null;
  const hasHooks = await hasWakeHooks({ claudeDir: place.claudeDir, settings: path.join(place.claudeDir, "settings.json") });
  return hasHooks || (hasHooks === null && isUnknown(file)) ? "enabled" : null;
}

// What an agent's config folders say together: they share what Isoplan has on the computer, so one that has it on is enough.
const together = (states: AgentState[]): AgentState => (["enabled", "disabled", "uninstalled"] as const).find((state) => states.includes(state)) ?? "gone";

/** The agent's config folders known here, but for the one its entry names: only Codex has more than one. Null when their record can't be read, so any may have the plugin. */
async function otherHomes(claudeDir: string, agent: OtherAgent, entry: AgentSetUp): Promise<AgentSetUp[] | null> {
  if (agent !== "codex") return [];
  if (isUnknown(await readRecordFile(codexFilesPath(claudeDir)))) return null;
  return (await codexHomesIn(claudeDir)).filter(({ home }) => home !== entry.home);
}

async function entryState(claudeDir: string, agent: OtherAgent, entry: AgentSetUp): Promise<AgentState> {
  const others = await otherHomes(claudeDir, agent, entry).catch(() => null);
  return others ? together(await Promise.all([entry, ...others].map(setUpState))) : "enabled";
}

/** Each agent Isoplan is set up for here, and what it says of the plugin; for Claude Code as `pluginState` does, for a session in `project`. */
export async function agentStates(place: Place, project?: string): Promise<Partial<Record<Source, AgentState>>> {
  const states: Partial<Record<Source, AgentState>> = {};
  const claudeCode = await claudeCodeState(place, project);
  if (claudeCode) states["claude-code"] = claudeCode;
  for (const [agent, setUp] of await readEntries(place.claudeDir)) states[agent] = setUp ? await entryState(place.claudeDir, agent, setUp) : "enabled";
  return states;
}

/**
 * What Claude Code says of the plugin whose data layer wake.json records (state.ts); enabled when none
 * is recorded. With none, but another agent set up, it is as if disabled: Isoplan is on the computer
 * for that agent alone, so Claude Code's sessions aren't reported, whether the plugin was never
 * installed there, was uninstalled, or was opted out.
 */
export async function recordedState(place: Place, project?: string): Promise<PluginState> {
  return (await claudeCodeState(place, project)) ?? ((await readEntries(place.claudeDir)).length ? "disabled" : "enabled");
}

/** The agents that have the plugin on here now, of those this version knows, in SOURCES' order. */
export async function agentsWithPluginOn(place: Place): Promise<Source[]> {
  const states = await agentStates(place);
  return SOURCES.filter((agent) => states[agent] === "enabled");
}

/** The agents Isoplan's text on this computer names (src/connect/words.ts): those that have the plugin on, or, with it off in all of them, those that have it. */
export async function agentsToName(place: Place): Promise<Source[]> {
  const states = await agentStates(place);
  const isOn = Object.values(states).includes("enabled");
  return SOURCES.filter((agent) => states[agent] === (isOn ? "enabled" : "disabled"));
}
