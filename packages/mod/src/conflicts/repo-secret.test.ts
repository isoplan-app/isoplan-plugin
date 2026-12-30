// The secret two clones of a repo share, against real git: every clone has the same one, no message
// carries what it is made from, and a repo without one opens no conflict.

import { createHash } from "node:crypto";
import path from "node:path";
import { expect, test, vi } from "vitest";
import type { RunGit } from "../handoff/git.js";
import { comparisons, git, run, twoClones } from "./fixture.js";
import { createRepoSecrets } from "./repo-secret.js";

vi.setConfig({ testTimeout: 60_000 });

const at = (dir: string) => ({ top: dir, commonDir: path.resolve(dir, git(dir, "rev-parse", "--git-common-dir")) });

test("clones and worktrees of one repo have the same secret, and another repo another", async () => {
  const { root, kim, sam } = twoClones();
  git(kim.dir, "worktree", "add", "-q", path.join(root, "second"), "-b", "second");
  const secrets = createRepoSecrets(run);
  const [kims, sams, seconds, other] = await Promise.all([kim.dir, sam.dir, path.join(root, "second"), twoClones({ files: { "a.txt": "another\n" } }).kim.dir].map((dir) => secrets.of(at(dir), 30_000)));
  expect(kims).toMatch(/^[0-9a-f]{64}$/);
  expect([sams, seconds]).toEqual([kims, kims]);
  expect(other).not.toBe(kims);
});

// An office may know the SHA: a handover of a repo with one commit names it (handoff/git.ts).
test("it is made from the first commit's own text, not from its SHA", async () => {
  const { kim } = twoClones();
  const sha = git(kim.dir, "rev-list", "--max-parents=0", "HEAD");
  const secret = await createRepoSecrets(run).of(at(kim.dir), 30_000);
  expect(secret).toBe(createHash("sha256").update(`${git(kim.dir, "cat-file", "commit", sha)}\n`).digest("hex"));
  expect(secret).not.toBe(createHash("sha256").update(sha).digest("hex"));
});

test("a commit that stands in for the first in one clone alone changes nothing", async () => {
  const { kim, sam } = twoClones();
  const sha = git(kim.dir, "rev-list", "--max-parents=0", "HEAD");
  git(kim.dir, "replace", sha, git(kim.dir, "commit-tree", "HEAD^{tree}", "-m", "another first"));
  expect(await createRepoSecrets(run).of(at(kim.dir), 30_000)).toBe(await createRepoSecrets(run).of(at(sam.dir), 30_000));
});

test("it is read once for each repo, and asked for again when it couldn't be found", async () => {
  const { kim } = twoClones();
  let asked = 0;
  let works = false;
  const counted: RunGit = (args, opts) => {
    asked++;
    return works ? run(args, opts) : Promise.resolve({ code: null, stdout: "", stderr: "", timedOut: true });
  };
  const secrets = createRepoSecrets(counted);
  expect(await secrets.of(at(kim.dir), 30_000)).toBeNull();
  works = true;
  const found = await secrets.of(at(kim.dir), 30_000);
  const before = asked;
  expect(await secrets.of(at(kim.dir), 30_000)).toBe(found);
  expect(found).not.toBeNull();
  expect(asked).toBe(before);
});

test("nothing that is said of a file names the first commit", async () => {
  const { kim } = twoClones();
  kim.change("line 9\n", "line 9 kim\n");
  const said = JSON.stringify(await comparisons().numbers(kim.file, null));
  const sha = git(kim.dir, "rev-list", "--max-parents=0", "HEAD");
  for (const known of [sha, git(kim.dir, "rev-parse", "HEAD:src/cart.ts"), "cart.ts", "line 9"]) expect(said).not.toContain(known);
});
