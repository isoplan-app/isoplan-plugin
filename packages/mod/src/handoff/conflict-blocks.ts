// The marked blocks of a file git merged with conflicts: from its `<<<<<<<` line to its `>>>>>>>` line.

// The lines shown on each side of a block, so an agent can find its place in the file.
const AROUND = 3;

export interface ConflictBlock {
  /** Both sides' lines and what divides them, without the two marker lines, which name the commits. */
  lines: string;
  before: string[];
  after: string[];
}

/** The blocks in `text`, merged from the commits `ours` and `theirs`. Only markers that name them count: a file may hold lines that look like markers. */
export function conflictBlocks(text: string, ours: string, theirs: string): ConflictBlock[] {
  const lines = text.split("\n").map((line) => line.replace(/\r$/, ""));
  // Git adds the path after a colon when the two sides have the file under different names.
  const opens = new RegExp(`^<{7,} ${ours}(:.*)?$`);
  const closes = new RegExp(`^>{7,} ${theirs}(:.*)?$`);
  const blocks: ConflictBlock[] = [];
  for (let at = 0; at < lines.length; at++) {
    if (!opens.test(lines[at]!)) continue;
    const end = lines.findIndex((line, n) => n > at && closes.test(line));
    if (end < 0) break;
    blocks.push({ lines: lines.slice(at + 1, end).join("\n"), before: lines.slice(Math.max(0, at - AROUND), at), after: lines.slice(end + 1, end + 1 + AROUND) });
    at = end;
  }
  return blocks;
}

/** A block as an agent reads it: with a few lines around it, its own side marked "yours" and the other by its branch. */
export const shownBlock = (block: ConflictBlock, branch: string) => [...block.before, "<<<<<<< yours", block.lines, `>>>>>>> ${branch}`, ...block.after].join("\n");
