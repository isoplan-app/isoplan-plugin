// A repo's first commit can be guessed when a common tool made it, and a file's key tells an office that a
// guess is right (isoplan-app#490). Such an office can begin a comparison itself, as if it were the other
// computer. It gets no line all the same: it would have to have the file too.

import { createHash } from "node:crypto";
import path from "node:path";
import { expect, test, vi } from "vitest";
import type { ConflictCheckedMessage, ConflictCheckPassedOnMessage } from "@isoplan/protocol";
import { modDir } from "../data-layer/fixture.js";
import { loadPatterns } from "../runner/scan.js";
import { answerCheck } from "./answer-check.js";
import { createAsCompared } from "./as-compared.js";
import { createComparisonKey, keyProof } from "./comparison-key.js";
import { createConflictKeys } from "./conflict-keys.js";
import { CART, comparisons, git, twoClones, type Clone } from "./fixture.js";
import { commitHash, secretInExchange, versionHash, versionSecret } from "./hashes.js";
import { createKeptConflicts } from "./kept-conflicts.js";
import { createOpenConflicts } from "./open-conflicts.js";
import { open, sealNumbers } from "./seal.js";

vi.setConfig({ testTimeout: 60_000 });

const [ID, SAMS] = ["cf-01", "claude-code:sam"];

/** What an office gets that asks Sam's app itself, with `firstCommit` for its proof. It knows the repo's commits and git's ids too, though not what is in a file. */
async function officeAsks(sam: Clone, firstCommit: string) {
  const reposSecret = createHash("sha256").update(firstCommit).digest("hex");
  const sent: ConflictCheckedMessage[] = [];
  const log: string[] = [];
  const kept = createKeptConflicts({ folder: path.join(sam.dir, "..", "kept"), log: (text) => void log.push(text) });
  const here = { comparisons: comparisons(), keys: createConflictKeys(kept), edited: { find: () => ({ path: sam.file, at: 0, asHeard: null }) } as never, patterns: () => loadPatterns(path.join(modDir, "secret-patterns.json"), path.join(modDir, "no-such-file"), () => {}), log: (text: string) => void log.push(text) };
  const mine = { open: createOpenConflicts(), compared: createAsCompared() };
  const asks = (check: ConflictCheckPassedOnMessage) => answerCheck(here, mine, { server: "office", send: (message) => (sent.push(message as ConflictCheckedMessage), true) }, check);
  const own = createComparisonKey();
  const { publicKey } = own;
  const check: ConflictCheckPassedOnMessage = { type: "conflict-check", v: 1, id: ID, publicKey, proof: keyProof(reposSecret, { id: ID, by: "claude-code:kim", publicKey, answers: null }), by: "claude-code:kim", session: SAMS, agent: SAMS, fileKey: "ab".repeat(16), waitHours: 4 };
  await asks(check);
  const answer = sent.shift()!;
  if (answer.result !== "key") return { answer, log };
  const exchange = answer.publicKey!;
  const secret = secretInExchange(own.secretWith(exchange, ID, "asks")!, reposSecret);
  const version = versionHash(secret, git(sam.dir, "rev-parse", "HEAD:src/cart.ts"));
  // Everything is said to have changed, so that whatever Sam changed touches it.
  const numbers = { now: "0".repeat(32), versions: [{ version, changed: [{ from: 1, count: 20, holds: "0".repeat(32) }] }], history: { commits: [commitHash(secret, git(sam.dir, "rev-parse", "HEAD"), "src/cart.ts")] } };
  await asks({ ...check, numbers: { exchange, sealed: sealNumbers(numbers, { id: ID, by: "claude-code:kim" }, secret) } });
  return { answer: sent.shift()!, secret, log };
}

const firstCommitOf = (clone: Clone) => `${git(clone.dir, "cat-file", "commit", git(clone.dir, "rev-list", "--max-parents=0", "HEAD"))}\n`;

test("whoever has the first commit's text, and not the file, opens nothing and can't try lines", async () => {
  const { sam } = twoClones();
  sam.change("line 5\n", "sam's 5\n");
  const { answer, secret } = await officeAsks(sam, firstCommitOf(sam));
  expect(answer.result).toBe("touches");
  const as = { id: ID, by: SAMS, round: 0, what: "lines" } as const;
  for (const known of [secret!, versionSecret(secret!, ""), versionSecret(secret!, CART.slice(1))]) expect(open(answer.sealed!, as, known)).toBeNull();
  // Nothing else in the answer says what the lines are.
  expect(Object.keys(answer).sort()).toEqual(["answers", "exchange", "id", "result", "sealed", "session", "type", "v", "version"]);

  // The one case that is left (ADR 0004): an office changed to ask like this, for a repo it can read itself.
  expect(open(answer.sealed!, as, versionSecret(secret!, CART))?.places).toEqual([{ from: 5, count: 1, lines: "sam's 5\n" }]);
});

test("without the first commit an office is answered nothing, whatever it asks", async () => {
  const { sam } = twoClones();
  sam.change("line 5\n", "sam's 5\n");
  const { answer, log } = await officeAsks(sam, "another first commit\n");
  expect(answer.result).toBe("cannot-tell");
  expect(log.join()).toContain("doesn't come from a clone of this repo");
});
