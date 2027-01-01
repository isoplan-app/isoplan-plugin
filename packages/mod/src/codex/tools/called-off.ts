// Git for a tool call the person may stop with Esc. Claude Code ends the script a stopped command runs
// in; here the call goes on in Isoplan's own process, so each step has to notice by itself, or a
// handover would still go out after the person said no.

import { gitUntil } from "../../handoff/git-until.js";
import type { GitResult, RunGit } from "../../handoff/git.js";

const stopped: GitResult = { code: null, stdout: "", stderr: "it was stopped before it finished", timedOut: false };

/**
 * For a handover: nothing starts once `signal` has aborted, and a push that ended after that counts as
 * failed, so the office is never told. Nothing before the push changes the person's work, so no step
 * is left half done.
 */
export const handingOver =
  (run: RunGit, signal: AbortSignal): RunGit =>
  async (args, o) => {
    if (signal.aborted) return stopped;
    const result = await run(args, o);
    return signal.aborted ? stopped : result;
  };

/** For a take: the same for what asks the remote, and a checkout that has begun is let finish. The office then hears that nothing was checked out, and puts the handover back. */
export const taking = (run: RunGit, signal: AbortSignal): RunGit => gitUntil(run, Infinity, signal);
