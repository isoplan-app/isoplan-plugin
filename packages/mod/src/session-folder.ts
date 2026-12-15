// The folder a command run by a session's agent acts for: the one the session itself is in, as its
// live lock names it (wake/lock.ts), whatever folder the agent's shell happens to be in. An agent may
// `cd` elsewhere in the same command line, such as into the hand-over's own folder under Claude's
// config folder to write the brief, and Claude Code doesn't always set CLAUDE_PROJECT_DIR for its
// shell, so the shell's folder alone can be one in no repo (isoplan-app#466). With no lock, it is
// CLAUDE_PROJECT_DIR, else the shell's folder, as before.

import { lockPath, readLock } from "./wake/lock.js";

export async function sessionFolder(claudeDir: string, env: NodeJS.ProcessEnv = process.env, cwd: string = process.cwd()): Promise<string> {
  const session = env.CLAUDE_CODE_SESSION_ID;
  const locked = session && /^[\w-]+$/.test(session) ? (await readLock(lockPath(claudeDir, session)))?.extra.cwd : undefined;
  return typeof locked === "string" && locked ? locked : env.CLAUDE_PROJECT_DIR || cwd;
}
