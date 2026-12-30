// The other side's lines beside this side's own, marked as git marks a conflict, for the agent that has to
// fit the two together. Git merges them here, on this computer: the file as it is, and the version both
// sides have with the other's lines put where it has them.

import fs from "node:fs/promises";
import path from "node:path";
import { conflictBlocks, shownBlock, type ConflictBlock } from "../handoff/conflict-blocks.js";
import { cantTell } from "./cant-tell.js";
import type { GitApart } from "./git-apart.js";

/** The marked blocks, the other side's lines named `theirName`; none when git merges the two. */
export async function markedLines(git: GitApart, { version, mine, theirs, theirName }: { version: string; mine: string; theirs: string; theirName: string }): Promise<string[]> {
  const files = await Promise.all(Object.entries({ mine, version, theirs }).map(async ([name, text]) => {
    const file = path.join(git.temp, name);
    await fs.writeFile(file, text);
    return file;
  }));
  // Names nothing else has, so a line of the file that looks like a marker isn't taken for one.
  const name = path.basename(git.temp);
  const [ours, other] = [`${name}-mine`, `${name}-theirs`];
  const merge = (...how: string[]) => git.git(["-c", "merge.conflictStyle=merge", "merge-file", "-p", ...how, "-L", ours!, "-L", "before", "-L", other!, ...files]);
  let merged = await merge("--diff-algorithm=histogram");
  // Git before 2.44 can't be told which way to compare.
  if (merged.code === 129) merged = await merge();
  if (merged.code === null || merged.code >= 128) cantTell(`git couldn't merge the two: ${merged.stderr.trim()}`);
  const blocks = conflictBlocks(merged.stdout, ours!, other!);
  if (blocks.some(looksTheSame)) cantTell("the two differ only in their line endings somewhere");
  return blocks.map((block) => shownBlock(block, theirName));
}

/** Whether both sides of a block read the same, so nobody could see what there is to fit together: the lines are shown without their endings. */
function looksTheSame({ lines }: ConflictBlock): boolean {
  const all = lines.split("\n");
  const middle = (all.length - 1) / 2;
  return all[middle] === "=======" && all.slice(0, middle).join("\n") === all.slice(middle + 1).join("\n");
}
