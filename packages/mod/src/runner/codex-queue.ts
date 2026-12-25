// Queues a line as a Codex session's next prompt, with Codex's own `codex queue`: the session takes it
// up by itself once it has nothing to do, within some ten seconds. That the command succeeded says only
// that the line was stored; whoever queues waits for it to come back as a prompt (agent-notes.ts), or for
// the session to begin (codex-take-delivery.ts). One in a window that doesn't share Codex's background
// server can't be given a line before its first prompt: Codex has no record of it until then.

import { execFile } from "node:child_process";
import type { CodexRecord } from "./codex-record.js";

export interface CodexQueueOptions {
  codex: () => Promise<CodexRecord | null>;
  timeoutMs?: number;
}

/** Stores `line` for `session`: null once it is, else why it couldn't be, for the log. */
export type CodexQueue = (session: string, line: string) => Promise<string | null>;

export const createCodexQueue =
  ({ codex, timeoutMs = 20000 }: CodexQueueOptions): CodexQueue =>
  async (session, line) => {
    const found = await codex();
    if (!found) return "it isn't known here where Codex is";
    const [program, ...before] = found.command;
    return new Promise((resolve) => {
      execFile(program!, [...before, "queue", "--thread", session, "--message", line], { env: { ...process.env, CODEX_HOME: found.home }, windowsHide: true, timeout: timeoutMs }, (err, _stdout, stderr) =>
        resolve(err && (stderr.trim().split("\n").at(-1) || err.message)),
      );
    });
  };
