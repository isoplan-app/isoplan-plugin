// Where the file is that an office names by its key alone (data-layer/file-key.ts), for an app that started
// again so long after the edit that it knows of none (isoplan-app#490): what was said about the file can only
// be opened with the file's own history (repo-secret.ts).

import path from "node:path";
import { fileKey } from "../data-layer/file-key.js";
import { rootCommitOf } from "../data-layer/root-commit.js";
import type { GitApart } from "./git-apart.js";

/** Its absolute path in this checkout; null when no file here has the key. */
export async function fileWithKey(git: GitApart, key: string): Promise<string | null> {
  const { root } = await rootCommitOf(async ([, ...args]) => {
    const { code, stdout } = await git.git(args);
    return { code: code ?? 1, stdout };
  }, git.top);
  if (!root) return null;
  const files = (await git.ask("list the repo's files", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"])).split("\0");
  const file = files.find((name) => name && fileKey(root, name) === key);
  return file === undefined ? null : path.join(git.top, file);
}
