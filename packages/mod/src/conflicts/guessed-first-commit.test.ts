// A repo's first commit can be guessed when a common tool made it, and a file's key tells an office that a
// guess is right (isoplan-app#490). What passes between two computers holds against that all the same.

import { createHash, createHmac } from "node:crypto";
import path from "node:path";
import { expect, test, vi } from "vitest";
import { conflictLinesText } from "@isoplan/protocol";
import { modDir } from "../data-layer/fixture.js";
import { loadPatterns } from "../runner/scan.js";
import { answerCheck } from "./answer-check.js";
import { createAsCompared } from "./as-compared.js";
import { comparisons, git, twoClones } from "./fixture.js";
import type { ConflictsSent } from "./messages.js";
import { createOpenConflicts } from "./open-conflicts.js";
import { open } from "./seal.js";

vi.setConfig({ testTimeout: 60_000 });

test("whoever has the first commit's text, and not the file, opens nothing and can't try lines against their hashes", async () => {
  const { kim, sam } = twoClones();
  kim.change("line 5\n", "kim's 5\n");
  sam.change("line 5\n", "sam's 5\n");
  const app = comparisons();
  const said = await app.numbers(kim.file, null);
  if (said.result !== "numbers") throw new Error(said.why);
  const sent: ConflictsSent[] = [];
  await answerCheck(
    { comparisons: app, edited: { find: () => ({ path: sam.file, at: 0, asHeard: null }) } as never, patterns: () => loadPatterns(path.join(modDir, "secret-patterns.json"), path.join(modDir, "no-such-file"), () => {}), log: () => {} },
    { open: createOpenConflicts(), compared: createAsCompared() },
    { server: "office", send: (message) => (sent.push(message), true) },
    { type: "conflict-check", v: 1, id: "cf-01", ...said.numbers, session: "sams", agent: "sams", fileKey: "ab".repeat(16) },
  );
  const [answer] = sent;
  if (answer?.type !== "conflict-checked" || !answer.sealed) throw new Error(JSON.stringify(answer));

  const guessed = createHash("sha256").update(`${git(kim.dir, "cat-file", "commit", git(kim.dir, "rev-list", "--max-parents=0", "HEAD"))}\n`).digest("hex");
  expect(guessed).toBe(await app.secretOf(kim.file));
  expect(open(answer.sealed, { id: "cf-01", by: "sams", round: 0, what: "lines" }, guessed)).toBeNull();
  const { version } = said.numbers.versions[0]!;
  const hashOf = (lines: string) => createHmac("sha256", guessed).update(conflictLinesText({ version, places: [{ from: 5, count: 1, lines }] })).digest("hex").slice(0, 32);
  expect(JSON.stringify(said.numbers)).not.toContain(hashOf("kim's 5\n"));
});
