// What `git merge-tree --write-tree -z` answers: the tree two commits merge into, made without a
// work tree or an index, and what conflicts in it.

/** The first git whose merge-tree merges two commits this way. */
export const MERGE_TREE_SINCE = [2, 38] as const;

/** A conflict git met: which kind, by git's own fixed name for it, the paths it is about, and git's sentence. */
export interface MergeConflict {
  kind: string;
  paths: string[];
  says: string;
}

/** Whether the git that says this about itself (`git version`) can merge this way. */
export function canMergeTree(version: string): boolean {
  const [, major, minor] = /(\d+)\.(\d+)/.exec(version) ?? [];
  return Number(major) > MERGE_TREE_SINCE[0] || (Number(major) === MERGE_TREE_SINCE[0] && Number(minor) >= MERGE_TREE_SINCE[1]);
}

/**
 * The tree and the conflicts, or null when this isn't a merge's answer: git exits 1 both for a merge
 * with conflicts and for a commit it can't merge, so the exit code alone doesn't tell.
 *
 * The parts end with NUL each: the tree, an entry for each conflicted path's stages, an empty part,
 * then for each message the number of its paths, the paths, its kind and its text.
 */
export function readMergeTree(output: string): { tree: string; conflicts: MergeConflict[] } | null {
  const parts = output.split("\0");
  const tree = parts[0]!.trim();
  if (!/^[0-9a-f]{40,64}$/.test(tree)) return null;
  const conflicts: MergeConflict[] = [];
  const end = parts.indexOf("", 1);
  for (let at = end + 1; end > 0 && parts[at]; ) {
    const count = Number(parts[at]);
    const [kind = "", says = ""] = parts.slice(at + 1 + count, at + 3 + count);
    if (kind.startsWith("CONFLICT")) conflicts.push({ kind, paths: parts.slice(at + 1, at + 1 + count), says: says.trim() });
    at += 3 + count;
  }
  return { tree, conflicts };
}
