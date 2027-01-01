// The handover commands' call from the script /isoplan:handover and /isoplan:take run inside a
// Claude Code session (main.ts). The session is $CLAUDE_CODE_SESSION_ID and its folder the one its
// live lock names (session-folder.ts), else $CLAUDE_PROJECT_DIR, else this process's: a cd in the
// agent's shell, such as into the hand-over's own folder to write the brief, doesn't move it.

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CLAUDE_CODE_WORDS } from "../agent-words.js";
import { accountOf, claudePaths } from "../data-layer/identity.js";
import { nodeIo } from "../data-layer/io.js";
import { sessionFolder } from "../session-folder.js";
import { createRunGit } from "./git.js";
import type { HandoverCall } from "./handover-call.js";
import { AS_A_SCRIPT } from "./how-it-is-called.js";
import { editedInTranscript } from "./worked-in.js";

const readText = (p: string) => fs.readFile(p, "utf8").catch(() => null);

export async function claudeCodeCall(modDir: string, env: NodeJS.ProcessEnv = process.env): Promise<HandoverCall> {
  const { dir: claudeDir, json: claudeJson } = claudePaths(env, os.homedir());
  const session = env.CLAUDE_CODE_SESSION_ID || null;
  const folder = await sessionFolder(claudeDir, env);
  const accountIn = (cwd: string) => accountOf({ readText, run: nodeIo().run }, claudeJson, cwd);
  return {
    source: "claude-code",
    session,
    folder,
    editedFiles: () => editedInTranscript(path.join(claudeDir, "projects"), session),
    account: () => accountIn(folder),
    machineAccount: () => accountIn(os.homedir()),
    claudeDir,
    modDir,
    words: CLAUDE_CODE_WORDS,
    called: AS_A_SCRIPT,
    run: createRunGit(),
    officeTakes: async () => true,
  };
}
