// The runner's copy: the plugin's runner and the defaults it reads, copied into
// <claude dir>/isoplan/runner/app, a path that outlives plugin updates and their versioned folders,
// since a runner left running from one would lose its files at the next update. A new copy replaces
// the running runner when it is next started (src/runner/start.ts). The isoplan:// link handler
// (src/connect) is copied beside it, reading the same defaults.
//
// Claude Code's plugin and Codex's update apart, so two versions can be on one computer, each copying
// as its agent's sessions start. One runner serves both, so between the two the newest version's stays:
//
// - an agent's copy always replaces its own, older or newer, so going back to an older version of the
//   plugin puts that version's runner back;
// - an older copy never replaces another agent's newer one;
// - of two agents' of the same version, Claude Code's stays. Their files should be the same, but a checkout
//   run in place, or git's line endings, can make them differ, and then a rule with one winner keeps
//   the two from replacing each other, and restarting the runner, at every session;
// - a copy whose version can't be read counts as the same version.
//
// copied-from.json beside the copy says which it is, with the code of the runner.mjs it was written
// for (runnerCode). A runner.mjs with another code was put there by a version from before this
// record, which knows none of these rules, so the record counts for nothing and the copy is replaced.

import fs from "node:fs/promises";
import path from "node:path";
import type { Source } from "@isoplan/protocol/session-id";
import { runnerCode } from "../runner/start.js";
import { compareVersions } from "./state.js";
import { writeIfChanged } from "./whole-file.js";

/** Where install copies the runner and the defaults it reads, under the plugin's own layout. */
export const runnerAppDir = (claudeDir: string) => path.join(claudeDir, "isoplan", "runner", "app");

// The runner's files, by their path in the plugin's folder, and those of the link handler and the usage
// counter, which read the same defaults. runner.js goes last, so a runner started on new code finds the new defaults beside it.
export const RUNNER_FILES = ["config.json", "runner.json", "secret-patterns.json", "personal-data-patterns.json", "usage-model-names.json", "prompts/instructions.md", "prompts/instructions-codex.md", "prompts/question.md", "prompts/brief.md", "prompts/spin-off.md", "prompts/naming.md", "prompts/expert-grounding.md", "prompts/expert-read.md", "prompts/expert-question.md", "prompts/expert-role-junior.md", "prompts/expert-role-first.md", "prompts/expert-role-senior.md", "prompts/expert-senior-answer.md", "prompts/expert-what-was-learned.md", "prompts/expert-learned-elsewhere.md", "prompts/expert-removed.md", "prompts/expert-grounding-what-was-learned.md", "prompts/expert-judge.md", "prompts/correction.md", "prompts/expert-draft.md", "prompts/task-session.md", "prompts/employee-grounding.md", "prompts/employee-read.md", "prompts/employee-grounding-what-it-learned.md", "prompts/employee-run.md", "prompts/employee-correction.md", "prompts/employee-what-it-learned.md", "prompts/expert-correction.md", "prompts/employee-after-approval.md", "prompts/employee-flowchart-grounding.md", "prompts/employee-flowchart-step.md", "prompts/employee-flowchart-tool-step.md", "prompts/employee-flowchart-give-outputs-again.md", "prompts/employee-flowchart-step-only-show.md", "prompts/employee-feedback-step.md", "prompts/employee-builder-session.md", "prompts/employee-builder-from-suggestion.md", "prompts/employee-builder-system.md", "prompts/multiplayer-colleague.md", "prompts/multiplayer-colleague-codex.md", "prompts/joined-after-esc.md", "prompts/multiplayer-watch.md", "prompts/multiplayer-points.md", "prompts/multiplayer-brief-in-codex.md", "prompts/multiplayer-lines-in-codex.md", "prompts/conflict-check-tool.md", "prompts/conflict-found.md", "prompts/conflict-proposed.md", "prompts/conflict-line.md", "prompts/late-reply-line.md", "prompts/note-nothing-left.md", "prompts/note-goes-on.md", "prompts/note-the-rest.md", "prompts/hand-over-tool.md", "prompts/taken-by-key.md", "prompts/taken-after-esc.md", "dist/connect.js", "dist/count-usage.js", "dist/runner.js"];

