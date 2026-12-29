// Runs the counter's program (src/usage/main.ts) as a hidden process of its own, so however long a
// person's history is, reading it never holds up the Isoplan app, which reports live sessions. A
// count is told how long it has, and stops itself in time to keep what it read, so the next goes on
// from there; one that takes too long all the same is ended.

import { spawn } from "node:child_process";
import { machineNode } from "../runner/claude-binary.js";
import { killPid } from "../runner/claude.js";

/** The first count reads the whole history, and takes under a minute for a year of heavy use. */
const LIMIT_MS = 10 * 60 * 1000;
/** How much of the limit it may count for; the rest is for writing it down. */
const COUNTING_SHARE = 0.8;
const MAX_WORDS = 500;

export interface CountInChild {
  /** Counts once: true when the program counted everything. Never rejects. */
  count(): Promise<boolean>;
  /** Ends a count that is running. */
  stop(): void;
}

/** `script` is the built program, beside the Isoplan app's own. */
export function countInChild({ script, cwd, log, node = machineNode(), limitMs = LIMIT_MS }: { script: string; cwd: string; log: (line: string) => void; node?: string; limitMs?: number }): CountInChild {
  let end = () => {};
  return {
    count: () =>
      new Promise((resolve) => {
        const child = spawn(node, [script, "--within", String(Math.floor(limitMs * COUNTING_SHARE))], { cwd, windowsHide: true, detached: process.platform !== "win32", stdio: ["ignore", "ignore", "pipe"] });
        let words = "";
        child.stderr.setEncoding("utf8").on("data", (piece: string) => (words = (words + piece).slice(-MAX_WORDS)));
        end = () => {
          if (child.exitCode === null && child.signalCode === null && child.pid !== undefined) killPid(child.pid);
        };
        const limit = setTimeout(() => {
          log(`stopped a count that took longer than ${limitMs / 60000} minutes`);
          end();
        }, limitMs);
        const over = (ok: boolean) => {
          clearTimeout(limit);
          end = () => {};
          resolve(ok);
        };
        child.on("error", (err: NodeJS.ErrnoException) => (log(`couldn't start a count (${err.code ?? err.name})`), over(false)));
        child.on("close", (code) => {
          // The program says no names and no paths; a crash's own trace would, so only its own lines are kept.
          for (const line of words.split("\n")) if (code === 0 ? line.trim() : line.startsWith("couldn't count")) log(line.trim());
          over(code === 0);
        });
      }),
    stop: () => end(),
  };
}
