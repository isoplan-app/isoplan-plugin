// Which config folder counts Codex. Its files are the computer's, not a config folder's, and each
// folder's Isoplan is a computer of its own to accounts, so two that counted them would show every
// Codex session twice (Contract D section 2). While the default folder's Isoplan counts, that one
// counts them, and no other folder's does. Once it has stopped, the days it sent stay at accounts, so
// another folder's leaves those out and counts the rest.
//
// That holds for each CODEX_HOME by itself (homes.ts): one that the default folder's Isoplan doesn't know, as
// where a person has a config folder and a CODEX_HOME for work, is counted by no other than this one.

import fs from "node:fs/promises";
import path from "node:path";
import { codexHomeOf } from "../../codex/codex-home.js";
import { loadSettings, type Config } from "../../data-layer/config.js";
import { nodeIo } from "../../data-layer/io.js";
import { copiedAs, runnerAppDir } from "../../install/runner-copy.js";
import { countingStopped } from "../../profile/counting.js";
import { profileDir, profileFiles } from "../../profile/folder.js";
import { isThere, readWhole } from "../../profile/whole-file.js";
import { isHistory } from "../files.js";
import type { AgentUsage, Day } from "../types.js";
import { codexHomesOf } from "./homes.js";
import { homesIn } from "./state.js";
import { fields } from "./values.js";

/** A CODEX_HOME, and which of its days another config folder's Isoplan answers for. */
export interface CodexHome {
  path: string;
  leftOut?: "all" | ReadonlySet<Day>;
}

/** Every CODEX_HOME that the Isoplan of `claudeDir` knows, `counted` being those of its last count, each with what it leaves out there. */
export async function codexHomesToCount(claudeDir: string, home: string, env: Record<string, string | undefined>, counted: readonly string[]): Promise<CodexHome[]> {
  const [known, days] = await Promise.all([codexHomesOf(claudeDir, [codexHomeOf(env, home), ...counted]), codexDaysOfDefaultFolder(claudeDir, home)]);
  if (days !== "all" && !days.size) return known.map((path) => ({ path }));
  const theirs = await homesOfDefaultFolder(home);
  return known.map((path) => (theirs && !theirs.has(path) ? { path } : { path, leftOut: days }));
}

/** Those that the Isoplan of `~/.claude` counts; null when it hasn't said, and any may be its. */
async function homesOfDefaultFolder(home: string): Promise<ReadonlySet<string> | null> {
  const byDefault = path.join(home, ".claude");
  const history = await readWhole(profileFiles(profileDir(byDefault)).history).catch(() => undefined);
  const counted = isHistory(history) ? homesIn(fields(history.agents.codex?.state).homes) : [];
  return counted.length ? new Set(await codexHomesOf(byDefault, counted)) : null;
}

const realOf = (folder: string) => fs.realpath(folder).catch(() => path.resolve(folder));

/** The days of Codex's that `~/.claude` answers for, so `claudeDir` leaves them out: all while the Isoplan there counts, then those it sent, and none where `claudeDir` is that folder. */
export async function codexDaysOfDefaultFolder(claudeDir: string, home: string): Promise<"all" | ReadonlySet<Day>> {
  const byDefault = path.join(home, ".claude");
  if ((await realOf(claudeDir)) === (await realOf(byDefault))) return new Set();
  // Its profile was deleted, and with it all it had sent.
  if (await countingStopped(profileDir(byDefault))) return new Set();
  const app = runnerAppDir(byDefault);
  const isInstalled = await fs.access(path.join(app, copiedAs("dist/count-usage.js"))).then(
    () => true,
    () => false,
  );
  if (isInstalled && (await isCountingOn(app, byDefault))) return "all";
  return sentCodexDays(profileDir(byDefault)).catch(() => "all" as const);
}

/**
 * The days of Codex's that the counter of `folder` may have at accounts, whichever connection it sent
 * them on. sent.json doesn't say whose work a day had, so history.json does; with none that can be used,
 * any day sent may have had Codex's. All of them when sent.json is damaged.
 */
async function sentCodexDays(folder: string): Promise<"all" | ReadonlySet<Day>> {
  const files = profileFiles(folder);
  if (!(await isThere(files.sent))) return new Set();
  // Before the history: a day is always there before it is sent.
  const days = (await readWhole(files.sent))?.days;
  if (!days || typeof days !== "object") return "all";
  const history = await readWhole(files.history);
  if (!isHistory(history)) return new Set(Object.keys(days));
  const codex = history.agents.codex;
  // An emptied day may not have been taken back there, as while Codex can't be read.
  const held = new Set([...Object.keys(codex?.days ?? {}), ...(codex?.emptied ?? [])]);
  return new Set(Object.keys(days).filter((day) => held.has(day)));
}

/** `all` without `days`. */
export const leavingOut = (days: ReadonlySet<Day> | undefined, all: AgentUsage["days"]): AgentUsage["days"] => (days?.size ? Object.fromEntries(Object.entries(all).filter(([day]) => !days.has(day))) : all);

/** `countUsage` as that folder's own counter reads it; on when its settings can't be read, so nothing is counted twice meanwhile. */
const isCountingOn = (app: string, claudeDir: string): Promise<boolean> =>
  loadSettings<Config>(nodeIo({ run: null }), path.join(app, "config.json"), path.join(claudeDir, "isoplan", "config.json")).then(
    (config) => config.countUsage,
    () => true,
  );
