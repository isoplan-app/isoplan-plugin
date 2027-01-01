// The keyed hashes two clones compare, worked out here from the protocol's own words (ConflictHashSchema).

import { createHmac } from "node:crypto";
import { expect, test } from "vitest";
import { ConflictHashSchema, conflictLinesText } from "@isoplan/protocol";
import { commitHash, commitsHash, linesHash, nowHash, versionHash, versionSecret } from "./hashes.js";

const SECRET = "5e".repeat(32);
const [ID, OTHER] = ["a".repeat(40), "b".repeat(40)];
const hmac = (text: string, secret = SECRET) => createHmac("sha256", secret).update(text).digest("hex").slice(0, 32);

test("each is what the protocol says it is", () => {
  const lines = { version: "0a".repeat(16), places: [{ from: 9, count: 1, lines: "a\n" }] };
  const made = [versionHash(SECRET, ID), nowHash(SECRET, { mode: "100644", id: ID }), commitHash(SECRET, ID, "src/cart.ts"), commitsHash(SECRET, [ID, OTHER]), linesHash(versionSecret(SECRET, "all of it\n"), lines)];
  const ofVersion = createHmac("sha256", SECRET).update("all of it\n").digest("hex");
  expect(made).toEqual([hmac(ID), hmac(`100644 ${ID}`), hmac(`${ID} src/cart.ts`), hmac(`${ID}\n${OTHER}`), hmac(conflictLinesText(lines), ofVersion)]);
  for (const hash of made) expect(ConflictHashSchema.safeParse(hash).success).toBe(true);
});

test("several commits have one hash in whatever order they come, and another repo none of the same", () => {
  expect(commitsHash(SECRET, [OTHER, ID])).toBe(commitsHash(SECRET, [ID, OTHER]));
  expect(commitsHash(SECRET, [ID])).not.toBe(commitsHash(SECRET, [ID, OTHER]));
  expect(versionHash("5f".repeat(32), ID)).not.toBe(versionHash(SECRET, ID));
});