/** A file's name in the copy: the bundle is an ES module and no package.json beside the copy says so, so it is .mjs, as wake.mjs is. */
export const copiedAs = (file: string) => file.replace(/\.js$/, ".mjs");

/** The runner's copy, which wake.json names. */
export const runnerScriptPath = (claudeDir: string) => path.join(runnerAppDir(claudeDir), copiedAs("dist/runner.js"));

/** The link handler's copy, which the operating system runs for an isoplan:// link. */
export const connectScriptPath = (claudeDir: string) => path.join(runnerAppDir(claudeDir), copiedAs("dist/connect.js"));

export const copiedFromPath = (claudeDir: string) => path.join(claudeDir, "isoplan", "runner", "copied-from.json");

/** A copy of the plugin: whose it is, and its version; null when its plugin.json names none. */
export interface PluginCopy {
  agent: Source;
  version: string | null;
}

/** The agent's copy of the plugin in the folder `root`. Each agent reads a plugin.json of its own there; Codex takes Claude Code's when it has none. */
export async function pluginCopy(agent: Source, root: string): Promise<PluginCopy> {
  for (const folder of agent === "codex" ? [".codex-plugin", ".claude-plugin"] : [".claude-plugin"]) {
    const version = await fs
      .readFile(path.join(root, folder, "plugin.json"), "utf8")
      .then((text) => (JSON.parse(text) as { version?: unknown }).version)
      .catch(() => null);
    if (typeof version === "string") return { agent, version };
  }
  return { agent, version: null };
}

/** What copied-from.json says of the runner in place: whose copy of the plugin it came from, by a name this version may not know, and its version. */
export interface CopiedFrom {
  agent: string;
  version: string | null;
}

/** The copy of the plugin the runner in place came from; null when none is there, or an earlier version put it there. */
export async function runnerCopiedFrom(claudeDir: string): Promise<CopiedFrom | null> {
  try {
    const { agent, version, code } = JSON.parse(await fs.readFile(copiedFromPath(claudeDir), "utf8")) as { agent?: unknown; version?: unknown; code?: unknown };
    if (typeof agent !== "string" || typeof code !== "string" || code !== (await runnerCode(runnerScriptPath(claudeDir)))) return null;
    return { agent, version: typeof version === "string" ? version : null };
  } catch {
    return null;
  }
}

/** Whether the runner in place is another agent's, from a newer version of the plugin than `mine`. */
export async function isNewerInPlace(claudeDir: string, mine: PluginCopy): Promise<boolean> {
  const there = await runnerCopiedFrom(claudeDir);
  return !!there && there.agent !== mine.agent && compareVersions(mine.version, there.version) < 0;
}

/** Whether `mine` replaces the copy that came from `there` (the rules above). */
export function replaces(mine: PluginCopy, there: CopiedFrom | null): boolean {
  if (!there || there.agent === mine.agent) return true;
  const order = compareVersions(mine.version, there.version);
  return order > 0 || (order === 0 && mine.agent === "claude-code");
}

/**
 * Copies the runner's files from the plugin's folder `root`, and records whose they are; true when
 * any changed. Call it under the install's lock, and only for a copy that `replaces` the one in
 * place. Every file is read before one is written: Codex removes a version's folder as it updates
 * the plugin, though a session is still running from it, and half a copy would be left.
 */
export async function copyRunner(claudeDir: string, root: string, mine: PluginCopy): Promise<boolean> {
  const texts = await Promise.all(RUNNER_FILES.map((file) => fs.readFile(path.join(root, file), "utf8")));
  let copied = false;
  for (const [i, file] of RUNNER_FILES.entries()) if (await writeIfChanged(path.join(runnerAppDir(claudeDir), copiedAs(file)), texts[i]!)) copied = true;
  await writeIfChanged(copiedFromPath(claudeDir), JSON.stringify({ agent: mine.agent, version: mine.version, code: await runnerCode(runnerScriptPath(claudeDir)) }, null, 2) + "\n");
  return copied;
}
