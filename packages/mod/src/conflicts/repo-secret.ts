// What two clones of a repo both have and an office server never gets, so two computers' Isoplan apps can
// say things to each other through it (isoplan-app#490, ADR 0018): the hashes of a file's versions and
// commits are made from it, and, with the contents of a version that both have, the hashes of lines and
// the key that lines and words are sealed with (hashes.ts).
//
// It is the root commit itself, as git stores it, not that commit's SHA. An office may know the SHA: a
// handover of a repo with one commit names it, so does what an expert learned from a file read there, and
// any text an agent writes may quote it. No clone could tell whether that ever happened. The commit's own
// text, its tree, author, time and message together, is in no message, and doesn't follow from the SHA.
//
// WHEN NO CONFLICT MAY BE OPENED: when a repo has no secret. That is a shallow clone, whose oldest commit
// isn't the repo's first, a repo with no commits, and a computer whose git can't be run. Its files have no
// key either (file-key.ts), so an office has nothing to open one by, and its session doesn't say that it
// agrees on conflicts.
//
// What this alone can't hide: a root commit can be guessed when it is what a common tool makes, or what a
// tutorial says to write, by somebody who tries every second of a few months; the key of a file then tells
// them that they have it. That is why lines and words take the file's own contents too. Still open to
// whoever runs the office are a public repo, whose files they can fetch, and a file whose shared version is
// one they could write themselves, such as an empty one or a tool's own template.

import { createHash } from "node:crypto";
import { rootCommitOf } from "../data-layer/root-commit.js";
import { pathKey } from "../data-layer/git.js";
import type { RunGit } from "../handoff/git.js";

export interface RepoSecrets {
  /** The secret of the repo a checkout is of, 64 hex characters; null when it has none. `top`: the checkout's top; `commonDir`: its repo's own folder, by which one found is kept. */
  of(repo: { top: string; commonDir: string }, timeoutMs: number): Promise<string | null>;
}

/** Keep one for as long as the app runs: a root commit never changes, and finding it reads the repo's whole history. */
export function createRepoSecrets(run: RunGit): RepoSecrets {
  const known = new Map<string, string>();
  return {
    async of({ top, commonDir }, timeoutMs) {
      const key = pathKey(commonDir);
      const kept = known.get(key);
      if (kept) return kept;
      const { root } = await rootCommitOf(async ([, ...args], { cwd }) => {
        const r = await run(args, { cwd, timeoutMs });
        return { code: r.code ?? 1, stdout: r.stdout };
      }, top);
      // A commit that stands in for the root in one clone alone (`git replace`) would give it another secret.
      const commit = root && (await run(["--no-replace-objects", "cat-file", "commit", root], { cwd: top, timeoutMs }));
      if (!commit || commit.code !== 0 || !commit.stdout) return null;
      const secret = createHash("sha256").update(commit.stdout).digest("hex");
      known.set(key, secret);
      return secret;
    },
  };
}
