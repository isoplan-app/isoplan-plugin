// Which coding agents Isoplan is set up for on this computer, and whether each still has the plugin.
// A computer has one runner, one pairing and one folder of Isoplan's, whichever agents use it, so
// what they share stays while any of them has the plugin, and goes with the last (uninstall.ts).
//
// Claude Code's part is told from wake.json, which names its data layer, and from Claude Code's own
// records (state.ts). Every other agent has an entry in agents-set-up.json, which its install writes:
// the agent's own config folder, and the folder that is there for as long as the agent has the
// plugin. Codex keeps a plugin in <CODEX_HOME>/plugins/cache/<marketplace>/<plugin>/<version>:
// `codex plugin remove` takes the plugin's folder away and leaves the marketplace's (run on 0.180.0),
// and an update moves versions about inside it. An update can also have the folder gone for a
// moment, so whoever acts on "uninstalled" looks again a few seconds later (uninstallInBackground).
//
// As for Claude Code, unknown never counts as uninstalled, since an uninstall removes everything: a
// folder that can't be looked at, or one on a drive that isn't there now, is taken as still installed.
//
// Kept free of zod so the wake hook starts fast.

import fs from "node:fs/promises";
import path from "node:path";
import { SOURCES, type Source } from "@isoplan/protocol/session-id";
import { readWakeRecord } from "../wake/wake.js";
import { pluginState, type Place, type PluginState } from "./state.js";
import { writeIfChanged } from "./whole-file.js";

/** An agent with an entry in agents-set-up.json. */
export type OtherAgent = Exclude<Source, "claude-code">;

export interface AgentSetUp {
  /** The agent's own config folder: for Codex, CODEX_HOME. */
  home: string;
  /** The folder that is there for as long as the agent has the plugin installed, whatever its version. */
  plugin: string;
}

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

// agents-set-up.json as it is: an entry of an agent this version doesn't know (a newer copy's) is read, kept and counted like any other.
async function readEntries(claudeDir: string): Promise<Record<string, unknown>> {
  try {
    const record: unknown = JSON.parse(await fs.readFile(agentsSetUpPath(claudeDir), "utf8"));
    return record && typeof record === "object" && !Array.isArray(record) ? (record as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The agents other than Claude Code that Isoplan is set up for; an entry that isn't whole is passed over. */
export async function otherAgents(claudeDir: string): Promise<Partial<Record<OtherAgent, AgentSetUp>>> {
  const whole = Object.entries(await readEntries(claudeDir)).flatMap(([agent, value]) => {
    const entry = value as Partial<AgentSetUp> | null;
    return agent !== "claude-code" && typeof entry?.home === "string" && typeof entry.plugin === "string" ? [[agent, { home: entry.home, plugin: entry.plugin }]] : [];
  });
  return Object.fromEntries(whole) as Partial<Record<OtherAgent, AgentSetUp>>;
}

/** Records `agent`, or with null takes its entry out, and the file with the last one. True when that changed it. Call it under the install's lock. */
export async function recordAgent(claudeDir: string, agent: OtherAgent, setUp: AgentSetUp | null): Promise<boolean> {
  const file = agentsSetUpPath(claudeDir);
  const { [agent]: before, ...others } = await readEntries(claudeDir);
  const now = setUp ? { ...others, [agent]: setUp } : others;
  if (Object.keys(now).length) return writeIfChanged(file, JSON.stringify(now, null, 2) + "\n");
  await fs.rm(file, { force: true });
  return before !== undefined;
}

// Whether the folder is there; null when it can't be told.
const isThere = (dir: string) => fs.stat(dir).then(() => true, (err: NodeJS.ErrnoException) => (err.code === "ENOENT" || err.code === "ENOTDIR" ? false : null));

/** Whether an agent other than Claude Code still has the plugin. */
export async function setUpState({ home, plugin }: AgentSetUp): Promise<"enabled" | "uninstalled"> {
  if ((await isThere(plugin)) !== false) return "enabled";
  // Its config folder may be gone with it; the folder that held that must be there, or the drive may only be away.
  return (await isThere(path.dirname(home))) ? "uninstalled" : "enabled";
}

/** Each agent Isoplan is set up for here, and what it says of the plugin; for Claude Code as `pluginState` does, for a session in `project`. */
export async function agentStates(place: Place, project?: string): Promise<Partial<Record<Source, PluginState>>> {
  const states: Partial<Record<Source, PluginState>> = {};
  const { dataLayer } = await readWakeRecord(place.claudeDir);
  if (dataLayer) states["claude-code"] = await pluginState(place, dataLayer, project);
  for (const [agent, setUp] of Object.entries(await otherAgents(place.claudeDir))) states[agent as OtherAgent] = await setUpState(setUp);
  return states;
}

/**
 * What Claude Code says of the plugin whose data layer wake.json records (state.ts); enabled when none
 * is recorded. With none, but another agent set up, it is as if disabled: Isoplan is on the computer
 * for that agent alone, so Claude Code's sessions aren't reported, whether the plugin was never
 * installed there, was uninstalled, or was opted out.
 */
export async function recordedState(place: Place, project?: string): Promise<PluginState> {
  const { dataLayer } = await readWakeRecord(place.claudeDir);
  if (dataLayer) return pluginState(place, dataLayer, project);
  return Object.keys(await otherAgents(place.claudeDir)).length ? "disabled" : "enabled";
}

/** The agents that have the plugin here now, of those this version knows, in SOURCES' order: what Isoplan's text on this computer names (src/connect/words.ts). */
export async function agentsHere(place: Place): Promise<Source[]> {
  const states = await agentStates(place);
  return SOURCES.filter((agent) => states[agent] && states[agent] !== "uninstalled");
}
