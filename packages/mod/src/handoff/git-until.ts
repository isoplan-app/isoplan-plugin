// Git for work a person is waiting on, which must end by a time and stop when they give up on it
// (take-by-key.ts). Only the commands that talk to a remote are cut short: they are what may take
// long, and one that is stopped leaves the work tree as it was. A command that changes the work tree
// is always let finish, since one cut in the middle leaves it half changed.

import type { GitResult, RunGit } from "./git.js";

const REMOTE = new Set(["fetch", "clone", "ls-remote"]);

/** The command `args` runs, past the `-c name=value` before it. */
const commandOf = (args: readonly string[]) => {
  let i = 0;
  while (args[i] === "-c") i += 2;
  return args[i] ?? "";
};

const stopped = (why: string): GitResult => ({ code: null, stdout: "", stderr: why, timedOut: false });
const GIVEN_UP = "it was stopped before it finished, since the person went on to something else";
const TOO_LONG = "it took too long, so it was stopped";

/** `run`, with each command that talks to a remote ended by `deadline` (ms since the epoch), and none started, or a fetch taken as done, once `signal` has aborted. */
export const gitUntil =
  (run: RunGit, deadline: number, signal?: AbortSignal): RunGit =>
  async (args, o) => {
    const command = commandOf(args);
    if (!REMOTE.has(command)) return run(args, o);
    if (signal?.aborted) return stopped(GIVEN_UP);
    const left = deadline - Date.now();
    if (left <= 0) return stopped(TOO_LONG);
    const r = await run(args, { ...o, timeoutMs: Math.min(o.timeoutMs, left) });
    // What a fetch brought changes nothing here until a checkout, which mustn't follow once they went on: it would move the folder under their next turn.
    if (command === "fetch" && signal?.aborted) return stopped(GIVEN_UP);
    return r.timedOut ? { ...r, stderr: [r.stderr.trim(), TOO_LONG].filter(Boolean).join("\n") } : r;
  };
