// Connecting this computer to an office from a Codex session: `$isoplan:connect` (connect-command.ts), and
// the model's connect_office tool, the only way before the hooks are in place. It does what
// /isoplan:connect does in Claude Code (src/connect/main.ts): the same program is started with the link,
// the person confirms in the window it opens on their computer, and how that ended is read from its log.
//
// The program is the copy beside Isoplan's app, since Codex may have removed the plugin's own folder. It is
// started where the end of this session doesn't end it, so an answer given late still counts, and the
// link goes with its environment, never on a command line that other programs can read.

import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { connectLockPath } from "../../connect/connect.js";
import { parseLink } from "../../connect/link.js";
import { officesHere } from "../../connect/offices-here.js";
import { resultSentence, statusSentence, waitForResult } from "../../connect/status.js";
import { connectWords } from "../../connect/words.js";
import { claudePaths } from "../../data-layer/claude-paths.js";
import { agentsToName, codexSetUp } from "../../install/agents-set-up.js";
import { connectScriptPath } from "../../install/runner-copy.js";
import { managedDir, pluginDirsOf, pluginsDir } from "../../install/state.js";
import { startOutsideCaller } from "../../runner/start-outside-caller.js";
import { alive, lockHolder } from "../../wake/lock.js";
import { OLDEST_CODEX } from "../mcp/codex-client.js";
import type { CodexParts } from "../parts.js";
import type { Thread } from "../thread/thread.js";
import { hasGit, NO_GIT } from "./git-here.js";
import { putOwnPartsIn } from "./own-parts.js";

// How long the program has to start and take its lock before it is taken to have failed.
const STARTS_MS = 30000;

export interface ConnectFromCodex {
  /** The isoplan://connect link, null to say which offices this computer is connected to. */
  link: string | null;
  /** The session it is asked in. */
  thread: Thread;
  /** The person pressed Esc: nothing more is waited for. What they were asked in the window stays open. */
  signal: AbortSignal;
  /** For tests. */
  start?: (args: string[], cwd: string, env: Record<string, string>) => Promise<unknown>;
  isGitHere?: () => Promise<boolean>;
}

/** Connects this computer, or says how it is connected: a sentence or two for the person. */
export async function connectFromCodex(parts: CodexParts, { link, thread, signal, start = startOutsideCaller, isGitHere = hasGit }: ConnectFromCodex): Promise<string> {
  const { claudeDir, codexHome, plugin, config } = parts;
  if (thread.shown.codexTooOld) return `Isoplan needs Codex ${OLDEST_CODEX} or newer, and this is ${thread.shown.codexTooOld}: update Codex, then open it again.`;
  if (!(await isGitHere())) return NO_GIT;

  const place = { claudeDir, plugins: pluginsDir(claudeDir, process.env), managed: managedDir(process.platform), pluginDirs: pluginDirsOf(process.env) };
  // This session's hooks say best whether the person let them run: only then has it had one.
  const words = connectWords(await agentsToName(place), thread.shown.hooks === "approved" ? ["codex"] : []);
  const withHooks = async (said: string) => {
    const { problems } = await putOwnPartsIn(claudeDir, codexSetUp(codexHome, plugin.root));
    return [said, ...problems].join(" ");
  };

  if (!link) {
    const offices = await officesHere(claudeDir, claudePaths(process.env, os.homedir()).json, await config());
    const said = statusSentence(offices, words);
    return offices.some((o) => o.connected) ? withHooks(said + words.stillToDo) : said;
  }
  const parsed = parseLink(link);
  if (typeof parsed === "string") return `Not connected, because ${parsed}; press ${words.connectButton} on the Isoplan page to try again.`;
  const script = connectScriptPath(claudeDir);
  if (!(await fs.stat(script).catch(() => null))) return "Isoplan isn't set up on this computer yet: close Codex, open it again, then try once more.";

  const run = randomBytes(8).toString("hex");
  const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined));
  await start([script], claudeDir, { ...env, ISOPLAN_CONNECT_URL: link, ISOPLAN_CONNECT_RUN: run });
  const startedAt = Date.now();
  let isOpen = true;
  const logFile = path.join(claudeDir, "isoplan", "logs", "connect.log");
  const read = async () => {
    const holder = await lockHolder(connectLockPath(claudeDir));
    isOpen = Date.now() - startedAt < STARTS_MS || (holder !== null && alive(holder));
    return fs.readFile(logFile, "utf8").catch(() => "");
  };
  const stopped = new Promise<null>((resolve) => (signal.aborted ? resolve(null) : signal.addEventListener("abort", () => resolve(null), { once: true })));
  const result = await Promise.race([waitForResult(read, run, { alive: () => isOpen && !signal.aborted }), stopped]);
  const said = resultSentence(result, parsed.host, words);
  return result?.kind === "connected" ? withHooks(said) : said;
}
