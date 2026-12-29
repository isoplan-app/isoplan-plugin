// The brief that a colleague's agent in Codex starts with, from prompts/multiplayer-colleague-codex.md: the
// same facts as in Claude Code (multiplayer/colleague-start.ts), and what is true of the folder here.

import type { MultiplayerStart } from "@isoplan/protocol";
import { gitUntil } from "../../handoff/git-until.js";
import type { RunGit } from "../../handoff/git.js";
import { colleagueBrief, howFarBehind } from "../../multiplayer/colleague-start.js";
import { fill } from "../../runner/prompts.js";
import { folderText } from "./folder-text.js";

export const COLLEAGUE_PROMPT = "prompts/multiplayer-colleague-codex.md";

/** `checksMs`: how long the owner's branch may take to be fetched, while the person waits. */
export async function joinedBrief({ template, run, checksMs }: { template: string; run: RunGit; checksMs: number }, start: MultiplayerStart, folder: string, now = Date.now()): Promise<string> {
  const behind = await howFarBehind(gitUntil(run, now + checksMs), folder, start.ownerBranch, checksMs);
  // Before what the owner wrote goes in, which may have a {{folder}} of its own.
  return colleagueBrief(fill(template, { folder: await folderText(run, folder, checksMs) }), start, behind, now, "your person joined");
}
