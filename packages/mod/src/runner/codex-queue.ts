// Queues a line as a Codex session's next prompt, with Codex's own `codex queue`: the session takes it
// up by itself once it has nothing to do, within some ten seconds. That the command succeeded says only
// that the line was stored; whoever queues waits for it to come back as a prompt (agent-notes.ts).

import { execFile } from "node:child_process";
import type { CodexRecord } from "./codex-record.js";

export interface CodexQueueOptions {
  codex: () => Promise<CodexRecord | null>;
  log: (text: string) => void;
  timeoutMs?: number;
}

/** Whether `line` was stored for `session`. */
export const createCodexQueue =
  ({ codex, log, timeoutMs = 20000 }: CodexQueueOptions) =>
  async (session: string, line: string): Promise<boolean> => {
    const found = await codex();
    if (!found) return log(`couldn't tell the agent of session ${session} of a note now: it isn't known here where Codex is. It gets it with its next turn`), false;
    const [program, ...before] = found.command;
    return new Promise((resolve) => {
      execFile(program!, [...before, "queue", "--thread", session, "--message", line], { env: { ...process.env, CODEX_HOME: found.home }, windowsHide: true, timeout: timeoutMs }, (err, _stdout, stderr) => {
        if (err) log(`couldn't tell the agent of session ${session} of a note now: ${stderr.trim().split("\n").at(-1) || err.message}. It gets it with its next turn`);
        resolve(!err);
      });
    });
  };
