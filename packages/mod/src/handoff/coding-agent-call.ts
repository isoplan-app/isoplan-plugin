// The handover commands' call for a session of a coding agent whose handover is tools rather than a
// script in its shell (isoplan-app#490), from the process that answers them. That process serves
// whichever session calls it, so everything of the session is given, none of it read from the
// process's own folder or environment.

import fs from "node:fs/promises";
import os from "node:os";
import { bareId, type Source } from "@isoplan/protocol/session-id";
import { agentWords } from "../agent-words.js";
import { accountOf, claudePaths } from "../data-layer/identity.js";
import { nodeIo } from "../data-layer/io.js";
import { createRunGit, type RunGit } from "./git.js";
import { settingsOf, type HandoverCall } from "./handover-call.js";
import { AS_A_TOOL } from "./how-it-is-called.js";

export interface CodingAgentSession {
  source: Source;
  /** The session's id, bare or with its source. */
  session: string;
  /** The folder the session itself works in: never a single tool call's own, which may be anywhere. */
  folder: string;
  /** The absolute paths of the files its lead edited, newest first. */
  editedFiles: readonly string[];
  /** The plugin's folder with config.json, runner.json, secret-patterns.json and prompts/. */
  modDir: string;
  /** Whether an office takes this agent's sessions, as the runner knows it (runner/sources-offices-take.ts). */
  officeTakes: HandoverCall["officeTakes"];
  isUnpaired?: HandoverCall["isUnpaired"];
  mayBeACopy?: HandoverCall["mayBeACopy"];
  env?: NodeJS.ProcessEnv;
  run?: RunGit;
}

export async function codingAgentCall({ source, session, folder, editedFiles, modDir, officeTakes, isUnpaired, mayBeACopy, env = process.env, run = createRunGit(env) }: CodingAgentSession): Promise<HandoverCall> {
  const { dir: claudeDir, json: claudeJson } = claudePaths(env, os.homedir());
  // The session reports as the computer's own account, which the pairing is kept under, so its handovers are that person's too.
  const machineAccount = () => accountOf({ readText: (p) => fs.readFile(p, "utf8").catch(() => null), run: nodeIo().run }, claudeJson, os.homedir());
  return {
    source,
    session: bareId(session),
    folder,
    editedFiles: async () => editedFiles,
    account: machineAccount,
    machineAccount,
    claudeDir,
    modDir,
    words: agentWords(source),
    called: AS_A_TOOL,
    run,
    officeTakes,
    isUnpaired,
    mayBeACopy,
    longestText: (await settingsOf({ claudeDir, modDir })).takenTextMaxBytes,
  };
}
