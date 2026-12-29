// What a colleague's agent in Codex is told of the folder it is in. It is the person's own, which they
// had open already, with whatever they have in it: unlike in Claude Code, nothing was opened or checked
// out for this. So it is said which branch and commit it is on, and whether it has changes.

import type { RunGit } from "../../handoff/git.js";
import { PLAIN_BRANCH } from "../../multiplayer/colleague-start.js";

const UNKNOWN_TEXT = "Isoplan couldn't check which branch it is on, or whether it has changes that aren't committed: look before you rely on it.";

export async function folderText(run: RunGit, folder: string, timeoutMs: number): Promise<string> {
  const git = async (...args: string[]) => {
    const { code, stdout } = await run(args, { cwd: folder, timeoutMs });
    return code === 0 ? stdout.trim() : null;
  };
  const commit = await git("rev-parse", "--short", "HEAD");
  const branch = await git("branch", "--show-current");
  const changes = await git("status", "--porcelain");
  if (commit === null || changes === null) return UNKNOWN_TEXT;
  const on = branch && PLAIN_BRANCH.test(branch) ? `on the branch ${branch}, at the commit ${commit}` : branch ? `on a branch of its own, at the commit ${commit}` : `on no branch, at the commit ${commit}`;
  return `It is ${on}, and ${changes ? "has changes that aren't committed, which are your person's own" : "has no changes that aren't committed"}.`;
}
